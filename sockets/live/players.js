/**
 * The lobby's players as the clients see them, and the seat changes everyone is told about
 * (sockets/game.js, CQ-09).
 */
const sessions = require('../../sessions');
const config = require('../../config');

// A computer seat: KI fill-in or a bot
const isBotSeat = p => p.kind === 'bot' || p.kind === 'ki';

function publicPlayers(session) {
    return session.players.map(p => ({
        index: p.index,
        name: p.name,
        civ: p.civ,
        ability: p.ability,
        drafted: p.drafted || null,     // Marathon: the two drafted abilities
        connected: p.connected,
        mmr: p.mmr || config.BASE_MMR,
        userId: p.dbUserId || null,     // account for the player profile (client/profile.js)
        kind: p.kind,                   // 'human' | 'ki' (the client places KI seats like the server)
        botAccount: !!p.playerBot,      // a bot account plays this human seat (utils/bots.js)
        isBot: isBotSeat(p),     // computer seat (KI fill-in)
        afk: !!p.afk,                   // turn timer: the KI plays this absent player's seat
        resigned: !!p.resigned,         // gave up: the KI plays the seat to the end
        pos: Number.isInteger(p.pos) ? p.pos : null,    // turn position asked for (F34, 0-based)
        ready: !!p.ready || !!p.playerBot,      // lobby ready check; player-bots are always ready
    }));
}

/** Display names by state index: the lobby name of humans, null for KI seats (their nation is shown). */
function stateNames(session) {
    return session.state.players.map(sp => {
        const lp = session.players[sp.slot];
        return lp && lp.kind === 'human' ? lp.name : null;
    });
}

/** After re-indexing, tell every connected player their new lobby index. */
function sendIndices(io, session) {
    session.players.forEach((p, i) => {
        if (p.socketId) io.to(p.socketId).emit('session:index', { playerIndex: i, hostIndex: session.hostIndex });
    });
}

/**
 * Everyone back in the lobby (a rematch, a failed start after placement / Marathon draft):
 * players who left are no longer in it, everyone else gets their new seat; spectators keep
 * watching – the lobby, then the next game.
 */
function emitRematch(io, session, error) {
    const msg = { hostIndex: session.hostIndex, players: publicPlayers(session), gameConfig: sessions.publicGameConfig(session.gameConfig), ...error };
    session.players.forEach((p, i) => {
        if (p.socketId) io.to(p.socketId).emit('session:rematch', { playerIndex: i, ...msg });
    });
    for (const w of session.spectators || []) {
        if (w.connected && w.socketId) io.to(w.socketId).emit('session:rematch', { playerIndex: -1, spectator: true, ...msg });
    }
}

/** A seat left the lobby: everyone gets who it was, the seats now and the host. */
function emitPlayerLeft(io, session, playerIndex, name) {
    io.to(session.id).emit('player:left', { playerIndex, name, players: publicPlayers(session), newHostIndex: session.hostIndex });
}

/** A lobby player was removed at `removedIndex` – keep hostIndex pointing at the same player. */
function fixHostAfterRemoval(session, removedIndex) {
    if (session.hostIndex > removedIndex) session.hostIndex--;
    if (session.hostIndex >= session.players.length) session.hostIndex = 0;
}

/**
 * R-12: a lobby seat whose player stayed away for LOBBY_GRACE_MS is given up – as a disconnect in
 * the lobby used to do at once. Nobody left: the lobby is closed; the host gone: the next
 * connected player takes over.
 */
function lobbyGraceOver(io, session, player, since) {
    // back in the meantime (perhaps gone again since: then that later timer decides)
    if (player.connected || player.offlineSince !== since || session.status !== 'lobby' || sessions.getSession(session.id) !== session) return;
    const playerIndex = session.players.indexOf(player);
    if (playerIndex === -1) return;
    const wasHost = playerIndex === session.hostIndex;
    sessions.kickPlayer(session.id, playerIndex, true);
    const next = session.players.findIndex(p => p.kind === 'human' && p.connected);
    if (next === -1) {
        io.to(session.id).emit('session:kicked', { reason: 'Der Host hat die Lobby geschlossen.' });
        sessions.removeSession(session.id);
        return;
    }
    if (wasHost) session.hostIndex = next;
    else fixHostAfterRemoval(session, playerIndex);
    emitPlayerLeft(io, session, playerIndex, player.name);
    sendIndices(io, session);
}

module.exports = { isBotSeat, stateNames, publicPlayers, sendIndices, emitRematch, emitPlayerLeft, fixHostAfterRemoval, lobbyGraceOver };
