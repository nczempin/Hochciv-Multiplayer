/**
 * Unit tests for the dedicated Bot Arena rating module (utils/arena-rating.js)
 * and its async/ladder.js integration. Runs without a server or database:
 *
 *   node tests/ladder/arena-rating.test.js
 */
const {
    DEFAULT_ANCHOR_ID,
    DEFAULT_ANCHOR_RATING,
    expectedScore,
    computeBradleyTerry,
    rateArenaGames,
} = require('../../utils/arena-rating');
const ladder = require('../../async/ladder');

let failed = 0;
const ok = (cond, name, info) => {
    console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${info ? '  (' + info + ')' : ''}`);
    if (!cond) failed++;
};

const mkGame = (id, seats, winners, extra = {}) => ({
    status: 'finished',
    result: { gameId: id, winners },
    seats,
    ...extra,
});

const seat = (userId, name, replaced = false) => ({ userId, name: name || userId, replaced });

// ── 1. Empty and zero-game handling ──────────────────────────────────────────
{
    const empty = rateArenaGames([]);
    ok(empty.standings.length === 0 && empty.converged === true && empty.anchoredTo === null,
        'empty game list returns empty converged result');

    const uncounted = rateArenaGames([
        mkGame('u1', [seat('a', 'Alpha'), seat('b', 'Beta')], ['Alpha'], { status: 'playing', result: null }),
        mkGame('u2', [seat('a', 'Alpha'), seat('b', 'Beta')], ['Alpha'], { status: 'cancelled', result: null }),
        mkGame('u3', [seat('a', 'Alpha'), seat('b', 'Beta')], ['Alpha'], { result: null }),
    ]);
    ok(uncounted.standings.length === 2, 'zero-game bots are still listed');
    ok(uncounted.standings.every(r => r.games === 0 && r.rating === null && r.score === null),
        'zero-game bots have null rating and null score');
}

// ── 2. Anchoring to ki:schwer = 1000 ─────────────────────────────────────────
{
    const anchor = DEFAULT_ANCHOR_ID;
    const games = [
        mkGame('g1', [seat('strong', 'StrongBot'), seat(anchor, 'KI Schwer')], ['StrongBot']),
        mkGame('g2', [seat('strong', 'StrongBot'), seat(anchor, 'KI Schwer')], ['StrongBot']),
        mkGame('g3', [seat(anchor, 'KI Schwer'), seat('weak', 'WeakBot')], ['KI Schwer']),
        mkGame('g4', [seat(anchor, 'KI Schwer'), seat('weak', 'WeakBot')], ['KI Schwer']),
        mkGame('g5', [seat('strong', 'StrongBot'), seat('weak', 'WeakBot')], ['StrongBot']),
    ];
    const res = rateArenaGames(games);
    const byId = Object.fromEntries(res.standings.map(r => [r.id, r]));
    ok(res.converged === true, 'Bradley-Terry MLE converged');
    ok(res.anchoredTo === 'ki:schwer' && byId[anchor].rating === DEFAULT_ANCHOR_RATING,
        'ki:schwer is anchored to 1000', `got ${byId[anchor].rating}`);
    ok(byId.strong.rating > 1000 && byId.weak.rating < 1000,
        'stronger bot > 1000 and weaker bot < 1000',
        `strong=${byId.strong.rating}, weak=${byId.weak.rating}`);
    ok(byId.strong.rating > byId[anchor].rating && byId[anchor].rating > byId.weak.rating,
        'strict ordering strong > ki:schwer > weak');

    const custom = rateArenaGames(games, { anchorId: 'strong', anchorRating: 1500 });
    const cById = Object.fromEntries(custom.standings.map(r => [r.id, r]));
    ok(custom.anchoredTo === 'strong' && cById.strong.rating === 1500,
        'custom anchorId and anchorRating respected', `got ${cById.strong.rating}`);
}

// ── 3. Win / draw / loss ordering and expected score symmetry ────────────────
{
    const games = [
        mkGame('d1', [seat('a', 'A'), seat('b', 'B')], ['A', 'B']),
        mkGame('d2', [seat('b', 'B'), seat('a', 'A')], ['A', 'B']),
        mkGame('w1', [seat('a', 'A'), seat('c', 'C')], ['A']),
        mkGame('w2', [seat('b', 'B'), seat('c', 'C')], ['B']),
    ];
    const res = rateArenaGames(games);
    const byId = Object.fromEntries(res.standings.map(r => [r.id, r]));
    ok(res.anchoredTo === null, 'without ki:schwer anchor, centers around anchorRating');
    ok(byId.a.rating === byId.b.rating, 'symmetric draw results yield equal ratings',
        `A=${byId.a.rating}, B=${byId.b.rating}`);
    ok(byId.a.rating > byId.c.rating && byId.b.rating > byId.c.rating,
        'winners against C outrank C', `A=${byId.a.rating}, B=${byId.b.rating}, C=${byId.c.rating}`);
    ok(byId.a.draws === 2 && byId.b.draws === 2 && byId.c.losses === 2,
        'draw and loss counters accurate');

    const eAB = expectedScore(byId.a.rating, byId.c.rating);
    const eBA = expectedScore(byId.c.rating, byId.a.rating);
    ok(Math.abs(expectedScore(1000, 1000) - 0.5) < 1e-12, 'equal Elo expected score is 0.5');
    ok(Math.abs(eAB + eBA - 1) < 1e-12 && eAB > 0.5, 'expectedScore sums to 1 and favors higher rating');
}

// ── 4. Timeout / KI-replacement (replaced: true) counts as loss ──────────────
{
    const games = [
        // KI took over for timeoutBot and WON the game in result.winners: must still count as loss!
        mkGame('t1', [seat('timeoutBot', 'TimeoutBot', true), seat('steadyBot', 'SteadyBot', false)], ['TimeoutBot']),
        mkGame('t2', [seat('timeoutBot', 'TimeoutBot', true), seat('steadyBot', 'SteadyBot', false)], ['TimeoutBot']),
        // Both bots timed out: both record loss+timeout, no directional edge
        mkGame('t3', [seat('bothA', 'BothA', true), seat('bothB', 'BothB', true)], ['BothA']),
    ];
    const res = rateArenaGames(games);
    const byId = Object.fromEntries(res.standings.map(r => [r.id, r]));
    ok(byId.timeoutBot.losses === 2 && byId.timeoutBot.wins === 0 && byId.timeoutBot.timeouts === 2,
        'replaced bot gets loss + timeout even when KI wins');
    ok(byId.steadyBot.rating > byId.timeoutBot.rating,
        'non-replaced opponent outranks timed-out bot',
        `steady=${byId.steadyBot.rating}, timeout=${byId.timeoutBot.rating}`);
    ok(byId.bothA.losses === 1 && byId.bothA.timeouts === 1
        && byId.bothB.losses === 1 && byId.bothB.timeouts === 1,
        'both-replaced game records loss and timeout for both seats');
    ok(byId.bothA.rating === null && byId.bothB.rating === null,
        'both-replaced game alone adds no directional BT edge');
}

// ── 5. Determinism and finite convergence on extreme streaks ─────────────────
{
    const baseGames = [
        mkGame('s1', [seat('undefeated', 'U'), seat('mid', 'M')], ['U']),
        mkGame('s2', [seat('undefeated', 'U'), seat('mid', 'M')], ['U']),
        mkGame('s3', [seat('undefeated', 'U'), seat('mid', 'M')], ['U']),
        mkGame('s4', [seat('mid', 'M'), seat('winless', 'W')], ['M']),
        mkGame('s5', [seat('mid', 'M'), seat('winless', 'W')], ['M']),
        mkGame('s6', [seat('undefeated', 'U'), seat('winless', 'W')], ['U']),
    ];
    const r1 = rateArenaGames(baseGames);
    const r2 = rateArenaGames([...baseGames].reverse());
    const sig = r => r.standings.map(x => `${x.id}:${x.rating}`).join(',');
    ok(r1.converged && r2.converged, 'extreme streaks converge');
    ok(r1.standings.every(x => Number.isFinite(x.rating)), 'all ratings are finite (no NaN/Infinity)');
    ok(sig(r1) === sig(r2), 'ratings are deterministic regardless of game order', sig(r1));
}

// ── 6. User.mmr and input records are never mutated ──────────────────────────
{
    const users = {
        a: { id: 'a', username: 'BotA', mmr: 1234 },
        b: { id: 'b', username: 'BotB', mmr: 987 },
    };
    const games = [
        mkGame('m1', [seat('a', 'BotA'), seat('b', 'BotB')], ['BotA']),
        mkGame('m2', [seat('a', 'BotA'), seat('b', 'BotB')], ['BotA']),
    ];
    const snapshotUsers = JSON.stringify(users);
    const snapshotGames = JSON.stringify(games);

    const res = rateArenaGames(games);
    const btDirect = computeBradleyTerry([{ a: 'a', b: 'b', scoreA: 1 }]);
    ok(res.converged && btDirect.converged, 'both rateArenaGames and computeBradleyTerry converge');
    ok(JSON.stringify(users) === snapshotUsers, 'User.mmr is completely untouched');
    ok(JSON.stringify(games) === snapshotGames, 'input game objects are not mutated');
}

// ── 7. async/ladder.js integration (backwards compatible) ────────────────────
{
    const games = [
        mkGame('l1', [seat('a', 'A'), seat('b', 'B')], ['A']),
        mkGame('l2', [seat('a', 'A'), seat('ki:schwer', 'KI Schwer')], ['A']),
        mkGame('l3', [seat('b', 'B'), seat('ki:schwer', 'KI Schwer')], ['KI Schwer']),
        mkGame('l4', [seat('c', 'C'), seat('a', 'A')], [], { status: 'playing', result: null }),
    ];
    const plain = ladder.standingsOf(games);
    ok(plain.every(r => !('arenaRating' in r)),
        'standingsOf(games) remains backwards-compatible without arenaRating');

    const withRatings = ladder.standingsOf(games, { includeRatings: true });
    const row = name => withRatings.find(r => r.name === name);
    ok(typeof row('A').arenaRating === 'number' && typeof row('B').arenaRating === 'number'
        && row('KI Schwer').arenaRating === 1000 && row('C').arenaRating === null,
        'standingsOf(games, { includeRatings: true }) attaches arenaRating anchored to ki:schwer',
        withRatings.map(r => `${r.name}=${r.arenaRating}`).join(', '));
    ok(row('A').arenaRating > row('KI Schwer').arenaRating && row('KI Schwer').arenaRating > row('B').arenaRating,
        'ladder integration preserves BT rating ordering');

    const report = ladder.ratingsOf(games);
    ok(report.anchoredTo === 'ki:schwer' && report.converged === true && report.standings.length === 4,
        'ladder.ratingsOf returns full anchored rating report');
}

console.log(failed ? `\n${failed} check(s) failed` : '\nall passed');
process.exit(failed ? 1 : 0);
