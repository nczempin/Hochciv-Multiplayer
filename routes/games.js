/**
 * Finished matches – public by id, like the player profiles that link to them.
 *
 *   GET /api/games?arena=all|arena|manual&limit=50&offset=0
 *                              – list of finished matches (newest first), optionally filtered by
 *                                automated arena/ladder vs. manual games (#25)
 *   GET /api/games/:id         – date, version, rounds, the players with their points, the
 *                                statistics over the rounds (utils/stats.js; null for older
 *                                matches), whether there is a replay, and the names of nations
 *                                (with their colours) and wonders in German and English
 *   GET /api/games/:id/replay  – the replay (utils/replay.js): { v, version, names, frames } as
 *                                stored, Brotli-compressed (Content-Encoding: br) for browsers
 *                                that accept it, else decompressed
 *
 * Only public data goes out: names, nations, points, MMR changes – no account data. The ids are
 * random UUIDs; the client side is client/stats.js.
 */
const express = require('express');
const zlib = require('zlib');
const rateLimitLib = require('../utils/rateLimit');
const { Game, Replay, sequelize } = require('../models');
const Facts = require('../utils/facts');
const GameStats = require('../utils/gamestats');

const router = express.Router();
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 100;

const ARENA_MATCH_SQL = `(COALESCE("facts", '{}'::jsonb) @> '{"arena":true}'::jsonb
    OR COALESCE("facts", '{}'::jsonb) @> '{"arenaLadder":true}'::jsonb
    OR COALESCE("participants"::jsonb, '[]'::jsonb) @> '[{"arena":true}]'::jsonb
    OR COALESCE("participants"::jsonb, '[]'::jsonb) @> '[{"arenaLadder":true}]'::jsonb)`;

function parseArenaFilter(value) {
    const v = String(value || '');
    return v === 'arena' || v === 'manual' ? v : 'all';
}

function arenaWhere(filter) {
    if (filter === 'arena') return sequelize.literal(ARENA_MATCH_SQL);
    if (filter === 'manual') return sequelize.literal(`NOT ${ARENA_MATCH_SQL}`);
    return undefined;
}

const isArenaGame = g => Facts.isArena(g.participants) || !!(g.facts && (g.facts.arena || g.facts.arenaLadder));
const isArenaLadderGame = g => Facts.isArenaLadder(g.participants) || !!(g.facts && g.facts.arenaLadder);

const mapPlayers = participants => (participants || []).map(p => ({
    name: p.name, userId: p.dbUserId || null, civ: p.civ, isBot: !!p.isBot,
    points: p.points || 0, isWinner: !!p.isWinner, mmrShift: p.mmrShift != null ? p.mmrShift : null,
}));

const limit = rateLimitLib({
    windowMs: 60 * 1000,
    max: 60,
    message: { error: 'Zu viele Anfragen. Bitte versuche es später erneut.' },
    standardHeaders: true,
    legacyHeaders: false,
});

router.get('/', limit, async (req, res) => {
    try {
        const arena = parseArenaFilter(req.query.arena);
        const pageSize = Math.min(MAX_LIMIT, Math.max(1, parseInt(req.query.limit, 10) || DEFAULT_LIMIT));
        const offset = Math.max(0, parseInt(req.query.offset, 10) || 0);
        const { count, rows } = await Game.findAndCountAll({
            where: arenaWhere(arena),
            order: [['matchDate', 'DESC'], ['id', 'DESC']],
            offset,
            limit: pageSize,
            attributes: {
                exclude: ['stats'],
                include: [[sequelize.literal('EXISTS (SELECT 1 FROM replays r WHERE r."gameId" = "Game"."id")'), 'hasReplay']],
            },
        });
        res.json({
            total: count,
            offset,
            limit: pageSize,
            arena,
            games: rows.map(g => ({
                id: g.id,
                matchDate: g.matchDate,
                version: g.version,
                rounds: g.durationRounds,
                arena: isArenaGame(g),
                arenaLadder: isArenaLadderGame(g),
                players: mapPlayers(g.participants),
                hasReplay: !!g.get('hasReplay'),
            })),
        });
    } catch (err) {
        console.error('[Games] List', err);
        res.status(500).json({ error: 'Serverfehler' });
    }
});

router.get('/:id', limit, async (req, res) => {
    try {
        if (!UUID_RE.test(req.params.id)) return res.status(404).json({ error: 'Spiel nicht gefunden.' });
        const g = await Game.findByPk(req.params.id);
        if (!g) return res.status(404).json({ error: 'Spiel nicht gefunden.' });
        res.json({
            id: g.id,
            matchDate: g.matchDate,
            version: g.version,
            rounds: g.durationRounds,
            arena: isArenaGame(g),
            arenaLadder: isArenaLadderGame(g),
            players: mapPlayers(g.participants),
            stats: g.stats || null,
            // nation names and colours, wonder names – for pages without the game (account page)
            names: { civ: GameStats.names().civ, wonder: Object.fromEntries(GameStats.names().wonder.map(w => [w[0], [w[1], w[2]]])) },
            replay: !!(await Replay.count({ where: { gameId: g.id } })),
        });
    } catch (err) {
        console.error('[Games]', err);
        res.status(500).json({ error: 'Serverfehler' });
    }
});

router.get('/:id/replay', limit, async (req, res) => {
    try {
        if (!UUID_RE.test(req.params.id)) return res.status(404).json({ error: 'Spiel nicht gefunden.' });
        const r = await Replay.findByPk(req.params.id);
        if (!r) return res.status(404).json({ error: 'Für dieses Spiel gibt es keine Wiederholung.' });
        res.set('Content-Type', 'application/json; charset=utf-8');
        res.set('Cache-Control', 'private, max-age=3600');
        res.set('Vary', 'Accept-Encoding');
        if (/\bbr\b/.test(req.headers['accept-encoding'] || '')) {
            res.set('Content-Encoding', 'br');
            return res.end(r.data);
        }
        res.end(zlib.brotliDecompressSync(r.data));      // plain http (localhost) – browsers send br only over https
    } catch (err) {
        console.error('[Games] Replay', err);
        res.status(500).json({ error: 'Serverfehler' });
    }
});

module.exports = router;
module.exports.parseArenaFilter = parseArenaFilter;
module.exports.arenaWhere = arenaWhere;
module.exports.isArenaGame = isArenaGame;
module.exports.isArenaLadderGame = isArenaLadderGame;
