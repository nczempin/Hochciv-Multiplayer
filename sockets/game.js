/**
 * Live games over Socket.IO. The events are registered per area in sockets/live/ (CQ-09):
 *
 *   connect.js  binding a socket to a seat or a spectator place, disconnect
 *   lobby.js    kick, settings, nation, ready, start, rematch
 *   play.js     drafts, moves, placement, turn timer, pause, Korrespondenzspiel, report, resign
 *   chat.js     chat and reports
 *
 * and the game logic behind them: players.js (the lobby's players for the clients), start.js
 * (the start up to the first turn), state.js (the state to the clients, the end check),
 * clock.js (the turn clock), timers.js (heartbeat and turn timer loops), result.js (the end:
 * results, MMR, statistics).
 */
const sessions = require('../sessions');
const { User } = require('../models');
const AsyncService = require('../async/service');
const { publicPlayers } = require('./live/players');
const { processGameOverMmr } = require('./live/result');
const { startGame } = require('./live/start');
const { startTimers, stopTimers } = require('./live/timers');
const { fail } = require('../utils/errors');

// the event handlers by area, each called once per connection
const AREAS = [require('./live/connect'), require('./live/lobby'), require('./live/play'), require('./live/chat')];

/**
 * Register a socket event handler that cannot take the process down: the payload is
 * always an object, `ack` is always a function and any exception is logged and acked.
 */
function on(socket, event, handler) {
    socket.on(event, (data, ack) => {
        const reply = typeof ack === 'function' ? ack : () => { };
        const payload = data && typeof data === 'object' && !Array.isArray(data) ? data : {};
        try {
            const r = handler(payload, reply);
            if (r && typeof r.catch === 'function') {
                r.catch(err => { console.error(`[Socket] ${event} failed:`, err); reply(fail('server_error')); });
            }
        } catch (err) {
            console.error(`[Socket] ${event} failed:`, err);
            reply(fail('server_error'));
        }
    });
}

/**
 * Register Socket.IO event handlers on the given server instance.
 * @param {import('socket.io').Server} io
 */
module.exports = function registerHandlers(io) {

    io.on('connection', (socket) => {
        // The connection, shared by the areas: its session and its seat change with
        // 'session:connect' (sockets/live/connect.js), so they are always read from here
        const c = {
            io,
            socket,
            sessionId: null,
            session: null,
            me: null,           // this socket's player object in session.players
            watcher: null,      // … or its spectator object in session.spectators (spectator mode)
        };
        // Players are re-indexed when someone leaves the lobby, so the index is always looked up
        c.myIndex = () => (c.session ? c.session.players.indexOf(c.me) : -1);
        c.bound = () => !!c.session && c.myIndex() !== -1;
        c.isHost = () => c.bound() && c.myIndex() === c.session.hostIndex;
        c.on = (event, handler) => on(socket, event, handler);
        // an event only a seated player may send: the handler runs only when bound
        c.onPlayer = (event, handler) => c.on(event, (data, ack) =>
            c.bound() ? handler(data, ack) : ack(fail('not_connected')));

        for (const area of AREAS) area(c);
    });
    startTimers(io);
};

/**
 * The server shuts down (SIGTERM / SIGINT: a deploy, Watchtower, a reboot – server.js): every
 * running live game goes on as a Korrespondenzspiel, as if its host had chosen "Als Korrespondenzspiel
 * fortsetzen" (F27, async/service.js fromLive). Its host is the session's host if they have an
 * account, else the first other player with one. A game without any player with an account
 * can't be one (Korrespondenzspiele need an account) and is lost, as before. The players get
 * 'game:toAsync' with `restart: true` (client/pause.js waits for the server to be back).
 * Returns [{ session, asyncId } | { session, error }].
 */
async function convertAllOnShutdown(io) {
    const out = [];
    for (const session of sessions.getAllSessions()) {
        const id = session.id;
        const S = session.state;
        if (session.status !== 'playing' || !S || S.over || session.converting || session.converted) continue;
        // Arena tournament fixtures are retried live after restart instead of converting to async games
        if (session.gameConfig && session.gameConfig.isArenaTournament === true) continue;
        const account = p => p && p.kind === 'human' && p.dbUserId && !p.resigned;
        const lp = [session.players[session.hostIndex]].concat(session.players).find(account);
        if (!lp) { out.push({ session: id, error: 'no account' }); continue; }
        session.converting = true;
        let r;
        try {
            const user = await User.findByPk(lp.dbUserId);
            r = user ? await AsyncService.fromLive(user, session, { restart: true }) : { error: 'account gone' };
        } catch (err) {
            r = { error: err.message || String(err) };
        }
        if (r.error) {
            session.converting = false;
            console.error(`[Shutdown] Session ${id} not converted: ${r.error}`);
            out.push({ session: id, error: r.error });
            continue;
        }
        session.converted = r.id;
        session.turnClock = null;
        console.log(`[Shutdown] Session ${id} → Korrespondenzspiel ${r.id}`);
        io.to(id).emit('game:toAsync', { asyncId: r.id, by: lp.dbUsername || lp.name, guests: r.guests, restart: true });
        out.push({ session: id, asyncId: r.id });
    }
    return out;
}

module.exports.convertAllOnShutdown = convertAllOnShutdown;
module.exports.stopTimers = stopTimers;
// for tests/score
module.exports.processGameOverMmr = processGameOverMmr;
// for the matchmaking (sockets/match.js)
module.exports.startGame = startGame;
module.exports.publicPlayers = publicPlayers;
