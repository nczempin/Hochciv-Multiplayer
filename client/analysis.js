/**
 * Analysis board & "play from here" session model (Issue #35).
 *
 * Pure, dependency-free state machine shared between the replay viewer (client/replay.js)
 * and Node unit tests (tests/replay/analysis-board.test.js):
 *
 *   - Jump to any frame of a stored replay or import a saved `spielstand` JSON position.
 *   - Fork isolated analysis branches ("play from here") without mutating source frames.
 *   - Step back (undo / takeback) and forward (redo) through a branch history stack.
 *   - Keep multiple alternative lines (variations) and switch back to the original replay.
 *   - Export a self-contained position snapshot JSON for saving or handing off to a
 *     future unranked live / async / bot / KI continuation.
 */
(function (root) {
    'use strict';

    /** Deep JSON clone so callers can never mutate stored frames or history snapshots. */
    function cloneState(state) {
        if (state === undefined) return undefined;
        return JSON.parse(JSON.stringify(state));
    }

    /** Basic structural validation for a Hochciv game state (`S`). */
    function isValidState(state) {
        if (!state || typeof state !== 'object' || Array.isArray(state)) return false;
        if (!Array.isArray(state.players) || state.players.length === 0) return false;
        if (!state.players.every(p => p && typeof p === 'object' && !Array.isArray(p))) return false;
        if (!Number.isInteger(state.cur) || state.cur < 0 || state.cur >= state.players.length) return false;
        if (state.round !== undefined && (!Number.isInteger(state.round) || state.round < 0)) return false;
        return true;
    }

    /** Stricter check ensuring a state has the fields required by the game renderer (`redraw()`). */
    function isRenderableState(state) {
        if (!isValidState(state)) return false;
        if (!Number.isInteger(state.round) || state.round < 0) return false;
        if (!state.map || typeof state.map !== 'object' || Array.isArray(state.map)) return false;
        if (!Array.isArray(state.armies)) return false;
        if (!Array.isArray(state.cities)) return false;
        const curPlayer = state.players[state.cur];
        if (!curPlayer || typeof curPlayer.civ !== 'string' || !curPlayer.civ) return false;
        return true;
    }

    /**
     * Parse and normalize a saved `spielstand` JSON (or replay doc / exported position).
     * Accepts either a JSON string or a parsed object.
     *
     * Supported shapes:
     *   1. Replay document:     { frames: [S0, S1, ...], id?, version?, names? }
     *   2. Exported analysis:   { v: 1, origin: 'analysis', state: S, from? }
     *   3. Raw saved game state: { round, cur, players: [...], ... }
     *
     * Returns { frames, meta } or throws an Error with `.code`:
     *   'invalid_json' | 'empty_frames' | 'invalid_state'
     */
    function parseSpielstand(input) {
        let data = input;
        if (typeof input === 'string') {
            try {
                data = JSON.parse(input);
            } catch (e) {
                const err = new Error('Invalid JSON');
                err.code = 'invalid_json';
                err.cause = e;
                throw err;
            }
        }
        if (!data || typeof data !== 'object' || Array.isArray(data)) {
            const err = new Error('Invalid game state');
            err.code = 'invalid_state';
            throw err;
        }

        // Case 1: Replay document with frames[]
        if (Array.isArray(data.frames)) {
            if (data.frames.length === 0) {
                const err = new Error('Replay contains no frames');
                err.code = 'empty_frames';
                throw err;
            }
            for (let i = 0; i < data.frames.length; i++) {
                if (!isValidState(data.frames[i])) {
                    const err = new Error(`Invalid state at frame ${i}`);
                    err.code = 'invalid_state';
                    throw err;
                }
            }
            return {
                frames: data.frames.map(cloneState),
                meta: {
                    id: data.id || null,
                    version: data.version || null,
                    names: Array.isArray(data.names) ? data.names.slice() : [],
                    origin: 'replay',
                },
            };
        }

        // Case 2: Exported analysis position wrapper
        if (data.origin === 'analysis' && data.state && typeof data.state === 'object') {
            if (!isValidState(data.state)) {
                const err = new Error('Invalid exported analysis state');
                err.code = 'invalid_state';
                throw err;
            }
            const from = data.from && typeof data.from === 'object' ? data.from : {};
            return {
                frames: [cloneState(data.state)],
                meta: {
                    id: from.id || null,
                    version: from.version || null,
                    names: Array.isArray(from.names) ? from.names.slice() : [],
                    origin: 'spielstand',
                },
            };
        }

        // Case 3: Direct game state object (spielstand JSON)
        if (!isValidState(data)) {
            const err = new Error('Invalid game state');
            err.code = 'invalid_state';
            throw err;
        }
        return {
            frames: [cloneState(data)],
            meta: {
                id: null,
                version: data.version || null,
                names: data.players.map(p => (p && p.name) || null),
                origin: 'spielstand',
            },
        };
    }

    function clamp(n, min, max) {
        return Math.max(min, Math.min(max, n));
    }

    /**
     * Create an isolated analysis session from a replay document or saved state.
     *
     * @param {object|string} source  Replay doc ({ frames }), raw state, or JSON string.
     * @param {object} [opts]         Optional { initialIndex, id, version, names }.
     */
    function createSession(source, opts) {
        const parsed = parseSpielstand(source);
        const options = opts || {};

        const sourceFrames = parsed.frames;
        const sourceMeta = {
            id: options.id !== undefined ? options.id : parsed.meta.id,
            version: options.version !== undefined ? options.version : parsed.meta.version,
            names: Array.isArray(options.names) ? options.names.slice() : parsed.meta.names.slice(),
            origin: parsed.meta.origin,
        };

        let sourceIndex = clamp(
            Number.isFinite(options.initialIndex) ? Math.trunc(options.initialIndex) : 0,
            0,
            sourceFrames.length - 1
        );
        let mode = 'replay';            // 'replay' | 'analysis'
        let nextBranchNum = 1;
        const branches = [];            // preserved alternative lines
        let activeBranchId = null;

        function findBranch(id) {
            if (!id) return null;
            return branches.find(b => b.id === id) || null;
        }

        function activeBranch() {
            return findBranch(activeBranchId);
        }

        function currentRef() {
            const b = activeBranch();
            if (mode === 'analysis' && b) return b.steps[b.cursor].state;
            return sourceFrames[sourceIndex];
        }

        /** Jump to any frame in the original source line (0-based, clamped). */
        function jumpTo(index) {
            const target = Number.isFinite(index) ? Math.trunc(index) : 0;
            sourceIndex = clamp(target, 0, sourceFrames.length - 1);
            mode = 'replay';
            activeBranchId = null;
            return cloneState(sourceFrames[sourceIndex]);
        }

        /**
         * Fork a new isolated analysis branch from `indexOrUndefined`.
         * If omitted while in 'analysis' mode, forks from the current branch step.
         * If omitted while in 'replay' mode, forks from `sourceIndex`.
         */
        function forkFrom(index, forkOpts) {
            const fo = forkOpts || {};
            let baseState;
            let baseIndex = sourceIndex;
            let parentBranchId = null;

            if (Number.isFinite(index)) {
                baseIndex = clamp(Math.trunc(index), 0, sourceFrames.length - 1);
                baseState = sourceFrames[baseIndex];
            } else if (mode === 'analysis' && activeBranch()) {
                const parent = activeBranch();
                baseIndex = parent.baseIndex;
                parentBranchId = parent.id;
                baseState = parent.steps[parent.cursor].state;
            } else {
                baseState = sourceFrames[sourceIndex];
            }

            let id;
            if (fo.id !== undefined && fo.id !== null && fo.id !== '') {
                if (findBranch(fo.id)) {
                    const err = new Error(`Branch ID already exists: ${fo.id}`);
                    err.code = 'duplicate_branch_id';
                    throw err;
                }
                id = fo.id;
            } else {
                do {
                    id = 'branch-' + nextBranchNum++;
                } while (findBranch(id));
            }
            const branch = {
                id,
                baseIndex,
                baseRound: baseState.round !== undefined ? baseState.round : null,
                baseCur: baseState.cur !== undefined ? baseState.cur : null,
                parentBranchId,
                label: fo.label || null,
                steps: [{
                    state: cloneState(baseState),
                    label: fo.label || null,
                    meta: fo.meta ? cloneState(fo.meta) : null,
                    createdAt: Date.now(),
                }],
                cursor: 0,
            };
            branches.push(branch);
            sourceIndex = baseIndex;
            activeBranchId = branch.id;
            mode = 'analysis';
            return { branchId: branch.id, state: cloneState(baseState) };
        }

        /**
         * Record a new position on the active branch.
         * Automatically forks from the current replay frame if still in 'replay' mode.
         * When stepping back before pushing:
         *   - If `moveOpts.createVariation` is true, creates a new child branch so the old
         *     continuation stays intact.
         *   - Otherwise truncates the redo tail after `cursor` (standard undo/redo stack).
         */
        function pushMove(nextState, moveOpts) {
            if (!isValidState(nextState)) {
                const err = new Error('Invalid game state');
                err.code = 'invalid_state';
                throw err;
            }
            const mo = moveOpts || {};

            if (mode !== 'analysis' || !activeBranch()) {
                forkFrom(sourceIndex, { label: mo.branchLabel || null });
            } else if (activeBranch().cursor < activeBranch().steps.length - 1 && mo.createVariation) {
                forkFrom(undefined, { label: mo.branchLabel || null });
            }

            const b = activeBranch();
            if (b.cursor < b.steps.length - 1) {
                b.steps.length = b.cursor + 1;
            }
            b.steps.push({
                state: cloneState(nextState),
                label: mo.label || null,
                meta: mo.meta ? cloneState(mo.meta) : null,
                createdAt: Date.now(),
            });
            b.cursor = b.steps.length - 1;
            return {
                branchId: b.id,
                cursor: b.cursor,
                stepCount: b.steps.length,
                canUndo: b.cursor > 0,
                canRedo: false,
                state: cloneState(b.steps[b.cursor].state),
            };
        }

        /** Step back one move (takeback) in the active branch. Returns null if not possible. */
        function undo() {
            const b = activeBranch();
            if (mode !== 'analysis' || !b || b.cursor <= 0) return null;
            b.cursor -= 1;
            return {
                branchId: b.id,
                cursor: b.cursor,
                stepCount: b.steps.length,
                canUndo: b.cursor > 0,
                canRedo: b.cursor < b.steps.length - 1,
                state: cloneState(b.steps[b.cursor].state),
            };
        }

        /** Step forward one move (redo) in the active branch. Returns null if not possible. */
        function redo() {
            const b = activeBranch();
            if (mode !== 'analysis' || !b || b.cursor >= b.steps.length - 1) return null;
            b.cursor += 1;
            return {
                branchId: b.id,
                cursor: b.cursor,
                stepCount: b.steps.length,
                canUndo: b.cursor > 0,
                canRedo: b.cursor < b.steps.length - 1,
                state: cloneState(b.steps[b.cursor].state),
            };
        }

        /** Jump to any step index within the active branch (clamped). */
        function stepTo(stepIndex) {
            const b = activeBranch();
            if (mode !== 'analysis' || !b) return null;
            const target = Number.isFinite(stepIndex) ? Math.trunc(stepIndex) : 0;
            b.cursor = clamp(target, 0, b.steps.length - 1);
            return {
                branchId: b.id,
                cursor: b.cursor,
                stepCount: b.steps.length,
                canUndo: b.cursor > 0,
                canRedo: b.cursor < b.steps.length - 1,
                state: cloneState(b.steps[b.cursor].state),
            };
        }

        /** Reset the active branch cursor back to its fork point (step 0). */
        function resetBranch() {
            return stepTo(0);
        }

        /** Return to the original replay line without discarding any analysis branches. */
        function exitAnalysis() {
            mode = 'replay';
            activeBranchId = null;
            return cloneState(sourceFrames[sourceIndex]);
        }

        /** Switch to a saved branch by ID, or pass null to return to the original replay line. */
        function switchBranch(branchId) {
            if (!branchId) return exitAnalysis();
            const b = findBranch(branchId);
            if (!b) return null;
            activeBranchId = b.id;
            sourceIndex = b.baseIndex;
            mode = 'analysis';
            return cloneState(b.steps[b.cursor].state);
        }

        /** Lightweight metadata list of all created branches. */
        function getBranches() {
            return branches.map(b => ({
                id: b.id,
                baseIndex: b.baseIndex,
                baseRound: b.baseRound,
                baseCur: b.baseCur,
                parentBranchId: b.parentBranchId,
                label: b.label,
                stepCount: b.steps.length,
                cursor: b.cursor,
                active: mode === 'analysis' && activeBranchId === b.id,
            }));
        }

        /** Return a deep-cloned snapshot of the currently displayed state. */
        function getCurrentState() {
            return cloneState(currentRef());
        }

        /** Return a deep-cloned snapshot of a specific original replay frame. */
        function getSourceFrame(index) {
            const i = clamp(Number.isFinite(index) ? Math.trunc(index) : 0, 0, sourceFrames.length - 1);
            return cloneState(sourceFrames[i]);
        }

        /** Summary status for UI rendering and assertions. */
        function getStatus() {
            const b = mode === 'analysis' ? activeBranch() : null;
            const cur = currentRef();
            return {
                mode,
                origin: sourceMeta.origin,
                sourceIndex,
                frameCount: sourceFrames.length,
                activeBranchId: b ? b.id : null,
                branchCount: branches.length,
                cursor: b ? b.cursor : 0,
                stepCount: b ? b.steps.length : 0,
                canUndo: !!b && b.cursor > 0,
                canRedo: !!b && b.cursor < b.steps.length - 1,
                isDirty: !!b && b.steps.length > 1,
                currentRound: cur.round !== undefined ? cur.round : null,
                currentCur: cur.cur !== undefined ? cur.cur : null,
            };
        }

        /** Export the current position as a standalone JSON-serializable object. */
        function exportPosition(exportOpts) {
            const eo = exportOpts || {};
            const b = mode === 'analysis' ? activeBranch() : null;
            const state = eo.state !== undefined ? cloneState(eo.state) : getCurrentState();
            return {
                v: 1,
                origin: 'analysis',
                from: cloneState(sourceMeta),
                baseIndex: b ? b.baseIndex : sourceIndex,
                branchId: b ? b.id : null,
                step: b ? b.cursor : 0,
                label: eo.label || (b && b.label) || null,
                state,
            };
        }

        return {
            jumpTo,
            forkFrom,
            pushMove,
            undo,
            takeback: undo,
            redo,
            stepForward: redo,
            stepTo,
            resetBranch,
            exitAnalysis,
            switchBranch,
            getBranches,
            getCurrentState,
            getSourceFrame,
            getStatus,
            exportPosition,
            getSourceMeta: () => cloneState(sourceMeta),
        };
    }

    const AnalysisBoard = {
        cloneState,
        isValidState,
        isRenderableState,
        parseSpielstand,
        createSession,
    };

    if (typeof module !== 'undefined' && module.exports) {
        module.exports = AnalysisBoard;
        return;
    }
    root.AnalysisBoard = AnalysisBoard;
})(typeof window !== 'undefined' ? window : globalThis);
