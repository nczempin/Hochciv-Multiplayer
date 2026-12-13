/**
 * Unit tests for multi-bot ladder pods (3- and 4-empire games) and per-bot concurrency limits (#23).
 *
 * Runs without a server or database:
 *   node tests/ladder/ladder-pods.test.js
 */
const L = require('../../async/logic');
const ladder = require('../../async/ladder');
const service = require('../../async/service');
const { AsyncGame, Setting, User } = require('../../models');

let failed = 0;
const ok = (cond, name, info) => {
    console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${info ? '  (' + info + ')' : ''}`);
    if (!cond) failed++;
};

const bot = n => ({ id: 'b' + n, username: 'Bot' + n, isBot: true });
const human = { id: 'h1', username: 'Human', isBot: false };
const B = (id, mmr = 1000, extra = {}) => ({ id, mmr, ...extra });
const done = (pids, gameId = 'g1') => ({ status: 'finished', result: { gameId, winners: [pids[0]] }, participantIds: pids });
const active = pids => ({ status: 'playing', result: null, participantIds: pids });
const podKey = pod => pod.map(b => b.id).sort().join('-');

function testCreateLadderGame() {
    // 3-bot pod
    const r3 = L.createLadderGame([bot(1), bot(2), bot(3)], { ranked: true, turnDays: 3 });
    ok(!r3.error && r3.g.status === 'placement' && r3.g.seats.length === 3 && r3.g.config.playerCount === 3,
        '3-bot pod creates placement game with 3 seats', r3.error || r3.g.status);
    ok(r3.g.seats.every(s => s.kind === 'human' && s.botAccount && s.userId)
        && r3.g.config.arena === true && r3.g.config.arenaLadder === true
        && r3.g.config.mapKey === 'plaettchen' && r3.g.config.isPublic
        && r3.g.config.ranked === true && r3.g.config.turnDays === 3 && r3.g.config.noKi,
        '3-bot pod has arena ladder config, public tile map, no KI');
    ok(typeof L.leave(r3.g, 'b2') === 'string' && typeof L.cancel(r3.g, 'b1') === 'string' && r3.g.status === 'placement',
        '3-bot ladder game cannot be left or cancelled');

    // 4-bot pod (default options)
    const r4 = L.createLadderGame([bot(1), bot(2), bot(3), bot(4)]);
    ok(!r4.error && r4.g.status === 'placement' && r4.g.seats.length === 4 && r4.g.config.playerCount === 4
        && r4.g.config.ranked === false && r4.g.config.turnDays === 1,
        '4-bot pod creates unrated placement game with 4 seats and default turnDays=1', r4.error || r4.g.status);

    // Backwards-compatible 2-arg signature
    const r2 = L.createLadderGame(bot(1), bot(2), { ranked: true, turnDays: 7 });
    ok(!r2.error && r2.g.seats.length === 2 && r2.g.config.playerCount === 2
        && r2.g.config.ranked === true && r2.g.config.turnDays === 7,
        'legacy 2-arg createLadderGame(botA, botB, opts) still works');

    // Validation errors
    ok(!!L.createLadderGame([]).error, 'rejects empty bot array');
    ok(!!L.createLadderGame([bot(1)]).error, 'rejects 1-bot array');
    ok(!!L.createLadderGame([bot(1), bot(2), bot(3), bot(4), bot(5)]).error, 'rejects 5-bot array');
    ok(!!L.createLadderGame([bot(1), bot(2), bot(1)]).error, 'rejects duplicate bot in 3-bot pod');
    ok(!!L.createLadderGame([bot(1), bot(2), human]).error, 'rejects human in 3-bot pod');
    ok(!!L.createLadderGame([bot(1), null, bot(3)]).error, 'rejects null entry in pod');
}

function testPodMatchups() {
    // 3-bot pods
    ok(ladder.selectMatchups([B('a'), B('b')], [], true, 3).length === 0, '3-bot pod: 2 bots produce no pod');
    const p3One = ladder.selectMatchups([B('a'), B('b'), B('c'), B('d'), B('e')], [], true, 3);
    ok(p3One.length === 1 && p3One[0].length === 3 && new Set(p3One[0].map(b => b.id)).size === 3,
        '3-bot pod: 5 bots produce 1 pod of 3 distinct bots');
    const p3Two = ladder.selectMatchups([B('a'), B('b'), B('c'), B('d'), B('e'), B('f')], [], true, 3);
    const p3AllIds = p3Two.flat().map(b => b.id);
    ok(p3Two.length === 2 && p3Two.every(p => p.length === 3) && new Set(p3AllIds).size === 6,
        '3-bot pod: 6 bots produce 2 disjoint pods of 3');

    // 4-bot pods
    ok(ladder.selectMatchups([B('a'), B('b'), B('c')], [], true, 4).length === 0, '4-bot pod: 3 bots produce no pod');
    const p4One = ladder.selectMatchups([B('a'), B('b'), B('c'), B('d'), B('e')], [], true, 4);
    ok(p4One.length === 1 && p4One[0].length === 4 && new Set(p4One[0].map(b => b.id)).size === 4,
        '4-bot pod: 5 bots produce 1 pod of 4 distinct bots');
    const p4Two = ladder.selectMatchups(['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'].map(id => B(id)), [], true, 4);
    const p4AllIds = p4Two.flat().map(b => b.id);
    ok(p4Two.length === 2 && p4Two.every(p => p.length === 4) && new Set(p4AllIds).size === 8,
        '4-bot pod: 8 bots produce 2 disjoint pods of 4');

    // avoidRematches for pods
    ok(ladder.selectMatchups([B('a'), B('b'), B('c')], [done(['a', 'b', 'c'])], true, 3).length === 0,
        '3-bot pod: avoidRematches blocks immediate rematch with only 3 bots');
    const p3Allow = ladder.selectMatchups([B('a'), B('b'), B('c')], [done(['a', 'b', 'c'])], false, 3);
    ok(p3Allow.length === 1 && podKey(p3Allow[0]) === 'a-b-c',
        '3-bot pod: avoidRematches=false allows rematch');

    // Fewest-games-first in 3-bot pod
    const p3Fewest = ladder.selectMatchups(
        [B('a'), B('b'), B('c'), B('d')],
        [done(['a', 'b', 'c'], 'g1'), done(['a', 'b', 'c'], 'g2')],
        false, 3
    );
    ok(p3Fewest.length === 1 && p3Fewest[0].some(b => b.id === 'd'),
        '3-bot pod: bot with fewest counted games is seated first');

    // Closest average MMR in 3-bot pod
    const p3Mmr = ladder.selectMatchups(
        [B('a', 1000), B('b', 1010), B('c', 1020), B('d', 1500)],
        [], true, 3
    );
    ok(p3Mmr.length === 1 && podKey(p3Mmr[0]) === 'a-b-c',
        '3-bot pod: selects closest MMR trio', p3Mmr.map(podKey).join(', '));

    // Cancelled game does not block rematch
    ok(ladder.selectMatchups([B('a'), B('b'), B('c')],
        [{ status: 'cancelled', result: null, participantIds: ['a', 'b', 'c'] }], true, 3).length === 1,
        '3-bot pod: cancelled game is ignored for rematches and active count');
}

function testConcurrency() {
    const MAX = service.MAX_ACTIVE_PER_USER;

    // Default maxActive = 1
    ok(ladder.selectMatchups([B('a'), B('b')], [], false).length === 1,
        'default maxActive=1 yields 1 duel for 2 bots');

    // maxActive = 2, avoidRematches = false
    const c2Allow = ladder.selectMatchups([B('a'), B('b')], [], false, 2, 2);
    ok(c2Allow.length === 2 && c2Allow.every(p => podKey(p) === 'a-b'),
        'maxActive=2 without avoidRematches pairs 2 concurrent duels');

    // maxActive = 2, avoidRematches = true with only 2 bots
    ok(ladder.selectMatchups([B('a'), B('b')], [], true, 2, 2).length === 1,
        'maxActive=2 with avoidRematches=true does not schedule duplicate immediate rematch');

    // maxActive = 2, avoidRematches = true with 4 bots -> 4 diverse games (each bot plays 2)
    const c4Div = ladder.selectMatchups([B('a'), B('b'), B('c'), B('d')], [], true, 2, 2);
    const counts4 = new Map();
    for (const p of c4Div) for (const b of p) counts4.set(b.id, (counts4.get(b.id) || 0) + 1);
    ok(c4Div.length === 4 && new Set(c4Div.map(podKey)).size === 4
        && [...counts4.values()].every(v => v === 2),
        'maxActive=2 with avoidRematches=true schedules 4 unique duels across 4 bots', c4Div.map(podKey).join(' '));

    // Per-bot maxActive lower than admin maxActive
    const perBotLow = ladder.selectMatchups(
        [B('a', 1000, { maxActive: 1 }), B('b', 1000), B('c', 1000)],
        [], false, 2, 3
    );
    const lowCountA = perBotLow.flat().filter(b => b.id === 'a').length;
    ok(lowCountA === 1 && perBotLow.length >= 2,
        'per-bot maxActive=1 caps bot a even when admin maxActive=3', perBotLow.map(podKey).join(' '));

    // Per-bot maxActive higher than admin maxActive is clamped to admin maxActive
    const perBotHigh = ladder.selectMatchups(
        [B('a', 1000, { maxActive: 5 }), B('b', 1000, { maxActive: 5 })],
        [], false, 2, 2
    );
    ok(perBotHigh.length === 2,
        'per-bot maxActive > admin maxActive is clamped to admin maxActive');

    // Ceiling clamp to MAX_ACTIVE_PER_USER
    const clamped = ladder.selectMatchups(
        [B('a', 1000, { maxActive: MAX + 10 }), B('b', 1000, { maxActive: MAX + 10 })],
        [], false, 2, MAX + 10
    );
    ok(clamped.length === MAX,
        `concurrency is clamped to MAX_ACTIVE_PER_USER (${MAX})`, String(clamped.length));

    // Active games reduce remaining capacity
    const withActive1 = ladder.selectMatchups([B('a'), B('b')], [active(['a', 'b'])], false, 2, 1);
    ok(withActive1.length === 0, 'active game saturates bot at maxActive=1');

    const withActive2 = ladder.selectMatchups([B('a'), B('b')], [active(['a', 'b'])], false, 2, 2);
    ok(withActive2.length === 1, 'bot with 1 active game and maxActive=2 gets 1 more game');

    const withActivePod = ladder.selectMatchups(
        [B('a'), B('b'), B('c'), B('d')],
        [active(['a', 'b', 'c'])],
        false, 3, 1
    );
    ok(withActivePod.length === 0, '3-bot pod: 3 busy bots at maxActive=1 leave only 1 free, so no pod');

    // Active game blocks rematch across ticks when avoidRematches=true
    const activeRematchBlocked = ladder.selectMatchups(
        [B('a'), B('b')],
        [active(['a', 'b'])],
        true, 2, 2
    );
    ok(activeRematchBlocked.length === 0,
        'active duel blocks identical rematch across ticks when avoidRematches=true');

    const activeRematchAllowed = ladder.selectMatchups(
        [B('a'), B('b')],
        [active(['a', 'b'])],
        false, 2, 2
    );
    ok(activeRematchAllowed.length === 1 && podKey(activeRematchAllowed[0]) === 'a-b',
        'active duel still allows rematch when avoidRematches=false');

    // Same-tick activePairs prevents repeating a pair across 3 concurrent duels with 4 bots
    const c4Max3 = ladder.selectMatchups(
        [B('a'), B('b'), B('c'), B('d')],
        [], true, 2, 3
    );
    ok(c4Max3.length === 6 && new Set(c4Max3.map(podKey)).size === 6,
        'maxActive=3 with avoidRematches=true schedules all 6 unique duels without repeats', c4Max3.map(podKey).join(' '));

    // Account-wide remaining capacity caps pairing alongside ladder maxActive
    const accountCap = new Map([['a', 1], ['b', 1]]);
    const cappedByAccount = ladder.selectMatchups(
        [B('a'), B('b')], [], false, 2, 3, accountCap
    );
    ok(cappedByAccount.length === 1,
        'accountRemaining=1 caps bots to 1 new duel even when ladder maxActive=3');

    const accountCapZero = new Map([['a', 0], ['b', 3]]);
    ok(ladder.selectMatchups([B('a'), B('b')], [], false, 2, 3, accountCapZero).length === 0,
        'accountRemaining=0 prevents scheduling a duel');
}

async function testTickFixes() {
    const origSettingFind = Setting.findByPk;
    const origAsyncFind = AsyncGame.findAll;
    const origUserFind = User.findAll;
    const origCreate = service.createLadderGame;
    const origLog = console.log;
    const origErr = console.error;

    const bots = [1, 2, 3, 4].map(n => ({
        id: 'tb' + n, username: 'TickBot' + n, ownerId: 'owner' + n,
        accountType: 'bot', arenaLadderOptIn: true, isActive: true, mmr: 1000,
    }));
    const created = [];
    let currentSettings = {
        enabled: true, turnDays: 1, avoidRematches: false, sameOwnerRanked: false,
        pairingIntervalSeconds: 60, placement: 'leaderboard', recentGamesLimit: 30,
        playerCount: 4, maxActivePerBot: 3,
    };
    let nonLadderGames = [];
    let ladderActiveGames = [];

    Setting.findByPk = async () => ({ value: JSON.stringify(currentSettings) });
    User.findAll = async ({ where }) => {
        if (where && where.accountType === 'bot') return bots;
        return bots.map(b => ({ id: b.ownerId, isActive: true, role: 'botcreator' }));
    };
    AsyncGame.findAll = async (opts) => {
        if (opts.where && opts.where.arenaLadder && opts.where.status === 'finished') return [];
        if (opts.where && opts.where.arenaLadder) return ladderActiveGames;
        return [...ladderActiveGames, ...nonLadderGames];
    };
    service.createLadderGame = async (pod, opts) => {
        created.push({ pod, opts });
        return { id: 'g' + created.length };
    };
    console.log = () => {};
    console.error = () => {};

    try {
        for (const b of bots) ladder.seen(b);

        // 4-bot pod with multiple owners must be unrated (MAX_RANKED_EMPIRES = 3)
        await ladder.tick();
        console.log = origLog;
        ok(created.length === 3 && created.every(c => c.pod.length === 4 && c.opts.ranked === false),
            'tick creates 4-bot multi-owner pods as unrated');

        // 29 non-ladder active games per bot -> only 1 ladder duel allowed despite maxActivePerBot=3
        console.log = () => {};
        created.length = 0;
        currentSettings = { ...currentSettings, playerCount: 2, maxActivePerBot: 3, avoidRematches: false };
        const twoBots = bots.slice(0, 2);
        nonLadderGames = Array.from({ length: service.MAX_ACTIVE_PER_USER - 1 }, () => ({
            status: 'playing', participantIds: twoBots.map(b => b.id),
        }));
        const origBotFilter = User.findAll;
        User.findAll = async ({ where }) => {
            if (where && where.accountType === 'bot') return twoBots;
            return twoBots.map(b => ({ id: b.ownerId, isActive: true, role: 'botcreator' }));
        };
        await ladder.tick();
        User.findAll = origBotFilter;
        console.log = origLog;
        ok(created.length === 1 && created[0].opts.ranked === true,
            'tick respects account-wide MAX_ACTIVE_PER_USER with 29 non-ladder games', String(created.length));
    } finally {
        Setting.findByPk = origSettingFind;
        AsyncGame.findAll = origAsyncFind;
        User.findAll = origUserFind;
        service.createLadderGame = origCreate;
        console.log = origLog;
        console.error = origErr;
        for (const b of bots) ladder.seen({ ...b, arenaLadderOptIn: false });
    }
}

async function testConfigure() {
    const origFind = Setting.findByPk;
    const origUpsert = Setting.upsert;
    let stored = null;
    Setting.findByPk = async () => stored ? { value: JSON.stringify(stored) } : null;
    Setting.upsert = async ({ value }) => { stored = JSON.parse(value); };
    try {
        const initial = await ladder.settings();
        ok(initial.playerCount === 2 && initial.maxActivePerBot === 1,
            'default settings have playerCount=2 and maxActivePerBot=1', JSON.stringify(initial));

        const base = { enabled: false, turnDays: 3, avoidRematches: true, sameOwnerRanked: false };
        const MAX = service.MAX_ACTIVE_PER_USER;

        const invalidPlayerCounts = await Promise.all([1, 5, 2.5, '3', null].map(playerCount =>
            ladder.configure({ ...base, playerCount }, 'test')));
        ok(invalidPlayerCounts.every(r => !!r.error), 'configure rejects invalid playerCount values');

        const invalidMaxActive = await Promise.all([0, -1, 1.5, '2', null, MAX + 1].map(maxActivePerBot =>
            ladder.configure({ ...base, maxActivePerBot }, 'test')));
        ok(invalidMaxActive.every(r => !!r.error), `configure rejects invalid maxActivePerBot values (ceiling ${MAX})`);

        const saved = await ladder.configure({ ...base, playerCount: 4, maxActivePerBot: 3 }, 'test');
        ok(!saved.error && saved.playerCount === 4 && saved.maxActivePerBot === 3,
            'configure accepts valid playerCount=4 and maxActivePerBot=3');

        const preserved = await ladder.configure({ ...base }, 'test');
        ok(!preserved.error && preserved.playerCount === 4 && preserved.maxActivePerBot === 3,
            'configure preserves saved playerCount and maxActivePerBot when omitted');

        const savedMax = await ladder.configure({ ...base, playerCount: 3, maxActivePerBot: MAX }, 'test');
        ok(!savedMax.error && savedMax.playerCount === 3 && savedMax.maxActivePerBot === MAX,
            `configure accepts maxActivePerBot equal to MAX_ACTIVE_PER_USER (${MAX})`);
    } finally {
        Setting.findByPk = origFind;
        Setting.upsert = origUpsert;
    }
}

(async () => {
    testCreateLadderGame();
    testPodMatchups();
    testConcurrency();
    await testConfigure();
    await testTickFixes();
    console.log(failed ? `\n${failed} check(s) failed` : '\nall passed');
    process.exit(failed ? 1 : 0);
})().catch(err => { console.error(err); process.exit(1); });
