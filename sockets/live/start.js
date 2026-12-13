/**
 * The start of a live game: the checks, the seats, the nation draft, the start tiles and the
 * Marathon draft (sockets/game.js, CQ-09).
 */
const sessions = require('../../sessions');
const engine = require('../../engine-adapter');
const { isTileMap, rankedError } = require('../../game-core/ranked');
const { autoPlaceSeat } = require('../../game-core/placement');
const config = require('../../config');
const CivDraft = require('../../utils/civdraft');
const BotFilter = require('../../utils/botfilter');
const { publicPlayers, sendIndices, emitRematch } = require('./players');
const { turnTimeMs } = require('./clock');
const { emitGameStart } = require('./state');
const { fail } = require('../../utils/errors');

/* Nation draft (F34): a pick has the turn time – without a turn timer this much – and then
   a random nation is picked for the player. */
const CIVDRAFT_PICK_MS = 120000;
// Placing the start tiles without a turn timer: 3 minutes, then the KI places (R-24)
const PLACEMENT_MS = 3 * 60 * 1000;

/**
 * Start the game of a lobby: check the settings, fill the free seats with KI, deal random
 * nations and abilities, then the tile placement, the Marathon draft or the game itself.
 * Called by the host's 'game:start' and by the matchmaking (sockets/match.js).
 * Returns an error message (German) or null.
 *
 * R-09: the start changes the lobby (KI seats, seat order, nations, settings). A start that fails
 * – here, or later after the nation draft, the Marathon draft or the tile placement – puts the
 * lobby back as it was (restoreLobby), so the next attempt starts from the players' choices.
 */
function startGame(io, session) {
    // kept until the game runs (emitGameStart): a draft or the placement may still fail
    const snap = session.startSnapshot = lobbySnapshot(session);
    let err;
    try {
        err = beginGame(io, session);
    } catch (e) {
        console.error(`[Start] Session ${session.id}:`, e);
        err = fail('start_failed');
    }
    if (err) restoreLobby(io, session, snap);
    return err || null;
}

// what a seat keeps when the lobby is restored: the connection may have changed meanwhile
const LIVE_SEAT_FIELDS = ['connected', 'socketId', 'offlineSince'];

/** The lobby before a start (R-09): the seat objects themselves – a socket finds its seat by
 *  reference – with a copy of their fields, the host and the settings. */
function lobbySnapshot(session) {
    return {
        players: session.players.slice(),
        fields: session.players.map(p => ({ ...p })),
        hostIndex: session.hostIndex,
        gameConfig: structuredClone(session.gameConfig),
    };
}

/**
 * A start failed (R-09): back to the lobby as it was before. `error` (draft, placement – the
 * clients have left the lobby screen): every seat is sent back to the lobby with the message.
 */
function restoreLobby(io, session, snap, error) {
    const left = ['placement', 'draft'].includes(session.status);
    session.players.splice(0, session.players.length, ...snap.players);
    snap.players.forEach((p, i) => {
        const live = {};
        LIVE_SEAT_FIELDS.forEach(k => { live[k] = p[k]; });
        for (const k of Object.keys(p)) delete p[k];
        Object.assign(p, snap.fields[i], live);
    });
    session.hostIndex = snap.hostIndex;
    session.gameConfig = snap.gameConfig;
    Object.assign(session, { status: 'lobby', startSnapshot: null, civDraft: null, placementState: null, draft: null, state: null, turnClock: null });
    if (!error) {
        // the host has the error as the answer to game:start
        io.to(session.id).emit('lobby:player:updated', publicPlayers(session));
        sendIndices(io, session);
        return;
    }
    console.error(`[Start] Session ${session.id}: back to the lobby – ${error.error}`);
    if (!left) {
        // the nation draft is a dialog over the lobby
        io.to(session.id).emit('lobby:player:updated', publicPlayers(session));
        sendIndices(io, session);
        io.to(session.id).emit('game:startFailed', error);
        return;
    }
    // placement and Marathon draft show the game: the way back is the rematch's
    emitRematch(io, session, error);
}

/** A failed step after startGame (nation draft, Marathon draft, placement): restore the lobby. */
function startFailed(io, session, error) {
    if (session.startSnapshot) return restoreLobby(io, session, session.startSnapshot, error);
    // no snapshot (cannot happen – startGame keeps one until the game runs): at least out of the dead end
    session.status = 'lobby';
    io.to(session.id).emit('game:startFailed', error);
}

/** startGame's checks and preparation (see there). */
function beginGame(io, session) {
    if (session.players.filter(p => p.kind === 'human').length < 1)
        return fail('no_players');
    // the host turned player-bots off or lowered the limit after they joined: kick them first
    const bots = sessions.playerBotPolicy(session);
    if (bots.count > 0 && !bots.allowed) return fail('lobby_bots_not_allowed');
    if (bots.free < 0) return fail('lobby_too_many_bots', bots.count, bots.limit);
    const refused = BotFilter.refusedSeats(session);
    if (refused.length) return fail('bot_filter_excludes', refused.map(p => p.name).join(', '));
    sessions.recordActivity(session.id);

    const gc = session.gameConfig;
    const isPlaettchen = isTileMap(gc.mapKey);
    const isCustom = gc.mapKey === 'eigene';
    if (isCustom && !gc.customMap) return fail('no_custom_map');
    // Marathon (v83): the standard random map 24 × 36 (four realms) or a custom map set
    // to the marathon rules; abilities are drafted
    const isMarathon = gc.mapKey === 'marathon' || (isCustom && !!gc.customMap.marathon);
    // nations chosen freely, also twice: tile map and custom maps (start points, not stars)
    const freeCivs = isPlaettchen || isCustom;
    if (isMarathon && !engine.marathonAvailable())
        return fail('no_marathon');

    /* Empires: playerCount in all, kiCount of them reserved for the KI; free human
       seats are filled with KI as well. Older lobbies: 4 (or, "Nur Menschen", exactly the
       humans). The map decides how many are possible (mapLimits in engine.js). */
    const humans = session.players.length;
    const tournamentKiDescriptors = (gc.isArenaTournament === true && Array.isArray(gc.kiOpponents))
        ? gc.kiOpponents.filter(k => k && k.level)
        : [];
    const total = Number.isInteger(gc.playerCount)
        ? gc.playerCount
        : (tournamentKiDescriptors.length > 0 ? 2 : (gc.noKi ? humans : Math.max(4, humans)));
    const kiSeats = Number.isInteger(gc.kiCount) ? gc.kiCount : tournamentKiDescriptors.length;
    const lim = engine.getEngine().mapLimits(isPlaettchen ? 'plaettchen' : gc.mapKey, gc.customMap);
    if (total < lim.min || total > lim.max)
        return lim.min === lim.max ? fail('map_exact_empires', lim.min) : fail('map_empire_range', lim.min, lim.max);
    if (humans > total - kiSeats)
        return fail('seat_count_mismatch', humans, total, kiSeats);
    const rErr = gc.ranked && rankedError(gc.mapKey, total);
    if (rErr) return rErr;
    // a KI seat counts as 1000 MMR: alone against the KI, MMR could be farmed (Korrespondenzspiele check
    // the same in async/logic.js; matchmaking only starts with two).
    // Narrow server-validated exception: arena tournament bot-vs-KI fixtures with ranked KI seats.
    const humanSeats = session.players.filter(p => p.kind === 'human');
    const ratedTournamentKiCount = (
        gc.isArenaTournament === true &&
        !gc.isNationsLeague &&
        !gc.selfPlay &&
        tournamentKiDescriptors.length > 0 &&
        tournamentKiDescriptors.every(k => k.ranked === true)
    ) ? tournamentKiDescriptors.length : 0;
    if (gc.ranked && humanSeats.length + ratedTournamentKiCount < 2)
        return fail('ranked_two_players');
    // … and they are rated between different people: no guest seats (a second tab of the host
    // would just resign) and no account twice; a bot account is a player of its own, also against
    // its owner
    if (gc.ranked) {
        if (humanSeats.some(p => !p.dbUserId)) return fail('ranked_all_logged_in');
        const accounts = humanSeats.map(p => p.dbUserId);
        if (new Set(accounts).size !== accounts.length) return fail('ranked_no_self_play');
    }
    gc.playerCount = total;
    gc.duel = total === 2;

    // Each player's own lobby choice, for a rematch ("random" is resolved below)
    session.players.forEach(p => { p.choice = { civ: p.civ, ability: p.ability }; });

    // Nation mode and turn order (F34); a draft needs positions, so it never has the classic order
    const modes = CivDraft.modesOf(gc);
    Object.assign(gc, modes, { randomCivs: modes.civMode === 'random' });
    const drafting = CivDraft.isDraft(modes.civMode);

    // "Random nations for everyone": the host's setting overrides every player's choice
    if (gc.randomCivs || drafting) session.players.forEach(p => { p.civ = 'random'; p.ability = 'random'; });

    // Every seat's nation and ability exist and belong together: the lobby checks updates, but a
    // seat also gets them when it is created or joins (REST), and the engine only compares keys
    for (const p of session.players) {
        const bad = engine.checkCivChoice(p.civ, p.ability, gc);
        if (bad) return fail('seat_choice', p.name || 'Spieler', bad.error);
    }

    // Check for duplicate civilizations (fixed maps: every nation once; "random" is
    // resolved below to a nation nobody else has)
    if (!freeCivs) {
        const usedCivs = new Set();
        for (const p of session.players) {
            if (p.civ === 'random' || p.civ === 'zufall') continue;
            if (usedCivs.has(p.civ)) return fail('nation_twice', p.civ);
            usedCivs.add(p.civ);
        }
    }

    // Fill the empty seats with KI players up to the number of empires
    let kiDescIdx = 0;
    while (session.players.length < total) {
        const descriptor = tournamentKiDescriptors[kiDescIdx++];
        if (descriptor) {
            const kiId = descriptor.id || `ki:${descriptor.level}`;
            session.players.push({
                index: session.players.length,
                kind: 'ki',
                kiLevel: descriptor.level,
                kiId,
                kiRanked: Boolean(descriptor.ranked),
                name: descriptor.label || `KI ${descriptor.level}`,
                civ: 'random',
                ability: 'random',
                connected: false
            });
        } else {
            session.players.push({
                index: session.players.length,
                kind: 'ki',
                kiLevel: engine.kiLevelFor(session.gameConfig.difficulty),
                name: `KI ${session.players.length}`,
                civ: 'random',
                ability: 'random',
                connected: false
            });
        }
    }

    // Turn positions (F34): the seats in position order, position 1 moves first
    if (modes.turnOrder !== 'classic') arrangeSeats(io, session, modes.turnOrder);

    const opts = { freeCivs, isPlaettchen, isMarathon };
    if (drafting) {
        startCivDraft(io, session, opts);
        return null;
    }
    return launch(io, session, opts);
}

/**
 * The second half of the start, once every seat is there (and, with a draft, has its nation):
 * deal what is random, then the tile placement, the Marathon draft or the game itself.
 */
function launch(io, session, { freeCivs, isPlaettchen, isMarathon }) {
    // Sync resolveRandom & nameDoubles on server before progressing so all clients align natively
    const engineApi = engine.getEngine();
    const CIVS = engine.civsFor(session.gameConfig);       // with the experimental ones, if switched on
    const allCivs = CIVS.map(c => c.k).filter(k => k !== 'random' && k !== 'zufall');
    const pick = list => list[Math.floor(Math.random() * list.length)];
    // Random nations: fixed maps take one nobody has; free maps the least used ones, so
    // with more than four empires every nation comes once before any comes twice
    session.players.forEach((p, i) => {
        if (p.civ !== 'random' && p.civ !== 'zufall') return;
        const used = k => session.players.filter((q, j) => j !== i && q.civ === k).length;
        const fewest = Math.min(...allCivs.map(used));
        const pool = allCivs.filter(k => freeCivs ? used(k) === fewest : used(k) === 0);
        p.civ = pick(pool.length > 0 ? pool : allCivs);
    });
    session.players.forEach(p => {
        if (p.ability !== 'random' && p.ability !== 'zufall') return;
        const civDef = CIVS.find(c => c.k === p.civ) || { abilities: [{ k: 'basis' }] };
        p.ability = pick(civDef.abilities).k;
    });

    engine.assignDoubles(session.players);

    // Update clients immediately with finalized synced randomly rolled names & abilities
    io.to(session.id).emit('lobby:player:updated', publicPlayers(session));

    try {
        if (isPlaettchen) {
            const seed = Number.isInteger(session.gameConfig.seed) ? session.gameConfig.seed : Math.floor(Math.random() * 2 ** 31);
            const plan = engineApi.tilePlan(session.players.map(p => p.civ), seed,
                // experimental tile mode: v107 reads `shape` (14 triangles, four empires), older engines `hex`
                session.gameConfig.hexTiles ? { hex: true, shape: 'tri14' } : {});
            if (!plan) return fail('no_tile_map');

            // v66+: starting techs and wonder pools are rolled before placement
            // (the clients roll the same thing locally from the same seed).
            session.gameConfig.seed = seed;
            session.gameConfig.setup = engine.rollSetup(session, seed);

            // Computer seats place right away: the KI looks at what a human in its
            // seat would see (needs the setup above); bot rules are the fallback.
            const rnd = engineApi.mapRng(seed + 12345);
            const humanSeats = [];
            plan.seats.forEach(seat => {
                const spl = session.players[seat.idx];
                if (spl && spl.kind === 'ki') {
                    autoPlaceSeat(engineApi, plan, seat, { civ: spl.civ, ability: spl.ability }, session.gameConfig.setup, rnd);
                } else if (spl && spl.kind === 'bot') {
                    engineApi.botPlaceSeat(plan, seat, rnd);
                } else {
                    humanSeats.push(seat);
                }
            });

            session.status = 'placement';
            // placing has the turn time, without a turn timer PLACEMENT_MS – one player must not
            // hold up everyone (R-24); then the KI places what is missing (placementTimeout)
            const ms = turnTimeMs(session) || PLACEMENT_MS * config.TURN_TIMER_SCALE;
            session.placementState = {
                plan, seed, rnd,
                humanSeats,
                placedCount: 0,
                deadline: Date.now() + ms,
            };

            const { setup: _setup, ...publicCfg } = session.gameConfig;
            io.to(session.id).emit('placement:start', {
                // the game rebuilds the plan from cfg: v107+ reads tileShape (14 triangles), older games hexTiles
                cfg: { ...publicCfg, tileShape: session.gameConfig.hexTiles ? 'tri14' : null,
                    // turn positions (F34): the placement's world view shows the turn order by seat
                    seatOrder: CivDraft.modesOf(session.gameConfig).turnOrder !== 'classic' },
                seed,
                queue: humanSeats,
                at: 0,
                plan
            });
            return null;
        }

        if (isMarathon) {
            // Map + starting techs first; everyone sees them and drafts abilities
            engine.startDraft(session);
            session.status = 'draft';
            if (engine.isDraftDone(session)) { finishDraft(io, session); return null; }
            io.to(session.id).emit('draft:update', engine.draftPayload(session));
            return null;
        }

        session.state = engine.createGame(session);
        session.status = 'playing';
    } catch (err) {
        console.error('Error creating game:', err);
        return fail('start_failed');
    }

    emitGameStart(io, session);
    return null;
}

/**
 * Turn positions (F34): arrange session.players in position order – wishes of the players
 * with 'pick', everybody else (and everybody with 'random') at random. Lobby indices change,
 * so every player gets their new one; position 1 moves first.
 */
function arrangeSeats(io, session, mode) {
    const host = session.players[session.hostIndex];
    const wishes = session.players.map(p => (p.kind === 'human' && Number.isInteger(p.pos) ? p.pos : null));
    const perm = CivDraft.arrange(session.players.length, mode, wishes, Math.random);
    const seated = perm.map(i => session.players[i]);
    session.players.splice(0, session.players.length, ...seated);
    session.players.forEach((p, i) => { p.index = i; });
    session.hostIndex = Math.max(0, session.players.indexOf(host));
    session.gameConfig.startPlayer = 0;
    sendIndices(io, session);
    io.to(session.id).emit('lobby:player:updated', publicPlayers(session));
}

/** Nation draft (F34): open it; KI seats pick on their own (advanceCivDraft). */
function startCivDraft(io, session, opts) {
    const gc = session.gameConfig;
    const D = CivDraft.newDraft({
        mode: gc.civMode, n: session.players.length, civs: engine.civsFor(gc),
        // a fixed map has one start point per nation; Marathon drafts the abilities afterwards
        uniqueCivs: !opts.freeCivs, noAbility: opts.isMarathon, rnd: Math.random,
    });
    session.civDraft = { D, opts, deadline: null };
    session.status = 'civdraft';
    advanceCivDraft(io, session);
}

/** After a pick: the KI and forced picks, then the next pick's clock – or the game. */
function advanceCivDraft(io, session) {
    const cd = session.civDraft;
    const civs = engine.civsFor(session.gameConfig);
    CivDraft.settle(cd.D, civs, Math.random, seat => engine.isAutoPlayer(session.players[seat]));
    if (CivDraft.done(cd.D)) return finishCivDraft(io, session);
    cd.deadline = Date.now() + civDraftPickMs(session);
    io.to(session.id).emit('civdraft:update', civDraftPayload(session));
}

const civDraftPickMs = session => turnTimeMs(session) || CIVDRAFT_PICK_MS * config.TURN_TIMER_SCALE;

function civDraftTimeout(io, session) {
    const cd = session.civDraft;
    cd.deadline = null;                             // once
    const seat = CivDraft.current(cd.D);
    const p = session.players[seat] || {};
    CivDraft.autoPick(cd.D, engine.civsFor(session.gameConfig), Math.random);
    console.log(`[Turn timer] Session ${session.id}: draft time up, a random nation for ${p.name || seat}`);
    advanceCivDraft(io, session);
}

/** Everybody has a nation: hand the picks to the seats and go on with the start. */
function finishCivDraft(io, session) {
    const { D, opts } = session.civDraft;
    session.players.forEach((p, i) => {
        const pk = D.picks[i];
        if (pk) { p.civ = pk.civ; p.ability = pk.ability || 'basis'; }
    });
    io.to(session.id).emit('civdraft:update', civDraftPayload(session));
    session.civDraft = null;
    let err;
    try { err = launch(io, session, opts); } catch (e) { console.error(`[Draft] Session ${session.id}:`, e); err = fail('start_failed'); }
    if (err) startFailed(io, session, err);
}

/** The nation draft for the clients: the draft, who sits where, and the pick's time. */
function civDraftPayload(session) {
    const cd = session.civDraft;
    if (!cd) return null;
    return {
        ...CivDraft.payload(cd.D),
        seats: session.players.map(p => ({ index: p.index, name: p.name, kind: p.kind, botAccount: !!p.playerBot })),
        turn: { total: civDraftPickMs(session), left: cd.deadline ? Math.max(0, cd.deadline - Date.now()) : null },
    };
}

/** Marathon: all abilities are drafted – start the real game with them. */
function finishDraft(io, session) {
    try {
        session.state = engine.finishDraft(session);
        session.status = 'playing';
        io.to(session.id).emit('lobby:player:updated', publicPlayers(session));
        emitGameStart(io, session);
    } catch (e) {
        console.error('Error starting game after draft', e);
        startFailed(io, session, fail('start_failed'));
    }
}

// ── Start tiles: the end of placing ───────────────────────────────────────────

/** Everyone has a start tile: the map is made and the game begins. */
function finishPlacement(io, session) {
    const st = session.placementState;
    try {
        session.gameConfig.map = engine.getEngine().tileMap(st.plan);
        session.state = engine.createGame(session);
        session.status = 'playing';
        emitGameStart(io, session);
    } catch (e) {
        console.error('Error starting game after placement', e);
        startFailed(io, session, fail('start_failed'));
    }
}

/**
 * The time for placing start tiles is up (the turn time, or PLACEMENT_MS without a turn timer):
 * the KI places the tiles still missing – as for its own seats – and the game
 * begins. Without it one player who doesn't place would hold up everyone.
 */
function placementTimeout(io, session) {
    const st = session.placementState;
    st.deadline = null;                              // once
    const E = engine.getEngine();
    for (const seat of st.humanSeats) {
        if (seat.cell != null) continue;
        const lp = session.players[seat.idx] || {};
        autoPlaceSeat(E, st.plan, seat, { civ: lp.civ, ability: lp.ability }, session.gameConfig.setup, st.rnd);
        st.placedCount++;
        console.log(`[Turn timer] Session ${session.id}: placing time up, the KI placed the start tile of ${lp.name || seat.idx}`);
    }
    finishPlacement(io, session);
}

module.exports = { civDraftTimeout, placementTimeout, civDraftPayload, startGame, advanceCivDraft, finishDraft, finishPlacement };
