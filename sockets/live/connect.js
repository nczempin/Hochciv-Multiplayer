/** Binding a socket to a seat or a spectator place, and giving it up (sockets/game.js, CQ-09). */
const sessions = require('../../sessions');
const { publicGameConfig } = sessions;
const engine = require('../../engine-adapter');
const config = require('../../config');
const Stats = require('../../utils/stats');
const { publicPlayers, sendIndices, emitPlayerLeft, fixHostAfterRemoval, lobbyGraceOver } = require('./players');
const { gameStartPayload } = require('./state');
const { civDraftPayload, placementPayloadFor } = require('./start');
const { fail } = require('../../utils/errors');

/** @param c the connection (sockets/game.js registerHandlers) */
module.exports = function connectHandlers(c) {
    const { io, socket, on, myIndex } = c;

    // ── Authenticate / bind to a session ─────────────────────────────────
    // The seat is found by the client's secret clientId (from /api/sessions or /join),
    // never by an index the client picks.
    on('session:connect', (data, ack) => {
        const s = sessions.getSession(data.sessionId);
        if (!s) return ack(fail('session_not_found'));
        // the sessionId is only known to who joined; compared in constant time (R-16)
        if (!sessions.passwordMatches(s, data.password)) return ack(fail('lobby_password_wrong'));
        const player = typeof data.clientId === 'string'
            ? s.players.find(p => p.kind === 'human' && p.clientId === data.clientId) : null;
        const spectator = !player && typeof data.clientId === 'string'
            ? (s.spectators || []).find(w => w.clientId === data.clientId) : null;
        if (spectator) return watch(s, spectator, ack);
        if (!player) return ack(fail('invalid_player_rejoin'));
        // A bot account plays only the seat it joined as a bot, and that seat only it
        // (sessions.js playerBotPolicy) – a bot can't come in as a guest and log in afterwards
        const u = socket.request.user;
        const isBotUser = !!u && u.accountType === 'bot';
        if (isBotUser !== !!player.playerBot || (player.playerBot && player.botUserId !== u.id))
            return ack(fail(isBotUser ? 'bot_accounts_join_as_bot' : 'seat_player_bot'));
        // Once the game has started, a seat belongs to the account that held it at the start:
        // reconnecting with the same clientId from another account would book the result
        // (MMR) to that account (R-02 of the findings report).
        const started = s.status !== 'lobby';
        if (!started && u && sessions.isBanned(s, player.clientId, u.id)) {
            // joined with a new tab as a guest, then logged in with the kicked account (R-23)
            const idx = s.players.indexOf(player);
            if (sessions.kickPlayer(s.id, idx, true)) {
                fixHostAfterRemoval(s, idx);
                emitPlayerLeft(io, s, idx, player.name);
                sendIndices(io, s);
            }
            return ack(sessions.BANNED);
        }
        if (started && u && player.dbUserId && u.id !== player.dbUserId)
            return ack(fail('seat_other_account'));

        // Bound to another session (or another seat) before: give that one up first (R-08)
        if (c.session && (c.session !== s || (c.me && c.me !== player) || c.watcher)) release();
        c.sessionId = s.id;
        c.session = s;
        c.me = player;
        c.watcher = null;
        const playerIndex = myIndex();

        sessions.recordActivity(c.sessionId);

        const host = s.players[s.hostIndex];
        const oldHostOffline = !host || !host.connected;

        // Mark connected
        c.me.connected = true;
        c.me.socketId = socket.id;
        // the account is taken over in the lobby only; after the start it stays bound (R-02)
        if (socket.request.user && !started) {
            c.me.dbUserId = socket.request.user.id;
            c.me.dbUsername = socket.request.user.username;
            c.me.mmr = socket.request.user.mmr;
            // a bot account counts as its owner in ranked games (startGame)
            c.me.dbOwnerId = socket.request.user.ownerId || null;
        }

        // Reclaim host if the lobby was abandoned
        if (oldHostOffline && s.hostIndex !== playerIndex) {
            s.hostIndex = playerIndex;
        }

        // Join a Socket.IO room for this session
        socket.join(c.sessionId);

        ack({ ok: true, playerIndex, status: s.status, players: publicPlayers(s), gameConfig: publicGameConfig(s.gameConfig), hostIndex: s.hostIndex, spectators: sessions.spectatorCount(s) });
        socket.emit('chat:history', { list: s.chat || [], guest: !c.me.dbUserId, mute: c.me.chatMute || null });

        // Tell everyone a player (re-)connected
        io.to(c.sessionId).emit('player:joined', {
            playerIndex,
            name: c.me.name,
            civ: c.me.civ,
            players: publicPlayers(s),
            newHostIndex: s.hostIndex
        });

        // A lobby of the matchmaking starts as soon as everyone is there (sockets/match.js)
        if (s.match && s.match.onConnect) s.match.onConnect();

        // Tile placement in progress: send masked placement plan (only own tile if already placed)
        if (s.status === 'placement' && s.placementState) {
            socket.emit('placement:start', placementPayloadFor(s, playerIndex));
        }

        // Marathon draft in progress: show the reconnecting player the draft screen
        if (s.status === 'draft' && s.draft) {
            socket.emit('draft:update', engine.draftPayload(s));
        }
        // Nation draft (F34) in progress
        if (s.status === 'civdraft' && s.civDraft) socket.emit('civdraft:update', civDraftPayload(s));

        if (s.status === 'finished' && s.stats) socket.emit('game:stats', { stats: Stats.publicStats(s.stats) });
        if (s.status === 'finished' && s.gameRecord) socket.emit('game:record', s.gameRecord);

        // If game is already playing, send current state to the reconnecting player right away
        if (s.status === 'playing' && s.state) {
            const sortedStateIndex = engine.stateIndexOf(s.state, playerIndex, c.me);
            socket.emit('game:start', gameStartPayload(s, sortedStateIndex, {
                // back in the middle of one's own turn: its summary again
                summary: s.lastSummary && s.lastSummary.me === sortedStateIndex ? s.lastSummary : undefined,
            }));
        }
    });

    /** Spectator mode: bind this socket as a viewer – sees everything, can't act or write. */
    function watch(s, w, ack) {
        if (c.session && (c.session !== s || c.me || c.watcher !== w)) release();     // R-08
        c.sessionId = s.id;
        c.session = s;
        c.me = null;
        c.watcher = w;
        w.connected = true;
        w.socketId = socket.id;
        socket.join(c.sessionId);
        ack({ ok: true, spectator: true, playerIndex: -1, status: s.status, players: publicPlayers(s), gameConfig: publicGameConfig(s.gameConfig), hostIndex: s.hostIndex, spectators: sessions.spectatorCount(s) });
        socket.emit('chat:history', { list: s.chat || [] });
        io.to(c.sessionId).emit('spectators:update', { count: sessions.spectatorCount(s) });
        if (s.status === 'placement' && s.placementState) socket.emit('placement:start', { spectator: true });
        if (s.status === 'draft' && s.draft) socket.emit('draft:update', engine.draftPayload(s));
        if (s.status === 'civdraft' && s.civDraft) socket.emit('civdraft:update', civDraftPayload(s));
        if (s.status === 'playing' && s.state) {
            socket.emit('game:start', gameStartPayload(s, -1));
        }
    }

    /**
     * Give up this socket's seat or spectator place: on disconnect, and before the socket binds
     * to another session (R-08 – otherwise the old seat stayed "connected" with a dead socket,
     * the socket kept getting the old room's updates and the old game never handed over host).
     */
    function release() {
        const s = c.session, sid = c.sessionId, p = c.me, w = c.watcher;
        c.session = null; c.sessionId = null; c.me = null; c.watcher = null;
        if (!s) return;
        socket.leave(sid);
        if (w) {
            if (w.socketId !== socket.id) return;     // replaced by a newer connection
            w.connected = false;
            w.socketId = null;
            io.to(sid).emit('spectators:update', { count: sessions.spectatorCount(s) });
            return;
        }
        // Ignore if this socket was kicked or replaced by a newer connection of the same player
        const playerIndex = p ? s.players.indexOf(p) : -1;
        if (playerIndex === -1 || p.socketId !== socket.id) return;
        p.connected = false;
        p.socketId = null;

        if (s.status === 'lobby') {
            // R-12: a reload, a short network drop or a phone in the background must not cost
            // the seat – it stays (shown as offline) and is only given up after a grace period
            io.to(sid).emit('lobby:player:updated', publicPlayers(s));
            const since = p.offlineSince = Date.now();
            const t = setTimeout(() => lobbyGraceOver(io, s, p, since), config.LOBBY_GRACE_MS);
            if (t.unref) t.unref();
            return;
        }
        if (s.hostIndex === playerIndex) {
            const nextHost = s.players.find(q => q.connected && q !== p);
            if (nextHost) s.hostIndex = s.players.indexOf(nextHost);
        }
        emitPlayerLeft(io, s, playerIndex, p.name);
    }

    // ── Disconnect ───────────────────────────────────────────────────────
    socket.on('disconnect', () => {
        try {
            release();
        } catch (err) {
            console.error('[Socket] disconnect failed:', err);
        }
    });
};
