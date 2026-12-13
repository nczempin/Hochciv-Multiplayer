/**
 * Challenges made by players (#144: game-core/scenario.js, utils/scenario.js, routes/scenarios.js,
 * client/scenario.js) against the local docker setup:
 *
 *   docker compose -f docker-compose.local.yml up -d --build
 *   npm i --no-save playwright-core
 *   node tests/scenario/scenario.test.js [http://localhost:3000]
 *
 * Unit (game-core/scenario.js): goals checked (rounds 1..50, points), the cleaned state (no dice,
 * names or log; the challenger human, the rest KI on the level, barbarians stay; broken slots
 * renumbered), an attempt's state, and when an attempt is won or lost – the challenger's empire
 * falls, the points goal, survived, the time is up (a KI with the most points named winner).
 *
 * A real match with a replay (tests/stats/finish-async.js), then in the container
 * (tests/scenario/play-scenario.js): what creating refuses; a challenge stored cleaned; hidden
 * until published, then found by its code; an attempt is a Korrespondenzspiel from the challenge's round
 * with its fixed dice, no seed or dice in the view, no leaving or cancelling; played out by only
 * ending turns – survive 1 round is won, win within 1 round runs out of time; starting again
 * resigns; the leaderboard (each player's best); plays counted for others only; unpublish,
 * delete only by the author; merged and deleted accounts.
 *
 * Create: "+ Challenge erstellen" lists the own games with a replay and opens one at its last turn with the save dialog and the editor.
 * HTTP: the routes (guests: by code and a published challenge only; login for the rest).
 * Browser: in the replay A saves the shown turn as a challenge (🎯 in the bar, not at the end),
 * publishes it and gets a code; B opens the shared link ?scenario=<id>, starts an attempt and is
 * in the Korrespondenzspiel, labelled in the list; the 🎯 Challenges menu opens it by code; English.
 *
 * Uses an installed Chrome or Edge (no browser download); set HOCHCIV_BROWSER to its path if
 * it is not found.
 */
const { execFileSync } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const BASE = (process.argv[2] || 'http://localhost:3000').replace(/\/$/, '');
const CONTAINER = process.env.HOCHCIV_CONTAINER || 'hochciv-multiplayer-local';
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
const inServer = (code, env = {}) => execFileSync('docker', ['exec', '-i', '-w', '/app',
    ...Object.entries(env).flatMap(([k, v]) => ['-e', `${k}=${v}`]), CONTAINER, 'node', '-'], { input: code, maxBuffer: 1 << 26 })
    .toString().trim().split('\n').filter(l => !/^\[[A-Z][\w -]*\]/.test(l)).join('\n');
const sql = q => execFileSync('docker', ['exec', 'hochciv-db', 'psql', '-U', 'hochciv', '-d', 'hochciv', '-tAc', q]).toString().trim();
const PASSWORD = 'Test-' + crypto.randomBytes(6).toString('hex');
const users = [];
function makeUser() {
    const name = 'scn_' + crypto.randomBytes(3).toString('hex');
    const id = inServer(`const { User } = require('./models'); const bcrypt = require('bcryptjs');
        User.create({ username: '${name}', email: '${name}@example.com', password_hash: bcrypt.hashSync('${PASSWORD}', 10),
            isActive: true, emailOtpEnabled: false })
            .then(u => { console.log(u.id); process.exit(0); })`);
    const u = { name, id };
    users.push(u);
    return u;
}

function unit() {
    const G = require('../../game-core/scenario');
    ok(JSON.stringify(G.cleanGoal({ type: 'win', rounds: 5 })) === '{"type":"win"}' && JSON.stringify(G.cleanGoal({ type: 'winBy', rounds: '7' })) === '{"type":"winBy","rounds":7}'
        && JSON.stringify(G.cleanGoal({ type: 'points', rounds: 3, points: 40, x: 1 })) === '{"type":"points","rounds":3,"points":40}', 'unit: goals cleaned');
    ok([{ type: 'winBy' }, { type: 'survive', rounds: 51 }, { type: 'survive', rounds: 1.5 }, { type: 'points', rounds: 3 }, { type: 'points', rounds: 3, points: 10001 }, null, 'win', { type: 'lose' }]
        .every(g => G.cleanGoal(g) === null), 'unit: bad goals refused');

    const frame = {
        round: 4, cur: 1, seed: 123, fixedDice: 9, over: null, log: ['Anna baut'], players: [
            { civ: 'a', kind: 'human', name: 'Anna', slot: 0 }, { civ: 'b', kind: 'bot', name: 'Bot', slot: 1 },
            { civ: 'c', kind: 'ki', kiLevel: 'schwer', slot: 2, dead: true }, { civ: 'x', kind: 'barbar', name: 'Barbaren' }],
    };
    ok(G.seatError(frame, 1) === null && G.seatError(frame, 2) === 'scenario_bad_seat' && G.seatError(frame, 3) === 'scenario_bad_seat' && G.seatError(frame, 9) === 'scenario_bad_seat'
        && G.seatError({ ...frame, over: { winner: 0 } }, 1) === 'scenario_frame_over' && G.seatError(undefined, 0) === 'scenario_no_frame', 'unit: which empire can be played');
    ok(G.seatError({ ...frame, players: [frame.players[0], { ...frame.players[1], dead: true }, frame.players[2], frame.players[3]] }, 0) === 'scenario_bad_seat', 'unit: not without an opponent alive');
    const S = G.cleanState(frame, 1, 'mittel');
    ok(S.seed === undefined && S.fixedDice === undefined && S.over === null && !S.log.length && S.players.every(p => p.name === null)
        && S.players[1].kind === 'human' && S.players[1].kiLevel === null && S.players[0].kind === 'ki' && S.players[0].kiLevel === 'mittel'
        && S.players[3].kind === 'barbar' && frame.players[0].name === 'Anna', 'unit: the cleaned state (a copy)', JSON.stringify(S.players));
    const broken = G.cleanState({ ...frame, players: frame.players.map(p => ({ ...p, slot: 5 })) }, 1, 'mittel');
    ok(broken.players.slice(0, 3).map(p => p.slot).join() === '0,1,2', 'unit: broken slots renumbered');
    const run = G.startState({ state: S, seat: 1 }, 77, 'Bea');
    ok(run.fixedDice === 77 && Number.isInteger(run.seed) && run.players[1].name === 'Bea' && S.players[1].name === null, 'unit: an attempt\'s state');

    const score = { 0: 30, 1: 10, 2: 50 };
    const E = { victoryScore: (s, i) => ({ total: score[i] || 0 }) };
    const at = (round, extra) => ({ ...run, round, players: run.players.map((p, i) => ({ ...p, ...(extra || {})[i] })) });
    const sc = goal => ({ idx: 1, goal, startRound: 4 });
    ok(G.checkGoal(E, at(5), sc({ type: 'win' })) === null && G.checkGoal(E, at(13), sc({ type: 'winBy', rounds: 10 })) === null, 'unit: running – no end');
    const t = G.checkGoal(E, at(14), sc({ type: 'winBy', rounds: 10 }));
    ok(t && t.scenario === 'lost' && t.how === 'Challenge verloren – die Zeit ist um' && t.winners.join() === '0', 'unit: winBy – the time is up, the KI with most points wins (not a dead one)', JSON.stringify(t));
    const sv = G.checkGoal(E, at(6), sc({ type: 'survive', rounds: 2 }));
    ok(sv && sv.scenario === 'won' && sv.winners.join() === '1' && G.checkGoal(E, at(5), sc({ type: 'survive', rounds: 2 })) === null, 'unit: survive – won after the last round');
    const dead = G.checkGoal(E, at(5, { 1: { dead: true } }), sc({ type: 'survive', rounds: 2 }));
    ok(dead && dead.scenario === 'lost' && dead.how === 'Challenge verloren – dein Reich ist untergegangen', 'unit: the challenger\'s empire falls – lost');
    score[1] = 60;
    const pts = G.checkGoal(E, at(5), sc({ type: 'points', rounds: 3, points: 60 }));
    ok(pts && pts.scenario === 'won' && pts.how === 'Challenge geschafft – Punkteziel erreicht', 'unit: the points goal reached');
    score[1] = 59;
    ok(G.checkGoal(E, at(7), sc({ type: 'points', rounds: 3, points: 60 })).scenario === 'lost', 'unit: points – too few when the time is up');
    ok(G.checkGoal(E, { ...at(5), over: { winner: 0 } }, sc({ type: 'win' })) === null, 'unit: an end of the engine stays');
    ok(G.roundsPlayed(at(4), sc({ type: 'win' })) === 1 && G.roundsPlayed(at(9), sc({ type: 'winBy', rounds: 3 })) === 3, 'unit: rounds played count the start round');
}

(async () => {
    try { unit(); } catch (e) { ok(false, 'unit', e.stack); }
    const { chromium } = require('playwright-core');
    const browser = await chromium.launch({ executablePath: BROWSER });
    const errors = [];
    try {
        // a real match with a replay
        const C = makeUser(), D = makeUser();
        const fin = JSON.parse(inServer(fs.readFileSync(path.join(__dirname, '../stats/finish-async.js'), 'utf8'),
            { USER_A: C.id, NAME_A: C.name, USER_B: D.id, NAME_B: D.name }).split('\n').pop());
        const gameId = fin.game && fin.game.id;
        ok(gameId && fin.replayFrames > 5, 'setup: a match with a replay', `${fin.replayFrames} frames`);

        const A = makeUser(), B = makeUser();
        const out = inServer(fs.readFileSync(path.join(__dirname, 'play-scenario.js'), 'utf8'),
            { USER_A: A.id, NAME_A: A.name, USER_B: B.id, NAME_B: B.name, GAME: gameId });
        let checks;
        try { checks = JSON.parse(out.split('\n').reverse().find(l => l.startsWith('[['))); } catch (e) { checks = [[false, 'play-scenario output', out.slice(-800)]]; }
        for (const [c, name, info] of checks) ok(c, name, c ? '' : info);

        // ── HTTP ──
        const E = makeUser(), F = makeUser();
        const ctxA = await browser.newContext({ locale: 'de-DE' });
        await ctxA.request.post(BASE + '/api/auth/login', { data: { username: E.name, password: PASSWORD } });
        const guest = await browser.newContext({ locale: 'de-DE' });
        const g401 = await guest.request.get(BASE + '/api/scenarios');
        const gPost = await guest.request.post(BASE + '/api/scenarios', { data: {} });
        ok(g401.status() === 401 && (await g401.json()).code === 'scenario_login_needed' && gPost.status() === 401, 'HTTP: own challenges need a login');
        const doc = JSON.parse(execFileSync('curl', ['-s', BASE + '/api/games/' + gameId + '/replay']).toString());
        const turn = doc.frames.findIndex(f => f.round >= 2 && !f.over && f.players[f.cur] && f.players[f.cur].kind !== 'barbar');
        const made = await ctxA.request.post(BASE + '/api/scenarios', { data: { gameId, turn, seat: doc.frames[turn].cur, goal: { type: 'winBy', rounds: 5 }, kiLevel: 'leicht', name: 'HTTP-Test' } });
        const mj = await made.json();
        ok(made.status() === 200 && mj.scenario && mj.scenario.name === 'HTTP-Test', 'HTTP: create', JSON.stringify(mj).slice(0, 160));
        const bad = await ctxA.request.post(BASE + '/api/scenarios', { data: { gameId, turn, seat: doc.frames[turn].cur, goal: { type: 'winBy', rounds: 99 }, kiLevel: 'leicht', name: 'x' } });
        ok(bad.status() === 400 && (await bad.json()).code === 'scenario_bad_goal', 'HTTP: a bad goal is a 400 with its code');
        const hidden = await guest.request.get(BASE + '/api/scenarios/' + mj.scenario.id);
        ok(hidden.status() === 400 && (await hidden.json()).code === 'scenario_not_found', 'HTTP: unpublished – hidden from guests');
        const pub = await (await ctxA.request.post(BASE + '/api/scenarios/' + mj.scenario.id + '/publish')).json();
        const seen = await (await guest.request.get(BASE + '/api/scenarios/' + mj.scenario.id)).json();
        const byCode = await (await guest.request.get(BASE + '/api/scenarios/code/' + pub.scenario.code)).json();
        ok(seen.scenario && seen.me === null && byCode.scenario && byCode.scenario.id === mj.scenario.id && !JSON.stringify(seen).includes('"seed"'),
            'HTTP: published – guests see it by id and by code, no dice', pub.scenario.code);
        const del = await guest.request.delete(BASE + '/api/scenarios/' + mj.scenario.id);
        ok(del.status() === 401, 'HTTP: deleting needs a login');
        await ctxA.request.delete(BASE + '/api/scenarios/' + mj.scenario.id);
        await ctxA.close(); await guest.close();

        // ── Browser: "+ Challenge erstellen" in the hub – an own game, its replay with the save dialog and the editor ──
        {
            const cc = await browser.newContext({ locale: 'de-DE' });
            await cc.request.post(BASE + '/api/auth/login', { data: { username: C.name, password: PASSWORD } });
            const pc = await cc.newPage();
            pc.on('pageerror', e => errors.push(`C: ${e.message}`));
            await pc.goto(BASE + '/');
            await pc.waitForFunction(() => typeof SCENARIO !== 'undefined' && MP.user);
            await pc.evaluate(() => SCENARIO.openHub());
            await pc.click('#sc-create');
            await pc.waitForSelector('#sc-games .sc-game, #sc-games .mph-empty');
            const links = await pc.$$eval('#sc-games .sc-game', as => as.map(a => a.getAttribute('href')));
            ok(links.some(h => h.includes(gameId) && h.includes('challenge=1')), 'create: the hub lists the own game with a replay', links.join(' '));
            await pc.click(`#sc-games a[href*="${gameId}"]`);
            await pc.waitForSelector('#sc-save', { timeout: 20000 });
            const at = await pc.evaluate(() => ({ at: REPLAY.at, last: REPLAY.doc.frames.length - 1, over: !!REPLAY.doc.frames[REPLAY.at].over }));
            ok(!at.over && at.at >= at.last - 1, 'create: the replay opens at the last turn with the save dialog', JSON.stringify(at));
            await pc.click('#sc-edit-btn');
            await pc.waitForSelector('#sc-ed-bar:not([hidden])');
            ok(true, 'create: the editor opens from there');
            await pc.evaluate(() => SCENARIO.openHub());
            await pc.click('#sc-create');
            await pc.click('#sc-create-back');
            ok(await pc.evaluate(() => !!document.querySelector('#sc-box .sc-tab')), 'create: back to the challenges');
            await cc.close();
        }

        // ── Browser: save from the replay, share, play ──
        const ca = await browser.newContext({ locale: 'de-DE' });
        await ca.request.post(BASE + '/api/auth/login', { data: { username: E.name, password: PASSWORD } });
        const pa = await ca.newPage();
        pa.on('pageerror', e => errors.push(`A: ${e.message}`));
        await pa.goto(`${BASE}/?replay=${gameId}&turn=${doc.frames.length}`);
        await pa.waitForFunction(() => typeof REPLAY !== 'undefined' && REPLAY.doc && document.getElementById('mpr-scenario'), null, { timeout: 20000 });
        ok(await pa.evaluate(() => document.getElementById('mpr-scenario').hidden), 'replay: no 🎯 at the end of the game');
        await pa.evaluate(k => REPLAY.go(k), turn);
        ok(await pa.evaluate(() => !document.getElementById('mpr-scenario').hidden), 'replay: 🎯 on a turn of the game');
        await pa.click('#mpr-scenario');
        await pa.waitForSelector('#sc-save');
        const options = await pa.$$eval('#sc-seat option', os => os.map(o => o.textContent));
        ok(options.length >= 2 && options.every(t => /Punkte/.test(t)), 'save dialog: the empires with their points', options.join(' | '));
        await pa.selectOption('#sc-goal-type', 'survive');
        ok(await pa.evaluate(() => !document.getElementById('sc-rounds-l').hidden && document.getElementById('sc-points-l').hidden), 'save dialog: survive asks for rounds');
        await pa.selectOption('#sc-goal-type', 'points');
        ok(await pa.evaluate(() => !document.getElementById('sc-points-l').hidden), 'save dialog: points asks for points');
        await pa.selectOption('#sc-goal-type', 'survive');
        await pa.fill('#sc-rounds', '3');
        await pa.fill('#sc-title', 'Durchhalten');
        await pa.fill('#sc-description', 'Drei Runden.');

        // ── the editor: change the turn first (PR 3) ──
        await pa.click('#sc-edit-btn');
        await pa.waitForSelector('#sc-ed-bar:not([hidden])');
        ok(await pa.evaluate(() => getComputedStyle(document.getElementById('mp-replay-bar')).display === 'none'), 'editor: its bar instead of the replay bar');
        const tap = (r, c) => pa.evaluate(([r, c]) => document.querySelector(`#map [data-r="${r}"][data-c="${c}"]`).dispatchEvent(new MouseEvent('click', { bubbles: true })), [r, c]);
        const capT = await pa.evaluate(() => { const c = S.cities.find(x => x.owner === S.cur && x.cap); return { r: c.r, c: c.c, id: c.id, pop: c.pop }; });
        await tap(capT.r, capT.c);
        await pa.waitForSelector('#sc-ed-pop');
        ok(!(await pa.$('#sc-ed-city-del')) && !(await pa.$('#sc-ed-city-owner')), 'editor: a capital is neither removed nor given away');
        await pa.fill('#sc-ed-pop', String(capT.pop + 3));
        await pa.click('#sc-ed-pop-btn');
        const n1 = await pa.evaluate(id => ({ n: SCENARIO.ed.edits.length, pop: S.cities.find(x => x.id === id).pop, label: document.getElementById('sc-ed-n').textContent }), capT.id);
        ok(n1.n === 1 && n1.pop === capT.pop + 3 && /1 Änderungen/.test(n1.label), 'editor: the population changes on the map', JSON.stringify(n1));
        // a city right next to the capital: refused, nothing added
        const next = await pa.evaluate(cap => { const n = neighbors(cap.r, cap.c).find(([r, c]) => !S.armies.some(a => a.r === r && a.c === c)); return n; }, capT);
        await tap(next[0], next[1]);
        await pa.waitForSelector('#sc-ed-city-add');
        await pa.click('#sc-ed-city-add');
        ok(await pa.evaluate(() => SCENARIO.ed.edits.length) === 1, 'editor: a city next to the capital is refused');
        await pa.evaluate(() => closeModal());
        await pa.click('#sc-ed-undo');
        ok(await pa.evaluate(id => SCENARIO.ed.edits.length === 0 && S.cities.find(x => x.id === id).pop, capT.id) === capT.pop, 'editor: undo');
        await tap(capT.r, capT.c);
        await pa.waitForSelector('#sc-ed-pop');
        await pa.fill('#sc-ed-pop', String(capT.pop + 3));
        await pa.click('#sc-ed-pop-btn');
        await pa.click('#sc-ed-empires');
        await pa.waitForSelector('#sc-ed-emp-ok');
        const techK = await pa.evaluate(() => { const cb = [...document.querySelectorAll('.sc-ed-techs input[data-tech]')].find(x => !x.checked); cb.checked = true; return cb.dataset.tech; });
        await pa.click('#sc-ed-emp-ok');
        ok(await pa.evaluate(k => SCENARIO.ed.edits.length === 2 && !!S.players[S.cur].techs[k], techK), 'editor: a technology given', techK);
        await pa.click('#sc-ed-done');
        await pa.waitForSelector('#sc-save');
        ok(await pa.inputValue('#sc-title') === 'Durchhalten' && /2 Änderungen/.test(await pa.textContent('#sc-edit-btn')), 'editor: back to the save dialog, the form kept');
        await pa.click('#sc-save-btn');
        await pa.waitForSelector('#sc-name', { timeout: 10000 });
        ok(/bearbeitet \(2 Änderungen\)/.test(await pa.textContent('#sc-box')), 'challenge dialog: says it is edited');
        const box = await pa.textContent('#sc-box');
        ok(/Durchhalten/.test(box) && /Überlebe 3 Runden/.test(box) && /Runde \d+/.test(box) && /#sc-publish|Veröffentlichen/.test(box), 'challenge dialog: name, goal, round, publish', box.replace(/\s+/g, ' ').slice(0, 200));
        await pa.click('#sc-publish');
        await pa.waitForSelector('#sc-published');
        const code = (await pa.textContent('.sc-codeval')).trim();
        const scId = await pa.evaluate(() => SCENARIO.data.scenario.id);
        ok(/^[A-Z2-9]{6}$/.test(code), 'publish: the code shown', code);

        const cb = await browser.newContext({ locale: 'de-DE' });
        await cb.request.post(BASE + '/api/auth/login', { data: { username: F.name, password: PASSWORD } });
        const pb = await cb.newPage();
        pb.on('pageerror', e => errors.push(`B: ${e.message}`));
        await pb.goto(`${BASE}/?scenario=${scId}`);
        await pb.waitForSelector('#sc-start', { timeout: 20000 });
        ok(/Durchhalten/.test(await pb.textContent('#sc-box')), 'shared link: B sees the challenge');
        await pb.click('#sc-start');
        await pb.waitForFunction(() => typeof ASYNC !== 'undefined' && ASYNC.view && ASYNC.view.config && ASYNC.view.config.scenario, null, { timeout: 20000 });
        const v = await pb.evaluate(() => ({ sc: ASYNC.view.config.scenario, fixed: 'fixedDice' in ASYNC.view.config, seed: S && S.seed, dice: S && S.fixedDice }));
        ok(v.sc.id === scId && !v.fixed && v.seed === undefined && v.dice === undefined, 'B: in the attempt, no dice on the page', JSON.stringify(v));
        ok(await pb.evaluate(([id, pop, k]) => S.cities.find(x => x.id === id).pop === pop && !!S.players[ASYNC.view.config.scenario.idx].techs[k], [capT.id, capT.pop + 3, techK]), 'B: the attempt starts from the edited turn');
        await pb.evaluate(() => { if (typeof closeModal === 'function') closeModal(); MP.leaveToMenu && MP.leaveToMenu(); });
        await pb.goto(BASE + '/');
        await pb.waitForFunction(() => typeof SCENARIO !== 'undefined' && MP.user);
        await pb.evaluate(() => MP.showLobby());
        await pb.waitForSelector('.mph-scenario');
        await pb.waitForFunction(() => /Challenge „Durchhalten“/.test((document.getElementById('mph-running') || {}).textContent || ''), null, { timeout: 15000 });
        ok(true, 'list: the attempt labelled with the challenge');
        await pb.click('.mph-scenario');
        await pb.waitForSelector('#sc-code');
        await pb.fill('#sc-code', code.toLowerCase());
        await pb.click('#sc-code-form button');
        await pb.waitForSelector('#sc-continue', { timeout: 10000 });
        ok(/Dein Versuch läuft/.test(await pb.textContent('#sc-box')), 'by code: the running attempt to continue');
        ok(await pb.evaluate(() => !!document.getElementById('sc-report') && !document.getElementById('sc-unlist')), 'challenge dialog: ⚑ for others, no unlisting for players');
        await pb.click('#sc-fav');
        await pb.waitForFunction(() => /★ 1 Favorit/.test(document.getElementById('sc-fav').textContent), null, { timeout: 10000 });
        ok(true, 'challenge dialog: ★ marks a favourite');

        // the browser: search by the author, the favourites tab
        await pb.evaluate(() => SCENARIO.openHub());
        await pb.waitForSelector('#sc-q');
        await pb.fill('#sc-q', E.name);
        await pb.waitForFunction(() => /Durchhalten/.test((document.getElementById('sc-list') || {}).textContent || ''), null, { timeout: 10000 });
        const item = await pb.textContent('#sc-list li');
        ok(/Überlebe 3 Runden/.test(item) && item.includes(E.name) && /★ 1/.test(item) && /▶ 1/.test(item), 'browser: found by the author, goal, ★ and ▶', item.replace(/\s+/g, ' '));
        await pb.click('.sc-tab[data-tab="favorites"]');
        await pb.waitForFunction(() => /Durchhalten/.test(document.getElementById('sc-list').textContent) && document.getElementById('sc-bar').hidden === false, null, { timeout: 10000 });
        await pb.click('#sc-list .sc-fav');
        await pb.waitForFunction(() => !/Durchhalten/.test(document.getElementById('sc-list').textContent), null, { timeout: 10000 });
        ok(true, 'browser: favourites tab, unmarking takes it out');
        await pb.click('.sc-tab[data-tab="mine"]');
        await pb.waitForFunction(() => document.getElementById('sc-bar').hidden && /noch keine Challenge gemacht/.test(document.getElementById('sc-list').textContent), null, { timeout: 10000 });
        ok(true, 'browser: own challenges (none for B)');

        // English
        await pb.evaluate(() => { localStorage.setItem('hochciv.lang', 'en'); });
        await pb.goto(BASE + '/');
        await pb.waitForFunction(() => typeof SCENARIO !== 'undefined' && MP.user);
        await pb.evaluate(id => SCENARIO.open(id), scId);
        await pb.waitForSelector('#sc-continue', { timeout: 10000 });
        await pb.evaluate(() => SCENARIO.openHub());
        await pb.waitForSelector('#sc-list li, #sc-list .mph-empty');
        const missing = await pb.evaluate(() => HC_I18N.missing().filter(k => /Challenge|Ziel|Runden|Reich|Veröffentlich|Favorit|Browser|Melde/.test(k)));
        ok(!missing.length, 'English: no German left', missing.join(' | '));
        await pb.evaluate(() => localStorage.removeItem('hochciv.lang'));
        await ca.close(); await cb.close();
        ok(!errors.length, 'no page errors', errors.join(' | '));
    } catch (e) {
        ok(false, 'run', e.stack);
    } finally {
        await browser.close();
        const ids = users.map(u => `'${u.id}'`).join(',');
        if (ids) {
            sql(`DELETE FROM reports WHERE kind = 'scenario' AND "reporterId" IN (${ids})`);
            sql(`DELETE FROM scenario_favorites WHERE "userId" IN (${ids})`);
            sql(`DELETE FROM scenario_results WHERE "userId" IN (${ids})`);
            sql(`DELETE FROM scenarios WHERE "ownerId" IN (${ids})`);
            sql(`DELETE FROM async_games WHERE "hostUserId" IN (${ids})`);
            sql(`DELETE FROM users WHERE id IN (${ids})`);
        }
    }
    console.log(failed ? `\n${failed} check(s) failed` : '\nAll checks passed');
    process.exit(failed ? 1 : 0);
})();
