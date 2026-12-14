/**
 * Focused unit tests for arena tagging and filtering (#25) — no DB or running server required.
 *
 * Run:
 *   node tests/stats/arena-tagging.test.js
 */
const assert = require('assert');
const Module = require('module');

let failed = 0;
let passed = 0;
function test(name, fn) {
    try {
        fn();
        passed++;
        console.log(`PASS  ${name}`);
    } catch (err) {
        failed++;
        console.error(`FAIL  ${name}\n      ${err.stack || err.message}`);
    }
}

// Stub Sequelize / models / express-rate-limit so modules load without a database or node_modules.
const stubModules = {
    sequelize: { Op: { is: Symbol('is'), ne: Symbol('ne') } },
    '../models': {
        Game: {},
        Replay: {},
        sequelize: {
            literal: sql => ({ __literal: sql }),
        },
    },
    express: {
        Router: () => ({ get: () => {} }),
    },
    '../utils/rateLimit': { perMinute: () => (_req, _res, next) => next && next() },
};

const origLoad = Module._load;
Module._load = function patchedLoad(request, parent, isMain) {
    if (Object.prototype.hasOwnProperty.call(stubModules, request)) {
        return stubModules[request];
    }
    return origLoad.apply(this, arguments);
};

const Facts = require('../../utils/facts');
const GameStats = require('../../utils/gamestats');
const statsRoute = require('../../routes/stats');
const gamesRoute = require('../../routes/games');

function makeFact(overrides = {}) {
    return Object.assign({
        v: 1,
        src: 'replay',
        ver: 'v113',
        r: 20,
        n: 2,
        mode: 'duel',
        map: 'plaettchen',
        ev: false,
        wo: true,
        win: 'science',
        shared: false,
        p: [
            { civ: 'england', ab: 'basis', kind: 'human', pb: true, lvl: null, pos: 1, won: true, dead: false, s: 120, c: 4, pop: 20, a: 3, w: [], t: {} },
            { civ: 'griechenland', ab: 'basis', kind: 'human', pb: true, lvl: null, pos: 2, won: false, dead: false, s: 90, c: 3, pop: 15, a: 2, w: [], t: {} },
        ],
    }, overrides);
}

test('Facts.isArena / isArenaLadder detect participant flags', () => {
    assert.strictEqual(Facts.isArena(null), false);
    assert.strictEqual(Facts.isArena([{ civ: 'england' }]), false);
    assert.strictEqual(Facts.isArena([{ civ: 'england', arena: true }]), true);
    assert.strictEqual(Facts.isArena([{ civ: 'england', arenaLadder: true }]), true);

    assert.strictEqual(Facts.isArenaLadder([{ civ: 'england', arena: true }]), false);
    assert.strictEqual(Facts.isArenaLadder([{ civ: 'england', arenaLadder: true }]), true);
});

test('Facts.markArena preserves ordinary facts and tags arena / ladder facts', () => {
    const base = makeFact();
    const unmarked = Facts.markArena(base, [{ civ: 'england' }]);
    assert.strictEqual(unmarked, base);
    assert.strictEqual('arena' in unmarked, false);
    assert.strictEqual('arenaLadder' in unmarked, false);

    const arenaTagged = Facts.markArena(base, [{ civ: 'england', arena: true }]);
    assert.strictEqual(arenaTagged.arena, true);
    assert.strictEqual('arenaLadder' in arenaTagged, false);

    const ladderTagged = Facts.markArena(base, [{ civ: 'england', arena: true, arenaLadder: true }]);
    assert.strictEqual(ladderTagged.arena, true);
    assert.strictEqual(ladderTagged.arenaLadder, true);

    const ladderOnly = Facts.markArena(base, [{ civ: 'england', arenaLadder: true }]);
    assert.strictEqual(ladderOnly.arena, true);
    assert.strictEqual(ladderOnly.arenaLadder, true);
});

test('Facts.fromRecord carries arena and arenaLadder from participants', () => {
    const manual = Facts.fromRecord({
        version: 'v113',
        durationRounds: 18,
        participants: [
            { civ: 'england', isBot: false, isWinner: true },
            { civ: 'rom', isBot: false, isWinner: false },
        ],
    });
    assert.strictEqual('arena' in manual, false);
    assert.strictEqual('arenaLadder' in manual, false);

    const arena = Facts.fromRecord({
        version: 'v113',
        durationRounds: 18,
        participants: [
            { civ: 'england', isBot: false, isWinner: true, arena: true, arenaLadder: true },
            { civ: 'rom', isBot: false, isWinner: false, arena: true, arenaLadder: true },
        ],
    });
    assert.strictEqual(arena.arena, true);
    assert.strictEqual(arena.arenaLadder, true);
});

test('GameStats.aggregate filters by arena: all | arena | manual', () => {
    const rows = [
        { id: 'manual-1', ver: 'v113', f: makeFact() },
        { id: 'arena-1', ver: 'v113', arena: true, f: makeFact({ arena: true }) },
        { id: 'ladder-1', ver: 'v113', f: makeFact({ arena: true, arenaLadder: true }) },
        { id: 'ladder-row-only', ver: 'v113', arena: true, arenaLadder: true, f: makeFact() },
    ];

    const all = GameStats.aggregate(rows, { seats: 'bots', arena: 'all' });
    assert.strictEqual(all.query.arena, 'all');
    assert.strictEqual(all.games, 4);

    const onlyArena = GameStats.aggregate(rows, { seats: 'bots', arena: 'arena' });
    assert.strictEqual(onlyArena.query.arena, 'arena');
    assert.strictEqual(onlyArena.games, 3);

    const onlyManual = GameStats.aggregate(rows, { seats: 'bots', arena: 'manual' });
    assert.strictEqual(onlyManual.query.arena, 'manual');
    assert.strictEqual(onlyManual.games, 1);

    const fallback = GameStats.aggregate(rows, { seats: 'bots', arena: 'bogus' });
    assert.strictEqual(fallback.query.arena, 'all');
    assert.strictEqual(fallback.games, 4);
});

test('routes/stats query parser handles arena filter', () => {
    assert.strictEqual(statsRoute.query({}).arena, 'all');
    assert.strictEqual(statsRoute.query({ arena: 'arena' }).arena, 'arena');
    assert.strictEqual(statsRoute.query({ arena: 'manual' }).arena, 'manual');
    assert.strictEqual(statsRoute.query({ arena: 'invalid' }).arena, 'all');
});

test('routes/games arena filter and game predicates', () => {
    assert.strictEqual(gamesRoute.parseArenaFilter(undefined), 'all');
    assert.strictEqual(gamesRoute.parseArenaFilter('arena'), 'arena');
    assert.strictEqual(gamesRoute.parseArenaFilter('manual'), 'manual');
    assert.strictEqual(gamesRoute.parseArenaFilter('other'), 'all');

    assert.strictEqual(gamesRoute.arenaWhere('all'), undefined);
    assert.ok(gamesRoute.arenaWhere('arena').__literal.includes('"arena":true'));
    assert.ok(gamesRoute.arenaWhere('manual').__literal.startsWith('NOT '));
    assert.ok(gamesRoute.arenaWhere('manual').__literal.includes('COALESCE("facts"'));

    assert.strictEqual(gamesRoute.isArenaGame({ participants: [{ civ: 'england' }], facts: {} }), false);
    assert.strictEqual(gamesRoute.isArenaGame({ participants: [{ civ: 'england', arena: true }], facts: null }), true);
    assert.strictEqual(gamesRoute.isArenaGame({ participants: [], facts: { arenaLadder: true } }), true);
    assert.strictEqual(gamesRoute.isArenaLadderGame({ participants: [{ civ: 'england', arena: true }], facts: { arena: true } }), false);
    assert.strictEqual(gamesRoute.isArenaLadderGame({ participants: [{ civ: 'england', arenaLadder: true }], facts: null }), true);
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
