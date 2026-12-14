/**
 * Server-side scheduler and durable storage for repeating live round-robin bot tournaments (#17).
 *
 * Uses the existing `settings` table (models/Setting.js, STRING(60) key limit):
 *   · `arena-live-schedule`   – schedule config & active tournament pointer
 *   · `arena-live-ev:<id>`    – stored tournament event record (entrants, fixtures, metadata)
 *
 * The scheduler creates server-owned live lobbies via sessions.createServerLobby() so opted-in
 * bots play through their normal clients and spectators can watch active games from Multiplayer
 * or fixture links. Results and replay links are read from the existing `games` and `replays` tables.
 */
const { Op } = require('sequelize');
const { Game, Replay, Setting, User, sequelize } = require('../models');
const engine = require('../engine-adapter');
const sessions = require('../sessions');
const BotFilter = require('./botfilter');
const { botBlockedReason } = require('./bots');
const { DELETED_NAME } = require('../async/logic');
const serverState = require('./serverState');
const T = require('./tournaments');

const SCHEDULE_KEY = 'arena-live-schedule';
const EVENT_PREFIX = 'arena-live-ev:';
const DEFAULT_TICK_MS = 15 * 1000;
const testTickMs = Number(process.env.ARENA_TOURNAMENT_TICK_MS);
const JOIN_DEADLINE_MS = Number(process.env.ARENA_JOIN_DEADLINE_MS) || 2 * 60 * 1000;
const DEFER_MS = Number(process.env.ARENA_DEFER_MS) || 60 * 1000;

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
let activeIo = null;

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
    const { count: total, rows: slice } = await Setting.findAndCountAll({
        where: { key: { [Op.startsWith]: EVENT_PREFIX } },
        order: [['createdAt', 'DESC']],
        limit: safeLimit,
        offset: safeOffset,
    });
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

function botIdFor(event, fixture, side) {
    const idField = side === 'a' ? fixture.aId : fixture.bId;
    if (idField) return idField;
    const name = side === 'a' ? fixture.a : fixture.b;
    const userIds = event && event.userIds;
    if (userIds && Object.prototype.hasOwnProperty.call(userIds, name)) return userIds[name];
    return null;
}

function lobbyConfigFor(event, fixture) {
    const allowedBotIds = [botIdFor(event, fixture, 'a'), botIdFor(event, fixture, 'b')].filter(Boolean);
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
        turnTime: event.turnSeconds,
        seed: fixture.seed,
        playerCount: 2,
        kiCount: 0,
        noKi: true,
        playerBots: true,
        playerBotLimit: 2,
        playerBotFilter: BotFilter.clean({ only: true, allow: allowedBotIds }),
    };
}

function maybeStartFixture(session) {
    if (!session || session.status !== 'lobby') return;
    if (session.players.length < 2 || !session.players.every(p => p.connected)) return;
    if (!activeIo) return;
    const game = require('../sockets/game');
    const err = game.startGame(activeIo, session);
    if (err) console.error(`[Tournaments] Start failed in ${session.id}:`, err);
}

function createFixtureSession(event, fixture) {
    const existing = sessions.findSessionByFixture(fixture.id);
    if (existing) {
        if (!existing.arena) {
            existing.arena = {
                tournamentId: event.id,
                fixtureId: fixture.id,
                onConnect: () => maybeStartFixture(existing),
            };
        }
        return { sessionId: existing.id, joinCode: existing.joinCode, password: existing.password };
    }
    const config = lobbyConfigFor(event, fixture);
    const created = sessions.createServerLobby(config, { joinDeadlineMs: JOIN_DEADLINE_MS });
    if (!created || typeof created === 'string') return null;
    const session = sessions.getSession(created.sessionId);
    if (session) {
        session.arena = {
            tournamentId: event.id,
            fixtureId: fixture.id,
            onConnect: () => maybeStartFixture(session),
        };
    }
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
                    const now = Date.now();
                    const gameIds = (event.fixtures || []).map(f => f.gameId).filter(Boolean);
                    const finishedGames = gameIds.length
                        ? await Game.findAll({ where: { id: gameIds }, attributes: ['id', 'version', 'participants'], transaction })
                        : [];
                    const finishedMap = new Map(finishedGames.map(g => [g.id, g]));

                    const busyBots = new Set();
                    let activeLive = 0;
                    let dirty = false;
                    let pendingBooking = 0;

                    for (const f of event.fixtures || []) {
                        if (finishedMap.has(f.gameId)) {
                            if (typeof f.score !== 'number') {
                                const [hydrated] = T.mergeLiveFixtures({ ...event, fixtures: [f] }, finishedMap, new Set(), new Map());
                                if (hydrated && hydrated.state === 'finished' && typeof hydrated.score === 'number') {
                                    f.score = hydrated.score;
                                    f.sessionId = null;
                                    dirty = true;
                                }
                            }
                            continue;
                        }
                        if (f.terminal) continue;
                        if (f.sessionId) {
                            const s = sessions.getSession(f.sessionId) || sessions.findSessionByFixture(f.id);
                            if (s && (s.status !== 'finished' || s.resultState === 'pending')) {
                                f.sessionId = s.id;
                                busyBots.add(f.a);
                                busyBots.add(f.b);
                                activeLive += 1;
                                continue;
                            }
                            if (s && s.status === 'finished' && s.resultState === 'booked') {
                                busyBots.add(f.a);
                                busyBots.add(f.b);
                                activeLive += 1;
                                pendingBooking += 1;
                                continue;
                            }
                            f.sessionId = null;
                            f.attempts = (f.attempts || 0) + 1;
                            f.notBefore = now + DEFER_MS;
                            dirty = true;
                        }
                    }

                    const eligibleBots = await optedInBots(transaction);
                    const eligibleIds = new Set(eligibleBots.map(b => b.id));
                    const maxConcurrent = event.maxConcurrent || T.DEFAULT_SCHEDULE_OPTIONS.maxConcurrent;

                    for (const f of event.fixtures || []) {
                        if (finishedMap.has(f.gameId) || f.terminal || f.sessionId) continue;
                        if (activeLive >= maxConcurrent) break;
                        if (f.notBefore && f.notBefore > now) continue;
                        if (busyBots.has(f.a) || busyBots.has(f.b)) continue;

                        const existing = sessions.findSessionByFixture(f.id);
                        if (existing) {
                            f.sessionId = existing.id;
                            busyBots.add(f.a);
                            busyBots.add(f.b);
                            activeLive += 1;
                            dirty = true;
                            continue;
                        }

                        const idA = botIdFor(event, f, 'a');
                        const idB = botIdFor(event, f, 'b');
                        if ((idA && !eligibleIds.has(idA)) || (idB && !eligibleIds.has(idB))) {
                            f.terminal = 'skipped';
                            f.reason = 'entrant_unavailable';
                            f.sessionId = null;
                            dirty = true;
                            continue;
                        }

                        const session = createFixtureSession(event, f);
                        if (session) {
                            f.sessionId = session.sessionId;
                            busyBots.add(f.a);
                            busyBots.add(f.b);
                            activeLive += 1;
                            dirty = true;
                        }
                    }

                    const doneCount = (event.fixtures || []).filter(f => finishedMap.has(f.gameId) || Boolean(f.terminal)).length;
                    if (doneCount >= (event.fixtures || []).length && pendingBooking === 0) {
                        event.finishedAt = new Date().toISOString();
                        await saveEvent(event, transaction);
                        schedule.active = null;
                        schedule.waiting = null;
                    } else {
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

/**
 * Anonymizes a deleted account inside stored tournament archive records while keeping
 * persisted fixture scores intact so standings stay accurate.
 */
async function removeUser(userId, transaction) {
    if (!userId) return;
    const rows = await Setting.findAll({
        where: { key: { [Op.startsWith]: EVENT_PREFIX } },
        transaction,
    });
    for (const row of rows) {
        if (!row.value) continue;
        const event = JSON.parse(row.value);
        const userIds = event.userIds || {};
        const oldNames = new Set();
        for (const [name, id] of Object.entries(userIds)) {
            if (id === userId) oldNames.add(name);
        }
        const fixtureMatch = (event.fixtures || []).some(f => f.aId === userId || f.bId === userId);
        if (oldNames.size === 0 && !fixtureMatch) continue;

        const existingEntrants = new Set(event.entrants || []);
        let anonName = DELETED_NAME;
        let suffix = 2;
        while (existingEntrants.has(anonName)) {
            anonName = `${DELETED_NAME} ${suffix++}`;
        }

        event.entrants = (event.entrants || []).map(n => (oldNames.has(n) ? anonName : n));
        const nextUserIds = Object.create(null);
        for (const [name, id] of Object.entries(userIds)) {
            if (!oldNames.has(name) && id !== userId) nextUserIds[name] = id;
        }
        event.userIds = nextUserIds;

        for (const f of event.fixtures || []) {
            if (f.aId === userId || oldNames.has(f.a)) {
                f.a = anonName;
                delete f.aId;
            }
            if (f.bId === userId || oldNames.has(f.b)) {
                f.b = anonName;
                delete f.bId;
            }
        }
        await saveEvent(event, transaction);
    }
}

function setIo(io) {
    activeIo = io || null;
}

function start(intervalMs, io) {
    if (io) activeIo = io;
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
    removeUser,
    setIo,
    tick,
    start,
    stop,
};
