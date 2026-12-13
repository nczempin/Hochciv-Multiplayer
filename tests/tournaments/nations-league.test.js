/**
 * Unit tests for unranked nations leagues with one bot controlling all faction entries (#26).
 *
 * Runs without a running server or database:
 *
 *   node tests/tournaments/nations-league.test.js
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

const SAMPLE_BOT = { id: 'bot-don-1', username: 'DonBot' };
const SAMPLE_PROFILE = 'don-v112-ckpt-20261212-search4k';

const AVAILABLE_CIVS = [
    { k: 'griechenland', abilities: [{ k: 'basis' }, { k: 'philosophie' }] },
    { k: 'rom', abilities: [{ k: 'basis' }, { k: 'legionen' }] },
    { k: 'aegypten', abilities: [{ k: 'basis' }, { k: 'pyramiden' }] },
    { k: 'china', abilities: [{ k: 'basis' }, { k: 'mauer' }] },
    { k: 'atlantis', experimental: true, requiresWonders: true, abilities: [{ k: 'basis' }, { k: 'orakel' }] },
    { k: 'inkas', experimental: true, abilities: [{ k: 'basis' }, { k: 'terrassen' }] },
];

const FOUR_BASE_ROSTER = [
    { civ: 'griechenland', ability: 'basis', label: 'Greece (Base)' },
    { civ: 'rom', ability: 'basis', label: 'Rome (Base)' },
    { civ: 'aegypten', ability: 'basis', label: 'Egypt (Base)' },
    { civ: 'china', ability: 'basis', label: 'China (Base)' },
];

function makeHelpers(seedStart = 1000) {
    let idSeq = 0;
    let seedSeq = seedStart;
    return {
        uuidFn: () => `id-${++idSeq}`,
        seedFn: () => seedSeq++,
        flipFn: () => false,
    };
}

// ── 1 bot + 4 entries: 6 matchups, 12 with double-headers ────────────────────────
test('nations league with 1 bot and 4 base-ability entries produces 6 single matchups', () => {
    const event = T.createNationsLeagueEvent({
        sequence: 1,
        version: 'v112',
        bot: SAMPLE_BOT,
        botProfile: SAMPLE_PROFILE,
        roster: FOUR_BASE_ROSTER,
        options: { turnSeconds: 60, maxConcurrent: 2, doubleHeader: false, mapKey: 'random', wonders: false },
        availableCivs: AVAILABLE_CIVS,
        now: new Date('2026-12-12T04:00:00Z'),
        ...makeHelpers(),
    });

    assert.equal(event.id, 'nl-1');
    assert.equal(event.mode, 'nations-league');
    assert.equal(event.ranked, false);
    assert.equal(event.selfPlay, true);
    assert.equal(event.doubleHeader, false);
    assert.equal(event.botUserId, SAMPLE_BOT.id);
    assert.equal(event.botUsername, SAMPLE_BOT.username);
    assert.equal(event.botProfile, SAMPLE_PROFILE);
    assert.deepEqual(event.tags, ['tournament', 'nations-league', 'self-play']);
    assert.equal(Object.keys(event.userIds).length, 1, 'no duplicate bot accounts');
    assert.equal(event.userIds.DonBot, SAMPLE_BOT.id);

    assert.equal(event.entries.length, 4);
    assert.equal(event.entrants.length, 4);
    for (const e of event.entries) {
        assert.equal(e.botUserId, SAMPLE_BOT.id);
        assert.equal(e.botUsername, SAMPLE_BOT.username);
        assert.ok(e.entryId && e.label && e.civ && e.ability === 'basis');
    }

    assert.equal(event.fixtures.length, 6, '4 entries => 6 matchups');
    const pairs = new Set();
    for (const f of event.fixtures) {
        assert.equal(f.ranked, false);
        assert.equal(f.selfPlay, true);
        assert.equal(f.leg, 1);
        assert.equal(f.botProfile, SAMPLE_PROFILE);
        assert.notEqual(f.a, f.b);
        assert.equal(f.entryA.botUserId, SAMPLE_BOT.id);
        assert.equal(f.entryB.botUserId, SAMPLE_BOT.id);
        pairs.add([f.a, f.b].sort().join('::'));
    }
    assert.equal(pairs.size, 6);
});

test('nations league double-header produces 12 games with swapped seats and shared deal/seed', () => {
    const event = T.createNationsLeagueEvent({
        sequence: 2,
        version: 'v112',
        bot: SAMPLE_BOT,
        botProfile: SAMPLE_PROFILE,
        roster: FOUR_BASE_ROSTER,
        options: { turnSeconds: 60, maxConcurrent: 2, doubleHeader: true, mapKey: 'random' },
        availableCivs: AVAILABLE_CIVS,
        ...makeHelpers(5000),
    });

    assert.equal(event.doubleHeader, true);
    assert.equal(event.fixtures.length, 12, '4 entries double-header => 12 games');

    const byPair = new Map();
    for (const f of event.fixtures) {
        assert.equal(f.ranked, false);
        assert.equal(f.selfPlay, true);
        if (!byPair.has(f.pairId)) byPair.set(f.pairId, []);
        byPair.get(f.pairId).push(f);
    }
    assert.equal(byPair.size, 6, '6 mirrored pairs');

    for (const [pairId, legs] of byPair) {
        assert.equal(legs.length, 2, `pair ${pairId} must have 2 legs`);
        const leg1 = legs.find(l => l.leg === 1);
        const leg2 = legs.find(l => l.leg === 2);
        assert.ok(leg1 && leg2);
        assert.equal(leg1.dealId, leg2.dealId, 'both legs share same dealId');
        assert.equal(leg1.seed, leg2.seed, 'both legs share same starting seed');
        assert.equal(leg1.a, leg2.b, 'seats swapped');
        assert.equal(leg1.b, leg2.a, 'seats swapped');
        assert.equal(leg1.entryA.civ, leg2.entryB.civ);
        assert.equal(leg1.entryB.civ, leg2.entryA.civ);
        assert.ok(leg2.round > leg1.round, 'return leg scheduled in later round');
        assert.notEqual(leg1.gameId, leg2.gameId, 'distinct gameId per leg');
    }
});

// ── Roster & ability validation ──────────────────────────────────────────────────
test('validateNationRoster rejects < 2 entries, random civs, and duplicates', () => {
    assert.equal(T.validateNationRoster([], {}, AVAILABLE_CIVS).ok, false);
    assert.equal(T.validateNationRoster(
        [{ entryId: 'griechenland:basis', civ: 'griechenland', ability: 'basis' }],
        {},
        AVAILABLE_CIVS
    ).ok, false);

    assert.equal(T.validateNationRoster(
        [
            { entryId: 'r1', civ: 'random', ability: 'basis' },
            { entryId: 'r2', civ: 'rom', ability: 'basis' },
        ],
        {},
        AVAILABLE_CIVS
    ).ok, false);

    assert.equal(T.validateNationRoster(
        [
            { entryId: 'e1', civ: 'rom', ability: 'basis' },
            { entryId: 'e2', civ: 'rom', ability: 'basis' },
        ],
        {},
        AVAILABLE_CIVS
    ).ok, false);

    assert.equal(T.buildNationEntries(SAMPLE_BOT, [
        { civ: 'rom', ability: 'basis' },
        { civ: 'rom', ability: 'basis' },
    ]).ok, false);
});

test('validateNationRoster rejects illegal nation, ability, expCivs, and wonders-dependent nations', () => {
    // Unknown nation
    assert.equal(T.validateNationRoster(
        [
            { entryId: 'u1', civ: 'unknown_civ', ability: 'basis' },
            { entryId: 'u2', civ: 'rom', ability: 'basis' },
        ],
        { mapKey: 'random', wonders: false },
        AVAILABLE_CIVS
    ).ok, false);

    // Invalid ability for valid nation
    const badAbility = T.validateNationRoster(
        [
            { entryId: 'a1', civ: 'griechenland', ability: 'legionen' },
            { entryId: 'a2', civ: 'rom', ability: 'basis' },
        ],
        { mapKey: 'random', wonders: false },
        AVAILABLE_CIVS
    );
    assert.equal(badAbility.ok, false);

    // Wonder-dependent experimental nation without wonders
    const noWonders = T.validateNationRoster(
        [
            { entryId: 'at', civ: 'atlantis', ability: 'basis' },
            { entryId: 'ro', civ: 'rom', ability: 'basis' },
        ],
        { mapKey: 'random', wonders: false, expCivs: true },
        AVAILABLE_CIVS
    );
    assert.equal(noWonders.ok, false);
    assert.match(noWonders.error, /wonders/i);

    // Wonder-dependent nation via explicit requiresWondersCivs even without catalog
    const explicitWonder = T.validateNationRoster(
        [
            { entryId: 'at', civ: 'atlantis', ability: 'basis' },
            { entryId: 'ro', civ: 'rom', ability: 'basis' },
        ],
        { mapKey: 'random', wonders: false, requiresWondersCivs: ['atlantis'] },
        null
    );
    assert.equal(explicitWonder.ok, false);

    // Experimental nation without expCivs
    const noExp = T.validateNationRoster(
        [
            { entryId: 'in', civ: 'inkas', ability: 'basis' },
            { entryId: 'ro', civ: 'rom', ability: 'basis' },
        ],
        { mapKey: 'random', wonders: false, expCivs: false },
        AVAILABLE_CIVS
    );
    assert.equal(noExp.ok, false);

    // expCivs on disallowed map (marathon)
    const expOnMarathon = T.validateNationRoster(
        [
            { entryId: 'in', civ: 'inkas', ability: 'basis' },
            { entryId: 'ro', civ: 'rom', ability: 'basis' },
        ],
        { mapKey: 'marathon', wonders: true, expCivs: true },
        AVAILABLE_CIVS
    );
    assert.equal(expOnMarathon.ok, false);

    // Valid when wonders + expCivs enabled on allowed map
    const validExp = T.validateNationRoster(
        [
            { entryId: 'at', civ: 'atlantis', ability: 'orakel' },
            { entryId: 'gr', civ: 'griechenland', ability: 'philosophie' },
        ],
        { mapKey: 'random', wonders: true, expCivs: true },
        AVAILABLE_CIVS
    );
    assert.equal(validExp.ok, true);
});

// ── Unranked enforcement ─────────────────────────────────────────────────────────
test('unranked enforcement rejects ranked nations-league and self-play submissions', () => {
    assert.throws(() => {
        T.createNationsLeagueEvent({
            sequence: 3,
            version: 'v112',
            bot: SAMPLE_BOT,
            botProfile: SAMPLE_PROFILE,
            roster: FOUR_BASE_ROSTER,
            options: { ranked: true },
            availableCivs: AVAILABLE_CIVS,
        });
    }, /unranked/i);

    const badReq = T.validateNationsLeagueRequest({
        botUsername: 'DonBot',
        botProfile: SAMPLE_PROFILE,
        ranked: true,
        entries: FOUR_BASE_ROSTER,
    }, AVAILABLE_CIVS);
    assert.equal(badReq.ok, false);
    assert.match(badReq.error, /unranked/i);

    assert.throws(() => {
        T.buildFixtures(
            ['griechenland:basis', 'rom:basis'],
            { mode: 'nations-league', ranked: true },
            makeHelpers()
        );
    }, /unranked/i);

    assert.throws(() => {
        const built = T.buildNationEntries(SAMPLE_BOT, FOUR_BASE_ROSTER.slice(0, 2));
        const entriesById = new Map(built.entries.map(e => [e.entryId, e]));
        T.buildFixtures(
            built.entries.map(e => e.entryId),
            { ranked: true, entriesById },
            makeHelpers()
        );
    }, /unranked/i);
});

// ── Immutable bot profile check on resume ────────────────────────────────────────
test('immutable botProfile is required on create and checked on resume', () => {
    assert.throws(() => {
        T.createNationsLeagueEvent({
            sequence: 4,
            version: 'v112',
            bot: SAMPLE_BOT,
            botProfile: '   ',
            roster: FOUR_BASE_ROSTER,
            availableCivs: AVAILABLE_CIVS,
        });
    }, /botProfile/i);

    const event = T.createNationsLeagueEvent({
        sequence: 5,
        version: 'v112',
        bot: SAMPLE_BOT,
        botProfile: SAMPLE_PROFILE,
        roster: FOUR_BASE_ROSTER,
        availableCivs: AVAILABLE_CIVS,
        ...makeHelpers(),
    });

    assert.equal(T.assertLeagueProfileUnchanged(event, SAMPLE_PROFILE).ok, true);
    const mismatch = T.assertLeagueProfileUnchanged(event, 'don-v113-other-ckpt');
    assert.equal(mismatch.ok, false);
    assert.match(mismatch.error, /mismatch/i);

    const missing = T.assertLeagueProfileUnchanged(event, '');
    assert.equal(missing.ok, false);

    // Ordinary round-robin events are unaffected
    assert.equal(T.assertLeagueProfileUnchanged({ mode: 'round-robin' }, 'anything').ok, true);
});

// ── Standings, cross-table, and same-account participant hydration ───────────────
test('mergeLiveFixtures preserves per-seat entries even when both participants share the same account name', () => {
    const event = T.createNationsLeagueEvent({
        sequence: 6,
        version: 'v112',
        bot: SAMPLE_BOT,
        botProfile: SAMPLE_PROFILE,
        roster: FOUR_BASE_ROSTER,
        options: { doubleHeader: false },
        availableCivs: AVAILABLE_CIVS,
        ...makeHelpers(),
    });

    // Simulate all 6 finished games where BOTH participants have name: 'DonBot'
    const gamesById = new Map();
    const replayIds = new Set();
    for (const f of event.fixtures) {
        const winnerIsA = f.entryA.civ === 'griechenland'
            || (f.entryA.civ === 'rom' && f.entryB.civ !== 'griechenland')
            || (f.entryA.civ === 'aegypten' && f.entryB.civ === 'china');
        gamesById.set(f.gameId, {
            id: f.gameId,
            participants: [
                { name: 'DonBot', civ: f.entryA.civ, ability: f.entryA.ability, isWinner: winnerIsA },
                { name: 'DonBot', civ: f.entryB.civ, ability: f.entryB.ability, isWinner: !winnerIsA },
            ],
        });
        replayIds.add(f.gameId);
    }

    const hydrated = T.mergeLiveFixtures(event, gamesById, replayIds);
    for (const h of hydrated) {
        assert.equal(h.state, 'finished');
        assert.equal(h.ranked, false);
        assert.equal(h.selfPlay, true);
        assert.equal(h.accountOutcome, 'self-play');
        assert.equal(h.replay, h.gameId);
        assert.equal(h.botProfile, SAMPLE_PROFILE);
        assert.ok(h.score === 0 || h.score === 1);
    }

    const standings = T.calculateStandings(event.entrants, hydrated, event.entries);
    assert.equal(standings.length, 4);
    assert.equal(standings[0].civ, 'griechenland');
    assert.equal(standings[0].points, 3);
    assert.equal(standings[0].wins, 3);
    assert.equal(standings[0].played, 3);
    assert.equal(standings[0].label, 'Greece (Base)');
    assert.equal(standings[1].civ, 'rom');
    assert.equal(standings[1].points, 2);
    assert.equal(standings[2].civ, 'aegypten');
    assert.equal(standings[2].points, 1);
    assert.equal(standings[3].civ, 'china');
    assert.equal(standings[3].points, 0);

    const ordered = standings.map(s => s.entryId);
    const cross = T.buildCrossTable(ordered, hydrated);
    assert.deepEqual(cross.entrants, ordered);
    assert.equal(cross.cells['griechenland:basis']['rom:basis'].score, 1);
    assert.equal(cross.cells['rom:basis']['griechenland:basis'].score, 0);
    assert.equal(cross.cells['griechenland:basis']['griechenland:basis'], null);
    assert.equal(cross.cells['aegypten:basis']['china:basis'].score, 1);
    assert.equal(cross.cells['china:basis']['aegypten:basis'].score, 0);

    const summary = T.summarizeEvent(event, hydrated);
    assert.equal(summary.mode, 'nations-league');
    assert.equal(summary.ranked, false);
    assert.equal(summary.selfPlay, true);
    assert.equal(summary.games, 6);
    assert.equal(summary.finished, 6);
    assert.equal(summary.botProfile, SAMPLE_PROFILE);
});

// ── Concurrency bounding without double-counting self-play ───────────────────────
test('selectRunnableFixtures bounds self-play concurrency without double-counting', () => {
    const event = T.createNationsLeagueEvent({
        sequence: 7,
        version: 'v112',
        bot: SAMPLE_BOT,
        botProfile: SAMPLE_PROFILE,
        roster: FOUR_BASE_ROSTER,
        options: { doubleHeader: true, maxConcurrent: 2 },
        availableCivs: AVAILABLE_CIVS,
        ...makeHelpers(),
    });

    // With 4 disjoint entries and maxConcurrent=2, 2 fixtures can run simultaneously
    // even though the SAME botUserId controls all 4 seats.
    const step1 = T.selectRunnableFixtures(
        event.fixtures,
        new Set(),
        () => false,
        2,
        { isNationsLeague: true }
    );
    assert.equal(step1.toLaunch.length, 2, 'two disjoint self-play games can run concurrently');
    assert.equal(step1.activeLive, 2);
    assert.equal(step1.botGameCounts.get(SAMPLE_BOT.id), 2, 'each self-play fixture counts ONCE, not twice');

    // Simulate those 2 running and check we do not launch a 3rd
    const liveIds = new Set();
    step1.toLaunch.forEach((f, idx) => {
        f.sessionId = `sess-${idx + 1}`;
        liveIds.add(f.sessionId);
    });
    const step2 = T.selectRunnableFixtures(
        event.fixtures,
        new Set(),
        id => liveIds.has(id),
        2,
        { isNationsLeague: true }
    );
    assert.equal(step2.toLaunch.length, 0);
    assert.equal(step2.activeLive, 2);
    assert.equal(step2.botGameCounts.get(SAMPLE_BOT.id), 2);

    // One session dies/expires -> should be reported as expired and replaced
    liveIds.delete('sess-1');
    const step3 = T.selectRunnableFixtures(
        event.fixtures,
        new Set(),
        id => liveIds.has(id),
        2,
        { isNationsLeague: true }
    );
    assert.equal(step3.expiredSessionIds.length, 1);
    assert.equal(step3.toLaunch.length, 1);
    assert.equal(step3.activeLive, 2);
});

// ── validateNationsLeagueRequest valid payload ───────────────────────────────────
test('validateNationsLeagueRequest accepts valid unranked payload', () => {
    const res = T.validateNationsLeagueRequest({
        botUsername: 'DonBot',
        botProfile: SAMPLE_PROFILE,
        turnSeconds: 120,
        maxConcurrent: 2,
        doubleHeader: true,
        mapKey: 'random',
        wonders: false,
        expCivs: false,
        entries: FOUR_BASE_ROSTER,
    }, AVAILABLE_CIVS);

    assert.equal(res.ok, true);
    assert.equal(res.botUsername, 'DonBot');
    assert.equal(res.botProfile, SAMPLE_PROFILE);
    assert.equal(res.options.ranked, false);
    assert.equal(res.options.doubleHeader, true);
    assert.equal(res.options.turnSeconds, 120);
    assert.equal(res.options.maxConcurrent, 2);
});

// ── fixed map duplicate civ & custom map rejection (#54 review fixes) ────────────
test('validateNationRoster rejects duplicate civs on fixed maps and allows them on free-nation maps', () => {
    const entries = T.buildNationEntries(SAMPLE_BOT, [
        { civ: 'griechenland', ability: 'basis' },
        { civ: 'griechenland', ability: 'philosophie' },
    ]);
    assert.equal(entries.ok, true);

    const fixedMap = T.validateNationRoster(entries.entries, { mapKey: '0', wonders: false, expCivs: false }, AVAILABLE_CIVS);
    assert.equal(fixedMap.ok, false);
    assert.match(fixedMap.error, /fixed map/i);

    const randomMap = T.validateNationRoster(entries.entries, { mapKey: 'random', wonders: false, expCivs: false }, AVAILABLE_CIVS);
    assert.equal(randomMap.ok, true);

    const tileMap = T.validateNationRoster(entries.entries, { mapKey: 'plaettchen', wonders: false, expCivs: false }, AVAILABLE_CIVS);
    assert.equal(tileMap.ok, true);
});

test('validateNationRoster rejects unsupported custom map ("eigene")', () => {
    const entries = T.buildNationEntries(SAMPLE_BOT, [
        { civ: 'griechenland', ability: 'basis' },
        { civ: 'rom', ability: 'basis' },
    ]);
    const res = T.validateNationRoster(entries.entries, { mapKey: 'eigene', wonders: false, expCivs: false }, AVAILABLE_CIVS);
    assert.equal(res.ok, false);
    assert.match(res.error, /eigene|custom/i);
});

test('sessions.createSession and joinSession wire fixedSeats without a synthetic host seat', () => {
    const sessions = require('../../sessions');
    const created = sessions.createSession({
        isPublic: true,
        isArenaTournament: true,
        isNationsLeague: true,
        selfPlay: true,
        mapKey: 'random',
        maxPlayers: 2,
        playerBots: 'allow',
        fixedSeats: [
            { seat: 0, entryId: 'griechenland:basis', label: 'Greece (basis)', civ: 'griechenland', ability: 'basis', botUserId: SAMPLE_BOT.id, botUsername: SAMPLE_BOT.username },
            { seat: 1, entryId: 'rom:basis', label: 'Rome (basis)', civ: 'rom', ability: 'basis', botUserId: SAMPLE_BOT.id, botUsername: SAMPLE_BOT.username },
        ],
    }, {
        clientId: 'arena-scheduler-nl-1-fix-1',
        name: 'Bot Arena',
        isScheduler: true,
    });
    assert.equal(typeof created, 'object');
    const session = sessions.getSession(created.sessionId);
    assert.equal(session.players.length, 0);

    // Wrong bot account is rejected
    const bad = sessions.joinSession(created.joinCode, created.password, {
        clientId: 'other-bot-client',
        name: 'OtherBot',
        civ: 'aegypten',
        ability: 'basis',
        botUserId: 'other-bot-id',
        botUsername: 'OtherBot',
    });
    assert.equal(typeof bad, 'string');
    assert.equal(session.players.length, 0);

    // Authorized bot takes both fixed seats with fixed civ/ability/entryId
    const j1 = sessions.joinSession(created.joinCode, created.password, {
        clientId: 'bot-seat-1',
        name: 'DonBot',
        civ: 'aegypten',
        ability: 'random',
        botUserId: SAMPLE_BOT.id,
        botUsername: SAMPLE_BOT.username,
    });
    assert.equal(typeof j1, 'object');
    assert.equal(session.players[0].entryId, 'griechenland:basis');
    assert.equal(session.players[0].civ, 'griechenland');
    assert.equal(session.players[0].ability, 'basis');

    const j2 = sessions.joinSession(created.joinCode, created.password, {
        clientId: 'bot-seat-2',
        name: 'DonBot',
        civ: 'aegypten',
        ability: 'random',
        botUserId: SAMPLE_BOT.id,
        botUsername: SAMPLE_BOT.username,
    });
    assert.equal(typeof j2, 'object');
    assert.equal(session.players[1].entryId, 'rom:basis');
    assert.equal(session.players[1].civ, 'rom');
    assert.equal(session.players[1].ability, 'basis');

    // Clean up in-memory session
    sessions.removeSession(created.sessionId);
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed > 0 ? 1 : 0);
