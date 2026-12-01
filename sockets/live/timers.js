/**
 * The loops of the live games, one each per process: the heartbeat and the turn timer
 * (sockets/game.js, CQ-09).
 */
const sessions = require('../../sessions');
const engine = require('../../engine-adapter');
const { publicPlayers } = require('./players');
const { AFK_AFTER, AFK_KI_LEVEL } = require('./clock');
const { afterStateChange, broadcastState } = require('./state');
const { civDraftTimeout, placementTimeout } = require('./start');

const HEARTBEAT_MS = Number(process.env.LIVE_HEARTBEAT_MS) || 15000;   // state:rev to every running live game
const SAFETY_TICKS = 4;              // every 4th heartbeat (60 s) the full state again …
const SAFETY_RESYNC_MS = 60000;      // … to games played in the last minute

// The heartbeat and turn timer loops: one each per process, started by registerHandlers
const timers = { sync: null, turn: null };

function startTimers(io) {
    // Every 15 s a heartbeat with the state's rev (a few bytes): a client that missed an update
    // asks for the state ('state:request'). The full state goes out again only as a safety net,
    // every 60 s to games played in the last minute (scalability P1.8).
    if (!timers.sync) {
        let tick = 0;
        timers.sync = setInterval(() => {
            const now = Date.now();
            const full = ++tick % SAFETY_TICKS === 0;
            for (const session of sessions.getAllSessions()) {
                if (session.status === 'playing' && session.state) {
                    try {
                        if (full && now - session.lastActivity < SAFETY_RESYNC_MS) broadcastState(io, session);
                        else io.to(session.id).emit('state:rev', { rev: session.rev || 0 });
                    } catch (err) {
                        console.error(`[Sync] Error syncing session ${session.id}:`, err);
                    }
                }
            }
        }, HEARTBEAT_MS);
        // like the turn timer: the loop alone must not keep the process alive (tests, shutdown)
        timers.sync.unref();
    }
    // Turn timer: once a second, end the turns whose time is up
    if (!timers.turn) {
        timers.turn = setInterval(() => {
            const now = Date.now();
            for (const session of sessions.getAllSessions()) {
                const cd = session.status === 'civdraft' && session.civDraft;
                if (cd && cd.deadline && now >= cd.deadline) {
                    try { civDraftTimeout(io, session); } catch (err) { console.error(`[Turn timer] Draft timeout in session ${session.id}:`, err); }
                    continue;
                }
                const ps = session.status === 'placement' && session.placementState;
                if (ps && ps.deadline && now >= ps.deadline) {
                    try { placementTimeout(io, session); } catch (err) { console.error(`[Turn timer] Placement timeout in session ${session.id}:`, err); }
                    continue;
                }
                const tc = session.turnClock;
                if (!tc || !tc.deadline || now < tc.deadline) continue;
                try {
                    timeOutTurn(io, session);
                } catch (err) {
                    console.error(`[Turn timer] Error in session ${session.id}:`, err);
                }
            }
        }, 1000);
        timers.turn.unref();
    }
}

/** Stop the loops above – for tests; stopTimers('sync') stops the heartbeat only. */
function stopTimers(...which) {
    for (const k of which.length ? which : Object.keys(timers)) { clearInterval(timers[k]); timers[k] = null; }
}

/**
 * The current player's time is up. Connected: the turn ends as they left it, the KI does
 * nothing for them (engine.endTurnAsIs). Not connected: the KI plays the rest of the turn.
 * After AFK_AFTER such turns in a row the KI keeps the seat – unless nobody else would be left
 * to play, then only this turn is played for them.
 */
function timeOutTurn(io, session) {
    const S = session.state;
    session.turnClock.deadline = null;              // once per turn
    if (!S || S.over || session.status !== 'playing') return;
    const pi = S.cur;
    if (engine.isAutoPlayer(S.players[pi])) return;
    const lp = session.players.find((p, i) => engine.stateIndexOf(S, i, p) === pi);
    if (!lp) return;

    lp.missedTurns = (lp.missedTurns || 0) + 1;
    const othersActive = session.players.some(p => p !== lp && p.kind === 'human' && !p.afk && !p.resigned);
    lp.afk = lp.missedTurns >= AFK_AFTER && othersActive;
    const level = session.gameConfig.ranked ? AFK_KI_LEVEL.ranked : AFK_KI_LEVEL.normal;
    console.log(`[Turn timer] Session ${session.id}: time up for ${lp.name} (${lp.missedTurns} in a row${lp.afk ? ', KI keeps the seat' : ''})`);

    sessions.recordActivity(session.id);
    const asIs = !lp.afk && lp.connected && !!lp.socketId;
    if (lp.socketId) io.to(lp.socketId).emit('turn:timeout', { afk: lp.afk, asIs });
    engine.attachScenes(S, session);
    const changed = () => afterStateChange(io, session);
    if (asIs) engine.endTurnAsIs(S, changed);
    else engine.finishTurnForAbsent(S, level, lp.afk, changed);
    if (lp.afk) io.to(session.id).emit('lobby:player:updated', publicPlayers(session));
    afterStateChange(io, session);
}

module.exports = { startTimers, stopTimers };
