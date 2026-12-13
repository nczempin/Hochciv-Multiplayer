/**
 * The analysis board (game v115, js/analyse.js) on the end screen of a multiplayer game
 * (engine-adapter.js recordGames, client/mp/game.js) against the local docker setup:
 *
 *   docker compose -f docker-compose.local.yml up -d --build
 *   npm i --no-save playwright-core
 *   node tests/analysis/analysis.test.js [http://localhost:3000]
 *
 * 1. Recording, with the engine (no server): createGame starts the record, KI moves land in it,
 *    the clients get it only with the ended game (its start state holds the dice seed), the
 *    record replays the game to its end, replay frames leave it out, a late ability
 *    (Korrespondenzspiel seat) goes into its start state too.
 * 2. Live game: a logged-in test account hosts (two KI empires) and only ends its turns until the
 *    game is over. The end screen offers „Analysebrett"; the board opens on the last step with the
 *    list of steps, steps back and forth, an own move and „Zug beenden" there start a variant and
 *    send nothing to the server, a state update of the ended game leaves the board alone, ✕ goes
 *    back to the end screen; leaving to another screen closes the board.
 *
 * The test account and its match are deleted afterwards. Uses an installed Chrome or Edge (no
 * browser download); set HOCHCIV_BROWSER to its path if it is not found.
 */
const { execFileSync } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');

const BASE = (process.argv[2] || 'http://localhost:3000').replace(/\/$/, '');
const CONTAINER = 'hochciv-multiplayer-local';
const BROWSER = process.env.HOCHCIV_BROWSER || [
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    'C:/Program Files/Google/Chrome/Application/chrome.exe',
    '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/microsoft-edge',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
].find(p => fs.existsSync(p));
let failed = 0;
const ok = (cond, name, info) => {
    console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${info ? '  (' + info + ')' : ''}`);
    if (!cond) failed++;
};
const inServer = code => execFileSync('docker', ['exec', '-i', '-w', '/app', CONTAINER, 'node', '-'], { input: code }).toString().trim();
const sql = q => execFileSync('docker', ['exec', 'hochciv-db', 'psql', '-U', 'hochciv', '-d', 'hochciv', '-tAc', q]).toString().trim();
const PASSWORD = 'Test-' + crypto.randomBytes(6).toString('hex');
function makeUser() {
    const name = 'Anal' + crypto.randomBytes(3).toString('hex');
    const id = inServer(`const { User } = require('./models'); const bcrypt = require('bcryptjs');
        User.create({ username: '${name}', email: '${name}@example.com', password_hash: bcrypt.hashSync('${PASSWORD}', 10),
            isActive: true, emailOtpEnabled: false, notifyEmail: false })
            .then(u => { console.log(u.id); process.exit(0); })`);
    return { name, id };
}

function recording() {
    const engine = require('../../engine-adapter');
    const Replay = require('../../utils/replay');
    const zlib = require('zlib');
    const E = engine.getEngine();
    const S = engine.createGame({ players: [], gameConfig: { playerCount: 4, seed: 4242, wonders: true, events: true, difficulty: 'mittel' } });
    ok(S.hist && JSON.parse(S.hist.start).seed === S.seed && S.hist.acts.length === 0, 'record: createGame starts it, with the server\'s dice seed');
    engine.autoTurn(S);
    ok(S.hist.acts.length > 0 && S.hist.acts.every(a => typeof a.f === 'string'), 'record: the KI\'s moves are in it', S.hist.acts.map(a => a.f).slice(0, 5).join(' '));
    ok(!('hist' in engine.stateForPlayer(S)) && !('seed' in engine.stateForPlayer(S)), 'view: no record while the game runs');
    let rec = Replay.addLive(null, S);
    for (let guard = 0; !S.over && guard < 3000; guard++) {
        if (guard) engine.autoTurn(S);
        engine.finishTurn(S) || E.advanceTurn(S);
        rec = Replay.addLive(rec, S);
    }
    ok(S.over, 'record: the game ends', S.over && S.over.how);
    const view = engine.stateForPlayer(S);
    ok(view.hist === S.hist && view.hist.acts.length > 0, 'view: the ended game carries its record (the end screen\'s „Analysebrett")');
    // the record replays the game: everything but the KI's own dice and the log's numbering
    const X = E.histStand(S.hist);
    const strip = s => {
        const { hist, log, logSeq, analyse, seed, rnA, rnAt, rn, ...r } = s;
        // the KI's planning leaves an empty popSpent behind ({ sci: 0, coins: 0 }), outside its moves
        r.players = r.players.map(({ kiRng, popSpent, ...p }) => (popSpent && (popSpent.sci || popSpent.coins) ? { ...p, popSpent } : p));
        return JSON.stringify(r);
    };
    ok(strip(X) === strip(S), 'record: replayed, it ends in the game\'s final state', `${S.hist.acts.length} actions, ${Math.round(JSON.stringify(S.hist).length / 1024)} KB`);
    const frames = rec.frames.map(f => JSON.parse(zlib.brotliDecompressSync(f).toString('utf8')));
    ok(frames.length > 2 && frames.every(f => !('hist' in f)) && frames[frames.length - 1].over, 'replay: the frames leave the record out');

    // a seat that gets its ability later (Korrespondenzspiel): the start state gets it as well
    const T = engine.createGame({ players: [], gameConfig: { playerCount: 3, seed: 7, difficulty: 'mittel' } });
    engine.autoTurn(T);
    const pi = 2, civ = T.players[pi].civ;
    const viking = (engine.civDef(civ).abilities || []).find(a => E.hasAbil({ civ, ability: a.k }, 'wikinger', 'basis'));
    const settler = (engine.civDef(civ).abilities || []).find(a => E.isAbil({ civ, ability: a.k }, 'siedler'));
    const ability = (viking || settler || { k: 'basis' }).k;
    engine.applyLateAbility(T, pi, ability);
    const start = JSON.parse(T.hist.start);
    const same = (a, b) => JSON.stringify(a.armies.filter(x => x.owner === pi)) === JSON.stringify(b.armies.filter(x => x.owner === pi))
        && a.cities.find(c => c.owner === pi && c.cap).pop === b.cities.find(c => c.owner === pi && c.cap).pop;
    ok(start.players[pi].ability === ability && same(start, T), 'late ability: in the start state as in the game', ability);
    ok(T.armies.filter(a => a.owner === pi).every(a => a.id < T.nextId || a.id >= 1e6), 'late ability: its army keeps clear of the ids the game hands out');
}

async function live(browser, errors, user) {
    const ctx = await browser.newContext({ locale: 'de-DE', viewport: { width: 1280, height: 900 } });
    await ctx.request.post(BASE + '/api/auth/login', { data: { username: user.name, password: PASSWORD } });
    const page = await ctx.newPage();
    page.on('pageerror', e => errors.push(`live: ${e.message}`));
    await page.goto(BASE + '/');
    await page.waitForFunction(() => typeof MP !== 'undefined' && typeof anStarten === 'function');
    await page.evaluate(async name => {
        localStorage.setItem('mp-name', name);
        await MP.showLobby();
        MP.setMode('host');
        await MP.host();
    }, user.name);
    await page.waitForFunction(() => MP.active && MP.lobbyIndex === 0);
    await page.evaluate(() => MP.socket.emit('lobby:config', { playerCount: 3, kiCount: 2, mapKey: '0', wonders: true }));
    await page.waitForFunction(() => MP.gameConfig.playerCount === 3);
    await page.evaluate(() => MP.startGame());
    await page.waitForFunction(() => typeof S !== 'undefined' && S && document.getElementById('screen-game').classList.contains('show'));
    ok(await page.evaluate(() => !('hist' in S)), 'live: no record in the running game\'s state');
    const driver = setInterval(() => page.evaluate(() => {
        if (S && !S.over && MP.isMyTurn() && MP._e !== S.round + ':' + S.cur) { MP._e = S.round + ':' + S.cur; closeModal(); MP.sendAction({ type: 'endTurn' }); }
    }).catch(() => { }), 200);
    await page.waitForFunction(() => S && S.over && document.getElementById('go-analyse') && document.getElementById('mp-go-players'), null, { timeout: 300000 });
    clearInterval(driver);
    await page.evaluate(() => { const v = document.getElementById('victory'); if (v) v.click(); });
    const record = await page.evaluate(() => MP.lastRecord);
    const ended = await page.evaluate(() => ({ acts: S.hist.acts.length, round: S.round, how: S.over.how }));
    ok(ended.acts > 0, 'end screen: „Analysebrett", with the game\'s record', `${ended.acts} actions, ${ended.how}`);

    // count what goes to the server from here on
    await page.evaluate(() => {
        window.__sent = [];
        const send = MP.sendAction.bind(MP);
        MP.sendAction = (p, cb) => { window.__sent.push(p.type); return send(p, cb); };
        const emit = MP.socket.emit.bind(MP.socket);
        MP.socket.emit = (ev, ...a) => { if (ev === 'action') window.__sent.push('emit:' + ((a[0] && a[0].type) || '?')); return emit(ev, ...a); };
    });
    await page.click('#go-analyse');
    await page.waitForFunction(() => anAktiv() && !document.getElementById('an-panel').hidden);
    const open = await page.evaluate(() => ({
        cls: document.body.classList.contains('an'), game: document.getElementById('screen-game').classList.contains('show'),
        overlay: document.getElementById('overlay').classList.contains('show'),
        rows: document.querySelectorAll('#an-liste [data-id]').length, cur: AN.cur, end: AN.endeHaupt,
        current: !!document.querySelector('#an-liste .an-cur'), vor: document.getElementById('an-vor').disabled,
    }));
    ok(open.cls && open.game && !open.overlay, 'board: opens over the map, the end screen closed');
    ok(open.rows > 3 && open.current && open.cur === open.end && open.vor, 'board: the list of steps, on the game\'s last step', `${open.rows} rows`);

    // step back to the start, then forward again
    await page.click('#an-anfang');
    const start = await page.evaluate(() => ({ cur: AN.cur, round: S.round, over: !!S.over }));
    ok(start.cur === 0 && start.round === 1 && !start.over, 'board: ⏮ goes to the start of the game');
    await page.click('#an-vor');
    await page.click('#an-vor');
    ok(await page.evaluate(() => AN.cur === 2), 'board: ▶ steps forward');
    await page.click('#an-ende');
    ok(await page.evaluate(() => AN.cur === AN.endeHaupt && !!S.over), 'board: ⏭ goes back to the end');
    await page.keyboard.press('Home');
    ok(await page.evaluate(() => AN.cur === 0), 'board: the Home key goes to the start');

    // „Zug beenden" for whoever is on turn, played here: the next empire is on turn
    const before = await page.evaluate(() => ({ cur: S.cur, round: S.round }));
    await page.evaluate(() => { closeModal(); document.getElementById('a-end').click(); });
    await page.waitForFunction(() => AN.cur !== 0);
    const after = await page.evaluate(() => ({ cur: S.cur, round: S.round }));
    ok(after.cur !== before.cur || after.round !== before.round, 'board: „Zug beenden" plays the turn change', `${before.round}:${before.cur} → ${after.round}:${after.cur}`);
    // a move the game did not have (through the game's own functions, as the sheets call them):
    // a variant at the start, with „Variante löschen"
    const variant = await page.evaluate(() => {
        const tries = [
            ...researchable(S, S.cur).map(t => () => doResearch(S, S.cur, t.k)),
            ...S.cities.filter(c => c.owner === S.cur).map(c => () => buildArmy(S, S.cur, c)),
            () => { finishTurn(S, []); return null; },
        ];
        for (const go of tries) {
            anZeigen(0);
            const err = go();
            redraw();
            if (!err && AN.cur !== 0 && anVariantenstart(AN.cur) != null) break;
        }
        return { kids: AN.knoten.get(0).kids.length, start: anVariantenstart(AN.cur), del: !document.getElementById('an-loeschen').hidden };
    });
    ok(variant.kids === 2 && variant.start != null && variant.del, 'board: a move of its own at the start is a variant (with „Variante löschen")');
    // the ended game's own state comes once more (heartbeat, resync): the board keeps its state
    await page.evaluate(() => MP.applyState(Object.assign({}, AN.ende)));
    ok(await page.evaluate(() => anAktiv() && !S.over && AN.S === S), 'board: a state update of the ended game leaves it alone');
    await page.click('#an-loeschen');
    ok(await page.evaluate(() => AN.knoten.get(0).kids.length === 1 && AN.cur === 0), 'board: the variant is deleted');
    const sent = await page.evaluate(() => window.__sent);
    ok(sent.length === 0, 'board: nothing went to the server', sent.join(', '));

    // ✕: back to the end screen, the ended game as it was
    await page.click('#an-schliessen');
    await page.waitForFunction(() => !anAktiv() && document.getElementById('overlay').classList.contains('show'));
    const back = await page.evaluate(() => ({
        over: !!S.over, acts: S.hist.acts.length, round: S.round, analyse: !!document.getElementById('go-analyse'),
        players: !!document.getElementById('mp-go-players'), panel: !!document.getElementById('hce-panel'),
        cls: document.body.classList.contains('an'), hidden: document.getElementById('an-panel').hidden,
    }));
    ok(back.over && back.acts === ended.acts && back.round === ended.round, 'board ✕: the ended game again');
    ok(back.analyse && back.players && back.panel && !back.cls && back.hidden, 'board ✕: the end screen with its players, tabs and „Analysebrett"');

    // open again, then leave to another screen: the board closes
    await page.click('#go-analyse');
    await page.waitForFunction(() => anAktiv());
    await page.evaluate(() => show('screen-menu'));
    const left = await page.evaluate(() => ({ board: anAktiv(), cls: document.body.classList.contains('an'), over: !!S.over }));
    ok(!left.board && !left.cls && left.over, 'board: another screen closes it');
    await ctx.close();
    return record;
}

(async () => {
    recording();
    const user = makeUser();
    const { chromium } = require('playwright-core');
    const browser = await chromium.launch({ executablePath: BROWSER });
    const errors = [];
    let record = null;
    try {
        record = await live(browser, errors, user);
        ok(errors.length === 0, 'no page errors', errors.join(' | '));
    } finally {
        await browser.close();
        if (record && record.id) {
            sql(`DELETE FROM replays WHERE "gameId" = '${record.id}'`);
            sql(`DELETE FROM games WHERE id = '${record.id}'`);
        }
        sql(`DELETE FROM users WHERE id = '${user.id}'`);
    }
    console.log(failed ? `\n${failed} check(s) failed` : '\nAll checks passed');
    process.exit(failed ? 1 : 0);
})().catch(err => { console.error(err); process.exit(1); });
