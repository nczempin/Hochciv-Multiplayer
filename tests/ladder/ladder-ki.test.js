/**
 * Unit tests for optional KI opponents in the correspondence bot ladder (issue #19).
 *
 * Run without a database or docker:
 *
 *   node tests/ladder/ladder-ki.test.js
 */
const L = require('../../async/logic');
const ladder = require('../../async/ladder');
const Rating = require('../../utils/rating');
const { calculateMMR } = require('../../utils/mmr');
const { Setting, User, Game, sequelize } = require('../../models');

let failed = 0;
const ok = (cond, name, info) => {
    console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${info ? '  (' + info + ')' : ''}`);
    if (!cond) failed++;
};

async function testConfigAndValidation() {
    // Canonical identities & labels (coordinated with #18)
    ok(ladder.KI_LEVELS.join(',') === 'leicht,mittel,schwer', 'KI levels are leicht, mittel, schwer');
    ok(ladder.kiIdentity('leicht') === 'ki:leicht'
        && ladder.kiIdentity('mittel') === 'ki:mittel'
        && ladder.kiIdentity('schwer') === 'ki:schwer', 'canonical KI identities use ki:<level>');
    ok(ladder.kiLabel('leicht') === 'KI Leicht'
        && ladder.kiLabel('mittel') === 'KI Mittel'
        && ladder.kiLabel('schwer') === 'KI Schwer', 'canonical KI display labels');

    // Defaults: all participation and MMR switches off
    ok(ladder.KI_LEVELS.every(l => ladder.DEFAULT_KI_OPPONENTS[l].enabled === false && ladder.DEFAULT_KI_OPPONENTS[l].ranked === false),
        'all KI participation and MMR switches default to false');
    ok(ladder.enabledKiLevels(ladder.DEFAULT_KI_OPPONENTS).length === 0, 'no KI levels enabled by default');

    // validateKiOpponents
    const fallback = {
        leicht: { enabled: true, ranked: false },
        mittel: { enabled: false, ranked: true },
        schwer: { enabled: false, ranked: false },
    };
    const preserved = ladder.validateKiOpponents(undefined, fallback);
    ok(!preserved.error && preserved.value.leicht.enabled === true && preserved.value.mittel.ranked === true,
        'omitted kiOpponents preserves existing values');

    const partial = ladder.validateKiOpponents({ schwer: { enabled: true, ranked: true }, leicht: { ranked: true } }, fallback);
    ok(!partial.error
        && partial.value.leicht.enabled === true && partial.value.leicht.ranked === true
        && partial.value.mittel.enabled === false && partial.value.mittel.ranked === true
        && partial.value.schwer.enabled === true && partial.value.schwer.ranked === true,
    'partial kiOpponents update sets independent switches and preserves omitted entries');

    const invalidInputs = [
        null, [], 'leicht', 42,
        { leicht: null },
        { leicht: [] },
        { leicht: { enabled: 'yes' } },
        { mittel: { ranked: 1 } },
        { extrem: { enabled: true } },
        { schwer: { enabled: true, extra: true } },
    ];
    ok(invalidInputs.every(v => !!ladder.validateKiOpponents(v).error),
        'invalid kiOpponents payloads are rejected');

    // configure() validation & persistence (stub Setting in-memory)
    let stored = null;
    const origFind = Setting.findByPk;
    const origUpsert = Setting.upsert;
    Setting.findByPk = async () => stored ? { value: JSON.stringify(stored) } : null;
    Setting.upsert = async ({ value }) => { stored = JSON.parse(value); };
    try {
        const initial = await ladder.settings();
        ok(ladder.KI_LEVELS.every(l => initial.kiOpponents[l].enabled === false && initial.kiOpponents[l].ranked === false),
            'settings() returns all-false kiOpponents when unset');

        const base = { enabled: true, turnDays: 3, avoidRematches: true, sameOwnerRanked: false };
        const bad = await ladder.configure({ ...base, kiOpponents: { leicht: { enabled: 'true' } } }, 'admin');
        ok(!!bad.error && stored === null, 'configure() rejects invalid kiOpponents without saving');

        const saved = await ladder.configure({
            ...base,
            kiOpponents: {
                leicht: { enabled: true, ranked: false },
                mittel: { enabled: true, ranked: true },
                schwer: { enabled: false, ranked: true },
            },
        }, 'admin');
        ok(!saved.error
            && saved.kiOpponents.leicht.enabled === true && saved.kiOpponents.leicht.ranked === false
            && saved.kiOpponents.mittel.enabled === true && saved.kiOpponents.mittel.ranked === true
            && saved.kiOpponents.schwer.enabled === false && saved.kiOpponents.schwer.ranked === true,
        'configure() saves independent participation and MMR switches');

        const legacy = await ladder.configure({ ...base, enabled: false }, 'admin');
        ok(!legacy.error && legacy.kiOpponents.mittel.enabled === true && legacy.kiOpponents.mittel.ranked === true,
            'configure() without kiOpponents preserves previously saved KI settings');
    } finally {
        Setting.findByPk = origFind;
        Setting.upsert = origUpsert;
    }
}

function testCreateLadderKiGame() {
    const bot = { id: 'b1', username: 'Bot1', isBot: true };
    const human = { id: 'h1', username: 'Human', isBot: false };

    ok(!!L.createLadderKiGame(human, 'leicht').error
        && !!L.createLadderKiGame(null, 'leicht').error
        && !!L.createLadderKiGame(bot, 'extrem').error
        && !!L.createLadderKiGame(bot, 'mittel', { turnDays: 2 }).error,
    'createLadderKiGame validates bot account, difficulty, and turnDays');

    // Default normal create() still blocks 1 human + 1 KI without internal flags
    const blocked = L.create(human, { arena: true, arenaKi: false, config: { mapKey: 'plaettchen', playerCount: 2, kiCount: 1 } });
    ok(!!blocked.error, 'normal create() still enforces 2-human minimum');

    // Unrated KI Leicht
    const unrated = L.createLadderKiGame(bot, 'leicht', { ranked: false, turnDays: 3 });
    ok(!unrated.error, 'createLadderKiGame creates unrated KI Leicht game', unrated.error);
    const g1 = unrated.g;
    const botSeat1 = g1.seats.find(s => s.userId === 'b1');
    const kiSeat1 = g1.seats.find(s => s.kind === 'ki');
    ok(g1.status === 'placement' && g1.seats.length === 2 && !!botSeat1 && !!kiSeat1,
        'bot-vs-KI game starts in placement with 1 bot seat and 1 KI seat', g1.status);
    ok(g1.config.arena === true && g1.config.arenaLadder === true && g1.config.mapKey === 'plaettchen'
        && g1.config.isPublic === true && g1.config.noKi === false && g1.config.turnDays === 3,
    'bot-vs-KI game uses normal ladder settings');
    ok(g1.config.ranked === false && g1.config.difficulty === 'leicht'
        && kiSeat1.kiLevel === 'leicht' && kiSeat1.name === 'KI Leicht' && kiSeat1.userId === null,
    'unrated KI Leicht preserves difficulty, name, null userId, and ranked=false');
    ok(typeof L.leave(g1, 'b1') === 'string' && typeof L.cancel(g1, 'b1') === 'string' && g1.status === 'placement',
        'bot-vs-KI ladder game cannot be left or cancelled');

    // Rated KI Leicht must NOT be silently upgraded to schwer
    const ratedEasy = L.createLadderKiGame(bot, 'leicht', { ranked: true, turnDays: 1 });
    ok(!ratedEasy.error && ratedEasy.g.config.ranked === true && ratedEasy.g.config.difficulty === 'leicht'
        && ratedEasy.g.seats.find(s => s.kind === 'ki').kiLevel === 'leicht',
    'rated KI Leicht keeps difficulty=leicht while setting ranked=true');

    // Rated KI Mittel and Schwer
    for (const [level, label] of [['mittel', 'KI Mittel'], ['schwer', 'KI Schwer']]) {
        const res = L.createLadderKiGame(bot, level, { ranked: true, turnDays: 7 });
        const ks = res.g && res.g.seats.find(s => s.kind === 'ki');
        ok(!res.error && res.g.config.ranked === true && res.g.config.difficulty === level
            && res.g.config.turnDays === 7 && ks && ks.kiLevel === level && ks.name === label,
        `createLadderKiGame works for rated ${label}`);
    }

    // Random turn order: over 40 games both bot and KI should get slot 0 (startPlayer)
    let botFirst = 0, kiFirst = 0;
    for (let i = 0; i < 40; i++) {
        const { g, error } = L.createLadderKiGame(bot, 'mittel', { ranked: false, turnDays: 1 });
        if (error) continue;
        if (g.config.startPlayer === 0 && g.config.order[0] === 0 && g.config.order[1] === 1) {
            if (g.seats[0].kind === 'ki') kiFirst++;
            else botFirst++;
        }
    }
    ok(botFirst > 0 && kiFirst > 0,
        'createLadderKiGame randomizes bot/KI turn order via seatPositions()', `botFirst=${botFirst}, kiFirst=${kiFirst}`);
}

function testSelectKiMatchups() {
    const B = (id, mmr = 1000) => ({ id, mmr });
    const kiGame = (botId, level, status = 'finished', booked = true) => ({
        status,
        participantIds: [botId],
        seats: [
            { userId: botId, name: botId.toUpperCase(), kind: 'human' },
            { userId: null, name: ladder.kiLabel(level), kind: 'ki', kiLevel: level },
        ],
        result: booked ? { gameId: 'g-' + botId + '-' + level } : null,
    });

    const off = ladder.DEFAULT_KI_OPPONENTS;
    ok(ladder.selectKiMatchups([B('a')], [], off, true).length === 0,
        'no KI matchups when all KI levels are disabled');

    const easyOn = {
        leicht: { enabled: true, ranked: false },
        mittel: { enabled: false, ranked: false },
        schwer: { enabled: false, ranked: false },
    };
    const lone = ladder.selectKiMatchups([B('a')], [], easyOn, true);
    ok(lone.length === 1 && lone[0].bot.id === 'a' && lone[0].difficulty === 'leicht'
        && lone[0].kiId === 'ki:leicht' && lone[0].ranked === false,
    'lone opted-in bot pairs with enabled KI Leicht and respects ranked=false');

    // avoidRematches true vs false with single enabled KI level
    const prevEasy = [kiGame('a', 'leicht')];
    ok(ladder.selectKiMatchups([B('a')], prevEasy, easyOn, true).length === 0,
        'avoidRematches blocks immediate rematch against same KI level');
    ok(ladder.selectKiMatchups([B('a')], prevEasy, easyOn, false).length === 1,
        'avoidRematches=false allows immediate rematch against same KI level');

    // Cancelled / unbooked KI games do not block rematches
    ok(ladder.selectKiMatchups([B('a')], [kiGame('a', 'leicht', 'cancelled', false)], easyOn, true).length === 1,
        'cancelled KI game is not treated as a rematch');
    ok(ladder.selectKiMatchups([B('a')], [kiGame('a', 'leicht', 'finished', false)], easyOn, true).length === 1,
        'unbooked KI game is not treated as a rematch');

    // Rotation across multiple enabled KI levels with independent ranked switches
    const allOn = {
        leicht: { enabled: true, ranked: false },
        mittel: { enabled: true, ranked: true },
        schwer: { enabled: true, ranked: true },
    };
    const nextAfterEasy = ladder.selectKiMatchups([B('a')], [kiGame('a', 'leicht')], allOn, true);
    ok(nextAfterEasy.length === 1 && nextAfterEasy[0].difficulty === 'mittel' && nextAfterEasy[0].ranked === true,
        'bot rotates from KI Leicht to KI Mittel and carries ranked=true');

    const batch = ladder.selectKiMatchups([B('a'), B('b'), B('c')], [], allOn, true);
    ok(batch.map(m => m.difficulty).sort().join(',') === 'leicht,mittel,schwer',
        'multiple unmatched bots spread evenly across enabled KI levels', batch.map(m => m.bot.id + ':' + m.difficulty).join(', '));

    // Existing human-bot vs human-bot pairing stays unchanged
    const pair = ladder.selectMatchups([B('a'), B('b')], [], true);
    ok(pair.length === 1 && pair[0].map(x => x.id).sort().join(',') === 'a,b',
        'selectMatchups still pairs two human bots normally');
}

function testStandingsAndRatings() {
    const botVsKi = (botId, botName, level, winners, extra) => Object.assign({
        status: 'finished',
        result: { gameId: 'g1', winners },
        seats: [
            { userId: botId, name: botName, kind: 'human' },
            { userId: null, name: ladder.kiLabel(level), kind: 'ki', kiLevel: level },
        ],
    }, extra);

    const table = ladder.standingsOf([
        botVsKi('b1', 'Alpha', 'leicht', ['Alpha']),                           // Alpha win vs KI Leicht
        botVsKi('b1', 'Alpha', 'mittel', ['Alpha', 'KI Mittel']),              // Alpha draw vs KI Mittel
        botVsKi('b2', 'Beta', 'schwer', ['KI Schwer']),                        // KI Schwer win vs Beta
        // KI takeover of replaced bot must stay attributed to Beta's userId (not ki:schwer)
        {
            status: 'finished',
            result: { gameId: 'g2', winners: ['Beta'] },
            seats: [
                { userId: 'b1', name: 'Alpha', kind: 'human' },
                { userId: 'b2', name: 'Beta', kind: 'human', replaced: true },
            ],
        },
        // In-progress and cancelled KI games do not count as played
        botVsKi('b3', 'Gamma', 'leicht', [], { status: 'playing', result: null }),
        botVsKi('b3', 'Gamma', 'mittel', [], { status: 'cancelled', result: null }),
    ]);
    const row = name => table.find(r => r.name === name);
    ok(row('KI Schwer') && row('KI Schwer').games === 1 && row('KI Schwer').wins === 1 && row('KI Schwer').score === 1,
        'KI Schwer win is counted under canonical KI identity without mixing replaced-bot takeover');
    ok(row('KI Mittel') && row('KI Mittel').games === 1 && row('KI Mittel').draws === 1 && row('KI Mittel').score === 0.5,
        'KI Mittel draw is counted under canonical KI identity');
    ok(row('KI Leicht') && row('KI Leicht').games === 1 && row('KI Leicht').wins === 0 && row('KI Leicht').draws === 0 && row('KI Leicht').score === 0,
        'KI Leicht loss is counted under canonical KI identity');
    ok(row('Alpha') && row('Alpha').games === 3 && row('Alpha').wins === 1 && row('Alpha').draws === 1,
        'player bot counts wins and draws across bot-vs-KI and bot-vs-bot games');
    ok(row('Beta') && row('Beta').games === 2 && row('Beta').wins === 0 && row('Beta').score === 0,
        'replaced bot takeover remains a loss on Beta, not on KI Schwer');
    ok(row('Gamma') && row('Gamma').games === 0 && row('Gamma').score === null,
        'in-progress and cancelled bot-vs-KI games leave Gamma without a score');

    // Rated vs unrated MMR handling (mirrors utils/rating.js behavior)
    const botMmr = 1000;
    const kiMmr = 1000;
    const applyBook = (ranked, botWon) => {
        const players = [
            { dbUserId: 'b1', mmr: botMmr, points: botWon ? 120 : 80, isWinner: botWon },
            { dbUserId: ladder.kiIdentity('mittel'), mmr: kiMmr, points: botWon ? 80 : 120, isWinner: !botWon },
        ];
        if (!ranked) return players.map(p => ({ dbUserId: p.dbUserId, oldMmr: p.mmr, mmrChange: 0, newMmr: p.mmr }));
        return calculateMMR(players);
    };

    const rated = applyBook(true, true);
    const ratedBot = rated.find(r => r.dbUserId === 'b1');
    const ratedKi = rated.find(r => r.dbUserId === 'ki:mittel');
    ok(ratedBot.newMmr > botMmr && ratedKi.newMmr < kiMmr && ratedBot.mmrChange === -ratedKi.mmrChange,
        'with MMR on, bot win raises bot rating and lowers KI level rating');

    const unrated = applyBook(false, true);
    ok(unrated.every(r => r.mmrChange === 0 && r.newMmr === 1000),
        'with MMR off, both bot and KI level ratings remain unchanged');
}

async function testPersistedStandingsAndRatings() {
    const origQuery = sequelize.query;
    const origTx = sequelize.transaction;
    const origUserFind = User.findAll;
    const origUserUpdate = User.update;
    const origGameCreate = Game.create;

    try {
        // 1. ladder.enter() and ladder.book() persist canonical KI identities in arena_standings
        const queries = [];
        sequelize.query = async (sql, opts) => {
            queries.push({ sql, opts });
            return [];
        };
        const game = {
            engine: 'v999',
            seats: [
                { userId: '00000000-0000-0000-0000-000000000001', name: 'Alpha', kind: 'human' },
                { userId: null, name: 'KI Schwer', kind: 'ki', kiLevel: 'schwer' },
            ],
        };
        await ladder.enter(game);
        const enterQ = queries[0];
        ok(!!enterQ && enterQ.sql.includes('ARRAY[:ids]::varchar[]')
            && enterQ.opts.replacements.ids.join(',') === '00000000-0000-0000-0000-000000000001,ki:schwer'
            && enterQ.opts.replacements.names.join(',') === 'Alpha,KI Schwer',
        'ladder.enter() inserts bot UUID and canonical ki:<level> identity into arena_standings');

        queries.length = 0;
        const tx = { id: 'tx-1' };
        await ladder.book(game, ['KI Schwer'], tx);
        ok(queries.length === 2
            && queries[0].opts.replacements.id === '00000000-0000-0000-0000-000000000001' && queries[0].opts.replacements.win === 0
            && queries[1].opts.replacements.id === 'ki:schwer' && queries[1].opts.replacements.name === 'KI Schwer'
            && queries[1].opts.replacements.win === 1 && queries[1].opts.replacements.draw === 0
            && queries[1].opts.transaction === tx,
        'ladder.book() records KI win under canonical ki:<level> identity in the transaction');

        // 2. Rating.book() reads, locks, and updates arena_ki_ratings inside the shared transaction
        const userStore = new Map([['u-bot', { id: 'u-bot', mmr: 1000, gamesPlayed: 5 }]]);
        const kiStore = new Map([['ki:mittel', { id: 'ki:mittel', mmr: 1200, gamesPlayed: 10 }]]);
        const fakeTx = { LOCK: { UPDATE: 'UPDATE' } };
        sequelize.transaction = async fn => fn(fakeTx);
        User.findAll = async ({ where }) => where.id.filter(id => userStore.has(id)).map(id => ({ id, mmr: userStore.get(id).mmr }));
        User.update = async (values, { where }) => {
            const u = userStore.get(where.id);
            if (!u) return;
            if (values.mmr !== undefined) u.mmr = values.mmr;
            u.gamesPlayed += 1;
        };
        Game.create = async (data) => ({ id: 'game-1', ...data });
        sequelize.query = async (sql, opts = {}) => {
            const { replacements = {} } = opts;
            if (sql.includes('INSERT INTO arena_ki_ratings')) {
                for (const id of replacements.kiIds || []) {
                    if (!kiStore.has(id)) kiStore.set(id, { id, mmr: 1000, gamesPlayed: 0 });
                }
                return [];
            }
            if (sql.includes('SELECT id, mmr FROM arena_ki_ratings')) {
                return (replacements.kiIds || []).filter(id => kiStore.has(id)).map(id => ({ id, mmr: kiStore.get(id).mmr }));
            }
            if (sql.includes('UPDATE arena_ki_ratings')) {
                const k = kiStore.get(replacements.id);
                if (k) {
                    if (replacements.mmr !== undefined) k.mmr = replacements.mmr;
                    k.gamesPlayed += 1;
                }
                return [];
            }
            return [];
        };

        // Rated game: bot beats 1200-MMR KI Mittel -> uses persisted 1200 MMR and updates both
        const ratedPlayers = [
            { dbUserId: 'u-bot', points: 120, isWinner: true },
            { dbUserId: null, kiId: 'ki:mittel', points: 80, isWinner: false },
        ];
        await Rating.book({ players: ratedPlayers, ranked: true, record: ps => ({ participants: ps }) });
        const botAfterRated = userStore.get('u-bot');
        const kiAfterRated = kiStore.get('ki:mittel');
        ok(ratedPlayers[1].oldMmr === 1200
            && botAfterRated.mmr > 1000 && kiAfterRated.mmr < 1200
            && ratedPlayers[0].mmrShift === -ratedPlayers[1].mmrShift
            && botAfterRated.gamesPlayed === 6 && kiAfterRated.gamesPlayed === 11,
        'Rating.book() updates both bot and persisted KI rating in rated games',
        `bot=${botAfterRated.mmr}, ki=${kiAfterRated.mmr}, shifts=${ratedPlayers[0].mmrShift}/${ratedPlayers[1].mmrShift}`);

        // Unrated game: neither MMR changes, both gamesPlayed increment
        const botMmrBefore = botAfterRated.mmr;
        const kiMmrBefore = kiAfterRated.mmr;
        const unratedPlayers = [
            { dbUserId: 'u-bot', points: 80, isWinner: false },
            { dbUserId: null, kiId: 'ki:mittel', points: 120, isWinner: true },
        ];
        await Rating.book({ players: unratedPlayers, ranked: false, record: ps => ({ participants: ps }) });
        ok(userStore.get('u-bot').mmr === botMmrBefore
            && kiStore.get('ki:mittel').mmr === kiMmrBefore
            && userStore.get('u-bot').gamesPlayed === 7
            && kiStore.get('ki:mittel').gamesPlayed === 12,
        'Rating.book() leaves both bot and KI MMRs unchanged in unrated games');
    } finally {
        sequelize.query = origQuery;
        sequelize.transaction = origTx;
        User.findAll = origUserFind;
        User.update = origUserUpdate;
        Game.create = origGameCreate;
    }
}

(async () => {
    await testConfigAndValidation();
    testCreateLadderKiGame();
    testSelectKiMatchups();
    testStandingsAndRatings();
    await testPersistedStandingsAndRatings();
    console.log(failed ? `\n${failed} check(s) failed` : '\nall passed');
    process.exit(failed ? 1 : 0);
})().catch(err => { console.error(err); process.exit(1); });
