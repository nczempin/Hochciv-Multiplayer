/**
 * MMR vs. time series and active arena windows from stored Game records (#83, #84).
 *
 * Uses `oldMmr` / `newMmr` / `mmrShift` already persisted on `Game.participants` by
 * `utils/rating.js` (no special handling for `penalize()` or season-reset jumps).
 */
const { Op } = require('sequelize');
const { Game, User } = require('../models');

const DEFAULT_WINDOW_GAP_MS = 4 * 60 * 60 * 1000;
const MIN_WINDOW_MS = 30 * 60 * 1000;

function parseDateBound(raw, endOfDay) {
    if (raw == null || raw === '') return null;
    const s = String(raw).trim();
    if (!s) return null;
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
        const d = new Date(s + (endOfDay ? 'T23:59:59.999Z' : 'T00:00:00.000Z'));
        return Number.isNaN(d.getTime()) ? null : d;
    }
    const d = new Date(s);
    return Number.isNaN(d.getTime()) ? null : d;
}

function participantNewMmr(p) {
    if (!p || typeof p !== 'object') return null;
    if (typeof p.newMmr === 'number' && Number.isFinite(p.newMmr)) return p.newMmr;
    if (typeof p.mmrShift === 'number' && Number.isFinite(p.mmrShift)
        && typeof p.oldMmr === 'number' && Number.isFinite(p.oldMmr)) {
        return p.oldMmr + p.mmrShift;
    }
    return null;
}

/**
 * Pure extractor: given ordered `games` (`[{ matchDate, participants }]`) and `userIds`,
 * returns `Map<userId, Array<{ t: string, mmr: number }>>`.
 */
function extractSeries(games, userIds, { from, to } = {}) {
    const wanted = new Set(userIds);
    const out = new Map();
    for (const id of wanted) out.set(id, []);
    const fromMs = from instanceof Date ? from.getTime() : (from ? new Date(from).getTime() : null);
    const toMs = to instanceof Date ? to.getTime() : (to ? new Date(to).getTime() : null);

    for (const g of games || []) {
        if (!g || !g.matchDate || !Array.isArray(g.participants)) continue;
        const dt = new Date(g.matchDate);
        const ms = dt.getTime();
        if (!Number.isFinite(ms)) continue;
        if (fromMs != null && ms < fromMs) continue;
        if (toMs != null && ms > toMs) continue;
        const iso = dt.toISOString();
        for (const p of g.participants) {
            if (!p || !p.dbUserId || !wanted.has(p.dbUserId)) continue;
            const mmr = participantNewMmr(p);
            if (mmr == null) continue;
            out.get(p.dbUserId).push({ t: iso, mmr });
        }
    }
    return out;
}

/**
 * Pure extractor for active arena/ladder intervals from ordered `games`.
 * Contiguous arena games separated by <= `gapMs` merge into one `{ start, end }` window.
 */
function extractArenaWindows(games, { gapMs = DEFAULT_WINDOW_GAP_MS } = {}) {
    const times = [];
    for (const g of games || []) {
        if (!g || !g.matchDate) continue;
        const ps = Array.isArray(g.participants) ? g.participants : [];
        const isArena = ps.some(p => p && (p.arena || p.arenaLadder))
            || !!(g.facts && (g.facts.arena || g.facts.arenaLadder));
        if (!isArena) continue;
        const ms = new Date(g.matchDate).getTime();
        if (Number.isFinite(ms)) times.push(ms);
    }
    if (!times.length) return [];
    times.sort((a, b) => a - b);
    const windows = [];
    let start = times[0], end = times[0];
    for (let i = 1; i < times.length; i++) {
        if (times[i] - end <= gapMs) {
            end = times[i];
        } else {
            windows.push({ start: new Date(start).toISOString(), end: new Date(Math.max(end, start + MIN_WINDOW_MS)).toISOString() });
            start = times[i];
            end = times[i];
        }
    }
    windows.push({ start: new Date(start).toISOString(), end: new Date(Math.max(end, start + MIN_WINDOW_MS)).toISOString() });
    return windows;
}

async function fetchMmrHistory({ userIds = [], group = null, from = null, to = null, includeArenaWindows = false } = {}) {
    let users = [];
    if (group === 'bots') {
        users = await User.findAll({
            where: { accountType: 'bot' },
            attributes: ['id', 'username', 'accountType'],
            order: [['mmr', 'DESC'], ['username', 'ASC']],
            limit: 20,
            raw: true,
        });
    } else if (userIds.length) {
        const rows = await User.findAll({
            where: { id: userIds },
            attributes: ['id', 'username', 'accountType'],
            raw: true,
        });
        const byId = new Map(rows.map(r => [r.id, r]));
        users = userIds.map(id => byId.get(id)).filter(Boolean);
    }

    const ids = users.map(u => u.id);
    if (!ids.length) return { series: [], arenaWindows: [] };

    const where = {};
    if (from || to) {
        where.matchDate = {};
        if (from) where.matchDate[Op.gte] = from;
        if (to) where.matchDate[Op.lte] = to;
    }

    const games = await Game.findAll({
        where,
        attributes: ['id', 'matchDate', 'participants', 'facts'],
        order: [['matchDate', 'ASC'], ['id', 'ASC']],
        raw: true,
    });

    const byUser = extractSeries(games, ids, { from, to });
    const series = users.map(u => ({
        id: u.id,
        username: u.username,
        isBot: u.accountType === 'bot',
        points: byUser.get(u.id) || [],
    }));
    const arenaWindows = includeArenaWindows ? extractArenaWindows(games) : [];
    return { series, arenaWindows };
}

module.exports = {
    parseDateBound,
    participantNewMmr,
    extractSeries,
    extractArenaWindows,
    fetchMmrHistory,
};
