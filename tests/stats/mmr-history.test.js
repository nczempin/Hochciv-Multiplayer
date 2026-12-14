/**
 * Unit tests for MMR vs. time history (#83, #84).
 * Runs without a server or DB:
 *
 *   node tests/stats/mmr-history.test.js
 */
const assert = require('assert');
const Module = require('module');
const path = require('path');
const fs = require('fs');

let passed = 0;
function test(name, fn) {
    fn();
    console.log(`PASS  ${name}`);
    passed++;
}

// Stub ../models and ../utils/rateLimit so no DB/express deps are needed
const origLoad = Module._load;
const mmrHistoryPath = path.resolve(__dirname, '../../utils/mmr-history.js');
const modelsPath = path.resolve(__dirname, '../../models/index.js');
const rateLimitPath = path.resolve(__dirname, '../../utils/rateLimit.js');

const mockState = { users: [], games: [] };
Module._load = function (request, parent, isMain) {
    if (request === 'sequelize') {
        return { Op: { gte: Symbol('gte'), lte: Symbol('lte') } };
    }
    if (parent && parent.filename === mmrHistoryPath && request === '../models') {
        return {
            User: { findAll: async () => mockState.users },
            Game: { findAll: async () => mockState.games },
        };
    }
    if (request === '../utils/rateLimit' || path.resolve(path.dirname(parent.filename), request) === rateLimitPath) {
        return { perMinute: () => (_req, _res, next) => next() };
    }
    return origLoad.apply(this, arguments);
};

const MmrHistory = require('../../utils/mmr-history');
const MMR_CHART = require('../../client/mmr-chart');

test('#83: extractSeries returns ordered {t, mmr} points and filters date bounds', () => {
    const games = [
        { matchDate: '2026-12-01T10:00:00Z', participants: [{ dbUserId: 'u1', oldMmr: 1000, newMmr: 1015, mmrShift: 15 }] },
        { matchDate: '2026-12-05T10:00:00Z', participants: [{ dbUserId: 'u1', oldMmr: 1015, mmrShift: -10 }] },
        { matchDate: '2026-12-10T10:00:00Z', participants: [{ dbUserId: 'u1', oldMmr: 1005, newMmr: 1025, mmrShift: 20 }] },
    ];
    const all = MmrHistory.extractSeries(games, ['u1']);
    assert.deepStrictEqual(all.get('u1'), [
        { t: '2026-12-01T10:00:00.000Z', mmr: 1015 },
        { t: '2026-12-05T10:00:00.000Z', mmr: 1005 },
        { t: '2026-12-10T10:00:00.000Z', mmr: 1025 },
    ]);

    const bounded = MmrHistory.extractSeries(games, ['u1'], {
        from: MmrHistory.parseDateBound('2026-12-02', false),
        to: MmrHistory.parseDateBound('2026-12-09', true),
    });
    assert.deepStrictEqual(bounded.get('u1'), [
        { t: '2026-12-05T10:00:00.000Z', mmr: 1005 },
    ]);
});

test('#84: extractSeries supports multiple users and extractArenaWindows groups active windows', () => {
    const games = [
        { matchDate: '2026-12-01T10:00:00Z', participants: [{ dbUserId: 'b1', newMmr: 1010, arena: true }, { dbUserId: 'b2', newMmr: 990, arena: true }] },
        { matchDate: '2026-12-01T11:30:00Z', participants: [{ dbUserId: 'b1', newMmr: 1022, arenaLadder: true }] },
        { matchDate: '2026-12-02T10:00:00Z', participants: [{ dbUserId: 'b2', newMmr: 1005 }] }, // manual game
        { matchDate: '2026-12-03T10:00:00Z', participants: [{ dbUserId: 'b1', newMmr: 1030 }], facts: { arena: true } },
    ];
    const series = MmrHistory.extractSeries(games, ['b1', 'b2']);
    assert.strictEqual(series.get('b1').length, 3);
    assert.strictEqual(series.get('b2').length, 2);

    const windows = MmrHistory.extractArenaWindows(games);
    assert.strictEqual(windows.length, 2);
    assert.strictEqual(windows[0].start, '2026-12-01T10:00:00.000Z');
    assert.strictEqual(windows[0].end, '2026-12-01T11:30:00.000Z');
    assert.strictEqual(windows[1].start, '2026-12-03T10:00:00.000Z');
});

test('#83/#84: MMR_CHART.buildSvg renders multi-series lines, legend, and arena bands', () => {
    const svg = MMR_CHART.buildSvg([
        { id: 'b1', username: 'Bot1', points: [{ t: '2026-12-01T10:00:00Z', mmr: 1000 }, { t: '2026-12-02T10:00:00Z', mmr: 1020 }] },
        { id: 'b2', username: 'Bot2', points: [{ t: '2026-12-01T10:00:00Z', mmr: 1000 }, { t: '2026-12-02T10:00:00Z', mmr: 980 }] },
    ], [{ start: '2026-12-01T10:00:00Z', end: '2026-12-01T12:00:00Z' }], true);
    assert.ok(svg.includes('<svg'));
    assert.ok(svg.includes('<polyline'));
    assert.ok(svg.includes('<rect'));
    assert.ok(svg.includes('Bot1') && svg.includes('Bot2'));
});

test('MMR_CHART.presetRange returns 7d, 30d, and empty bounds for all', () => {
    assert.deepStrictEqual(MMR_CHART.presetRange('all'), { from: '', to: '' });
    const r7 = MMR_CHART.presetRange('7d');
    const r30 = MMR_CHART.presetRange('30d');
    assert.ok(/^\d{4}-\d{2}-\d{2}$/.test(r7.from) && /^\d{4}-\d{2}-\d{2}$/.test(r7.to));
    assert.ok(r30.from < r7.from);
});

console.log(`\n${passed} passed, 0 failed`);
