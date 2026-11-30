/**
 * Hot path of the code quality review (security/CODE_QUALITY_REVIEW.md, step 4), without a server:
 *
 *   node tests/quality/hotpath.test.js
 *
 *   · CQ-08 stateForPlayer: no seed and no fixed dice, the game state stays as it is, the
 *           client gets the whole rest, and the view is the client's own copy. The shallow copy the
 *           review suggests is deferred: it made broadcasts faster and the rematch test's game
 *           stalled (tests/rematch). This test pins the view for a later attempt.
 */
const engine = require('../../engine-adapter');

let failed = 0;
const ok = (cond, name, info) => {
    console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${info ? '  (' + info + ')' : ''}`);
    if (!cond) failed++;
};

// ── CQ-08 ────────────────────────────────────────────────────────────────────
{
    const S = engine.createGame({
        gameConfig: { mapKey: 'random', playerCount: 3, seed: 4242 },
        players: [0, 1, 2].map(i => ({ index: i, name: 'P' + i, civ: 'random', ability: 'random', kind: 'human' })),
    });
    S.fixedDice = [1, 2, 3];
    const before = JSON.stringify(S);
    const view = engine.stateForPlayer(S, 0);
    ok(!('seed' in view) && !('fixedDice' in view), 'CQ-08 no seed and no fixed dice for the client');
    ok(JSON.stringify(S) === before && S.seed !== undefined, 'CQ-08 the game state keeps everything');
    const old = JSON.parse(before);
    delete old.seed;
    delete old.fixedDice;
    ok(JSON.stringify(view) === JSON.stringify(old), 'CQ-08 the client gets everything else');
    view.players[0].name = 'changed';
    ok(S.players[0].name === 'P0', 'CQ-08 a change to the view does not reach the game state');
}

console.log(failed ? `\n${failed} FAILED` : '\nall passed');
process.exit(failed ? 1 : 0);
