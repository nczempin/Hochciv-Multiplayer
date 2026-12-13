/**
 * Pure, testable helpers for live repeating round-robin bot tournaments (#17).
 *
 * No database, network, or timer side effects live here — server-side scheduling
 * and durable storage live in utils/tournament-scheduler.js.
 */
const { randomInt, randomUUID } = require('node:crypto');
const CivDraft = require('./civdraft');
const { calculateMMR } = require('./mmr');

const LIVE_TURN_TIMES = [60, 120, 180, 300, 600];
const TOURNAMENT_MODES = ['round-robin', 'nations-league'];
const KI_LEVELS = ['leicht', 'mittel', 'schwer'];
const KI_LABELS = Object.freeze({
    leicht: 'KI Leicht',
    mittel: 'KI Mittel',
    schwer: 'KI Schwer',
});
const DEFAULT_KI_OPPONENTS = Object.freeze({
    leicht: Object.freeze({ enabled: false, ranked: false }),
    mittel: Object.freeze({ enabled: false, ranked: false }),
    schwer: Object.freeze({ enabled: false, ranked: false }),
});
const DEFAULT_KI_RATING = 1000;
const KI_RATINGS_KEY = 'arena-ki-ratings';
const KI_TIERS = [
    { k: 'diamant', min: 1400 },
    { k: 'platin', min: 1250 },
    { k: 'gold', min: 1100 },
    { k: 'silber', min: 950 },
    { k: 'bronze', min: 0 },
];
const KI_PLACEMENT_GAMES = 5;

const isPlainObject = v => !!v && typeof v === 'object' && !Array.isArray(v);
const kiIdentity = level => `ki:${level}`;
const kiLabel = level => KI_LABELS[level] || `KI ${level}`;
const parseKiIdentity = name => {
    if (typeof name !== 'string' || !name.startsWith('ki:')) return null;
    const level = name.slice(3);
    return KI_LEVELS.includes(level) ? level : null;
};
const isKiIdentity = name => parseKiIdentity(name) !== null;
const cloneKiOpponents = src => Object.fromEntries(KI_LEVELS.map(level => [
    level,
    {
        enabled: Boolean(src && src[level] && src[level].enabled),
        ranked: Boolean(src && src[level] && src[level].ranked),
    },
]));
const enabledKiLevels = kiOpponents => KI_LEVELS.filter(
    level => Boolean(kiOpponents && kiOpponents[level] && kiOpponents[level].enabled)
);
const kiEntrantsFor = kiOpponents => enabledKiLevels(kiOpponents).map(level => ({
    kind: 'ki',
    kiLevel: level,
    id: kiIdentity(level),
    username: kiIdentity(level),
    label: kiLabel(level),
    ranked: Boolean(kiOpponents[level].ranked),
}));

/**
 * Validates organizer KI opponent switches:
 *   { leicht?: { enabled?: boolean, ranked?: boolean }, mittel?: ..., schwer?: ... }
 * Defaults omitted levels/flags from `fallback` (all false by default).
 */
function validateKiOpponents(raw, fallback = DEFAULT_KI_OPPONENTS) {
    if (raw === undefined) {
        return { ok: true, value: cloneKiOpponents(fallback) };
    }
    if (!isPlainObject(raw)) {
        return { ok: false, error: 'Ungültige KI-Konfiguration.' };
    }
    for (const k of Object.keys(raw)) {
        if (!KI_LEVELS.includes(k)) {
            return { ok: false, error: `Unbekannte KI-Stufe: ${k}` };
        }
    }
    const next = cloneKiOpponents(fallback);
    for (const level of KI_LEVELS) {
        if (!(level in raw)) continue;
        const entry = raw[level];
        if (!isPlainObject(entry)) {
            return { ok: false, error: `Ungültige Konfiguration für KI ${level}.` };
        }
        for (const k of Object.keys(entry)) {
            if (k !== 'enabled' && k !== 'ranked') {
                return { ok: false, error: `Unbekanntes Feld "${k}" für KI ${level}.` };
            }
        }
        if (entry.enabled !== undefined) {
            if (typeof entry.enabled !== 'boolean') {
                return { ok: false, error: `enabled für KI ${level} muss ein Boolean sein.` };
            }
            next[level].enabled = entry.enabled;
        }
        if (entry.ranked !== undefined) {
            if (typeof entry.ranked !== 'boolean') {
                return { ok: false, error: `ranked für KI ${level} muss ein Boolean sein.` };
            }
            next[level].ranked = entry.ranked;
        }
    }
    return { ok: true, value: next };
}

/**
 * Determines whether an individual fixture affects MMR.
 * Respects both the tournament ranked toggle and each participating KI level's ranked flag.
 * Self-play and nations-league fixtures are never ranked.
 */
function isFixtureRanked({
    tournamentRanked = false,
    seatA = null,
    seatB = null,
    entryA = null,
    entryB = null,
    kiOpponents = null,
    mode = 'round-robin',
    selfPlay = false,
} = {}) {
    if (mode === 'nations-league' || selfPlay) return false;
    if (isSelfPlayFixture({ a: seatA, b: seatB, entryA, entryB })) return false;
    if (!tournamentRanked) return false;

    const levelA = parseKiIdentity(seatA) || (entryA && entryA.kind === 'ki' ? entryA.kiLevel : null);
    const levelB = parseKiIdentity(seatB) || (entryB && entryB.kind === 'ki' ? entryB.kiLevel : null);
    if (levelA && !(kiOpponents && kiOpponents[levelA] && kiOpponents[levelA].ranked)) return false;
    if (levelB && !(kiOpponents && kiOpponents[levelB] && kiOpponents[levelB].ranked)) return false;
    return true;
}

function kiTierOf(mmr, games, placementGames = KI_PLACEMENT_GAMES) {
    if (games < placementGames) return null;
    const match = KI_TIERS.find(t => mmr >= t.min);
    return match ? match.k : 'bronze';
}

function defaultKiRatings() {
    const out = {};
    for (const level of KI_LEVELS) {
        const id = kiIdentity(level);
        out[id] = {
            id,
            level,
            label: kiLabel(level),
            mmr: DEFAULT_KI_RATING,
            gamesPlayed: 0,
            wins: 0,
            seasonGames: 0,
            seasonWins: 0,
        };
    }
    return out;
}

/**
 * Pure Elo/MMR delta computation for a finished tournament fixture using utils/mmr.js.
 * Returns zero deltas when `ranked` is false.
 */
function computeKiFixtureRatingUpdate({
    idA = 'a',
    idB = 'b',
    ratingA = DEFAULT_KI_RATING,
    ratingB = DEFAULT_KI_RATING,
    scoreA,
    pointsA = 0,
    pointsB = 0,
    ranked = false,
} = {}) {
    if (!ranked) {
        return {
            ranked: false,
            applied: false,
            oldMmrA: ratingA,
            oldMmrB: ratingB,
            deltaA: 0,
            deltaB: 0,
            newMmrA: ratingA,
            newMmrB: ratingB,
        };
    }
    if (typeof scoreA !== 'number') {
        throw new Error('scoreA must be a number (1, 0.5, or 0) for rating updates.');
    }
    const isDraw = scoreA === 0.5;
    const [resA, resB] = calculateMMR([
        { dbUserId: idA, mmr: ratingA, points: pointsA, isWinner: scoreA === 1, isDraw },
        { dbUserId: idB, mmr: ratingB, points: pointsB, isWinner: scoreA === 0, isDraw },
    ]);
    return {
        ranked: true,
        applied: true,
        oldMmrA: resA.oldMmr,
        oldMmrB: resB.oldMmr,
        deltaA: resA.mmrChange,
        deltaB: resB.mmrChange,
        newMmrA: resA.newMmr,
        newMmrB: resB.newMmr,
    };
}

/**
 * Soft-resets an MMR value halfway back to 1000 (matching utils/seasons.js).
 */
function softResetMmr(mmr) {
    return Math.round(DEFAULT_KI_RATING + (mmr - DEFAULT_KI_RATING) / 2);
}

/**
 * Formats rated KI records into leaderboard-compatible entries.
 */
function createKiLeaderboardEntries(ratings = {}, { placementGames = KI_PLACEMENT_GAMES } = {}) {
    const rows = [];
    for (const level of KI_LEVELS) {
        const id = kiIdentity(level);
        const rec = ratings[id] || ratings[level];
        if (!rec) continue;
        const mmr = typeof rec.mmr === 'number' ? rec.mmr : DEFAULT_KI_RATING;
        const games = rec.seasonGames ?? rec.games ?? 0;
        const wins = rec.seasonWins ?? rec.wins ?? 0;
        if (games === 0 && mmr === DEFAULT_KI_RATING && (rec.gamesPlayed || 0) === 0) continue;
        rows.push({
            id,
            username: id,
            label: rec.label || kiLabel(level),
            level,
            accountType: 'ki',
            mmr,
            tier: kiTierOf(mmr, games, placementGames),
            games,
            wins,
        });
    }
    return rows.sort((a, b) => b.mmr - a.mmr || a.username.localeCompare(b.username));
}

/**
 * Closes a season for KI ratings: produces final season_results-style rows for KI levels
 * that played rated games in the season, and soft-resets MMR halfway back to 1000.
 */
function softResetKiRatings(ratings = {}, { seasonId = null, now = new Date(), placementGames = KI_PLACEMENT_GAMES } = {}) {
    const closedAt = now instanceof Date ? now.toISOString() : String(now);
    const nextRatings = defaultKiRatings();
    const results = [];

    for (const level of KI_LEVELS) {
        const id = kiIdentity(level);
        const current = ratings[id] || ratings[level];
        if (!current) continue;
        const mmr = typeof current.mmr === 'number' ? current.mmr : DEFAULT_KI_RATING;
        const games = current.seasonGames ?? current.games ?? 0;
        const wins = current.seasonWins ?? current.wins ?? 0;
        const gamesPlayed = current.gamesPlayed ?? games;
        const totalWins = current.totalWins ?? current.wins ?? wins;

        if (games > 0) {
            results.push({
                seasonId,
                userId: id,
                username: id,
                label: current.label || kiLabel(level),
                level,
                accountType: 'ki',
                mmr,
                tier: kiTierOf(mmr, games, placementGames),
                games,
                wins,
            });
        }

        nextRatings[id] = {
            id,
            level,
            label: current.label || kiLabel(level),
            mmr: softResetMmr(mmr),
            gamesPlayed,
            wins: totalWins,
            seasonGames: 0,
            seasonWins: 0,
        };
    }

    results.sort((a, b) => b.mmr - a.mmr || a.username.localeCompare(b.username));
    results.forEach((r, idx) => { r.rank = idx + 1; });

    return { seasonId, closedAt, results, ratings: nextRatings };
}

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
 * Returns true if a fixture has the same controlling bot account in both seats
 * (or is explicitly marked self-play).
 */
function isSelfPlayFixture(fixture) {
    if (!fixture || typeof fixture !== 'object') return false;
    if (fixture.selfPlay === true) return true;
    const idA = fixture.entryA?.botUserId ?? fixture.botUserIdA ?? null;
    const idB = fixture.entryB?.botUserId ?? fixture.botUserIdB ?? null;
    if (idA !== null && idB !== null && String(idA) === String(idB)) return true;
    if (fixture.a && fixture.b && fixture.a === fixture.b) return true;
    return false;
}

/**
 * Normalizes a nation roster entry list for one opted-in bot account.
 * Each entry gets a distinct identity: { entryId, label, civ, ability, botUserId, botUsername }.
 */
function buildNationEntries(bot, roster = []) {
    if (!bot || typeof bot !== 'object') {
        return { ok: false, error: 'A controlling bot account is required.' };
    }
    const botUserId = bot.id ?? bot.botUserId ?? null;
    const botUsername = bot.username ?? bot.botUsername ?? null;
    if (!botUserId || !botUsername) {
        return { ok: false, error: 'Controlling bot must include id and username.' };
    }
    if (!Array.isArray(roster)) {
        return { ok: false, error: 'Nation roster must be an array.' };
    }

    const entries = [];
    const seenIds = new Set();
    const seenCivAbility = new Set();
    for (const raw of roster) {
        if (!raw || typeof raw !== 'object') {
            return { ok: false, error: 'Each nation roster item must be an object.' };
        }
        const civ = typeof raw.civ === 'string' ? raw.civ.trim() : '';
        const ability = typeof raw.ability === 'string' && raw.ability.trim() ? raw.ability.trim() : 'basis';
        if (!civ) {
            return { ok: false, error: 'Each nation roster entry must specify a civ key.' };
        }
        if (civ === 'random' || civ === 'zufall') {
            return { ok: false, error: `Nations league requires fixed nations, not "${civ}".` };
        }
        const entryId = (typeof raw.entryId === 'string' && raw.entryId.trim())
            ? raw.entryId.trim()
            : `${civ}:${ability}`;
        if (seenIds.has(entryId)) {
            return { ok: false, error: `Duplicate entryId: ${entryId}` };
        }
        const comboKey = `${civ}::${ability}`;
        if (seenCivAbility.has(comboKey)) {
            return { ok: false, error: `Duplicate nation/ability entry: ${civ} (${ability})` };
        }
        seenIds.add(entryId);
        seenCivAbility.add(comboKey);

        const label = (typeof raw.label === 'string' && raw.label.trim())
            ? raw.label.trim()
            : `${civ} (${ability})`;

        entries.push({
            entryId,
            label,
            civ,
            ability,
            botUserId,
            botUsername,
        });
    }
    return { ok: true, entries };
}

/**
 * Validates a nations-league roster against the selected rules/map/wonders config.
 * `availableCivs` (optional) is the engine's civ catalog array:
 *   [{ k, experimental?, requiresWonders?, abilities: [{ k }] }]
 * `options.requiresWondersCivs` (optional) is an array/Set of civ keys needing wonders.
 */
function validateNationRoster(entries, config = {}, availableCivs = null) {
    if (!Array.isArray(entries) || entries.length < 2) {
        return { ok: false, error: 'Nations league requires at least 2 distinct nation entries.' };
    }
    if (config.ranked === true) {
        return { ok: false, error: 'Nations leagues and self-play fixtures must be unranked.' };
    }
    const mapKey = config.mapKey || 'random';
    if (mapKey === 'eigene') {
        return { ok: false, error: 'Custom maps ("eigene") are not supported for nations leagues yet.' };
    }
    const freeCivs = mapKey === 'plaettchen' || mapKey === 'random';
    const wonders = Boolean(config.wonders);
    const expCivs = Boolean(config.expCivs);
    if (expCivs && !CivDraft.expCivsOn({ ...config, mapKey, expCivs: true, ranked: false })) {
        return { ok: false, error: `Experimental nations are not allowed on map "${mapKey}".` };
    }

    const wonderRequired = new Set(config.requiresWondersCivs || []);
    const civByKey = Array.isArray(availableCivs)
        ? new Map(availableCivs.filter(c => c && c.k).map(c => [c.k, c]))
        : null;

    const seenIds = new Set();
    const seenCombos = new Set();
    const seenCivs = new Set();
    for (const entry of entries) {
        if (!entry || typeof entry !== 'object') {
            return { ok: false, error: 'Invalid nation entry.' };
        }
        const { entryId, civ, ability = 'basis' } = entry;
        if (!entryId || !civ) {
            return { ok: false, error: 'Each entry must have entryId and civ.' };
        }
        if (civ === 'random' || civ === 'zufall') {
            return { ok: false, error: `Nations league requires fixed nations, not "${civ}".` };
        }
        if (seenIds.has(entryId)) {
            return { ok: false, error: `Duplicate entryId: ${entryId}` };
        }
        const comboKey = `${civ}::${ability}`;
        if (seenCombos.has(comboKey)) {
            return { ok: false, error: `Duplicate nation/ability entry: ${civ} (${ability})` };
        }
        if (!freeCivs && seenCivs.has(civ)) {
            return { ok: false, error: `Duplicate nation "${civ}" is not allowed on fixed map "${mapKey}".` };
        }
        seenIds.add(entryId);
        seenCombos.add(comboKey);
        seenCivs.add(civ);

        if (wonderRequired.has(civ) && !wonders) {
            return { ok: false, error: `Nation "${civ}" requires wonders to be enabled.` };
        }

        if (civByKey) {
            const def = civByKey.get(civ);
            if (!def) {
                return { ok: false, error: `Unsupported or illegal nation for this ruleset: "${civ}".` };
            }
            if (def.requiresWonders && !wonders) {
                return { ok: false, error: `Nation "${civ}" requires wonders to be enabled.` };
            }
            if (def.experimental && !expCivs) {
                return { ok: false, error: `Experimental nation "${civ}" requires expCivs to be enabled.` };
            }
            if (ability !== 'basis') {
                const okAbility = Array.isArray(def.abilities) && def.abilities.some(a => a.k === ability);
                if (!okAbility) {
                    return { ok: false, error: `Ability "${ability}" is not valid for nation "${civ}".` };
                }
            }
        }
    }

    return { ok: true };
}

/**
 * Verifies that a nations-league event's immutable bot profile matches the requested resume profile.
 */
function assertLeagueProfileUnchanged(event, currentProfile) {
    if (!event || event.mode !== 'nations-league') {
        return { ok: true };
    }
    const expected = typeof event.botProfile === 'string' ? event.botProfile.trim() : '';
    const actual = typeof currentProfile === 'string' ? currentProfile.trim() : '';
    if (!expected) {
        return { ok: false, error: 'Nations league is missing its recorded immutable bot profile.' };
    }
    if (!actual || actual !== expected) {
        return {
            ok: false,
            error: `Bot profile mismatch on resume: expected "${expected}", got "${actual || '(missing)'}".`,
        };
    }
    return { ok: true };
}

/**
 * Builds fixture records for a round-robin event.
 * Supports optional `doubleHeader` (swapped seats on the same starting deal/seed).
 * Rejects ranked fixtures when mode is 'nations-league' or any fixture is self-play.
 */
function buildFixtures(entrants, options = {}, helpers = {}) {
    const mode = options.mode === 'nations-league' ? 'nations-league' : 'round-robin';
    const doubleHeader = Boolean(options.doubleHeader);
    const requestedRanked = Boolean(options.ranked);
    const uuidFn = helpers.uuidFn || randomUUID;
    const seedFn = helpers.seedFn || (() => randomInt(2 ** 31));
    const flipFn = helpers.flipFn || (() => randomInt(2) === 1);
    const entriesById = options.entriesById instanceof Map
        ? options.entriesById
        : new Map((options.entries || []).map(e => [e.entryId, e]));
    const botProfile = options.botProfile || null;
    const kiOpponents = options.kiOpponents ? cloneKiOpponents(options.kiOpponents) : null;

    const basePairings = roundRobin(entrants);
    const totalRounds = basePairings.reduce((max, p) => Math.max(max, p.round), 0);

    const hasSelfPlay = mode === 'nations-league' || basePairings.some(({ a, b }) => {
        const ea = entriesById.get(a);
        const eb = entriesById.get(b);
        return isSelfPlayFixture({ a, b, entryA: ea, entryB: eb });
    });

    if (hasSelfPlay && requestedRanked) {
        throw new Error('Self-play and nations-league fixtures must be unranked.');
    }

    const fixtures = [];

    for (const { round, pair, a, b } of basePairings) {
        const swap = flipFn();
        const seatA = swap ? b : a;
        const seatB = swap ? a : b;
        const seed = seedFn();
        const pairId = uuidFn();
        const dealId = uuidFn();

        const entryA = entriesById.get(seatA) || null;
        const entryB = entriesById.get(seatB) || null;
        const selfPlay = mode === 'nations-league' || isSelfPlayFixture({ a: seatA, b: seatB, entryA, entryB });
        const ranked = isFixtureRanked({
            tournamentRanked: requestedRanked,
            seatA,
            seatB,
            entryA,
            entryB,
            kiOpponents,
            mode,
            selfPlay,
        });

        const leg1 = {
            id: uuidFn(),
            round,
            pair,
            leg: 1,
            pairId,
            dealId,
            a: seatA,
            b: seatB,
            ranked,
            selfPlay,
            seed,
            gameId: uuidFn(),
            sessionId: null,
        };
        if (entryA) leg1.entryA = { ...entryA };
        if (entryB) leg1.entryB = { ...entryB };
        if (botProfile) leg1.botProfile = botProfile;
        fixtures.push(leg1);

        if (doubleHeader) {
            const leg2 = {
                id: uuidFn(),
                round: totalRounds + round,
                pair,
                leg: 2,
                pairId,
                dealId,
                a: seatB,
                b: seatA,
                ranked,
                selfPlay,
                seed,
                gameId: uuidFn(),
                sessionId: null,
            };
            if (entryB) leg2.entryA = { ...entryB };
            if (entryA) leg2.entryB = { ...entryA };
            if (botProfile) leg2.botProfile = botProfile;
            fixtures.push(leg2);
        }
    }

    return fixtures;
}

/**
 * Creates a durable tournament event record for an ordinary bot-vs-bot round robin.
 * `bots` is an array of { id, username } (or entrant names).
 * Enabled KI opponents from `options.kiOpponents` are appended using canonical `ki:<level>` identities.
 */
function createTournamentEvent({ sequence, version, options = {}, bots = [], now = new Date(), uuidFn, seedFn, flipFn }) {
    const iso = now instanceof Date ? now.toISOString() : String(now);
    const kiOpponents = cloneKiOpponents(options.kiOpponents);
    const kiEntrants = kiEntrantsFor(kiOpponents);
    const entrants = bots.map(b => (typeof b === 'string' ? b : b.username));
    const entriesById = new Map();
    const userIds = {};
    for (const b of bots) {
        if (b && typeof b === 'object' && b.username && b.id) {
            userIds[b.username] = b.id;
        }
    }
    for (const ki of kiEntrants) {
        if (!entrants.includes(ki.id)) {
            entrants.push(ki.id);
        }
        entriesById.set(ki.id, ki);
    }
    const cleanOptions = {
        turnSeconds: options.turnSeconds ?? DEFAULT_SCHEDULE_OPTIONS.turnSeconds,
        ranked: Boolean(options.ranked),
        maxConcurrent: options.maxConcurrent ?? DEFAULT_SCHEDULE_OPTIONS.maxConcurrent,
        doubleHeader: Boolean(options.doubleHeader),
        kiOpponents,
        entriesById,
    };
    const fixtures = buildFixtures(entrants, cleanOptions, { uuidFn, seedFn, flipFn });

    const event = {
        id: `rr-${sequence}`,
        mode: 'round-robin',
        sequence,
        name: `Bot Arena Round Robin #${sequence}`,
        date: iso.slice(0, 10),
        version: version || 'unknown',
        startedAt: iso,
        finishedAt: null,
        turnSeconds: cleanOptions.turnSeconds,
        ranked: cleanOptions.ranked,
        doubleHeader: cleanOptions.doubleHeader,
        maxConcurrent: cleanOptions.maxConcurrent,
        mapKey: options.mapKey || 'random',
        wonders: Boolean(options.wonders),
        expCivs: Boolean(options.expCivs),
        kiOpponents,
        entrants,
        userIds,
        fixtures,
    };
    if (kiEntrants.length) {
        event.kiEntrants = kiEntrants;
    }
    return event;
}

/**
 * Creates a durable unranked nations-league event record where one opted-in bot
 * controls multiple distinct nation/ability entries.
 */
function createNationsLeagueEvent({
    sequence,
    version,
    bot,
    botProfile,
    roster = [],
    options = {},
    availableCivs = null,
    now = new Date(),
    uuidFn,
    seedFn,
    flipFn,
}) {
    if (options.ranked === true) {
        throw new Error('Nations leagues and self-play fixtures must be unranked.');
    }
    const profile = typeof botProfile === 'string' ? botProfile.trim() : '';
    if (!profile) {
        throw new Error('Nations league requires an immutable botProfile identifier.');
    }

    const built = buildNationEntries(bot, roster);
    if (!built.ok) {
        throw new Error(built.error);
    }
    const entries = built.entries;
    const config = {
        mapKey: options.mapKey || 'random',
        wonders: Boolean(options.wonders),
        expCivs: Boolean(options.expCivs),
        ranked: false,
        requiresWondersCivs: options.requiresWondersCivs,
    };
    const rosterCheck = validateNationRoster(entries, config, availableCivs);
    if (!rosterCheck.ok) {
        throw new Error(rosterCheck.error);
    }

    const iso = now instanceof Date ? now.toISOString() : String(now);
    const entrants = entries.map(e => e.entryId);
    const entriesById = new Map(entries.map(e => [e.entryId, e]));
    const cleanOptions = {
        mode: 'nations-league',
        turnSeconds: options.turnSeconds ?? DEFAULT_SCHEDULE_OPTIONS.turnSeconds,
        ranked: false,
        doubleHeader: Boolean(options.doubleHeader),
        maxConcurrent: options.maxConcurrent ?? DEFAULT_SCHEDULE_OPTIONS.maxConcurrent,
        entriesById,
        botProfile: profile,
    };
    const fixtures = buildFixtures(entrants, cleanOptions, { uuidFn, seedFn, flipFn });

    return {
        id: `nl-${sequence}`,
        mode: 'nations-league',
        sequence,
        name: options.name || `Bot Arena Nations League #${sequence}`,
        date: iso.slice(0, 10),
        version: version || 'unknown',
        startedAt: iso,
        finishedAt: null,
        turnSeconds: cleanOptions.turnSeconds,
        ranked: false,
        selfPlay: true,
        doubleHeader: cleanOptions.doubleHeader,
        maxConcurrent: cleanOptions.maxConcurrent,
        mapKey: config.mapKey,
        wonders: config.wonders,
        expCivs: config.expCivs,
        tags: ['tournament', 'nations-league', 'self-play'],
        botUserId: entries[0].botUserId,
        botUsername: entries[0].botUsername,
        botProfile: profile,
        entrants,
        entries,
        userIds: { [entries[0].botUsername]: entries[0].botUserId },
        fixtures,
    };
}

/**
 * Validates organizer payload to start/create a nations league.
 */
function validateNationsLeagueRequest(body, availableCivs = null) {
    if (!body || typeof body !== 'object') {
        return { ok: false, error: 'Invalid nations-league request body.' };
    }
    if (body.ranked === true) {
        return { ok: false, error: 'Nations leagues and self-play fixtures must be unranked.' };
    }
    const turnSeconds = body.turnSeconds ?? DEFAULT_SCHEDULE_OPTIONS.turnSeconds;
    if (!LIVE_TURN_TIMES.includes(turnSeconds)) {
        return { ok: false, error: `Ungültige Zugzeit. Erlaubt: ${LIVE_TURN_TIMES.join(', ')} Sekunden.` };
    }
    const mc = body.maxConcurrent === undefined ? DEFAULT_SCHEDULE_OPTIONS.maxConcurrent : body.maxConcurrent;
    if (!Number.isInteger(mc) || mc < 1 || mc > 16) {
        return { ok: false, error: 'maxConcurrent muss eine ganze Zahl zwischen 1 und 16 sein.' };
    }
    const botProfile = typeof body.botProfile === 'string' ? body.botProfile.trim() : '';
    if (!botProfile) {
        return { ok: false, error: 'botProfile is required for a nations league.' };
    }
    const botUsername = typeof body.botUsername === 'string' ? body.botUsername.trim() : '';
    const botUserId = typeof body.botUserId === 'string' ? body.botUserId.trim() : '';
    if (!botUsername && !botUserId) {
        return { ok: false, error: 'botUsername or botUserId is required.' };
    }

    const roster = Array.isArray(body.entries) ? body.entries : (Array.isArray(body.roster) ? body.roster : null);
    if (!roster || roster.length < 2) {
        return { ok: false, error: 'Nations league requires at least 2 distinct nation entries.' };
    }

    const dummyBot = { id: botUserId || 'pending', username: botUsername || 'pending' };
    const built = buildNationEntries(dummyBot, roster);
    if (!built.ok) return built;

    const config = {
        mapKey: typeof body.mapKey === 'string' && body.mapKey.trim() ? body.mapKey.trim() : 'random',
        wonders: Boolean(body.wonders),
        expCivs: Boolean(body.expCivs),
        ranked: false,
        requiresWondersCivs: body.requiresWondersCivs,
    };
    const check = validateNationRoster(built.entries, config, availableCivs);
    if (!check.ok) return check;

    return {
        ok: true,
        botUsername: botUsername || null,
        botUserId: botUserId || null,
        botProfile,
        roster,
        options: {
            name: typeof body.name === 'string' && body.name.trim() ? body.name.trim() : undefined,
            turnSeconds,
            ranked: false,
            doubleHeader: Boolean(body.doubleHeader),
            maxConcurrent: mc,
            mapKey: config.mapKey,
            wonders: config.wonders,
            expCivs: config.expCivs,
            requiresWondersCivs: body.requiresWondersCivs,
        },
    };
}

/**
 * Selects scheduled fixtures that can be launched on this scheduler tick while
 * bounding concurrency without double-counting self-play fixtures as two games.
 */
function selectRunnableFixtures(fixtures, finishedSet, isSessionLive, maxConcurrent, options = {}) {
    const isNationsLeague = Boolean(options.isNationsLeague);
    const maxPerBot = Number.isInteger(options.maxPerBot) && options.maxPerBot > 0
        ? options.maxPerBot
        : maxConcurrent;

    const busyEntrants = new Set();
    const botGameCounts = new Map();
    const expiredSessionIds = [];
    let activeLive = 0;

    const addBotCount = (fixture) => {
        const idA = fixture.entryA?.botUserId ?? fixture.botUserIdA ?? null;
        const idB = fixture.entryB?.botUserId ?? fixture.botUserIdB ?? null;
        if (idA) botGameCounts.set(idA, (botGameCounts.get(idA) || 0) + 1);
        // Count a self-play fixture ONCE for the shared controlling bot account.
        if (idB && idB !== idA) botGameCounts.set(idB, (botGameCounts.get(idB) || 0) + 1);
    };

    const botHasCapacity = (fixture) => {
        const idA = fixture.entryA?.botUserId ?? fixture.botUserIdA ?? null;
        const idB = fixture.entryB?.botUserId ?? fixture.botUserIdB ?? null;
        if (idA && (botGameCounts.get(idA) || 0) >= maxPerBot) return false;
        if (idB && idB !== idA && (botGameCounts.get(idB) || 0) >= maxPerBot) return false;
        return true;
    };

    for (const f of fixtures || []) {
        if (finishedSet.has(f.gameId)) continue;
        if (f.sessionId) {
            if (isSessionLive(f.sessionId)) {
                if (!isNationsLeague) {
                    busyEntrants.add(f.a);
                    busyEntrants.add(f.b);
                } else {
                    busyEntrants.add(f.a);
                    busyEntrants.add(f.b);
                    addBotCount(f);
                }
                activeLive += 1;
                continue;
            }
            expiredSessionIds.push(f.id);
        }
    }

    const toLaunch = [];
    for (const f of fixtures || []) {
        if (activeLive >= maxConcurrent) break;
        if (finishedSet.has(f.gameId) || (f.sessionId && !expiredSessionIds.includes(f.id))) continue;
        if (busyEntrants.has(f.a) || busyEntrants.has(f.b)) continue;
        if (isNationsLeague && !botHasCapacity(f)) continue;

        toLaunch.push(f);
        busyEntrants.add(f.a);
        busyEntrants.add(f.b);
        if (isNationsLeague) addBotCount(f);
        activeLive += 1;
    }

    return { toLaunch, expiredSessionIds, activeLive, botGameCounts };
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
    const options = { turnSeconds, ranked, maxConcurrent: mc };
    if (body.kiOpponents !== undefined) {
        const kiCheck = validateKiOpponents(body.kiOpponents);
        if (!kiCheck.ok) return { ok: false, error: kiCheck.error };
        options.kiOpponents = kiCheck.value;
    }
    return {
        ok: true,
        action,
        options,
    };
}

/**
 * Calculates standings ranked by:
 *   1. points (win = 1, draw = 0.5, loss = 0)
 *   2. Sonneborn–Berger tie-break (sum of defeated opponents' points + 0.5 × drawn opponents' points)
 *   3. wins
 *   4. entrant name (ascending, deterministic)
 *
 * When `entries` (nations-league entry metadata) is passed, rows are enriched with
 * `entryId`, `label`, `civ`, `ability`, `botUserId`, `botUsername`.
 */
function calculateStandings(entrants, fixtures, entries = null) {
    const entryMeta = new Map(
        Array.isArray(entries) ? entries.filter(e => e && e.entryId).map(e => [e.entryId, e]) : []
    );
    const byName = new Map();
    for (const name of entrants) {
        const meta = entryMeta.get(name);
        const row = {
            name,
            played: 0,
            wins: 0,
            draws: 0,
            losses: 0,
            points: 0,
            sonnebornBerger: 0,
        };
        if (meta) {
            row.entryId = meta.entryId;
            row.label = meta.label;
            row.civ = meta.civ;
            row.ability = meta.ability;
            row.botUserId = meta.botUserId;
            row.botUsername = meta.botUsername;
        }
        const kiLevel = parseKiIdentity(name);
        if (kiLevel) {
            row.isKi = true;
            row.kiLevel = kiLevel;
            row.label = kiLabel(kiLevel);
        }
        byName.set(name, row);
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
    const cells = {};
    for (const row of entrants) {
        cells[row] = {};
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
 * Resolves the two distinct participants matching a fixture.
 * For nations-league / self-play fixtures, matches by entryId or civ+ability (never collapsing
 * both seats to the same controlling bot account). Falls back to participant name for ordinary games.
 */
function matchFixtureParticipants(fixture, participants) {
    if (!Array.isArray(participants) || participants.length !== 2) return null;

    // 1. Exact entryId match (preferred for nations-league)
    const idxEntryA = participants.findIndex(p => p && p.entryId && p.entryId === fixture.a);
    const idxEntryB = participants.findIndex((p, i) => i !== idxEntryA && p && p.entryId && p.entryId === fixture.b);
    if (idxEntryA !== -1 && idxEntryB !== -1) {
        return [participants[idxEntryA], participants[idxEntryB]];
    }

    // 2. Match by civ + ability (when entry metadata is present on fixture)
    if (fixture.entryA && fixture.entryB) {
        const abA = fixture.entryA.ability || 'basis';
        const abB = fixture.entryB.ability || 'basis';
        const idxCivA = participants.findIndex(
            p => p && p.civ === fixture.entryA.civ && (p.ability || 'basis') === abA
        );
        const idxCivB = participants.findIndex(
            (p, i) => i !== idxCivA && p && p.civ === fixture.entryB.civ && (p.ability || 'basis') === abB
        );
        if (idxCivA !== -1 && idxCivB !== -1) {
            return [participants[idxCivA], participants[idxCivB]];
        }
    }

    // 3. Fallback: distinct participant match (ordinary bot-vs-bot / KI tournaments)
    if (!fixture.selfPlay) {
        const matchesSeat = (p, seat) => {
            if (!p) return false;
            if (p.name === seat) return true;
            const kiLevel = parseKiIdentity(seat);
            if (!kiLevel) return false;
            return p.kiLevel === kiLevel || (p.isKi && p.name === kiLabel(kiLevel));
        };
        const idxNameA = participants.findIndex(p => matchesSeat(p, fixture.a));
        const idxNameB = participants.findIndex((p, i) => i !== idxNameA && matchesSeat(p, fixture.b));
        if (idxNameA !== -1 && idxNameB !== -1) {
            return [participants[idxNameA], participants[idxNameB]];
        }
    }

    return null;
}

/**
 * Hydrates raw stored fixtures using finished Game records, replay IDs, and live sessions.
 * Pure — accepts Map instances (or plain lookup objects normalized to Maps).
 */
function mergeLiveFixtures(event, gamesById = new Map(), replayIds = new Set(), liveBySessionId = new Map()) {
    const isNationsLeague = event.mode === 'nations-league';
    const kiOpponents = event.kiOpponents ? cloneKiOpponents(event.kiOpponents) : null;
    return (event.fixtures || []).map(f => {
        const selfPlay = Boolean(f.selfPlay || isNationsLeague || isSelfPlayFixture(f));
        const ranked = selfPlay
            ? false
            : (f.ranked !== undefined
                ? Boolean(f.ranked)
                : isFixtureRanked({
                    tournamentRanked: Boolean(event.ranked),
                    seatA: f.a,
                    seatB: f.b,
                    entryA: f.entryA,
                    entryB: f.entryB,
                    kiOpponents,
                    mode: event.mode,
                    selfPlay,
                }));
        const base = {
            id: f.id,
            round: f.round,
            pair: f.pair,
            leg: f.leg || 1,
            a: f.a,
            b: f.b,
            ranked,
            selfPlay,
            gameId: f.gameId || null,
            sessionId: f.sessionId || null,
        };
        if (f.pairId) base.pairId = f.pairId;
        if (f.dealId) base.dealId = f.dealId;
        if (f.seed !== undefined) base.seed = f.seed;
        if (f.entryA) base.entryA = f.entryA;
        if (f.entryB) base.entryB = f.entryB;
        if (f.botProfile || event.botProfile) base.botProfile = f.botProfile || event.botProfile;
        if (selfPlay) base.accountOutcome = 'self-play';

        const game = f.gameId ? gamesById.get(f.gameId) : null;
        if (!game) {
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
        const matched = matchFixtureParticipants(base, participants);
        if (!matched) {
            return {
                ...base,
                state: 'error',
                score: null,
                watch: null,
                replay: null,
                error: `Stored game does not match fixture: ${f.gameId}`,
            };
        }
        const [pa, pb] = matched;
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
    const liveCount = fixtures.filter(f => f.state === 'live').length;
    const isNationsLeague = event.mode === 'nations-league';
    const standings = hydratedFixtures
        ? calculateStandings(event.entrants || [], hydratedFixtures, event.entries || null)
        : [];
    const summary = {
        id: event.id,
        mode: event.mode || 'round-robin',
        name: event.name,
        date: event.date,
        version: event.version,
        startedAt: event.startedAt,
        finishedAt: event.finishedAt || null,
        turnSeconds: event.turnSeconds,
        ranked: isNationsLeague ? false : Boolean(event.ranked),
        doubleHeader: Boolean(event.doubleHeader),
        maxConcurrent: event.maxConcurrent ?? DEFAULT_SCHEDULE_OPTIONS.maxConcurrent,
        entrants: (event.entrants || []).slice(),
        games: fixtures.length,
        finished: finishedCount,
        live: liveCount,
        playing: finishedCount < fixtures.length && !event.finishedAt,
        standings,
    };
    if (event.kiOpponents) {
        summary.kiOpponents = cloneKiOpponents(event.kiOpponents);
    }
    if (isNationsLeague) {
        summary.selfPlay = true;
        summary.botUserId = event.botUserId || null;
        summary.botUsername = event.botUsername || null;
        summary.botProfile = event.botProfile || null;
        summary.entries = Array.isArray(event.entries) ? event.entries.map(e => ({ ...e })) : [];
        summary.tags = Array.isArray(event.tags) ? event.tags.slice() : ['tournament', 'nations-league', 'self-play'];
    }
    return summary;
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
    TOURNAMENT_MODES,
    DEFAULT_SCHEDULE_OPTIONS,
    ORGANIZER_ROLES,
    KI_LEVELS,
    KI_LABELS,
    DEFAULT_KI_OPPONENTS,
    DEFAULT_KI_RATING,
    KI_RATINGS_KEY,
    KI_TIERS,
    KI_PLACEMENT_GAMES,
    kiIdentity,
    kiLabel,
    parseKiIdentity,
    isKiIdentity,
    cloneKiOpponents,
    enabledKiLevels,
    kiEntrantsFor,
    validateKiOpponents,
    isFixtureRanked,
    kiTierOf,
    defaultKiRatings,
    computeKiFixtureRatingUpdate,
    softResetMmr,
    createKiLeaderboardEntries,
    softResetKiRatings,
    roundRobin,
    isSelfPlayFixture,
    buildNationEntries,
    validateNationRoster,
    assertLeagueProfileUnchanged,
    buildFixtures,
    createTournamentEvent,
    createNationsLeagueEvent,
    validateScheduleRequest,
    validateNationsLeagueRequest,
    selectRunnableFixtures,
    calculateStandings,
    buildCrossTable,
    matchFixtureParticipants,
    mergeLiveFixtures,
    summarizeEvent,
    organizerAccess,
};
