/** The running game's events: drafts, moves, placement, turn timer, pause, Korrespondenzspiel, report, resign (sockets/game.js, CQ-09). */
const sessions = require('../../sessions');
const AsyncService = require('../../async/service');
const engine = require('../../engine-adapter');
const Stats = require('../../utils/stats');
const Resign = require('../../utils/resign');
const CivDraft = require('../../utils/civdraft');
const { publicPlayers } = require('./players');
const { turnInfo, AFK_KI_LEVEL } = require('./clock');
const { afterStateChange, broadcastState, statePayload } = require('./state');
const { advanceCivDraft, finishDraft, finishPlacement } = require('./start');
const { fail } = require('../../utils/errors');
const Batch = require('../../utils/batch');

/** @param c the connection (sockets/game.js registerHandlers) */
module.exports = function playHandlers(c) {
    const { io, socket, on, onPlayer, myIndex, bound, isHost } = c;

    // ── Marathon draft: a human picks an ability ─────────────────────────
    onPlayer('draft:pick', (data, ack) => {
        if (c.session.status !== 'draft') return ack(fail('no_draft'));
        sessions.recordActivity(c.sessionId);

        const err = engine.draftPick(c.session, myIndex(), data.id);
        if (err) return ack(err);
        ack({ ok: true });

        if (engine.isDraftDone(c.session)) return finishDraft(io, c.session);
        io.to(c.sessionId).emit('draft:update', engine.draftPayload(c.session));
    });

    // ── Nation draft (F34): a human picks a nation (and its ability) ────────
    onPlayer('civdraft:pick', (data, ack) => {
        if (c.session.status !== 'civdraft' || !c.session.civDraft) return ack(fail('no_draft'));
        sessions.recordActivity(c.sessionId);
        const err = CivDraft.pick(c.session.civDraft.D, myIndex(), String(data.id),
            data.ability == null ? null : String(data.ability), engine.civsFor(c.session.gameConfig), Math.random);
        if (err) return ack(err);
        ack({ ok: true });
        advanceCivDraft(io, c.session);
    });

    // ── Game action ──────────────────────────────────────────────────────
    onPlayer('action', (data, ack) => {
        if (c.session.status !== 'playing')
            return ack(fail('game_not_running'));
        if (!c.session.state)
            return ack(fail('game_state_missing'));
        if (typeof data.type !== 'string') return ack(fail('invalid_action'));
        const params = data.params && typeof data.params === 'object' ? data.params : {};

        const finalIndex = engine.stateIndexOf(c.session.state, myIndex(), c.me);

        if (c.me.resigned) return ack(fail('resigned'));
        if (c.session.paused) return ack(fail('game_paused'));
        if (c.session.converting) return ack(fail('converting_to_async'));
        if (c.session.state.cur !== finalIndex)
            return ack(fail('not_your_turn'));

        engine.attachScenes(c.session.state, c.session);      // what everybody sees played (utils/scenes.js)
        const err = engine.applyAction(c.session.state, finalIndex, data.type, params, () => {
            afterStateChange(io, c.session);
        });
        // Refused (F30): the client already played the move on its own copy, so it gets the
        // authoritative state back with the reason and puts its board back.
        if (err) return ack({ ...err, state: engine.stateForPlayer(c.session.state, finalIndex), rev: c.session.rev || 0 });

        sessions.recordActivity(c.sessionId);
        c.me.missedTurns = 0;             // acting is being there (turn timer)
        ack({ ok: true });

        // Re-sync all connected clients immediately after a valid action
        afterStateChange(io, c.session);
    });

    // ── Batch game actions (action chain) ────────────────────────────────
    const handleBatchActions = (data, ack) => {
        const receivedAt = Date.now();
        if (!bound()) return ack({ ok: false, error: 'Nicht verbunden.', applied: 0, receivedAt });
        if (c.session.status !== 'playing')
            return ack({ ok: false, error: 'Spiel läuft nicht.', applied: 0, receivedAt });
        if (!c.session.state)
            return ack({ ok: false, error: 'Spielstatus fehlt.', applied: 0, receivedAt });

        const batch = Batch.validateBatch(data.actions);
        if (batch.error) return ack({ ok: false, error: batch.error, applied: 0, receivedAt });

        const finalIndex = engine.stateIndexOf(c.session.state, myIndex(), c.me);
        const tInfo = turnInfo(c.session);
        const leftMs = tInfo && tInfo.left != null ? tInfo.left : null;
        const totalMs = tInfo && tInfo.total != null ? tInfo.total : null;
        const withLeft = leftMs != null ? { leftMs } : {};

        if (c.me.resigned) return ack({ ok: false, error: 'Du hast aufgegeben.', applied: 0, receivedAt, ...withLeft });
        if (c.session.paused) return ack({ ok: false, error: 'Das Spiel ist pausiert.', applied: 0, receivedAt, ...withLeft });
        if (c.session.converting) return ack({ ok: false, error: 'Das Spiel wird gerade als Rundenspiel fortgesetzt.', applied: 0, receivedAt, ...withLeft });
        if (c.session.state.cur !== finalIndex)
            return ack({ ok: false, error: 'Du bist nicht am Zug.', applied: 0, receivedAt, ...withLeft });

        const roundBefore = c.session.state.round;
        const curBefore = c.session.state.cur;
        const turnKey = `${roundBefore}:${curBefore}`;
        const tc = c.session.turnClock && c.session.turnClock.key === turnKey ? c.session.turnClock : null;
        const turnStartedAt = tc && typeof tc.startedAt === 'number' ? tc.startedAt : undefined;
        const turnPausedMs = tc && typeof tc.pausedMs === 'number' ? tc.pausedMs : undefined;
        const fromLogSeq = Number.isInteger(c.session.state.logSeq) ? c.session.state.logSeq : null;

        engine.attachScenes(c.session.state, c.session);      // what everybody sees played (utils/scenes.js)
        let applied = 0;
        let err = null;
        let errorIndex = null;

        for (let i = 0; i < batch.actions.length; i++) {
            if (i > 0) {
                if (c.session.state.over) { err = 'Das Spiel ist vorbei.'; errorIndex = i; break; }
                if (c.session.state.cur !== finalIndex) { err = 'Du bist nicht am Zug.'; errorIndex = i; break; }
            }
            const norm = Batch.normalizeItem(batch.actions[i]);
            if (norm.error) { err = norm.error; errorIndex = i; break; }
            const actionErr = engine.applyAction(c.session.state, finalIndex, norm.type, norm.params, () => {
                afterStateChange(io, c.session);
            });
            if (actionErr) { err = actionErr; errorIndex = i; break; }
            applied++;
        }

        if (applied > 0) {
            Batch.recordBatch(c.session.state, {
                pi: finalIndex,
                round: roundBefore,
                cur: curBefore,
                count: applied,
                submittedAt: receivedAt,
                turnStartedAt,
                pausedMs: turnPausedMs,
                leftMs,
                totalMs,
                ok: !err,
                errorIndex,
                fromLogSeq,
                logSeq: Number.isInteger(c.session.state.logSeq) ? c.session.state.logSeq : null,
            });
            sessions.recordActivity(c.sessionId);
            c.me.missedTurns = 0;             // acting is being there (turn timer)
            afterStateChange(io, c.session);
        }

        if (err) {
            return ack({
                ok: false,
                applied,
                errorIndex,
                error: err,
                receivedAt,
                ...withLeft,
                state: engine.stateForPlayer(c.session.state, finalIndex),
                rev: c.session.rev || 0,
            });
        }

        ack({ ok: true, applied, receivedAt, ...withLeft });
    };
    on('actions', handleBatchActions);
    on('game:actions', handleBatchActions);

    // ── Placement actions (for simultaneous plaettchen map) ─────────────────────
    on('placement:action', (data, ack) => {
        if (!bound() || c.session.status !== 'placement') return ack(fail('wrong_status'));

        const st = c.session.placementState;
        const seat = st.humanSeats.find(s => s.idx === myIndex());

        if (!seat) return ack(fail('no_start_tile'));
        if (seat.cell != null) return ack(fail('start_tile_placed'));
        // integers only (as the action parameters, engine-adapter.js checkParams)
        if (!data || !Number.isInteger(data.o) || !Number.isInteger(data.cell)) return ack(fail('invalid_position'));

        const err = engine.getEngine().placeSeat(st.plan, seat, data.o, data.cell);
        if (err) return ack(fail('rule', err));

        sessions.recordActivity(c.sessionId);
        st.placedCount++;
        ack({ ok: true });

        if (st.placedCount >= st.humanSeats.length) finishPlacement(io, c.session);
    });

    // ── Turn timer: an absent player takes their seat back from the KI ───
    onPlayer('turn:reclaim', (_data, ack) => {
        if (c.session.status !== 'playing' || !c.session.state) return ack(fail('game_not_running'));
        if (!c.me.afk || c.me.resigned) return ack({ ok: true });
        const S = c.session.state;
        const pi = engine.stateIndexOf(S, myIndex(), c.me);
        if (pi === -1) return ack(fail('invalid_player'));
        c.me.afk = false;
        c.me.missedTurns = 0;
        S.players[pi].kind = 'human';
        // The KI may already sit in this turn (its loop stops at a human): the clock starts anew
        if (S.cur === pi) c.session.turnClock = null;
        sessions.recordActivity(c.sessionId);
        ack({ ok: true });
        io.to(c.sessionId).emit('lobby:player:updated', publicPlayers(c.session));
        broadcastState(io, c.session);
    });

    // The client missed a state update (the heartbeat 'state:rev' has another rev than its last
    // state): the full state again, to this socket only – at most once in 2 s (scalability P1.8)
    let lastStateRequest = 0;
    on('state:request', (data, ack) => {
        if (!c.session || (!c.me && !c.watcher)) return ack(fail('not_connected'));
        if (c.session.status !== 'playing' || !c.session.state) return ack(fail('game_not_running'));
        if (Date.now() - lastStateRequest < 2000) return ack(fail('too_many_requests'));
        lastStateRequest = Date.now();
        socket.emit('state:update', statePayload(c.session, { resync: true }));
        ack({ ok: true, rev: c.session.rev || 0 });
    });

    // ── Pause (F27): the host stops the game – nobody can act, the turn timer stands still ──
    onPlayer('game:pause', (data, ack) => {
        if (!isHost()) return ack(fail('host_only_pause'));
        const S = c.session.state;
        if (c.session.status !== 'playing' || !S || S.over) return ack(fail('game_not_running'));
        const pause = data.pause !== false;
        if (!!c.session.paused === pause) return ack({ ok: true });
        const tc = c.session.turnClock;
        const now = Date.now();
        if (pause) {
            // the time left of the running turn waits with the game
            if (tc) {
                if (tc.deadline) { tc.left = Math.max(0, tc.deadline - now); tc.deadline = null; }
                if (tc.pausedAt == null) tc.pausedAt = now;
            }
            c.session.paused = { by: c.me.name, at: now };
        } else {
            if (tc) {
                if (tc.left != null) { tc.deadline = now + tc.left; tc.left = null; }
                if (tc.pausedAt != null) {
                    tc.pausedMs = (tc.pausedMs || 0) + Math.max(0, now - tc.pausedAt);
                    tc.pausedAt = null;
                }
            }
            c.session.paused = null;
        }
        sessions.recordActivity(c.sessionId);
        console.log(`[Pause] Session ${c.sessionId}: ${pause ? 'paused' : 'resumed'} by ${c.me.name}`);
        ack({ ok: true });
        io.to(c.sessionId).emit('game:paused', { paused: c.session.paused });
        broadcastState(io, c.session);
    });

    // ── Continue as a Korrespondenzspiel (F27): the running game moves to async/service.js ──
    onPlayer('game:toAsync', async (data, ack) => {
        if (!isHost()) return ack(fail('host_only_convert'));
        const S = c.session.state;
        if (c.session.status !== 'playing' || !S || S.over || c.session.converting) return ack(fail('game_not_running'));
        if (!c.me.dbUserId) return ack(fail('async_login_needed'));
        // a KI turn being played right now would go on in the old game
        if (engine.isAutoPlayer(S.players[S.cur])) return ack(fail('ai_moving'));
        c.session.converting = true;
        let r;
        try {
            r = await AsyncService.fromLive(socket.request.user, c.session, { turnDays: data.turnDays });
        } catch (err) {
            console.error(`[ToAsync] Session ${c.sessionId}:`, err);
            r = fail('convert_failed');
        }
        if (r.error) { c.session.converting = false; return ack(r); }
        c.session.converted = r.id;
        c.session.turnClock = null;
        console.log(`[ToAsync] Session ${c.sessionId} → Korrespondenzspiel ${r.id}`);
        ack({ ok: true, asyncId: r.id });
        io.to(c.sessionId).emit('game:toAsync', { asyncId: r.id, by: c.me.name, guests: r.guests });
        setTimeout(() => sessions.removeSession(c.sessionId), 2000);
    });

    // The player report (client/report.js): points and counts over the rounds so far, for
    // players and spectators. Only the public part (Stats.trend); the end has 'game:stats'.
    on('game:trend', (_data, ack) => {
        if (!c.session || (!bound() && !c.watcher)) return ack(fail('not_connected'));
        if (!c.session.stats) return ack({ trend: null });
        ack({ trend: c.session.status === 'finished' ? Stats.publicStats(c.session.stats) : Stats.trend(c.session.stats) });
    });

    // ── Resign (F16): the KI plays the seat to the end ───────────────────
    onPlayer('game:resign', (_data, ack) => {
        const S = c.session.state;
        if (c.session.status !== 'playing' || !S || S.over) return ack(fail('game_not_running'));
        if (c.me.resigned) return ack({ ok: true });
        const pi = engine.stateIndexOf(S, myIndex(), c.me);
        if (pi === -1) return ack(fail('invalid_player'));
        const level = c.session.gameConfig.ranked ? AFK_KI_LEVEL.ranked : AFK_KI_LEVEL.normal;
        c.me.resigned = true;
        c.me.afk = false;
        c.me.missedTurns = 0;
        Object.assign(S.players[pi], { kind: 'ki', kiLevel: level });
        sessions.recordActivity(c.sessionId);
        console.log(`[Resign] Session ${c.sessionId}: ${c.me.name} resigned`);
        engine.attachScenes(S, c.session);
        Resign.logResign(engine.getEngine(), S, c.me.name);
        const humans = c.session.players
            .map((p, i) => p.kind === 'human' && !p.resigned ? engine.stateIndexOf(S, i, p) : -1)
            .filter(i => i !== -1);
        const startedWithKi = c.session.players.some(p => p.kind !== 'human');
        const end = Resign.endAfterResign(engine.getEngine(), S, humans, startedWithKi);
        ack({ ok: true });
        io.to(c.sessionId).emit('game:resigned', { index: myIndex(), name: c.me.name });
        io.to(c.sessionId).emit('lobby:player:updated', publicPlayers(c.session));
        if (end) S.over = end;
        else if (S.cur === pi) {
            // it was our turn: the KI plays it now, then the game goes on
            c.session.turnClock = null;
            engine.finishTurnForAbsent(S, level, true, () => {
                afterStateChange(io, c.session);
            });
        }
        afterStateChange(io, c.session);
    });
};
