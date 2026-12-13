/**
 * Asynchronous games ("Korrespondenzspiele") – the rules of the meta game, without database or
 * sockets. Everything works on a plain object `g`:
 *
 *   g = {
 *     id, joinCode, hostUserId, status, engine (version the game is played with, see ENG),      // setup → [civdraft →] placement | draft → playing → finished | cancelled
 *     config: { mapKey, civMode, turnOrder, humanCount, events, eventMode, wonders, expCivs, hexTiles, difficulty, ranked,
 *               isPublic, noKi, duel, seed, startPlayer, order, map?, setup?, marathon? },
 *     seats:  [{ slot, civ, ability, kind, userId, name, roman, color, drafted, kiLevel,
 *                started, replaced, penalty, joinedAt }],   // index = slot = newGame() players index
 *     invites: [{ userId, username, status }],
 *     chat:   [message] – the last 200 chat messages (utils/chat.js),
 *     stats:  score and counts over the rounds, key moments (utils/stats.js),
 *     marks:  per state player the point of their last turn ("since your last turn", utils/summary.js),
 *     scenes: what happened as scenes for the clients, since the earliest mark (utils/scenes.js),
 *     pre:    null | { plan } (tile map placement) | { draft: { V, D } } (Marathon)
 *             | { civdraft: D } (nation draft, F34 – utils/civdraft.js),
 *     hold:   true while the game waits for an unclaimed seat (S.cur is that seat, its
 *             beginTurn has not run yet),
 *     state:  the engine state S, or null before the game itself starts,
 *   }
 *
 * Seats: `kind` 'human' with a userId is a player; 'human' without userId is a free seat
 * (placeholder in the engine state); 'ki' fills seats beyond the player amount (level from
 * config.difficulty) and takes over a human seat after 7 days of inactivity (`replaced`).
 * 'bot' only appears in games created before KI fill-ins.
 *
 * Turn positions (F34, config.turnOrder 'pick' | 'random'): the seats are positions – slot 0 moves
 * first (the engine runs with seatOrder). Players pick a free position on joining ('pick'), or the
 * positions are shuffled once everybody is there ('random'); the KI takes the free ones. Then the
 * nations: picked on joining (civMode fixed), dealt (random) or drafted in reverse position order
 * (draft / randomDraft, status 'civdraft'). Games without turnOrder keep the classic rules.
 */
const appConfig = require('../config');
const { isTileMap, rankedError } = require('../game-core/ranked');
const { autoPlaceSeat } = require('../game-core/placement');
const ScenarioGoal = require('../game-core/scenario');
const engine = require('../engine-adapter');
const { renameInState } = require('../utils/rename');
const Summary = require('../utils/summary');
const Scenes = require('../utils/scenes');
const Resign = require('../utils/resign');
const { fail } = require('../utils/errors');
const CivDraft = require('../utils/civdraft');
const BotFilter = require('../utils/botfilter');
const Stats = require('../utils/stats');
const E = () => engine.getEngine();
/* Each game plays with the engine version it was started on (g.engine): games from before
   the game shipped with this server have none and count as v83, a label only by now: forVersion
   runs them on the current engine. New games get the current one. */
const engineVersionOf = g => (g && g.engine) || engine.LEGACY_VERSION;
const ENG = g => engine.forVersion(engineVersionOf(g));
// Experimental tile mode: hexagons up to v106 (`hex`), since v107 the 14-triangle map for four empires (`shape`).
// Each engine reads only its own option, so both are passed.
const tileOpts = on => on ? { hex: true, shape: 'tri14' } : {};

const MAP_KEYS = ['0', 'plaettchen', 'marathon', 'eigene'];
/** The map of a Korrespondenzspiel: 'random' (the live lobby's name of the tile map) is the tile map, unknown keys the classic one. */
const mapKeyOf = key => isTileMap(key) ? 'plaettchen' : MAP_KEYS.includes(key) ? key : '0';
const { KI_TAKEOVER_LEVEL, MMR_PENALTY } = appConfig;   // client/constants.js
/** Time per turn a host can pick for a Korrespondenzspiel (days). */
const TURN_DAYS = [1, 3, 7];

const isTile = g => g.config.mapKey === 'plaettchen';
const isCustom = g => g.config.mapKey === 'eigene';
// the standard Marathon map, or a custom map set to the marathon rules (map editor)
const isMarathon = g => g.config.mapKey === 'marathon' || (isCustom(g) && !!(g.config.customMap && g.config.customMap.marathon));
const hasPrephase = g => isTile(g) || isMarathon(g);
/* Nation chosen freely, also several times: the tile map and custom maps – their start points
   belong to no nation. On the fixed maps and the standard Marathon every nation sits once. */
const freeCivs = g => isTile(g) || isCustom(g);
/* Players (multiplayer extension): config.playerCount empires in all, config.humanCount of them humans, the rest
   KI (kiCount, chosen when creating). noKi = no KI at all: the game waits until everybody has
   joined. Games from before the extension have no playerCount: 4, or exactly the humans without KI. */
const playerCount = g => g.config.playerCount || (g.config.noKi ? g.config.humanCount : 4);
/** How many empires a map allows (mapLimits in engine.js) – v83 engines don't know it. */
function limitsOf(g, mapKey, customMap) {
    const fn = (g && ENG(g).getEngine().mapLimits) || E().mapLimits;
    return fn ? fn(mapKey, customMap) : { min: 2, max: 4, marathon: mapKey === 'marathon' };
}
const countError = (lim, n) => n < lim.min || n > lim.max
    ? (lim.min === lim.max ? fail('map_exact_empires', lim.min) : fail('map_empire_range', lim.min, lim.max))
    : null;
const shuffle = list => { const a = list.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
/** n nations, as evenly as possible: each nation once before any comes twice. */
const dealCivs = (civs, n) => { const out = []; while (out.length < n) out.push(...shuffle(civs)); return out.slice(0, n); };
const isFree = s => s.kind === 'human' && !s.userId;
const claimedCount = g => g.seats.filter(s => s.userId).length;
const seatOf = (g, userId) => g.seats.find(s => s.userId === userId && !s.replaced) || null;
/** The nations a game offers: the base ones, with expCivs also the experimental ones (v111). */
const civsOf = g => ENG(g).civsFor(g.config);
const civKeys = g => civsOf(g).map(c => c.k);
const blankSeat = slot => ({
    slot, civ: null, ability: 'basis', kind: 'human', userId: null, name: null,
    roman: null, color: null, started: false, replaced: false, penalty: 0, joinedAt: null,
});
const makeKiSeat = (g, s) => Object.assign(s, {
    kind: 'ki', kiLevel: ENG(g).kiLevelFor(g.config.difficulty),
    ability: isMarathon(g) || !s.civ ? 'basis' : resolveAbility(s.civ, 'random'),
});
/** Random nations, dealt at the start (F32) – and not dealt yet. */
const awaitsDeal = g => !!(g.config.dealAtStart && !g.config.order);
/** Turn positions (F34): the seats are positions, set before the nations. */
const positional = g => CivDraft.modesOf(g.config).turnOrder !== 'classic';
const drafting = g => CivDraft.isDraft(g.config.civMode);

/**
 * F32: the last human has joined a game with random nations – deal the nations now, as one
 * shuffled hand for all seats. Turn positions as before: the host first, then the others in
 * the order they joined, the last positions are the KI's.
 */
function dealRandom(g) {
    const total = g.seats.length, civs = civKeys(g);
    const dealt = freeCivs(g) ? dealCivs(civs, total) : shuffle(civs).slice(0, total);
    const order = ENG(g).turnOrderSlots(dealt, 0);
    const humans = g.seats.filter(s => s.userId)
        .sort((a, b) => (b.userId === g.hostUserId) - (a.userId === g.hostUserId) || (a.joinedAt || 0) - (b.joinedAt || 0));
    const seats = dealt.map((civ, slot) => Object.assign(blankSeat(slot), { civ }));
    order.forEach((slot, pos) => {
        const s = seats[slot], h = humans[pos];
        if (!h) return makeKiSeat(g, s);
        Object.assign(s, { userId: h.userId, name: h.name, joinedAt: h.joinedAt, botAccount: !!h.botAccount });
        s.ability = isMarathon(g) ? 'basis' : resolveAbility(s.civ, 'random');
    });
    g.seats = seats;
    g.config.order = order;
    g.config.startPlayer = order[0];        // slot 0: the host
}
const civDef = k => (E().ALL_CIVS || []).find(c => c.k === k) || null;   // every nation, also experimental
const pick = list => list[Math.floor(Math.random() * list.length)];
const deepCopy = x => JSON.parse(JSON.stringify(x));

/** The adapter functions expect a live-lobby session: { gameConfig, players, draft }. */
const lobbyOf = g => ({ gameConfig: g.config, players: g.seats, draft: g.pre && g.pre.draft });

/** State index of a seat (newGame sorts into turn order and records the slot). */
const stateIndex = (g, slot) => g.state ? g.state.players.findIndex(p => p.slot === slot) : -1;

/** KI levels for the computer seats, easy → hard (KI_LEVELS in data.js). */
function kiLevels() {
    return engine.engineConst('KI_LEVELS') || [{ k: 'leicht' }, { k: 'mittel' }, { k: 'schwer' }];
}

/** Resolve "random" and check an ability key against a civ. Returns the key or null. */
function resolveAbility(civ, ability) {
    const def = civDef(civ);
    if (!def) return null;
    if (!ability || ability === 'random' || ability === 'zufall') return pick(def.abilities).k;
    return def.abilities.some(a => a.k === ability) ? ability : null;
}

function resolveCiv(g, civ, taken) {
    if (!civ || civ === 'random' || civ === 'zufall') {
        const free = civKeys(g).filter(k => !taken.includes(k));
        return pick(free.length ? free : civKeys(g));
    }
    return civKeys(g).includes(civ) ? civ : null;
}

// ── Creating ──────────────────────────────────────────────────────────────────

/**
 * Build a new game for `host` ({ id, username }). `opts` = { config, civ, ability }.
 * Returns { g } or { error }. Fixed maps start right away – the host plays turn 1.
 */
function create(host, opts) {
    if (!engine.ensureEngineLoaded()) return fail('engine_not_ready');
    const raw = (opts && opts.config) || {};
    const config = {
        mapKey: mapKeyOf(raw.mapKey),
        civMode: CivDraft.CIV_MODES.includes(raw.civMode) ? raw.civMode : 'fixed',
        turnOrder: CivDraft.TURN_ORDERS.includes(raw.turnOrder) ? raw.turnOrder : 'classic',
        events: !!raw.events,
        eventMode: raw.eventMode === 'easy' ? 'easy' : 'hard',
        wonders: !!raw.wonders,
        hexTiles: raw.hexTiles === true && raw.mapKey === 'plaettchen',
        expCivs: raw.expCivs === true,        // experimental nations (v111) – checked below with the map
        // older clients still send a bot difficulty – kiLevelFor maps it
        difficulty: engine.kiLevelFor(raw.difficulty),
        ranked: !!raw.ranked,
        isPublic: !!raw.isPublic,
        // time per turn in days (F19); setup keeps 7 days to find players
        turnDays: TURN_DAYS.includes(raw.turnDays) ? raw.turnDays : 7,
        seed: Math.floor(Math.random() * 2 ** 31),
    };
    // Ranked: KI on the hardest level (as in live lobbies)
    if (config.ranked) config.difficulty = kiLevels()[kiLevels().length - 1].k;
    if (config.mapKey === 'marathon' && !engine.marathonAvailable())
        return fail('no_marathon');
    // Custom map (the host's map library, or loaded by its code): its start points take any
    // nation, as many empires as it has start points. Only the checked, clean copy is stored.
    if (config.mapKey === 'eigene') {
        const r = engine.checkCustomMap(raw.customMap);
        if (r.error) return fail('custom_map', r.error);
        config.customMap = r.map;
    }
    config.expCivs = CivDraft.expCivsOn(config);
    // Empires in all and how many of them the KI plays. Older clients send humanCount (+ noKi).
    let total = parseInt(raw.playerCount, 10), ki = parseInt(raw.kiCount, 10);
    if (!Number.isInteger(total)) {
        const h = Math.max(2, Math.min(4, parseInt(raw.humanCount, 10) || 2));
        total = raw.noKi ? h : 4;
        ki = total - h;
    }
    if (!Number.isInteger(ki) || ki < 0) ki = 0;
    const lim = limitsOf(null, config.mapKey, config.customMap);
    const cErr = countError(lim, total);
    if (cErr) return cErr;
    const rErr = config.ranked && rankedError(config.mapKey, total);
    if (rErr) return rErr;
    // the weekly challenge (utils/challenge.js) is played alone; only the server creates it
    const challenge = opts && typeof opts.challenge === 'string' ? opts.challenge : null;
    if (total - ki < 2 && !challenge) return fail('async_needs_two_humans');
    // fixedDice: tech availability and events fall the same in every attempt of the week, however
    // it is played (the engine's fixed dice; engines before it ignore the field)
    if (challenge) Object.assign(config, { challenge, isPublic: false, ranked: false, seed: Number.isInteger(opts.seed) ? opts.seed : config.seed });
    if (challenge) config.fixedDice = config.seed;
    // the weekly challenge keeps the classic rules; a draft never has the classic order
    if (challenge) Object.assign(config, { civMode: 'fixed', turnOrder: 'classic' });
    // a game of the bot ladder (async/ladder.js): only the server sets it, never a request
    if (opts && opts.arena === true) config.arena = true;
    Object.assign(config, CivDraft.modesOf(config));
    Object.assign(config, { playerCount: total, humanCount: total - ki, noKi: ki === 0 });
    // Player-bots (bot accounts, utils/bots.js) take human seats like players, never the KI's;
    // the host allows them and may limit them (null = no limit). A bot as host always allows them.
    const botLimit = parseInt(raw.playerBotLimit, 10);
    config.playerBots = !!host.isBot || raw.playerBots === true;
    config.playerBotLimit = Number.isInteger(botLimit) && botLimit >= 1 ? Math.min(botLimit, total) : null;
    // which bots (utils/botfilter.js), fixed from now on; with a bot as host "own" = its owner's
    config.playerBotFilter = config.playerBots ? BotFilter.clean(raw.playerBotFilter) : null;
    if (host.isBot) config.hostBotOwnerId = host.ownerId || null;

    const requestedEngine = opts && typeof opts.engine === 'string' && opts.engine ? opts.engine : null;
    const g = {
        engine: requestedEngine || engine.version(), // played with this engine version to the end
        hostUserId: host.id, status: 'setup', config,
        seats: [], invites: [], pre: null, hold: false, state: null, result: null,
    };
    const blank = blankSeat;
    const civs = civKeys(g);
    const kiSeats = total - config.humanCount;
    const kiSeat = s => makeKiSeat(g, s);
    let hostSlot = 0;

    if (positional(g)) {
        // F34: the seats are positions. The host takes the one asked for ('pick'), the KI takes
        // the free ones once everybody is there; the nation now only with civMode fixed.
        g.seats = Array.from({ length: total }, (_, slot) => blank(slot));
        const pos = parseInt(opts.pos, 10);
        if (config.turnOrder === 'pick' && pos >= 0 && pos < total) hostSlot = pos;
        if (config.civMode === 'fixed') {
            const civ = resolveCiv(g, opts.civ, []);
            if (!civ) return fail('unknown_nation');
            g.seats[hostSlot].civ = civ;
            g.seats[hostSlot].ability = isMarathon(g) ? 'basis' : (resolveAbility(civ, opts.ability) || 'basis');
        }
    } else if (config.civMode === 'random') {
        // F32: nothing is dealt yet. Seats without a nation – the humans', then the KI's – and
        // once the last human has joined, dealRandom() deals nations and turn positions. So
        // nobody (the host neither) knows their nation before, and can't pick it by skipping
        // or recreating games.
        config.dealAtStart = true;
        g.seats = Array.from({ length: total }, (_, slot) => blank(slot));
        g.seats.slice(config.humanCount).forEach(kiSeat);
    } else if (freeCivs(g)) {
        // Tile map / custom map: any nation, also twice – the host takes slot 0, the others
        // choose on joining; the KI seats (the last ones) get a nation now
        g.seats = Array.from({ length: total }, (_, slot) => blank(slot));
        const civ = resolveCiv(g, opts.civ, []);
        if (!civ) return fail('unknown_nation');
        g.seats[0].civ = civ;
        g.seats[0].ability = isMarathon(g) ? 'basis' : (resolveAbility(civ, opts.ability) || 'basis');
        const kiCivs = dealCivs(civs, kiSeats);
        g.seats.slice(total - kiSeats).forEach((s, i) => { s.civ = kiCivs[i]; kiSeat(s); });
    } else {
        // Fixed map / Marathon: one seat per nation, the host picks one. Which of the others
        // the KI plays and which leave (fewer than four empires) is settled once all humans
        // are there (fillBots).
        g.seats = civs.map((civ, slot) => Object.assign(blank(slot), { civ }));
        const civ = resolveCiv(g, opts.civ, []);
        if (!civ) return fail('unknown_nation');
        hostSlot = civs.indexOf(civ);
        if (!isMarathon(g)) g.seats[hostSlot].ability = resolveAbility(civ, opts.ability) || 'basis';
    }

    Object.assign(g.seats[hostSlot], { userId: host.id, name: host.username, joinedAt: Date.now(), botAccount: !!host.isBot });
    config.startPlayer = hostSlot;          // the host always moves first

    /* Start right away (the host plays turn 1 while the others join) when the seats are
       final already: all four nations of a fixed map. Otherwise – always without KI, and with
       random nations since F32 (dealt once everybody is there) – the game starts then. */
    // the weekly challenge: the KI takes the other seats right away, all with the base ability –
    // the same opponents for everybody
    if (challenge) {
        fillBots(g);
        // the same opponents in every attempt: on a free map the other nations in a fixed order
        // (not dealt at random); the week's seed makes the tile map and its placement the same
        const others = civKeys(g).filter(k => k !== g.seats[hostSlot].civ);
        g.seats.filter(s => s.kind === 'ki').forEach((s, i) => {
            if (freeCivs(g)) s.civ = others[i % others.length];
            s.ability = 'basis';
        });
        // a tile map: the challenger places the start tile right away (the KI's lie already)
        if (hasPrephase(g)) startPrephase(g);
    }
    // with positions (F34) the game waits for everybody: positions and nations come then
    const seatsFinal = positional(g) ? false : config.civMode === 'random' ? !awaitsDeal(g) : !freeCivs(g) && total === 4;
    if (!hasPrephase(g) && !config.noKi && seatsFinal) startGame(g);
    return { g };
}

/** Create the engine state (all pre-phases done) and mark the first seat as started. */
function startGame(g) {
    g.config.duel = g.seats.length === 2;     // two empires: duel thresholds, on any map
    ENG(g).assignDoubles(g.seats);            // a nation twice: Roman numerals, own colours
    g.state = ENG(g).createGame(lobbyOf(g));
    g.status = 'playing';
    g.hold = false;
    g.pre = null;
    markStarted(g);
}

function markStarted(g) {
    const p = g.state.players[g.state.cur];
    if (p && g.seats[p.slot]) g.seats[p.slot].started = true;
}

// ── Joining and leaving ───────────────────────────────────────────────────────

/** Which seats can a joiner take right now? (for the join dialog) */
/**
 * null if one more player-bot may join, else why not (the host's own bot seat doesn't count).
 * With `bot` ({ id, ownerId, friendIds: Set }) also the host's bot filter (utils/botfilter.js).
 */
function playerBotRoom(g, bot) {
    if (!g.config.playerBots) return fail('async_no_player_bots');
    const count = g.seats.filter(s => s.botAccount && s.userId && !s.replaced && s.userId !== g.hostUserId).length;
    if (g.config.playerBotLimit != null && count >= g.config.playerBotLimit) return fail('async_player_bots_full');
    if (!bot || !g.config.playerBotFilter) return null;
    // a bot as host has no friends, its "own" bots are those of its owner
    const botHost = !!g.config.hostBotOwnerId;
    return BotFilter.check(g.config.playerBotFilter, botHost ? g.config.hostBotOwnerId : g.hostUserId, {
        id: bot.id, ownerId: bot.ownerId, friend: !botHost && !!(bot.friendIds && bot.friendIds.has(g.hostUserId)),
    });
}

function freeSeats(g) {
    if (!['setup', 'playing'].includes(g.status) || claimedCount(g) >= g.config.humanCount) return [];
    if (positional(g)) return positionalFreeSeats(g);
    if (awaitsDeal(g)) return [g.seats.find(isFree)].filter(Boolean).map(s => ({ slot: s.slot, civ: null }));
    if (g.config.civMode === 'random') return [nextRandomSeat(g)].filter(Boolean).map(s => ({ slot: s.slot, civ: s.civ }));
    if (freeCivs(g)) return civKeys(g).map(civ => ({ slot: null, civ }));
    return g.seats.filter(isFree).map(s => ({ slot: s.slot, civ: s.civ }));
}

/**
 * F34: what a joiner can take – { slot, civ } for every free position (slot null: positions are
 * dealt at the start) and, with civMode fixed, every nation still to have (civ null otherwise).
 */
function positionalFreeSeats(g) {
    const pick = g.config.turnOrder === 'pick';
    const slots = pick ? g.seats.filter(isFree).map(s => s.slot) : [null];
    if (g.config.civMode !== 'fixed') return slots.map(slot => ({ slot, civ: null }));
    const taken = g.seats.filter(s => s.userId).map(s => s.civ);
    const civs = civKeys(g).filter(k => freeCivs(g) || !taken.includes(k));
    return slots.flatMap(slot => civs.map(civ => ({ slot, civ })));
}

function nextRandomSeat(g) {
    return (g.config.order || []).map(i => g.seats[i]).find(isFree) || null;
}

/**
 * `user` ({ id, username }) takes a seat. `opts` = { civ, ability } (fixed mode only).
 * Returns an error message or null.
 */
function join(g, user, opts) {
    opts = opts || {};
    if (g.seats.some(s => s.userId === user.id)) return fail('already_in_game');
    if (!['setup', 'playing'].includes(g.status)) return fail('game_closed_to_join');
    if (claimedCount(g) >= g.config.humanCount) return fail('game_full');
    if (user.isBot) {
        const why = playerBotRoom(g, user);
        if (why) return why;
    }

    let seat, ability;
    if (positional(g)) {
        // F34: a free position – the one asked for ('pick', else a random free one)
        const free = g.seats.filter(isFree);
        const pos = parseInt(opts.pos, 10);
        seat = g.config.turnOrder === 'pick' && Number.isInteger(pos) ? free.find(s => s.slot === pos) : pick(free);
        if (!seat && g.config.turnOrder === 'pick' && Number.isInteger(pos)) return fail('position_taken');
        ability = 'basis';
        if (seat && g.config.civMode === 'fixed') {
            const taken = g.seats.filter(s => s.userId).map(s => s.civ);
            const civ = resolveCiv(g, opts.civ, freeCivs(g) ? [] : taken);
            if (!civ) return fail('unknown_nation');
            if (!freeCivs(g) && taken.includes(civ)) return fail('nation_taken');
            ability = isMarathon(g) ? 'basis' : resolveAbility(civ, opts.ability);
            if (ability) seat.civ = civ;
        }
    } else if (awaitsDeal(g)) {
        seat = g.seats.find(isFree);            // nation and ability come with dealRandom()
        ability = 'basis';
    } else if (g.config.civMode === 'random') {
        seat = nextRandomSeat(g);
        ability = seat && seat.ability;
    } else if (freeCivs(g)) {
        const civ = resolveCiv(g, opts.civ, []);
        if (!civ) return fail('unknown_nation');
        seat = g.seats.find(s => isFree(s) && !s.civ);
        if (seat) seat.civ = civ;
        ability = isMarathon(g) ? 'basis' : resolveAbility(civ, opts.ability);
    } else {
        const taken = g.seats.filter(s => !isFree(s)).map(s => s.civ);
        const civ = resolveCiv(g, opts.civ, taken);
        seat = g.seats.find(s => s.civ === civ && isFree(s));
        if (!seat) return fail('nation_taken');
        ability = isMarathon(g) ? 'basis' : resolveAbility(civ, opts.ability);
    }
    if (!seat) return fail('no_seat_left');
    if (!ability) return fail('unknown_ability');

    Object.assign(seat, { userId: user.id, name: user.username, ability, joinedAt: Date.now(), botAccount: !!user.isBot });
    const inv = g.invites.find(i => i.userId === user.id);
    if (inv) inv.status = 'accepted';

    if (g.state) {
        const i = stateIndex(g, seat.slot);
        g.state.players[i].name = user.username;
        // Fixed mode: the ability is chosen now. The seat has not had a turn yet (the game
        // waits before an unclaimed seat's turn begins), so newGame's start effects are redone.
        if (g.config.civMode === 'fixed' && !seat.started) ENG(g).applyLateAbility(g.state, i, ability);
    }
    if (positional(g)) {
        if (claimedCount(g) >= g.config.humanCount) seatPositions(g);
        return null;
    }
    if (claimedCount(g) >= g.config.humanCount && awaitsDeal(g)) dealRandom(g);
    if (claimedCount(g) >= g.config.humanCount) fillBots(g);
    if (g.status === 'setup' && claimedCount(g) >= g.config.humanCount) startPrephase(g);
    return null;
}

/**
 * Without KI: the nations nobody took leave the game before it starts. Seats are renumbered
 * (slot = index into newGame's players); the host keeps the first move. Two empires play
 * as a duel (higher victory thresholds), like "1 gegen 1" in a local game.
 */
function dropFreeSeats(g) {
    const host = g.seats.find(s => s.userId === g.hostUserId);
    g.seats = g.seats.filter(s => !isFree(s));
    g.seats.forEach((s, i) => { s.slot = i; });
    g.config.startPlayer = Math.max(0, g.seats.indexOf(host));
    g.config.order = ENG(g).turnOrderSlots(g.seats.map(s => s.civ), 0);
    g.config.playerCount = g.seats.length;
    g.config.humanCount = claimedCount(g);
    g.config.duel = g.seats.length === 2;
}

/** Leaving is free until your seat has had its first turn (or the pre-phase began). */
function leave(g, userId) {
    const seat = seatOf(g, userId);
    if (!seat) return fail('not_in_game');
    if (g.config.challenge || g.config.scenario) return fail('challenge_resign_only');
    if (g.config.arena) return fail('arena_resign_only');
    if (userId === g.hostUserId) return fail('host_cannot_leave');
    const free = g.status === 'setup' || (g.status === 'playing' && !seat.started);
    if (!free) return fail('leave_after_first_turn');

    Object.assign(seat, { userId: null, name: null, joinedAt: null });
    if (positional(g)) Object.assign(seat, { civ: null, ability: 'basis' });
    else if (g.config.civMode === 'fixed') {
        seat.ability = 'basis';
        if (freeCivs(g)) seat.civ = null;
    }
    if (g.state) {
        const i = stateIndex(g, seat.slot);
        g.state.players[i].name = null;
        if (g.config.civMode === 'fixed') ENG(g).applyLateAbility(g.state, i, 'basis');
    }
    // Seats that became bots because the game was full stay bots; the freed seat is open again.
    return null;
}

/** Host cancels: allowed until another human has played a turn / before the pre-phase. */
function cancel(g, userId) {
    if (userId !== g.hostUserId) return fail('host_only_cancel');
    if (g.config.challenge || g.config.scenario) return fail('challenge_resign_only');
    if (g.config.arena) return fail('arena_resign_only');
    const others = g.seats.filter(s => s.userId && s.userId !== userId);
    const ok = g.status === 'setup' || (g.status === 'playing' && others.every(s => !s.started));
    if (!ok) return fail('cancel_too_late');
    g.status = 'cancelled';
    return null;
}

/**
 * A weekly challenge attempt before its start (the start tile not placed) cannot be resigned:
 * the challenger starting another attempt cancels it (utils/challenge.js start).
 */
function dropChallenge(g, userId) {
    if (!g.config.challenge || userId !== g.hostUserId) return fail('host_only_cancel');
    if (g.status !== 'placement' && g.status !== 'draft') return fail('cancel_too_late');
    g.status = 'cancelled';
    return null;
}

/**
 * The humans are complete: free seats are filled with KI players up to playerCount, the rest
 * leave (a fixed map with fewer than four empires, a game without KI). A game that runs
 * already keeps every seat – the KI plays the free ones.
 */
function fillBots(g) {
    const free = shuffle(g.seats.filter(isFree));
    const computer = g.seats.filter(s => s.kind !== 'human').length;
    const need = g.state ? free.length : Math.max(0, playerCount(g) - claimedCount(g) - computer);
    free.slice(0, need).forEach(s => makeKi(g, s));
    if (g.seats.some(isFree)) dropFreeSeats(g);
}

/**
 * A seat nobody claimed becomes a KI player. It has not had a turn yet (the game waits
 * before an unclaimed seat's turn begins), so it still gets an ability like a human
 * (Marathon: drafted later).
 */
function makeKi(g, s) {
    if (!s.civ) s.civ = pick(civKeys(g));
    const ability = isMarathon(g) ? 'basis' : resolveAbility(s.civ, 'random');
    Object.assign(s, { kind: 'ki', kiLevel: ENG(g).kiLevelFor(g.config.difficulty), ability, name: null });
    if (g.state) {
        const i = stateIndex(g, s.slot);
        Object.assign(g.state.players[i], { kind: 'ki', kiLevel: s.kiLevel, name: null });
        ENG(g).applyLateAbility(g.state, i, ability);
    }
}

// ── Turn positions and the nation draft (F34) ─────────────────────────────────

/**
 * Everybody is there (or the setup time is up): the KI takes the free positions (without KI
 * they leave), 'random' shuffles the positions, then the nations – the KI's picked, dealt or
 * drafted – and the pre-phase or the game.
 */
function seatPositions(g) {
    fillBots(g);
    if (g.config.turnOrder === 'random') {
        g.seats = shuffle(g.seats);
        g.seats.forEach((s, i) => { s.slot = i; });
    }
    const n = g.seats.length;
    g.config.order = [...Array(n).keys()];
    g.config.startPlayer = 0;
    g.config.playerCount = n;
    const marathon = isMarathon(g);
    const ability = civ => (marathon ? 'basis' : resolveAbility(civ, 'random'));
    if (g.config.civMode === 'fixed') {
        // the KI takes nations nobody has (fixed maps), any nation on the free maps
        const taken = g.seats.filter(s => s.kind !== 'ki').map(s => s.civ);
        const rest = freeCivs(g) ? dealCivs(civKeys(g), n) : shuffle(civKeys(g).filter(k => !taken.includes(k)));
        g.seats.filter(s => s.kind === 'ki').forEach((s, i) => { s.civ = rest[i] || pick(civKeys(g)); s.ability = ability(s.civ); });
    } else if (g.config.civMode === 'random') {
        const dealt = freeCivs(g) ? dealCivs(civKeys(g), n) : shuffle(civKeys(g)).slice(0, n);
        g.seats.forEach((s, i) => { s.civ = dealt[i]; s.ability = ability(s.civ); });
    } else {
        g.seats.forEach(s => { s.civ = null; s.ability = 'basis'; });
        const D = CivDraft.newDraft({
            mode: g.config.civMode, n, civs: civsOf(g), uniqueCivs: !freeCivs(g), noAbility: marathon, rnd: Math.random,
        });
        g.pre = { civdraft: D };
        g.status = 'civdraft';
        return advanceCivDraft(g);
    }
    startPrephase(g);
}

/** KI seats and forced picks; the last pick starts the pre-phase or the game. */
function advanceCivDraft(g) {
    const D = g.pre.civdraft;
    CivDraft.settle(D, civsOf(g), Math.random, slot => g.seats[slot].kind !== 'human');
    if (CivDraft.done(D)) finishCivDraft(g);
}

/** A human picks a nation (and its ability) in the nation draft. */
function civDraftPick(g, userId, id, ability) {
    if (g.status !== 'civdraft') return fail('no_draft');
    const seat = seatOf(g, userId);
    if (!seat) return fail('not_in_game');
    const err = CivDraft.pick(g.pre.civdraft, seat.slot, String(id), ability == null ? null : String(ability), civsOf(g), Math.random);
    if (err) return err;
    advanceCivDraft(g);
    return null;
}

function finishCivDraft(g) {
    const D = g.pre.civdraft;
    g.seats.forEach(s => {
        const pk = D.picks[s.slot];
        if (pk) { s.civ = pk.civ; s.ability = pk.ability || 'basis'; }
    });
    g.pre = null;
    g.status = 'setup';             // startPrephase moves on to placement, the Marathon draft or the game
    startPrephase(g);
}

// ── Pre-phases: tile placement and Marathon draft ─────────────────────────────

function startPrephase(g) {
    g.config.duel = g.seats.length === 2;
    ENG(g).assignDoubles(g.seats);
    if (isTile(g)) {
        const seed = g.config.seed;
        const plan = ENG(g).getEngine().tilePlan(g.seats.map(s => s.civ), seed, tileOpts(g.config.hexTiles));
        if (!plan) throw new Error('Für diese Spielerzahl gibt es keine Plättchenkarte.');
        g.config.setup = ENG(g).rollSetup(lobbyOf(g), seed);
        const rnd = ENG(g).getEngine().mapRng(seed + 12345);
        plan.seats.forEach(ps => {
            const seat = g.seats[ps.idx];
            if (seat.kind === 'ki') autoPlaceSeat(ENG(g).getEngine(), plan, ps, { civ: seat.civ, ability: seat.ability }, g.config.setup, rnd);
            else if (seat.kind === 'bot') ENG(g).getEngine().botPlaceSeat(plan, ps, rnd);
        });
        g.pre = { plan: deepCopy(plan) };
        g.status = 'placement';
        if (plan.seats.every(ps => ps.cell != null)) finishPlacement(g);
    } else if (isMarathon(g)) {
        const lobby = lobbyOf(g);
        ENG(g).startDraft(lobby);
        g.pre = { draft: deepCopy(lobby.draft) };
        g.status = 'draft';
        if (ENG(g).isDraftDone(lobbyOf(g))) finishDraft(g);
    } else if (!g.state) {
        startGame(g);                       // waited until everybody was there
    }
}

/** A human places their start tile. */
function place(g, userId, o, cell) {
    if (g.status !== 'placement') return fail('no_placement');
    const seat = seatOf(g, userId);
    if (!seat) return fail('not_in_game');
    const ps = g.pre.plan.seats.find(x => x.idx === seat.slot);
    if (!ps) return fail('no_start_tile');
    if (ps.cell != null) return fail('start_tile_placed');
    const err = ENG(g).getEngine().placeSeat(g.pre.plan, ps, +o, +cell);
    if (err) return fail('rule', err);
    if (g.pre.plan.seats.every(x => x.cell != null)) finishPlacement(g);
    return null;
}

function finishPlacement(g) {
    g.pre.plan.revealed = true;
    g.config.map = ENG(g).getEngine().tileMap(g.pre.plan);
    startGame(g);
}

/**
 * A game of the bot ladder (async/ladder.js): two bot accounts on the tile map.
 * Standard games have random nations and turn order. When `pairId` is set (double-header),
 * `leg` is 1 or 2 and `pairSeed` pins slot 0/1 nations, abilities, tilePlan, rollSetup and
 * startPlayer = 0; leg 2 swaps the entrants between slots 0 and 1.
 * Only the server creates it; both bots start by placing their start tiles.
 */
const validPairSeed = seed => Number.isInteger(seed) && seed >= 1 && seed < 2 ** 31;
const pickSeeded = (list, rng) => list[Math.floor(rng() * list.length)];
function pairedDeal(g, pairSeed) {
    const eng = ENG(g).getEngine();
    const rng = typeof eng.mapRng === 'function' ? eng.mapRng(pairSeed) : (() => {
        let s = (pairSeed >>> 0) || 1;
        return () => { s = (Math.imul(1664525, s) + 1013904223) >>> 0; return s / 4294967296; };
    })();
    const civs = civKeys(g);
    const civ0 = pickSeeded(civs, rng);
    const others = civs.filter(k => k !== civ0);
    const civ1 = pickSeeded(others.length ? others : civs, rng);
    const allCivs = eng.ALL_CIVS || E().ALL_CIVS || [];
    const abilityFor = civ => {
        const def = allCivs.find(c => c.k === civ) || null;
        return def && def.abilities && def.abilities.length ? pickSeeded(def.abilities, rng).k : 'basis';
    };
    return [
        { civ: civ0, ability: abilityFor(civ0) },
        { civ: civ1, ability: abilityFor(civ1) },
    ];
}

function createLadderGame(a, b, { ranked = false, turnDays = 1, pairId = null, leg = null, pairSeed = null, engine: engineVersion = null } = {}) {
    if (!a.isBot || !b.isBot || a.id === b.id) return fail('arena_needs_two_bots');
    if (pairId != null) {
        if (leg !== 1 && leg !== 2) return { error: 'Ungültiges Doppelspiel-Bein.' };
        const seed = pairSeed == null ? (1 + Math.floor(Math.random() * (2 ** 31 - 1))) : pairSeed;
        if (!validPairSeed(seed)) return { error: 'Ungültiger Paar-Seed.' };
        const slot0 = leg === 1 ? a : b;
        const slot1 = leg === 1 ? b : a;
        const made = create(slot0, {
            arena: true,
            engine: engineVersion || undefined,
            config: { mapKey: 'plaettchen', playerCount: 2, kiCount: 0, civMode: 'fixed',
                turnOrder: 'pick', ranked, isPublic: true, turnDays },
        });
        if (made.error) return made;
        const { g } = made;
        g.config.arenaLadder = true;
        g.config.arenaPair = { pairId: String(pairId), leg };
        g.config.seed = seed;
        g.config.pairSeed = seed;
        g.config.order = [0, 1];
        g.config.startPlayer = 0;
        const [d0, d1] = pairedDeal(g, seed);
        Object.assign(g.seats[0], { civ: d0.civ, ability: d0.ability, userId: slot0.id, name: slot0.username, botAccount: true, joinedAt: Date.now() });
        Object.assign(g.seats[1], { civ: d1.civ, ability: d1.ability, userId: slot1.id, name: slot1.username, botAccount: true, joinedAt: Date.now() });
        g.hostUserId = slot0.id;
        startPrephase(g);
        if (g.status !== 'placement') return fail('arena_needs_tile_map');
        return { g };
    }
    const made = create(a, {
        arena: true,
        config: { mapKey: 'plaettchen', playerCount: 2, kiCount: 0, civMode: 'random',
            turnOrder: 'random', ranked, isPublic: true, turnDays },
    });
    if (made.error) return made;
    const { g } = made;
    g.config.arenaLadder = true;
    const joinError = join(g, b, {});
    if (joinError) return joinError;
    if (g.status !== 'placement') return fail('arena_needs_tile_map');
    return { g };
}

/** A human picks a Marathon ability. */
function draftPick(g, userId, id) {
    if (g.status !== 'draft') return fail('no_draft');
    const seat = seatOf(g, userId);
    if (!seat) return fail('not_in_game');
    const lobby = lobbyOf(g);
    const err = ENG(g).draftPick(lobby, seat.slot, id);
    if (err) return err;
    if (ENG(g).isDraftDone(lobby)) finishDraft(g);
    return null;
}

function finishDraft(g) {
    // D.picks are by index into V.players (turn order); seats are by slot
    const { V, D } = g.pre.draft;
    V.players.forEach((p, i) => { if (p.kind !== 'bot') g.seats[p.slot].drafted = D.picks[i].slice(); });
    startGame(g);
}

// ── Turns ─────────────────────────────────────────────────────────────────────

/**
 * End the current turn: combat/victory (finishTurn), then move on. If the next seat is
 * still free, stop BEFORE its beginTurn and wait (g.hold).
 */
function finishAndAdvance(g) {
    const S = g.state;
    if (ENG(g).finishTurn(S)) return;
    // a player-made challenge (#144): its goal is checked after every turn, before the next begins
    if (g.config.scenario) {
        ENG(g).advanceWithoutBegin(S);
        if (!S.over) S.over = ScenarioGoal.checkGoal(ENG(g).getEngine(), S, g.config.scenario);
        if (S.over) return;
        ENG(g).getEngine().beginTurn(S);
        markStarted(g);
        return;
    }
    const next = ENG(g).peekNext(S);
    const seat = g.seats[S.players[next].slot];
    if (seat && isFree(seat)) {
        ENG(g).advanceWithoutBegin(S);
        if (!S.over) g.hold = true;
        return;
    }
    ENG(g).getEngine().advanceTurn(S);
    if (!S.over) markStarted(g);
}

/** A human acts in their own turn. Returns an error message or null. */
function action(g, userId, type, params) {
    if (g.status !== 'playing' || !g.state) return fail('game_not_running');
    const S = g.state;
    if (S.over) return fail('game_over');
    const seat = seatOf(g, userId);
    if (!seat) return fail('not_in_game');
    const pi = stateIndex(g, seat.slot);
    if (g.hold || S.cur !== pi) return fail('not_your_turn');
    ENG(g).attachScenes(S, g);
    if (type === 'endTurn') {
        if (typeof ENG(g).getEngine().blockingIssues === 'function') {
            const stop = ENG(g).getEngine().blockingIssues(S, pi);
            if (stop && stop.length) return stop[0];
        }
        finishAndAdvance(g);
        return null;
    }
    return ENG(g).applyAction(S, pi, type, params || {}, null);
}

/**
 * Play everything that needs no human: release a hold whose seat got resolved, bots and KI
 * turns, eliminated players. Yields between automatic turns (KI turns can take seconds).
 * `onStep` is called after every automatic step (live broadcast).
 */
const kiTurnSeconds = require('../utils/metrics').async.kiTurn;     // P1.1: what a KI turn costs

async function drive(g, onStep) {
    const S = g.state;
    if (!S || g.status !== 'playing') return;
    ENG(g).attachScenes(S, g);
    let guard = 0;
    while (!S.over && guard++ < 400) {
        const p = S.players[S.cur];
        const seat = g.seats[p.slot];
        if (g.hold) {
            if (isFree(seat)) break;                // still waiting for someone to join
            p.kind = seat.kind;
            if (seat.kind === 'ki') p.kiLevel = seat.kiLevel || KI_TAKEOVER_LEVEL.normal;
            g.hold = false;
            ENG(g).getEngine().beginTurn(S);
            markStarted(g);
            if (onStep) await onStep();
            continue;
        }
        if (p.dead) { finishAndAdvance(g); continue; }
        if (!ENG(g).isAutoPlayer(p)) break;         // a human's turn
        await new Promise(resolve => setImmediate(resolve));
        const t0 = process.hrtime.bigint();
        try {
            ENG(g).autoTurn(S);
        } catch (err) {
            console.error(`[Async] ${p.kind} turn failed in game ${g.id}:`, err);
        }
        kiTurnSeconds.observe({ kind: String(p.kind || 'ki'), level: String(p.kiLevel || '') }, Number(process.hrtime.bigint() - t0) / 1e9);
        finishAndAdvance(g);
        if (onStep) await onStep();
    }
    if (S.over) g.status = 'finished';
}

// ── Inactivity (7 days) ───────────────────────────────────────────────────────

/** Who does the game wait for? { userIds, label } */
function waitingOn(g) {
    const name = s => s.name || (civDef(s.civ) || {}).n || 'Spieler';
    if (g.status === 'setup') {
        const missing = g.config.humanCount - claimedCount(g);
        return { userIds: [], label: `${missing} Mitspieler` };
    }
    if (g.status === 'placement') {
        const open = g.seats.filter(s => s.kind === 'human' && s.userId && !s.replaced &&
            g.pre.plan.seats.some(ps => ps.idx === s.slot && ps.cell == null));
        return { userIds: open.map(s => s.userId), label: open.map(name).join(', ') };
    }
    if (g.status === 'civdraft') {
        const seat = g.seats[CivDraft.current(g.pre.civdraft)];
        return seat && seat.userId && !seat.replaced ? { userIds: [seat.userId], label: name(seat) } : { userIds: [], label: '' };
    }
    if (g.status === 'draft') {
        const D = g.pre.draft.D;
        const cur = D.at < D.order.length ? D.order[D.at] : null;
        const seat = cur != null ? g.seats[g.pre.draft.V.players[cur].slot] : null;
        return seat && seat.userId && !seat.replaced ? { userIds: [seat.userId], label: name(seat) } : { userIds: [], label: '' };
    }
    if (g.status === 'playing' && g.state && !g.state.over) {
        const seat = g.seats[g.state.players[g.state.cur].slot];
        if (g.hold) return { userIds: [], label: `freier Platz (${(civDef(seat.civ) || {}).n || seat.civ})` };
        if (seat.kind === 'human' && seat.userId) return { userIds: [seat.userId], label: name(seat) };
    }
    return { userIds: [], label: '' };
}

/** A human seat is taken over by the KI. Returns the userId when it costs MMR. */
function replaceSeat(g, seat) {
    seat.kind = 'ki';
    seat.replaced = true;
    seat.kiLevel = g.config.ranked ? KI_TAKEOVER_LEVEL.ranked : KI_TAKEOVER_LEVEL.normal;
    seat.penalty = g.config.ranked ? -MMR_PENALTY : 0;
    return g.config.ranked ? seat.userId : null;
}

/**
 * Nobody acted for 7 days: resolve whatever the game waits for.
 * Returns { replaced: [userId…], penalized: [userId…] }; call drive() afterwards.
 */
function timeout(g) {
    const replaced = [], penalized = [];
    const takeOver = seat => {
        replaced.push(seat.userId);
        const u = replaceSeat(g, seat);
        // A ranked live game the host continued as a Korrespondenzspiel: the others did not choose its
        // deadline, so missing it costs no MMR (R-06 of the findings report). Resigning still does.
        if (g.config.fromLive) seat.penalty = 0;
        else if (u) penalized.push(u);
    };
    if (g.config.arenaPair && (g.status === 'placement' || g.status === 'playing')) {
        g.status = 'cancelled';
        g.cancelReason = 'Doppelspiel wegen Zeitüberschreitung abgebrochen.';
        g.config.arenaPair.cancelled = true;
        return { replaced: [], penalized: [], pairCancelled: true };
    }
    if (g.status === 'setup' && positional(g)) {
        // F34: play with those who are there – without KI only if the map allows it
        if (g.config.noKi && countError(limitsOf(g, g.config.mapKey, g.config.customMap), claimedCount(g))) {
            g.status = 'cancelled';
            g.cancelReason = 'Es sind nicht genug Mitspieler beigetreten.';
        } else {
            g.config.humanCount = Math.max(1, claimedCount(g));
            if (g.config.humanCount < 2) g.config.ranked = false;
            if (g.config.noKi) g.config.playerCount = claimedCount(g);
            seatPositions(g);
        }
    } else if (g.status === 'civdraft') {
        // nobody picked in time: a random nation for them – they keep their seat
        CivDraft.autoPick(g.pre.civdraft, civsOf(g), Math.random);
        advanceCivDraft(g);
    } else if (g.status === 'setup' && g.config.noKi) {
        // Without KI: play with those who are there if the map allows it, otherwise cancel
        g.config.playerCount = claimedCount(g);
        if (countError(limitsOf(g, g.config.mapKey, g.config.customMap), claimedCount(g))) {
            g.status = 'cancelled';
            g.cancelReason = 'Es sind nicht genug Mitspieler beigetreten.';
        }
        else {
            if (awaitsDeal(g)) {
                // random nations (F32): only those who are there are dealt in
                g.seats = g.seats.filter(s => s.userId);
                g.seats.forEach((s, i) => { s.slot = i; });
                g.config.humanCount = claimedCount(g);
                dealRandom(g);
            }
            fillBots(g);
            if (g.config.humanCount < 2) g.config.ranked = false;
            startPrephase(g);
        }
    } else if (g.status === 'setup') {
        // Nobody else joined in time: play with those who are there, the KI fills up
        g.config.humanCount = Math.max(1, claimedCount(g));
        if (g.config.humanCount < 2) g.config.ranked = false;
        if (awaitsDeal(g)) dealRandom(g);       // F32: the free human seats are dealt to the KI
        fillBots(g);
        startPrephase(g);
    } else if (g.status === 'placement') {
        const plan = g.pre.plan;
        const rnd = ENG(g).getEngine().mapRng(g.config.seed + 777);
        for (const ps of plan.seats) {
            const seat = g.seats[ps.idx];
            if (ps.cell != null || seat.kind !== 'human') continue;
            takeOver(seat);
            autoPlaceSeat(ENG(g).getEngine(), plan, ps, { civ: seat.civ, ability: seat.ability }, g.config.setup, rnd);
        }
        if (plan.seats.every(x => x.cell != null)) finishPlacement(g);
    } else if (g.status === 'draft') {
        const { V, D } = g.pre.draft;
        const cur = D.at < D.order.length ? D.order[D.at] : null;
        if (cur != null) {
            const seat = g.seats[V.players[cur].slot];
            if (seat.kind === 'human' && seat.userId) {
                takeOver(seat);
                V.players[cur].kind = 'ki';
                ENG(g).advanceDraft(lobbyOf(g));
                if (ENG(g).isDraftDone(lobbyOf(g))) finishDraft(g);
            }
        }
    } else if (g.status === 'playing' && g.state && !g.state.over) {
        const S = g.state;
        const seat = g.seats[S.players[S.cur].slot];
        if (g.hold && isFree(seat)) {
            // Nobody picked this nation: the KI plays it, one player fewer
            makeKi(g, seat);
            g.config.humanCount = Math.max(claimedCount(g), g.config.humanCount - 1);
            if (claimedCount(g) >= g.config.humanCount) fillBots(g);
        } else if (seat.kind === 'human' && seat.userId) {
            takeOver(seat);
            S.players[S.cur].kind = 'ki';
            S.players[S.cur].kiLevel = seat.kiLevel;
        }
    }
    return { replaced, penalized };
}

// ── Resign (F16) ──────────────────────────────────────────────────────────────

/**
 * The player gives up: the KI plays the seat to the end (like the 7-day takeover, which costs
 * the same in ranked games). Returns { error } or { penalized: userId | null }.
 */
function resign(g, userId) {
    const seat = seatOf(g, userId);
    if (!seat) return fail('not_in_game');
    if (g.status !== 'playing' || !g.state || g.state.over) return fail('resign_only_while_running');
    if (g.config.arenaPair) {
        g.status = 'cancelled';
        g.cancelReason = `${seat.name || (civDef(seat.civ) || {}).n || seat.civ} hat das Doppelspiel aufgegeben.`;
        g.config.arenaPair.cancelled = true;
        return { penalized: null, pairCancelled: true };
    }
    const S = g.state, E = ENG(g).getEngine();
    const i = stateIndex(g, seat.slot);
    const penalized = replaceSeat(g, seat);
    seat.resigned = true;
    Object.assign(S.players[i], { kind: 'ki', kiLevel: seat.kiLevel });
    Resign.logResign(E, S, seat.name || (civDef(seat.civ) || {}).n || seat.civ);
    const humans = g.seats.filter(s => s.kind === 'human' && s.userId && !s.replaced).map(s => stateIndex(g, s.slot));
    const startedWithKi = g.seats.some(s => s.kind !== 'human' && !s.replaced);
    const end = Resign.endAfterResign(E, S, humans, startedWithKi);
    if (end) S.over = end;           // drive() finishes the game; otherwise it plays the KI's turn
    return { penalized };
}

// ── Account deletion ─────────────────────────────────────────────────────────

const DELETED_NAME = 'Gelöschter Spieler';
const IN_PREPHASE = Object.freeze(fail('async_prephase'));

/**
 * The player's account is deleted. A running game goes on without them: a seat that has not
 * played yet is free again (the host's game in setup is cancelled), otherwise the KI plays it
 * to the end. Placement and draft cannot be left – returns an error message then. Afterwards no
 * seat, invitation or name points to the account any more (also in finished games).
 */
function removeUser(g, userId) {
    const seats = g.seats.filter(s => s.userId === userId);
    const cancellablePairedPlacement = g.status === 'placement' && !!(g.config && g.config.arenaPair);
    if (seats.length && !cancellablePairedPlacement && (g.status === 'placement' || g.status === 'draft' || g.status === 'civdraft')) {
        return IN_PREPHASE;
    }
    g.invites = g.invites.filter(i => i.userId !== userId);
    const seat = seatOf(g, userId);
    if (seat && g.config.arenaPair && (g.status === 'playing' || g.status === 'placement')) {
        g.status = 'cancelled';
        g.cancelReason = 'Doppelspiel abgebrochen, weil ein Konto gelöscht wurde.';
        g.config.arenaPair.cancelled = true;
    } else if (seat && g.status === 'setup' && userId === g.hostUserId) {
        g.status = 'cancelled';
    } else if (seat && !g.config.arena && userId !== g.hostUserId && (g.status === 'setup' || (g.status === 'playing' && !seat.started))) {
        leave(g, userId);
    } else if (seat && g.status === 'playing') {
        replaceSeat(g, seat);
        seat.penalty = 0;
        const p = g.state.players[stateIndex(g, seat.slot)];
        p.kind = 'ki';
        p.kiLevel = seat.kiLevel;
    }
    for (const s of g.seats.filter(x => x.userId === userId)) {
        const old = s.name;
        // their chat messages go with the account, the statistics lose the name
        if (g.chat) g.chat = g.chat.filter(m => !(m.slot === s.slot && m.name === old));
        if (g.chatMutes) delete g.chatMutes[userId];       // the word filter's timeout (utils/reports.js)
        if (g.stats && g.stats.players) g.stats.players.forEach(p => { if (p.name === old) p.name = DELETED_NAME; });
        Object.assign(s, { userId: null, name: DELETED_NAME });
        const i = stateIndex(g, s.slot);
        if (i >= 0 && g.state.players[i].name) g.state.players[i].name = DELETED_NAME;
        // and in the game's texts (log, result) – the earlier turns' replay frames follow in the service
        if (old && g.state) renameInState(g.state, old, DELETED_NAME);
        if (old && g.result) {
            for (const r of g.result.players || []) if (r.name === old) r.name = DELETED_NAME;
            if (g.result.winners) g.result.winners = g.result.winners.map(n => n === old ? DELETED_NAME : n);
        }
    }
    return null;
}

// ── "Since your last turn" for e-mail and push ───────────────────────────────────

/** { summary, short } texts for the user whose turn it is now (utils/summary.js), or {}. */
function summaryText(g, userId) {
    const seat = seatOf(g, userId);
    if (!seat || g.status !== 'playing' || !g.state) return {};
    const pi = stateIndex(g, seat.slot);
    const sum = Summary.summarize(ENG(g).getEngine(), g.state, g.marks, pi);
    const name = i => {
        const s = g.seats[g.state.players[i].slot];
        const civ = (civDef(g.state.players[i].civ) || {}).n || g.state.players[i].civ;
        return s && s.name ? `${s.name} (${civ})` : civ;
    };
    const wonders = ENG(g).engineConst('WONDERS') || [];
    const wonder = k => (wonders.find(w => w.k === k) || {}).n || k;
    return Summary.text(sum, name, wonder) || {};
}

// ── Views ─────────────────────────────────────────────────────────────────────

/** Short info for the game list. */
function summary(g, userId) {
    const w = waitingOn(g);
    const mine = seatOf(g, userId) || g.seats.find(s => s.userId === userId) || null;
    const S = g.state;
    return {
        id: g.id,
        engine: engineVersionOf(g),        // the client opens games of an older version in it (/v114/, /v113/, /v112/, /v108/, /v107/)
        joinCode: g.joinCode,
        status: g.status,
        isHost: g.hostUserId === userId,
        config: publicConfig(g),
        seats: publicSeats(g),
        mySlot: mine ? mine.slot : null,
        replaced: !!(mine && mine.replaced),
        resigned: !!(mine && mine.resigned),
        yourTurn: w.userIds.includes(userId),
        waitingFor: w.label,
        round: S ? S.round : 0,
        waitSince: g.waitSince || null,
        freeSeats: freeSeats(g),
        invited: g.invites.some(i => i.userId === userId && i.status === 'pending'),
        winners: S && S.over ? (S.over.winners || []).map(i => S.players[i] && g.seats[S.players[i].slot])
            .filter(Boolean).map(s => s.name || (civDef(s.civ) || {}).n) : [],
    };
}

function publicConfig(g) {
    // fixedDice: the weekly challenge's dice – with them a client could compute its techs and events ahead
    const { map, setup, seed, pairSeed, order, customMap, hostBotOwnerId, fixedDice, ...rest } = g.config;
    void map; void setup; void seed; void pairSeed; void order; void hostBotOwnerId; void fixedDice;
    // the bot filter's lists stay with the server: only whether there is one
    rest.playerBotFilter = !!rest.playerBotFilter;
    // lists only need the name of a custom map; the rows are in the game state
    if (customMap) rest.customMapName = customMap.name;
    return rest;
}

function publicSeats(g) {
    return g.seats.map(s => ({
        slot: s.slot, civ: s.civ, kind: s.kind, name: s.name, userId: s.userId,
        ability: s.ability, drafted: s.drafted || null, roman: s.roman, color: s.color,
        replaced: !!s.replaced, resigned: !!s.resigned, started: !!s.started, botAccount: !!s.botAccount,
    }));
}

/**
 * Everything a participant's client needs to show the game. During placement the other
 * players' start tiles are hidden (o / cell stripped).
 */
function view(g, userId) {
    const out = summary(g, userId);
    out.hold = !!g.hold;
    out.invites = g.hostUserId === userId ? g.invites : undefined;
    const mine = seatOf(g, userId);
    if (g.status === 'placement') {
        const plan = deepCopy(g.pre.plan);
        plan.seats.forEach(ps => { if (!mine || ps.idx !== mine.slot) { ps.o = null; ps.cell = null; } });
        const ps = mine ? g.pre.plan.seats.find(x => x.idx === mine.slot) : null;
        out.placement = {
            plan, setup: g.config.setup,
            placed: !!(ps && ps.cell != null),
            players: g.seats.map(s => ({ civ: s.civ, kind: s.kind, ability: s.ability, name: s.name, roman: s.roman, color: s.color })),
            wonders: g.config.wonders, events: g.config.events, startPlayer: g.config.startPlayer,
            seatOrder: positional(g),           // F34: the world view shows the turn order by position
        };
    }
    if (g.status === 'draft') out.draft = deepCopy(g.pre.draft);
    if (g.status === 'civdraft') out.civdraft = CivDraft.payload(g.pre.civdraft);
    // the end screen's statistics (utils/stats.js), without their bookkeeping
    if (g.status === 'finished' && g.stats) {
        const { owners, wonders, ...stats } = g.stats;
        void owners; void wonders;
        out.stats = stats;
    }
    // while it runs: the public part for the player report (client/report.js)
    if (g.status === 'playing' && g.stats) out.trend = Stats.trend(g.stats);
    // the stored match and its replay (GET /api/games/:id[/replay])
    if (g.status === 'finished' && g.result && g.result.gameId) out.record = { id: g.result.gameId, replay: !!g.result.replay };
    if (g.state) {
        out.state = ENG(g).stateForPlayer(g.state);      // without the dice state S.seed
        out.myIndex = mine ? stateIndex(g, mine.slot) : -1;
        // "since your last turn" (utils/summary.js) while it is the player's turn
        if (g.status === 'playing' && !g.hold && out.myIndex >= 0 && g.state.cur === out.myIndex) {
            out.summary = Summary.summarize(ENG(g).getEngine(), g.state, g.marks, out.myIndex) || undefined;
        }
        // the same time as scenes (client/scenes.js): everything since the player's last turn –
        // the client plays it when the turn is theirs, and while watching only what is new
        if (g.status === 'playing' && g.scenes) {
            const m = out.myIndex >= 0 && g.marks && g.marks[out.myIndex];
            out.scenes = Scenes.chain(g.scenes, m ? { afterSeq: m.seq } : { afterN: g.scenes.n0 }) || undefined;
        }
    }
    return out;
}

module.exports = {
    create, createLadderGame, join, leave, cancel, dropChallenge, place, draftPick, action, drive, timeout, removeUser, resign, DELETED_NAME, IN_PREPHASE,
    civDraftPick, waitingOn, summary, view, freeSeats, playerBotRoom, seatOf, stateIndex, isFree, engineVersionOf, ENG, summaryText,
    MMR_PENALTY, KI_TAKEOVER_LEVEL, TURN_DAYS, mapKeyOf,
};
