/** The lobby's events: kick, settings, nation, ready, start, rematch (sockets/game.js, CQ-09). */
const sessions = require('../../sessions');
const engine = require('../../engine-adapter');
const BotFilter = require('../../utils/botfilter');
const { publicPlayers, sendIndices, emitRematch, emitPlayerLeft, fixHostAfterRemoval } = require('./players');
const { startGame } = require('./start');

/** @param c the connection (sockets/game.js registerHandlers) */
module.exports = function lobbyHandlers(c) {
    const { io, onPlayer, myIndex, isHost } = c;

    // ── Kick Player (Host only) ──────────────────────────────────────────
    onPlayer('session:kick', (data, ack) => {
        if (!isHost()) return ack({ error: 'Nur der Host kann kicken.' });
        sessions.recordActivity(c.sessionId);

        const targetIndex = data.playerIndex;
        if (!Number.isInteger(targetIndex) || targetIndex === myIndex()) return ack({ error: 'Ungültiger Spieler.' });
        const kickedPlayer = c.session.players[targetIndex];

        if (sessions.kickPlayer(c.sessionId, targetIndex)) {
            sessions.banFromSession(c.session, kickedPlayer);     // no rejoin (R-23)
            // If the kicked player is currently connected, disconnect them
            if (kickedPlayer && kickedPlayer.socketId) {
                const targetSocket = io.sockets.sockets.get(kickedPlayer.socketId);
                if (targetSocket) {
                    targetSocket.emit('session:kicked');
                    targetSocket.leave(c.sessionId);
                }
            }
            fixHostAfterRemoval(c.session, targetIndex);

            ack({ ok: true });
            emitPlayerLeft(io, c.session, targetIndex, kickedPlayer ? kickedPlayer.name : 'Spieler');
            sendIndices(io, c.session);
        } else {
            ack({ error: 'Konnte Spieler nicht kicken.' });
        }
    });

    // ── Update Lobby Config (Host only) ──────────────────────────────────
    onPlayer('lobby:config', (newConfig, ack) => {
        if (!isHost()) return ack({ error: 'Nur der Host kann Einstellungen ändern.' });
        sessions.recordActivity(c.sessionId);

        // the values are checked in sessions.cleanHostConfig (via updateConfig).
        // A custom map comes from the host's browser: only a checked, clean copy is kept
        if (newConfig && newConfig.customMap !== undefined) {
            const r = engine.checkCustomMap(newConfig.customMap);
            if (r.error) return ack({ error: r.error });
            newConfig = { ...newConfig, customMap: r.map };
        }
        const updated = sessions.updateConfig(c.sessionId, newConfig);
        if (updated) {
            ack({ ok: true });
            io.to(c.sessionId).emit('lobby:config:update', updated);
            // a nation the game no longer offers (experimental ones switched off, another map,
            // no wonders) becomes a random one
            const offered = new Set(engine.civsFor(updated).map(civ => civ.k));
            const out = c.session.players.filter(p => p.civ && p.civ !== 'random' && p.civ !== 'zufall' && !offered.has(p.civ));
            out.forEach(p => { p.civ = 'random'; p.ability = 'random'; });
            // ready check (F17): new settings have to be confirmed again
            const wasReady = c.session.players.some(p => p.ready);
            c.session.players.forEach(p => { p.ready = false; });
            // one update for both
            if (out.length || wasReady) io.to(c.sessionId).emit('lobby:player:updated', publicPlayers(c.session));
        } else {
            ack({ error: 'Konnte Einstellungen nicht aktualisieren.' });
        }
    });

    // ── Update Player Config (Lobby) ─────────────────────────────────────
    onPlayer('lobby:player:update', (updates, ack) => {
        if (c.session.status !== 'lobby') return ack({ error: 'Spiel läuft bereits.' });
        sessions.recordActivity(c.sessionId);
        // Turn position (F34): one player per position
        if (updates && Number.isInteger(updates.pos) && c.session.players.some(p => p !== c.me && p.pos === updates.pos))
            return ack({ error: 'Diese Position ist schon vergeben.' });
        // Nation and ability must exist in the engine and belong together (a new nation resets
        // the ability, so only the nation counts then)
        if (updates && (updates.civ !== undefined || updates.ability !== undefined)) {
            const civ = updates.civ !== undefined ? updates.civ : c.me.civ;
            const ability = updates.civ !== undefined && updates.civ !== c.me.civ ? 'basis'
                : (updates.ability !== undefined ? updates.ability : c.me.ability);
            const bad = engine.checkCivChoice(civ, ability, c.session.gameConfig);
            if (bad) return ack({ error: bad });
        }

        const updated = sessions.updatePlayer(c.sessionId, myIndex(), updates);
        if (updated) {
            ack({ ok: true });
            io.to(c.sessionId).emit('lobby:player:updated', publicPlayers(c.session));
        } else {
            ack({ error: 'Konnte Einstellungen nicht aktualisieren.' });
        }
    });

    // ── Ready check (F17): a player confirms the lobby; the host may start anyway ──
    onPlayer('lobby:ready', (data, ack) => {
        if (c.session.status !== 'lobby') return ack({ error: 'Spiel läuft bereits.' });
        sessions.recordActivity(c.sessionId);
        c.me.ready = data.ready !== false;
        ack({ ok: true, ready: c.me.ready });
        io.to(c.sessionId).emit('lobby:player:updated', publicPlayers(c.session));
    });

    // ── Start the game (host only) ───────────────────────────────────────
    onPlayer('game:start', async (_data, ack) => {
        if (!isHost())
            return ack({ error: 'Nur der Host kann das Spiel starten.' });
        if (c.session.status !== 'lobby')
            return ack({ error: 'Spiel läuft bereits.' });
        // the bot filter's "friends of the host" for the host now (utils/botfilter.js)
        try { await BotFilter.refreshSeats(c.session); } catch (e) { console.error('[Start] bot friends', e); }
        if (c.session.status !== 'lobby') return ack({ error: 'Spiel läuft bereits.' });
        const err = startGame(io, c.session);
        ack(err ? { error: err } : { ok: true });
    });

    // ── Rematch (host only): the finished game goes back to its lobby ─────
    onPlayer('session:rematch', (_data, ack) => {
        if (!isHost()) return ack({ error: 'Nur der Host kann eine Revanche starten.' });
        const r = sessions.resetForRematch(c.sessionId);
        if (typeof r === 'string') return ack({ error: r });
        ack({ ok: true });
        emitRematch(io, c.session);
    });
};
