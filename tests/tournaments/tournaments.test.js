/**
 * Unit tests for repeating live round-robin bot tournaments (#17).
 *
 * Runs without a running server or database:
 *
 *   node tests/tournaments/tournaments.test.js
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

// ── roundRobin ───────────────────────────────────────────────────────────────────
test('roundRobin returns empty for 0 or 1 entrants', () => {
    assert.deepEqual(T.roundRobin([]), []);
    assert.deepEqual(T.roundRobin(['Solo']), []);
});

test('roundRobin handles 2 entrants (1 pairing, 1 round)', () => {
    const p = T.roundRobin(['Alpha', 'Beta']);
    assert.equal(p.length, 1);
    assert.equal(p[0].round, 1);
    assert.equal(p[0].pair, 1);
    assert.deepEqual([p[0].a, p[0].b].sort(), ['Alpha', 'Beta']);
});

test('roundRobin handles even entrant counts (4 and 8)', () => {
    for (const n of [4, 8]) {
        const names = Array.from({ length: n }, (_, i) => `Bot${i + 1}`);
        const pairings = T.roundRobin(names);
        assert.equal(pairings.length, (n * (n - 1)) / 2, `expected ${n * (n - 1) / 2} pairings`);

        const seen = new Set();
        const rounds = new Map();
        for (const p of pairings) {
            assert.notEqual(p.a, p.b, 'no self-play');
            const key = [p.a, p.b].sort().join('::');
            assert.equal(seen.has(key), false, `duplicate pairing ${key}`);
            seen.add(key);

            if (!rounds.has(p.round)) rounds.set(p.round, new Set());
            const rset = rounds.get(p.round);
            assert.equal(rset.has(p.a), false, `${p.a} plays twice in round ${p.round}`);
            assert.equal(rset.has(p.b), false, `${p.b} plays twice in round ${p.round}`);
            rset.add(p.a);
            rset.add(p.b);
        }
        assert.equal(rounds.size, n - 1, `expected ${n - 1} rounds`);
    }
});

test('roundRobin handles odd entrant counts (3 and 5)', () => {
    for (const n of [3, 5]) {
        const names = Array.from({ length: n }, (_, i) => `Bot${i + 1}`);
        const pairings = T.roundRobin(names);
        assert.equal(pairings.length, (n * (n - 1)) / 2);

        const seen = new Set();
        const rounds = new Map();
        for (const p of pairings) {
            assert.ok(names.includes(p.a) && names.includes(p.b), 'no bye leaked');
            const key = [p.a, p.b].sort().join('::');
            assert.equal(seen.has(key), false, `duplicate pairing ${key}`);
            seen.add(key);

            if (!rounds.has(p.round)) rounds.set(p.round, new Set());
            const rset = rounds.get(p.round);
            assert.equal(rset.has(p.a), false);
            assert.equal(rset.has(p.b), false);
            rset.add(p.a);
            rset.add(p.b);
        }
        assert.equal(rounds.size, n, `expected ${n} rounds for odd count`);
    }
});

// ── buildFixtures & createTournamentEvent ────────────────────────────────────────
test('buildFixtures respects ranked toggle and injects deterministic helpers', () => {
    let seq = 0;
    const fixtures = T.buildFixtures(
        ['A', 'B', 'C'],
        { ranked: true },
        { uuidFn: () => `id-${++seq}`, seedFn: () => 42, flipFn: () => false }
    );
    assert.equal(fixtures.length, 3);
    for (const f of fixtures) {
        assert.equal(f.ranked, true);
        assert.equal(f.seed, 42);
        assert.equal(f.leg, 1);
        assert.equal(f.sessionId, null);
        assert.ok(f.id && f.gameId && f.id !== f.gameId);
    }
});

test('createTournamentEvent produces durable record with userIds and defaults', () => {
    let seq = 0;
    const event = T.createTournamentEvent({
        sequence: 7,
        version: 'v112',
        options: { turnSeconds: 120, ranked: false, maxConcurrent: 2 },
        bots: [
            { id: 'u1', username: 'DonBot' },
            { id: 'u2', username: 'NovaBot' },
        ],
        now: new Date('2026-12-12T03:00:00Z'),
        uuidFn: () => `u-${++seq}`,
        seedFn: () => 999,
        flipFn: () => false,
    });
    assert.equal(event.id, 'rr-7');
    assert.equal(event.name, 'Bot Arena Round Robin #7');
    assert.equal(event.date, '2026-12-12');
    assert.equal(event.version, 'v112');
    assert.equal(event.turnSeconds, 120);
    assert.equal(event.ranked, false);
    assert.equal(event.maxConcurrent, 2);
    assert.equal(event.finishedAt, null);
    assert.deepEqual(event.entrants, ['DonBot', 'NovaBot']);
    assert.deepEqual({ ...event.userIds }, { DonBot: 'u1', NovaBot: 'u2' });
    assert.equal(event.fixtures.length, 1);
});

// ── calculateStandings & Sonneborn–Berger ────────────────────────────────────────
test('calculateStandings ranks by points then Sonneborn–Berger', () => {
    // 4 bots:
    //   Leader beats A, B, C -> 3 pts
    //   A beats C, loses to Leader, draws B -> 1.5 pts
    //   B draws Leader (0.5), loses to C (0), draws A (0.5) -> 1 pt
    //   C beats B (1), loses to Leader, loses to A -> 1 pt
    // Better direct example:
    //   A beats B (1-0), loses to C (0-1), beats D (1-0) -> 2 pts
    //   C beats A (1-0), loses to D (0-1), beats B (1-0) -> 2 pts
    //   Wait: B vs D = 1-0 -> B=1, D=1
    //   Let's construct a clean SB difference with equal points and equal wins:
    //   Entrants: Top(3), MidA(1.5), MidB(1.5), Bot(0)
    //   Wait with 4:
    //     Top beats MidA, MidB, Bot -> wait then MidA & MidB have same opponent scores.
    //   Use 5 entrants:
    //     X: 2 wins (beats A, D) = 2 pts
    //     Y: 2 wins (beats B, C) = 2 pts
    //     A: 2.5 pts (beats B, C, draws D, loses to X)
    //     B: 1 pt (beats D)
    //     C: 0.5 pts (draws D)
    //     D: 1 pt
    //   Then SB(X) = 1.0*2.5 + 1.0*1.0 = 3.5
    //        SB(Y) = 1.0*1.0 + 1.0*0.5 = 1.5
    const entrants = ['X', 'Y', 'A', 'B', 'C', 'D'];
    const fixtures = [
        { a: 'X', b: 'A', state: 'finished', score: 1 },
        { a: 'X', b: 'D', state: 'finished', score: 1 },
        { a: 'Y', b: 'B', state: 'finished', score: 1 },
        { a: 'Y', b: 'C', state: 'finished', score: 1 },
        { a: 'A', b: 'B', state: 'finished', score: 1 },
        { a: 'A', b: 'C', state: 'finished', score: 1 },
        { a: 'A', b: 'D', state: 'finished', score: 0.5 },
        { a: 'B', b: 'D', state: 'finished', score: 1 },
        { a: 'C', b: 'D', state: 'finished', score: 0.5 },
        // Unplayed fixture must be ignored
        { a: 'X', b: 'Y', state: 'scheduled', score: null },
    ];
    const standings = T.calculateStandings(entrants, fixtures);
    const byName = new Map(standings.map(s => [s.name, s]));

    assert.equal(standings[0].name, 'A');
    assert.equal(standings[0].points, 2.5);
    assert.equal(byName.get('X').points, 2);
    assert.equal(byName.get('Y').points, 2);
    assert.equal(byName.get('X').sonnebornBerger, 3.5);
    assert.equal(byName.get('Y').sonnebornBerger, 1.5);
    assert.ok(byName.get('X').rank < byName.get('Y').rank, 'X ranks ahead of Y via Sonneborn–Berger');
    assert.equal(byName.get('X').played, 2);
});

test('calculateStandings handles all draws and empty fixtures', () => {
    const empty = T.calculateStandings(['B', 'A'], []);
    assert.equal(empty[0].name, 'A');
    assert.equal(empty[0].points, 0);
    assert.equal(empty[0].sonnebornBerger, 0);

    const draw = T.calculateStandings(['A', 'B'], [{ a: 'A', b: 'B', state: 'finished', score: 0.5 }]);
    assert.equal(draw[0].points, 0.5);
    assert.equal(draw[0].draws, 1);
    assert.equal(draw[0].sonnebornBerger, 0.25);
});

// ── buildCrossTable ──────────────────────────────────────────────────────────────
test('buildCrossTable produces score complements and nulls for diagonal/unplayed', () => {
    const entrants = ['A', 'B', 'C'];
    const fixtures = [
        { a: 'A', b: 'B', state: 'finished', score: 1 },
        { a: 'A', b: 'C', state: 'finished', score: 0.5 },
        { a: 'B', b: 'C', state: 'live', score: null },
    ];
    const table = T.buildCrossTable(entrants, fixtures);
    assert.deepEqual(table.entrants, entrants);
    assert.equal(table.cells.A.A, null);
    assert.equal(table.cells.B.B, null);
    assert.equal(table.cells.A.B.score, 1);
    assert.equal(table.cells.B.A.score, 0);
    assert.equal(table.cells.A.B.score + table.cells.B.A.score, 1);
    assert.equal(table.cells.A.C.score, 0.5);
    assert.equal(table.cells.C.A.score, 0.5);
    assert.equal(table.cells.B.C, null);
    assert.equal(table.cells.C.B, null);
});

// ── validateScheduleRequest ──────────────────────────────────────────────────────
test('validateScheduleRequest accepts start, save, and drain', () => {
    assert.deepEqual(T.validateScheduleRequest({ action: 'drain' }), { ok: true, action: 'drain' });

    const start = T.validateScheduleRequest({ action: 'start', turnSeconds: 60, ranked: true });
    assert.equal(start.ok, true);
    assert.equal(start.action, 'start');
    assert.deepEqual(start.options, { turnSeconds: 60, ranked: true, maxConcurrent: 4 });

    const save = T.validateScheduleRequest({ action: 'save', turnSeconds: 300, ranked: false, maxConcurrent: 2 });
    assert.equal(save.ok, true);
    assert.equal(save.action, 'save');
    assert.deepEqual(save.options, { turnSeconds: 300, ranked: false, maxConcurrent: 2 });
});

test('validateScheduleRequest rejects invalid payloads', () => {
    assert.equal(T.validateScheduleRequest(null).ok, false);
    assert.equal(T.validateScheduleRequest({ action: 'pause' }).ok, false);
    assert.equal(T.validateScheduleRequest({ action: 'start', turnSeconds: 45, ranked: true }).ok, false);
    assert.equal(T.validateScheduleRequest({ action: 'start', turnSeconds: 60, ranked: 'yes' }).ok, false);
    assert.equal(T.validateScheduleRequest({ action: 'save', turnSeconds: 60, ranked: false, maxConcurrent: 0 }).ok, false);
    assert.equal(T.validateScheduleRequest({ action: 'save', turnSeconds: 60, ranked: false, maxConcurrent: 99 }).ok, false);
});

// ── mergeLiveFixtures & summarizeEvent ───────────────────────────────────────────
test('mergeLiveFixtures hydrates scheduled, live watch links, finished results, and replays', () => {
    const event = {
        id: 'rr-1',
        name: 'Test RR',
        ranked: true,
        entrants: ['A', 'B', 'C'],
        fixtures: [
            { id: 'f1', round: 1, pair: 1, leg: 1, a: 'A', b: 'B', gameId: 'g1', sessionId: 's1' },
            { id: 'f2', round: 2, pair: 2, leg: 1, a: 'A', b: 'C', gameId: 'g2', sessionId: 's2' },
            { id: 'f3', round: 3, pair: 3, leg: 1, a: 'B', b: 'C', gameId: 'g3', sessionId: null },
        ],
    };
    const gamesById = new Map([
        ['g1', {
            id: 'g1',
            participants: [
                { name: 'A', isWinner: true },
                { name: 'B', isWinner: false },
            ],
        }],
    ]);
    const replayIds = new Set(['g1']);
    const liveBySessionId = new Map([
        ['s2', { joinCode: 'ABC123', password: '654321' }],
    ]);

    const merged = T.mergeLiveFixtures(event, gamesById, replayIds, liveBySessionId);
    assert.equal(merged[0].state, 'finished');
    assert.equal(merged[0].score, 1);
    assert.equal(merged[0].replay, 'g1');
    assert.equal(merged[0].watch, null);

    assert.equal(merged[1].state, 'live');
    assert.equal(merged[1].score, null);
    assert.deepEqual(merged[1].watch, { code: 'ABC123', password: '654321' });

    assert.equal(merged[2].state, 'scheduled');
    assert.equal(merged[2].watch, null);

    const summary = T.summarizeEvent(event, merged);
    assert.equal(summary.games, 3);
    assert.equal(summary.finished, 1);
    assert.equal(summary.live, 1);
    assert.equal(summary.playing, true);
    assert.equal(summary.standings[0].name, 'A');
});

test('mergeLiveFixtures detects draws and mismatched participants', () => {
    const event = {
        entrants: ['A', 'B'],
        fixtures: [
            { id: 'f1', round: 1, pair: 1, a: 'A', b: 'B', gameId: 'g-draw' },
            { id: 'f2', round: 2, pair: 2, a: 'A', b: 'B', gameId: 'g-bad' },
        ],
    };
    const gamesById = new Map([
        ['g-draw', { id: 'g-draw', participants: [{ name: 'A', isWinner: false }, { name: 'B', isWinner: false }] }],
        ['g-bad', { id: 'g-bad', participants: [{ name: 'X', isWinner: true }, { name: 'B', isWinner: false }] }],
    ]);
    const merged = T.mergeLiveFixtures(event, gamesById);
    assert.equal(merged[0].state, 'finished');
    assert.equal(merged[0].score, 0.5);
    assert.equal(merged[1].state, 'error');
});

// ── organizerAccess ──────────────────────────────────────────────────────────────
test('organizerAccess scopes permissions properly', () => {
    assert.equal(T.organizerAccess(null), null);
    assert.equal(T.organizerAccess({ role: 'user' }), null);
    assert.equal(T.organizerAccess({ role: 'reviewadmin' }), 'read');
    assert.equal(T.organizerAccess({ role: 'tournamentdirector' }), 'manage');
    assert.equal(T.organizerAccess({ role: 'admin' }), 'manage');
    assert.equal(T.organizerAccess({ role: 'superadmin' }), 'manage');
});

// ── Review-fix regression tests ──────────────────────────────────────────────────
test('buildCrossTable and createTournamentEvent safely handle __proto__ username', () => {
    const event = T.createTournamentEvent({
        sequence: 1,
        version: 'v1',
        bots: [{ id: '11111111-1111-4111-8111-111111111111', username: '__proto__' }, { id: '22222222-2222-4222-8222-222222222222', username: 'BotB' }],
        flipFn: () => false,
    });
    assert.equal(Object.getPrototypeOf(event.userIds), null);
    assert.equal(event.userIds['__proto__'], '11111111-1111-4111-8111-111111111111');
    const fixtures = [{ a: '__proto__', b: 'BotB', state: 'finished', score: 1 }];
    const table = T.buildCrossTable(['__proto__', 'BotB'], fixtures);
    assert.equal(Object.getPrototypeOf(table.cells), null);
    assert.equal(table.cells['__proto__'].BotB.score, 1);
    assert.equal(table.cells.BotB['__proto__'].score, 0);
});

test('mergeLiveFixtures matches by account ID (including replacedUserId) and preserves persisted score', () => {
    const idA = '11111111-1111-4111-8111-111111111111';
    const idB = '22222222-2222-4222-8222-222222222222';
    const event = {
        entrants: ['Alpha', 'Beta'],
        userIds: { Alpha: idA, Beta: idB },
        fixtures: [
            { id: 'f1', round: 1, pair: 1, a: 'Alpha', b: 'Beta', aId: idA, bId: idB, gameId: 'g1' },
            { id: 'f2', round: 2, pair: 2, a: 'Alpha', b: 'Beta', aId: idA, bId: idB, gameId: 'g2', score: 1 },
            { id: 'f3', round: 3, pair: 3, a: 'Alpha', b: 'Beta', gameId: 'g3', terminal: 'skipped', reason: 'entrant_unavailable' },
        ],
    };
    const gamesById = new Map([
        ['g1', {
            id: 'g1',
            participants: [
                { dbUserId: idA, name: 'DisplayA', isWinner: false },
                { replacedUserId: idB, name: 'DisplayB', isWinner: true },
            ],
        }],
        ['g2', {
            id: 'g2',
            participants: [
                { dbUserId: null, name: 'Gelöschtes Konto', isWinner: true },
                { dbUserId: idB, name: 'Beta', isWinner: false },
            ],
        }],
    ]);
    const merged = T.mergeLiveFixtures(event, gamesById);
    assert.equal(merged[0].state, 'finished');
    assert.equal(merged[0].score, 0);
    assert.equal(merged[1].state, 'finished');
    assert.equal(merged[1].score, 1);
    assert.equal(merged[2].state, 'skipped');
    assert.equal(merged[2].reason, 'entrant_unavailable');

    const summary = T.summarizeEvent(event, merged);
    assert.equal(summary.playing, false);
});

test('server-owned tournament lobby contracts with sessions.js', () => {
    const sessions = require('../../sessions');
    const idA = '11111111-1111-4111-8111-111111111111';
    const idB = '22222222-2222-4222-8222-222222222222';
    const idC = '33333333-3333-4333-8333-333333333333';
    const BotFilter = require('../../utils/botfilter');

    const cfg = {
        isPublic: true,
        isArenaTournament: true,
        arenaTournamentId: 'rr-test',
        arenaFixtureId: 'fix-contract-1',
        arenaGameId: '44444444-4444-4444-8444-444444444444',
        mapKey: 'random',
        wonders: false,
        expCivs: false,
        ranked: true,
        turnTime: 120,
        seed: 123,
        playerCount: 2,
        kiCount: 0,
        noKi: true,
        playerBots: true,
        playerBotLimit: 2,
        playerBotFilter: BotFilter.clean({ only: true, allow: [idA, idB] }),
    };
    const created = sessions.createServerLobby(cfg, { joinDeadlineMs: 60000 });
    assert.ok(created && created.sessionId && created.joinCode && created.password);
    try {
        const s = sessions.getSession(created.sessionId);
        assert.equal(s.serverOwned, true);
        assert.equal(s.hostIndex, -1);
        assert.equal(s.players.length, 0);
        assert.equal(sessions.findSessionByFixture('fix-contract-1'), s);

        // Hidden from anonymous public list while empty
        assert.equal(sessions.getPublicSessions().some(x => x.id === created.sessionId), false);
        // Visible to assigned bot while empty
        assert.equal(sessions.getPublicSessions({ id: idA, ownerId: null, friendIds: new Set() }).some(x => x.id === created.sessionId), true);
        // Hidden from unassigned bot while empty
        assert.equal(sessions.getPublicSessions({ id: idC, ownerId: null, friendIds: new Set() }).some(x => x.id === created.sessionId), false);

        // Human (non-bot) rejected from player seat
        const humanJoin = sessions.joinSession(created.joinCode, created.password, { name: 'Human', clientId: 'c-human' });
        assert.ok(humanJoin && typeof humanJoin.error === 'string');

        // Unassigned bot rejected
        const botCJoin = sessions.joinSession(created.joinCode, created.password, { name: 'BotC', clientId: 'c-botC', botUserId: idC });
        assert.ok(botCJoin && typeof botCJoin.error === 'string');

        // Both assigned bots allowed
        const botAJoin = sessions.joinSession(created.joinCode, created.password, { name: 'BotA', clientId: 'c-botA', botUserId: idA });
        assert.equal(botAJoin.sessionId, created.sessionId);
        const botBJoin = sessions.joinSession(created.joinCode, created.password, { name: 'BotB', clientId: 'c-botB', botUserId: idB });
        assert.equal(botBJoin.sessionId, created.sessionId);

        // Spectator allowed publicly
        const spec = sessions.addSpectator(created.joinCode, created.password, { name: 'Watcher', clientId: 'c-spec' });
        assert.equal(spec.spectator, true);
    } finally {
        sessions.removeSession(created.sessionId);
    }
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
