/** The game state to the clients: start, updates, statistics, summaries, the end check (sockets/game.js, CQ-09). */
const engine = require('../../engine-adapter');
const Stats = require('../../utils/stats');
const Replay = require('../../utils/replay');
const Summary = require('../../utils/summary');
const Scenes = require('../../utils/scenes');
const { stateNames } = require('./players');
const { turnInfo } = require('./clock');
const { processGameOverMmr } = require('./result');

/** After every change of the game state: the new state to everybody, then the end check. */
function afterStateChange(io, session) {
    broadcastState(io, session);
    checkGameOver(io, session);
}

/** Finish the game once: notify everyone and record history / MMR. */
function checkGameOver(io, session) {
    if (!session.state.over || session.gameOverProcessed || session.converted) return;
    session.gameOverProcessed = true;
    session.status = 'finished';
    recordStats(session, true);
    io.to(session.id).emit('game:over', session.state.over);
    io.to(session.id).emit('game:stats', { stats: Stats.publicStats(session.stats) });
    // Always record history, calculate MMR only if ranked
    const isRanked = session.gameConfig && session.gameConfig.ranked === true;
    processGameOverMmr(session, io, isRanked);
}

/** Send every connected player the fresh game state and their own state index (spectators: -1). */
function emitGameStart(io, session) {
    recordStats(session, false);            // the start is the first point / frame
    session.players.forEach((lobbyPlayer, lobbyIndex) => {
        if (lobbyPlayer.socketId) {
            const finalIndex = engine.stateIndexOf(session.state, lobbyIndex, lobbyPlayer);
            io.to(lobbyPlayer.socketId).emit('game:start', gameStartPayload(session, finalIndex));
        }
    });
    for (const w of session.spectators || []) {
        if (!w.connected || !w.socketId) continue;
        io.to(w.socketId).emit('game:start', gameStartPayload(session, -1));
    }
    session.startSnapshot = null;           // the game runs: no way back to the lobby (R-09)
}

/**
 * The 'game:start' message for state index `idx` (-1: a spectator) – at the start, on a
 * reconnect and for spectators alike; `extra`: more fields for this one receiver.
 */
function gameStartPayload(session, idx, extra) {
    return {
        state: engine.stateForPlayer(session.state, idx),
        yourIndex: idx, rev: session.rev || 0,
        turn: turnInfo(session), paused: session.paused || null,
        ...extra,
    };
}

/** Statistics over the rounds (utils/stats.js) and the replay frame of a new turn (utils/replay.js). */
function recordStats(session, final) {
    const S = session.state;
    if (!S) return;
    try {
        session.stats = Stats.record(session.stats, engine.getEngine(), S, stateNames(session), final);
    } catch (err) {
        console.error(`[Stats] Recording failed in session ${session.id}:`, err);
    }
    try {
        session.replay = Replay.addLive(session.replay, S);
    } catch (err) {
        console.error(`[Replay] Recording failed in session ${session.id}:`, err);
    }
    try {
        session.marks = Summary.track(session.marks, engine.getEngine(), S);
    } catch (err) {
        console.error(`[Summary] Tracking failed in session ${session.id}:`, err);
    }
}

/**
 * "Since your last turn" (utils/summary.js): when a human's turn begins, what happened since
 * their last one – sent once with that state update (public information, derived from the state).
 */
function turnSummary(session) {
    const S = session.state;
    const key = S.round + ':' + S.cur;
    if (session.summaryKey === key) return undefined;
    session.summaryKey = key;
    session.lastSummary = null;
    if (S.over || engine.isAutoPlayer(S.players[S.cur])) return undefined;
    try {
        session.lastSummary = Summary.summarize(engine.getEngine(), S, session.marks, S.cur);
    } catch (err) {
        console.error(`[Summary] Failed in session ${session.id}:`, err);
    }
    return session.lastSummary || undefined;
}

function broadcastState(io, session) {
    if (!session || !session.state) return;
    recordStats(session, false);
    session.rev = (session.rev || 0) + 1;       // every update a new rev (the heartbeat repeats it)
    const summary = turnSummary(session);
    const scenes = newScenes(session);
    // Running stateForPlayer(-1) first triggers ensureOracleEvent(session.state) if any player owns 'orakel'.
    const baseState = engine.stateForPlayer(session.state, -1);

    if (!session.state.evNext) {
        // Broadcast universally to everyone in the room when no per-player evNext exists.
        io.to(session.id).emit('state:update', statePayload(session, { summary, scenes, state: baseState }));
        return;
    }

    session.players.forEach((lobbyPlayer, lobbyIndex) => {
        if (!lobbyPlayer.socketId) return;
        const finalIndex = engine.stateIndexOf(session.state, lobbyIndex, lobbyPlayer);
        io.to(lobbyPlayer.socketId).emit('state:update', statePayload(session, {
            summary, scenes, state: engine.stateForPlayer(session.state, finalIndex),
        }));
    });
    for (const w of session.spectators || []) {
        if (!w.connected || !w.socketId) continue;
        io.to(w.socketId).emit('state:update', statePayload(session, { summary, scenes, state: baseState }));
    }
}

/**
 * The state update: `rev` numbers the updates of a game (sockets/game.js broadcastState). A resync
 * (state:request) carries the same rev, without summary and scenes – they were sent once.
 */
function statePayload(session, { summary, scenes, resync, pi = -1, state } = {}) {
    return {
        state: state ?? engine.stateForPlayer(session.state, pi),
        rev: session.rev || 0,
        currentPlayer: session.state.cur,
        round: session.state.round,
        turn: turnInfo(session), paused: session.paused || null,
        summary, scenes,
        ...(resync ? { resync: true } : {}),
    };
}

/**
 * The scenes since the last broadcast (utils/scenes.js, client/scenes.js): everyone in the room
 * watches the game live, so each update carries only what is new, and nothing older is kept.
 */
function newScenes(session) {
    const log = Scenes.logOf(session.state);
    if (!log) return undefined;
    try {
        const chain = Scenes.chain(log, { afterN: log.sent || log.n0 });
        log.sent = Scenes.lastN(log);
        Scenes.fold(log, log.frames.length);
        return chain || undefined;
    } catch (err) {
        console.error(`[Scenes] Failed in session ${session.id}:`, err);
        return undefined;
    }
}

module.exports = { emitGameStart, afterStateChange, broadcastState, gameStartPayload, statePayload };
