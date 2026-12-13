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
    options: { ...T.DEFAULT_SCHEDULE_OPTIONS, kiOpponents: T.cloneKiOpponents() },
};

let timer = null;
let ticking = false;
let stopped = false;
let lastTickAt = null;

function eventKey(id) {
    return EVENT_PREFIX + id;
}

function normalizeScheduleOptions(options) {
    const merged = { ...T.DEFAULT_SCHEDULE_OPTIONS, ...(options || {}) };
    merged.kiOpponents = T.cloneKiOpponents(merged.kiOpponents);
    return merged;
}

async function readSchedule(transaction) {
    const row = await Setting.findByPk(SCHEDULE_KEY, { transaction });
    if (!row || !row.value) return { ...DEFAULT_SCHEDULE, options: normalizeScheduleOptions() };
    const parsed = JSON.parse(row.value);
    return {
        ...DEFAULT_SCHEDULE,
        ...parsed,
        options: normalizeScheduleOptions(parsed.options),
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
            options: normalizeScheduleOptions(current.options),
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
    const standings = T.calculateStandings(event.entrants || [], fixtures, event.entries || null);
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
    if (options && options.kiOpponents !== undefined) {
        const kiCheck = T.validateKiOpponents(options.kiOpponents);
        if (!kiCheck.ok) {
            throw new Error(kiCheck.error);
        }
    }
    return changeSchedule(schedule => {
        if (action === 'drain') {
            schedule.enabled = false;
            schedule.waiting = null;
        } else {
            const nextKi = options && options.kiOpponents !== undefined
                ? T.cloneKiOpponents(options.kiOpponents)
                : schedule.options.kiOpponents;
            schedule.options = {
                ...schedule.options,
                ...(options || {}),
                kiOpponents: nextKi,
            };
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
    const isNationsLeague = event.mode === 'nations-league';
    const selfPlay = Boolean(fixture.selfPlay || isNationsLeague || T.isSelfPlayFixture(fixture));
    const kiOpponents = event.kiOpponents ? T.cloneKiOpponents(event.kiOpponents) : null;
    const kiSeats = [];
    for (const [seat, name] of [[0, fixture.a], [1, fixture.b]]) {
        const kiLevel = T.parseKiIdentity(name);
        if (kiLevel) {
            kiSeats.push({
                seat,
                id: name,
                level: kiLevel,
                label: T.kiLabel(kiLevel),
                ranked: Boolean(kiOpponents && kiOpponents[kiLevel] && kiOpponents[kiLevel].ranked),
            });
        }
    }
    const base = {
        isPublic: true,
        isArenaTournament: true,
        isNationsLeague,
        selfPlay,
        arenaTournamentId: event.id,
        arenaFixtureId: fixture.id,
        arenaGameId: fixture.gameId,
        mapKey: event.mapKey || 'random',
        wonders: Boolean(event.wonders),
        expCivs: Boolean(event.expCivs),
        // Server-side enforcement: nations-league / self-play fixtures are always unranked,
        // and KI fixtures respect both tournament ranked and the KI level's ranked flag.
        ranked: selfPlay ? false : T.isFixtureRanked({
            tournamentRanked: Boolean(event.ranked),
            seatA: fixture.a,
            seatB: fixture.b,
            entryA: fixture.entryA,
            entryB: fixture.entryB,
            kiOpponents,
            mode: event.mode,
            selfPlay,
        }) && Boolean(fixture.ranked !== false),
        turnSeconds: event.turnSeconds,
        seed: fixture.seed,
        maxPlayers: 2,
        playerCount: 2,
        kiCount: kiSeats.length,
        playerBots: 'allow',
        allowedBotNames: isNationsLeague
            ? [event.botUsername].filter(Boolean)
            : [fixture.a, fixture.b].filter(name => !T.isKiIdentity(name)),
    };
    if (kiSeats.length) base.kiOpponents = kiSeats;
    if (fixture.pairId) base.pairId = fixture.pairId;
    if (fixture.dealId) base.dealId = fixture.dealId;
    if (fixture.botProfile || event.botProfile) base.botProfile = fixture.botProfile || event.botProfile;
    if (isNationsLeague) {
        base.tags = Array.isArray(event.tags) ? event.tags.slice() : ['tournament', 'nations-league', 'self-play'];
        if (fixture.entryA && fixture.entryB) {
            base.fixedSeats = [
                { seat: 0, ...fixture.entryA },
                { seat: 1, ...fixture.entryB },
            ];
        }
    }
    return base;
}

/**
 * Available civs from the loaded engine for the given config, or null if the engine
 * isn't loaded (in which case pure structural/wonders checks still run).
 */
function availableCivsForConfig(config) {
    try {
        if (typeof engine.ensureEngineLoaded === 'function' && !engine.ensureEngineLoaded()) return null;
        if (typeof engine.civsFor === 'function') {
            return engine.civsFor({ ...config, ranked: false });
        }
    } catch (_) { /* fall through to null */ }
    return null;
}

/**
 * Creates and activates an unranked nations-league event for a single opted-in bot.
 */
async function createNationsLeague(body, by) {
    const provisionalConfig = {
        mapKey: typeof body?.mapKey === 'string' && body.mapKey.trim() ? body.mapKey.trim() : 'random',
        wonders: Boolean(body?.wonders),
        expCivs: Boolean(body?.expCivs),
        ranked: false,
    };
    const availableCivs = availableCivsForConfig(provisionalConfig);
    if (!Array.isArray(availableCivs)) {
        return {
            ok: false,
            status: 503,
            error: 'Authoritative nation catalog is unavailable; cannot validate nations league.',
        };
    }
    const validated = T.validateNationsLeagueRequest(body, availableCivs);
    if (!validated.ok) return { ok: false, status: 400, error: validated.error };

    return changeSchedule(async (schedule, transaction) => {
        if (schedule.active) {
            return { ok: false, status: 409, error: `Another tournament is already active: ${schedule.active}` };
        }
        const bots = await optedInBots(transaction);
        const bot = bots.find(b =>
            (validated.botUserId && String(b.id) === String(validated.botUserId))
            || (validated.botUsername && b.username === validated.botUsername)
        );
        if (!bot) {
            return {
                ok: false,
                status: 404,
                error: 'Controlling bot is not opted in, banned, or not found.',
            };
        }

        let event;
        try {
            event = T.createNationsLeagueEvent({
                sequence: schedule.sequence,
                version: engine.version(),
                bot: { id: bot.id, username: bot.username },
                botProfile: validated.botProfile,
                roster: validated.roster,
                options: validated.options,
                availableCivs,
            });
        } catch (err) {
            return { ok: false, status: 400, error: err.message };
        }

        await saveEvent(event, transaction);
        schedule.sequence += 1;
        schedule.active = event.id;
        schedule.waiting = null;
        return { ok: true, status: 201, event };
    }, by);
}

/**
 * Resumes an unfinished nations-league event, rejecting if the immutable bot profile changed.
 */
async function resumeNationsLeague(eventId, botProfile, by) {
    return changeSchedule(async (schedule, transaction) => {
        const event = await loadEvent(eventId, transaction);
        if (!event || event.mode !== 'nations-league') {
            return { ok: false, status: 404, error: 'Nations league not found.' };
        }
        if (event.finishedAt) {
            return { ok: false, status: 409, error: 'Nations league is already finished.' };
        }
        const profileCheck = T.assertLeagueProfileUnchanged(event, botProfile);
        if (!profileCheck.ok) {
            return { ok: false, status: 409, error: profileCheck.error };
        }
        if (schedule.active && schedule.active !== event.id) {
            return { ok: false, status: 409, error: `Another tournament is already active: ${schedule.active}` };
        }
        schedule.active = event.id;
        schedule.waiting = null;
        return { ok: true, status: 200, event };
    }, by);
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

                    const isNationsLeague = event.mode === 'nations-league';
                    const maxConcurrent = event.maxConcurrent || T.DEFAULT_SCHEDULE_OPTIONS.maxConcurrent;
                    const { toLaunch, expiredSessionIds } = T.selectRunnableFixtures(
                        event.fixtures || [],
                        finishedSet,
                        sessionId => {
                            const s = sessions.getSession(sessionId);
                            return Boolean(s && s.status !== 'finished');
                        },
                        maxConcurrent,
                        { isNationsLeague }
                    );

                    const expiredSet = new Set(expiredSessionIds);
                    let dirty = false;
                    for (const f of event.fixtures || []) {
                        if (expiredSet.has(f.id) && f.sessionId) {
                            f.sessionId = null;
                            dirty = true;
                        }
                    }

                    if (finishedSet.size >= (event.fixtures || []).length) {
                        event.finishedAt = new Date().toISOString();
                        await saveEvent(event, transaction);
                        schedule.active = null;
                        schedule.waiting = null;
                    } else {
                        for (const f of toLaunch) {
                            const session = createFixtureSession(event, f);
                            if (session) {
                                f.sessionId = session.id;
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
            const enabledKi = T.enabledKiLevels(schedule.options.kiOpponents);
            if (bots.length === 0 || (bots.length + enabledKi.length) < 2) {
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
    createNationsLeague,
    resumeNationsLeague,
    status,
    listEvents,
    getEvent,
    optedInBots,
    lobbyConfigFor,
    tick,
    start,
    stop,
};
