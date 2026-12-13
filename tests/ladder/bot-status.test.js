/**
 * Unit tests for bot ladder live status helpers (async/ladder.js botStatus/seenAt)
 * and GET /api/bots ladder status fields (routes/bots.js). No running server or DB required.
 *
 *   node tests/ladder/bot-status.test.js
 */
const assert = require('assert');
const { AsyncGame, User } = require('../../models');
const ladder = require('../../async/ladder');

let failed = 0;
function ok(cond, name, info) {
    console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${info ? '  (' + info + ')' : ''}`);
    if (!cond) failed++;
}

async function run() {
    // Save originals
    const origAsyncFindAll = AsyncGame.findAll;
    const origUserFindAll = User.findAll;
    const origUserCount = User.count;

    try {
        // 1. seen / seenAt / expiry
        ladder.seen({ id: 'b-opt-in', arenaLadderOptIn: true });
        ladder.seen({ id: 'b-opt-out', arenaLadderOptIn: false });
        const at = ladder.seenAt('b-opt-in');
        ok(typeof at === 'string' && Number.isFinite(Date.parse(at)), 'seenAt returns ISO timestamp for opted-in bot', at);
        ok(ladder.seenAt('b-opt-out') === null, 'seenAt returns null for opted-out bot');
        ok(ladder.seenAt('b-unknown') === null, 'seenAt returns null for unseen bot');

        // Re-opt-out clears presence
        ladder.seen({ id: 'b-temp', arenaLadderOptIn: true });
        ok(ladder.seenAt('b-temp') !== null, 'temp bot seen when opted in');
        ladder.seen({ id: 'b-temp', arenaLadderOptIn: false });
        ok(ladder.seenAt('b-temp') === null, 'opting out clears presence');

        // Expiry after readyForMs (5 min)
        ladder.seen({ id: 'b-expire', arenaLadderOptIn: true });
        const futureNow = Date.now() + 5 * 60 * 1000 + 1000;
        ok(ladder.seenAt('b-expire', futureNow) === null, 'seenAt expires after 5 minutes');
        ok(ladder.seenAt('b-expire') === null, 'expired entry is removed from presence');

        // 2. botStatus: empty input skips DB query
        let queried = 0;
        AsyncGame.findAll = async () => { queried++; return []; };
        const empty = await ladder.botStatus([]);
        ok(empty.size === 0 && queried === 0, 'botStatus([]) returns empty Map without querying DB');

        // 3. botStatus: combines presence + active ladder games
        ladder.seen({ id: 'b1', arenaLadderOptIn: true });
        ladder.seen({ id: 'b2', arenaLadderOptIn: false });
        let capturedQuery = null;
        AsyncGame.findAll = async (opts) => {
            capturedQuery = opts;
            return [
                { id: 'g-1', status: 'playing', participantIds: ['b1', 'b2'] },
                { id: 'g-2', status: 'placement', participantIds: ['b1', 'b-other'] },
            ];
        };
        const statusMap = await ladder.botStatus(['b1', 'b2', 'b1']);
        ok(capturedQuery && capturedQuery.where.arenaLadder === true, 'botStatus filters arenaLadder: true');
        ok(capturedQuery && Array.isArray(capturedQuery.attributes)
            && capturedQuery.attributes.includes('id')
            && capturedQuery.attributes.includes('status'), 'botStatus selects game id and status');
        const s1 = statusMap.get('b1');
        const s2 = statusMap.get('b2');
        ok(s1.online === true && typeof s1.lastSeenAt === 'string'
            && s1.activeGames.map(g => `${g.id}:${g.status}`).join(',') === 'g-1:playing,g-2:placement',
            'botStatus reports online bot with both active games and statuses', JSON.stringify(s1));
        ok(s2.online === false && s2.lastSeenAt === null
            && s2.activeGames.map(g => `${g.id}:${g.status}`).join(',') === 'g-1:playing',
            'botStatus reports offline bot with its active game and status', JSON.stringify(s2));

        // 4. GET /api/bots includes ladderOnline, ladderLastSeenAt, ladderActiveGames
        const owner = { id: 'owner-1', username: 'Owner', role: 'botcreator', isBanned: false, isActive: true };
        const bots = [
            { id: 'b1', username: 'BotOne', botDescription: null, arenaLadderOptIn: true, mmr: 1200, gamesPlayed: 4,
                createdAt: new Date('2026-01-01T00:00:00Z'), isBanned: false, isActive: true, ownerId: 'owner-1', accountType: 'bot' },
            { id: 'b2', username: 'BotTwo', botDescription: null, arenaLadderOptIn: false, mmr: 1000, gamesPlayed: 0,
                createdAt: new Date('2026-01-02T00:00:00Z'), isBanned: false, isActive: true, ownerId: 'owner-1', accountType: 'bot' },
        ];
        User.findAll = async (opts) => (opts && opts.where && opts.where.accountType === 'bot' ? bots : [owner]);
        User.count = async () => bots.length;

        const botsRouter = require('../../routes/bots');
        const getLayer = botsRouter.stack.find(l => l.route && l.route.path === '/' && l.route.methods.get);
        assert(getLayer, 'GET / handler exists on routes/bots');
        const handler = getLayer.route.stack[getLayer.route.stack.length - 1].handle;

        let payload = null;
        let statusCode = 200;
        const req = { user: owner, query: {} };
        const res = {
            status(code) { statusCode = code; return this; },
            json(data) { payload = data; return this; },
        };
        await handler(req, res);

        ok(statusCode === 200 && payload && Array.isArray(payload.bots) && payload.bots.length === 2,
            'GET /api/bots responds with 200 and bot list', String(statusCode));
        const j1 = payload.bots.find(b => b.id === 'b1');
        const j2 = payload.bots.find(b => b.id === 'b2');
        ok(j1.ladderOnline === true && typeof j1.ladderLastSeenAt === 'string'
            && j1.ladderActiveGames.map(g => `${g.id}:${g.status}`).join(',') === 'g-1:playing,g-2:placement',
            'GET /api/bots includes live status and active games for online bot', JSON.stringify(j1));
        ok(j2.ladderOnline === false && j2.ladderLastSeenAt === null
            && j2.ladderActiveGames.map(g => `${g.id}:${g.status}`).join(',') === 'g-1:playing',
            'GET /api/bots includes offline status and active games for offline bot', JSON.stringify(j2));
    } finally {
        AsyncGame.findAll = origAsyncFindAll;
        User.findAll = origUserFindAll;
        User.count = origUserCount;
    }

    console.log(failed ? `\n${failed} check(s) failed` : '\nall passed');
    process.exit(failed ? 1 : 0);
}

run().catch(err => { console.error(err); process.exit(1); });
