/**
 * Shared game core of the code quality review (security/CODE_QUALITY_REVIEW.md, step 5), without
 * a server:
 *
 *   node tests/quality/gamecore.test.js
 *
 *   · CQ-01 one ranked rule and one seat result for live games and Rundenspiele (game-core/)
 *   · CQ-11 one KI placement with the bot fallback
 */
const fs = require('fs');
const path = require('path');
const config = require('../../config');
const { rankedError, isTileMap } = require('../../game-core/ranked');
const { seatResult } = require('../../game-core/result');
const { finalPoints } = require('../../utils/score');
const { autoPlaceSeat } = require('../../game-core/placement');

const ROOT = path.join(__dirname, '..', '..');
const src = f => fs.readFileSync(path.join(ROOT, f), 'utf8');

let failed = 0;
const ok = (cond, name, info) => {
    console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${info ? '  (' + info + ')' : ''}`);
    if (!cond) failed++;
};

// ── CQ-01 ────────────────────────────────────────────────────────────────────
function cq01() {
    const MAX = config.MAX_RANKED_EMPIRES;
    ok(rankedError('plaettchen', MAX) === null && rankedError('random', MAX) === null, 'CQ-01 the tile map may be ranked');
    ok(rankedError('0', 2) === 'Gewertete Spiele werden auf der Plättchenkarte gespielt.'
        && rankedError('marathon', 2) === rankedError('eigene', 2), 'CQ-01 other maps may not');
    ok(rankedError('plaettchen', MAX + 1) === `Gewertete Spiele haben höchstens ${MAX} Reiche.`, 'CQ-01 at most MAX_RANKED_EMPIRES');
    ok(isTileMap('random') && isTileMap('plaettchen') && !isTileMap('0'), 'CQ-01 isTileMap');
    // both paths use it, neither keeps its own copy
    const copies = ['sockets/game.js', 'async/logic.js'].filter(f => /werden auf der Plättchenkarte gespielt|haben höchstens/.test(src(f)));
    ok(copies.length === 0 && /rankedError\(/.test(src('sockets/game.js')) && /rankedError\(/.test(src('async/logic.js')),
        'CQ-01 live and Rundenspiel share the ranked rule', copies.join(', '));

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
    ok(['sockets/game.js', 'async/service.js'].every(f => /seatResult\(/.test(src(f)) && !/finalPoints\(/.test(src(f))),
        'CQ-01 live and Rundenspiel share the seat result');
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
    const copies = ['sockets/game.js', 'async/logic.js'].filter(f => /kiPlaceSeat/.test(src(f)));
    ok(copies.length === 0, 'CQ-11 no copies of the fallback left', copies.join(', '));
}

(async () => {
    cq01();
    cq11();
    console.log(failed ? `\n${failed} FAILED` : '\nall passed');
    process.exit(failed ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
