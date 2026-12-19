/**
 * Unit tests for scripts/import-replay-index.js (#100).
 * Runs without a DB or server:
 *
 *   node tests/stats/import-replay-index.test.js
 */
const assert = require('assert');
const Imp = require('../../scripts/import-replay-index');

let passed = 0;
function test(name, fn) {
    fn();
    console.log(`PASS  ${name}`);
    passed++;
}

const SAMPLE_JSONL = [
    JSON.stringify({
        id: '11111111-1111-4111-8111-111111111111',
        date: '2026-12-02T10:00:00.000Z',
        version: 'v116',
        ranked: true,
        rounds: 6,
        winners: ['BotA'],
        players: [
            { name: 'BotA', kind: 'bot', nation: 'Griechenland', points: 40, winner: true, mmrShift: 15 },
            { name: 'BotB', kind: 'bot', nation: 'Rom', points: 25, winner: false, mmrShift: -15 },
        ],
    }),
    // Duplicate ID should be ignored
    JSON.stringify({
        id: '11111111-1111-4111-8111-111111111111',
        date: '2026-12-02T10:00:00.000Z',
        version: 'v116',
        ranked: true,
        rounds: 6,
        winners: ['BotA'],
        players: [{ name: 'BotA', kind: 'bot' }],
    }),
    // Earlier game out of order
    JSON.stringify({
        id: '22222222-2222-4222-8222-222222222222',
        date: '2026-11-28T10:00:00.000Z',
        version: 'v115',
        ranked: false,
        rounds: 4,
        winners: ['HumanX'],
        players: [
            { name: 'HumanX', kind: 'human', nation: 'Maya', points: 30, winner: true, mmrShift: null },
            { name: 'BotA', kind: 'bot', nation: 'China', points: 10, winner: false, mmrShift: null },
        ],
    }),
    'not valid json',
].join('\n');

test('parseIndexLines deduplicates, filters, and sorts chronologically', () => {
    const all = Imp.parseIndexLines(SAMPLE_JSONL);
    assert.strictEqual(all.length, 2);
    assert.strictEqual(all[0].id, '22222222-2222-4222-8222-222222222222');
    assert.strictEqual(all[1].id, '11111111-1111-4111-8111-111111111111');

    const filtered = Imp.parseIndexLines(SAMPLE_JSONL, {
        since: Imp.parseDateBound('2026-12-01', false),
        rankedOnly: true,
        botsOnly: true,
    });
    assert.strictEqual(filtered.length, 1);
    assert.strictEqual(filtered[0].id, '11111111-1111-4111-8111-111111111111');
});

test('buildImportSql emits idempotent SQL with users, games, and arena metadata', () => {
    const entries = Imp.parseIndexLines(SAMPLE_JSONL, { rankedOnly: true, botsOnly: true });
    const sql = Imp.buildImportSql(entries, { baseMmr: 1000, arena: true });
    assert.ok(sql.startsWith('BEGIN;'));
    assert.ok(sql.includes('INSERT INTO users'));
    assert.ok(sql.includes("ON CONFLICT (username) DO NOTHING"));
    assert.ok(sql.includes('INSERT INTO games'));
    assert.ok(sql.includes("'{\"arena\": true}'::jsonb"));
    assert.ok(sql.includes("'oldMmr'") && sql.includes("'newMmr'"));
    assert.ok(sql.endsWith('COMMIT;'));
});

test('parseArgs parses flags cleanly', () => {
    const opts = Imp.parseArgs(['path/to/index.jsonl', '--since', '2026-11-30', '--ranked-only', '--bots-only', '--arena', '--limit', '50', '--sql']);
    assert.strictEqual(opts.indexPath, 'path/to/index.jsonl');
    assert.strictEqual(opts.rankedOnly, true);
    assert.strictEqual(opts.botsOnly, true);
    assert.strictEqual(opts.arena, true);
    assert.strictEqual(opts.limit, 50);
    assert.strictEqual(opts.sql, true);
    assert.ok(opts.since > 0);
});

console.log(`\n${passed} passed, 0 failed`);
