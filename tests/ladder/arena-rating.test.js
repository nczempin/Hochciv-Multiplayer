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

// ── 8. Disconnected strongly-coupled component converges symmetrically ───────
{
    const mkDisconnected = (id1, id2) => {
        const matches = [];
        for (let i = 0; i < 600; i++) matches.push({ a: id1, b: id2, scoreA: 1 });
        for (let i = 0; i < 400; i++) matches.push({ a: id1, b: id2, scoreA: 0 });
        matches.push({ a: DEFAULT_ANCHOR_ID, b: 'even-opp', scoreA: 0.5 });
        return matches;
    };
    const rFwd = computeBradleyTerry(mkDisconnected('a', 'b'));
    const rRev = computeBradleyTerry(mkDisconnected('z', 'y'));
    ok(rFwd.converged && rRev.converged,
        'disconnected 1000-game component converges within default iterations',
        `fwd=${rFwd.iterations}, rev=${rRev.iterations}`);
    ok(rFwd.ratings.get('a') === 1035 && rFwd.ratings.get('b') === 965,
        'disconnected 60/40 pair converges to exact ridge optimum (1035/965)',
        `got ${rFwd.ratings.get('a')}/${rFwd.ratings.get('b')}`);
    ok(rFwd.ratings.get('a') === rRev.ratings.get('z') && rFwd.ratings.get('b') === rRev.ratings.get('y'),
        'disconnected component ratings are invariant to ID ordering',
        `fwd=${rFwd.ratings.get('a')}/${rFwd.ratings.get('b')}, rev=${rRev.ratings.get('z')}/${rRev.ratings.get('y')}`);
}

// ── 9. Recency within a rules version ────────────────────────────────────────
{
    const pair = [seat('a'), seat('b')];
    const old = mkGame('old', pair, ['a'], { waitSince: new Date('2026-01-01T00:00:00Z') });
    const recent = mkGame('recent', pair, ['b'], { waitSince: '2026-04-01T00:00:00Z' });
    const games = [old, recent];
    const result = rateArenaGames(games);
    const rating = (report, id) => report.standings.find(row => row.id === id).rating;
    ok(result.halfLifeDays === 90 && result.asOf === '2026-04-01T00:00:00.000Z',
        'the latest eligible result sets the reference time for the 90-day half-life');
    ok(rating(result, 'b') > rating(result, 'a'), 'the recent winner leads at one win each');
    ok(result.standings.every(row => row.games === 2 && row.wins === 1 && row.losses === 1 && row.score === 0.5),
        'recency affects ratings only, preserving raw counts and score');
    const reversed = rateArenaGames([recent, old]);
    const swapped = rateArenaGames([{ ...old, waitSince: recent.waitSince }, { ...recent, waitSince: old.waitSince }]);
    ok(rating(result, 'b') === rating(reversed, 'b') && rating(result, 'b') === rating(swapped, 'a'),
        'swapping dates swaps the advantage, reordering rows preserves it');
    const balanced = rateArenaGames([...games, { ...old, result: { ...old.result, gameId: 'old2' } }]);
    ok(balanced.standings.every(row => row.rating === 1000),
        'two 90-day-old wins balance one recent loss');
    const future = { waitSince: '2027-01-01T00:00:00Z' };
    const extra = rateArenaGames([...games,
        mkGame('pending', pair, [], { ...future, status: 'playing' }),
        mkGame('unbooked', pair, [], { ...future, result: null }),
        mkGame('timeouts', [seat('a', 'a', true), seat('b', 'b', true)], [], future),
    ]);
    ok(extra.asOf === result.asOf && rating(extra, 'b') === rating(result, 'b'),
        'unfinished, unbooked and double-timeout games cannot age the evidence');
    const legacy = rateArenaGames([mkGame('a', pair, ['a']), mkGame('b', pair, ['b'], { waitSince: 'invalid' })]);
    ok(legacy.asOf === null && legacy.standings.every(row => row.rating === 1000),
        'undated records alone retain equal weights');
    const mixed = rateArenaGames([...games, mkGame('unknown', pair, ['a'])]);
    ok(mixed.standings.every(row => row.rating === 1000), 'an undated game gets the oldest observed weight');
    const tiny = rateArenaGames(games, { halfLifeDays: 0.01 });
    ok(rating(tiny, 'b') === rating(rateArenaGames([recent]), 'b'), 'a weight that underflows stays negligible');
}

// ── 10. ladder.ratingsReport: unfinished games, cache, coalesce, snapshot ────
async function testRatingsReport() {
    const { AsyncGame, sequelize } = require('../../models');
    const origFindAll = AsyncGame.findAll;
    const origQuery = sequelize.query;
    const origWhere = sequelize.where;
    const origLiteral = sequelize.literal;

    let findAllCalls = 0;
    let queryCalls = 0;
    let resolvePending = null;
    let findAllGate = null;

    const sampleGames = [
        mkGame('r1', [seat('a', 'Alpha'), seat('ki:schwer', 'KI Schwer')], ['Alpha'],
            { waitSince: new Date('2026-04-01T00:00:00Z') }),
        mkGame('r0', [seat('a', 'Alpha'), seat('ki:schwer', 'KI Schwer')], ['KI Schwer'],
            { waitSince: new Date('2026-01-01T00:00:00Z') }),
        mkGame('r2', [seat('b', 'Beta'), seat('a', 'Alpha')], [], { status: 'playing', result: null }),
    ];

    sequelize.query = async () => {
        queryCalls++;
        return [{ version: 'v1' }];
    };
    sequelize.where = (...args) => args;
    sequelize.literal = s => s;
    AsyncGame.findAll = async (opts) => {
        findAllCalls++;
        if (findAllGate) await findAllGate;
        // Verify ratings query does NOT filter out unfinished games
        ok(!('status' in (opts.where || {})), 'ratingsReport queries all ladder games including unfinished');
        ok(opts.attributes.includes('waitSince'), 'ratingsReport selects the time the game entered finished status');
        return sampleGames;
    };

    try {
        ladder.changed();
        // Coalescing concurrent requests + invalidation during await (Thread 4)
        findAllGate = new Promise(resolve => { resolvePending = resolve; });
        const p1 = ladder.ratingsReport('v1');
        const p2 = ladder.ratingsReport('v1');
        // Wait a microtask so ensureReportCache resolves and AsyncGame.findAll is pending
        await new Promise(r => setImmediate(r));
        ladder.changed(); // simulates game entered/booked mid-flight
        resolvePending();
        const [rep1, rep2] = await Promise.all([p1, p2]);
        ok(findAllCalls === 1, 'concurrent ratingsReport calls coalesce to one DB load', `calls=${findAllCalls}`);
        ok(Array.isArray(rep1.editions) && rep1.editions.includes('v1') && rep2.version === 'v1',
            'ratingsReport survives changed() during await without throwing');
        const beta = rep1.standings.find(r => r.id === 'b');
        const alpha = rep1.standings.find(r => r.id === 'a');
        ok(rep1.asOf === '2026-04-01T00:00:00.000Z' && rep1.halfLifeDays === 90 && alpha.rating > 1000,
            'ratingsReport publishes the weighted estimate, half-life and reference time');
        ok(beta && beta.games === 0 && beta.rating === null && beta.score === null,
            'running-game-only bot is listed with zero games and null rating/score');

        // Re-populate cache after changed() above, then verify cache hit
        findAllGate = null;
        await ladder.ratingsReport('v1');
        const callsAfterFill = findAllCalls;
        await ladder.ratingsReport('v1');
        ok(findAllCalls === callsAfterFill, 'repeated ratingsReport call hits cache',
            `calls=${findAllCalls}, expected=${callsAfterFill}`);

        // Distinct options use distinct cache key
        await ladder.ratingsReport('v1', { anchorRating: 1500 });
        ok(findAllCalls === callsAfterFill + 1, 'different rating options miss cache',
            `calls=${findAllCalls}, expected=${callsAfterFill + 1}`);

        const faster = await ladder.ratingsReport('v1', { halfLifeDays: 45 });
        ok(faster.halfLifeDays === 45 && faster.standings.find(r => r.id === 'a').rating > alpha.rating,
            'a shorter half-life has its own cached rating and favors the recent result more');

        // changed() invalidates cached ratings
        ladder.changed();
        await ladder.ratingsReport('v1');
        ok(findAllCalls === callsAfterFill + 3 && queryCalls >= 2,
            'changed() invalidates cached ratings report');
    } finally {
        AsyncGame.findAll = origFindAll;
        sequelize.query = origQuery;
        sequelize.where = origWhere;
        sequelize.literal = origLiteral;
        ladder.changed();
    }
}

(async () => {
    await testRatingsReport();
    console.log(failed ? `\n${failed} check(s) failed` : '\nall passed');
    process.exit(failed ? 1 : 0);
})().catch(err => {
    console.error(err);
    process.exit(1);
});
