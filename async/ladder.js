/**
 * The bot ladder of the Korrespondenzspiele: bot accounts whose owner opted them in (users.arenaLadderOptIn,
 * routes/bots.js) are paired automatically, as long as an admin has the ladder switched on
 * (routes/ladder-admin.js, stored in the `settings` table).
 *
 * A ladder game is an ordinary Korrespondenzspiel between two bot accounts on the tile map, nations and
 * turn order random (async/logic.js createLadderGame), public to watch. It follows the usual rules:
 * a bot that doesn't play in time is replaced by the KI and loses. A finished game counts for the
 * standings.
 *
 *   seen(bot)            – a bot asked for its games (async/service.js list): it is there to play
 *   tick()               – pair the bots that are there, opted in, allowed to play and without a
 *                          running ladder game; at the admin's pairing interval
 *   report(version)      – standings and the latest games of one game version (GET /api/async/ladder),
 *                          kept REPORT_CACHE_MS (60 s); a new ladder game, a booked one and new
 *                          settings drop it
 *   enter(g) / book(...) – the bots of a new ladder game get their row in arena_standings; a booked
 *                          game is counted there (in the booking's transaction)
 *   settings/configure   – { enabled, turnDays, avoidRematches, sameOwnerRanked, pairingIntervalSeconds,
 *                            placement, recentGamesLimit }
 */
const crypto = require('crypto');
const { Op } = require('sequelize');
const { AsyncGame, Setting, User, sequelize } = require('../models');
const { version } = require('../engine-adapter');
const { botBlockedReason } = require('../utils/bots');
const serverState = require('../utils/serverState');
const { fail } = require('../utils/errors');

const key = 'arena-correspondence-ladder';
const defaults = { enabled: false, turnDays: 3, avoidRematches: true, sameOwnerRanked: false,
    doubleHeader: false, pairingIntervalSeconds: 15, placement: 'leaderboard', recentGamesLimit: 30 };
const enrolled = { accountType: 'bot', arenaLadderOptIn: true };
const REPORT_CACHE_MS = 60 * 1000;
const closedStatuses = ['finished', 'cancelled'];
const presence = new Map();
const readyForMs = 5 * 60 * 1000;          // a bot counts as there this long after its last request
const testTickMs = Number(process.env.LADDER_TICK_MS);
const TURN_DAYS = [1, 3, 7];
let timer;
let timerMs;
let running = false;
let lastCheckAt = null;
let reportCache = null;                     // { at, editions, byVersion: Map(version → Promise of the report) }

function seen(bot) {
    if (bot.arenaLadderOptIn) presence.set(bot.id, Date.now());
    else presence.delete(bot.id);
}

async function settings() {
    const row = await Setting.findByPk(key);
    return row ? { ...defaults, ...JSON.parse(row.value) } : defaults;
}

/** @returns the stored settings, or { error } */
async function configure(body, by) {
    const { enabled, turnDays, avoidRematches, sameOwnerRanked, doubleHeader, pairingIntervalSeconds, placement,
        recentGamesLimit } = body || {};
    if (!TURN_DAYS.includes(turnDays) || [enabled, avoidRematches, sameOwnerRanked].some(v => typeof v !== 'boolean')
        || (doubleHeader !== undefined && typeof doubleHeader !== 'boolean')
        || (pairingIntervalSeconds !== undefined && (!Number.isInteger(pairingIntervalSeconds)
            || pairingIntervalSeconds < 5 || pairingIntervalSeconds > 300))
        || (placement !== undefined && !['leaderboard', 'main-menu'].includes(placement))
        || (recentGamesLimit !== undefined && (!Number.isSafeInteger(recentGamesLimit) || recentGamesLimit < 1))) {
        return fail('invalid_value');
    }
    const saved = await settings();
    const options = { enabled, turnDays, avoidRematches, sameOwnerRanked,
        doubleHeader: doubleHeader ?? saved.doubleHeader,
        pairingIntervalSeconds: pairingIntervalSeconds ?? saved.pairingIntervalSeconds,
        placement: placement ?? saved.placement,
        recentGamesLimit: recentGamesLimit ?? saved.recentGamesLimit };
    await Setting.upsert({ key, value: JSON.stringify(options), updatedBy: by || null });
    schedule(options.pairingIntervalSeconds);
    changed();
    return options;
}

const ofVersion = rules => sequelize.where(sequelize.literal("data->>'engine'"), rules);

/** The booked ladder games of one game version, oldest first: who played whom (selectMatchups). */
async function bookedGames(rules) {
    return AsyncGame.findAll({
        where: { arenaLadder: true, status: 'finished', [Op.and]: [ofVersion(rules),
            sequelize.literal("data->'result'->>'gameId' IS NOT NULL")] },
        attributes: ['status', 'participantIds',
            [sequelize.literal("jsonb_build_object('gameId', data->'result'->'gameId')"), 'result'],
            [sequelize.literal("jsonb_build_object('arenaPair', data->'config'->'arenaPair')"), 'config'],
            [sequelize.literal("COALESCE(data->'seats', '[]'::jsonb)"), 'seats']],
        order: [['createdAt', 'ASC'], ['id', 'ASC']], raw: true,
    });
}

/** The latest ladder games of one game version, newest first. */
async function latestGames(rules, limit) {
    return AsyncGame.findAll({
        where: { arenaLadder: true, [Op.and]: [ofVersion(rules)] },
        attributes: ['id', 'status', 'round',
            [sequelize.literal("data->'config'->'ranked'"), 'ranked'],
            [sequelize.literal("data->'config'->'turnDays'"), 'turnDays'],
            [sequelize.literal("data->'config'->'arenaPair'"), 'pair'],
            [sequelize.literal("data->'result'"), 'result'],
            [sequelize.literal("data->'seats'"), 'seats']],
        order: [['createdAt', 'DESC'], ['id', 'DESC']], limit, raw: true,
    });
}

function activeLadderGames() {
    return AsyncGame.findAll({
        where: { arenaLadder: true, status: { [Op.notIn]: closedStatuses } },
        attributes: ['participantIds'],
        raw: true,
    });
}

function presentBotIds() {
    const now = Date.now();
    for (const [id, lastSeen] of presence) if (now - lastSeen > readyForMs) presence.delete(id);
    return [...presence.keys()];
}

async function availableBots(ids, ladderActive) {
    if (!ids.length) return [];
    const service = require('./service');
    const [bots, active] = await Promise.all([
        User.findAll({ where: { ...enrolled, id: ids, isActive: true } }),
        AsyncGame.findAll({ where: { status: service.ACTIVE, participantIds: { [Op.overlap]: ids } },
            attributes: ['participantIds'], raw: true }),
    ]);
    const busy = new Set(ladderActive.flatMap(game => game.participantIds));
    const total = new Map();
    for (const game of active) for (const id of game.participantIds) total.set(id, (total.get(id) || 0) + 1);
    const owners = await User.findAll({ where: { id: bots.map(bot => bot.ownerId).filter(Boolean) } });
    const byId = new Map(owners.map(owner => [owner.id, owner]));
    return bots.filter(bot => !busy.has(bot.id) && (total.get(bot.id) || 0) < service.MAX_ACTIVE_PER_USER
        && !botBlockedReason(bot, byId.get(bot.ownerId)));
}

async function status() {
    const [optedIn, active] = await Promise.all([User.count({ where: enrolled }), activeLadderGames()]);
    const ready = await availableBots(presentBotIds(), active);
    return { optedIn, available: ready.length, activeGames: active.length, lastCheckAt };
}

const counted = game => game.status === 'finished' && !!game.result?.gameId;       // booked (async/service.js processResult)
const opponentKey = (a, b) => [a, b].sort().join('/');
const pairOf = game => game.config?.arenaPair?.pairId ? game.config.arenaPair : null;
const isValidPair = (leg1, leg2) => Boolean(
    leg1 && leg2
    && counted(leg1) && counted(leg2)
    && !pairOf(leg1)?.cancelled && !pairOf(leg2)?.cancelled
    && !(leg1.seats || []).some(s => s.replaced)
    && !(leg2.seats || []).some(s => s.replaced)
);
const pointsOf = (winners, name) => {
    const { draw, win } = outcome(winners || [], name);
    return draw ? 0.5 : win ? 1 : 0;
};

/**
 * Who plays whom next: the bots with the fewest counted games first, each against the opponent
 * it has met least often (then the one with fewer games, then the closest MMR). With
 * avoidRematches nobody gets the opponent of its last game again right away.
 * Completed double-header pairs count as one matchup between the two bots.
 */
function selectMatchups(bots, games, avoidRematches) {
    const past = new Map(), last = new Map(), count = new Map(), seenPairs = new Set();
    const pairs = new Map();
    for (const game of games) {
        const pair = pairOf(game);
        if (!pair) continue;
        if (!pairs.has(pair.pairId)) pairs.set(pair.pairId, {});
        pairs.get(pair.pairId)[pair.leg] = game;
    }
    const record = (a, b) => {
        last.set(a, b);
        last.set(b, a);
        count.set(a, (count.get(a) || 0) + 1);
        count.set(b, (count.get(b) || 0) + 1);
        const k = opponentKey(a, b);
        past.set(k, (past.get(k) || 0) + 1);
    };
    for (const game of games) {
        const pair = pairOf(game);
        if (pair) {
            if (seenPairs.has(pair.pairId)) continue;
            const { 1: leg1, 2: leg2 } = pairs.get(pair.pairId);
            if (!isValidPair(leg1, leg2)) continue;
            seenPairs.add(pair.pairId);
            const [a, b] = leg1.participantIds;
            record(a, b);
            continue;
        }
        if (!counted(game)) continue;
        const [a, b] = game.participantIds;
        record(a, b);
    }
    const pool = [...bots].sort((a, b) => (count.get(a.id) || 0) - (count.get(b.id) || 0));
    const matches = [];
    while (pool.length >= 2) {
        const a = pool.shift();
        const choices = pool.filter(b => !avoidRematches || last.get(a.id) !== b.id || last.get(b.id) !== a.id);
        choices.sort((b, c) => (past.get(opponentKey(a.id, b.id)) || 0) - (past.get(opponentKey(a.id, c.id)) || 0)
            || (count.get(b.id) || 0) - (count.get(c.id) || 0)
            || Math.abs(a.mmr - b.mmr) - Math.abs(a.mmr - c.mmr));
        if (!choices.length) continue;
        const b = choices[0];
        pool.splice(pool.indexOf(b), 1);
        matches.push([a, b]);
    }
    return matches;
}

async function tick() {
    if (running || serverState.state.maintenanceMode) return;
    running = true;
    try {
        const options = await settings();
        schedule(options.pairingIntervalSeconds);
        if (!options.enabled) return;
        lastCheckAt = new Date().toISOString();
        await recoverPendingReturnLegs();
        const ids = presentBotIds();
        if (ids.length < 2) return;
        const ready = await availableBots(ids, await activeLadderGames());
        if (ready.length < 2) return;
        const service = require('./service');
        const rules = version();              // ladder games are played with the current game version
        for (const [a, b] of selectMatchups(ready, await bookedGames(rules), options.avoidRematches)) {
            const ranked = a.ownerId !== b.ownerId || options.sameOwnerRanked;
            const createOpts = options.doubleHeader
                ? { ranked, turnDays: options.turnDays, pairId: crypto.randomUUID(), leg: 1 }
                : { ranked, turnDays: options.turnDays };
            const result = await service.createLadderGame(a, b, createOpts);
            if (result.error) console.error('[Ladder]', result.error);
            else console.log(`[Ladder] ${a.username} – ${b.username}: game ${result.id}${options.doubleHeader ? ' (double-header leg 1)' : ''}`);
        }
    } finally {
        running = false;
    }
}

function schedule(seconds) {
    const ms = testTickMs > 0 ? testTickMs : seconds * 1000;
    if (timerMs === ms) return;
    clearInterval(timer);
    timerMs = ms;
    timer = setInterval(() => tick().catch(error => console.error('[Ladder]', error.message)), ms).unref();
}

function start() {
    settings().then(options => schedule(options.pairingIntervalSeconds), error => {
        console.error('[Ladder]', error.message);
        schedule(defaults.pairingIntervalSeconds);
    });
}

/**
 * The standings over the games of one game version: every bot that played, the best score rate first.
 * Paired double-header games count only once both legs finish validly without cancellation or KI replacement.
 */
function standingsOf(field) {
    const scores = new Map();
    const pairs = new Map();
    for (const game of field) for (const { userId, name } of game.seats) {
        if (!userId) continue;
        if (!scores.has(userId)) scores.set(userId, { name, games: 0, wins: 0, draws: 0 });
    }
    for (const game of field) {
        const pair = pairOf(game);
        if (pair) {
            if (!pairs.has(pair.pairId)) pairs.set(pair.pairId, {});
            pairs.get(pair.pairId)[pair.leg] = game;
            continue;
        }
        if (!counted(game)) continue;
        for (const { userId, name, replaced } of game.seats) {
            if (!userId) continue;
            const score = scores.get(userId);
            score.games++;
            if (replaced) continue;             // the KI finished the game for this bot: a loss, whatever the KI made of it
            const { draw, win } = outcome(game.result.winners, name);
            if (draw) score.draws++;
            else if (win) score.wins++;
        }
    }
    for (const { 1: leg1, 2: leg2 } of pairs.values()) {
        if (!isValidPair(leg1, leg2)) continue;
        const users = (leg1.seats || []).filter(s => s.userId);
        if (users.length !== 2) continue;
        const totals = users.map(seat => ({
            userId: seat.userId,
            points: pointsOf(leg1.result.winners, seat.name) + pointsOf(leg2.result.winners, seat.name),
        }));
        const [p0, p1] = totals;
        const s0 = scores.get(p0.userId), s1 = scores.get(p1.userId);
        s0.games++;
        s1.games++;
        if (p0.points === p1.points) {
            s0.draws++;
            s1.draws++;
        } else if (p0.points > p1.points) {
            s0.wins++;
        } else {
            s1.wins++;
        }
    }
    return rank([...scores.values()]);
}

/** One winner wins, more than one is a draw (for the bots that played to the end). */
const outcome = (winners, name) => ({ draw: winners.length !== 1, win: winners.length === 1 && winners.includes(name) });

/** Score rate, the best first; a bot without a counted game has none and comes last. */
const rank = rows => rows.map(({ name, games, wins, draws }) => ({ name, games, wins, draws, score: games ? (wins + draws / 2) / games : null }))
    .sort((a, b) => (b.score ?? -1) - (a.score ?? -1) || b.games - a.games || a.name.localeCompare(b.name));

/** A new ladder game: its bots are listed in the standings of its game version (without a game yet). */
async function enter(g) {
    const seats = g.seats.filter(seat => seat.userId);
    if (!g.engine || !seats.length) return;
    await sequelize.query(`INSERT INTO arena_standings (version, "userId", name)
        SELECT :version, u, n FROM unnest(ARRAY[:ids]::uuid[], ARRAY[:names]::varchar[]) AS t(u, n) ON CONFLICT DO NOTHING`,
    { replacements: { version: g.engine, ids: seats.map(s => s.userId), names: seats.map(s => s.name || '') } });
    changed();
}

/**
 * A booked ladder game (async/service.js processResult, inside the booking's transaction – so it
 * is counted exactly once):
 * - Unpaired game: every bot of it one game more, a win or a draw unless the KI replaced it.
 * - Paired double-header game: wait until both legs are finished validly (no cancellation, no KI
 *   replacement) and then count the completed pair as one game in arena_standings.
 */
async function book(g, winners, transaction) {
    if (!g.engine) return;
    const pair = pairOf(g);
    if (pair) {
        if (pair.cancelled || g.status === 'cancelled' || g.seats.some(s => s.replaced)) return;
        const sibling = await AsyncGame.findOne({
            where: {
                arenaLadder: true,
                id: { [Op.ne]: g.id },
                [Op.and]: [sequelize.literal(`data->'config'->'arenaPair'->>'pairId' = ${sequelize.escape(pair.pairId)}`)],
            },
            attributes: ['id', 'status', 'data'],
            transaction,
        });
        if (!sibling) return;
        const sd = sibling.data || {};
        const siblingGame = { status: sibling.status, result: sd.result || null, config: sd.config || {}, seats: sd.seats || [] };
        const currentGame = { status: 'finished', result: { gameId: 'pending', winners }, config: g.config || {}, seats: g.seats || [] };
        const [leg1, leg2] = pair.leg === 1 ? [currentGame, siblingGame] : [siblingGame, currentGame];
        if (!isValidPair(leg1, leg2)) return;
        const users = g.seats.filter(s => s.userId);
        if (users.length !== 2) return;
        const p0 = pointsOf(leg1.result.winners, users[0].name) + pointsOf(leg2.result.winners, users[0].name);
        const p1 = pointsOf(leg1.result.winners, users[1].name) + pointsOf(leg2.result.winners, users[1].name);
        const outcomes = p0 === p1
            ? [{ win: 0, draw: 1 }, { win: 0, draw: 1 }]
            : p0 > p1
                ? [{ win: 1, draw: 0 }, { win: 0, draw: 0 }]
                : [{ win: 0, draw: 0 }, { win: 1, draw: 0 }];
        for (let i = 0; i < 2; i++) {
            const seat = users[i];
            await sequelize.query(`INSERT INTO arena_standings (version, "userId", name, games, wins, draws) VALUES (:version, :id, :name, 1, :win, :draw)
                ON CONFLICT (version, "userId") DO UPDATE SET games = arena_standings.games + 1,
                    wins = arena_standings.wins + EXCLUDED.wins, draws = arena_standings.draws + EXCLUDED.draws`,
            { replacements: { version: g.engine, id: seat.userId, name: seat.name || '', win: outcomes[i].win, draw: outcomes[i].draw }, transaction });
        }
        return;
    }
    for (const seat of g.seats) {
        if (!seat.userId) continue;
        const { draw, win } = seat.replaced ? {} : outcome(winners, seat.name);
        await sequelize.query(`INSERT INTO arena_standings (version, "userId", name, games, wins, draws) VALUES (:version, :id, :name, 1, :win, :draw)
            ON CONFLICT (version, "userId") DO UPDATE SET games = arena_standings.games + 1,
                wins = arena_standings.wins + EXCLUDED.wins, draws = arena_standings.draws + EXCLUDED.draws`,
        { replacements: { version: g.engine, id: seat.userId, name: seat.name || '', win: win ? 1 : 0, draw: draw ? 1 : 0 }, transaction });
    }
}

/** Start leg 2 of a double-header pair after leg 1 finishes validly (seats swapped, same pairSeed). */
async function startReturnLeg(leg1) {
    const pair = pairOf(leg1);
    if (!pair || pair.leg !== 1 || pair.cancelled || (leg1.seats || []).some(s => s.replaced)) return null;
    const existing = await AsyncGame.findOne({
        where: {
            arenaLadder: true,
            [Op.and]: [
                sequelize.literal(`data->'config'->'arenaPair'->>'pairId' = ${sequelize.escape(pair.pairId)}`),
                sequelize.literal(`(data->'config'->'arenaPair'->>'leg')::int = 2`),
            ],
        },
        attributes: ['id'],
    });
    if (existing) return existing.id;
    const [s0, s1] = leg1.seats || [];
    if (!s0?.userId || !s1?.userId) return null;
    const [u0, u1] = await Promise.all([User.findByPk(s0.userId), User.findByPk(s1.userId)]);
    if (!u0 || !u1) return null;
    const service = require('./service');
    const res = await service.createLadderGame(u0, u1, {
        ranked: !!leg1.config.ranked,
        turnDays: leg1.config.turnDays,
        pairId: pair.pairId,
        leg: 2,
        pairSeed: leg1.config.pairSeed,
        engine: leg1.engine || undefined,
    });
    if (res.error) console.error('[Ladder] Return leg:', res.error);
    else console.log(`[Ladder] ${u1.username} – ${u0.username}: game ${res.id} (double-header leg 2)`);
    return res.id || null;
}

/** Recover booked double-header openers whose return leg was never created (error or restart). */
async function recoverPendingReturnLegs() {
    const rows = await AsyncGame.findAll({
        where: {
            arenaLadder: true,
            status: 'finished',
            [Op.and]: [
                sequelize.literal("data->'result'->>'gameId' IS NOT NULL"),
                sequelize.literal("(data->'config'->'arenaPair'->>'leg')::int = 1"),
                sequelize.literal("COALESCE((data->'config'->'arenaPair'->>'cancelled')::boolean, false) = false"),
                sequelize.literal(`NOT EXISTS (
                    SELECT 1 FROM jsonb_array_elements(COALESCE(data->'seats', '[]'::jsonb)) AS s
                    WHERE COALESCE((s->>'replaced')::boolean, false)
                )`),
                sequelize.literal(`NOT EXISTS (
                    SELECT 1 FROM async_games leg2
                    WHERE leg2."arenaLadder" = true
                      AND leg2.data->'config'->'arenaPair'->>'pairId' = "AsyncGame".data->'config'->'arenaPair'->>'pairId'
                      AND (leg2.data->'config'->'arenaPair'->>'leg')::int = 2
                )`),
            ],
        },
        attributes: ['id', 'status', 'data'],
        order: [['createdAt', 'ASC'], ['id', 'ASC']],
    });
    const created = [];
    for (const row of rows) {
        const d = row.data || {};
        const leg1 = { id: row.id, status: row.status, engine: d.engine, config: d.config || {}, seats: d.seats || [], result: d.result || null };
        try {
            const id = await startReturnLeg(leg1);
            if (id) created.push(id);
        } catch (err) {
            console.error(`[Ladder] Recovery return leg for ${row.id} failed:`, err);
        }
    }
    return created;
}

/** Cancel any active sibling game(s) belonging to a double-header pair. */
async function cancelPair(pairId, reason) {
    if (!pairId) return;
    const rows = await AsyncGame.findAll({
        where: {
            arenaLadder: true,
            status: { [Op.notIn]: closedStatuses },
            [Op.and]: [sequelize.literal(`data->'config'->'arenaPair'->>'pairId' = ${sequelize.escape(String(pairId))}`)],
        },
        attributes: ['id'],
    });
    if (!rows.length) return;
    const service = require('./service');
    for (const row of rows) {
        await service.withGame(row.id, g => {
            if (closedStatuses.includes(g.status)) return;
            g.status = 'cancelled';
            g.cancelReason = reason || 'Doppelspiel abgebrochen.';
            if (g.config?.arenaPair) g.config.arenaPair.cancelled = true;
        });
    }
    changed();
}

/** The standings or the ladder games changed: the next report is read again. */
function changed() {
    reportCache = null;
}

const newestFirst = (a, b) => Number(b.slice(1)) - Number(a.slice(1));

async function buildReport(rules) {
    const [rows, games] = await Promise.all([
        sequelize.query('SELECT name, games, wins, draws FROM arena_standings WHERE version = :rules',
            { replacements: { rules }, type: sequelize.QueryTypes.SELECT }),
        settings().then(({ recentGamesLimit }) => latestGames(rules, recentGamesLimit)),
    ]);
    const publicGame = ({ id, status, round, ranked, turnDays, pair, result, seats }) => ({
        id, status, round, ranked, turnDays, pair: pair || null, names: (seats || []).map(seat => seat.name),
        winners: result?.winners || [], replay: result?.replay && result.gameId,
    });
    return { standings: rank(rows), games: games.map(publicGame) };
}

/** Standings and the latest games of a game version (the current one unless another has ladder games). */
async function report(requestedVersion) {
    if (!reportCache || Date.now() - reportCache.at > REPORT_CACHE_MS) {
        const at = Date.now();
        const rows = await sequelize.query('SELECT DISTINCT version FROM arena_standings', { type: sequelize.QueryTypes.SELECT });
        reportCache = { at, editions: [...new Set([version(), ...rows.map(r => r.version)])].sort(newestFirst), byVersion: new Map() };
    }
    const cache = reportCache;
    const rules = cache.editions.includes(requestedVersion) ? requestedVersion : version();
    if (!cache.byVersion.has(rules)) {
        const built = buildReport(rules);
        cache.byVersion.set(rules, built);
        built.catch(() => { if (cache.byVersion.get(rules) === built) cache.byVersion.delete(rules); });
    }
    const { standings, games } = await cache.byVersion.get(rules);
    return { version: rules, editions: cache.editions, standings, games };
}

module.exports = { settings, configure, status, seen, start, tick, report, enter, book, startReturnLeg, recoverPendingReturnLegs, cancelPair, changed, selectMatchups, standingsOf };
