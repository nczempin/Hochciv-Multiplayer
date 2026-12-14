/**
 * Overall statistics (F13) – public, like the profiles and match pages.
 *
 *   GET /api/stats?seats=humans|bots|players|ki|all&n=all|2|3|4|5+&mode=all|normal|duel|marathon&ver=all|vNN&origin=all|online|solo
 *   GET /api/stats/player/:userId?n=…&mode=…&ver=…   – the same over one account's seats (F23),
 *                                                   public like its profile (routes/profile.js)
 *
 * Every match counts under its game type, so normal, 1 gegen 1 and Marathon can be viewed on
 * their own; 'all' puts them together.
 *
 * Win rates per nation, ability and turn position, victory types, what winners have at the end,
 * technologies and wonders (utils/gamestats.js). Anonymous: no names, no accounts. The admin
 * variant with more detail is GET /api/admin/stats (routes/admin.js).
 */
const express = require('express');
const rateLimitLib = require('../utils/rateLimit');
const GameStats = require('../utils/gamestats');
const MmrHistory = require('../utils/mmr-history');
const { fail } = require('../utils/errors');

const router = express.Router();

const limit = rateLimitLib.perMinute(60);

/** The filters from the query string, each limited to its known values. */
function query(q) {
    const pick = (v, ok) => (ok.test(String(v || '')) ? String(v) : 'all');
    return {
        seats: GameStats.SEATS.includes(String(q.seats)) ? String(q.seats) : 'humans',
        n: pick(q.n, /^(2|3|4|5\+)$/),
        mode: pick(q.mode, /^(normal|duel|marathon)$/),
        ver: pick(q.ver, /^v\d{1,4}$/),
        origin: pick(q.origin, /^(online|solo)$/),       // F28: online games, single-player games, or all
    };
}

router.get('/', limit, async (req, res) => {
    res.set('Cache-Control', 'public, max-age=60');
    res.json(await GameStats.overall(query(req.query), false));
});

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
router.get('/player/:userId', limit, async (req, res) => {
    const userId = String(req.params.userId);
    if (!UUID_RE.test(userId)) return res.status(404).json(fail('player_not_found'));
    res.set('Cache-Control', 'private, max-age=60');
    res.json(await GameStats.overall(Object.assign(query(req.query), { user: userId }), false));
});

router.get('/mmr-history', limit, async (req, res) => {
    const rawList = req.query.users ? String(req.query.users).split(',') : (req.query.user ? [String(req.query.user)] : []);
    const userIds = [...new Set(rawList.map(s => s.trim()).filter(s => UUID_RE.test(s)))].slice(0, 20);
    const group = req.query.group === 'bots' ? 'bots' : null;
    if (!userIds.length && !group) return res.status(400).json(fail('invalid_value'));
    const from = MmrHistory.parseDateBound(req.query.from, false);
    const to = MmrHistory.parseDateBound(req.query.to, true);
    const includeArenaWindows = req.query.arenaWindows === '1' || req.query.arenaWindows === 'true';
    res.set('Cache-Control', 'private, max-age=60');
    res.json(await MmrHistory.fetchMmrHistory({ userIds, group, from, to, includeArenaWindows }));
});

module.exports = router;
module.exports.query = query;
