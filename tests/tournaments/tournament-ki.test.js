/**
 * Unit tests for KI opponents in live round-robin bot tournaments (#18).
 *
 * Runs without a running server or database:
 *
 *   node tests/tournaments/tournament-ki.test.js
 */
const assert = require('node:assert/strict');
const T = require('../../utils/tournaments');

let passed = 0;
let failed = 0;

function test(name, fn) {
    try {
        fn();
        console.log(`PASS  ${name}`);
        passed++;
    } catch (err) {
        console.log(`FAIL  ${name}  (${err.message})`);
        failed++;
    }
}

function makeHelpers(seedStart = 100) {
    let seq = 0;
    let seed = seedStart;
    return {
        uuidFn: () => `u-${++seq}`,
        seedFn: () => seed++,
        flipFn: () => false,
    };
}

// ── Canonical KI identities & defaults ───────────────────────────────────────────
test('KI canonical identities and labels match #19 convention', () => {
    assert.deepEqual(T.KI_LEVELS, ['leicht', 'mittel', 'schwer']);
    assert.equal(T.kiIdentity('leicht'), 'ki:leicht');
    assert.equal(T.kiIdentity('mittel'), 'ki:mittel');
    assert.equal(T.kiIdentity('schwer'), 'ki:schwer');
    assert.equal(T.kiLabel('leicht'), 'KI Leicht');
    assert.equal(T.kiLabel('mittel'), 'KI Mittel');
    assert.equal(T.kiLabel('schwer'), 'KI Schwer');
    assert.equal(T.parseKiIdentity('ki:mittel'), 'mittel');
    assert.equal(T.parseKiIdentity('ki:unknown'), null);
    assert.equal(T.parseKiIdentity('DonBot'), null);
    assert.equal(T.isKiIdentity('ki:schwer'), true);
    assert.equal(T.isKiIdentity('NovaBot'), false);
});

test('DEFAULT_KI_OPPONENTS disables all levels and ranking by default', () => {
    const def = T.cloneKiOpponents();
    assert.deepEqual(def, {
        leicht: { enabled: false, ranked: false },
        mittel: { enabled: false, ranked: false },
        schwer: { enabled: false, ranked: false },
    });
    assert.deepEqual(T.enabledKiLevels(def), []);
    assert.deepEqual(T.kiEntrantsFor(def), []);
});

// ── Validation of organizer KI switches ──────────────────────────────────────────
test('validateKiOpponents validates independent switches and defaults omitted fields', () => {
    const empty = T.validateKiOpponents(undefined);
    assert.equal(empty.ok, true);
    assert.deepEqual(empty.value, T.cloneKiOpponents());

    const partial = T.validateKiOpponents({
        leicht: { enabled: true },
        schwer: { enabled: true, ranked: true },
    });
    assert.equal(partial.ok, true);
    assert.deepEqual(partial.value, {
        leicht: { enabled: true, ranked: false },
        mittel: { enabled: false, ranked: false },
        schwer: { enabled: true, ranked: true },
    });
    assert.deepEqual(T.enabledKiLevels(partial.value), ['leicht', 'schwer']);
});

test('validateKiOpponents rejects invalid shapes, unknown levels, and non-booleans', () => {
    assert.equal(T.validateKiOpponents(null).ok, false);
    assert.equal(T.validateKiOpponents([]).ok, false);
    assert.equal(T.validateKiOpponents({ extrem: { enabled: true } }).ok, false);
    assert.equal(T.validateKiOpponents({ leicht: 'yes' }).ok, false);
    assert.equal(T.validateKiOpponents({ leicht: { enabled: 'true' } }).ok, false);
    assert.equal(T.validateKiOpponents({ mittel: { ranked: 1 } }).ok, false);
    assert.equal(T.validateKiOpponents({ schwer: { enabled: true, extra: true } }).ok, false);
});

test('validateScheduleRequest validates optional kiOpponents without altering omitted payload', () => {
    const withKi = T.validateScheduleRequest({
        action: 'start',
        turnSeconds: 60,
        ranked: true,
        kiOpponents: { mittel: { enabled: true, ranked: true } },
    });
    assert.equal(withKi.ok, true);
    assert.deepEqual(withKi.options.kiOpponents, {
        leicht: { enabled: false, ranked: false },
        mittel: { enabled: true, ranked: true },
        schwer: { enabled: false, ranked: false },
    });

    const badKi = T.validateScheduleRequest({
        action: 'save',
        turnSeconds: 60,
        ranked: false,
        kiOpponents: { leicht: { ranked: 'nope' } },
    });
    assert.equal(badKi.ok, false);
});

// ── Fixture generation & ranked resolution ───────────────────────────────────────
test('createTournamentEvent includes enabled KI entrants and sets per-fixture ranked status', () => {
    const event = T.createTournamentEvent({
        sequence: 12,
        version: 'v113',
        options: {
            turnSeconds: 60,
            ranked: true,
            maxConcurrent: 4,
            kiOpponents: {
                leicht: { enabled: true, ranked: false },
                mittel: { enabled: false, ranked: true },
                schwer: { enabled: true, ranked: true },
            },
        },
        bots: [
            { id: 'bot-1', username: 'AlphaBot' },
            { id: 'bot-2', username: 'BetaBot' },
        ],
        now: new Date('2026-12-12T04:00:00Z'),
        ...makeHelpers(),
    });

    assert.deepEqual(event.entrants, ['AlphaBot', 'BetaBot', 'ki:leicht', 'ki:schwer']);
    assert.deepEqual(event.userIds, { AlphaBot: 'bot-1', BetaBot: 'bot-2' });
    assert.equal(event.kiEntrants.length, 2);
    assert.equal(event.fixtures.length, 6, '4 entrants => 6 round-robin fixtures');

    const byPair = new Map(event.fixtures.map(f => [[f.a, f.b].sort().join(' vs '), f]));
    assert.equal(byPair.get('AlphaBot vs BetaBot').ranked, true);
    assert.equal(byPair.get('AlphaBot vs ki:schwer').ranked, true);
    assert.equal(byPair.get('BetaBot vs ki:schwer').ranked, true);
    assert.equal(byPair.get('AlphaBot vs ki:leicht').ranked, false);
    assert.equal(byPair.get('BetaBot vs ki:leicht').ranked, false);
    assert.equal(byPair.get('ki:leicht vs ki:schwer').ranked, false);
});

test('tournament ranked=false keeps all KI fixtures unranked even when KI ranked=true', () => {
    const event = T.createTournamentEvent({
        sequence: 13,
        version: 'v113',
        options: {
            turnSeconds: 60,
            ranked: false,
            kiOpponents: {
                mittel: { enabled: true, ranked: true },
                schwer: { enabled: true, ranked: true },
            },
        },
        bots: [{ id: 'bot-1', username: 'AlphaBot' }],
        ...makeHelpers(),
    });

    assert.deepEqual(event.entrants, ['AlphaBot', 'ki:mittel', 'ki:schwer']);
    assert.equal(event.fixtures.length, 3);
    for (const f of event.fixtures) {
        assert.equal(f.ranked, false);
    }
});

test('isFixtureRanked never ranks self-play or nations-league fixtures', () => {
    assert.equal(T.isFixtureRanked({
        tournamentRanked: true,
        seatA: 'ki:schwer',
        seatB: 'ki:schwer',
        kiOpponents: { schwer: { enabled: true, ranked: true } },
    }), false);
    assert.equal(T.isFixtureRanked({
        tournamentRanked: true,
        seatA: 'BotA',
        seatB: 'ki:schwer',
        mode: 'nations-league',
        kiOpponents: { schwer: { enabled: true, ranked: true } },
    }), false);
    assert.equal(T.isFixtureRanked({
        tournamentRanked: true,
        seatA: 'BotA',
        seatB: 'ki:schwer',
        selfPlay: true,
        kiOpponents: { schwer: { enabled: true, ranked: true } },
    }), false);
    assert.equal(T.isFixtureRanked({
        tournamentRanked: true,
        seatA: 'ki:mittel',
        seatB: 'ki:schwer',
        kiOpponents: {
            mittel: { enabled: true, ranked: true },
            schwer: { enabled: true, ranked: true },
        },
    }), true);
});

// ── Standings, cross-table, and live hydration with KI entries ───────────────────
test('calculateStandings and buildCrossTable include KI entries with metadata', () => {
    const entrants = ['AlphaBot', 'BetaBot', 'ki:leicht', 'ki:schwer'];
    const fixtures = [
        { a: 'AlphaBot', b: 'BetaBot', state: 'finished', score: 1 },
        { a: 'AlphaBot', b: 'ki:leicht', state: 'finished', score: 1 },
        { a: 'AlphaBot', b: 'ki:schwer', state: 'finished', score: 0.5 },
        { a: 'BetaBot', b: 'ki:leicht', state: 'finished', score: 1 },
        { a: 'BetaBot', b: 'ki:schwer', state: 'finished', score: 0 },
        { a: 'ki:leicht', b: 'ki:schwer', state: 'finished', score: 0 },
    ];

    const standings = T.calculateStandings(entrants, fixtures);
    assert.equal(standings.length, 4);
    assert.equal(standings[0].name, 'AlphaBot');
    assert.equal(standings[0].points, 2.5);
    assert.equal(standings[1].name, 'ki:schwer');
    assert.equal(standings[1].points, 2.5);
    assert.equal(standings[1].isKi, true);
    assert.equal(standings[1].kiLevel, 'schwer');
    assert.equal(standings[1].label, 'KI Schwer');
    assert.equal(standings[3].name, 'ki:leicht');
    assert.equal(standings[3].isKi, true);
    assert.equal(standings[3].kiLevel, 'leicht');
    assert.equal(standings[3].label, 'KI Leicht');

    const cross = T.buildCrossTable(standings.map(s => s.name), fixtures);
    assert.equal(cross.cells.AlphaBot['ki:schwer'].score, 0.5);
    assert.equal(cross.cells['ki:schwer'].AlphaBot.score, 0.5);
    assert.equal(cross.cells['ki:schwer']['ki:leicht'].score, 1);
    assert.equal(cross.cells['ki:leicht']['ki:schwer'].score, 0);
    assert.equal(cross.cells['ki:schwer']['ki:schwer'], null);
});

test('mergeLiveFixtures matches KI participants by identity, kiLevel, or label', () => {
    const event = T.createTournamentEvent({
        sequence: 20,
        version: 'v113',
        options: {
            ranked: true,
            kiOpponents: {
                leicht: { enabled: true, ranked: false },
                schwer: { enabled: true, ranked: true },
            },
        },
        bots: [{ id: 'bot-1', username: 'AlphaBot' }],
        ...makeHelpers(),
    });

    const fByPair = new Map(event.fixtures.map(f => [[f.a, f.b].sort().join(' vs '), f]));
    const fLeicht = fByPair.get('AlphaBot vs ki:leicht');
    const fSchwer = fByPair.get('AlphaBot vs ki:schwer');
    const fKiVsKi = fByPair.get('ki:leicht vs ki:schwer');

    const gamesById = new Map([
        [fLeicht.gameId, {
            id: fLeicht.gameId,
            participants: [
                { name: 'AlphaBot', isWinner: true },
                { name: 'KI Leicht', isKi: true, isWinner: false },
            ],
        }],
        [fSchwer.gameId, {
            id: fSchwer.gameId,
            participants: [
                { name: 'AlphaBot', isWinner: false },
                { name: 'Bot-Engine', kiLevel: 'schwer', isWinner: true },
            ],
        }],
        [fKiVsKi.gameId, {
            id: fKiVsKi.gameId,
            participants: [
                { name: 'ki:leicht', isWinner: false },
                { name: 'ki:schwer', isWinner: true },
            ],
        }],
    ]);

    const merged = T.mergeLiveFixtures(event, gamesById);
    const byId = new Map(merged.map(f => [f.id, f]));

    assert.equal(byId.get(fLeicht.id).state, 'finished');
    assert.equal(byId.get(fLeicht.id).ranked, false);
    assert.equal(byId.get(fLeicht.id).score, 1);

    assert.equal(byId.get(fSchwer.id).state, 'finished');
    assert.equal(byId.get(fSchwer.id).ranked, true);
    assert.equal(byId.get(fSchwer.id).score, 0);

    assert.equal(byId.get(fKiVsKi.id).state, 'finished');
    assert.equal(byId.get(fKiVsKi.id).ranked, false);
    assert.equal(byId.get(fKiVsKi.id).score, 0);

    const summary = T.summarizeEvent(event, merged);
    assert.equal(summary.finished, 3);
    assert.equal(summary.kiOpponents.schwer.ranked, true);
    assert.equal(summary.kiOpponents.leicht.ranked, false);
});

// ── Rating bookkeeping & season soft reset ───────────────────────────────────────
test('computeKiFixtureRatingUpdate returns zero deltas for unrated and Elo deltas for rated', () => {
    const unrated = T.computeKiFixtureRatingUpdate({
        idA: 'bot-1',
        idB: 'ki:leicht',
        ratingA: 1100,
        ratingB: 900,
        scoreA: 1,
        pointsA: 120,
        pointsB: 80,
        ranked: false,
    });
    assert.equal(unrated.applied, false);
    assert.equal(unrated.deltaA, 0);
    assert.equal(unrated.deltaB, 0);
    assert.equal(unrated.newMmrA, 1100);
    assert.equal(unrated.newMmrB, 900);

    const ratedWin = T.computeKiFixtureRatingUpdate({
        idA: 'bot-1',
        idB: 'ki:schwer',
        ratingA: 1000,
        ratingB: 1000,
        scoreA: 1,
        pointsA: 100,
        pointsB: 80,
        ranked: true,
    });
    assert.equal(ratedWin.applied, true);
    assert.ok(ratedWin.deltaA > 0);
    assert.ok(ratedWin.deltaB < 0);
    assert.equal(ratedWin.deltaA, -ratedWin.deltaB);
    assert.equal(ratedWin.newMmrA, 1000 + ratedWin.deltaA);
    assert.equal(ratedWin.newMmrB, 1000 + ratedWin.deltaB);

    const ratedDraw = T.computeKiFixtureRatingUpdate({
        idA: 'bot-1',
        idB: 'ki:schwer',
        ratingA: 1000,
        ratingB: 1000,
        scoreA: 0.5,
        ranked: true,
    });
    assert.equal(ratedDraw.applied, true);
    assert.equal(ratedDraw.deltaA, 0);
    assert.equal(ratedDraw.deltaB, 0);

    // Unequal-point draw with equal ratings must still be 0/0 (not treated as win/loss)
    const unequalDraw = T.computeKiFixtureRatingUpdate({
        idA: 'BotAlpha',
        idB: 'ki:mittel',
        ratingA: 1000,
        ratingB: 1000,
        scoreA: 0.5,
        pointsA: 120,
        pointsB: 80,
        ranked: true,
    });
    assert.equal(unequalDraw.deltaA, 0);
    assert.equal(unequalDraw.deltaB, 0);
});

test('softResetKiRatings produces season standings and soft-resets MMR halfway to 1000', () => {
    assert.equal(T.softResetMmr(1400), 1200);
    assert.equal(T.softResetMmr(800), 900);
    assert.equal(T.softResetMmr(1000), 1000);

    const ratings = {
        'ki:leicht': {
            id: 'ki:leicht',
            level: 'leicht',
            label: 'KI Leicht',
            mmr: 800,
            gamesPlayed: 12,
            wins: 2,
            seasonGames: 4,
            seasonWins: 1,
        },
        'ki:mittel': {
            id: 'ki:mittel',
            level: 'mittel',
            label: 'KI Mittel',
            mmr: 1000,
            gamesPlayed: 0,
            wins: 0,
            seasonGames: 0,
            seasonWins: 0,
        },
        'ki:schwer': {
            id: 'ki:schwer',
            level: 'schwer',
            label: 'KI Schwer',
            mmr: 1400,
            gamesPlayed: 20,
            wins: 15,
            seasonGames: 8,
            seasonWins: 6,
        },
    };

    const board = T.createKiLeaderboardEntries(ratings);
    assert.equal(board.length, 2, 'unplayed KI mittel at 1000 omitted');
    assert.equal(board[0].id, 'ki:schwer');
    assert.equal(board[0].tier, 'diamant');
    assert.equal(board[1].id, 'ki:leicht');
    assert.equal(board[1].tier, null, '4 games < 5 placement games');

    const closed = T.softResetKiRatings(ratings, {
        seasonId: '2026-Q4',
        now: new Date('2027-01-01T00:00:00Z'),
    });
    assert.equal(closed.seasonId, '2026-Q4');
    assert.equal(closed.results.length, 2);
    assert.deepEqual(
        closed.results.map(r => ({ userId: r.userId, rank: r.rank, mmr: r.mmr, tier: r.tier, games: r.games, wins: r.wins })),
        [
            { userId: 'ki:schwer', rank: 1, mmr: 1400, tier: 'diamant', games: 8, wins: 6 },
            { userId: 'ki:leicht', rank: 2, mmr: 800, tier: null, games: 4, wins: 1 },
        ]
    );
    assert.equal(closed.ratings['ki:schwer'].mmr, 1200);
    assert.equal(closed.ratings['ki:schwer'].seasonGames, 0);
    assert.equal(closed.ratings['ki:schwer'].seasonWins, 0);
    assert.equal(closed.ratings['ki:schwer'].gamesPlayed, 20);
    assert.equal(closed.ratings['ki:schwer'].wins, 15);
    assert.equal(closed.ratings['ki:leicht'].mmr, 900);
    assert.equal(closed.ratings['ki:leicht'].seasonGames, 0);
    assert.equal(closed.ratings['ki:mittel'].mmr, 1000);
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
