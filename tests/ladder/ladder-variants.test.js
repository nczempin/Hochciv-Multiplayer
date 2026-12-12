/**
 * Unit tests for configurable bot ladder rule variants and engine version selection (#22).
 *
 *   node tests/ladder/ladder-variants.test.js
 */
const { Setting } = require('../../models');
const engine = require('../../engine-adapter');
const L = require('../../async/logic');
const ladder = require('../../async/ladder');

let failed = 0;
const ok = (cond, name, info) => {
    console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${info ? '  (' + info + ')' : ''}`);
    if (!cond) failed++;
};

const bot = n => ({ id: 'b' + n, username: 'Bot' + n, isBot: true });
const human = { id: 'h1', username: 'Human', isBot: false };

const baseSettings = {
    enabled: false,
    turnDays: 3,
    avoidRematches: true,
    sameOwnerRanked: false,
    pairingIntervalSeconds: 15,
    placement: 'leaderboard',
    recentGamesLimit: 30,
};

async function testConfigure() {
    const origFindByPk = Setting.findByPk;
    const origUpsert = Setting.upsert;
    let stored = null;

    Setting.findByPk = async () => (stored ? { value: stored } : null);
    Setting.upsert = async ({ value }) => { stored = value; };

    try {
        const initial = await ladder.settings();
        ok(initial.mapKey === 'plaettchen' && initial.wonders === false && initial.events === false
            && initial.marathon === false && initial.hexTiles === false && initial.engineVersion === null,
        'default ladder settings preserve original behavior');

        const oldVersion = engine.OLD_VERSIONS[0];
        ok(Array.isArray(ladder.availableEngineVersions())
            && ladder.availableEngineVersions().includes(engine.version())
            && ladder.availableEngineVersions().includes(oldVersion),
        'availableEngineVersions lists current and older engines');

        const saved = await ladder.configure({
            ...baseSettings,
            mapKey: '0',
            wonders: true,
            events: true,
            marathon: true,
            hexTiles: true,
            engineVersion: oldVersion,
        }, 'tester');
        ok(!saved.error && saved.mapKey === '0' && saved.wonders === true && saved.events === true
            && saved.marathon === true && saved.hexTiles === true && saved.engineVersion === oldVersion,
        'configure stores all new rule variants and pinned engine version', JSON.stringify(saved));

        // Legacy client omitting all new fields preserves saved values
        const legacy = await ladder.configure({ ...baseSettings, enabled: false }, 'legacy-client');
        ok(!legacy.error && legacy.mapKey === '0' && legacy.wonders === true && legacy.events === true
            && legacy.marathon === true && legacy.hexTiles === true && legacy.engineVersion === oldVersion,
        'omitted variant fields are preserved for legacy clients', JSON.stringify(legacy));

        // Explicit null clears pinned engine version back to server default
        const unpinned = await ladder.configure({ ...baseSettings, engineVersion: null }, 'tester');
        ok(!unpinned.error && unpinned.engineVersion === null, 'engineVersion null resets to server default');

        // Validation errors
        ok(!!(await ladder.configure({ ...baseSettings, mapKey: 'marathon' })).error, 'invalid mapKey rejected');
        ok(!!(await ladder.configure({ ...baseSettings, mapKey: 'eigene' })).error, 'custom mapKey rejected');
        ok(!!(await ladder.configure({ ...baseSettings, wonders: 'yes' })).error, 'non-boolean wonders rejected');
        ok(!!(await ladder.configure({ ...baseSettings, events: 1 })).error, 'non-boolean events rejected');
        ok(!!(await ladder.configure({ ...baseSettings, marathon: 'true' })).error, 'non-boolean marathon rejected');
        ok(!!(await ladder.configure({ ...baseSettings, hexTiles: null })).error, 'null hexTiles rejected');
        ok(!!(await ladder.configure({ ...baseSettings, engineVersion: 'v999' })).error, 'unknown engineVersion rejected');
        ok(!!(await ladder.configure({ ...baseSettings, engineVersion: '' })).error, 'empty string engineVersion rejected');
        ok(!!(await ladder.configure({ ...baseSettings, engineVersion: 123 })).error, 'non-string engineVersion rejected');
    } finally {
        Setting.findByPk = origFindByPk;
        Setting.upsert = origUpsert;
    }
}

function testCreateLadderGame() {
    // Default behavior unchanged
    const def = L.createLadderGame(bot(1), bot(2), { ranked: true, turnDays: 3 });
    ok(!def.error && def.g.status === 'placement' && def.g.engine === engine.version()
        && def.g.config.mapKey === 'plaettchen' && def.g.config.wonders === false
        && def.g.config.events === false && def.g.config.hexTiles === false && def.g.config.ranked === true,
    'default createLadderGame uses plaettchen, placement, current engine, and false variant flags');

    // Tile map with wonders, events, hexTiles
    const tileVariants = L.createLadderGame(bot(1), bot(2), {
        ranked: true, mapKey: 'plaettchen', wonders: true, events: true, hexTiles: true,
    });
    ok(!tileVariants.error && tileVariants.g.status === 'placement'
        && tileVariants.g.config.wonders === true && tileVariants.g.config.events === true
        && tileVariants.g.config.hexTiles === true,
    'plaettchen variant applies wonders, events, and hexTiles');

    // Classic map '0'
    const classic = L.createLadderGame(bot(1), bot(2), {
        ranked: true, mapKey: '0', wonders: true, events: true, hexTiles: true,
    });
    ok(!classic.error && classic.g.status === 'playing' && classic.g.config.mapKey === '0'
        && classic.g.config.ranked === false && classic.g.config.hexTiles === false
        && classic.g.config.wonders === true && classic.g.config.events === true,
    'classic map 0 starts playing, disables ranked and hexTiles, keeps wonders and events', classic.error);

    // Marathon variant (pre-phase draft)
    const marathon = L.createLadderGame(bot(1), bot(2), { ranked: true, marathon: true, events: true });
    ok(!marathon.error && marathon.g.status === 'draft' && marathon.g.config.mapKey === 'marathon'
        && marathon.g.config.ranked === false && marathon.g.seats.length === 4
        && marathon.g.seats.filter(s => s.botAccount).length === 2,
    'marathon variant enters draft with 2 bots + 2 KI seats and unranked', marathon.error);

    // Pinned engine version
    const oldVersion = engine.OLD_VERSIONS[0];
    const pinned = L.createLadderGame(bot(1), bot(2), { engineVersion: oldVersion });
    ok(!pinned.error && pinned.g.engine === oldVersion && pinned.g.status === 'placement',
    `pinned engineVersion sets g.engine to ${oldVersion}`, pinned.error);

    // Non-arena create() ignores engineVersion spoofing
    const spoofed = L.create(human, {
        engineVersion: oldVersion,
        config: { mapKey: 'plaettchen', playerCount: 2, kiCount: 0 },
    });
    ok(!spoofed.error && spoofed.g.engine === engine.version(),
    'non-arena create() ignores spoofed engineVersion');

    // Invalid inputs
    ok(!!L.createLadderGame(bot(1), bot(2), { mapKey: 'eigene' }).error,
        'createLadderGame rejects unsupported mapKey');
    ok(!!L.createLadderGame(bot(1), bot(2), { engineVersion: 'v999' }).error,
        'createLadderGame rejects unknown engineVersion');
}

function testEligibleForRules() {
    const basicBot = bot(1);
    const arrayCapBot = { ...bot(2), capabilities: ['marathon'] };
    const objCapBot = { ...bot(3), capabilities: { marathon: true } };
    const setCapBot = { ...bot(4), capabilities: new Set(['marathon']) };
    const arenaCapBot = { ...bot(5), arenaCapabilities: ['marathon'] };
    const disabledCapBot = { ...bot(6), capabilities: { marathon: false } };

    ok(ladder.eligibleForRules(basicBot, {}), 'basic bot eligible for default rules');
    ok(ladder.eligibleForRules(basicBot, { marathon: false, wonders: true, events: true }),
        'basic bot eligible for non-prephase rules');
    ok(!ladder.eligibleForRules(basicBot, { marathon: true }),
        'basic bot without capabilities excluded from marathon draft');
    ok(!ladder.eligibleForRules(disabledCapBot, { marathon: true }),
        'bot with marathon: false excluded from marathon draft');
    ok(ladder.eligibleForRules(arrayCapBot, { marathon: true }),
        'bot with capabilities array advertising marathon is eligible');
    ok(ladder.eligibleForRules(objCapBot, { marathon: true }),
        'bot with capabilities object advertising marathon is eligible');
    ok(ladder.eligibleForRules(setCapBot, { marathon: true }),
        'bot with capabilities Set advertising marathon is eligible');
    ok(ladder.eligibleForRules(arenaCapBot, { marathon: true }),
        'bot with arenaCapabilities advertising marathon is eligible');
    ok(!ladder.eligibleForRules(null, {}), 'null bot is not eligible');
}

(async () => {
    await testConfigure();
    testCreateLadderGame();
    testEligibleForRules();
    console.log(failed ? `\n${failed} check(s) failed` : '\nall passed');
    process.exit(failed ? 1 : 0);
})().catch(err => { console.error(err); process.exit(1); });
