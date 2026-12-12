/**
 * Server-side scheduler and durable storage for repeating live round-robin bot tournaments (#17).
 *
 * Uses the existing `settings` table (models/Setting.js, STRING(60) key limit):
 *   · `arena-live-schedule`   – schedule config & active tournament pointer
 *   · `arena-live-ev:<id>`    – stored tournament event record (entrants, fixtures, metadata)
 *
 * The scheduler creates ordinary live sessions via sessions.createSession() so opted-in bots
 * play through their normal clients and spectators can watch from Multiplayer or fixture links.
 * Results and replay links are read from the existing `games` and `replays` tables.
 */
const { Op } = require('sequelize');
const { Game, Replay, Setting, User, sequelize } = require('../models');
const engine = require('../engine-adapter');
const sessions = require('../sessions');
const { botBlockedReason } = require('./bots');
const serverState = require('./serverState');
const T = require('./tournaments');

const SCHEDULE_KEY = 'arena-live-schedule';
const EVENT_PREFIX = 'arena-live-ev:';
const DEFAULT_TICK_MS = 15 * 1000;
const testTickMs = Number(process.env.ARENA_TOURNAMENT_TICK_MS);

const DEFAULT_SCHEDULE = {
    enabled: false,
    active: null,
    sequence: 1,
    waiting: null,
    options: { ...T.DEFAULT_SCHEDULE_OPTIONS },
};

let timer = null;
let ticking = false;
let stopped = false;
let lastTickAt = null;

function eventKey(id) {
    return EVENT_PREFIX + id;
}

async function readSchedule(transaction) {
    const row = await Setting.findByPk(SCHEDULE_KEY, { transaction });
    if (!row || !row.value) return { ...DEFAULT_SCHEDULE, options: { ...T.DEFAULT_SCHEDULE_OPTIONS } };
    const parsed = JSON.parse(row.value);
    return {
        ...DEFAULT_SCHEDULE,
        ...parsed,
        options: { ...T.DEFAULT_SCHEDULE_OPTIONS, ...(parsed.options || {}) },
    };
}

async function changeSchedule(update, by) {
    await Setting.findOrCreate({
        where: { key: SCHEDULE_KEY },
        defaults: { value: JSON.stringify(DEFAULT_SCHEDULE), updatedBy: by || null },
    });
    return sequelize.transaction(async transaction => {
        const row = await Setting.findByPk(SCHEDULE_KEY, { transaction, lock: transaction.LOCK.UPDATE });
        const current = row.value ? JSON.parse(row.value) : { ...DEFAULT_SCHEDULE };
        const schedule = {
            ...DEFAULT_SCHEDULE,
            ...current,
            options: { ...T.DEFAULT_SCHEDULE_OPTIONS, ...(current.options || {}) },
        };
        const result = await update(schedule, transaction);
        await row.update({ value: JSON.stringify(schedule), updatedBy: by || row.updatedBy }, { transaction });
        return result;
    });
}

async function optedInBots(transaction) {
    const bots = await User.findAll({
        where: { accountType: 'bot', arenaOptIn: true, isBanned: false },
        order: [['username', 'ASC']],
        transaction,
    });
    if (bots.length === 0) return [];
    const ownerIds = [...new Set(bots.map(b => b.ownerId).filter(Boolean))];
    const owners = ownerIds.length
        ? await User.findAll({ where: { id: ownerIds }, transaction })
        : [];
    const ownerById = new Map(owners.map(o => [o.id, o]));
    return bots.filter(bot => !botBlockedReason(bot, ownerById.get(bot.ownerId)));
}

async function loadEvent(id, transaction) {
    const row = await Setting.findByPk(eventKey(id), { transaction });
    if (!row || !row.value) return null;
    return JSON.parse(row.value);
}

async function saveEvent(event, transaction) {
    await Setting.upsert({ key: eventKey(event.id), value: JSON.stringify(event) }, { transaction });
}

async function hydrateEvent(event) {
    const gameIds = (event.fixtures || []).map(f => f.gameId).filter(Boolean);
    const [games, replays] = gameIds.length
        ? await Promise.all([
            Game.findAll({ where: { id: gameIds }, attributes: ['id', 'version', 'participants'] }),
            Replay.findAll({ where: { gameId: gameIds }, attributes: ['gameId'] }),
        ])
        : [[], []];

    const gamesById = new Map(games.map(g => [g.id, g]));
    const replayIds = new Set(replays.map(r => r.gameId));
    const liveBySessionId = new Map();
    for (const f of event.fixtures || []) {
        if (!f.sessionId || gamesById.has(f.gameId)) continue;
        const s = sessions.getSession(f.sessionId);
        if (s && s.status !== 'finished') {
            liveBySessionId.set(f.sessionId, s);
        }
    }

    const fixtures = T.mergeLiveFixtures(event, gamesById, replayIds, liveBySessionId);
    const standings = T.calculateStandings(event.entrants || [], fixtures);
    const orderedNames = standings.map(s => s.name);
    const crossTable = T.buildCrossTable(orderedNames, fixtures);
    const summary = T.summarizeEvent(event, fixtures);

    return {
        ...summary,
        mapKey: event.mapKey,
        wonders: event.wonders,
        expCivs: event.expCivs,
        fixtures,
        standings,
        crossTable,
    };
}

/**
 * Organizer control: start, save, or drain the repeating schedule.
 */
async function configure(action, options, by) {
    return changeSchedule(schedule => {
        if (action === 'drain') {
            schedule.enabled = false;
            schedule.waiting = null;
        } else {
            schedule.options = { ...schedule.options, ...options };
            if (action === 'start') {
                schedule.enabled = true;
                schedule.waiting = null;
            }
        }
        return schedule;
    }, by);
}

async function status() {
    const schedule = await readSchedule();
    const activeEvent = schedule.active ? await loadEvent(schedule.active) : null;
    const active = activeEvent ? await hydrateEvent(activeEvent) : null;
    return {
        enabled: schedule.enabled,
        waiting: schedule.waiting,
        options: schedule.options,
        sequence: schedule.sequence,
        lastTickAt,
        active: active ? {
            id: active.id,
            name: active.name,
            date: active.date,
            version: active.version,
            startedAt: active.startedAt,
            turnSeconds: active.turnSeconds,
            ranked: active.ranked,
            maxConcurrent: active.maxConcurrent,
            entrants: active.entrants,
            games: active.games,
            finished: active.finished,
            live: active.live,
            playing: active.playing,
        } : null,
    };
}

async function listEvents({ limit = 5, offset = 0 } = {}) {
    const safeLimit = Math.min(Math.max(Number(limit) || 5, 1), 100);
    const safeOffset = Math.max(Number(offset) || 0, 0);
    const rows = await Setting.findAll({
        where: { key: { [Op.startsWith]: EVENT_PREFIX } },
        order: [['createdAt', 'DESC']],
    });
    const total = rows.length;
    const slice = rows.slice(safeOffset, safeOffset + safeLimit);
    const events = [];
    for (const row of slice) {
        const parsed = JSON.parse(row.value);
        events.push(await hydrateEvent(parsed));
    }
    return {
        total,
        limit: safeLimit,
        offset: safeOffset,
        tournaments: events.map(({ fixtures, crossTable, ...summary }) => summary),
    };
}

async function getEvent(id) {
    const event = await loadEvent(id);
    if (!event) return null;
    return hydrateEvent(event);
}

function lobbyConfigFor(event, fixture) {
    return {
        isPublic: true,
        isArenaTournament: true,
        arenaTournamentId: event.id,
        arenaFixtureId: fixture.id,
        arenaGameId: fixture.gameId,
        mapKey: event.mapKey || 'random',
        wonders: Boolean(event.wonders),
        expCivs: Boolean(event.expCivs),
        ranked: Boolean(fixture.ranked),
        turnSeconds: event.turnSeconds,
        seed: fixture.seed,
        maxPlayers: 2,
        playerBots: 'allow',
        allowedBotNames: [fixture.a, fixture.b],
    };
}

function createFixtureSession(event, fixture) {
    const config = lobbyConfigFor(event, fixture);
    const hostInfo = {
        clientId: `arena-scheduler-${event.id}-${fixture.id}`,
        name: 'Bot Arena',
        isScheduler: true,
    };
    const created = sessions.createSession(config, hostInfo);
    if (!created || typeof created === 'string') return null;
    return created;
}

/**
 * Single tick of the repeating tournament scheduler.
 * - Monitors the active tournament for completed games.
 * - Finalizes completed tournaments and starts the next round-robin when enabled.
 * - Opens live sessions for scheduled fixtures whose bots are not busy.
 */
async function tick() {
    if (ticking || stopped || serverState.state.maintenanceMode) return;
    ticking = true;
    lastTickAt = new Date().toISOString();
    try {
        await changeSchedule(async (schedule, transaction) => {
            if (schedule.active) {
                const event = await loadEvent(schedule.active, transaction);
                if (!event) {
                    schedule.active = null;
                } else {
                    const gameIds = (event.fixtures || []).map(f => f.gameId).filter(Boolean);
                    const finishedGames = gameIds.length
                        ? await Game.findAll({ where: { id: gameIds }, attributes: ['id'], transaction })
                        : [];
                    const finishedSet = new Set(finishedGames.map(g => g.id));

                    const busyBots = new Set();
                    let activeLive = 0;
                    for (const f of event.fixtures || []) {
                        if (finishedSet.has(f.gameId)) continue;
                        if (f.sessionId) {
                            const s = sessions.getSession(f.sessionId);
                            if (s && s.status !== 'finished') {
                                busyBots.add(f.a);
                                busyBots.add(f.b);
                                activeLive += 1;
                                continue;
                            }
                            f.sessionId = null;
                        }
                    }

                    if (finishedSet.size >= (event.fixtures || []).length) {
                        event.finishedAt = new Date().toISOString();
                        await saveEvent(event, transaction);
                        schedule.active = null;
                        schedule.waiting = null;
                    } else {
                        const maxConcurrent = event.maxConcurrent || T.DEFAULT_SCHEDULE_OPTIONS.maxConcurrent;
                        let dirty = false;
                        for (const f of event.fixtures || []) {
                            if (activeLive >= maxConcurrent) break;
                            if (finishedSet.has(f.gameId) || f.sessionId) continue;
                            if (busyBots.has(f.a) || busyBots.has(f.b)) continue;
                            const session = createFixtureSession(event, f);
                            if (session) {
                                f.sessionId = session.id;
                                busyBots.add(f.a);
                                busyBots.add(f.b);
                                activeLive += 1;
                                dirty = true;
                            }
                        }
                        if (dirty) await saveEvent(event, transaction);
                        return;
                    }
                }
            }

            if (!schedule.enabled) {
                schedule.waiting = null;
                return;
            }

            const bots = await optedInBots(transaction);
            if (bots.length < 2) {
                schedule.waiting = 'bots';
                return;
            }

            const event = T.createTournamentEvent({
                sequence: schedule.sequence,
                version: engine.version(),
                options: schedule.options,
                bots,
            });
            await saveEvent(event, transaction);
            schedule.sequence += 1;
            schedule.active = event.id;
            schedule.waiting = null;
        });
    } catch (err) {
        console.error('[Tournaments] tick error:', err);
    } finally {
        ticking = false;
    }
}

function start(intervalMs) {
    if (timer) return;
    stopped = false;
    const ms = intervalMs || (testTickMs > 0 ? testTickMs : DEFAULT_TICK_MS);
    timer = setInterval(() => { tick(); }, ms);
    if (typeof timer.unref === 'function') timer.unref();
}

function stop() {
    stopped = true;
    if (timer) {
        clearInterval(timer);
        timer = null;
    }
}

module.exports = {
    SCHEDULE_KEY,
    EVENT_PREFIX,
    DEFAULT_SCHEDULE,
    configure,
    status,
    listEvents,
    getEvent,
    optedInBots,
    lobbyConfigFor,
    tick,
    start,
    stop,
};
