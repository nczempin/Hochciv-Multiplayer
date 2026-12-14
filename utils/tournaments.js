/**
 * Pure, testable helpers for live repeating round-robin bot tournaments (#17).
 *
 * No database, network, or timer side effects live here — server-side scheduling
 * and durable storage live in utils/tournament-scheduler.js.
 */
const { randomInt, randomUUID } = require('node:crypto');

const LIVE_TURN_TIMES = [60, 120, 180, 300, 600];
const DEFAULT_SCHEDULE_OPTIONS = Object.freeze({
    turnSeconds: 60,
    ranked: false,
    maxConcurrent: 4,
});
const ORGANIZER_ROLES = ['admin', 'superadmin', 'tournamentdirector'];

/**
 * Generates single round-robin pairings using the circle method.
 * For odd entrant counts a bye slot is inserted so every entrant gets one bye per cycle.
 * Returns an array of { round, pair, a, b } with 1-based round and pair numbers.
 */
function roundRobin(entrants) {
    if (!Array.isArray(entrants) || entrants.length < 2) return [];
    const list = entrants.slice();
    if (list.length % 2 === 1) list.push(null);

    const n = list.length;
    const rounds = n - 1;
    const half = n / 2;
    const pairings = [];
    let pair = 1;

    for (let r = 0; r < rounds; r++) {
        for (let i = 0; i < half; i++) {
            const a = list[i];
            const b = list[n - 1 - i];
            if (a !== null && b !== null) {
                pairings.push({ round: r + 1, pair: pair++, a, b });
            }
        }
        // Keep list[0] fixed and rotate the remaining entrants clockwise
        list.splice(1, 0, list.pop());
    }
    return pairings;
}

/**
 * Builds fixture records for a round-robin event.
 */
function buildFixtures(entrants, options = {}, helpers = {}) {
    const ranked = Boolean(options.ranked);
    const uuidFn = helpers.uuidFn || randomUUID;
    const seedFn = helpers.seedFn || (() => randomInt(2 ** 31));
    const flipFn = helpers.flipFn || (() => randomInt(2) === 1);
    const userIds = helpers.userIds || null;
    const idOf = name => (userIds && Object.prototype.hasOwnProperty.call(userIds, name) ? userIds[name] : null);

    return roundRobin(entrants).map(({ round, pair, a, b }) => {
        const swap = flipFn();
        const seatA = swap ? b : a;
        const seatB = swap ? a : b;
        return {
            id: uuidFn(),
            round,
            pair,
            leg: 1,
            a: seatA,
            b: seatB,
            ...(idOf(seatA) ? { aId: idOf(seatA) } : {}),
            ...(idOf(seatB) ? { bId: idOf(seatB) } : {}),
            ranked,
            seed: seedFn(),
            gameId: uuidFn(),
            sessionId: null,
        };
    });
}

/**
 * Creates a durable tournament event record.
 * `bots` is an array of { id, username } (or entrant names).
 */
function createTournamentEvent({ sequence, version, options = {}, bots = [], now = new Date(), uuidFn, seedFn, flipFn }) {
    const iso = now instanceof Date ? now.toISOString() : String(now);
    const entrants = bots.map(b => (typeof b === 'string' ? b : b.username));
    const userIds = Object.create(null);
    for (const b of bots) {
        if (b && typeof b === 'object' && b.username && b.id) {
            userIds[b.username] = b.id;
        }
    }
    const cleanOptions = {
        turnSeconds: options.turnSeconds ?? DEFAULT_SCHEDULE_OPTIONS.turnSeconds,
        ranked: Boolean(options.ranked),
        maxConcurrent: options.maxConcurrent ?? DEFAULT_SCHEDULE_OPTIONS.maxConcurrent,
    };
    const fixtures = buildFixtures(entrants, cleanOptions, { uuidFn, seedFn, flipFn, userIds });

    return {
        id: `rr-${sequence}`,
        sequence,
        name: `Bot Arena Round Robin #${sequence}`,
        date: iso.slice(0, 10),
        version: version || 'unknown',
        startedAt: iso,
        finishedAt: null,
        turnSeconds: cleanOptions.turnSeconds,
        ranked: cleanOptions.ranked,
        maxConcurrent: cleanOptions.maxConcurrent,
        mapKey: 'random',
        wonders: false,
        expCivs: false,
        entrants,
        userIds,
        fixtures,
    };
}

/**
 * Validates organizer schedule control payload.
 * Returns { ok: true, action, options? } or { ok: false, error }.
 */
function validateScheduleRequest(body) {
    if (!body || typeof body !== 'object') {
        return { ok: false, error: 'Ungültige Aktion.' };
    }
    const { action, turnSeconds, ranked, maxConcurrent } = body;
    if (action === 'drain') {
        return { ok: true, action: 'drain' };
    }
    if (action !== 'start' && action !== 'save') {
        return { ok: false, error: 'Ungültige Aktion.' };
    }
    if (!LIVE_TURN_TIMES.includes(turnSeconds)) {
        return { ok: false, error: `Ungültige Zugzeit. Erlaubt: ${LIVE_TURN_TIMES.join(', ')} Sekunden.` };
    }
    if (typeof ranked !== 'boolean') {
        return { ok: false, error: 'ranked muss ein Boolean sein.' };
    }
    const mc = maxConcurrent === undefined ? DEFAULT_SCHEDULE_OPTIONS.maxConcurrent : maxConcurrent;
    if (!Number.isInteger(mc) || mc < 1 || mc > 16) {
        return { ok: false, error: 'maxConcurrent muss eine ganze Zahl zwischen 1 und 16 sein.' };
    }
    return {
        ok: true,
        action,
        options: { turnSeconds, ranked, maxConcurrent: mc },
    };
}

/**
 * Calculates standings ranked by:
 *   1. points (win = 1, draw = 0.5, loss = 0)
 *   2. Sonneborn–Berger tie-break (sum of defeated opponents' points + 0.5 × drawn opponents' points)
 *   3. wins
 *   4. entrant name (ascending, deterministic)
 */
function calculateStandings(entrants, fixtures) {
    const byName = new Map();
    for (const name of entrants) {
        byName.set(name, {
            name,
            played: 0,
            wins: 0,
            draws: 0,
            losses: 0,
            points: 0,
            sonnebornBerger: 0,
        });
    }

    const finished = [];
    for (const f of fixtures || []) {
        if (f.state !== 'finished' || typeof f.score !== 'number') continue;
        const a = byName.get(f.a);
        const b = byName.get(f.b);
        if (!a || !b) continue;
        const scoreA = f.score;
        const scoreB = 1 - f.score;

        a.played += 1;
        b.played += 1;
        a.points += scoreA;
        b.points += scoreB;

        if (scoreA === 1) {
            a.wins += 1;
            b.losses += 1;
        } else if (scoreA === 0) {
            b.wins += 1;
            a.losses += 1;
        } else {
            a.draws += 1;
            b.draws += 1;
        }
        finished.push({ a: f.a, b: f.b, scoreA, scoreB });
    }

    for (const m of finished) {
        const a = byName.get(m.a);
        const b = byName.get(m.b);
        a.sonnebornBerger += m.scoreA * b.points;
        b.sonnebornBerger += m.scoreB * a.points;
    }

    const rows = Array.from(byName.values()).map(r => ({
        ...r,
        points: roundHalf(r.points),
        sonnebornBerger: roundHalf(r.sonnebornBerger, 4),
    }));

    rows.sort((x, y) =>
        (y.points - x.points)
        || (y.sonnebornBerger - x.sonnebornBerger)
        || (y.wins - x.wins)
        || x.name.localeCompare(y.name)
    );

    return rows.map((row, idx) => ({ rank: idx + 1, ...row }));
}

function roundHalf(value, decimals = 2) {
    const f = 10 ** decimals;
    return Math.round(value * f) / f;
}

/**
 * Builds a head-to-head cross-table for `entrants` ordered as given (or by standings order).
 * Returns { entrants: string[], cells: { [rowName]: { [colName]: { score, games } | null } } }.
 */
function buildCrossTable(entrants, fixtures) {
    const cells = Object.create(null);
    for (const row of entrants) {
        cells[row] = Object.create(null);
        for (const col of entrants) {
            cells[row][col] = null;
        }
    }

    for (const f of fixtures || []) {
        if (f.state !== 'finished' || typeof f.score !== 'number') continue;
        if (!cells[f.a] || !cells[f.b]) continue;
        const scoreA = f.score;
        const scoreB = 1 - f.score;

        if (!cells[f.a][f.b]) cells[f.a][f.b] = { score: 0, games: 0 };
        cells[f.a][f.b].score = roundHalf(cells[f.a][f.b].score + scoreA);
        cells[f.a][f.b].games += 1;

        if (!cells[f.b][f.a]) cells[f.b][f.a] = { score: 0, games: 0 };
        cells[f.b][f.a].score = roundHalf(cells[f.b][f.a].score + scoreB);
        cells[f.b][f.a].games += 1;
    }

    return { entrants: entrants.slice(), cells };
}

/**
 * Hydrates raw stored fixtures using finished Game records, replay IDs, and live sessions.
 * Pure — accepts Map instances (or plain lookup objects normalized to Maps).
 */
function mergeLiveFixtures(event, gamesById = new Map(), replayIds = new Set(), liveBySessionId = new Map()) {
    return (event.fixtures || []).map(f => {
        const base = {
            id: f.id,
            round: f.round,
            pair: f.pair,
            leg: f.leg || 1,
            a: f.a,
            b: f.b,
            ranked: f.ranked ?? Boolean(event.ranked),
            gameId: f.gameId || null,
            sessionId: f.sessionId || null,
        };

        if (f.terminal) {
            return {
                ...base,
                state: f.terminal,
                score: typeof f.score === 'number' ? f.score : null,
                watch: null,
                replay: null,
                reason: f.reason || null,
            };
        }

        const game = f.gameId ? gamesById.get(f.gameId) : null;
        if (!game) {
            if (typeof f.score === 'number') {
                return {
                    ...base,
                    state: 'finished',
                    score: f.score,
                    watch: null,
                    replay: replayIds.has(f.gameId) ? f.gameId : null,
                };
            }
            const match = f.sessionId ? liveBySessionId.get(f.sessionId) : null;
            const watch = match ? { code: match.joinCode, password: match.password } : null;
            return {
                ...base,
                state: watch ? 'live' : 'scheduled',
                score: null,
                watch,
                replay: null,
            };
        }

        const participants = Array.isArray(game.participants) ? game.participants : [];
        const userIds = event.userIds || {};
        const idA = f.aId || (Object.prototype.hasOwnProperty.call(userIds, f.a) ? userIds[f.a] : null);
        const idB = f.bId || (Object.prototype.hasOwnProperty.call(userIds, f.b) ? userIds[f.b] : null);
        const matchParticipant = (id, name) => (id
            ? participants.find(p => p.dbUserId === id || p.replacedUserId === id)
            : participants.find(p => p.name === name));
        const pa = matchParticipant(idA, f.a);
        const pb = matchParticipant(idB, f.b);
        if (!pa || !pb || participants.length !== 2) {
            if (typeof f.score === 'number') {
                return {
                    ...base,
                    state: 'finished',
                    score: f.score,
                    watch: null,
                    replay: replayIds.has(f.gameId) ? f.gameId : null,
                };
            }
            return {
                ...base,
                state: 'error',
                score: null,
                watch: null,
                replay: null,
                error: `Stored game does not match fixture: ${f.gameId}`,
            };
        }
        const score = pa.isWinner === pb.isWinner ? 0.5 : (pa.isWinner ? 1 : 0);
        return {
            ...base,
            state: 'finished',
            score,
            watch: null,
            replay: replayIds.has(f.gameId) ? f.gameId : null,
        };
    });
}

/**
 * Builds a compact summary of a tournament event for list/status endpoints.
 */
function summarizeEvent(event, hydratedFixtures) {
    const fixtures = hydratedFixtures || event.fixtures || [];
    const finishedCount = fixtures.filter(f => f.state === 'finished').length;
    const terminalCount = fixtures.filter(f => f.state === 'skipped' || f.state === 'forfeit').length;
    const liveCount = fixtures.filter(f => f.state === 'live').length;
    const standings = hydratedFixtures ? calculateStandings(event.entrants || [], hydratedFixtures) : [];
    return {
        id: event.id,
        name: event.name,
        date: event.date,
        version: event.version,
        startedAt: event.startedAt,
        finishedAt: event.finishedAt || null,
        turnSeconds: event.turnSeconds,
        ranked: Boolean(event.ranked),
        maxConcurrent: event.maxConcurrent ?? DEFAULT_SCHEDULE_OPTIONS.maxConcurrent,
        entrants: (event.entrants || []).slice(),
        games: fixtures.length,
        finished: finishedCount,
        live: liveCount,
        playing: (finishedCount + terminalCount) < fixtures.length && !event.finishedAt,
        standings,
    };
}

/**
 * Determines organizer access level for the tournament schedule API.
 * Returns 'manage', 'read', or null.
 */
function organizerAccess(user) {
    if (!user) return null;
    if (ORGANIZER_ROLES.includes(user.role)) return 'manage';
    if (user.role === 'reviewadmin') return 'read';
    return null;
}

module.exports = {
    LIVE_TURN_TIMES,
    DEFAULT_SCHEDULE_OPTIONS,
    ORGANIZER_ROLES,
    roundRobin,
    buildFixtures,
    createTournamentEvent,
    validateScheduleRequest,
    calculateStandings,
    buildCrossTable,
    mergeLiveFixtures,
    summarizeEvent,
    organizerAccess,
};
