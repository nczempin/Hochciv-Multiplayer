/**
 * Unit tests for the analysis board session model (client/analysis.js, Issue #35).
 * No server, browser, or database required:
 *
 *   node tests/replay/analysis-board.test.js
 */
const assert = require('assert');
const AnalysisBoard = require('../../client/analysis');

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

function makeSampleReplay() {
    return {
        id: 'replay-123',
        version: 'v112',
        names: ['Alice', 'Bob'],
        frames: [
            { round: 1, cur: 0, players: [{ name: 'Alice', civ: 'rom', gold: 10 }, { name: 'Bob', civ: 'egy', gold: 10 }], log: [] },
            { round: 1, cur: 1, players: [{ name: 'Alice', civ: 'rom', gold: 12 }, { name: 'Bob', civ: 'egy', gold: 10 }], log: ['A moved'] },
            { round: 2, cur: 0, players: [{ name: 'Alice', civ: 'rom', gold: 15 }, { name: 'Bob', civ: 'egy', gold: 14 }], log: ['A moved', 'B moved'] },
            { round: 2, cur: 1, players: [{ name: 'Alice', civ: 'rom', gold: 20 }, { name: 'Bob', civ: 'egy', gold: 14 }], log: ['A moved', 'B moved', 'A built'] },
        ],
    };
}

// ── parseSpielstand ──────────────────────────────────────────────────────────────────────────

test('parseSpielstand parses a replay document', () => {
    const replay = makeSampleReplay();
    const parsed = AnalysisBoard.parseSpielstand(replay);
    assert.strictEqual(parsed.frames.length, 4);
    assert.strictEqual(parsed.meta.origin, 'replay');
    assert.strictEqual(parsed.meta.id, 'replay-123');
    assert.strictEqual(parsed.meta.version, 'v112');
    assert.deepStrictEqual(parsed.meta.names, ['Alice', 'Bob']);
});

test('parseSpielstand parses a raw spielstand JSON string', () => {
    const raw = JSON.stringify({
        round: 5,
        cur: 1,
        players: [{ name: 'Anna', gold: 42 }, { name: 'Ben', gold: 30 }],
    });
    const parsed = AnalysisBoard.parseSpielstand(raw);
    assert.strictEqual(parsed.frames.length, 1);
    assert.strictEqual(parsed.meta.origin, 'spielstand');
    assert.strictEqual(parsed.frames[0].round, 5);
    assert.deepStrictEqual(parsed.meta.names, ['Anna', 'Ben']);
});

test('parseSpielstand parses an exported analysis wrapper', () => {
    const wrapped = {
        v: 1,
        origin: 'analysis',
        from: { id: 'r1', version: 'v112', names: ['X', 'Y'] },
        state: { round: 3, cur: 0, players: [{ name: 'X' }, { name: 'Y' }] },
    };
    const parsed = AnalysisBoard.parseSpielstand(wrapped);
    assert.strictEqual(parsed.frames.length, 1);
    assert.strictEqual(parsed.meta.origin, 'spielstand');
    assert.strictEqual(parsed.meta.id, 'r1');
    assert.strictEqual(parsed.frames[0].round, 3);
});

test('parseSpielstand rejects invalid JSON, empty frames, and invalid states', () => {
    assert.throws(() => AnalysisBoard.parseSpielstand('{bad json'), err => err.code === 'invalid_json');
    assert.throws(() => AnalysisBoard.parseSpielstand({ frames: [] }), err => err.code === 'empty_frames');
    assert.throws(() => AnalysisBoard.parseSpielstand({ round: 1 }), err => err.code === 'invalid_state');
    assert.throws(() => AnalysisBoard.parseSpielstand(null), err => err.code === 'invalid_state');
    assert.throws(() => AnalysisBoard.parseSpielstand([]), err => err.code === 'invalid_state');
    assert.throws(() => AnalysisBoard.parseSpielstand({ frames: [{ players: 'bad' }] }), err => err.code === 'invalid_state');
    assert.throws(() => AnalysisBoard.parseSpielstand({ players: [] }), err => err.code === 'invalid_state');
    assert.throws(() => AnalysisBoard.parseSpielstand({ players: [null], cur: 0 }), err => err.code === 'invalid_state');
    assert.throws(() => AnalysisBoard.parseSpielstand({ players: [{ civ: 'rom' }], cur: 1 }), err => err.code === 'invalid_state');
    assert.throws(() => AnalysisBoard.parseSpielstand({ players: [{ civ: 'rom' }], cur: -1 }), err => err.code === 'invalid_state');
    assert.throws(() => AnalysisBoard.parseSpielstand({ players: [{ civ: 'rom' }], cur: 0.5 }), err => err.code === 'invalid_state');
    assert.throws(() => AnalysisBoard.parseSpielstand({ players: [{ civ: 'rom' }] }), err => err.code === 'invalid_state');
    assert.throws(() => AnalysisBoard.parseSpielstand({ players: [{ civ: 'rom' }], cur: 0, round: -1 }), err => err.code === 'invalid_state');
});

test('isRenderableState checks required fields for game redraw()', () => {
    const valid = {
        round: 1,
        cur: 0,
        players: [{ name: 'Alice', civ: 'rom' }],
        map: { rows: [] },
        armies: [],
        cities: [],
    };
    assert.strictEqual(AnalysisBoard.isRenderableState(valid), true);
    assert.strictEqual(AnalysisBoard.isRenderableState({ round: 1, cur: 0, players: [{ name: 'Alice', civ: 'rom' }] }), false);
    assert.strictEqual(AnalysisBoard.isRenderableState({ ...valid, armies: null }), false);
    assert.strictEqual(AnalysisBoard.isRenderableState({ ...valid, cities: null }), false);
    assert.strictEqual(AnalysisBoard.isRenderableState({ ...valid, map: null }), false);
    assert.strictEqual(AnalysisBoard.isRenderableState({ ...valid, round: undefined }), false);
    assert.strictEqual(AnalysisBoard.isRenderableState({ ...valid, players: [{ name: 'Alice' }] }), false);
});

// ── jumpTo & clamping ────────────────────────────────────────────────────────────────────────

test('jumpTo navigates to any frame and clamps out-of-range indices', () => {
    const session = AnalysisBoard.createSession(makeSampleReplay());
    assert.strictEqual(session.getStatus().sourceIndex, 0);

    const mid = session.jumpTo(2);
    assert.strictEqual(mid.round, 2);
    assert.strictEqual(mid.cur, 0);
    assert.strictEqual(session.getStatus().sourceIndex, 2);

    const low = session.jumpTo(-10);
    assert.strictEqual(low.round, 1);
    assert.strictEqual(session.getStatus().sourceIndex, 0);

    const high = session.jumpTo(999);
    assert.strictEqual(high.round, 2);
    assert.strictEqual(high.cur, 1);
    assert.strictEqual(session.getStatus().sourceIndex, 3);

    const nan = session.jumpTo(NaN);
    assert.strictEqual(nan.round, 1);
    assert.strictEqual(session.getStatus().sourceIndex, 0);
});

// ── forkFrom & deep-clone isolation ──────────────────────────────────────────────────────────

test('forkFrom isolates state mutations from source replay and history', () => {
    const replay = makeSampleReplay();
    const session = AnalysisBoard.createSession(replay);

    const forked = session.forkFrom(1);
    forked.state.players[0].gold = 999;
    forked.state.log.push('mutated');

    // Original input object and session source frame must be untouched
    assert.strictEqual(replay.frames[1].players[0].gold, 12);
    assert.strictEqual(session.getSourceFrame(1).players[0].gold, 12);
    assert.strictEqual(session.getCurrentState().players[0].gold, 12);
    assert.strictEqual(session.getCurrentState().log.length, 1);

    // Mutating snapshot from getCurrentState must not mutate branch state
    const cur = session.getCurrentState();
    cur.players[1].gold = 777;
    assert.strictEqual(session.getCurrentState().players[1].gold, 10);

    // Mutating object passed to pushMove after push must not mutate stored step
    const next = session.getCurrentState();
    next.players[0].gold = 55;
    session.pushMove(next, { label: 'test move' });
    next.players[0].gold = 12345;
    assert.strictEqual(session.getCurrentState().players[0].gold, 55);
});

// ── undo / takeback, redo, stepTo, resetBranch ───────────────────────────────────────────────

test('undo / takeback and redo navigate the active branch history stack', () => {
    const session = AnalysisBoard.createSession(makeSampleReplay());
    assert.strictEqual(session.undo(), null);
    assert.strictEqual(session.redo(), null);

    // Auto-fork from frame 2 via pushMove
    session.jumpTo(2);
    const s1 = session.getCurrentState();
    s1.players[0].gold = 30;
    const p1 = session.pushMove(s1, { label: 'step 1' });
    assert.strictEqual(p1.cursor, 1);
    assert.strictEqual(p1.stepCount, 2);
    assert.strictEqual(p1.canUndo, true);
    assert.strictEqual(p1.canRedo, false);

    const s2 = session.getCurrentState();
    s2.players[0].gold = 45;
    session.pushMove(s2, { label: 'step 2' });
    assert.strictEqual(session.getStatus().cursor, 2);
    assert.strictEqual(session.getStatus().stepCount, 3);

    // Takeback twice
    const u1 = session.takeback();
    assert.strictEqual(u1.state.players[0].gold, 30);
    assert.strictEqual(u1.canUndo, true);
    assert.strictEqual(u1.canRedo, true);

    const u2 = session.undo();
    assert.strictEqual(u2.state.players[0].gold, 15);
    assert.strictEqual(u2.canUndo, false);
    assert.strictEqual(u2.canRedo, true);
    assert.strictEqual(session.undo(), null);

    // Step forward
    const r1 = session.stepForward();
    assert.strictEqual(r1.state.players[0].gold, 30);
    const r2 = session.redo();
    assert.strictEqual(r2.state.players[0].gold, 45);
    assert.strictEqual(session.redo(), null);

    // stepTo clamps and resetBranch jumps to 0
    assert.strictEqual(session.stepTo(99).cursor, 2);
    assert.strictEqual(session.stepTo(-5).cursor, 0);
    session.stepTo(2);
    assert.strictEqual(session.resetBranch().cursor, 0);
    assert.strictEqual(session.getCurrentState().players[0].gold, 15);
});

test('pushMove after undo truncates redo tail by default, or creates variation when requested', () => {
    const session = AnalysisBoard.createSession(makeSampleReplay());
    session.forkFrom(0, { label: 'main-line' });

    const a1 = session.getCurrentState(); a1.players[0].gold = 11; session.pushMove(a1);
    const a2 = session.getCurrentState(); a2.players[0].gold = 22; session.pushMove(a2);

    // Default: truncate tail
    session.undo();
    const alt = session.getCurrentState(); alt.players[0].gold = 99;
    const res = session.pushMove(alt);
    assert.strictEqual(res.stepCount, 3);
    assert.strictEqual(res.canRedo, false);
    assert.strictEqual(session.getCurrentState().players[0].gold, 99);

    // With createVariation: preserve old branch intact and fork a child branch
    session.undo();
    const origBranchId = session.getStatus().activeBranchId;
    const v1 = session.getCurrentState(); v1.players[0].gold = 77;
    const vRes = session.pushMove(v1, { createVariation: true, branchLabel: 'variation-a' });
    assert.notStrictEqual(vRes.branchId, origBranchId);
    assert.strictEqual(session.getCurrentState().players[0].gold, 77);

    // Original branch still has gold = 99 at step 2
    session.switchBranch(origBranchId);
    assert.strictEqual(session.stepTo(2).state.players[0].gold, 99);
});

test('pushMove rejects invalid state', () => {
    const session = AnalysisBoard.createSession(makeSampleReplay());
    assert.throws(() => session.pushMove({ bad: true }), err => err.code === 'invalid_state');
});

// ── multiple branches & switching ────────────────────────────────────────────────────────────

test('multiple branches can coexist and switch cleanly without overwriting replay', () => {
    const session = AnalysisBoard.createSession(makeSampleReplay());
    const b1 = session.forkFrom(0, { label: 'Line A' });
    const m1 = session.getCurrentState(); m1.players[0].gold = 100; session.pushMove(m1);

    const b2 = session.forkFrom(2, { label: 'Line B' });
    const m2 = session.getCurrentState(); m2.players[1].gold = 200; session.pushMove(m2);

    const list = session.getBranches();
    assert.strictEqual(list.length, 2);
    assert.strictEqual(list[0].label, 'Line A');
    assert.strictEqual(list[0].active, false);
    assert.strictEqual(list[1].label, 'Line B');
    assert.strictEqual(list[1].active, true);

    assert.strictEqual(session.switchBranch('nonexistent'), null);

    const backToA = session.switchBranch(b1.branchId);
    assert.strictEqual(backToA.players[0].gold, 100);
    assert.strictEqual(session.getStatus().mode, 'analysis');

    const backToReplay = session.exitAnalysis();
    assert.strictEqual(backToReplay.round, 1);
    assert.strictEqual(session.getStatus().mode, 'replay');
    assert.strictEqual(session.getBranches().length, 2);

    // Replay frames never changed
    assert.strictEqual(session.getSourceFrame(0).players[0].gold, 10);
    assert.strictEqual(session.getSourceFrame(2).players[1].gold, 14);
    assert.strictEqual(b2.state.players[1].gold, 14);
});

test('forkFrom rejects duplicate explicit IDs and skips used IDs when generating', () => {
    const session = AnalysisBoard.createSession(makeSampleReplay());
    const explicit = session.forkFrom(0, { id: 'branch-1', label: 'explicit' });
    assert.strictEqual(explicit.branchId, 'branch-1');

    assert.throws(
        () => session.forkFrom(1, { id: 'branch-1' }),
        err => err.code === 'duplicate_branch_id'
    );
    assert.strictEqual(session.getBranches().length, 1);
    assert.strictEqual(session.getStatus().activeBranchId, 'branch-1');

    const auto = session.forkFrom(2);
    assert.strictEqual(auto.branchId, 'branch-2');
    assert.strictEqual(auto.state.round, 2);
    assert.strictEqual(session.getCurrentState().round, 2);

    const moved = session.getCurrentState();
    moved.players[0].gold = 333;
    session.pushMove(moved);

    session.switchBranch('branch-1');
    assert.strictEqual(session.getCurrentState().players[0].gold, 10);
    session.switchBranch('branch-2');
    assert.strictEqual(session.getCurrentState().players[0].gold, 333);
});

// ── exportPosition round-trip ────────────────────────────────────────────────────────────────

test('exportPosition produces JSON that round-trips into a fresh session', () => {
    const session = AnalysisBoard.createSession(makeSampleReplay());
    session.forkFrom(1, { label: 'export-test' });
    const m = session.getCurrentState();
    m.players[0].gold = 88;
    m.round = 3;
    session.pushMove(m);

    const exported = session.exportPosition();
    assert.strictEqual(exported.v, 1);
    assert.strictEqual(exported.origin, 'analysis');
    assert.strictEqual(exported.baseIndex, 1);
    assert.strictEqual(exported.step, 1);
    assert.strictEqual(exported.from.id, 'replay-123');

    const json = JSON.stringify(exported);
    const restored = AnalysisBoard.createSession(json);
    assert.strictEqual(restored.getCurrentState().players[0].gold, 88);
    assert.strictEqual(restored.getCurrentState().round, 3);
    assert.strictEqual(restored.getSourceMeta().id, 'replay-123');
});

test('exportPosition supports exporting a live state override without mutating session history', () => {
    const session = AnalysisBoard.createSession(makeSampleReplay());
    session.forkFrom(1, { label: 'live-export' });
    const live = session.getCurrentState();
    live.players[0].gold = 999;

    const exported = session.exportPosition({ state: live });
    live.players[0].gold = 1;

    assert.strictEqual(exported.state.players[0].gold, 999);
    assert.strictEqual(session.getCurrentState().players[0].gold, 12);
});

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
