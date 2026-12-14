/**
 * Batch action (action chain) validation and timing metadata helpers
 * for live (sockets/game.js) and async (async/logic.js, async/service.js) games.
 */

const MAX_BATCH_ACTIONS = 50;
const MAX_BATCH_LOG = 200;

/**
 * Validate a batch actions container and bounds.
 * Returns { actions } on success, or { error } if invalid.
 */
function validateBatch(raw) {
    if (!Array.isArray(raw)) return { error: 'Ungültige Aktionsliste.' };
    if (raw.length === 0) return { error: 'Aktionsliste ist leer.' };
    if (raw.length > MAX_BATCH_ACTIONS) return { error: `Höchstens ${MAX_BATCH_ACTIONS} Aktionen pro Batch.` };
    return { actions: raw };
}

/**
 * Validate a single action item inside a batch.
 * Returns { type, params } on success, or { error } if invalid.
 */
function normalizeItem(item) {
    if (!item || typeof item !== 'object' || Array.isArray(item) || typeof item.type !== 'string' || !item.type) {
        return { error: 'Ungültige Aktion.' };
    }
    const params = item.params && typeof item.params === 'object' && !Array.isArray(item.params) ? item.params : {};
    return { type: item.type, params };
}

/**
 * Record a batch submission marker in `state.batchLog` (non-breaking metadata field)
 * so UI views (e.g. Protokoll) can display per-batch timestamps and elapsed durations.
 * Returns the recorded entry, or null if `state` is not an object.
 */
function recordBatch(state, opts) {
    if (!state || typeof state !== 'object') return null;
    const {
        pi,
        round,
        cur,
        count,
        submittedAt,
        turnStartedAt,
        pausedMs,
        leftMs,
        totalMs,
        ok,
        errorIndex,
        fromLogSeq,
        logSeq,
    } = opts || {};

    const now = typeof submittedAt === 'number' ? submittedAt : Date.now();
    const currentPausedMs = typeof pausedMs === 'number' && pausedMs > 0 ? pausedMs : 0;
    const turnKey = `${round}:${cur}`;
    if (!Array.isArray(state.batchLog)) state.batchLog = [];

    let prevAt = null;
    let prevPausedMs = 0;
    let firstBatchAt = null;
    for (let i = state.batchLog.length - 1; i >= 0; i--) {
        const b = state.batchLog[i];
        if (b && b.turnKey === turnKey) {
            if (prevAt === null) {
                prevAt = b.submittedAt;
                prevPausedMs = typeof b.pausedMs === 'number' && b.pausedMs > 0 ? b.pausedMs : 0;
            }
            firstBatchAt = b.submittedAt;
        } else {
            break;
        }
    }

    const baseTurnStart = typeof turnStartedAt === 'number'
        ? turnStartedAt
        : (firstBatchAt != null ? firstBatchAt : now);
    const turnElapsedMs = Math.max(0, (now - baseTurnStart) - currentPausedMs);
    const elapsedMs = prevAt != null
        ? Math.max(0, (now - prevAt) - Math.max(0, currentPausedMs - prevPausedMs))
        : turnElapsedMs;

    const entry = {
        turnKey,
        round,
        pi,
        count,
        submittedAt: now,
        elapsedMs,
        turnElapsedMs,
        ...(currentPausedMs > 0 ? { pausedMs: currentPausedMs } : {}),
        leftMs: leftMs != null ? leftMs : null,
        totalMs: totalMs != null ? totalMs : null,
        fromLogSeq: Number.isInteger(fromLogSeq) ? fromLogSeq : null,
        logSeq: Number.isInteger(logSeq) ? logSeq : (Number.isInteger(state.logSeq) ? state.logSeq : null),
        ok: !!ok,
        ...(errorIndex != null ? { errorIndex } : {}),
    };

    state.batchLog.push(entry);
    if (state.batchLog.length > MAX_BATCH_LOG) {
        state.batchLog.splice(0, state.batchLog.length - MAX_BATCH_LOG);
    }
    return entry;
}

module.exports = {
    MAX_BATCH_ACTIONS,
    MAX_BATCH_LOG,
    validateBatch,
    normalizeItem,
    recordBatch,
};
