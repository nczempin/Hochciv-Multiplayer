/**
 * Challenges made by players (#144). A challenge is a situation from a replay turn – any finished
 * match with a replay – with a goal (game-core/scenario.js: win, win within N rounds, survive N
 * rounds, reach X points within N rounds): the challenger plays one empire, the KI all others on
 * the level the author picked. An attempt is a Korrespondenzspiel that starts in the middle of the game
 * (async/service.js fromScenario, `config.scenario`), played on the server like every other.
 *
 * Every account can make challenges (MAX_SCENARIOS each) and publish them: publishing gives a
 * 6-character code, as maps get one (maps/service.js); with it anybody finds the challenge.
 * Unpublished ones only their author sees.
 *
 * Browser (browse): every published challenge – sorted by favourites, newest or most played,
 * searchable by name and author, filtered by goal. Logged-in players mark favourites
 * (ScenarioFavorite, counted in Scenario.favorites) and report challenges (utils/reports.js, kind
 * 'scenario'); an admin takes one out of the browser by unpublishing it (adminUnpublish).
 *
 * Editor: before saving, the author may change the turn – cities, armies, technologies and the
 * stock of the empire whose turn it is (client/scenario-edit.js, shared with the browser). The
 * client sends the changes, never a state; create() applies them with the replay's engine.
 *
 * Fair play: the state is cleaned (names, log and dice gone), and every attempt gets the same
 * fixed dice (the challenge's secret `seed`, S.fixedDice) – which techs become available and the
 * event of every round fall the same however it is played; battles still depend on the play.
 *
 * Attempts: as many as a player likes, one running per challenge – starting again resigns the
 * running one. Each challenge has its leaderboard: each player's best attempt, best first – a
 * reached goal, then fewer rounds, then more points, then who finished first. Resigning or a KI
 * takeover is a loss.
 *
 * Results: models/ScenarioResult.js. The game counts like any unranked Korrespondenzspiel (history,
 * statistics, badges); it changes no MMR.
 */
const crypto = require('crypto');
const { Op, UniqueConstraintError } = require('sequelize');
const { sequelize, Scenario, ScenarioResult, ScenarioFavorite, User, Replay: ReplayRow } = require('../models');
const engine = require('../engine-adapter');
const Replay = require('./replay');
const Goal = require('../game-core/scenario');
const Edit = require('../client/scenario-edit');
const profanity = require('./profanity');
const terms = require('./terms');
const { fail } = require('./errors');

const MAX_SCENARIOS = 30;
const NAME_MAX = 40;
const DESCRIPTION_MAX = 300;
const BOARD_SIZE = 20;
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const CODE_LENGTH = 6;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const newCode = () => Array.from(crypto.randomBytes(CODE_LENGTH), b => CODE_CHARS[b % CODE_CHARS.length]).join('');
/** A code as typed: case, spaces and dashes don't matter. null if it can't be one. */
function normalizeCode(code) {
    const c = String(code == null ? '' : code).toUpperCase().replace(/[\s-]/g, '');
    return c.length === CODE_LENGTH && [...c].every(ch => CODE_CHARS.includes(ch)) ? c : null;
}
const kiLevels = () => (engine.engineConst('KI_LEVELS') || [{ k: 'leicht' }, { k: 'mittel' }, { k: 'schwer' }]).map(l => l.k);
/** The server can play states of this engine version: the current one or one it still keeps. */
const versionOk = v => v === engine.version() || engine.OLD_VERSIONS.includes(v);
const adapterOf = v => (engine.OLD_VERSIONS.includes(v) ? engine.forVersion(v) : engine);
const engineOf = v => adapterOf(v).getEngine();
/** The engine rules the editor needs (client/scenario-edit.js), of the replay's version. */
function engineLib(v) {
    const a = adapterOf(v), E = a.getEngine(), fn = k => (typeof E[k] === 'function' ? E[k] : a.engineConst(k));
    const lib = { TERRAIN: a.engineConst('TERRAIN'), TECHS: a.engineConst('TECHS') };
    for (const k of ['techActive', 'techFeld', 'hexDistance', 'foreignClaimNear', 'claimsApart', 'moveAllowance', 'isVenice', 'rollAgesUpTo', 'popFoodCost']) {
        const f = fn(k);
        if (typeof f === 'function') lib[k] = f;
    }
    return lib;
}
const scoreOf = (v, S, i) => { try { return (engineOf(v).victoryScore(S, i) || {}).total || 0; } catch (_) { return 0; } };
const oneLine = (s, max) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim().slice(0, max + 1);

/** What everybody who may see a challenge sees of it (never the state's dice or the seed). */
function entry(row, author) {
    const S = row.state, me = S.players[row.seat] || {};
    return {
        id: row.id, name: row.name, description: row.description, goal: row.goal, kiLevel: row.kiLevel,
        code: row.code || null, publishedAt: row.publishedAt || null, plays: row.plays, favorites: row.favorites || 0, createdAt: row.createdAt,
        edits: row.edits || 0,
        author: author === undefined ? undefined : author, version: row.version,
        round: S.round, civ: me.civ, ability: me.ability || 'basis', roman: me.roman || null, color: me.color || null,
        players: S.players.map((p, i) => ({ civ: p.civ, kind: i === row.seat ? 'human' : p.kind, roman: p.roman || null, color: p.color || null, dead: !!p.dead, me: i === row.seat }))
            .filter(p => p.kind !== 'barbar'),
        marathon: !!S.marathon, events: S.ev ? (S.ev.mode === 'easy' ? 'easy' : 'hard') : null, wonders: !!S.wo,
    };
}

const publicRow = (r, rank) => ({ rank, userId: r.userId, username: r.username, won: r.won, rounds: r.rounds, points: r.points, finishedAt: r.finishedAt, gameId: r.gameId });

/** Sort order of attempts: the better one first (as utils/challenge.js). */
const better = (a, b) => (b.won - a.won)
    || (a.won ? (a.rounds || 0) - (b.rounds || 0) : 0)
    || (b.points || 0) - (a.points || 0)
    || new Date(a.finishedAt) - new Date(b.finishedAt);

/** A challenge `user` may see: their own, or a published one. */
async function visible(user, id) {
    if (!UUID_RE.test(String(id))) return null;
    const row = await Scenario.findByPk(id);
    if (!row || (!row.code && !(user && row.ownerId === user.id))) return null;
    return row;
}
async function own(user, id) {
    if (!UUID_RE.test(String(id))) return null;
    return Scenario.findOne({ where: { id, ownerId: user.id } });
}

// ── Making ──────────────────────────────────────────────────────────────────

/**
 * A new challenge from turn `turn` (0-based, the replay's frame) of the match `gameId`:
 * { gameId, turn, seat (state index), name, description, goal, kiLevel, edits? }. `edits`: the
 * changes of the editor (client/scenario-edit.js), applied in order to the turn.
 */
async function create(user, body) {
    if (user.accountType === 'bot') return fail('scenario_no_bots');
    const b = body || {};
    const name = oneLine(b.name, NAME_MAX);
    if (!name || name.length > NAME_MAX) return fail('scenario_name_length', NAME_MAX);
    const description = String(b.description == null ? '' : b.description).trim();
    if (description.length > DESCRIPTION_MAX) return fail('scenario_description_length', DESCRIPTION_MAX);
    if (profanity.check(name + '\n' + description).length) return fail('scenario_bad_words');
    const goal = Goal.cleanGoal(b.goal);
    if (!goal) return fail('scenario_bad_goal', Goal.MAX_ROUNDS, Goal.MAX_POINTS);
    if (!kiLevels().includes(b.kiLevel)) return fail('scenario_bad_ki_level');
    if (!UUID_RE.test(String(b.gameId))) return fail('no_replay');
    const turn = Number(b.turn), seat = Number(b.seat);
    if (!Number.isInteger(turn) || turn < 0) return fail('scenario_no_frame');
    if (await Scenario.count({ where: { ownerId: user.id } }) >= MAX_SCENARIOS) return fail('too_many_scenarios', MAX_SCENARIOS);
    const doc = await Replay.load(b.gameId);
    if (!doc) return fail('no_replay');
    if (!versionOk(doc.version)) return fail('scenario_old_version');
    const frame = (doc.frames || [])[turn];
    let err = Goal.seatError(frame, seat);
    if (err) return fail(err);
    const state = Goal.cleanState(frame, seat, b.kiLevel);
    const seed = crypto.randomBytes(4).readUInt32BE(0) & 0x7fffffff;
    const edits = Array.isArray(b.edits) ? b.edits : [];
    if (b.edits != null && !Array.isArray(b.edits)) return fail('scenario_bad_edit');
    if (edits.length) {
        // new techs open their next ages with the challenge's dice – as in every attempt
        Object.assign(state, { seed, fixedDice: seed });
        let res;
        try { res = Edit.apply(state, edits, engineLib(doc.version)); } catch (_) { res = null; }
        delete state.seed;
        delete state.fixedDice;
        state.log = [];
        if (!res) return fail('scenario_bad_edit');
        if (res.error) return fail(res.error, ...(res.args || []));
        err = Goal.seatError(state, seat);
        if (err) return fail(err);
    }
    if (goal.type === 'points') {
        const have = scoreOf(doc.version, state, seat);
        if (goal.points <= have) return fail('scenario_points_reached', have);
    }
    const row = await Scenario.create({
        ownerId: user.id, name, description, version: doc.version, state, seat, goal, kiLevel: b.kiLevel,
        seed, sourceGameId: b.gameId, sourceTurn: turn, edits: edits.length,
    });
    return { scenario: entry(row, user.username) };
}

/** The own challenges, newest first. */
async function list(user) {
    const rows = await Scenario.findAll({ where: { ownerId: user.id }, order: [['createdAt', 'DESC']] });
    return { scenarios: rows.map(r => entry(r, user.username)), max: MAX_SCENARIOS };
}

async function remove(user, id) {
    const row = await own(user, id);
    if (!row) return fail('scenario_not_found');
    await row.destroy();         // its attempts go with it (ON DELETE CASCADE); running games end as normal games
    return { ok: true };
}

/** Publish: a new code, or the one it already has. */
async function publish(user, id) {
    if (!terms.accepted(user)) return terms.NEEDED;
    const row = await own(user, id);
    if (!row) return fail('scenario_not_found');
    if (row.code) return { scenario: entry(row, user.username) };
    for (let i = 0; i < 10; i++) {
        try {
            Object.assign(row, { code: newCode(), publishedAt: new Date() });
            await row.save();
            return { scenario: entry(row, user.username) };
        } catch (err) {
            if (!(err instanceof UniqueConstraintError)) throw err;   // code taken – roll again
        }
    }
    return fail('no_free_code');
}

async function unpublish(user, id) {
    const row = await own(user, id);
    if (!row) return fail('scenario_not_found');
    Object.assign(row, { code: null, publishedAt: null });
    await row.save();
    return { scenario: entry(row, user.username) };
}

// ── Viewing ─────────────────────────────────────────────────────────────────

/** A challenge with its leaderboard and – logged in – one's own attempts. */
async function info(user, id) {
    const row = await visible(user, id);
    if (!row) return fail('scenario_not_found');
    const done = await ScenarioResult.findAll({ where: { scenarioId: row.id, finished: true } });
    const seen = new Set();
    const board = done.slice().sort(better).filter(r => !seen.has(r.userId) && seen.add(r.userId));
    const playing = await ScenarioResult.count({ where: { scenarioId: row.id, finished: false } });
    let me = null;
    if (user) {
        const mine = done.filter(r => r.userId === user.id);
        const running = await ScenarioResult.findOne({ where: { scenarioId: row.id, userId: user.id, finished: false } });
        const rank = board.findIndex(r => r.userId === user.id);
        me = {
            attempts: mine.length,
            running: running ? { asyncId: running.asyncId } : null,
            best: rank >= 0 ? publicRow(board[rank], rank + 1) : null,
            own: row.ownerId === user.id,
            fav: !!(await ScenarioFavorite.count({ where: { userId: user.id, scenarioId: row.id } })),
        };
    }
    const owner = await User.findByPk(row.ownerId, { attributes: ['username'] });
    // the turn it comes from, while that replay is kept (utils/replay.js KEEP_DAYS)
    const source = row.sourceGameId && await ReplayRow.count({ where: { gameId: row.sourceGameId } })
        ? { gameId: row.sourceGameId, turn: row.sourceTurn } : null;
    return {
        scenario: Object.assign(entry(row, owner ? owner.username : null), { source }),
        list: board.slice(0, BOARD_SIZE).map((r, i) => publicRow(r, i + 1)),
        finished: board.length, playing,
        me, moderator: isAdmin(user),
    };
}

/** A published challenge by its code – for everybody. */
async function byCode(user, code) {
    const c = normalizeCode(code);
    if (!c) return fail('scenario_code_format', CODE_LENGTH);
    const row = await Scenario.findOne({ where: { code: c }, attributes: ['id'] });
    if (!row) return fail('no_published_scenario');
    return info(user, row.id);
}

// ── Browser ─────────────────────────────────────────────────────────────────

const PAGE = 20;
const MAX_LIMIT = 50;
const SORTS = {
    popular: [['favorites', 'DESC'], ['plays', 'DESC'], ['publishedAt', 'DESC']],
    new: [['publishedAt', 'DESC']],
    played: [['plays', 'DESC'], ['favorites', 'DESC'], ['publishedAt', 'DESC']],
};
const isAdmin = user => !!user && require('./roles').can(user, 'admin.manage');
// a LIKE pattern for `text` anywhere – its own % and _ count as letters
const likeAnywhere = text => '%' + text.replace(/[\\%_]/g, ch => '\\' + ch) + '%';

/**
 * The published challenges, a page at a time.
 *   sort   'popular' (favourites, then plays) | 'new' | 'played'
 *   only   'favorites' (the viewer's) | 'mine' (the viewer's own) | none
 *   q      part of the challenge's or the author's name
 *   goal   only this goal type (win | winBy | survive | points)
 *   page, limit
 * `viewer` may be null (not logged in): no favourite flags then.
 */
async function browse(viewer, { sort, only, q, goal, page, limit } = {}) {
    const and = [{ code: { [Op.ne]: null } }];
    if (only === 'favorites' || only === 'mine') {
        if (!viewer) return fail('scenario_login_needed');
        if (only === 'mine') and.push({ ownerId: viewer.id });
        else and.push({ id: { [Op.in]: sequelize.literal(`(SELECT "scenarioId" FROM scenario_favorites WHERE "userId" = ${sequelize.escape(viewer.id)})`) } });
    }
    const text = String(q == null ? '' : q).replace(/[\u0000-\u001f]/g, '').trim().slice(0, 40);
    if (text) {
        and.push({
            [Op.or]: [
                { name: { [Op.iLike]: likeAnywhere(text) } },
                { ownerId: { [Op.in]: sequelize.literal(`(SELECT id FROM users WHERE username ILIKE ${sequelize.escape(likeAnywhere(text))})`) } },
            ],
        });
    }
    if (Goal.GOALS.includes(goal)) and.push(sequelize.where(sequelize.literal(`goal->>'type'`), goal));
    const size = Math.min(MAX_LIMIT, Math.max(1, Math.floor(Number(limit)) || PAGE));
    const offset = Math.max(0, Math.floor(Number(page)) || 0) * size;
    const { rows, count } = await Scenario.findAndCountAll({
        where: { [Op.and]: and }, order: SORTS[sort] || SORTS.popular, offset, limit: size,
        attributes: { exclude: ['seed'] },
    });
    const owners = [...new Set(rows.map(r => r.ownerId))];
    const authors = new Map(owners.length
        ? (await User.findAll({ where: { id: owners }, attributes: ['id', 'username'] })).map(u => [u.id, u.username]) : []);
    const favs = new Set(viewer && rows.length
        ? (await ScenarioFavorite.findAll({ where: { userId: viewer.id, scenarioId: rows.map(r => r.id) }, attributes: ['scenarioId'] })).map(f => f.scenarioId) : []);
    return {
        scenarios: rows.map(r => Object.assign(entry(r, authors.get(r.ownerId) || null), { fav: favs.has(r.id), own: !!viewer && r.ownerId === viewer.id })),
        total: count, more: offset + rows.length < count, moderator: isAdmin(viewer),
    };
}

/** Mark (on) or unmark a favourite. Only published challenges can become one. */
async function setFavorite(user, id, on) {
    if (!UUID_RE.test(String(id))) return fail('scenario_not_found');
    return sequelize.transaction(async transaction => {
        const row = await Scenario.findByPk(id, { transaction, lock: transaction.LOCK.UPDATE, attributes: ['id', 'code', 'favorites'] });
        if (!row) return fail('scenario_not_found');
        if (on) {
            if (!row.code) return fail('scenario_unpublished');
            const [, created] = await ScenarioFavorite.findOrCreate({ where: { userId: user.id, scenarioId: id }, transaction });
            if (created) await row.increment('favorites', { transaction });
        } else {
            const gone = await ScenarioFavorite.destroy({ where: { userId: user.id, scenarioId: id }, transaction });
            if (gone) await row.decrement('favorites', { by: gone, transaction });
        }
        await row.reload({ transaction });
        return { fav: !!on, favorites: Math.max(0, row.favorites) };
    });
}

/** A published challenge for a report (utils/reports.js): its owner and what the browser shows of it. */
async function forReport(id) {
    if (!UUID_RE.test(String(id))) return null;
    const row = await Scenario.findOne({ where: { id, code: { [Op.ne]: null } } });
    if (!row) return null;
    const owner = await User.findByPk(row.ownerId, { attributes: ['username'] });
    return { id: row.id, code: row.code, name: row.name, description: row.description, goal: row.goal, ownerId: row.ownerId, ownerName: owner ? owner.username : '?' };
}

/** Admin: take a challenge out of the browser (it stays with its author, the code stops working). */
async function adminUnpublish(admin, id) {
    if (!UUID_RE.test(String(id))) return fail('scenario_not_found');
    const row = await Scenario.findByPk(id, { attributes: ['id', 'name', 'code', 'ownerId', 'publishedAt'] });
    if (!row) return fail('scenario_not_found');
    if (!row.code) return { ok: true };
    console.log(`[Scenarios] ${admin.username} unpublished „${row.name}" (${row.code}) of ${row.ownerId}.`);
    Object.assign(row, { code: null, publishedAt: null });
    await row.save();
    return { ok: true };
}

// ── Playing ─────────────────────────────────────────────────────────────────

const starting = new Set();             // userId: one start at a time (a double click)

/** Start an attempt; a running attempt at the same challenge is resigned (a loss). */
async function start(user, id) {
    if (user.accountType === 'bot') return fail('scenario_no_bots');
    const row = await visible(user, id);
    if (!row) return fail('scenario_not_found');
    if (starting.has(user.id)) return fail('challenge_starting');
    starting.add(user.id);
    try {
        const service = require('../async/service');
        for (const had of await ScenarioResult.findAll({ where: { scenarioId: row.id, userId: user.id, finished: false } })) {
            // the result comes with the game's end (recordResult); a game that is gone is closed as a loss
            const r = had.asyncId ? await service.resign(user, had.asyncId) : { error: true };
            if (r && r.error) await had.update({ finished: true, won: false, points: 0, finishedAt: new Date() });
        }
        const res = await ScenarioResult.create({ scenarioId: row.id, userId: user.id, username: user.username });
        const r = await service.fromScenario(user, row);
        if (r.error) { await res.destroy(); return r; }
        await res.update({ asyncId: r.id });
        if (row.ownerId !== user.id) await row.increment('plays');
        return { asyncId: r.id };
    } finally {
        starting.delete(user.id);
    }
}

/** The attempt's Korrespondenzspiel ended (async/service.js processResult). */
async function recordResult(g, players, gameId) {
    const sc = g.config.scenario;
    const seat = g.seats.find(s => s.userId === g.hostUserId);
    const p = seat && players[g.seats.indexOf(seat)];
    await ScenarioResult.update({
        finished: true,
        won: !!(p && p.isWinner && !seat.replaced),
        rounds: g.state ? Goal.roundsPlayed(g.state, sc) : null,
        points: p ? p.points : 0,
        gameId,
        finishedAt: new Date(),
    }, { where: { scenarioId: sc.id, userId: g.hostUserId, asyncId: g.id } });
}

// ── Account lifecycle (utils/deleteAccount.js, utils/mergeAccounts.js) ────────

/** Account deleted: its challenges (with everybody's attempts at them) and its attempts go. */
async function removeUser(userId, transaction) {
    await ScenarioResult.destroy({ where: { userId }, transaction });
    // the account's favourites: the challenges they counted for lose one
    for (const f of await ScenarioFavorite.findAll({ where: { userId }, transaction })) {
        await Scenario.decrement('favorites', { where: { id: f.scenarioId }, transaction });
        await f.destroy({ transaction });
    }
    await Scenario.destroy({ where: { ownerId: userId }, transaction });
}

/** Accounts merged: challenges and attempts move over. */
async function mergeUser(fromId, into, transaction) {
    await Scenario.update({ ownerId: into.id }, { where: { ownerId: fromId }, transaction });
    await ScenarioResult.update({ userId: into.id, username: into.username }, { where: { userId: fromId }, transaction });
    // favourites: a challenge both accounts like counts once
    const have = new Set((await ScenarioFavorite.findAll({ where: { userId: into.id }, attributes: ['scenarioId'], transaction })).map(f => f.scenarioId));
    for (const f of await ScenarioFavorite.findAll({ where: { userId: fromId }, transaction })) {
        if (have.has(f.scenarioId)) {
            await Scenario.decrement('favorites', { where: { id: f.scenarioId }, transaction });
            await f.destroy({ transaction });
        } else {
            f.userId = into.id;
            await f.save({ transaction });
        }
    }
}

module.exports = {
    create, list, remove, publish, unpublish, info, byCode, start, recordResult, removeUser, mergeUser,
    browse, setFavorite, forReport, adminUnpublish,
    normalizeCode, engineLib, MAX_SCENARIOS, NAME_MAX, DESCRIPTION_MAX,
};
