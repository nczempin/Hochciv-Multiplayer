/**
 * Shared game core of the code quality review (security/CODE_QUALITY_REVIEW.md, step 5), without
 * a server:
 *
 *   node tests/quality/gamecore.test.js
 *
 *   · CQ-01 one ranked rule and one seat result for live games and Korrespondenzspiele (game-core/)
 *   · CQ-03 Korrespondenzspiele take random as the tile map, so ranked works as in live games
 *   · CQ-11 one KI placement with the bot fallback
 *   · CQ-12 penalties booked through Rating.penalize, in one transaction
 *   · CQ-18 async/service.js and sockets/game.js require their modules at load time
 */
const fs = require('fs');
const path = require('path');
const config = require('../../config');
const { rankedError, isTileMap } = require('../../game-core/ranked');
const { seatResult } = require('../../game-core/result');
const { finalPoints } = require('../../utils/score');
const { autoPlaceSeat } = require('../../game-core/placement');

const ROOT = path.join(__dirname, '..', '..');
// a folder: all its files (sockets/live: the areas of sockets/game.js, CQ-09)
const src = f => (fs.statSync(path.join(ROOT, f)).isDirectory()
    ? fs.readdirSync(path.join(ROOT, f)).map(n => src(f + '/' + n)).join('\n')
    : fs.readFileSync(path.join(ROOT, f), 'utf8'));
const live = () => src('sockets/game.js') + '\n' + src('sockets/live');

let failed = 0;
const ok = (cond, name, info) => {
    console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${info ? '  (' + info + ')' : ''}`);
    if (!cond) failed++;
};

// ── CQ-01 ────────────────────────────────────────────────────────────────────
function cq01() {
    const MAX = config.MAX_RANKED_EMPIRES;
    ok(rankedError('plaettchen', MAX) === null && rankedError('random', MAX) === null, 'CQ-01 the tile map may be ranked');
    ok(rankedError('0', 2).error === 'Gewertete Spiele werden auf der Plättchenkarte gespielt.'
        && rankedError('marathon', 2).code === rankedError('eigene', 2).code, 'CQ-01 other maps may not');
    ok(rankedError('plaettchen', MAX + 1).error === `Gewertete Spiele haben höchstens ${MAX} Reiche.`, 'CQ-01 at most MAX_RANKED_EMPIRES');
    ok(isTileMap('random') && isTileMap('plaettchen') && !isTileMap('0'), 'CQ-01 isTileMap');
    // both paths use it, neither keeps its own copy
    const copies = ['sockets/game.js', 'sockets/live', 'async/logic.js'].filter(f => /werden auf der Plättchenkarte gespielt|haben höchstens/.test(src(f)));
    ok(copies.length === 0 && /rankedError\(/.test(live()) && /rankedError\(/.test(src('async/logic.js')),
        'CQ-01 live and Korrespondenzspiel share the ranked rule', copies.join(', '));

    // seat result: winner, score, points
    const E = { victoryScore: (S, i) => (i === 2 ? (() => { throw new Error('x'); })() : { total: 10 + i }) };
    const S = { over: { winners: [1] } };
    const r0 = seatResult(E, S, 0, 'rom'), r1 = seatResult(E, S, 1, 'rom');
    ok(!r0.isWinner && r0.points === finalPoints({ total: 10 }, false) && r1.isWinner && r1.points === finalPoints({ total: 11 }, true),
        'CQ-01 seatResult: points and the winner bonus');
    const err = console.error; console.error = () => {};
    const r2 = seatResult(E, S, 2, 'rom');
    console.error = err;
    ok(r2.scoreDetails === null && !r2.isWinner, 'CQ-01 seatResult: a failing score is null');
    ok(seatResult(E, S, -1, 'rom').scoreDetails === null, 'CQ-01 seatResult: a seat not in the state has no score');
    ok(seatResult(E, { over: { id: 'rom' } }, 0, 'rom').isWinner && !seatResult(E, { over: { id: 'rom' } }, 0, 'gallier').isWinner,
        'CQ-01 seatResult: very old engines ({ id: civ })');
    ok(['sockets/live', 'async/service.js'].every(f => /seatResult\(/.test(src(f)) && !/finalPoints\(/.test(src(f))),
        'CQ-01 live and Korrespondenzspiel share the seat result');
}

// ── CQ-03 ────────────────────────────────────────────────────────────────────
function cq03() {
    const L = require('../../async/logic');
    ok(L.mapKeyOf('random') === 'plaettchen' && L.mapKeyOf('plaettchen') === 'plaettchen' && L.mapKeyOf('marathon') === 'marathon'
        && L.mapKeyOf('nope') === '0', 'CQ-03 Korrespondenzspiele: random is the tile map, unknown keys the classic one');
    const create = mapKey => L.create({ id: 'u1', username: 'A' }, { config: { mapKey, ranked: true, playerCount: 2, kiCount: 0 } });
    const r = create('random');
    ok(!r.error && r.g.config.mapKey === 'plaettchen' && r.g.config.ranked, 'CQ-03 a ranked Korrespondenzspiel on random, as in a live game', r.error);
    ok(create('0').error === 'Gewertete Spiele werden auf der Plättchenkarte gespielt.', 'CQ-03 the classic map still is not ranked');
    ok(/L\.mapKeyOf\(gc\.mapKey\)/.test(src('async/service.js')), 'CQ-03 fromLive uses the same map rule');
}

// ── CQ-11 ────────────────────────────────────────────────────────────────────
function cq11() {
    const calls = [];
    const E = ki => ({
        ...(ki ? { kiPlaceSeat: (plan, seat, pick, setup) => { calls.push(['ki', pick.civ, setup]); return ki === 'fail' ? 'nothing' : null; } } : {}),
        botPlaceSeat: (plan, seat, rnd) => calls.push(['bot', rnd]),
    });
    autoPlaceSeat(E('ok'), {}, {}, { civ: 'rom' }, 'S', 'R');
    ok(JSON.stringify(calls) === JSON.stringify([['ki', 'rom', 'S']]), 'CQ-11 the KI places');
    calls.length = 0;
    autoPlaceSeat(E('fail'), {}, {}, { civ: 'rom' }, 'S', 'R');
    ok(JSON.stringify(calls) === JSON.stringify([['ki', 'rom', 'S'], ['bot', 'R']]), 'CQ-11 bot rules when the KI finds nothing');
    calls.length = 0;
    autoPlaceSeat(E(null), {}, {}, { civ: 'rom' }, 'S', 'R');
    ok(JSON.stringify(calls) === JSON.stringify([['bot', 'R']]), 'CQ-11 bot rules for engines without kiPlaceSeat');
    const copies = ['sockets/game.js', 'sockets/live', 'async/logic.js'].filter(f => /kiPlaceSeat/.test(src(f)));
    ok(copies.length === 0, 'CQ-11 no copies of the fallback left', copies.join(', '));
}

// ── CQ-12 ────────────────────────────────────────────────────────────────────
// utils/rating.js against stand-in models: which updates run, in which transaction
async function cq12() {
    const models = path.join(ROOT, 'models', 'index.js');
    const updates = [];
    let opened = 0;
    require.cache[models] = { id: models, filename: models, loaded: true, exports: {
        sequelize: { literal: s => ({ sql: s }), transaction: async fn => { opened++; return fn('T' + opened); } },
        User: { update: async (fields, opts) => { updates.push({ fields, id: opts.where.id, t: opts.transaction }); } },
        Game: {},
    } };
    delete require.cache[require.resolve('../../utils/rating')];
    const Rating = require('../../utils/rating');
    await Rating.penalize(['a', 'b'], 15);
    ok(opened === 1 && updates.length === 2 && updates.every(u => u.t === 'T1'), 'CQ-12 penalize: all accounts in one transaction');
    ok(updates.every(u => u.fields.mmr.sql === 'GREATEST("mmr" - 15, 0)' && u.fields.gamesPlayed.sql === '"gamesPlayed" + 1'),
        'CQ-12 penalize: −15 MMR, not below 0, and a played game');
    updates.length = 0;
    await Rating.penalize(['c'], 0, { transaction: 'OUTER' });
    ok(opened === 1 && updates.length === 1 && updates[0].t === 'OUTER' && !('mmr' in updates[0].fields),
        'CQ-12 penalize: in the caller\'s transaction; without mmr only the played game');
    // a ranked result without a penalty (the usual end of a game, tests/score/win-bonus)
    const m = require.cache[models].exports;
    Object.assign(m.sequelize, { transaction: async fn => fn({ LOCK: { UPDATE: 'U' } }) });
    m.User.findAll = async () => [];
    m.Game.create = async fields => ({ id: 'g1', ...fields });
    let booked = null;
    try {
        booked = await Rating.book({ players: [{ dbUserId: 'a', isWinner: true, points: 10 }, { dbUserId: 'b', isWinner: false, points: 5 }],
            ranked: true, record: () => ({}) });
    } catch (e) { booked = e; }
    ok(booked && booked.id === 'g1', 'CQ-12 book: a ranked game without a penalty', booked instanceof Error ? booked.message : '');
    delete require.cache[models];
    delete require.cache[require.resolve('../../utils/rating')];
    ok(!/GREATEST/.test(src('async/service.js')) && /Rating\.penalize\(/.test(src('async/service.js')),
        'CQ-12 the Korrespondenzspiel penalties go through Rating.penalize');
}

// ── CQ-18 ────────────────────────────────────────────────────────────────────
function cq18() {
    const inline = ['async/service.js', 'sockets/game.js', 'sockets/live'].map(f => [f, src(f).split('\n').filter(l => /require\(/.test(l) && !/^(const|let) /.test(l)).length])
        .filter(([, n]) => n).map(([f, n]) => f + ': ' + n);
    ok(inline.length === 0, 'CQ-18 no inline requires left', inline.join(', '));
    const s = require('../../async/service');
    ok(['fromLive', 'flushAll'].every(k => typeof s[k] === 'function') && typeof require('../../async/ladder').book === 'function'
        && typeof require('../../utils/challenge').recordResult === 'function', 'CQ-18 the modules load completely');
}

(async () => {
    cq01();
    cq18();
    cq03();
    cq11();
    await cq12();
    console.log(failed ? `\n${failed} FAILED` : '\nall passed');
    process.exit(failed ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
