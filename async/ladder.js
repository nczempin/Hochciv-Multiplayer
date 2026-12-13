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
 *                            placement, recentGamesLimit, playerCount, maxActivePerBot }
 */
const { Op } = require('sequelize');
const appConfig = require('../config');
const { AsyncGame, Setting, User, sequelize } = require('../models');
const { version } = require('../engine-adapter');
const { botBlockedReason } = require('../utils/bots');
const serverState = require('../utils/serverState');
const { fail } = require('../utils/errors');

const key = 'arena-correspondence-ladder';
const PLAYER_COUNTS = [2, 3, 4];
const defaults = { enabled: false, turnDays: 3, avoidRematches: true, sameOwnerRanked: false,
    pairingIntervalSeconds: 15, placement: 'leaderboard', recentGamesLimit: 30,
    playerCount: 2, maxActivePerBot: 1 };
const maxActiveCeiling = () => require('./service').MAX_ACTIVE_PER_USER;
const effectiveMaxActive = (bot, maxActive = 1, ceiling = maxActiveCeiling()) =>
    Math.max(0, Math.min(bot.maxActive ?? maxActive, maxActive, ceiling));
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
    const { enabled, turnDays, avoidRematches, sameOwnerRanked, pairingIntervalSeconds, placement,
        recentGamesLimit, playerCount, maxActivePerBot } = body || {};
    const ceiling = maxActiveCeiling();
    if (!TURN_DAYS.includes(turnDays) || [enabled, avoidRematches, sameOwnerRanked].some(v => typeof v !== 'boolean')
        || (pairingIntervalSeconds !== undefined && (!Number.isInteger(pairingIntervalSeconds)
            || pairingIntervalSeconds < 5 || pairingIntervalSeconds > 300))
        || (placement !== undefined && !['leaderboard', 'main-menu'].includes(placement))
        || (recentGamesLimit !== undefined && (!Number.isSafeInteger(recentGamesLimit) || recentGamesLimit < 1))
        || (playerCount !== undefined && !PLAYER_COUNTS.includes(playerCount))
        || (maxActivePerBot !== undefined && (!Number.isInteger(maxActivePerBot) || maxActivePerBot < 1 || maxActivePerBot > ceiling))) {
        return fail('invalid_value');
    }
    const saved = await settings();
    const options = { enabled, turnDays, avoidRematches, sameOwnerRanked,
        pairingIntervalSeconds: pairingIntervalSeconds ?? saved.pairingIntervalSeconds,
        placement: placement ?? saved.placement,
        recentGamesLimit: recentGamesLimit ?? saved.recentGamesLimit,
        playerCount: playerCount ?? saved.playerCount,
        maxActivePerBot: maxActivePerBot ?? saved.maxActivePerBot };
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
        attributes: ['status', 'participantIds', [sequelize.literal("jsonb_build_object('gameId', data->'result'->'gameId')"), 'result']],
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
            [sequelize.literal("data->'result'"), 'result'],
            [sequelize.literal("data->'seats'"), 'seats']],
        order: [['createdAt', 'DESC'], ['id', 'DESC']], limit, raw: true,
    });
}

function activeLadderGames() {
    return AsyncGame.findAll({
        where: { arenaLadder: true, status: { [Op.notIn]: closedStatuses } },
        attributes: ['status', 'participantIds'],
        raw: true,
    });
}

function presentBotIds() {
    const now = Date.now();
    for (const [id, lastSeen] of presence) if (now - lastSeen > readyForMs) presence.delete(id);
    return [...presence.keys()];
}

async function availableBots(ids, ladderActive, maxActivePerBot = defaults.maxActivePerBot) {
    if (!ids.length) return { ready: [], accountRemaining: new Map() };
    const service = require('./service');
    const [bots, active] = await Promise.all([
        User.findAll({ where: { ...enrolled, id: ids, isActive: true } }),
        AsyncGame.findAll({ where: { status: service.ACTIVE, participantIds: { [Op.overlap]: ids } },
            attributes: ['participantIds'], raw: true }),
    ]);
    const ladderCount = new Map();
    for (const game of ladderActive) for (const id of game.participantIds) ladderCount.set(id, (ladderCount.get(id) || 0) + 1);
    const total = new Map();
    for (const game of active) for (const id of game.participantIds) total.set(id, (total.get(id) || 0) + 1);
    const owners = await User.findAll({ where: { id: bots.map(bot => bot.ownerId).filter(Boolean) } });
    const byId = new Map(owners.map(owner => [owner.id, owner]));
    const accountRemaining = new Map();
    const ready = bots.filter(bot => {
        const cap = effectiveMaxActive(bot, maxActivePerBot, service.MAX_ACTIVE_PER_USER);
        const free = Math.max(0, service.MAX_ACTIVE_PER_USER - (total.get(bot.id) || 0));
        accountRemaining.set(bot.id, free);
        return (ladderCount.get(bot.id) || 0) < cap
            && free > 0
            && !botBlockedReason(bot, byId.get(bot.ownerId));
    });
    return { ready, accountRemaining };
}

async function status() {
    const [optedIn, active, options] = await Promise.all([User.count({ where: enrolled }), activeLadderGames(), settings()]);
    const { ready } = await availableBots(presentBotIds(), active, options.maxActivePerBot);
    return { optedIn, available: ready.length, activeGames: active.length, lastCheckAt };
}

const counted = game => game.status === 'finished' && !!game.result?.gameId;       // booked (async/service.js processResult)
const isActiveGame = game => !!game.status && !closedStatuses.includes(game.status);
const opponentKey = (a, b) => [a, b].sort().join('/');

/**
 * Who plays whom next: forms pods of `playerCount` (2, 3, or 4) distinct bots, with bots that have
 * the fewest counted games first. Each seat is filled by the candidate that has met the current
 * pod members least often (then fewest games, then closest average MMR). With avoidRematches no
 * bot meets someone from its last counted game or an active game right away. Each bot is capped by
 * `min(bot.maxActive ?? maxActive, maxActive, MAX_ACTIVE_PER_USER)` minus its active games in `games`,
 * and further capped by `accountRemaining` when provided (remaining account-wide active-game slots).
 */
function selectMatchups(bots, games, avoidRematches, playerCount = 2, maxActive = 1, accountRemaining = null) {
    const size = PLAYER_COUNTS.includes(playerCount) ? playerCount : 2;
    const ceiling = maxActiveCeiling();
    const past = new Map(), last = new Map(), count = new Map(), active = new Map(), activePairs = new Set();
    for (const game of games) {
        const pids = game.participantIds || [];
        if (isActiveGame(game)) {
            for (const id of pids) active.set(id, (active.get(id) || 0) + 1);
            for (let i = 0; i < pids.length; i++) {
                for (let j = i + 1; j < pids.length; j++) {
                    activePairs.add(opponentKey(pids[i], pids[j]));
                }
            }
            continue;
        }
        if (!counted(game)) continue;
        const pidSet = new Set(pids);
        for (const id of pids) {
            count.set(id, (count.get(id) || 0) + 1);
            const opps = new Set(pidSet);
            opps.delete(id);
            last.set(id, opps);
        }
        for (let i = 0; i < pids.length; i++) {
            for (let j = i + 1; j < pids.length; j++) {
                const k = opponentKey(pids[i], pids[j]);
                past.set(k, (past.get(k) || 0) + 1);
            }
        }
    }
    const remaining = new Map();
    const assigned = new Map();
    for (const bot of bots) {
        const cap = effectiveMaxActive(bot, maxActive, ceiling);
        const ladderLeft = Math.max(0, cap - (active.get(bot.id) || 0));
        const accountLeft = accountRemaining && accountRemaining.has(bot.id)
            ? Math.max(0, accountRemaining.get(bot.id))
            : Infinity;
        remaining.set(bot.id, Math.min(ladderLeft, accountLeft));
        assigned.set(bot.id, 0);
    }
    const isRematch = (xId, yId) => avoidRematches
        && (activePairs.has(opponentKey(xId, yId)) || (!!last.get(xId)?.has(yId) && !!last.get(yId)?.has(xId)));
    const totalGames = bot => (count.get(bot.id) || 0) + (assigned.get(bot.id) || 0);
    const matches = [];
    const exhausted = new Set();
    while (true) {
        const eligible = bots.filter(bot => (remaining.get(bot.id) || 0) > 0);
        if (eligible.length < size) break;
        const seeds = eligible.filter(bot => !exhausted.has(bot.id))
            .sort((a, b) => totalGames(a) - totalGames(b));
        if (!seeds.length) break;
        const a = seeds[0];
        const pod = [a];
        while (pod.length < size) {
            const podIds = new Set(pod.map(m => m.id));
            const choices = eligible.filter(c => !podIds.has(c.id) && pod.every(m => !isRematch(m.id, c.id)));
            if (!choices.length) break;
            const pastWithPod = c => pod.reduce((sum, m) => sum + (past.get(opponentKey(m.id, c.id)) || 0), 0);
            const mmrDist = c => pod.reduce((sum, m) => sum + Math.abs(m.mmr - c.mmr), 0) / pod.length;
            choices.sort((b, c) => pastWithPod(b) - pastWithPod(c)
                || totalGames(b) - totalGames(c)
                || mmrDist(b) - mmrDist(c));
            pod.push(choices[0]);
        }
        if (pod.length < size) {
            exhausted.add(a.id);
            continue;
        }
        const podIdSet = new Set(pod.map(m => m.id));
        for (const m of pod) {
            remaining.set(m.id, (remaining.get(m.id) || 0) - 1);
            assigned.set(m.id, (assigned.get(m.id) || 0) + 1);
            const opps = new Set(podIdSet);
            opps.delete(m.id);
            last.set(m.id, opps);
        }
        for (let i = 0; i < pod.length; i++) {
            for (let j = i + 1; j < pod.length; j++) {
                const k = opponentKey(pod[i].id, pod[j].id);
                past.set(k, (past.get(k) || 0) + 1);
                activePairs.add(k);
            }
        }
        matches.push(pod);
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
        const ids = presentBotIds();
        if (ids.length < options.playerCount) return;
        const active = await activeLadderGames();
        const { ready, accountRemaining } = await availableBots(ids, active, options.maxActivePerBot);
        if (ready.length < options.playerCount) return;
        const service = require('./service');
        const rules = version();              // ladder games are played with the current game version
        const history = [...active, ...await bookedGames(rules)];
        for (const pod of selectMatchups(ready, history, options.avoidRematches, options.playerCount, options.maxActivePerBot, accountRemaining)) {
            const owners = new Set(pod.map(bot => bot.ownerId));
            const ranked = pod.length <= appConfig.MAX_RANKED_EMPIRES && (owners.size > 1 || options.sameOwnerRanked);
            const result = await service.createLadderGame(pod, { ranked, turnDays: options.turnDays });
            if (result.error) console.error('[Ladder]', result.error);
            else console.log(`[Ladder] ${pod.map(bot => bot.username).join(' – ')}: game ${result.id}`);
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

/** The standings over the games of one game version: every bot that played, the best score rate first. */
function standingsOf(field) {
    const scores = new Map();
    for (const game of field) for (const { userId, name } of game.seats) {
        if (!userId) continue;
        if (!scores.has(userId)) scores.set(userId, { name, games: 0, wins: 0, draws: 0 });
    }
    for (const game of field.filter(counted)) for (const { userId, name, replaced } of game.seats) {
        if (!userId) continue;
        const score = scores.get(userId);
        score.games++;
        if (replaced) continue;             // the KI finished the game for this bot: a loss, whatever the KI made of it
        const { draw, win } = outcome(game.result.winners, name);
        if (draw) score.draws++;
        else if (win) score.wins++;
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
 * is counted exactly once): every bot of it one game more, a win or a draw unless the KI replaced it.
 */
async function book(g, winners, transaction) {
    if (!g.engine) return;
    for (const seat of g.seats) {
        if (!seat.userId) continue;
        const { draw, win } = seat.replaced ? {} : outcome(winners, seat.name);
        await sequelize.query(`INSERT INTO arena_standings (version, "userId", name, games, wins, draws) VALUES (:version, :id, :name, 1, :win, :draw)
            ON CONFLICT (version, "userId") DO UPDATE SET games = arena_standings.games + 1,
                wins = arena_standings.wins + EXCLUDED.wins, draws = arena_standings.draws + EXCLUDED.draws`,
        { replacements: { version: g.engine, id: seat.userId, name: seat.name || '', win: win ? 1 : 0, draw: draw ? 1 : 0 }, transaction });
    }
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
    const publicGame = ({ id, status, round, ranked, turnDays, result, seats }) => ({
        id, status, round, ranked, turnDays, names: (seats || []).map(seat => seat.name),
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

module.exports = { settings, configure, status, seen, start, tick, report, enter, book, changed, selectMatchups, standingsOf };
