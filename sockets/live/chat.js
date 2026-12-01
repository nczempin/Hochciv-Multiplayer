/** Chat and reports in live games (utils/chat.js, utils/reports.js; sockets/game.js, CQ-09). */
const chat = require('../../utils/chat');
const reports = require('../../utils/reports');
const terms = require('../../utils/terms');
const { fail } = require('../../utils/errors');

/** @param c the connection (sockets/game.js registerHandlers) */
module.exports = function chatHandlers(c) {
    const { io, socket, on, myIndex, bound } = c;

    // ── Chat: text, emotes, map pings (utils/chat.js) ────────────────────
    on('chat:send', async (data, ack) => {
        if (c.watcher) return ack(fail('spectators_cannot_write'));
        if (!bound()) return ack(fail('not_connected'));
        // texts: only with an account, and not during a timeout of the word filter
        if (data.kind !== 'emote' && data.kind !== 'ping') {
            if (!c.me.dbUserId) return ack({ ...reports.GUEST_TEXT, guest: true });
            if (!(await terms.acceptedById(c.me.dbUserId))) return ack(terms.NEEDED);
            if (reports.muteActive(c.me.chatMute)) return ack({ ...fail('muted'), mute: c.me.chatMute });
        }
        const r = chat.build({ slot: myIndex(), name: c.me.name, uid: c.me.dbUserId }, data, `live:${c.sessionId}:${c.me.clientId}`);
        if (r.error) return ack(r);
        if (r.msg.kind === 'text') {
            const v = await reports.moderate({ source: 'live', sourceId: c.session.id, history: c.session.chat, msg: r.msg, sender: { id: c.me.dbUserId, name: c.me.name }, mute: c.me.chatMute });
            if (v) { c.me.chatMute = v.mute; return ack(v); }
        }
        c.session.chat = chat.remember(c.session.chat, r.msg, chat.LIVE_HISTORY);
        ack({ ok: true });
        io.to(c.sessionId).emit('chat:msg', r.msg);
    });

    // Report another player's message (utils/reports.js): players and spectators
    on('chat:report', async (data, ack) => {
        const who = bound() ? c.me : c.watcher;
        if (!c.session || !who) return ack(fail('not_connected'));
        const u = socket.request.user;
        const r = await reports.report({
            source: 'live', sourceId: c.session.id, history: c.session.chat, msgId: data && data.id, reason: data && data.reason,
            reporter: { id: u ? u.id : null, name: u ? u.username : who.name, slot: bound() ? myIndex() : -1 },
        }).catch(err => { console.error('[Reports]', err); return fail('server_error'); });
        ack(r);
    });
};
