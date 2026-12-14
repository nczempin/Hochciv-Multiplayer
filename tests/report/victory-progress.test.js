/**
 * Unit tests for Player Report victory progress (#86, #87, #88).
 * Runs without a server or browser:
 *
 *   node tests/report/victory-progress.test.js
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const REPORT = require('../../client/report');

let passed = 0;
function test(name, fn) {
    fn();
    console.log(`PASS  ${name}`);
    passed++;
}

const FIELDS = ['Forschung', 'Wirtschaft', 'Kultur', 'Militär'];
const TECHS = [
    // Track 0
    { k: 't0_0', f: 0, age: 0 }, { k: 't0_1', f: 0, age: 1 }, { k: 't0_2', f: 0, age: 2 }, { k: 't0_3', f: 0, age: 3 },
    // Track 1
    { k: 't1_0', f: 1, age: 0 }, { k: 't1_1', f: 1, age: 1 }, { k: 't1_2', f: 1, age: 2 }, { k: 't1_3', f: 1, age: 3 },
    // Track 2
    { k: 't2_0', f: 2, age: 0 }, { k: 't2_1', f: 2, age: 1 }, { k: 't2_2', f: 2, age: 2 }, { k: 't2_3', f: 2, age: 3 },
    // Track 3
    { k: 't3_0', f: 3, age: 0 }, { k: 't3_1', f: 3, age: 1 }, { k: 't3_2', f: 3, age: 2 }, { k: 't3_3', f: 3, age: 3 },
];

test('#86: militaryProgress counts 0 when no capitals captured and no sieges', () => {
    const S = {
        players: [{ dead: false }, { dead: false }],
        cities: [{ id: 1, owner: 0, cap: true }, { id: 2, owner: 1, cap: true }],
        sieges: {},
    };
    const m = REPORT.militaryProgress(S, 0, 0, 1);
    assert.strictEqual(m.progress, 0);
    assert.strictEqual(m.bestSiegeHits, 0);
});

test('#86: militaryProgress counts 1/2 siege hit on enemy capital as 0.5 toward 1v1 win', () => {
    const S = {
        players: [{ dead: false }, { dead: false }],
        cities: [{ id: 1, owner: 0, cap: true }, { id: 2, owner: 1, cap: true }],
        sieges: { '0|2': 1 },
    };
    const m = REPORT.militaryProgress(S, 0, 0, 1);
    assert.strictEqual(m.bestSiegeHits, 1);
    assert.strictEqual(m.total, 0.5);
    assert.strictEqual(m.progress, 0.5);
});

test('#86: militaryProgress ignores sieges on non-capital cities and own capital', () => {
    const S = {
        players: [{ dead: false }, { dead: false }],
        cities: [
            { id: 1, owner: 0, cap: true },
            { id: 2, owner: 1, cap: true },
            { id: 3, owner: 1, cap: false },
        ],
        sieges: { '0|1': 1, '0|3': 1 },
    };
    const m = REPORT.militaryProgress(S, 0, 0, 1);
    assert.strictEqual(m.bestSiegeHits, 0);
    assert.strictEqual(m.progress, 0);
});

test('#86: militaryProgress works with Marathon 2-capital requirement', () => {
    const S = {
        players: [{ dead: false }, { dead: false }, { dead: false }],
        cities: [{ id: 1, owner: 0, cap: true }, { id: 2, owner: 2, cap: true }],
        sieges: { '0|2': 1 },
    };
    const m = REPORT.militaryProgress(S, 0, 1, 2);
    assert.strictEqual(m.total, 1.5);
    assert.strictEqual(m.progress, 0.75);
});

test('#87: all 4 Modern eras unlocked scores higher than 1 complete track', () => {
    const oneTrackDone = REPORT.scienceProgress({
        techs: { t0_0: true, t0_1: true, t0_2: true, t0_3: true },
        avail: {},
    }, TECHS, FIELDS);
    const allModernUnlocked = REPORT.scienceProgress({
        techs: {},
        avail: { t0_3: true, t1_3: true, t2_3: true, t3_3: true },
    }, TECHS, FIELDS);
    assert.strictEqual(oneTrackDone.fieldsReady, 1);
    assert.strictEqual(oneTrackDone.steps, 4);
    assert.strictEqual(allModernUnlocked.fieldsReady, 0);
    assert.strictEqual(allModernUnlocked.modernUnlocked, 4);
    assert.strictEqual(allModernUnlocked.steps, 12);
    assert.ok(allModernUnlocked.progress > oneTrackDone.progress, 'all modern unlocked > 1 full track');
});

test('#87: Singularity researched gives 100% progress', () => {
    const done = REPORT.scienceProgress({ techs: { singularitaet: true }, avail: {} }, TECHS, FIELDS);
    assert.strictEqual(done.singularity, true);
    assert.strictEqual(done.progress, 1);
});

test('#88: cultureProgress maps wonder tiers 0 / 1 / 2 / 3 to 0, 1/3, 2/3, 1', () => {
    assert.strictEqual(REPORT.cultureProgress({ 1: 0, 2: 0, 3: 0 }), 0);
    assert.strictEqual(REPORT.cultureProgress({ 1: 2, 2: 0, 3: 0 }), 1 / 3);
    assert.strictEqual(REPORT.cultureProgress({ 1: 0, 2: 1, 3: 0 }), 2 / 3);
    assert.strictEqual(REPORT.cultureProgress({ 1: 1, 2: 1, 3: 1 }), 1);
});

test('i18n: English translations exist for new report strings', () => {
    const src = fs.readFileSync(path.join(__dirname, '../../client/i18n.js'), 'utf8');
    assert.ok(src.includes("'Militär: %s von %s gegnerischen Hauptstädten erobert (Belagerung %s/2)':"));
    assert.ok(src.includes("'Forschung: %s/%s im letzten Zeitalter · %s/%s freigeschaltet (Singularität)':"));
});

console.log(`\n${passed} passed, 0 failed`);
