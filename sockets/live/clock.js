/** The turn clock of a live game (sockets/game.js, CQ-09); the loop that ends the turns: sockets/live/timers.js. */
const engine = require('../../engine-adapter');
const config = require('../../config');

/* Turn timer (host setting gameConfig.turnTime, in seconds; 0 = no limit). When the time is up
   the turn ends as the player left it (player feedback: the KI must not change what they did in
   time); a player who isn't connected has the KI play the turn. After AFK_AFTER such turns in a
   row the KI keeps the seat until the player hands it back ('turn:reclaim'). */
const TURN_TIMES = config.TURN_TIMES;                 // client/constants.js
const AFK_AFTER = config.TURN_TIMER_AFK_AFTER;        // 3 (tests may shorten it)
const AFK_KI_LEVEL = config.KI_TAKEOVER_LEVEL;

// ── Turn timer ────────────────────────────────────────────────────────────────

const turnTimeMs = session => {
    const t = session.gameConfig && session.gameConfig.turnTime;
    return TURN_TIMES.includes(t) && t > 0 ? t * 1000 * config.TURN_TIMER_SCALE : 0;
};

/**
 * Keep session.turnClock = { key, deadline } in step with the state: a new turn (round and
 * player) of a human starts the clock, KI / bot turns and games without a limit have none.
 */
function updateTurnClock(session) {
    const S = session.state;
    if (!S || S.over || session.status !== 'playing') { session.turnClock = null; return; }
    const key = S.round + ':' + S.cur;
    if (session.turnClock && session.turnClock.key === key) return;
    const ms = turnTimeMs(session);
    const human = !engine.isAutoPlayer(S.players[S.cur]);
    const now = Date.now();
    // paused (F27): the new turn's time waits until the game goes on
    session.turnClock = session.paused
        ? { key, startedAt: now, pausedMs: 0, pausedAt: now, deadline: null, left: ms && human ? ms : null }
        : { key, startedAt: now, pausedMs: 0, pausedAt: null, deadline: ms && human ? now + ms : null };
}

/** For the clients: { total, left } in ms (left null: no clock running now), or null without a limit. */
function turnInfo(session) {
    updateTurnClock(session);
    const total = turnTimeMs(session);
    if (!total) return null;
    const tc = session.turnClock;
    if (session.paused) return { total, left: tc && tc.left != null ? tc.left : null, paused: true };
    return { total, left: tc && tc.deadline ? Math.max(0, tc.deadline - Date.now()) : null };
}

module.exports = { turnInfo, turnTimeMs, AFK_AFTER, AFK_KI_LEVEL };
