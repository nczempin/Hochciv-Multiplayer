/**
 * Batch move submission (action chain) for live and async games (issue #29).
 * Runs in-process with no database or running server:
 *
 *   node tests/turns/batch-actions.test.js
 */
process.env.LIVE_HEARTBEAT_MS = '60000';
const crypto = require('crypto');
const Batch = require('../../utils/batch');
const sessions = require('../../sessions');
const engine = require('../../engine-adapter');
const registerHandlers = require('../../sockets/game');
const L = require('../../async/logic');

let failed = 0;
const ok = (cond, name, info) => {
    console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${info ? '  (' + info + ')' : ''}`);
    if (!cond) failed++;
};
const sleep = ms => new Promise(r => setTimeout(r, ms));

// ── Fake Socket.IO server (same pattern as tests/sync/rev.test.js) ──────────
const sockets = new Map();
let onConnection = null;
const deliver = (target, event, data) => {
    for (const s of sockets.values()) if (s.id === target || s.rooms.has(target)) s.got.push({ event, data });
};
const io = {
    on: (ev, cb) => { if (ev === 'connection') onConnection = cb; },
    to: target => ({ emit: (event, data) => deliver(target, event, data) }),
    sockets: { sockets },
};
registerHandlers(io);

function connect() {
    const s = {
        id: crypto.randomUUID(), rooms: new Set(), got: [], handlers: {}, request: { user: null },
        on(ev, fn) { this.handlers[ev] = fn; },
        join(room) { this.rooms.add(room); },
        leave(room) { this.rooms.delete(room); },
        emit(event, data) { this.got.push({ event, data }); },
    };
    sockets.set(s.id, s);
    onConnection(s);
    return s;
}
const call = (s, ev, data) => new Promise(res => s.handlers[ev](data, res));
const last = (s, ev) => [...s.got].reverse().find(m => m.event === ev);

/** Find a currently researchable tech for player pi, or null. */
function pickTech(state, pi) {
    const E = engine.getEngine();
    if (typeof E.researchable === 'function') {
        const list = E.researchable(state, pi);
        return list && list.length ? list[0].k : null;
    }
    return null;
}

(async () => {
    // ── 1. utils/batch.js unit tests ─────────────────────────────────────────
    ok(!!Batch.validateBatch(null).error, 'batch: rejects non-array');
    ok(!!Batch.validateBatch([]).error, 'batch: rejects empty array');
    ok(!!Batch.validateBatch(new Array(Batch.MAX_BATCH_ACTIONS + 1).fill({ type: 'endTurn' })).error,
        'batch: rejects array above MAX_BATCH_ACTIONS');
    ok(!Batch.validateBatch([{ type: 'endTurn' }]).error, 'batch: accepts valid non-empty array');

    ok(!!Batch.normalizeItem(null).error, 'normalize: rejects null item');
    ok(!!Batch.normalizeItem([]).error, 'normalize: rejects array item');
    ok(!!Batch.normalizeItem({ type: 123 }).error, 'normalize: rejects non-string type');
    ok(!!Batch.normalizeItem({ type: '' }).error, 'normalize: rejects empty type');
    const norm = Batch.normalizeItem({ type: 'research' });
    ok(!norm.error && norm.type === 'research' && typeof norm.params === 'object', 'normalize: defaults params to object');

    const fakeState = { logSeq: 5 };
    const b1 = Batch.recordBatch(fakeState, { pi: 0, round: 1, cur: 0, count: 2, submittedAt: 1000, turnStartedAt: 400, leftMs: 59400, totalMs: 60000, ok: true, fromLogSeq: 3, logSeq: 5 });
    ok(b1 && b1.elapsedMs === 600 && b1.turnElapsedMs === 600 && b1.count === 2 && b1.fromLogSeq === 3 && b1.logSeq === 5,
        'recordBatch: first batch elapsed from turn start', JSON.stringify(b1));
    const b2 = Batch.recordBatch(fakeState, { pi: 0, round: 1, cur: 0, count: 1, submittedAt: 1500, turnStartedAt: 400, leftMs: 58900, totalMs: 60000, ok: false, errorIndex: 1, fromLogSeq: 5, logSeq: 6 });
    ok(b2 && b2.elapsedMs === 500 && b2.turnElapsedMs === 1100 && b2.errorIndex === 1 && b2.ok === false,
        'recordBatch: second batch elapsed from previous batch', JSON.stringify(b2));
    const b3 = Batch.recordBatch(fakeState, { pi: 1, round: 1, cur: 1, count: 1, submittedAt: 2000, turnStartedAt: 1800, ok: true });
    ok(b3 && b3.elapsedMs === 200 && b3.turnElapsedMs === 200 && b3.turnKey === '1:1',
        'recordBatch: new turn resets elapsed baseline', JSON.stringify(b3));

    const pauseState = {};
    const p1 = Batch.recordBatch(pauseState, { pi: 0, round: 2, cur: 0, count: 1, submittedAt: 10000, turnStartedAt: 0, pausedMs: 0, ok: true });
    const p2 = Batch.recordBatch(pauseState, { pi: 0, round: 2, cur: 0, count: 1, submittedAt: 140000, turnStartedAt: 0, pausedMs: 120000, ok: true });
    const p3 = Batch.recordBatch(pauseState, { pi: 0, round: 2, cur: 0, count: 1, submittedAt: 205000, turnStartedAt: 0, pausedMs: 180000, ok: true });
    ok(p1.elapsedMs === 10000 && p1.turnElapsedMs === 10000
        && p2.elapsedMs === 10000 && p2.turnElapsedMs === 20000 && p2.pausedMs === 120000
        && p3.elapsedMs === 5000 && p3.turnElapsedMs === 25000 && p3.pausedMs === 180000,
    'recordBatch: excludes paused intervals from turnElapsedMs and inter-batch elapsedMs',
    JSON.stringify({ p1, p2, p3 }));

    const capState = {};
    for (let i = 0; i < Batch.MAX_BATCH_LOG + 15; i++) {
        Batch.recordBatch(capState, { pi: 0, round: i, cur: 0, count: 1, submittedAt: i * 100, ok: true });
    }
    ok(capState.batchLog.length === Batch.MAX_BATCH_LOG,
        `recordBatch: caps batchLog at ${Batch.MAX_BATCH_LOG}`, String(capState.batchLog.length));

    // ── 2. Live socket: sockets/game.js (actions & game:actions) ─────────────
    const host = { name: 'Host', clientId: crypto.randomUUID() };
    const r = sessions.createSession({ mapKey: '0', playerCount: 2, kiCount: 0, civMode: 'fixed', turnTime: 60 }, host);
    const s = sessions.getSession(r.sessionId);
    const guest = crypto.randomUUID();
    sessions.joinSession(r.joinCode, r.password, { name: 'Gast', clientId: guest });
    Object.assign(s.players[0], { civ: 'england', ability: 'basis' });
    Object.assign(s.players[1], { civ: 'russland', ability: 'basis' });
    const a = connect(), b = connect();
    await call(a, 'session:connect', { sessionId: r.sessionId, password: r.password, clientId: host.clientId });
    await call(b, 'session:connect', { sessionId: r.sessionId, password: r.password, clientId: guest });
    const startErr = registerHandlers.startGame(io, s);
    ok(!startErr && s.status === 'playing', 'live: game started with turnTime=60', startErr || s.status);

    const onTurn = () => (s.state.players[s.state.cur].slot === 0 ? a : b);
    const offTurn = () => (s.state.players[s.state.cur].slot === 0 ? b : a);

    // Bounds validation
    let res = await call(onTurn(), 'game:actions', { actions: [] });
    ok(!res.ok && !!res.error && res.applied === 0 && typeof res.receivedAt === 'number',
        'live: rejects empty batch', JSON.stringify(res));

    res = await call(onTurn(), 'actions', { actions: 'not-an-array' });
    ok(!res.ok && !!res.error && res.applied === 0,
        'live: rejects non-array batch', JSON.stringify(res));

    res = await call(onTurn(), 'game:actions', { actions: new Array(Batch.MAX_BATCH_ACTIONS + 1).fill({ type: 'endTurn' }) });
    ok(!res.ok && !!res.error && res.applied === 0,
        'live: rejects oversized batch', JSON.stringify(res));

    // Off-turn rejected
    res = await call(offTurn(), 'game:actions', { actions: [{ type: 'endTurn', params: {} }] });
    ok(!res.ok && !!res.error && res.applied === 0 && typeof res.leftMs === 'number',
        'live: rejects off-turn batch with leftMs', JSON.stringify(res));

    // Backwards-compatible single action still works
    res = await call(onTurn(), 'action', { type: 'endTurn', params: {} });
    ok(res.ok === true, 'live: single action event remains compatible', JSON.stringify(res));

    // Mid-batch error via game:actions (first action valid, second fails, third never runs)
    await sleep(30);
    const pi1 = s.state.cur;
    const revBefore = s.rev;
    res = await call(onTurn(), 'game:actions', {
        actions: [
            { type: 'endTurn', params: {} },
            { type: 'endTurn', params: {} },   // now no longer this player's turn
            { type: 'endTurn', params: {} },
        ],
    });
    ok(res.ok === false && res.applied === 1 && res.errorIndex === 1 && !!res.error
        && typeof res.receivedAt === 'number' && typeof res.leftMs === 'number'
        && !!res.state && res.rev > revBefore,
        'live game:actions: stops mid-batch on first error and returns state/rev/leftMs',
        JSON.stringify({ ok: res.ok, applied: res.applied, errorIndex: res.errorIndex, error: res.error, leftMs: res.leftMs, rev: res.rev }));

    const lastLiveBatch = s.state.batchLog && s.state.batchLog[s.state.batchLog.length - 1];
    ok(lastLiveBatch && lastLiveBatch.pi === pi1 && lastLiveBatch.count === 1 && lastLiveBatch.ok === false
        && lastLiveBatch.errorIndex === 1 && typeof lastLiveBatch.submittedAt === 'number'
        && typeof lastLiveBatch.elapsedMs === 'number' && typeof lastLiveBatch.leftMs === 'number'
        && lastLiveBatch.totalMs === 60000,
        'live: batchLog recorded partial batch timing metadata', JSON.stringify(lastLiveBatch));

    // Full batch success via `actions` alias
    const tech = pickTech(s.state, s.state.cur);
    const chain = tech
        ? [{ type: 'research', params: { tech } }, { type: 'endTurn', params: {} }]
        : [{ type: 'endTurn', params: {} }];
    const pi2 = s.state.cur;
    const prevLogCount = s.state.batchLog.length;
    res = await call(onTurn(), 'actions', { actions: chain });
    ok(res.ok === true && res.applied === chain.length && res.errorIndex === undefined
        && typeof res.receivedAt === 'number' && typeof res.leftMs === 'number',
        `live actions: full batch of ${chain.length} succeeded`, JSON.stringify(res));
    const latest = s.state.batchLog[s.state.batchLog.length - 1];
    ok(s.state.batchLog.length === prevLogCount + 1 && latest.pi === pi2 && latest.count === chain.length && latest.ok === true,
        'live: batchLog recorded successful batch entry', JSON.stringify(latest));

    // Verify state:update was broadcast after the batch
    const u = last(a, 'state:update');
    ok(!!u && !!u.data.state && Array.isArray(u.data.state.batchLog),
        'live: broadcast state includes batchLog');

    // Pause/resume excludes paused time from turnClock.pausedMs and batchLog
    await call(a, 'game:pause', { pause: true });
    await sleep(60);
    await call(a, 'game:pause', { pause: false });
    const pausedMsAfter = s.turnClock && s.turnClock.pausedMs;
    res = await call(onTurn(), 'game:actions', { actions: [{ type: 'endTurn', params: {} }] });
    const pausedEntry = s.state.batchLog[s.state.batchLog.length - 1];
    ok(res.ok === true && typeof pausedMsAfter === 'number' && pausedMsAfter >= 40
        && pausedEntry && pausedEntry.pausedMs >= 40,
    'live: game:pause tracks pausedMs on turnClock and excludes it in batchLog',
    JSON.stringify({ ok: res.ok, error: res.error, pausedMsAfter, entry: pausedEntry }));

    // ── 3. Async logic: async/logic.js actions() ─────────────────────────────
    const u1 = { id: 'user-a', username: 'BotA' };
    const u2 = { id: 'user-b', username: 'BotB' };
    const created = L.create(u1, { config: { mapKey: '0', civMode: 'fixed', playerCount: 2, kiCount: 0, turnDays: 3 }, civ: 'griechenland', ability: 'basis' });
    ok(!created.error && !!created.g, 'async: game created', created.error);
    const g = created.g;
    const joinErr = L.join(g, u2, { civ: 'russland', ability: 'basis' });
    ok(!joinErr && g.status === 'playing', 'async: player 2 joined, game playing', joinErr || g.status);

    g.waitSince = Date.now() - 250;
    const curSeat = g.seats[g.state.players[g.state.cur].slot];
    const activeUser = curSeat.userId === u1.id ? u1 : u2;

    // Bounds check
    let aRes = L.actions(g, activeUser.id, []);
    ok(!aRes.ok && !!aRes.error && aRes.applied === 0, 'async: rejects empty batch', JSON.stringify(aRes));
    aRes = L.actions(g, activeUser.id, new Array(Batch.MAX_BATCH_ACTIONS + 1).fill({ type: 'endTurn' }));
    ok(!aRes.ok && !!aRes.error && aRes.applied === 0, 'async: rejects oversized batch', JSON.stringify(aRes));

    // Mid-batch error
    aRes = L.actions(g, activeUser.id, [
        { type: 'endTurn', params: {} },
        { type: 'endTurn', params: {} },
    ]);
    ok(!aRes.ok && aRes.applied === 1 && aRes.errorIndex === 1 && !!aRes.error && typeof aRes.receivedAt === 'number',
        'async: stops mid-batch on first error', JSON.stringify(aRes));
    const asyncBatch1 = g.state.batchLog && g.state.batchLog[g.state.batchLog.length - 1];
    ok(asyncBatch1 && asyncBatch1.count === 1 && asyncBatch1.elapsedMs >= 200 && asyncBatch1.ok === false && asyncBatch1.errorIndex === 1,
        'async: batchLog records elapsedMs from g.waitSince', JSON.stringify(asyncBatch1));

    // Full success
    g.waitSince = Date.now() - 100;
    const nextSeat = g.seats[g.state.players[g.state.cur].slot];
    const nextUser = nextSeat.userId === u1.id ? u1 : u2;
    const aTech = pickTech(g.state, g.state.cur);
    const aChain = aTech
        ? [{ type: 'research', params: { tech: aTech } }, { type: 'endTurn', params: {} }]
        : [{ type: 'endTurn', params: {} }];
    aRes = L.actions(g, nextUser.id, aChain);
    ok(aRes.ok === true && aRes.applied === aChain.length && typeof aRes.receivedAt === 'number',
        'async: full batch succeeded', JSON.stringify(aRes));

    // ── 4. Async socket registration: sockets/async.js async:actions ─────────
    let capturedCall = null;
    const servicePath = require.resolve('../../async/service');
    const origService = require.cache[servicePath];
    require.cache[servicePath] = {
        id: servicePath,
        filename: servicePath,
        loaded: true,
        exports: {
            init: () => {},
            room: id => `async:${id}`,
            action: () => ({ ok: true }),
            actions: (u, id, acts) => { capturedCall = { u, id, acts }; return { ok: true, applied: acts.length, receivedAt: Date.now() }; },
        },
    };
    const asyncSockPath = require.resolve('../../sockets/async');
    delete require.cache[asyncSockPath];
    const registerAsync = require('../../sockets/async');
    let asyncOnConn = null;
    registerAsync({ on: (ev, cb) => { if (ev === 'connection') asyncOnConn = cb; } });
    const as = {
        handlers: {}, data: {}, request: { user: u1 },
        on(ev, fn) { this.handlers[ev] = fn; },
        join() {}, leave() {}, emit() {},
    };
    asyncOnConn(as);
    const sockRes = await new Promise(resolve => as.handlers['async:actions']({ id: 'g-1', actions: [{ type: 'endTurn', params: {} }] }, resolve));
    ok(sockRes && sockRes.ok && sockRes.applied === 1 && capturedCall && capturedCall.id === 'g-1' && capturedCall.u.id === u1.id,
        'sockets/async: async:actions delegates to service.actions', JSON.stringify(sockRes));
    if (origService) require.cache[servicePath] = origService;
    else delete require.cache[servicePath];

    // ── 5. Account limits: async:actions enforces MOVES / engine_budget ─────
    const limits = require('../../utils/account-limits');
    limits.resetAll();
    const bot = { id: 'bot-limit-test', username: 'LimitBot', accountType: 'bot' };
    limits.spend(bot, 999);
    let middleware = null;
    const limSock = {
        request: { user: bot },
        on() {}, emit() {}, disconnect() {},
        use(fn) { middleware = fn; },
    };
    limits.attach(limSock);
    let limitAck = null;
    let passedThrough = false;
    await new Promise(resolve => {
        middleware(['async:actions', { id: 'g-1', actions: [] }, r => { limitAck = r; resolve(); }], () => {
            passedThrough = true;
            resolve();
        });
    });
    ok(!passedThrough && limitAck && limitAck.code === 'engine_budget',
        'account-limits: async:actions enforces move/engine_budget limits', JSON.stringify(limitAck));
    limits.resetAll();

    clearInterval(io.__syncInterval);
    clearInterval(io.__turnInterval);
    console.log(failed ? `\n${failed} failed` : '\nall passed');
    process.exit(failed ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
