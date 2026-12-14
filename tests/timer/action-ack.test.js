/**
 * Unit test for issue #10: server-received timestamp (`receivedAt`) and remaining turn clock
 * (`leftMs`) in `action` and `async:action` acknowledgement payloads.
 *
 * Runs standalone without a running server or database:
 *   node tests/timer/action-ack.test.js
 */
const assert = require('assert');
const path = require('path');

const ROOT = path.resolve(__dirname, '../..');

function stubModule(relPath, exports) {
    const full = require.resolve(path.join(ROOT, relPath));
    require.cache[full] = { id: full, filename: full, loaded: true, exports };
}

function createFakeSocket(user = null) {
    const handlers = new Map();
    return {
        id: 'sock-1',
        data: {},
        request: { user },
        rooms: new Set(),
        join(room) { this.rooms.add(room); },
        leave(room) { this.rooms.delete(room); },
        emit() {},
        on(event, fn) { handlers.set(event, fn); },
        trigger(event, data) {
            return new Promise(resolve => {
                const fn = handlers.get(event);
                assert(fn, `handler missing for ${event}`);
                fn(data, res => resolve(res));
            });
        },
    };
}

function createFakeIo() {
    let onConnection = null;
    return {
        sockets: { sockets: new Map() },
        on(event, fn) { if (event === 'connection') onConnection = fn; },
        to() { return { emit() {} }; },
        connect(socket) {
            this.sockets.sockets.set(socket.id, socket);
            onConnection(socket);
        },
    };
}

async function testLiveActionAck() {
    let applyError = null;
    const session = {
        id: 'sess-1',
        status: 'playing',
        hostIndex: 0,
        rev: 3,
        gameConfig: { turnTime: 60 },
        players: [{
            index: 0, kind: 'human', clientId: 'cid-1', name: 'Alice',
            civ: 'griechenland', ability: 'basis', connected: true, socketId: null,
        }],
        spectators: [],
        state: { cur: 0, round: 1, over: null, players: [{ kind: 'human' }] },
        turnClock: null,
        paused: null,
        converting: false,
    };

    const sessionsStub = {
        BANNED: 'banned',
        getSession: id => (id === session.id ? session : null),
        getAllSessions: () => new Map([[session.id, session]]),
        passwordMatches: () => true,
        isBanned: () => false,
        recordActivity: () => {},
        spectatorCount: () => 0,
    };
    const engineStub = {
        stateIndexOf: () => 0,
        stateForPlayer: s => s,
        attachScenes: () => {},
        isAutoPlayer: p => p.kind !== 'human',
        applyAction: () => applyError,
        getEngine: () => ({}),
    };

    // Stub dependencies of sockets/game.js
    stubModule('sessions.js', sessionsStub);
    stubModule('engine-adapter.js', engineStub);
    stubModule('utils/rating.js', {});
    stubModule('utils/score.js', { finalPoints: () => 0 });
    stubModule('config.js', { TURN_TIMES: [0, 30, 60, 120], TURN_TIMER_AFK_AFTER: 3, TURN_TIMER_SCALE: 1, LOBBY_GRACE_MS: 1000 });
    stubModule('utils/chat.js', {});
    stubModule('utils/reports.js', {});
    stubModule('utils/terms.js', {});
    stubModule('utils/stats.js', { record: () => null, trend: () => null, publicStats: () => null });
    stubModule('utils/facts.js', {});
    stubModule('utils/replay.js', { addLive: () => null });
    stubModule('utils/summary.js', { track: () => null, summarize: () => null });
    stubModule('utils/scenes.js', { logOf: () => null });
    stubModule('utils/resign.js', {});
    stubModule('utils/civdraft.js', { CIV_MODES: [], TURN_ORDERS: [] });
    stubModule('utils/botfilter.js', {});

    const registerHandlers = require(path.join(ROOT, 'sockets/game.js'));
    const io = createFakeIo();
    registerHandlers(io);
    const socket = createFakeSocket();
    io.connect(socket);

    // 1. Unbound action error ack includes receivedAt and omits leftMs
    const t0 = Date.now();
    const unboundAck = await socket.trigger('action', { type: 'pass' });
    const t1 = Date.now();
    assert.strictEqual(typeof unboundAck.error, 'string');
    assert(unboundAck.receivedAt >= t0 && unboundAck.receivedAt <= t1, 'unbound receivedAt out of range');
    assert.strictEqual(unboundAck.leftMs, undefined, 'unbound ack should omit leftMs');

    // Bind socket to session
    const connAck = await socket.trigger('session:connect', { sessionId: session.id, clientId: 'cid-1', password: '' });
    assert.strictEqual(connAck.ok, true);

    // 2. Valid action with active turn timer includes receivedAt and leftMs
    session.turnClock = { key: '1:0', deadline: Date.now() + 45000 };
    const t2 = Date.now();
    const okAck = await socket.trigger('action', { type: 'noop', params: {} });
    const t3 = Date.now();
    assert.strictEqual(okAck.ok, true);
    assert(okAck.receivedAt >= t2 && okAck.receivedAt <= t3, 'ok receivedAt out of range');
    assert(typeof okAck.leftMs === 'number' && okAck.leftMs > 0 && okAck.leftMs <= 45000, `unexpected leftMs: ${okAck.leftMs}`);

    // 3. Engine-rejected action preserves error/state/rev and includes receivedAt and leftMs
    applyError = { error: 'Ungültiger Zug.' };
    const t4 = Date.now();
    const errAck = await socket.trigger('action', { type: 'bad', params: {} });
    const t5 = Date.now();
    assert.strictEqual(errAck.error, 'Ungültiger Zug.');
    assert.strictEqual(errAck.rev, 4);
    assert(errAck.state, 'error ack should preserve state');
    assert(errAck.receivedAt >= t4 && errAck.receivedAt <= t5, 'err receivedAt out of range');
    assert(typeof errAck.leftMs === 'number' && errAck.leftMs > 0 && errAck.leftMs <= 45000, `unexpected err leftMs: ${errAck.leftMs}`);

    // 4. Without turn timer, ack includes receivedAt and omits leftMs
    applyError = null;
    session.gameConfig.turnTime = 0;
    session.turnClock = null;
    const noTimerAck = await socket.trigger('action', { type: 'noop', params: {} });
    assert.strictEqual(noTimerAck.ok, true);
    assert.strictEqual(typeof noTimerAck.receivedAt, 'number');
    assert.strictEqual(noTimerAck.leftMs, undefined, 'no-timer ack should omit leftMs');

    if (io.__syncInterval) clearInterval(io.__syncInterval);
    if (io.__turnInterval) clearInterval(io.__turnInterval);
    console.log('PASS  sockets/game.js action ack (receivedAt, leftMs)');
}

async function testAsyncActionAck() {
    let nextResult = { ok: true };
    let nextError = null;
    stubModule('async/service.js', {
        init: () => {},
        action: async () => {
            if (nextError) throw nextError;
            return nextResult;
        },
    });

    const registerAsyncHandlers = require(path.join(ROOT, 'sockets/async.js'));
    const io = createFakeIo();
    registerAsyncHandlers(io);

    // 1. Unauthenticated request includes receivedAt
    const unauthSocket = createFakeSocket(null);
    io.connect(unauthSocket);
    const tu0 = Date.now();
    const unauthAck = await unauthSocket.trigger('async:action', { id: 'g1', type: 'move', params: {} });
    const tu1 = Date.now();
    assert.strictEqual(unauthAck.error, 'Bitte anmelden.');
    assert(unauthAck.receivedAt >= tu0 && unauthAck.receivedAt <= tu1, 'async unauth receivedAt out of range');

    const socket = createFakeSocket({ id: 'u1' });
    io.connect(socket);

    // 2. Non-string game ID includes receivedAt
    const ti0 = Date.now();
    const badIdAck = await socket.trigger('async:action', { id: 123, type: 'move', params: {} });
    const ti1 = Date.now();
    assert.strictEqual(badIdAck.error, 'Ungültiges Spiel.');
    assert(badIdAck.receivedAt >= ti0 && badIdAck.receivedAt <= ti1, 'async bad-id receivedAt out of range');

    // 3. Valid action includes receivedAt
    const t0 = Date.now();
    const okAck = await socket.trigger('async:action', { id: 'g1', type: 'move', params: {} });
    const t1 = Date.now();
    assert.strictEqual(okAck.ok, true);
    assert(okAck.receivedAt >= t0 && okAck.receivedAt <= t1, 'async ok receivedAt out of range');

    // 4. Service error result includes receivedAt
    nextResult = { error: 'Nicht am Zug.' };
    const t2 = Date.now();
    const errAck = await socket.trigger('async:action', { id: 'g1', type: 'move', params: {} });
    const t3 = Date.now();
    assert.strictEqual(errAck.error, 'Nicht am Zug.');
    assert(errAck.receivedAt >= t2 && errAck.receivedAt <= t3, 'async err receivedAt out of range');

    // 5. Rejected service.action() call includes receivedAt
    nextError = new Error('boom');
    const origConsoleError = console.error;
    let rejAck;
    const t4 = Date.now();
    try {
        console.error = () => {};
        rejAck = await socket.trigger('async:action', { id: 'g1', type: 'move', params: {} });
    } finally {
        console.error = origConsoleError;
        nextError = null;
    }
    const t5 = Date.now();
    assert.strictEqual(rejAck.error, 'Serverfehler');
    assert(rejAck.receivedAt >= t4 && rejAck.receivedAt <= t5, 'async rejected receivedAt out of range');

    console.log('PASS  sockets/async.js async:action ack (receivedAt)');
}

(async () => {
    await testLiveActionAck();
    await testAsyncActionAck();
})().catch(err => {
    console.error('FAIL ', err);
    process.exit(1);
});
