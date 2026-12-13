/**
 * A reload of the tab keeps the player in their game (client/mp/lobby.js MP.rememberGame /
 * MP.resumeGame, the boot in client/mp/ui.js) against the local docker setup:
 *
 *   docker compose -f docker-compose.local.yml up -d --build
 *   npm i --no-save playwright-core
 *   node tests/reload/reload.test.js [http://localhost:3000]
 *
 *   1. A lobby: the host reloads – back in the lobby, same code, same seat, no second seat.
 *   2. A live game (A, B, one KI): B reloads – back in the game on the same seat, A sees B again.
 *      A spectator reloads – watching again.
 *   3. Leaving on purpose (back to the main menu): a reload shows the menu.
 *   4. The lobby dialog closed with ✕: a reload doesn't bring it back.
 *   5. Kicked: a reload shows the menu.
 *   6. A game the server doesn't know (any more): the menu, the note is removed.
 *   7. A Korrespondenzspiel: a reload opens it again; closed, it stays closed. A guest with one noted
 *      (logged out meanwhile) gets the menu.
 *
 * Uses an installed Chrome or Edge (no browser download); set HOCHCIV_BROWSER to its path if
 * it is not found.
 */
const fs = require('fs');
const crypto = require('crypto');
const { execFileSync } = require('child_process');

const BASE = (process.argv[2] || 'http://localhost:3000').replace(/\/$/, '');
const BROWSER = process.env.HOCHCIV_BROWSER || [
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/microsoft-edge',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
].find(p => fs.existsSync(p));
const CONTAINER = process.env.HOCHCIV_CONTAINER || 'hochciv-multiplayer-local';
const inServer = code => execFileSync('docker', ['exec', '-i', '-w', '/app', CONTAINER, 'node', '-'], { input: code }).toString().trim().split('\n').pop();
const sql = q => execFileSync('docker', ['exec', 'hochciv-db', 'psql', '-U', 'hochciv', '-d', 'hochciv', '-tAc', q]).toString().trim();
const PASSWORD = 'Test-' + crypto.randomBytes(6).toString('hex');
const users = [], asyncIds = [];
function makeUser() {
    const name = 'rld_' + crypto.randomBytes(3).toString('hex');
    const id = inServer(`const { User } = require('./models'); const bcrypt = require('bcryptjs');
        User.create({ username: '${name}', email: '${name}@example.com', password_hash: bcrypt.hashSync('${PASSWORD}', 10),
            isActive: true, emailOtpEnabled: false, notifyEmail: false, termsVersion: require('./utils/terms').VERSION, termsAcceptedAt: new Date() })
            .then(u => { console.log(u.id); process.exit(0); })`);
    users.push({ name, id });
    return { name, id };
}
let failed = 0;
const ok = (cond, name, info) => {
    console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${info ? '  (' + info + ')' : ''}`);
    if (!cond) failed++;
};
const KEY = 'mp-current-game';

(async () => {
    const { chromium } = require('playwright-core');
    const browser = await chromium.launch({ executablePath: BROWSER });
    const errors = [];
    const ready = p => p.waitForFunction(() => typeof MP !== 'undefined' && typeof io === 'function' && typeof MP.resumeGame === 'function');
    const newPage = async (name, user) => {
        const ctx = await browser.newContext({ locale: 'de-DE', viewport: { width: 1280, height: 860 } });
        if (user) {
            const r = await ctx.request.post(BASE + '/api/auth/login', { data: { username: user.name, password: PASSWORD } });
            if (r.status() !== 200) throw new Error('login failed for ' + user.name);
        }
        const page = await ctx.newPage();
        page.on('pageerror', e => errors.push(`${name}: ${e.message}`));
        page.on('dialog', d => d.accept());
        await page.goto(BASE + '/');
        await ready(page);
        return page;
    };
    const hub = async p => {
        await p.evaluate(() => { MP.showLobby(); });
        await p.waitForFunction(() => typeof MP.setMode === 'function');
    };
    const host = async (p, name) => {
        await hub(p);
        await p.fill('#mp-n', name);
        await p.evaluate(() => MP.host());
        await p.waitForSelector('#mp-p-civ-0');
        return p.evaluate(() => ({ code: MP.joinCode, pw: MP.password, sid: MP.sessionId }));
    };
    const join = async (p, cred, name, idx) => {
        await hub(p);
        await p.fill('#mp-c', cred.code);
        await p.fill('#mp-p', cred.pw);
        await p.fill('#mp-n', name);
        await p.evaluate(() => MP.join());
        await p.waitForSelector(`#mp-p-civ-${idx}`);
    };
    const reload = async p => { await p.reload(); await ready(p); };
    const inLobby = p => p.waitForFunction(() => !!document.querySelector('[id^="mp-p-civ-"]') && document.getElementById('overlay').classList.contains('show'),
        null, { timeout: 10000 }).then(() => true, () => false);
    const inGame = p => p.waitForFunction(() => typeof S !== 'undefined' && S && document.getElementById('screen-game').classList.contains('show'),
        null, { timeout: 20000 }).then(() => true, () => false);
    const noted = p => p.evaluate(k => sessionStorage.getItem(k), KEY);
    /** After a reload: nothing comes back – no lobby, no game, the note gone. */
    const stays = async (p, name) => {
        await p.waitForTimeout(2000);
        const st = await p.evaluate(k => ({
            lobby: !!document.querySelector('[id^="mp-p-civ-"]'), game: document.getElementById('screen-game').classList.contains('show'),
            sid: MP.sessionId, async: MP.asyncId, note: sessionStorage.getItem(k),
        }), KEY);
        ok(!st.lobby && !st.game && !st.sid && !st.async && st.note === null, name, JSON.stringify(st));
    };

    try {
        // 1. A lobby
        const a = await newPage('A');
        const cred = await host(a, 'ReloadA');
        ok(JSON.parse(await noted(a) || '{}').sessionId === cred.sid, 'lobby: the tab notes its lobby');
        await reload(a);
        ok(await inLobby(a), 'lobby, reload: back in the lobby');
        const la = await a.evaluate(() => ({ code: MP.joinCode, me: MP.lobbyIndex, host: MP.hostIndex, n: MP.players.length, sid: MP.sessionId }));
        ok(la.code === cred.code && la.sid === cred.sid && la.me === 0 && la.host === 0 && la.n === 1,
            'lobby, reload: same code, same seat, still host, no second seat', JSON.stringify(la));

        // 2. A live game
        const b = await newPage('B');
        await join(b, cred, 'ReloadB', 1);
        await a.selectOption('#mp-p-civ-0', 'russland');
        await b.selectOption('#mp-p-civ-1', 'england');
        await a.waitForFunction(() => MP.players.length === 2 && MP.players[1].civ === 'england');
        await a.evaluate(() => MP.socket.emit('lobby:config', { playerCount: 3, kiCount: 1, mapKey: '0' }));
        await a.waitForFunction(() => MP.gameConfig.playerCount === 3);
        await a.evaluate(() => MP.startGame());
        ok(await inGame(a) && await inGame(b), 'game: started');
        const before = await b.evaluate(() => ({ me: MP.playerIndex, lobby: MP.lobbyIndex, sid: MP.sessionId }));
        await reload(b);
        ok(await inGame(b), 'game, reload: back in the game');
        const after = await b.evaluate(() => ({ me: MP.playerIndex, lobby: MP.lobbyIndex, sid: MP.sessionId, spectator: MP.spectator }));
        ok(after.me === before.me && after.lobby === before.lobby && after.sid === before.sid && !after.spectator,
            'game, reload: the same seat', JSON.stringify([before, after]));
        ok(await a.waitForFunction(() => MP.players[1] && MP.players[1].connected, null, { timeout: 8000 }).then(() => true, () => false),
            'game, reload: A sees B connected again');

        const w = await newPage('W');
        await hub(w);
        await w.evaluate(([c, p]) => MP.watch(c, p, 'ReloadW'), [cred.code, cred.pw]);
        ok(await inGame(w) && await w.evaluate(() => MP.spectator), 'spectator: watching');
        await reload(w);
        ok(await inGame(w) && await w.evaluate(() => MP.spectator && MP.playerIndex === -1), 'spectator, reload: watching again');

        // 3. Leaving on purpose
        await Promise.all([b.waitForNavigation(), b.evaluate(() => MP.leaveToMenu())]);
        await ready(b);
        await stays(b, 'left to the menu: the menu, no game');
        await reload(b);
        await stays(b, 'left to the menu, reload: still the menu');

        // 4. The lobby dialog closed with ✕
        const c = await newPage('C');
        await host(c, 'ReloadC');
        await c.click('#ov-close');
        ok(await noted(c) === null, 'lobby closed with ✕: the note is gone');
        await reload(c);
        await stays(c, 'lobby closed with ✕, reload: the menu');

        // 5. Kicked
        const d = await newPage('D'), e = await newPage('E');
        const cred2 = await host(d, 'ReloadD');
        await join(e, cred2, 'ReloadE', 1);
        await d.evaluate(() => MP.socket.emit('session:kick', { playerIndex: 1 }));
        await e.waitForFunction(k => sessionStorage.getItem(k) === null, KEY, { timeout: 8000 }).catch(() => { });
        ok(await noted(e) === null, 'kicked: the note is gone');
        await reload(e);
        await stays(e, 'kicked, reload: the menu');

        // 6. A game the server doesn't know
        await e.evaluate(k => sessionStorage.setItem(k, JSON.stringify({ sessionId: 'no-such-session', password: '1234', joinCode: 'XXXX' })), KEY);
        await reload(e);
        await stays(e, 'unknown game: the menu, the note removed');
        await e.evaluate(k => sessionStorage.setItem(k, '{broken'), KEY);
        await reload(e);
        await stays(e, 'a broken note: the menu');

        // 7. A Korrespondenzspiel
        const u = makeUser(), u2 = makeUser();
        const r = await newPage('R', u), r2 = await newPage('R2', u2);
        const g = await r.evaluate(() => ASYNC.api('', { config: { mapKey: '0', playerCount: 2, kiCount: 0, isPublic: false } }));
        asyncIds.push(g.id);
        const info = await r.evaluate(id => ASYNC.api('/' + id), g.id);
        await r2.evaluate(([id, code]) => ASYNC.api('/' + id + '/join', { code }), [g.id, info.joinCode]);
        await r.evaluate(id => ASYNC.open(id), g.id);
        ok(await inGame(r) && await r.evaluate(id => MP.asyncId === id, g.id), 'Korrespondenzspiel: open');
        await reload(r);
        ok(await inGame(r) && await r.evaluate(id => MP.asyncId === id, g.id), 'Korrespondenzspiel, reload: open again');
        await r.evaluate(() => { closeModal(); ASYNC.close(); show('screen-menu'); });
        ok(await noted(r) === null, 'Korrespondenzspiel closed: the note is gone');
        await reload(r);
        await stays(r, 'Korrespondenzspiel closed, reload: the menu');
        await e.evaluate(([k, id]) => sessionStorage.setItem(k, JSON.stringify({ asyncId: id })), [KEY, g.id]);
        await reload(e);
        await stays(e, 'Korrespondenzspiel noted as a guest: the menu');

        ok(errors.length === 0, 'no page errors', errors.join(' | '));
    } catch (e) {
        ok(false, 'test run', e.stack);
    } finally {
        await browser.close();
        for (const id of asyncIds) sql(`DELETE FROM async_games WHERE id = '${id}'`);
        for (const u of users) sql(`DELETE FROM users WHERE id = '${u.id}'`);
    }
    console.log(failed ? `\n${failed} FAILED` : '\nall passed');
    process.exit(failed ? 1 : 0);
})();
