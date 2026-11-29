const assert = require('node:assert/strict');
const { randomUUID } = require('node:crypto');
const engine = require('../../engine-adapter');
const league = require('../../utils/nations-league');

const config = { version: engine.version(), mapKey: 'plaettchen', wonders: false, expCivs: false, doubleHeader: true,
    roster: ['griechenland', 'england', 'russland', 'wikinger'].map(civ => ({ civ })) };
const bot = { id: randomUUID(), accountType: 'bot', profile: 'a'.repeat(64), optedIn: true };

async function playNative(binary, sockets, starts, game) {
    const { spawn } = require('node:child_process');
    const { once } = require('node:events');
    const { createInterface } = require('node:readline');
    const workers = [];
    try {
        for (const start of starts) {
            const child = spawn(binary, ['rush-safe'], { stdio: ['pipe', 'pipe', 'inherit'], windowsHide: true });
            const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]();
            const send = message => child.stdin.write(JSON.stringify(message) + '\n');
            const read = async () => {
                const line = await lines.next();
                assert(!line.done, 'native policy exited');
                return JSON.parse(line.value);
            };
            workers.push({ child, send, read });
            send({ type: 'hello', protocol: 1, engine: { version: config.version } });
            assert.equal((await read()).type, 'hello');
            send({ type: 'start', game, seat: start.yourIndex, players: 2, settings: { turnCapMs: start.turn.total } });
        }
        let { state, turn } = starts[0];
        for (let n = 0; !state.over; n++) {
            assert(n < 3000, 'native fixture exceeded the action limit');
            const index = starts.findIndex(start => start.yourIndex === state.cur);
            assert(index >= 0);
            const worker = workers[index];
            const leftMs = Math.max(1, turn.left);
            worker.send({ type: 'act', game, state, clock: { leftMs, overheadMs: 0 }, timeout_ms: leftMs });
            const reply = await worker.read();
            assert.equal(reply.type, 'action', reply.message);
            const controller = new AbortController();
            const update = once(sockets[index], 'state:update', { signal: controller.signal });
            update.catch(() => {});
            try {
                const ack = await sockets[index].timeout(3000).emitWithAck('action', reply.action);
                if (ack.error) {
                    worker.send({ type: 'refused', game, action: reply.action, error: ack.error, tries_left: 4 });
                    continue;
                }
                [{ state, turn }] = await update;
            } finally { controller.abort(); }
        }
    } finally {
        for (const { child } of workers) child.kill();
    }
}

function plan() {
    const event = league.create(config, bot);
    assert.equal(new Set(event.fixtures.map(f => f.id)).size, 12);
    assert.equal(new Set(event.fixtures.map(f => f.pairId)).size, 6);
    assert(event.entries.every(entry => entry.botId === bot.id && entry.ability === 'basis'));
    assert(league.profileMatches(JSON.parse(JSON.stringify(event)), bot));
    assert(!league.profileMatches(event, { ...bot, profile: 'b'.repeat(64) }));
    for (let i = 0; i < event.fixtures.length; i += 2) {
        const [a, b] = event.fixtures.slice(i, i + 2);
        assert.deepEqual(a.seats, b.seats.slice().reverse());
        assert.equal(a.seed, b.seed);
        const first = league.setup(event, a);
        const second = league.setup(event, b);
        const geometry = setup => JSON.parse(JSON.stringify({ rows: setup.gameConfig.map.rows,
            capitals: setup.gameConfig.map.capitals.map(({ r, c }) => ({ r, c })) }));
        assert.deepEqual(geometry(first), geometry(second));
        for (const setup of [first, second]) {
            const state = engine.createGame(setup);
            assert.equal(state.players[state.cur].slot, 0);
            assert.deepEqual(Array.from(state.players, p => `${p.civ}:${p.ability}`), setup.players.map(p => p.id));
        }
    }
    assert.throws(() => league.create({ ...config, ranked: true }, bot), /unranked/);
    assert.throws(() => league.create(config, { ...bot, optedIn: false }), /opted-in/);
    assert.throws(() => league.create({ ...config, version: 'v999' }, bot), /edition/);
    assert.throws(() => league.create({ ...config, expCivs: true,
        roster: [{ civ: 'aegypten' }, { civ: 'england' }] }, bot), /Unavailable/);
    assert.throws(() => league.create({ ...config,
        roster: [{ civ: 'england', ability: 'unavailable' }, { civ: 'griechenland' }] }, bot), /Unavailable/);
    assert.doesNotThrow(() => league.create({ ...config, expCivs: true, wonders: true,
        roster: [{ civ: 'aegypten' }, { civ: 'england' }] }, bot));
    const [a, b] = event.fixtures;
    const completed = ({ seats }) => ({ completed: true, seats: seats.map((entryId, slot) => ({ entryId, isWinner: slot === 0 })) });
    const results = new Map([[a.id, completed(a)]]);
    assert(league.standings(event, results).every(row => row.games === 0));
    results.set(b.id, completed(b));
    const rows = league.standings(event, results);
    assert.deepEqual(rows.map(row => row.games), [2, 2, 0, 0]);
    assert.deepEqual(rows.map(row => row.points), [1, 1, 0, 0]);
    assert(rows[0].opponents[rows[1].id] === 1 && rows[1].opponents[rows[0].id] === 1);
    console.log('PASS  fixed entries, six pairs, mirrored geometry, profile, legality and completed-pair scoring');
    return event;
}

async function live(event) {
    const { once } = require('node:events');
    const { createServer } = require('node:http');
    const path = require('node:path');
    const { Server } = require('socket.io');
    const ioClient = require(path.resolve(path.dirname(require.resolve('socket.io')), '../client-dist/socket.io.js'));
    const gameSockets = require('../../sockets/game');
    const sessions = require('../../sessions');
    const { User, Game, Replay, sequelize } = require('../../models');
    const { countsOf } = require('../../utils/gameplayers');
    const { book } = require('../../utils/rating');
    const facts = require('../../utils/facts');
    const sockets = [];
    const app = require('express')();
    app.use('/api/games', require('../../routes/games'));
    app.use('/api/profile', require('../../routes/profile'));
    app.use('/api/stats', require('../../routes/stats'));
    const server = createServer(app);
    const io = new Server(server);
    const name = 'study_' + randomUUID().slice(0, 8);
    const account = await User.create({ id: bot.id, accountType: 'bot', username: name, email: `${name}@example.invalid` });
    let lobby;
    try {
        // Use the real Socket.IO handlers with the authenticated account injected by the test harness.
        io.use((socket, next) => { socket.request.user = socket.handshake.auth.other ? { ...bot, id: randomUUID() } : account; next(); });
        gameSockets(io);
        server.listen(0, '127.0.0.1');
        await once(server, 'listening');
        const [fixture] = event.fixtures;
        lobby = await gameSockets.createNationsLeagueLobby(event, fixture.id, bot, 60);
        await assert.rejects(gameSockets.createNationsLeagueLobby(event, event.fixtures[2].id, bot, 60), /active fixture/);
        await assert.rejects(gameSockets.createNationsLeagueLobby(event, event.fixtures[1].id, bot, 60), /opening leg/);
        const connect = async other => {
            const socket = ioClient(`http://127.0.0.1:${server.address().port}`, {
                transports: ['websocket'], forceNew: true, reconnection: false, auth: { other },
            });
            sockets.push(socket);
            await once(socket, 'connect');
            return socket;
        };
        const bind = (socket, seat) => socket.timeout(3000).emitWithAck('session:connect', {
            sessionId: lobby.sessionId, password: lobby.password, clientId: lobby.seats[seat].clientId,
        });
        const other = await connect(true);
        assert((await bind(other, 0)).error);
        const a = await connect(false);
        const b = await connect(false);
        const starts = Promise.all([once(a, 'game:start'), once(b, 'game:start')]);
        assert((await bind(a, 0)).ok);
        assert((await a.timeout(3000).emitWithAck('lobby:config', { ranked: true })).error);
        assert((await bind(b, 1)).ok);
        const [[stateA], [stateB]] = await starts;
        assert.notEqual(stateA.yourIndex, stateB.yourIndex);
        assert.equal(stateA.state.players[stateA.yourIndex].slot, 0);
        assert.equal(stateB.state.players[stateB.yourIndex].slot, 1);
        assert.equal(stateA.turn.total, 60000);
        const move = socket => socket.timeout(3000).emitWithAck('action', { type: 'endTurn', params: {} });
        assert((await move(b)).error);
        const update = once(a, 'state:update');
        assert((await move(a)).ok);
        const [next] = await update;
        assert.equal(next.state.cur, stateB.yourIndex);
        assert(next.turn.left > 0 && next.turn.left <= next.turn.total);
        assert((await move(a)).error);
        assert((await move(b)).ok);

        const session = sessions.getSession(lobby.sessionId);
        const participants = session.players.map(p => ({ dbUserId: p.dbUserId }));
        await assert.rejects(book({ players: participants, ranked: true }), /multiple seats/);
        if (process.env.NATIONS_LEAGUE_HANS) {
            const record = once(a, 'game:record', { signal: AbortSignal.timeout(120000) });
            record.catch(() => {});
            const [currentA, currentB] = await Promise.all([a, b].map(async (socket, slot) => {
                const start = once(socket, 'game:start');
                assert((await bind(socket, slot)).ok);
                return (await start)[0];
            }));
            await playNative(process.env.NATIONS_LEAGUE_HANS, [a, b], [currentA, currentB], fixture.id);
            assert((await record)[0].replay);
        } else {
            // Obtain a verdict for persistence coverage without requiring an external entrant.
            const S = session.state;
            const E = engine.getEngine();
            S.players.forEach(p => { p.kind = 'ki'; p.kiLevel = 'mittel'; });
            for (let n = 0; n < 400 && !S.over; n++) {
                engine.autoTurn(S);
                E.finishTurn(S);
                if (!S.over) E.advanceTurn(S);
            }
            assert(S.over, 'the engine must declare a result');
            S.players.forEach(p => { p.kind = 'human'; });
            const replays = require('../../utils/replay');
            session.replay = replays.addLive(session.replay, S);
            session.status = 'finished';
            await gameSockets.processGameOverMmr(session, null, session.id);
        }
        const game = await Game.findByPk(fixture.id);
        assert.equal(game.winnerUsername, null);
        assert.deepEqual(game.participants.map(p => p.entryId), fixture.seats);
        assert(game.participants.every(p => p.dbUserId === bot.id && p.mmrShift == null));
        const replay = await Replay.findByPk(game.id);
        const exported = JSON.parse(require('node:zlib').brotliDecompressSync(replay.data));
        assert.deepEqual(exported.arena, game.arena);
        assert.deepEqual(exported.frames[0].map, JSON.parse(JSON.stringify(league.setup(event, fixture).gameConfig.map)));
        const recordedFacts = await facts.store(game.id);
        assert.deepEqual(recordedFacts.p.map(p => p.entryId), fixture.seats);
        assert.deepEqual(await countsOf(bot.id), { total: 1, wins: 0, soloGames: 0, soloWins: 0 });
        await account.reload();
        assert.equal(account.mmr, 1000);
        assert.equal(account.gamesPlayed, 1);
        const [[{ count }]] = await sequelize.query('SELECT count(*)::int AS count FROM game_players WHERE "gameId" = :id AND ranked',
            { replacements: { id: game.id } });
        assert.equal(count, 0);
        const get = async parts => {
            const response = await fetch(`http://127.0.0.1:${server.address().port}${parts}`);
            assert.equal(response.status, 200);
            return response.json();
        };
        const report = await get('/api/games?arena=nations-league');
        assert(report.games.some(row => row.id === game.id && row.players[0].entryId === fixture.seats[0]));
        assert(!(await get('/api/games?arena=manual')).games.some(row => row.id === game.id));
        const stats = await get('/api/stats?arena=nations-league&seats=bots');
        assert(stats.games >= 1 && stats.seats >= 2);
        const profile = await get('/api/profile/' + bot.id + '?offset=0');
        assert.equal(profile.games.list[0].selfPlay, true);
        assert.equal(profile.games.list[0].won, null);
        if (process.env.NATIONS_LEAGUE_HANS) {
            sessions.removeSession(lobby.sessionId);
            const returned = event.fixtures[1];
            await assert.rejects(gameSockets.createNationsLeagueLobby(event, fixture.id, bot, 60), /already finished/);
            lobby = await gameSockets.createNationsLeagueLobby(event, returned.id, bot, 60);
            const starts = Promise.all([once(a, 'game:start'), once(b, 'game:start')]);
            assert((await bind(a, 0)).ok);
            assert((await bind(b, 1)).ok);
            const record = once(a, 'game:record', { signal: AbortSignal.timeout(120000) });
            record.catch(() => {});
            await playNative(process.env.NATIONS_LEAGUE_HANS, [a, b], (await starts).map(([start]) => start), returned.id);
            assert((await record)[0].replay);
            const second = await Game.findByPk(returned.id);
            assert.equal(second.arena.pairId, game.arena.pairId);
            assert.equal(second.arena.seed, game.arena.seed);
            assert.deepEqual(second.participants.map(p => p.entryId), [...fixture.seats].reverse());
            const scores = league.standings(event, new Map([game, second].map(row => [row.id, {
                completed: true, seats: row.participants,
            }])));
            assert.equal(scores.reduce((sum, row) => sum + row.points, 0), 2);
            assert.deepEqual(await countsOf(bot.id), { total: 2, wins: 0, soloGames: 0, soloWins: 0 });
            await account.reload();
            assert.equal(account.mmr, 1000);
            assert.equal(account.gamesPlayed, 2);
            console.log('PASS  two native Hans legs using one account and separate workers');
        }
        console.log('PASS  independent same-account socket seats, turns, clocks, result, replay, Facts and unranked accounting');
    } finally {
        if (lobby) sessions.removeSession(lobby.sessionId);
        for (const socket of sockets) socket.disconnect();
        await io.close();
        await Game.destroy({ where: { id: event.fixtures.map(f => f.id) } });
        await account.destroy();
        await sequelize.close();
    }
}

async function main() {
    if (process.env.NATIONS_LEAGUE_HANS) {
        const { createHash } = require('node:crypto');
        const { readFileSync } = require('node:fs');
        bot.profile = createHash('sha256').update(readFileSync(process.env.NATIONS_LEAGUE_HANS)).update('\0rush-safe').digest('hex');
    }
    const event = plan();
    if (process.argv.includes('--live')) await live(event);
}

main().then(() => process.exit(0), err => { console.error(err); process.exit(1); });
