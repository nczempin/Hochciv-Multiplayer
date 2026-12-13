/**
 * Overall statistics (F13: utils/facts.js, utils/gamestats.js, routes/stats.js, client/gamestats.js)
 * against the local docker setup:
 *
 *   docker compose -f docker-compose.local.yml up -d --build
 *   npm i --no-save playwright-core
 *   node tests/stats/overall.test.js [http://localhost:3000]
 *
 * 1. Facts with the engine: a KI game of three is played to its end, each turn's state kept like a
 *    replay. Checked: turn positions from the start player, winners, the round of each tech,
 *    victory type, barbarians left out; the fallback from a match record.
 * 2. Aggregation over made-up matches: win rates per nation, ability (also drafted ones) and turn
 *    position, which seats count (people, player-bots, both, the KI, all – player-bots marked
 *    from the match record), the filters, techs and wonders, winners vs. the others;
 *    normal, 1 gegen 1 and Marathon each on their own (also matches from a match record), or all.
 * 3. A real Korrespondenzspiel played to the end by the KI (finish-async.js in the container): its facts
 *    are computed from the replay and GET /api/stats counts it; filters are sanitised; the admin
 *    variant needs a login.
 * 4. The game page: menu button "Statistiken", the overlay with its tables, a filter, sorting by
 *    a column head, English.
 * 5. The account page: the admin tab "Statistiken" with the admin detail and the export.
 * 6. Personal statistics (F23): markAccounts (which seat is whose, a taken-over seat too), the
 *    aggregation over one account, GET /api/stats/player/:id, the account tab
 *    "Meine Statistiken" and the "📊 Statistiken" part of the player profile. Its test match is
 *    stored before the first request, as the server keeps the matches for a minute.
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
const sleep = ms => new Promise(r => setTimeout(r, ms));
const inServer = (code, env = {}) => execFileSync('docker', ['exec', '-i', '-w', '/app',
    ...Object.entries(env).flatMap(([k, v]) => ['-e', `${k}=${v}`]), CONTAINER, 'node', '-'], { input: code }).toString().trim();
const sql = q => execFileSync('docker', ['exec', 'hochciv-db', 'psql', '-U', 'hochciv', '-d', 'hochciv', '-tAc', q]).toString().trim();
// Matches written here from another process (inServer) don't reach the server's caches of match
// statistics; the local server's test hook drops them (TEST_HOOKS=on, docker-compose.local.yml).
const forgetCaches = () => fetch(BASE + '/api/test/reset', { method: 'POST' }).catch(() => null);
const PASSWORD = 'Test-' + crypto.randomBytes(6).toString('hex');
function makeUser(role = 'user') {
    const name = 'ovr_' + crypto.randomBytes(3).toString('hex');
    const id = inServer(`const { User } = require('./models'); const bcrypt = require('bcryptjs');
        User.create({ username: '${name}', email: '${name}@example.com', password_hash: bcrypt.hashSync('${PASSWORD}', 10),
            isActive: true, emailOtpEnabled: false, notifyEmail: false, role: '${role}' })
            .then(u => { console.log(u.id); process.exit(0); })`);
    return { name, id };
}

function facts() {
    const engine = require('../../engine-adapter');
    const Facts = require('../../utils/facts');
    const session = {
        gameConfig: { mapKey: '0', playerCount: 3, seed: 11, wonders: true, startPlayer: 1 },
        players: ['griechenland', 'england', 'russland'].map(civ => ({ civ, ability: 'basis', kind: 'ki', kiLevel: 'schwer' })),
    };
    const S = engine.createGame(session);
    const E = engine.getEngine();
    const states = [JSON.parse(JSON.stringify(S))];
    for (let n = 0; n < 400 && !S.over; n++) {
        engine.autoTurn(S);
        if (!E.finishTurn(S)) E.advanceTurn(S);
        states.push(JSON.parse(JSON.stringify(S)));
    }
    ok(!!S.over, 'engine: the KI game ends', `round ${S.round}`);
    const f = Facts.fromStates(states, null);
    ok(f.src === 'replay' && f.n === 3 && f.r === S.round && f.mode === 'normal' && f.wo === true, 'facts: the match', JSON.stringify({ n: f.n, r: f.r, mode: f.mode }));
    const start = S.startIdx;
    ok(f.p[start].pos === 1 && f.p.map(p => p.pos).sort().join() === '1,2,3', 'facts: turn positions count from the start player', `start ${start}: ${f.p.map(p => p.pos).join(',')}`);
    ok(f.p.every((p, i) => p.won === S.over.winners.includes(i)) && f.p.some(p => p.won), 'facts: the winners', S.over.how);
    ok(f.p.every((p, i) => Object.keys(p.t).sort().join() === Object.keys(S.players[i].techs).filter(k => S.players[i].techs[k]).sort().join()),
        'facts: every tech of the end state, with its round');
    ok(f.p.every(p => Object.values(p.t).every(r => r >= 1 && r <= S.round)) && f.p.some(p => Object.values(p.t).some(r => r > 1)),
        'facts: tech rounds lie within the game');
    // a tech that is new in frame j was researched in the turn of frame j-1, i.e. in its round
    const firstSeen = (i, k) => states.findIndex(st => st.players[i].techs[k]);
    const sample = f.p.flatMap((p, i) => Object.keys(p.t).map(k => [i, k])).slice(0, 20);
    ok(sample.every(([i, k]) => { const j = firstSeen(i, k); return f.p[i].t[k] === (j ? states[j - 1].round : states[0].round); }), 'facts: the round is the one of the turn that researched it');
    ok(['military', 'science', 'economy', 'culture', 'other'].includes(f.win), 'facts: victory type', f.win);
    ok(f.p.every((p, i) => Array.isArray(p.av) && Array.isArray(p.nav) && p.av.length && !p.av.some(k => p.nav.includes(k))
            && p.av.every(k => S.players[i].avail[k] || S.players[i].techs[k]) && p.nav.every(k => !S.players[i].avail[k] && !S.players[i].techs[k])
            && Object.keys(p.t).every(k => p.av.includes(k) || (E.techPool(S).find(t => t.k === k) || { age: 4 }).age > 3)),
        'facts: researchable (av) and rolled but not researchable (nav) techs', JSON.stringify(f.p.map(p => [p.av.length, p.nav.length])));
    ok(f.p.every((p, i) => p.c === S.cities.filter(c => c.owner === i).length && p.s === E.victoryScore(S, i).total && p.kind === 'ki' && p.lvl === 'schwer'),
        'facts: cities, score and KI level at the end');
    ok(Facts.victoryOf({ military: true }) === 'military' && Facts.victoryOf({ how: 'Forschungssieg (Singularität)' }) === 'science'
        && Facts.victoryOf({ how: 'Wirtschaftssieg (12 von 20 …) · Punktvergleich' }) === 'economy' && Facts.victoryOf({ how: 'Kultursieg (…)' }) === 'culture'
        && Facts.victoryOf({ how: 'x' }) === 'other' && Facts.victoryOf(null) === null, 'victoryOf: every victory type');
    // barbarians take no seat
    const withBarb = JSON.parse(JSON.stringify(states[states.length - 1]));
    withBarb.players.push({ civ: 'barbaren', kind: 'barbar', techs: {} });
    ok(Facts.fromStates([withBarb], null).n === 3, 'facts: barbarians are left out');
    const rec = Facts.fromRecord({ version: 'v88', durationRounds: 9, participants: [
        { civ: 'england', ability: 'basis', isBot: false, isWinner: true, scoreDetails: { total: 30, pop: 12 } },
        { civ: 'russland', ability: 'taiga', isBot: true, isWinner: false, scoreDetails: { total: 10, pop: 5 } }],
        stats: { players: [{ civ: 'england', slot: 0 }, { civ: 'russland', slot: 1 }], rounds: [{ r: 9, p: [{ c: 5, pop: 12, a: 1, d: 0 }, { c: 2, pop: 5, a: 0, d: 0 }] }] } });
    ok(rec.mode === 'duel' && rec.src === 'record' && rec.n === 2 && rec.p[0].won && rec.p[0].c === 5 && rec.p[0].s === 30 && rec.p[1].kind === 'ki' && rec.p[0].t === null && rec.p[0].pos === null,
        'facts: fallback from a match record (no techs, no positions)');
}

function aggregate() {
    const { aggregate } = require('../../utils/gamestats');
    const P = (civ, kind, pos, won, extra) => Object.assign({ civ, ab: 'basis', kind, lvl: null, pos, won, dead: false, s: won ? 30 : 10, c: won ? 6 : 2, pop: won ? 12 : 4, a: 1, w: won ? ['mauer'] : [], t: won ? { schrift: 2, mathematik: 3 } : { schrift: 4 } }, extra || {});
    const g = (n, mode, ver, players) => ({ id: crypto.randomUUID(), ver, f: { v: 1, src: 'replay', ver, r: 8, n, mode, win: 'economy', p: players } });
    const rec = (n, players) => ({ id: crypto.randomUUID(), ver: 'v88', f: { v: 1, src: 'record', ver: 'v88', r: 6, n, mode: null, win: null, p: players } });
    const old = { t: null, w: null };
    const rows = [
        g(4, 'normal', 'v93', [P('england', 'human', 1, true, { ab: 'kolonisten' }), P('russland', 'ki', 2, false), P('wikinger', 'ki', 3, false), P('griechenland', 'human', 4, false)]),
        g(4, 'normal', 'v96', [P('england', 'human', 2, false), P('russland', 'human', 1, true), P('wikinger', 'ki', 3, false), P('griechenland', 'ki', 4, false)]),
        g(3, 'normal', 'v96', [P('england', 'human', 1, true), P('russland', 'human', 2, false), P('wikinger', 'ki', 3, false)]),
        g(2, 'duel', 'v96', [P('england', 'human', 1, true), P('russland', 'human', 2, false)]),
        g(4, 'marathon', 'v96', [P('wikinger', 'human', 1, false, { ab: ['wikinger:basis', 'england:seemacht'] }), P('england', 'ki', 2, true), P('russland', 'ki', 3, false), P('griechenland', 'ki', 4, false)]),
        // from match records (no mode stored): two empires → 1 gegen 1, drafted abilities → Marathon
        rec(2, [P('england', 'human', null, true, old), P('russland', 'human', null, false, old)]),
        rec(4, [P('england', 'human', null, true, Object.assign({ ab: ['england:basis', 'russland:taiga'] }, old)),
            P('russland', 'ki', null, false, Object.assign({ ab: ['russland:basis', 'wikinger:basis'] }, old)),
            P('wikinger', 'ki', null, false, Object.assign({ ab: ['wikinger:basis', 'england:basis'] }, old)),
            P('griechenland', 'ki', null, false, Object.assign({ ab: ['griechenland:basis', 'england:basis'] }, old))]),
    ];
    const civ = (d, k) => d.civs.find(c => c.k === k) || { games: 0, wins: 0 };
    const ab = (d, c, k) => d.abilities.find(x => x.civ === c && x.k === k) || {};
    const every = aggregate(rows, {});
    ok(every.query.mode === 'all' && every.games === 7 && Object.keys(every.rounds.byMode).sort().join() === 'duel,marathon,normal',
        '"Alle": every game type together, each counted under its own', JSON.stringify(every.rounds.byMode));
    const h = aggregate(rows, { seats: 'humans', mode: 'normal' });
    ok(h.query.mode === 'normal' && h.games === 3 && h.seats === 6, 'normal games on their own – 3 matches, 6 human seats', `${h.games}/${h.seats}`);
    ok(civ(h, 'england').games === 3 && civ(h, 'england').wins === 2 && civ(h, 'russland').games === 2 && civ(h, 'russland').wins === 1, 'aggregate: win rate per nation', JSON.stringify(h.civs));
    const a = aggregate(rows, { seats: 'all', mode: 'normal' });
    ok(a.seats === 11 && civ(a, 'england').games === 3 && civ(a, 'wikinger').games === 3, 'aggregate: all seats count the KI too', `${a.seats}`);
    ok(ab(h, 'england', 'kolonisten').wins === 1 && ab(h, 'england', 'basis').games === 2, 'aggregate: abilities');
    ok(h.positions['4'].find(p => p.pos === 1).games === 2 && h.positions['4'].find(p => p.pos === 1).wins === 2 && h.positions['4'].find(p => p.pos === 2).wins === 0
        && h.positions['3'].find(p => p.pos === 1).wins === 1 && !h.positions['2'], 'aggregate: win rate per turn position, by number of empires', JSON.stringify(h.positions));
    ok(h.winners.won.cities === 6 && h.winners.lost.cities === 2 && h.winners.won.techs === 2 && h.winners.cities['6'] === 3, 'aggregate: winners vs. the others, cities of winners');
    const schrift = h.techs.list.find(t => t.k === 'schrift'), mathe = h.techs.list.find(t => t.k === 'mathematik');
    ok(h.techs.seats === 6 && h.techs.won === 3 && schrift.had === 6 && schrift.hadWon === 3 && schrift.round === 2 && mathe.had === 3, 'aggregate: technologies of winners and the others');
    ok(h.wonders.find(w => w.k === 'mauer').built === 3, 'aggregate: wonders and their builders');
    const duel = aggregate(rows, { mode: 'duel' }), mara = aggregate(rows, { mode: 'marathon' });
    ok(duel.games === 2 && civ(duel, 'england').wins === 2 && Object.keys(duel.rounds.byMode).join() === 'duel', '1 gegen 1 on its own (also the match record with two empires)', `${duel.games}`);
    ok(mara.games === 2 && ab(mara, 'england', 'seemacht').games === 1 && ab(mara, 'russland', 'taiga').wins === 1 && Object.keys(mara.rounds.byMode).join() === 'marathon',
        'Marathon on its own, drafted abilities counted for each (also from a match record)', `${mara.games}`);
    ok(aggregate(rows, { mode: 'normal', n: '3' }).games === 1 && aggregate(rows, { mode: 'normal', ver: 'v93' }).games === 1 && aggregate(rows, { mode: 'x' }).query.mode === 'all',
        'aggregate: filters by number of empires and version; an unknown game type means all');
    ok(h.filters.versions.join() === 'v96,v93,v88' && h.names.civ.england[0] === 'England' && h.names.tech.some(t => t[0] === 'singularitaet' && t[2] === 'Singularity'),
        'aggregate: versions and names (German, English, the Singularity)');
    const d = aggregate(rows, {}, true);
    ok(d.detail && d.detail.levels.length && d.detail.sources.replay === 5 && d.detail.sources.record === 2, 'aggregate: admin detail', JSON.stringify(d.detail && d.detail.sources));

    // researchable or not (facts av/nav): only seats that carry them count
    const av = (won, a, n) => P('england', 'human', 1, won, { av: a, nav: n });
    const ar = [g(2, 'duel', 'v113', [av(true, ['schrift', 'rad'], ['mathematik']), av(false, ['mathematik'], ['schrift', 'rad'])]),
        g(2, 'duel', 'v113', [av(true, ['schrift'], ['rad']), av(false, ['rad', 'schrift'], [])]),
        g(2, 'duel', 'v112', [P('england', 'human', 1, true), P('russland', 'human', 2, false)])];
    const ta = aggregate(ar, { seats: 'all' }, true).detail.techAvail, tk = k => ta.list.find(x => x.k === k);
    ok(ta.seats === 4 && tk('schrift').av === 3 && tk('schrift').avWon === 2 && tk('schrift').nav === 1 && tk('schrift').navWon === 0
        && tk('rad').av === 2 && tk('rad').avWon === 1 && tk('rad').nav === 2 && tk('rad').navWon === 1 && !aggregate(ar, {}).detail,
        'aggregate: admin detail – win rate with a tech researchable or not', JSON.stringify(ta));

    // player-bots play human seats; the match record marks them (participants[].botAccount)
    const { markPlayerBots } = require('../../utils/facts');
    const f = g(4, 'normal', 'v96', [P('england', 'human', 1, true), P('russland', 'human', 2, false, { ab: 'taiga' }),
        P('russland', 'human', 3, false), P('wikinger', 'ki', 4, false)]).f;
    const marked = markPlayerBots(f, [{ civ: 'england' }, { civ: 'russland', ability: 'basis', botAccount: true }, { civ: 'russland', ability: 'taiga' }, { civ: 'wikinger', isBot: true }]);
    ok(marked.p.map(p => !!p.pb).join() === 'false,false,true,false' && !f.p.some(p => p.pb) && markPlayerBots(f, []) === f,
        'markPlayerBots: the seat of the bot account (a nation twice: by ability), the facts themselves untouched', marked.p.map(p => !!p.pb).join());
    const one = [{ id: 'pb', ver: 'v96', f: marked }];
    const count = seats => { const x = aggregate(one, { seats }); return `${x.query.seats}:${x.seats}:${civ(x, 'england').games}`; };
    ok(count('humans') === 'humans:2:1' && count('bots') === 'bots:1:0' && count('players') === 'players:3:1' && count('ki') === 'ki:1:0' && count('all') === 'all:4:1' && count('x') === 'humans:2:1',
        'aggregate: people only, player-bots only, both, the KI only, all seats; unknown → people', ['humans', 'bots', 'players', 'ki', 'all'].map(count).join(' '));
    // the number of matches follows the seat filter: only matches a counted seat played in
    const kiOnly = { id: 'ki', ver: 'v96', f: g(2, 'duel', 'v96', [P('england', 'ki', 1, true), P('russland', 'ki', 2, false)]).f };
    const matches = seats => aggregate([...one, kiOnly], { seats }).games;
    ok(matches('humans') === 1 && matches('bots') === 1 && matches('players') === 1 && matches('ki') === 2 && matches('all') === 2
        && aggregate(rows, { seats: 'bots' }).games === 0 && aggregate(rows, { seats: 'humans' }).games === every.games,
        'aggregate: matches counted only where a seat of the filter played', ['humans', 'bots', 'players', 'ki', 'all'].map(matches).join(' '));
    // victory types: only the matches the selected group won (england, a person, won `one`; the KI won kiOnly)
    const wins = seats => Object.values(aggregate([...one, kiOnly], { seats }).victory).reduce((a, b) => a + b, 0);
    ok(wins('humans') === 1 && wins('bots') === 0 && wins('players') === 1 && wins('ki') === 1 && wins('all') === 2,
        'aggregate: victory types count the wins of the selected group', ['humans', 'bots', 'players', 'ki', 'all'].map(wins).join(' '));

    // personal statistics (F23): the account of each seat, from the match record
    const { markAccounts } = require('../../utils/facts');
    const two = g(3, 'normal', 'v96', [P('england', 'human', 1, true), P('russland', 'human', 2, false, { ab: 'taiga' }),
        P('russland', 'ki', 3, false)]).f;
    const acc = markAccounts(two, [{ civ: 'england', dbUserId: 'A' }, { civ: 'russland', ability: 'basis', replacedUserId: 'B', replaced: true },
        { civ: 'russland', ability: 'taiga', dbUserId: 'C' }, { civ: 'wikinger', isBot: true }]);
    ok(acc.p.map(p => p.uid).join() === 'A,C,B' && !two.p.some(p => p.uid) && markAccounts(two, []) === two,
        'markAccounts: players first (human seats), then a seat the KI took over; the facts themselves untouched', acc.p.map(p => p.uid).join());
    const mine = u => { const x = aggregate([{ id: 'u', ver: 'v96', f: acc }], { user: u, seats: 'all' }); return `${x.query.seats}:${x.games}:${x.seats}:${x.winners.won.seats}:${Object.keys(x.victory).length}`; };
    ok(mine('A') === 'user:1:1:1:1' && mine('B') === 'user:1:1:0:0' && mine('Z') === 'user:0:0:0:0',
        'aggregate { user }: only that account\'s seat, whatever "seats" says; victory types only of its wins', ['A', 'B', 'Z'].map(mine).join(' '));
}

/** A match of one account (F23), stored before the server reads the matches (it keeps them for a minute). */
function personalMatch() {
    const u = makeUser();
    const seat = (civ, kind, won, extra) => Object.assign({ civ, ab: 'basis', kind, lvl: kind === 'ki' ? 3 : null, pos: kind === 'ki' ? 2 : 1, won, dead: false,
        s: won ? 60 : 30, c: won ? 5 : 2, pop: won ? 14 : 6, a: 3, w: [], t: { landwirtschaft: 2 } }, extra);
    const f = { v: 1, src: 'replay', ver: 'v106', r: 24, n: 2, mode: 'duel', map: null, ev: false, wo: false, win: 'science', shared: false,
        p: [seat('england', 'human', true), seat('russland', 'ki', false)] };
    const parts = [{ name: u.name, dbUserId: u.id, dbUsername: u.name, civ: 'england', ability: 'basis', isWinner: true, points: 60 },
        { name: 'Russland', dbUserId: null, civ: 'russland', ability: 'basis', isBot: true, isWinner: false, points: 30 }];
    u.game = inServer(`const { Game } = require('./models');
        Game.create({ version: 'v106', durationRounds: 24, winnerUsername: '${u.name}', participants: ${JSON.stringify(parts)}, facts: ${JSON.stringify(f)} })
            .then(g => { console.log(g.id); process.exit(0); })`);
    return u;
}

async function personal(browser, errors, me) {
    try {
        await forgetCaches();
        const d = await (await fetch(`${BASE}/api/stats/player/${me.id}?seats=all&mode=duel`)).json();
        ok(d.query.seats === 'user' && d.games === 1 && d.seats === 1 && d.winners.won.seats === 1 && d.victory.science === 1 && d.civs.length === 1 && d.civs[0].k === 'england',
            'GET /api/stats/player/:id: only the account\'s seat in its matches', JSON.stringify({ q: d.query, games: d.games, seats: d.seats }));
        const none = await fetch(`${BASE}/api/stats/player/not-a-uuid`);
        ok(none.status === 404, 'GET /api/stats/player/:id: an id that is no account id → 404', String(none.status));
        // the account page: tab "Meine Statistiken"
        const ctx = await browser.newContext({ locale: 'de-DE' });
        const login = await ctx.request.post(BASE + '/api/auth/login', { data: { username: me.name, password: PASSWORD } });
        ok(login.status() === 200, 'personal: the player logs in');
        const page = await ctx.newPage();
        page.on('pageerror', e => errors.push('personal: ' + e.message));
        await page.goto(BASE + '/client/account.html#stats');
        await page.waitForSelector('#my-stats-body .hcg-tiles');
        const acc = await page.evaluate(() => ({
            tiles: [...document.querySelectorAll('#my-stats-body .hcg-tile')].map(t => t.textContent.replace(/\s+/g, ' ').trim()),
            seats: !!document.querySelector('#my-stats-body [data-hcg-q="seats"]'),
            h3: [...document.querySelectorAll('#my-stats-body h3')].map(h => h.textContent),
        }));
        ok(/^1\D/.test(acc.tiles[0]) && /^100%.*1 Sieg\)/.test(acc.tiles[1]) && !acc.seats && acc.h3.includes('Siege nach Siegart') && acc.h3.includes('Am Spielende'),
            'account page: "Meine Statistiken" over one\'s own match, no seat filter, won against lost', acc.tiles.join(' | ') + ' · ' + acc.h3.join(' · '));
        // the game page: the player profile has "📊 Statistiken"
        const game = await ctx.newPage();
        game.on('pageerror', e => errors.push('profile: ' + e.message));
        await game.goto(BASE + '/');
        await game.waitForFunction(() => window.PROFILE && window.GAMESTATS);
        await game.evaluate(id => PROFILE.open(id), me.id);
        await game.waitForSelector('#hcp-body .hcp-gs summary');
        await game.click('#hcp-body .hcp-gs summary');
        await game.waitForSelector('#hcp-body .hcp-gs-body .hcg-tiles');
        const prof = await game.$eval('#hcp-body .hcp-gs-body', el => ({ tiles: el.querySelector('.hcg-tile b').textContent, civ: el.querySelectorAll('.hcg-table')[1].textContent }));
        ok(prof.tiles === '1' && /England/i.test(prof.civ), 'profile: "📊 Statistiken" opens the player\'s statistics', JSON.stringify(prof));
        await ctx.close();
    } finally {
        sql(`DELETE FROM games WHERE id = '${me.game}'`);
        sql(`DELETE FROM users WHERE id = '${me.id}'`);
    }
}

async function rundenspiel() {
    const a = makeUser(), b = makeUser();
    let out = null;
    try {
        const res = inServer(fs.readFileSync(path.join(__dirname, 'finish-async.js'), 'utf8'),
            { USER_A: a.id, NAME_A: a.name, USER_B: b.id, NAME_B: b.name });
        out = JSON.parse(res.split('\n').pop());
        ok(out.status === 'finished' && out.game, 'Korrespondenzspiel: the KI played it to the end', `round ${out.round}`);
        let src = '';
        for (let n = 0; n < 40 && src !== 'replay'; n++) { await sleep(250); src = sql(`SELECT facts->>'src' FROM games WHERE id = '${out.game.id}'`); }
        ok(src === 'replay', 'Korrespondenzspiel: its facts come from the replay', src);
        const f = JSON.parse(sql(`SELECT facts FROM games WHERE id = '${out.game.id}'`));
        ok(f.n === 2 && f.p.every(p => p.pos && p.t) && f.p.filter(p => p.won).length >= 1 && f.r === out.round, 'Korrespondenzspiel: positions, techs, winner', JSON.stringify({ n: f.n, r: f.r, win: f.win }));
        // the API counts the match (its seats were taken over by the KI)
        await forgetCaches();
        const all = await (await fetch(`${BASE}/api/stats?seats=all`)).json();
        ok(all.games >= 1 && all.seats >= 2 && all.names && all.civs.length, 'GET /api/stats: counts the matches', `${all.games} matches`);
        const ver = await (await fetch(`${BASE}/api/stats?seats=all&mode=duel&ver=${f.ver}`)).json();
        ok(f.mode === 'duel' && ver.query.ver === f.ver && ver.query.mode === 'duel' && ver.games >= 1, 'GET /api/stats: filters', JSON.stringify(ver.query));
        const bad = await (await fetch(`${BASE}/api/stats?seats=x&n=9&mode=<b>&ver=1;drop`)).json();
        ok(bad.query.seats === 'humans' && bad.query.n === 'all' && bad.query.mode === 'all' && bad.query.ver === 'all', 'GET /api/stats: unknown filter values fall back to all');
        const pa = await (await fetch(`${BASE}/api/stats/player/${a.id}`)).json();
        ok(pa.games >= 1 && pa.seats === pa.games, 'GET /api/stats/player/:id: a seat the KI took over still counts for its player', JSON.stringify({ games: pa.games, seats: pa.seats }));
        const adm = await fetch(`${BASE}/api/admin/stats`);
        ok(adm.status === 401 || adm.status === 403, 'GET /api/admin/stats needs an admin', String(adm.status));
        ok(!JSON.stringify(all).includes(a.name) && !JSON.stringify(f).includes(a.id), 'the statistics carry no names or accounts');
    } finally {
        if (out && out.id) sql(`DELETE FROM async_games WHERE id = '${out.id}'`);
        sql(`DELETE FROM games WHERE participants::text LIKE '%${a.name}%'`);
        sql(`DELETE FROM users WHERE id IN ('${a.id}', '${b.id}')`);
    }
}

async function page(browser, errors) {
    const ctx = await browser.newContext({ locale: 'de-DE' });
    const p = await ctx.newPage();
    p.on('pageerror', e => errors.push(e.message));
    await p.goto(BASE + '/');
    await p.waitForSelector('#mp-overall-btn');
    ok(await p.textContent('#mp-overall-btn') === 'Statistiken', 'menu: button "Statistiken"');
    await p.click('#mp-overall-btn');
    await p.waitForSelector('#hcg-overlay.show #hcg-body .hcg-filters');
    await p.selectOption('[data-hcg-q="seats"]', 'all');
    await p.waitForSelector('[data-hcg-techs] table');
    const v = await p.evaluate(() => ({
        h3: [...document.querySelectorAll('#hcg-body h3')].map(h => h.textContent),
        civs: document.querySelectorAll('#hcg-body .hcg-table')[1].querySelectorAll('tbody tr').length,
        tiles: document.querySelector('.hcg-tile b').textContent,
    }));
    ok(v.h3.includes('Siegquote je Nation') && v.h3.includes('Siegquote je Startplatz') && v.h3.includes('Technologien') && v.civs >= 1,
        'overlay: sections with tables', v.h3.join(' · '));
    // sorting by a column head: numbers start high, a second click turns it round
    const col = async () => p.$$eval('#hcg-body .hcg-table', ts => [...ts[1].querySelectorAll('tbody tr')].map(r => +r.cells[1].textContent));
    await p.click('#hcg-body .hcg-table >> nth=1 >> thead th >> nth=1 >> button');
    const down = await col();
    await p.click('#hcg-body .hcg-table >> nth=1 >> thead th >> nth=1 >> button');
    const up = await col();
    const sorted = (a, s) => a.every((x, i) => !i || s * (x - a[i - 1]) >= 0);
    ok(down.length && sorted(down, -1) && sorted(up, 1)
        && await p.evaluate(() => document.querySelectorAll('#hcg-body .hcg-table')[1].querySelector('th[aria-sort]').getAttribute('aria-sort')) === 'ascending',
        'overlay: a column head sorts the table, a second click the other way', `${down.join(',')} / ${up.join(',')}`);
    const seatOpts = await p.$$eval('[data-hcg-q="seats"] option', os => os.map(o => o.value).join());
    ok(seatOpts === 'humans,bots,players,ki,all', 'overlay: the seat filter has people, player-bots, both, KI, all', seatOpts);
    await p.selectOption('[data-hcg-sort]', 'tree');
    ok(await p.$eval('[data-hcg-techs] tbody tr td', td => td.textContent.length > 0), 'overlay: the tech table re-sorts');
    await p.keyboard.press('Escape');
    ok(!(await p.isVisible('#hcg-overlay')), 'overlay: Escape closes it');
    // English
    await p.evaluate(() => { if (typeof switchLang === 'function') switchLang('en'); });
    await p.click('#mp-overall-btn');
    await p.waitForSelector('[data-hcg-techs] table');
    const en = await p.evaluate(() => ({ title: document.getElementById('hcg-title').textContent, h3: [...document.querySelectorAll('#hcg-body h3')].map(h => h.textContent) }));
    ok(en.title === 'Statistics' && en.h3.includes('Win rate by nation'), 'overlay: English', en.h3.join(' · '));
    await ctx.close();
}

async function adminTab(browser, errors) {
    const admin = makeUser('admin');
    try {
        const ctx = await browser.newContext({ locale: 'de-DE' });
        const login = await ctx.request.post(BASE + '/api/auth/login', { data: { username: admin.name, password: PASSWORD } });
        ok(login.status() === 200, 'admin logs in');
        const api = await ctx.request.get(BASE + '/api/admin/stats?seats=all');
        const d = await api.json();
        ok(api.status() === 200 && d.detail && d.detail.byVersion.length && d.detail.sources, 'GET /api/admin/stats: with the admin detail', JSON.stringify(d.detail && d.detail.sources));
        const exp = await ctx.request.get(BASE + '/api/admin/stats/export');
        const rows = await exp.json();
        ok(exp.status() === 200 && /attachment/.test(exp.headers()['content-disposition'] || '') && rows.length >= 1 && rows[0].facts && rows[0].facts.p,
            'GET /api/admin/stats/export: the raw facts as a download', `${rows.length} matches`);
        const re = await ctx.request.post(BASE + '/api/admin/stats/recompute');
        ok(re.status() === 403, 'recompute is for superadmins only', String(re.status()));
        const page = await ctx.newPage();
        page.on('pageerror', e => errors.push('account: ' + e.message));
        await page.goto(BASE + '/client/admin.html');
        const tab = page.locator('[data-target="tab-admin-stats"]');
        await tab.waitFor({ state: 'visible' });
        await tab.click();
        await page.waitForSelector('#admin-stats-body [data-hcg-recompute]');
        const h3 = await page.$$eval('#admin-stats-body h3', hs => hs.map(h => h.textContent));
        ok(h3.includes('Siegquote je Nation') && h3.includes('Admin') && await page.isVisible('#admin-stats-body a[href="/api/admin/stats/export"]'),
            'admin page: tab "Statistiken" with the public tables and the admin part', h3.join(' · '));
        await ctx.close();
    } finally {
        sql(`DELETE FROM users WHERE id = '${admin.id}'`);
    }
}

(async () => {
    facts();
    aggregate();
    const me = personalMatch();
    await rundenspiel();
    const { chromium } = require('playwright-core');
    const browser = await chromium.launch({ executablePath: BROWSER });
    const errors = [];
    try {
        await personal(browser, errors, me);
        await page(browser, errors);
        await adminTab(browser, errors);
        ok(errors.length === 0, 'no page errors', errors.join(' | '));
    } finally {
        await browser.close();
    }
    console.log(failed ? `\n${failed} check(s) failed` : '\nAll checks passed');
    process.exit(failed ? 1 : 0);
})().catch(err => { console.error(err); process.exit(1); });
