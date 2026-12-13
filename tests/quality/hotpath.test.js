/**
 * Hot path of the code quality review (security/CODE_QUALITY_REVIEW.md, step 4), without a server:
 *
 *   node tests/quality/hotpath.test.js
 *
 *   · CQ-08 stateForPlayer: no seed and no fixed dice, the game state stays as it is, and the
 *           client gets the whole rest – as a shallow copy, so its callers must serialize it at once
 *           and never change it.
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
    // the record for the analysis board comes only with the ended game (its start state holds the seed)
    ok(!('hist' in view) && !!S.hist, 'CQ-08 no record of the running game for the client');
    delete old.hist;
    ok(JSON.stringify(view) === JSON.stringify(old), 'CQ-08 the client gets everything else');
    ok(view.players === S.players, 'CQ-08 a shallow copy: no deep clone per update');
    // the callers send the view at once and keep nothing of it
    const fs = require('fs'), path = require('path');
    const src = f => fs.readFileSync(path.join(__dirname, '..', '..', f), 'utf8');
    const uses = (['sockets/game.js', 'async/logic.js', ...fs.readdirSync(path.join(__dirname, '..', '..', 'sockets/live')).map(f => 'sockets/live/' + f)].map(src).join('\n')).split('\n').filter(l => /stateForPlayer\(/.test(l));
    ok(uses.length === 4 && uses.every(l => /state: engine\.stateForPlayer|out\.state = ENG\(g\)\.stateForPlayer/.test(l)),
        'CQ-08 every caller puts the view straight into a payload', uses.length + ' uses');
}

console.log(failed ? `\n${failed} FAILED` : '\nall passed');
process.exit(failed ? 1 : 0);
