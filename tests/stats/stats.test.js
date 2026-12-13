/**
 * Post-game statistics (utils/stats.js, client/stats.js, routes/games.js) against the local docker
 * setup:
 *
 *   docker compose -f docker-compose.local.yml up -d --build
 *   npm i --no-save playwright-core
 *   node tests/stats/stats.test.js [http://localhost:3000]
 *
 * 1. Recording, directly with the engine: four KI empires play a game, record() is called after
 *    every turn – one point per round, the scores are victoryScore, events point at empires.
 * 2. Live game in the browser (a logged-in test account hosts, three KI empires, the host only
 *    ends turns): the end screen's "Statistik" with chart, legend, tooltip, key moments and
 *    table; the value selector (cities, techs, income of science, food and coins …; no stock –
 *    resources don't carry over between turns);
 *    the match record and GET /api/games/:id carry the same statistics; the player's profile and
 *    the match history on the account page draw the chart when the match is opened.
 * 4. Older statistics without income get it from the replay (Stats.enrich).
 * 3. Korrespondenzspiel (finish-async.js in the container): the KI plays a real game to its end through
 *    the service – statistics stored with the game, in the finished view and the match record.
 *
 * Test accounts and games are deleted afterwards. Uses an installed Chrome or Edge (no browser
 * download); set HOCHCIV_BROWSER to its path if it is not found.
 */
const { execFileSync } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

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
const inServer = (code, env = {}) => execFileSync('docker', ['exec', '-i', '-w', '/app',
    ...Object.entries(env).flatMap(([k, v]) => ['-e', `${k}=${v}`]), CONTAINER, 'node', '-'], { input: code }).toString().trim();
const sql = q => execFileSync('docker', ['exec', 'hochciv-db', 'psql', '-U', 'hochciv', '-d', 'hochciv', '-tAc', q]).toString().trim();
const PASSWORD = 'Test-' + crypto.randomBytes(6).toString('hex');
function makeUser() {
    const name = 'stat_' + crypto.randomBytes(3).toString('hex');
    const id = inServer(`const { User } = require('./models'); const bcrypt = require('bcryptjs');
        User.create({ username: '${name}', email: '${name}@example.com', password_hash: bcrypt.hashSync('${PASSWORD}', 10),
            isActive: true, emailOtpEnabled: false, notifyEmail: false })
            .then(u => { console.log(u.id); process.exit(0); })`);
    return { name, id };
}

function recording() {
    const engine = require('../../engine-adapter');
    const Stats = require('../../utils/stats');
    const session = {
        gameConfig: { mapKey: '0', playerCount: 4, seed: 7, wonders: true },
        players: ['griechenland', 'england', 'russland', 'wikinger'].map(civ => ({ civ, ability: 'basis', kind: 'ki', kiLevel: 'mittel' })),
    };
    const S = engine.createGame(session);
    const E = engine.getEngine();
    const names = S.players.map((p, i) => 'P' + i);
    let st = Stats.record(null, E, S, names);
    st = Stats.record(st, E, S, names);
    ok(st.rounds.length === 1 && st.rounds[0].r === 1, 'record: the start is the first point, twice in a round adds nothing');
    for (let n = 0; n < 400 && !S.over; n++) {
        engine.autoTurn(S);
        if (!E.finishTurn(S)) E.advanceTurn(S);
        st = Stats.record(st, E, S, names, !!S.over);
    }
    const rs = st.rounds.map(r => r.r);
    ok(S.over && st.final, 'record: the game ends, the last point is final', `round ${S.round}`);
    ok(rs.every((r, k) => k === 0 || r === rs[k - 1] + 1) && rs[rs.length - 1] === S.round, 'record: one point per round, up to the last', rs.join(','));
    const last = st.rounds[st.rounds.length - 1];
    ok(last.p.every((x, i) => x.s === E.victoryScore(S, i).total && x.c === S.cities.filter(c => c.owner === i).length),
        'record: the last point has the final scores and cities', last.p.map(x => x.s).join(','));
    ok(st.events.length > 0 && st.events.every(e => e.r >= 1 && e.r <= S.round && st.players[e.pi]), 'record: events with rounds and empires', st.events.map(e => e.k).join(','));
    ok(st.players.every((p, i) => p.name === 'P' + i && p.civ === S.players[i].civ), 'record: players with names and nations');
    ok(last.p.every((x, i) => S.players[i].dead || (x.ys === E.income(S, i).sci && x.yc === E.income(S, i).coins && !('rf' in x) && !('rs' in x))),
        'record: income per round of every empire, no stock', last.p.map(x => `${x.ys}/${x.yf}/${x.yc}`).join(' '));
    // enrich: points recorded without income and stock get them from the states (one per turn)
    const states = [];
    const S2 = engine.createGame(session);
    let st2 = Stats.record(null, E, S2, names);
    states.push(JSON.parse(JSON.stringify(S2)));
    for (let n = 0; n < 400 && !S2.over; n++) {
        engine.autoTurn(S2);
        if (!E.finishTurn(S2)) E.advanceTurn(S2);
        st2 = Stats.record(st2, E, S2, names, !!S2.over);
        states.push(JSON.parse(JSON.stringify(S2)));
    }
    const want = JSON.stringify(st2.rounds);
    st2.rounds.forEach(rd => rd.p.forEach(x => { for (const k of ['ys', 'yf', 'yc']) delete x[k]; }));
    const en = Stats.enrich(st2, E, states);
    ok(en && JSON.stringify(en.rounds) === want, 'enrich: income from the replay states, same as recorded');
    ok(Stats.enrich(en, E, states) === null, 'enrich: nothing to do a second time');
    const pub = Stats.publicStats(st);
    ok(!pub.owners && !pub.wonders && pub.rounds.length === st.rounds.length, 'publicStats: without the bookkeeping');
}

async function live(browser, errors) {
    const user = makeUser();
    try {
        const ctx = await browser.newContext({ locale: 'de-DE', viewport: { width: 1280, height: 900 } });
        const login = await ctx.request.post(BASE + '/api/auth/login', { data: { username: user.name, password: PASSWORD } });
        ok(login.status() === 200, 'live: the test account logs in');
        const page = await ctx.newPage();
        page.on('pageerror', e => errors.push(`live: ${e.message}`));
        await page.goto(BASE + '/');
        await page.waitForFunction(() => typeof MP !== 'undefined' && typeof STATS !== 'undefined');
        await page.evaluate(async name => {
            await MP.showLobby();
            MP.setMode('host');
            $('mp-n').value = name;                          // the lobby name (the legend shows it)
            await MP.host();
        }, 'Gastgeber');
        await page.waitForFunction(() => MP.active && MP.lobbyIndex === 0);
        await page.evaluate(() => MP.socket.emit('lobby:config', { playerCount: 4, kiCount: 3, mapKey: '0', wonders: true }));
        await page.waitForFunction(() => MP.gameConfig.playerCount === 4);
        await page.evaluate(() => MP.startGame());
        await page.waitForFunction(() => typeof S !== 'undefined' && S && document.getElementById('screen-game').classList.contains('show'));
        const driver = setInterval(() => page.evaluate(() => {
            if (S && !S.over && MP.isMyTurn() && MP._e !== S.round + ':' + S.cur) { MP._e = S.round + ':' + S.cur; closeModal(); MP.sendAction({ type: 'endTurn' }); }
        }).catch(() => { }), 200);
        await page.waitForFunction(() => S && S.over && document.querySelector('#hce-panel .hcs-plot svg'), null, { timeout: 300000 });
        clearInterval(driver);
        ok(true, 'live: the end screen opens on the tab "Punkteverlauf" with the chart');
        await page.waitForFunction(() => !document.getElementById('victory'), null, { timeout: 10000 });   // the full-screen win (client/victory.js)
        const view = await page.evaluate(() => ({
            lines: document.querySelectorAll('#hce-panel svg path[stroke-width="2"]').length,
            legend: [...document.querySelectorAll('#hce-panel .hcs-legend > span')].map(s => s.textContent.trim()),
            moments: document.querySelectorAll('#hce-panel .hcs-moments').length,
            rounds: MP.lastStats.rounds.length, final: MP.lastStats.final, owners: 'owners' in MP.lastStats,
        }));
        ok(view.lines === 4 && view.legend.length === 4, 'live: four lines, four legend entries', view.legend.join(' | '));
        ok(view.legend.some(l => l.startsWith('Gastgeber (')), 'live: the host is named in the legend (lobby name and nation)');
        ok(view.moments === 0, 'live: the key moments are not under the chart (tab "Chronik")', String(view.moments));
        ok(view.final && !view.owners && view.rounds >= 2, 'live: final statistics without bookkeeping', `${view.rounds} rounds`);
        const hit = await page.$('#hce-panel .hcs-hit');
        const bb = await hit.boundingBox();
        await page.mouse.move(bb.x + bb.width / 2, bb.y + bb.height / 2);
        const tip = await page.evaluate(() => { const t = document.querySelector('#hce-panel .hcs-tip'); return { hidden: t.hidden, rows: t.querySelectorAll('div:not(.hcs-tip-head)').length }; });
        ok(!tip.hidden && tip.rows === 4, 'live: the tooltip lists every empire', JSON.stringify(tip));
        await page.click('#hce-panel .hcs-table-btn');
        const rows = await page.evaluate(() => document.querySelectorAll('#hce-panel .hcs-tables table')[0].rows.length);
        ok(rows === view.rounds + 1, 'live: the table has a row per round', String(rows));
        // the value selector: every recorded value, the chart and the table follow it
        const metrics = await page.$$eval('#hce-panel .hcs-metric option', os => os.map(o => o.value));
        ok(['s', 'c', 'pop', 't', 'a', 'w', 'ys', 'yf', 'yc'].every(k => metrics.includes(k)) && !metrics.some(k => /^r[sfc]$/.test(k)), 'live: values to choose from (no stock)', metrics.join(','));
        await page.selectOption('#hce-panel .hcs-metric select', 'yc');
        const coins = await page.evaluate(() => ({
            title: document.querySelector('#hce-panel .hcs-title').textContent,
            lines: document.querySelectorAll('#hce-panel svg path[stroke-width="2"]').length,
            svgs: document.querySelectorAll('#hce-panel .hcs-plot > svg').length,
            table: document.querySelector('#hce-panel .hcs-tables h4').textContent,
            cell: document.querySelectorAll('#hce-panel .hcs-tables table')[0].rows[1].cells[1].textContent,
            want: String(MP.lastStats.rounds[0].p[MP.lastStats.players.findIndex(p => p.kind !== 'barbar')].yc),
        }));
        ok(coins.title === 'Münzen je Runde' && coins.lines === 4 && coins.svgs === 1, 'live: "Münzen je Runde" redraws the chart', JSON.stringify(coins));
        ok(coins.table === 'Münzen je Runde' && coins.cell === coins.want, 'live: the table follows the choice', `${coins.cell} / ${coins.want}`);
        // "Anteile je Runde": stacked shares to 100 %, for every value; kept on the device
        await page.selectOption('#hce-panel .hcs-metric select', 's');
        await page.check('#hce-panel .hcs-norm input');
        const share = await page.evaluate(() => {
            const t = document.querySelectorAll('#hce-panel .hcs-tables table')[0];
            const sum = [...t.rows[t.rows.length - 1].cells].slice(1).reduce((n, c) => n + (parseFloat(c.textContent) || 0), 0);
            return {
                areas: document.querySelectorAll('#hce-panel .hcs-area').length,
                lines: document.querySelectorAll('#hce-panel .hcs-plot path[stroke-width="2"]').length,
                top: [...document.querySelectorAll('#hce-panel .hcs-axis')].some(a => a.textContent === '100%'),
                head: document.querySelector('#hce-panel .hcs-tables h4').textContent, sum,
                kept: localStorage.getItem('hochciv.stats.norm'),
            };
        });
        ok(share.areas === 4 && share.lines === 0 && share.top, 'live: "Anteile je Runde" stacks the shares to 100 %', JSON.stringify(share));
        ok(/Anteile je Runde/.test(share.head) && Math.abs(share.sum - 100) <= 3 && share.kept === '1', 'live: the table shows the shares, the switch is kept', JSON.stringify(share));
        await page.mouse.move(bb.x + bb.width / 2, bb.y + bb.height / 2 + 1);
        const pct = await page.evaluate(() => [...document.querySelectorAll('#hce-panel .hcs-tip b')].map(b => b.textContent));
        ok(pct.length === 4 && pct.every(v => / %$/.test(v)), 'live: the tooltip in percent', pct.join(','));
        await page.selectOption('#hce-panel .hcs-metric select', 't');
        ok(await page.evaluate(() => document.querySelectorAll('#hce-panel .hcs-area').length) === 4, 'live: the switch applies to every value');
        await page.uncheck('#hce-panel .hcs-norm input');
        ok(await page.evaluate(() => document.querySelectorAll('#hce-panel .hcs-area').length === 0 && localStorage.getItem('hochciv.stats.norm') === '0'), 'live: off again – lines');
        await page.selectOption('#hce-panel .hcs-metric select', 'yc');

        // the other tabs (client/endscreen.js, Civ IV style)
        await page.click('#hce-panel [data-tab="demo"]');
        const demo = await page.evaluate(() => {
            const rows = [...document.querySelectorAll('#hce-panel .hce-demo tr')].slice(1).map(r => [...r.cells].map(c => c.textContent.trim()));
            const me = MP.playerIndex, pop = S.cities.filter(c => c.owner === me).reduce((n, c) => n + c.pop, 0);
            return { rows, pop, score: victoryScore(S, me).total };
        });
        const row = n => demo.rows.find(r => r[0] === n) || [];
        ok(demo.rows.length >= 7, 'demographics: a row per measure', demo.rows.map(r => r[0]).join(','));
        ok(row('Bevölkerung')[1] === String(demo.pop) && row('Punkte')[1] === String(demo.score), 'demographics: the own values', JSON.stringify([row('Bevölkerung'), row('Punkte')]));
        ok(demo.rows.every(r => r[2] === '–' || (+r[2] >= 1 && +r[2] <= 4)) && demo.rows.every(r => +r[3] >= +r[6]), 'demographics: rank 1–4, best ≥ worst');
        await page.click('#hce-panel [data-tab="wonders"]');
        const won = await page.evaluate(() => ({
            tables: document.querySelectorAll('#hce-panel table').length,
            wonders: (S.wonders || []).length, n: S.cities.filter(c => S.players[c.owner].kind !== 'barbar').length, rows: document.querySelectorAll('#hce-panel table')[0].rows.length,
            cities: document.querySelectorAll('#hce-panel table')[document.querySelectorAll('#hce-panel table').length - 1].rows.length,
        }));
        ok((won.wonders ? won.tables === 2 && won.rows === won.wonders + 1 : won.tables === 1) && won.cities === Math.min(5, won.n) + 1, 'wonders & cities: every wonder, the biggest cities', JSON.stringify(won));
        await page.click('#hce-panel [data-tab="chronicle"]');
        const chron = await page.evaluate(() => ({ n: document.querySelectorAll('#hce-panel .hcs-moments li').length, last: document.querySelector('#hce-panel .hcs-moments li:last-child').textContent }));
        ok(chron.n >= 2 && /gewinnt|gewinnen/.test(chron.last), 'chronicle: the key moments and the end', `${chron.n}: ${chron.last}`);
        // Zeitraffer: the stored match round by round – map, points, log; the slider steps
        await page.waitForFunction(() => MP.lastRecord, null, { timeout: 30000 });
        await page.click('#hce-panel [data-tab="timelapse"]');
        await page.waitForSelector('#hce-panel .hce-tl-map g', { timeout: 30000 });
        const tl = await page.evaluate(async () => {
            const n = ENDSCREEN.frames.length;
            const r = document.querySelector('.hce-tl-range');
            r.value = 0; r.dispatchEvent(new Event('input'));
            const first = { round: document.querySelector('.hce-tl-round').textContent, lines: document.querySelectorAll('.hce-tl-lines .logline').length };
            r.value = n - 1; r.dispatchEvent(new Event('input'));
            return { n, first, last: document.querySelector('.hce-tl-round').textContent, lines: document.querySelectorAll('.hce-tl-lines .logline').length,
                score: document.querySelectorAll('.hce-tl-score polygon').length, worlds: document.querySelectorAll('[id=world]').length, playing: !!ENDSCREEN.tl.timer };
        });
        ok(tl.n >= 2 && /^Runde 1$/.test(tl.first.round) && /Ende/.test(tl.last), 'Zeitraffer: one frame per round, the slider goes from round 1 to the end', `${tl.n}: ${tl.first.round} … ${tl.last}`);
        ok(tl.lines > tl.first.lines && tl.score >= 2, 'Zeitraffer: the log grows, the points of all empires', `${tl.first.lines} → ${tl.lines} lines, ${tl.score} areas`);
        ok(tl.worlds === 1 && !tl.playing, 'Zeitraffer: the game map keeps its id, the slider stops playing', `${tl.worlds} #world`);
        await page.click('#hce-panel [data-tab="graph"]');

        // the match record and the API
        await page.waitForTimeout(1500);
        const gameId = sql(`SELECT id FROM games WHERE participants::text LIKE '%${user.name}%' ORDER BY "createdAt" DESC LIMIT 1`);
        const stored = Number(sql(`SELECT jsonb_array_length(stats->'rounds') FROM games WHERE id = '${gameId}'`));
        ok(stored === view.rounds, 'live: stored with the match', `${stored} rounds`);
        const api = await (await ctx.request.get(BASE + '/api/games/' + gameId)).json();
        ok(api.stats && api.stats.rounds.length === view.rounds && api.players.length === 4, 'GET /api/games/:id: the match with its statistics');
        ok((await ctx.request.get(BASE + '/api/games/not-a-uuid')).status() === 404, 'GET /api/games/:id: 404 for a bad id');

        // the profile draws the chart when the match is opened
        await page.evaluate(id => { closeModal(); PROFILE.open(id); }, user.id);
        await page.waitForSelector('#hcp-body .hcp-game summary');
        await page.click('#hcp-body .hcp-game summary');
        await page.waitForSelector('#hcp-body .hcp-chart svg', { timeout: 10000 });
        ok(await page.evaluate(() => document.querySelectorAll('#hcp-body .hcp-chart svg path[stroke-width="2"]').length) === 4, 'profile: the opened match shows the chart');

        // the match history on the account page: clicking the match shows its chart
        const acc = await ctx.newPage();
        acc.on('pageerror', e => errors.push(`account: ${e.message}`));
        await acc.goto(BASE + '/client/account.html');
        await acc.click('[data-target="tab-history"]');
        await acc.waitForSelector('#table-history tbody tr[onclick]');
        await acc.click('#table-history tbody tr[onclick]');
        await acc.waitForSelector('#hm-stats .hcs-plot svg', { timeout: 10000 });
        const hist = await acc.evaluate(() => ({
            lines: document.querySelectorAll('#hm-stats svg path[stroke-width="2"]').length,
            legend: [...document.querySelectorAll('#hm-stats .hcs-legend > span')].map(s => s.textContent.trim()),
            colours: [...document.querySelectorAll('#hm-stats svg path[stroke-width="2"]')].map(p => p.getAttribute('stroke')),
            options: document.querySelectorAll('#hm-stats .hcs-metric option').length,
        }));
        ok(hist.lines === 4 && hist.options === 9, 'history: the clicked match shows the chart with the value selector', JSON.stringify({ lines: hist.lines, options: hist.options }));
        ok(hist.legend.some(l => l.startsWith('Gastgeber (')) && hist.legend.every(l => !/\((griechenland|england|russland|wikinger)\)/.test(l)) && !hist.colours.includes('#888'),
            'history: nation names and colours without the game', hist.legend.join(' | '));
        await acc.selectOption('#hm-stats .hcs-metric select', 't');
        ok(await acc.textContent('#hm-stats .hcs-title') === 'Technologien', 'history: another value can be chosen');
        await ctx.close();
    } finally {
        sql(`DELETE FROM games WHERE participants::text LIKE '%${user.name}%'`);
        sql(`DELETE FROM users WHERE id = '${user.id}'`);
    }
}

function rundenspiel() {
    const a = makeUser(), b = makeUser();
    let out = null;
    try {
        const res = inServer(fs.readFileSync(path.join(__dirname, 'finish-async.js'), 'utf8'),
            { USER_A: a.id, NAME_A: a.name, USER_B: b.id, NAME_B: b.name });
        out = JSON.parse(res.split('\n').pop());
        ok(out.status === 'finished', 'Korrespondenzspiel: the KI played it to the end', `round ${out.round}`);
        const rs = out.stats ? out.stats.rounds : [];
        ok(out.stats && out.stats.final && rs[0] === 1 && rs[rs.length - 1] === out.round, 'Korrespondenzspiel: statistics stored with the game, start to end', rs.join(','));
        ok(out.stats && out.stats.players.includes(a.name) && out.stats.players.includes(b.name), 'Korrespondenzspiel: the players are named', out.stats && out.stats.players.join(', '));
        ok(out.viewStats === rs.length, 'Korrespondenzspiel: the finished view has them (without bookkeeping)');
        ok(out.firstOver && out.firstOver.status === 'finished' && out.firstOver.stats && out.firstOver.record, 'Korrespondenzspiel: the first view of the end already has the statistics and the match', JSON.stringify(out.firstOver));
        ok(out.game && out.game.rounds === rs.length && !out.game.owners, 'Korrespondenzspiel: the match record has them', JSON.stringify(out.game));
    } finally {
        if (out && out.id) sql(`DELETE FROM async_games WHERE id = '${out.id}'`);
        sql(`DELETE FROM games WHERE participants::text LIKE '%${a.name}%'`);
        sql(`DELETE FROM users WHERE id IN ('${a.id}', '${b.id}')`);
    }
}

(async () => {
    recording();
    rundenspiel();
    const { chromium } = require('playwright-core');
    const browser = await chromium.launch({ executablePath: BROWSER });
    const errors = [];
    try {
        await live(browser, errors);
        ok(errors.length === 0, 'no page errors', errors.join(' | '));
    } finally {
        await browser.close();
    }
    console.log(failed ? `\n${failed} check(s) failed` : '\nAll checks passed');
    process.exit(failed ? 1 : 0);
})().catch(err => { console.error(err); process.exit(1); });
