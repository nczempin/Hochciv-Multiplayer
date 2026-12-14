/**
 * Facts of a finished match for the overall statistics (F13, utils/gamestats.js): who played
 * which nation and ability from which turn position, who won and how, and what each empire had
 * at the end – down to the round in which it got each technology. Anonymous: no names, no
 * account ids, so account deletion and merging don't touch them.
 *
 *   facts = {
 *     v: 1, src: 'replay' | 'record' | 'solo' (a single-player game, utils/solo.js), ver, r: rounds, n: empires, mode: 'normal' | 'duel' | 'marathon',
 *     arena?: true, arenaLadder?: true,              // automated arena / ladder match (#25)
 *     map, ev, wo,                                   // map name, events / wonders on
 *     win: 'military' | 'science' | 'economy' | 'culture' | 'other' | null, shared,
 *     p: [{ civ, ab, kind, lvl, pos, won, dead, s, c, pop, a,
 *           w: [wonder], t: { tech: round },        // t and pos are null for 'record'
 *           av: [tech], nav: [tech] }]                // researchable or not (see availability)
 *   }
 *
 * Computed from the replay (the state after every turn, utils/replay.js) right after a match is
 * stored, and for older matches at server start (backfill). The same pass adds income and stock
 * per round to the match's own statistics if they were recorded without (Stats.enrich). A match without a replay falls back
 * to what the match record has ('record': participants and the statistics over the rounds).
 */
const zlib = require('zlib');
const { promisify } = require('util');
const { Op } = require('sequelize');
const { Game, Replay } = require('../models');
const engine = require('../engine-adapter');
const Stats = require('./stats');

const decompress = promisify(zlib.brotliDecompress);

/** How the game was won, from S.over (the engine's texts are German on the server). */
function victoryOf(over) {
    if (!over) return null;
    if (over.resign) return 'resign';
    if (over.military) return 'military';
    const how = String(over.how || '');
    if (/Forschungssieg/.test(how)) return 'science';
    if (/Wirtschaftssieg/.test(how)) return 'economy';
    if (/Kultursieg/.test(how)) return 'culture';
    if (/Militärsieg/.test(how)) return 'military';
    return 'other';
}

/** The engine a match was played with ('v114' → HochCiv-v114, 'v113' → HochCiv-v113, 'v112' → HochCiv-v112, 'v108' → HochCiv-v108, 'v107' → HochCiv-v107, anything else → the current one). */
const engineFor = version => engine.forVersion(version).getEngine();

const isBarbarian = p => p && p.kind === 'barbar';

/**
 * Which technologies an empire could research (`av`) and which not (`nav`), from p.avail at the
 * end. Availability is rolled per field and age (ages 0–3, rollAvailability in the engine); a
 * group counts only once it was rolled – then at least one of its techs is available – so an age
 * the empire never reached says nothing. A tech it got anyway counts as researchable. Ages
 * above 3 are always available and not listed. Null for states without p.avail.
 */
function availability(E, S, p) {
    if (!p || !p.avail || typeof p.avail !== 'object') return null;
    // the engine's own groups (techsIn: in the simplified game two trees instead of four fields)
    const groups = [];
    if (typeof E.techsIn === 'function') {
        for (let f = 0; f < 8; f++) for (let a = 0; a <= 3; a++) {
            const keys = E.techsIn(f, a, S).map(t => t.k);
            if (keys.length) groups.push(keys);
        }
    } else {
        const by = {};
        for (const t of E.techPool ? E.techPool(S) : []) if (t && t.age != null && t.age <= 3) (by[t.f + ':' + t.age] = by[t.f + ':' + t.age] || []).push(t.k);
        groups.push(...Object.values(by));
    }
    const has = k => !!(p.avail[k] || (p.techs && p.techs[k]));
    const av = [], nav = [];
    for (const keys of groups) {
        if (!keys.some(has)) continue;
        for (const k of keys) (has(k) ? av : nav).push(k);
    }
    return { av, nav };
}

/**
 * Facts from the states of a match (first = start, last = end). The round of a technology is
 * the round of the turn in which it appeared: a frame is the state after a turn, so a tech new
 * in frame j was researched in the turn of frame j-1 (whose round may be one less).
 */
function fromStates(states, version) {
    const S = states[states.length - 1];
    if (!S || !S.players) return null;
    const E = engineFor(version);
    const t = S.players.map(() => ({}));
    states.forEach((st, j) => {
        const round = j ? states[j - 1].round : st.round;
        (st.players || []).forEach((p, i) => {
            for (const k in p.techs || {}) if (p.techs[k] && t[i] && t[i][k] == null) t[i][k] = round;
        });
    });
    // turn position: 1 = start player, counted over the empires (barbarians don't take turns)
    const start = S.startIdx != null ? S.startIdx : (states[0] && states[0].cur) || 0;
    const order = [];
    for (let k = 0; k < S.players.length; k++) {
        const i = (start + k) % S.players.length;
        if (!isBarbarian(S.players[i])) order.push(i);
    }
    const winners = (S.over && S.over.winners) || [];
    const players = [];
    S.players.forEach((p, i) => {
        if (isBarbarian(p)) return;
        let s = null;
        try { const v = E.victoryScore ? E.victoryScore(S, i) : null; s = v ? v.total : null; } catch (_) { /* older engine */ }
        const cities = S.cities.filter(c => c.owner === i);
        let avail = null;
        try { avail = availability(E, S, p); } catch (_) { /* older engine */ }
        players.push({
            civ: p.civ,
            ab: Array.isArray(p.drafted) && p.drafted.length ? p.drafted.slice() : (p.ability || 'basis'),
            kind: p.kind === 'human' ? 'human' : p.kind === 'bot' ? 'bot' : 'ki',
            lvl: p.kind === 'ki' ? p.kiLevel || null : p.kind === 'bot' ? p.diff || null : null,
            pos: order.indexOf(i) + 1,
            won: winners.includes(i),
            dead: !!p.dead,
            s,
            c: cities.length,
            pop: cities.reduce((n, c) => n + (c.pop || 0), 0),
            a: S.armies.filter(a => a.owner === i).length,
            w: (S.wonders || []).filter(w => w.owner === i).map(w => w.k),
            t: t[i],
            av: avail ? avail.av : null, nav: avail ? avail.nav : null,
        });
    });
    return {
        v: 1, src: 'replay', ver: version || null, r: S.round, n: players.length,
        mode: S.marathon ? 'marathon' : S.duel ? 'duel' : 'normal',
        map: (S.map && S.map.name) || null, ev: !!S.ev, wo: !!S.wo,
        win: victoryOf(S.over), shared: winners.length > 1,
        p: players,
    };
}

/**
 * Seats played by a player-bot account (utils/bots.js) get `pb: true`. Such a bot plays a human
 * seat, so the facts – from the replay – can't tell it from a person; the match record can
 * (participants[].botAccount). Matched by nation (and ability, for a nation played twice) among
 * the human seats. Done when the statistics are read (utils/gamestats.js), so every stored match
 * counts right without recomputing its facts.
 */
function markPlayerBots(f, participants) {
    const bots = (Array.isArray(participants) ? participants : []).filter(x => x && x.botAccount);
    if (!bots.length || !f || !Array.isArray(f.p)) return f;
    const p = f.p.map(s => Object.assign({}, s));
    for (const b of bots) {
        const free = s => s.kind === 'human' && !s.pb && s.civ === b.civ;
        const s = p.find(s => free(s) && !Array.isArray(s.ab) && s.ab === (b.ability || 'basis')) || p.find(free);
        if (s) s.pb = true;
    }
    return Object.assign({}, f, { p });
}

/**
 * The account of each seat, as `uid`, for the personal statistics (F23, utils/gamestats.js).
 * The stored facts stay anonymous; this is added in memory when they are read, from the match
 * record (participants[].dbUserId, or replacedUserId for a seat the KI took over or that was
 * resigned – it counts as the player's lost game). Matched like markPlayerBots, by nation and
 * ability: first the players who played to the end (a human seat), then the taken-over seats
 * (which may end as KI seats).
 */
function markAccounts(f, participants) {
    const list = (Array.isArray(participants) ? participants : []).filter(x => x && (x.dbUserId || x.replacedUserId));
    if (!list.length || !f || !Array.isArray(f.p)) return f;
    const p = f.p.map(s => Object.assign({}, s));
    // players who played to the end first – their seat is a human one; then the taken-over seats
    const gone = x => !x.dbUserId;
    for (const x of list.filter(x => !gone(x)).concat(list.filter(gone))) {
        const ab = x.ability || 'basis';
        const sameAb = s => !Array.isArray(s.ab) && s.ab === ab;
        const score = s => (sameAb(s) ? 2 : 0) + (s.kind === 'human' ? 1 : 0);
        const s = p.filter(s => !s.uid && s.civ === x.civ && (gone(x) || s.kind === 'human'))
            .sort((a, b) => score(b) - score(a))[0];
        if (s) s.uid = String(x.dbUserId || x.replacedUserId);
    }
    return Object.assign({}, f, { p });
}

/** Whether a match's participants carry arena / arenaLadder markers (set by async/service.js). */
function isArena(participants) {
    return Array.isArray(participants) && participants.some(p => p && (p.arena || p.arenaLadder));
}

function isArenaLadder(participants) {
    return Array.isArray(participants) && participants.some(p => p && p.arenaLadder);
}

/** Attach `arena: true` / `arenaLadder: true` to a facts object when present on the match. */
function markArena(f, participants) {
    if (!f || typeof f !== 'object') return f;
    const arena = isArena(participants) || !!(f.arena || f.arenaLadder);
    const arenaLadder = isArenaLadder(participants) || !!f.arenaLadder;
    if (!arena && !arenaLadder) return f;
    return Object.assign({}, f, arena ? { arena: true } : {}, arenaLadder ? { arenaLadder: true } : {});
}

/** Facts from the match record alone (no replay): no techs, no turn positions. */
function fromRecord(game) {
    const parts = game.participants || [];
    if (!parts.length) return null;
    const st = game.stats || null;
    const last = st && st.rounds && st.rounds[st.rounds.length - 1];
    const players = parts.map((x, k) => {
        const si = st && st.players ? st.players.findIndex(p => p.slot === k && p.civ === x.civ) : -1;
        const pt = last && si >= 0 ? last.p[si] : null;
        const d = x.scoreDetails || {};
        return {
            civ: x.civ, ab: Array.isArray(x.drafted) && x.drafted.length ? x.drafted.slice() : (x.ability || 'basis'),
            kind: x.isBot ? 'ki' : 'human', lvl: null, pos: null, won: !!x.isWinner, dead: pt ? !!pt.d : false,
            s: d.total != null ? d.total : pt ? pt.s : null,
            c: pt ? pt.c : null, pop: pt ? pt.pop : d.pop != null ? d.pop : null, a: pt ? pt.a : null,
            w: null, t: null,
        };
    });
    return markArena({
        v: 1, src: 'record', ver: game.version || null, r: game.durationRounds, n: players.length,
        // the record doesn't say: drafted abilities mean Marathon, two empires 1 gegen 1
        mode: players.some(p => Array.isArray(p.ab)) ? 'marathon' : players.length === 2 ? 'duel' : 'normal', map: null, ev: null, wo: null, win: null,
        shared: players.filter(p => p.won).length > 1, p: players,
    }, parts);
}

/** The states of a stored replay, or null. */
async function replayStates(gameId) {
    const r = await Replay.findByPk(gameId);
    if (!r) return null;
    const doc = JSON.parse((await decompress(r.data)).toString('utf8'));
    return Array.isArray(doc.frames) && doc.frames.length ? doc.frames : null;
}

/** Compute and store the facts of a match (from its replay if there is one). */
async function store(gameId) {
    const game = await Game.findByPk(gameId);
    if (!game) return null;
    let facts = null, stats = null;
    try {
        const states = await replayStates(gameId);
        if (states) {
            facts = fromStates(states, game.version);
            // the match's own statistics: income and stock per round for older matches (utils/stats.js)
            stats = Stats.enrich(game.stats ? JSON.parse(JSON.stringify(game.stats)) : null, engineFor(game.version), states);
        }
    } catch (err) {
        console.error(`[Facts] Replay of ${gameId} unusable:`, err.message);
    }
    if (!facts) facts = fromRecord(game);
    if (facts) facts = markArena(facts, game.participants);
    // a match without any data stays out of the statistics, but is not tried again
    await game.update(Object.assign({ facts: facts || { v: 1, src: 'none', p: [] } }, stats ? { stats } : {}));
    notify(gameId);
    return facts;
}

/** Called after a match is stored (sockets/game.js, async/service.js); never throws. */
function storeLater(gameId) {
    if (!gameId) return;
    setImmediate(() => store(gameId).catch(err => console.error(`[Facts] ${gameId}:`, err)));
}

// Caches of what was read from matches (utils/gamestats.js, routes/profile.js) listen here:
// fn(gameId) when one match was stored, fn() when any may have changed (deletions, merges).
const listeners = [];
function onChange(fn) { listeners.push(fn); }
function notify(gameId) {
    for (const fn of listeners) {
        try { fn(gameId || null); } catch (err) { console.error('[Facts] listener:', err); }
    }
}
/** Facts were stored elsewhere (a single-player game, utils/solo.js) – or, without an id, many matches changed. */
function changed(gameId) { notify(gameId); }

/** All matches without facts (older ones, or after "recompute"), one after another. */
async function backfill() {
    const rows = await Game.findAll({ where: { facts: { [Op.is]: null } }, attributes: ['id'], order: [['matchDate', 'ASC']] });
    let n = 0;
    for (const { id } of rows) {
        try { await store(id); n++; } catch (err) { console.error(`[Facts] Backfill ${id}:`, err); }
    }
    if (rows.length) console.log(`[Facts] Backfill: ${n} of ${rows.length} matches.`);
    return n;
}

function startBackfill() {
    setTimeout(() => backfill().catch(err => console.error('[Facts] Backfill failed:', err)), 30 * 1000).unref();
}

module.exports = { fromStates, availability, fromRecord, markPlayerBots, markAccounts, isArena, isArenaLadder, markArena, victoryOf, store, storeLater, backfill, startBackfill, onChange, setOnChange: onChange, changed };
