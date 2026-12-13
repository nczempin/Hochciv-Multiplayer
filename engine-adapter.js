/**
 * Engine Adapter – loads the Hochciv game engine in Node.js and wraps it
 * for server-side authoritative state management.
 *
 * The original JS files use global scope.  We eval them inside a shared
 * sandbox so they can see each other's globals (TERRAIN, TECHS, neighbors, …).
 *
 * The game ships with this repository (no download): HochCiv/ is the current version,
 * HochCiv-v114/, HochCiv-v113/, HochCiv-v112/, HochCiv-v108/ and HochCiv-v107/ the versions deployed before it. Every version gets its own sandbox
 * (makeAdapter). Live games and new Korrespondenzspiele use the current one; Korrespondenzspiele that were
 * started on an older version keep playing with its rules (forVersion, async/logic.js).
 * This module itself is the adapter of the current version, as before.
 */

const fs = require('fs');
const path = require('path');
const vm = require('vm');
const crypto = require('crypto');
const Scenes = require('./utils/scenes');
const LogText = require('./utils/logtext');
const CivDraft = require('./utils/civdraft');
const { fail } = require('./utils/errors');

/* Turn positions (F34, utils/civdraft.js): with 'pick' or 'random' the seats already sit in
   position order – the engine keeps that order (seatOrder, v90+) instead of the nations' ORDER. */
const bySeat = cfg => CivDraft.modesOf(cfg).turnOrder !== 'classic';

// HochCiv treats seed = 0 as falsy and falls back to Math.random(). Always pick [1, 2^31 - 1].
const randomSeed = () => 1 + crypto.randomInt(0x7fffffff);

// ── Build the engine sandbox ─────────────────────────────────────────────────

// Same order as the <script> tags in Hochciv's index.html (minus the DOM-only firstgame.js and js/ui/*.js).
// ki.js (KI players, kiPlaceSeat) and marathon.js (v83) are pure rule code and must be loaded too.
// anim.js (v94) records actions as scenes – without a DOM; the server uses it for utils/scenes.js.
// analyse.js (v115) records the game for the analysis board of the end screen (recordGames below).
const FILES = ['data.js', 'civs.js', 'i18n.js', 'hex.js', 'tiles.js', 'engine.js', 'expansion.js', 'bots.js', 'ki.js', 'marathon.js', 'analyse.js', 'anim.js'];
const OPTIONAL_FILES = new Set(['ki.js', 'marathon.js', 'analyse.js', 'anim.js']);

/* Older versions stay as long as Korrespondenzspiele started on them are running – remove an entry
   (and its folder and OLD_VERSIONS in mp.js) once none is left. utils/game-page.js serves
   the folders named here. */
const GAME_DIRS = {
    current: path.resolve(__dirname, 'HochCiv', 'js'),
    v114: path.resolve(__dirname, 'HochCiv-v114', 'js'),
    v113: path.resolve(__dirname, 'HochCiv-v113', 'js'),
    v112: path.resolve(__dirname, 'HochCiv-v112', 'js'),
    v108: path.resolve(__dirname, 'HochCiv-v108', 'js'),
    v107: path.resolve(__dirname, 'HochCiv-v107', 'js'),
};
const OLD_VERSIONS = Object.keys(GAME_DIRS).filter(v => v !== 'current');
// Ids of armies a seat gets with its ability after the record began (applyLateAbility): + the seat
const LATE_ARMY_ID = 1e6;
// Korrespondenzspiele from before the version was recorded were started on v83. Its folder is gone, so
// this is only their label: forVersion runs them on the current engine.
const LEGACY_VERSION = 'v83';

function makeAdapter(engineDir, label) {
    // The sandbox shares a single global object so every file can see the
    // constants and functions defined by the previous one – just like a browser.
    const sandbox = {
        console, Math, JSON, Set, Map, Array, Object, Number,
        String, Infinity, parseInt, parseFloat, isNaN, isFinite,
        Error, TypeError, RangeError, RegExp, Date, Symbol,
        setTimeout, clearTimeout, setInterval, clearInterval,
        T: function (str, ...args) {
            let out = str;
            args.forEach(a => { if (out && out.replace) out = out.replace('%s', a); });
            return out;
        }
    };
    vm.createContext(sandbox);

    let isLoaded = false;

    function ensureEngineLoaded() {
        if (isLoaded) return true;
        const dir = engineDir;
        if (!fs.existsSync(path.join(dir, 'engine.js'))) {
            return false;
        }
        try {
            for (const file of FILES) {
                const filePath = path.join(dir, file);
                if (!fs.existsSync(filePath)) {
                    if (OPTIONAL_FILES.has(file)) continue; // older Hochciv versions
                    return false;
                }
                const code = fs.readFileSync(filePath, 'utf8');
                vm.runInContext(code, sandbox, { filename: file });
            }
            isLoaded = true;

            // Expose CIVS and other consts directly into sandbox if needed
            try {
                sandbox.CIVS = vm.runInContext('CIVS', sandbox);
                // v111: the experimental nations too – for lookups (CIVS stays the base nations)
                sandbox.ALL_CIVS = vm.runInContext('typeof ALL_CIVS !== "undefined" ? ALL_CIVS : CIVS', sandbox);
                sandbox.APP_VERSION = vm.runInContext('typeof APP_VERSION !== "undefined" ? APP_VERSION : "Unknown"', sandbox);
                sandbox.victoryScore = vm.runInContext('typeof victoryScore === "function" ? victoryScore : null', sandbox);
            } catch (e) {
                // without them the adapter runs without civ data and victory points – say so
                console.warn(`[Engine Adapter] Reading CIVS/APP_VERSION/victoryScore of ${label} failed:`, e.message);
            }
            // Scenes for the clients (utils/scenes.js): every action of a state that has a scene
            // log attached. The KI's planning copies have none, so they record nothing.
            sandbox.__sceneHook = (S, e) => {
                try { Scenes.onLog(sandbox, S, e); } catch (err) { console.error('[Scenes] Recording failed:', err); }
            };
            // The log in every player's language (utils/logtext.js): what each line is made of, as e.t
            const annotate = LogText.install(sandbox);
            sandbox.__logText = (S, e) => {
                try { if (annotate) annotate(S, e); } catch (err) { console.error('[LogText] Failed:', err); }
            };
            vm.runInContext(`if (typeof LOG_HOOK !== "undefined") LOG_HOOK = typeof animSnap === "function"
                ? (S, e) => { __logText(S, e); __sceneHook(S, e); } : (S, e) => __logText(S, e);`, sandbox);
            recordGames();

            console.log(`[Engine Adapter] Loaded Hochciv game engine ${label} from ${dir}`);
            return true;
        } catch (err) {
            console.error(`[Engine Adapter] Error loading game engine ${label} from ${dir}:`, err);
            return false;
        }
    }

    /* The analysis board (v115, js/analyse.js): the game page replays a finished game from S.hist –
       its state before the first action, every action and every roll. In the browser the game
       records the one state it shows (histZiel). The server holds many games in one sandbox, so
       here every state that carries S.hist records itself: around each outermost action the
       state becomes the recorded one. createGame starts the record (S.hist); the KI's planning
       copies leave it out (engine.js), and the replay on the board has S.analyse. Clients get it only once
       the game is over (stateForPlayer) – its start state holds the dice seed. */
    function recordGames() {
        vm.runInContext(`(function () {
            if (typeof HIST_AKTIONEN === 'undefined' || typeof histStart !== 'function') return;
            for (const n of HIST_AKTIONEN) {
                const inner = globalThis[n];
                if (typeof inner !== 'function') continue;
                globalThis[n] = function (X) {
                    if (HIST_TIEFE > 0 || !X || !X.hist || X.kiSim || X.analyse || X === HIST_ZIEL) return inner.apply(this, arguments);
                    const before = HIST_ZIEL;
                    HIST_ZIEL = X;
                    try { return inner.apply(this, arguments); } finally { HIST_ZIEL = before; }
                };
            }
        })();`, sandbox);
    }
    const records = () => typeof E.histStart === 'function';

    // Attempt initial load
    ensureEngineLoaded();

    // ── Expose engine functions ──────────────────────────────────────────────────

    const E = sandbox;   // shorthand

    /**
     * Create a new game from the lobby configuration.
     * @param {object} session – the session object from sessions.js
     * @returns {object} The game state S
     */
    function createGame(session) {
        if (!ensureEngineLoaded()) {
            throw new Error('Game Engine ist noch nicht bereit (Frontend-Dateien fehlen). Bitte kurz warten.');
        }
        const cfg = session.gameConfig || {};
        const players = buildPlayers(session);

        /* Fill up to the number of empires with KI players. The lobby layer does that already
           (sockets/game.js, async/logic.js); this is the safety net. playerCount is the
           number in all; older configs: 4, or exactly the lobby without KI / in a duel. Fixed
           maps take the nations nobody has, the others any nation (also twice). */
        const want = cfg.playerCount || (cfg.duel || cfg.noKi ? players.length : 4);
        const allCivs = civsFor(cfg).map(c => c.k);
        const freeMap = cfg.mapKey === 'eigene' || cfg.mapKey === 'plaettchen' || cfg.mapKey === 'random';
        for (let i = 0; players.length < want && i < 64; i++) {
            const free = allCivs.filter(c => !players.some(p => p.civ === c));
            if (!free.length && !freeMap) break;
            const civ = free.length ? free[0] : allCivs[i % allCivs.length];
            players.push({ civ, kind: 'ki', ability: randomAbility(civ), kiLevel: kiLevelFor(cfg.difficulty) });
        }

        // Determine map
        const seed = Number.isInteger(cfg.seed) && cfg.seed > 0 ? cfg.seed : randomSeed();
        let map;
        if (cfg.map) {
            map = cfg.map; // Honor map passed from interactive placement or custom setup
        } else if (cfg.duel && players.length === 2 && typeof E.duelMap === 'function') {
            map = E.duelMap(players[0].civ, players[1].civ, seed);
        } else if (cfg.mapKey === 'gross' && vm.runInContext('typeof MAP_GROSS', sandbox) !== 'undefined') {
            // up to v98 – since then the map is gone from the game (the map browser has it, maps/builtin.js)
            map = JSON.parse(JSON.stringify(vm.runInContext('MAP_GROSS', sandbox)));
        } else if (cfg.mapKey === 'eigene' || cfg.customMap) {
            // Custom map from the host's map library: checked again – it came from a client.
            // Its start points become the capitals of this many empires (mapForPlayers).
            map = customPlayMap(cfg, players.length);
        } else {
            map = JSON.parse(JSON.stringify(vm.runInContext('DEFAULT_MAP', sandbox)));
        }

        const gameCfg = {
            players,
            map,
            seed,
            duel: !!cfg.duel || players.length === 2,
            events: !!cfg.events,
            eventMode: cfg.eventMode || 'hard',
            wonders: !!cfg.wonders,
            startPlayer: cfg.startPlayer ?? 0,
            ...(bySeat(cfg) ? { seatOrder: true } : {}),
            // weekly challenge: the same tech availability and events in every attempt (engine v106+)
            ...(Number.isInteger(cfg.fixedDice) ? { fixedDice: cfg.fixedDice } : {}),
            // Marathon (v83): bigger tech costs; the map and drafted abilities come from the draft
            marathon: !!cfg.marathon || !!(cfg.mapKey === 'eigene' && cfg.customMap && cfg.customMap.marathon),
        };
        // Tile maps (v66+) and Marathon: starting techs / wonder pools were rolled BEFORE
        // placement / the draft (rollSetup) so players could see them. Reuse that roll.
        if (cfg.setup) {
            if (cfg.setup.avail) gameCfg.avail = cfg.setup.avail;
            if (cfg.setup.wpool) gameCfg.wpool = cfg.setup.wpool;
        }

        const S = E.newGame(gameCfg);
        /* The engine's dice are a counter on S.seed: whoever knows it and counts the rolls knows
           every combat, event and tech roll before it happens. The start seed is no secret (the
           host's config, the tile placement), so the game goes on with a fresh one only the server
           knows – stateForPlayer never sends it. The setup rolled before (avail, wpool) and the
           weekly challenge's fixedDice stay as they are. */
        S.seed = randomSeed();
        // from here on the game is recorded for the analysis board (recordGames)
        if (records()) E.histStart(S);
        return S;
    }

    /**
     * Players array for newGame() from session.players (lobby order).
     * IMPORTANT: newGame() stores the position in this array as `slot` on every state
     * player. Tile maps (Plättchen) and Marathon maps place capitals by slot, and the server
     * maps lobby players to state players by slot – so the order here must equal lobby order.
     */
    function buildPlayers(session) {
        const cfg = session.gameConfig || {};
        return session.players.map(p => {
            const pc = {
                civ: p.civ,
                kind: p.kind || 'human',
                ability: p.ability || 'basis',
                // Humans keep their player name; bots and KI show the nation name (or "England II").
                name: (p.kind || 'human') === 'human' ? (p.name || null) : null,
                roman: p.roman || null,
                color: p.color || null,
                diff: cfg.difficulty || 'prinz',
            };
            if (p.kind === 'ki') pc.kiLevel = p.kiLevel || kiLevelFor(cfg.difficulty);
            // Marathon: the two abilities chosen in the draft replace the lobby ability
            if (cfg.marathon && Array.isArray(p.drafted)) pc.drafted = p.drafted.slice();
            return pc;
        });
    }

    // ── Marathon (v83): map, starting techs and ability draft ────────────────────
    // Mirrors startMarathon()/draftAdvance()/draftGo() in Hochciv's ui.js, but the server
    // holds the draft: { V: preview state without abilities, D: pool / order / picks }.
    // D.picks and D.order use indices into V.players (turn order), not lobby seats.

    /** The play map of a custom map for n empires (checked again, start points by seat). */
    function customPlayMap(cfg, n) {
        const r = checkCustomMap(cfg.customMap);
        if (r.error) throw new Error('Eigene Karte: ' + r.error);
        if (typeof E.mapForPlayers !== 'function') throw new Error('Diese Hochciv-Version kennt keine eigenen Karten.');
        if (!Number.isInteger(cfg.seed) || cfg.seed <= 0) cfg.seed = randomSeed();
        const map = E.mapForPlayers(r.map, n, cfg.seed);
        if (!map) throw new Error(`Die Karte hat nur ${r.map.spawns.length} Startpunkte.`);
        // Turn positions (F34): position n starts on the map's n-th start point (of those in play),
        // so the positions mean something on the map – mapForPlayers deals them at random.
        if (bySeat(cfg)) {
            const at = cap => r.map.spawns.findIndex(sp => sp[0] === cap.r && sp[1] === cap.c);
            map.capitals.sort((a, b) => at(a) - at(b));
        }
        return map;
    }

    function marathonAvailable() {
        return ensureEngineLoaded() && typeof E.marathonMap === 'function' && typeof E.draftNew === 'function';
    }

    const draftCurrent = D => D.at < D.order.length ? D.order[D.at] : null;
    const draftDone = D => D.at >= D.order.length;

    /** Generate the map, roll starting techs and open the draft. Stores it on session.draft. */
    function startDraft(session) {
        if (!marathonAvailable()) throw new Error('Diese Hochciv-Version kennt den Marathon noch nicht.');
        const cfg = session.gameConfig;
        const seed = randomSeed();
        const players = buildPlayers(session);
        const base = {
            players,
            // the standard Marathon map – or a custom map set to the marathon rules
            map: cfg.mapKey === 'eigene' && cfg.customMap
                ? customPlayMap(Object.assign({}, cfg, { seed }), players.length) : E.marathonMap(seed),
            seed, marathon: true,
            events: !!cfg.events, eventMode: cfg.eventMode || 'hard',
            wonders: !!cfg.wonders,
            startPlayer: cfg.startPlayer ?? 0,
            ...(bySeat(cfg) ? { seatOrder: true } : {}),
        };
        const setup = E.rollSetup(base);
        base.avail = setup.avail; base.wpool = setup.wpool;
        const V = E.draftView(base);                 // the same game, still without abilities
        const D = E.draftNew(V, (seed % 0x7fffffff) + 1);

        // createGame() later starts the real game with this map and setup, using a fresh dice seed
        Object.assign(cfg, { seed, marathon: true, map: base.map, setup });
        session.players.forEach(p => { delete p.drafted; });
        session.draft = { V, D };
        advanceDraft(session);
    }

    /** KI seats pick immediately when it is their turn (bots do not draft). */
    function advanceDraft(session) {
        const { V, D } = session.draft;
        while (!draftDone(D) && V.players[draftCurrent(D)].kind === 'ki') {
            const pi = draftCurrent(D);
            E.draftPick(D, pi, E.kiDraftPick(V, D, pi));
        }
    }

    /** A lobby player picks ability `id`. Returns an error message or null. */
    function draftPick(session, lobbyIndex, id) {
        if (!session.draft) return fail('no_draft');
        const { V, D } = session.draft;
        const vi = stateIndexOf(V, lobbyIndex, session.players[lobbyIndex]);
        if (vi === -1 || draftCurrent(D) !== vi) return fail('not_your_turn');
        const err = E.draftPick(D, vi, String(id));
        if (err) return fail('rule', err);
        advanceDraft(session);
        return null;
    }

    function isDraftDone(session) {
        return !!session.draft && draftDone(session.draft.D);
    }

    /** Hand the drafted abilities to the lobby players and create the real game. */
    function finishDraft(session) {
        const { V, D } = session.draft;
        V.players.forEach((p, i) => {
            if (p.kind !== 'bot' && session.players[p.slot]) session.players[p.slot].drafted = D.picks[i].slice();
        });
        if (session.gameConfig) session.gameConfig.seed = randomSeed();
        const state = createGame(session);
        session.draft = null;
        return state;
    }

    /** Deep-clone a Marathon draft without exposing RNG state on preview state V. */
    function sanitizeDraft(draft) {
        if (!draft) return null;
        const out = JSON.parse(JSON.stringify({ V: draft.V, D: draft.D }));
        if (out.V) {
            delete out.V.seed;
            delete out.V.fixedDice;
            if ('evNext' in out.V) out.V.evNext = null;
            if (Array.isArray(out.V.players)) {
                out.V.players.forEach(p => { if (p) delete p.kiRng; });
            }
        }
        return out;
    }

    /** What the clients need to draw the draft screen (sanitised deep copy). */
    function draftPayload(session) {
        return sanitizeDraft(session && session.draft);
    }

    // ── Action dispatch ──────────────────────────────────────────────────────────

    /**
     * Validate and apply a player action on the authoritative state.
     * @param {object} state   – the current game state S
     * @param {number} pi      – player index claiming to act
     * @param {string} action  – action type key
     * @param {object} params  – action-specific parameters
     * @param {function} onStateChanged - callback for async state changes
     * @returns {string|null}  error message or null on success
     */
    /**
     * The engine was written for a trusted local client. Over the network every parameter
     * must be a plain value: keys are short identifiers (never __proto__ & co.), counts are
     * small positive integers, coordinates/ids are integers. Never strings: the engine finds
     * armies and cities with ===, so r:'9' slipped past armyAt/cityAt while the map lookup
     * still read the tile – two armies on one tile (R-01 of the findings report).
     */
    const KEY_PARAMS = ['tech', 'mode', 'kind', 'wonder'];
    const COUNT_PARAMS = ['n', 'amount'];
    const INT_PARAMS = ['r', 'c', 'cityId', 'armyId', 'target', 'round'];
    const FORBIDDEN_KEYS = new Set(['__proto__', 'prototype', 'constructor']);
    function checkParams(params) {
        for (const [k, v] of Object.entries(params)) {
            if (v === null || v === undefined || typeof v === 'boolean') continue;
            if (KEY_PARAMS.includes(k)) {
                if (typeof v !== 'string' || !/^[A-Za-z0-9_-]{1,40}$/.test(v) || FORBIDDEN_KEYS.has(v)) return fail('invalid_parameter', k);
            } else if (COUNT_PARAMS.includes(k)) {
                if (!Number.isInteger(v) || v < 1 || v > 100000) return fail('invalid_parameter', k);
            } else if (INT_PARAMS.includes(k)) {
                if (!Number.isInteger(v) || v < 0 || v > 1e9) return fail('invalid_parameter', k);
            } else if (typeof v === 'number') {
                if (!Number.isFinite(v)) return fail('invalid_parameter', k);
            } else if (typeof v !== 'string' || v.length > 100 || FORBIDDEN_KEYS.has(v)) {
                return fail('invalid_parameter', k);
            }
        }
        return null;
    }

    /** Plays a move; null, or the refusal as { code, error } (the engine's own reasons as rule). */
    function applyAction(state, pi, action, params, onStateChanged) {
        const r = playAction(state, pi, action, params, onStateChanged);
        return typeof r === 'string' ? fail('rule', r) : r;
    }

    function playAction(state, pi, action, params, onStateChanged) {
        if (!ensureEngineLoaded()) return fail('engine_files_missing');
        if (typeof action !== 'string') return fail('invalid_action');
        params = params && typeof params === 'object' && !Array.isArray(params) ? params : {};
        const paramErr = checkParams(params);
        if (paramErr) return paramErr;
        // coordinates must lie on the map
        const rows = state && state.map && state.map.rows;
        if (params.r != null && (!rows || params.r >= rows.length)) return fail('invalid_parameter', 'r');
        if (params.c != null && (!rows || params.c >= rows[params.r ?? 0].length)) return fail('invalid_parameter', 'c');
        // Only the current player may act
        if (state.cur !== pi) return fail('not_your_turn');
        if (state.over) return fail('game_over');
        // Bots / KI are not controllable
        if (isAutoPlayer(state.players[pi])) return fail('bot_seat_automatic');
        scenesSync(state);

        try {
            switch (action) {
                // ── Research ──────────────────────────────────────────────
                case 'research':
                    // doResearch trusts the client's sheet: it checks the cost, not whether the
                    // tech is on offer. Over the network only what researchable() offers counts
                    // (rolled as available, not yet known, Singularity only once it is ready).
                    if (typeof E.researchable === 'function'
                        && !E.researchable(state, pi).some(t => t.k === params.tech)) return fail('tech_not_researchable');
                    return E.doResearch(state, pi, params.tech);

                case 'freeTech':
                    return E.useFreeTech(state, pi, params.tech);

                case 'freePick':
                    return E.useFreePick(state, pi, params.tech);

                case 'backPick':
                    return E.useBackPick(state, pi, params.tech);

                case 'copyTech':
                    return E.copyTech(state, pi, params.tech, params.mode);

                // ── Cities ────────────────────────────────────────────────
                case 'foundCity':
                    return E.foundCity(state, pi, params.r, params.c);

                case 'growCity': {
                    const city = state.cities.find(c => c.id === params.cityId);
                    if (!city) return fail('city_not_found');
                    return E.growCity(state, pi, city, params.mode);
                }

                case 'sacrifice': {
                    const city = state.cities.find(c => c.id === params.cityId);
                    if (!city) return fail('city_not_found');
                    return E.sacrifice(state, pi, city);
                }

                // ── Armies ────────────────────────────────────────────────
                case 'buildArmy': {
                    const city = state.cities.find(c => c.id === params.cityId);
                    if (!city) return fail('city_not_found');
                    return E.buildArmy(state, pi, city);
                }

                case 'moveArmy': {
                    const army = state.armies.find(a => a.id === params.armyId);
                    if (!army) return fail('army_not_found');
                    if (army.owner !== pi) return fail('not_your_army');
                    return E.moveArmy(state, army, params.r, params.c);
                }

                // ── Economy ───────────────────────────────────────────────
                case 'buyPower':
                    return E.buyPower(state, pi, params.n || 1);

                case 'buildRoad':
                    // the engine checks the tech with target === 1 / === 2: the string "2" (or any
                    // other value) skipped it and was stored as a railway
                    if (params.target !== 1 && params.target !== 2) return fail('invalid_parameter', 'target');
                    return E.buildRoad(state, pi, params.r, params.c, params.target);

                // Kolonialismus: claimTile since v103 (free claims), buyTile up to v100
                case 'claimTile':
                    if (typeof E.claimTile !== 'function') return fail('unknown_action_named', action);
                    return E.claimTile(state, pi, params.r, params.c);

                case 'buyTile':
                    if (typeof E.buyTile !== 'function') return fail('unknown_action_named', action);
                    return E.buyTile(state, pi, params.r, params.c);

                // China "Mandat des Himmels" (v111): once per game, collect the income now
                case 'collectIncomeNow':
                    if (typeof E.collectIncomeNow !== 'function') return fail('unknown_action_named', action);
                    return E.collectIncomeNow(state, pi);

                case 'coverPop':
                    return E.coverPop(state, pi, params.kind, params.amount);

                case 'uncoverPop':
                    return E.uncoverPop(state, pi, params.kind, params.amount);

                // ── Wonders ───────────────────────────────────────────────
                case 'buildWonder': {
                    const city = state.cities.find(c => c.id === params.cityId);
                    if (!city) return fail('city_not_found');
                    return E.buildWonder(state, pi, city, params.wonder);
                }

                // ── Combat ────────────────────────────────────────────────
                case 'nuke':
                    return E.nuke(state, pi, params.r, params.c);

                // ── Turn ──────────────────────────────────────────────────
                case 'endTurn': {
                    // The round the player ended (mp.js): an endTurn sent twice must not end the
                    // player's next turn, when the KI turns in between have already come back round.
                    if (params.round != null && params.round !== state.round) return fail('turn_already_ended');
                    // v80+: an army still standing in a city blocks the end of the turn.
                    if (typeof E.blockingIssues === 'function') {
                        const stop = E.blockingIssues(state, pi);
                        if (stop && stop.length) return stop[0];
                    }
                    endTurn(state);
                    // Auto-play bot turns
                    runBots(state, onStateChanged);
                    return null;
                }

                default:
                    return fail('unknown_action_named', action);
            }
        } catch (err) {
            console.error(`[Engine] Ausnahme bei Aktion '${action}' von PI ${pi}:`, err);
            return fail('engine_error');
        }
    }

    /**
     * Level of a computer seat. Multiplayer fills empty seats with KI players; `difficulty`
     * holds a KI level (leicht/mittel/schwer). Configs from before that still carry a bot
     * difficulty – mapped as calibrated in data.js (KI_LEVELS): Leicht ≈ Prinz, Mittel ≈ König,
     * Schwer ≈ David.
     */
    const BOT_DIFF_TO_KI = { siedler: 'leicht', haeuptling: 'leicht', prinz: 'leicht', koenig: 'mittel', david: 'schwer' };
    function kiLevelFor(difficulty) {
        const levels = (engineConst('KI_LEVELS') || []).map(l => l.k);
        if (levels.includes(difficulty)) return difficulty;
        return BOT_DIFF_TO_KI[difficulty] || engineConst('KI_DEFAULT_LEVEL') || 'mittel';
    }

    /** A random ability of `civ` – KI players get one like humans (bots play without). */
    function randomAbility(civ) {
        const def = civDef(civ);
        const list = def && def.abilities && def.abilities.length ? def.abilities : [{ k: 'basis' }];
        return list[Math.floor(Math.random() * list.length)].k;
    }

    /**
     * A custom map (map editor, "Meine Karten") checked by the engine's own rule (checkCustomMap
     * in engine.js): { map } – a clean copy with name, rows and capitals only – or { error }.
     */
    function checkCustomMap(m) {
        if (!ensureEngineLoaded() || typeof E.checkCustomMap !== 'function')
            return fail('no_custom_maps_version');
        let r;
        try { r = E.checkCustomMap(m); } catch { return fail('not_map'); }
        return r && r.error ? fail('rule', r.error) : r;
    }

    /** Bots (bot rules) and KI players (human rules, js/ki.js) both move on their own. */
    function isAutoPlayer(p) {
        if (typeof E.isAuto === 'function') return E.isAuto(p);
        return !!p && (p.kind === 'bot' || p.kind === 'ki');
    }

    /**
     * After a human ends their turn, auto-play all consecutive bot / KI turns asynchronously.
     * Mirrors runBots()/afterAutoTurn() in Hochciv's ui.js: move, finishTurn (combat +
     * victory check), advanceTurn.
     */
    function runBots(state, onStateChanged) {
        if (!E.botTurn) return;
        const processBots = async () => {
            let guard = 0;
            while (!state.over && isAutoPlayer(state.players[state.cur]) && guard < 50) {
                await new Promise(resolve => setImmediate(resolve));
                if (state.over || !isAutoPlayer(state.players[state.cur])) break;

                const p = state.players[state.cur];
                try {
                    autoTurn(state);
                } catch (err) {
                    console.error(`[Engine Adapter] ${p.kind} turn failed for player ${state.cur}:`, err);
                }
                endTurn(state);
                guard++;

                if (onStateChanged) {
                    onStateChanged(state);
                }
            }
        };
        processBots().catch(err => console.error('[Engine Adapter] Bot run error:', err));
    }

    /**
     * Map a lobby seat (index in session.players) to the index in state.players.
     * newGame() sorts players into turn order and records the original seat as `slot`.
     */
    function stateIndexOf(state, lobbyIndex, lobbyPlayer) {
        if (!state || !state.players) return -1;
        let i = state.players.findIndex(p => p.slot === lobbyIndex);
        if (i === -1 && lobbyPlayer) i = state.players.findIndex(p => p.civ === lobbyPlayer.civ); // pre-v66 states
        return i;
    }

    /** Roll starting techs / wonder pools for a tile-map game before placement (v66+). */
    function rollSetup(session, seed) {
        if (!ensureEngineLoaded() || typeof E.rollSetup !== 'function') return null;
        const cfg = session.gameConfig || {};
        return E.rollSetup({
            players: session.players.map(p => ({ civ: p.civ, kind: p.kind || 'human', ability: p.ability || 'basis' })),
            seed, wonders: !!cfg.wonders, events: !!cfg.events, eventMode: cfg.eventMode || 'hard',
        });
    }

    /**
     * Duplicate civs (tile maps): "England I/II" and a free colour for the second one.
     * Mutates the lobby-style players ({ civ, roman, color, mappedName }).
     */
    function assignDoubles(players) {
        const CIVS = allCivs();
        if (typeof E.markDoubles === 'function') {
            // up to eight empires – Roman numerals and colours from the engine (markDoubles)
            E.markDoubles(players);
            players.forEach(p => {
                delete p.mappedName;
                const civ = CIVS.find(c => c.k === p.civ);
                if (p.roman && civ) p.mappedName = `${civ.n} ${p.roman}`;
            });
            return;
        }
        const zaehler = {};
        players.forEach(p => { zaehler[p.civ] = (zaehler[p.civ] || 0) + 1; });
        const belegt = new Set();
        players.forEach(p => { if (!belegt.has(p.civ)) { belegt.add(p.civ); p.colorOf = p.civ; } });
        players.forEach(p => {
            if (p.colorOf) return;
            const frei = CIVS.map(c => c.k).find(k => !belegt.has(k)) || p.civ;
            belegt.add(frei); p.colorOf = frei;
        });
        const lauf = {};
        const ROMAN = ['I', 'II', 'III', 'IV'];
        players.forEach(p => {
            const civ = CIVS.find(c => c.k === p.civ);
            p.color = p.colorOf === p.civ ? null : (CIVS.find(c => c.k === p.colorOf) || {}).color;
            delete p.colorOf;
            p.roman = null; delete p.mappedName;
            if (zaehler[p.civ] > 1 && civ) {
                const k = lauf[p.civ] = (lauf[p.civ] || 0) + 1;
                p.roman = ROMAN[k - 1] || String(k);
                p.mappedName = `${civ.n} ${p.roman}`;
            }
        });
    }

    // ── Asynchronous games (play by turn) ────────────────────────────────────────
    // The engine runs a turn as finishTurn → advanceTurn (→ beginTurn of the next player).
    // An async game may have to wait for a seat nobody has claimed yet. It waits BEFORE that
    // seat's beginTurn, so a late joiner's ability already counts for its first income.

    /** A constant declared with const/let in the engine files (not visible on the sandbox). */
    function engineConst(name) {
        ensureEngineLoaded();
        return vm.runInContext(`typeof ${name} !== 'undefined' ? ${name} : undefined`, sandbox);
    }

    /** Lobby slots in turn order, starting with `startSlot` – the same sort as newGame(). */
    function turnOrderSlots(civs, startSlot) {
        const ORDER = engineConst('ORDER') || [];
        const slots = civs.map((_, i) => i).sort((a, b) => ORDER.indexOf(civs[a]) - ORDER.indexOf(civs[b]));
        const k = Math.max(0, slots.indexOf(startSlot));
        return slots.slice(k).concat(slots.slice(0, k));
    }

    /** Index of the player advanceTurn() would move to (skips eliminated players). */
    function peekNext(S) {
        let i = S.cur, guard = 0;
        do { i = (i + 1) % S.players.length; guard++; } while (S.players[i].dead && guard < 20);
        return i;
    }

    /** advanceTurn() without the beginTurn() of the next player (round change etc. included). */
    function advanceWithoutBegin(S) {
        const begin = sandbox.beginTurn;
        sandbox.beginTurn = () => {};
        try { E.advanceTurn(S); } finally { sandbox.beginTurn = begin; }
    }

    /**
     * A seat claimed after newGame() gets its ability now. Only valid while the seat has not
     * had a turn yet. Redoes what newGame() derives from the ability: Siedlertrecks (capital
     * starts with 2 pop) and the free Viking army.
     */
    function applyLateAbility(S, pi, ability) {
        // A recorded game (S.hist) gets the same change in its start state, or the analysis board
        // would replay the game without it. The Viking army then takes an id of its own outside
        // S.nextId: the board replays every later object with the id it had in the game.
        const lateId = S.hist ? LATE_ARMY_ID + pi : null;
        lateAbility(S, pi, ability, lateId);
        if (S.hist && S.hist.start) {
            const X = JSON.parse(S.hist.start);
            lateAbility(X, pi, ability, lateId);
            S.hist.start = JSON.stringify(X);
        }
    }
    function lateAbility(S, pi, ability, armyId) {
        const p = S.players[pi];
        if (!p) return;
        p.ability = ability || 'basis';
        const cap = S.cities.find(c => c.owner === pi && c.cap);
        if (!cap) return;
        cap.pop = E.isAbil(p, 'siedler') ? 2 : 1;
        const wantArmy = E.hasAbil(p, 'wikinger', 'basis');
        const has = S.armies.some(a => a.owner === pi);
        if (wantArmy && !has) S.armies.push({ id: armyId != null ? armyId : S.nextId++, owner: pi, r: cap.r, c: cap.c, mp: 0, born: S.round });
        if (!wantArmy) S.armies = S.armies.filter(a => a.owner !== pi);
    }

    /** Play the automatic part of the current player's turn (bot or KI), without ending it. */
    function autoTurn(S) {
        scenesSync(S);
        const p = S.players[S.cur];
        if (p.kind === 'ki' && typeof E.kiTurn === 'function') E.kiTurn(S, S.cur);
        else E.botTurn(S, S.cur);
    }

    /**
     * Live turn timer (sockets/game.js): the time of the current human is up. The KI plays the
     * rest of the turn at `kiLevel`, the turn ends and the bots / KI after it move. With `keepKi`
     * the seat stays a KI seat (absent player) until it is handed back.
     */
    /**
     * Live turn timer, the player is there: the turn ends as they left it – nothing of what they
     * did is changed, the KI makes no moves for them. Only what the engine won't end a turn with
     * (v80+ blockingIssues: an army that could still leave a city) is solved: such an army steps
     * out onto the first free field it can reach.
     */
    function endTurnAsIs(state, onStateChanged) {
        if (!ensureEngineLoaded() || state.over) return;
        const pi = state.cur;
        try {
            if (typeof E.blockingIssues === 'function' && E.blockingIssues(state, pi).length
                && typeof E.armyReach === 'function' && typeof E.cityAt === 'function') {
                for (const a of state.armies.filter(x => x.owner === pi && E.cityAt(state, x.r, x.c))) {
                    const fields = [...E.armyReach(state, a).keys()].map(k => k.split(',').map(Number))
                        .filter(([r, c]) => !(r === a.r && c === a.c) && !E.cityAt(state, r, c)
                            && (typeof E.canStop !== 'function' || E.canStop(state, pi, r, c)));
                    // the first field the engine accepts (moveArmy returns an error text otherwise)
                    for (const [r, c] of fields) if (!E.moveArmy(state, a, r, c)) break;
                }
            }
        } catch (err) {
            console.error(`[Engine Adapter] Moving armies out of cities for player ${pi} failed:`, err);
        }
        endTurn(state);
        runBots(state, onStateChanged);
    }

    function finishTurnForAbsent(state, kiLevel, keepKi, onStateChanged) {
        if (!ensureEngineLoaded() || state.over) return;
        const p = state.players[state.cur];
        const before = { kind: p.kind, kiLevel: p.kiLevel };
        Object.assign(p, { kind: 'ki', kiLevel });
        try {
            autoTurn(state);
        } catch (err) {
            console.error(`[Engine Adapter] KI turn for absent player ${state.cur} failed:`, err);
        }
        if (!keepKi) Object.assign(p, before);
        endTurn(state);
        runBots(state, onStateChanged);
    }

    // ── Scenes (utils/scenes.js) ─────────────────────────────────────────────────

    /** The scene log `holder[key]` attached to S; null for versions without js/anim.js. */
    function attachScenes(S, holder, key) {
        if (!ensureEngineLoaded()) return null;
        try { return Scenes.attach(E, S, holder, key); } catch (err) {
            console.error('[Scenes] Attaching failed:', err);
            return null;
        }
    }
    function scenesSync(S) {
        try { Scenes.sync(E, S); } catch (err) { console.error('[Scenes] Sync failed:', err); }
    }

    /**
     * Step 4 + 5 of a turn (combat, victory) – with the battles recorded as scenes when S has a
     * scene log. Returns S.over like the engine's finishTurn.
     */
    function finishTurn(S) {
        scenesSync(S);
        const over = E.finishTurn(S, Scenes.fights(S));
        scenesSync(S);
        return over;
    }
    /** The engine's endTurn with the recording finishTurn. */
    function endTurn(S) {
        if (finishTurn(S)) return;
        E.advanceTurn(S);
    }

    /**
     * Pre-roll S.evNext on the authoritative state whenever events are active and any player
     * owns the Oracle ('orakel'), because clients no longer receive S.seed to roll lazily.
     */
    function ensureOracleEvent(S) {
        if (!S || S.over || !S.ev || S.evNext) return;
        if (typeof E.peekNextEvent !== 'function' || typeof E.hasWonder !== 'function') return;
        if (Array.isArray(S.players) && S.players.some((_, i) => E.hasWonder(S, i, 'orakel'))) {
            // Roll on an isolated copy so unrevealed event rolls do not enter S.log / S.logSeq.
            const tmp = {
                ev: S.ev,
                evNext: null,
                round: S.round,
                seed: S.seed,
                fixedDice: S.fixedDice,
                log: [],
                logSeq: 0,
            };
            const next = E.peekNextEvent(tmp);
            S.seed = tmp.seed;
            S.evNext = next;
        }
    }

    /**
     * Return a sanitised copy of the state for a specific player (or -1 / null for spectators):
     * strips live RNG streams (seed, fixedDice, players[*].kiRng, and hist while live) and hides
     * evNext unless that recipient owns 'orakel'.
     */
    function stateForPlayer(state, pi) {
        if (!state) return state;
        ensureOracleEvent(state);
        const out = JSON.parse(JSON.stringify(state));
        delete out.seed;
        delete out.fixedDice;
        if (!state.over) delete out.hist;
        if (Array.isArray(out.players)) {
            out.players.forEach(p => { if (p) delete p.kiRng; });
        }
        const canSeeOracle = Number.isInteger(pi) && pi >= 0
            && typeof E.hasWonder === 'function' && E.hasWonder(state, pi, 'orakel');
        if (!canSeeOracle && 'evNext' in out) out.evNext = null;
        return out;
    }

    /**
     * The nations a game with this config offers: the base nations (CIVS), with expCivs also the
     * experimental ones – those that work through wonders only with wonders (the game's
     * civKeysFor). Engines before v111 know only CIVS.
     */
    function civsFor(cfg) {
        const base = engineConst('CIVS') || [];
        const keysFor = engineConst('civKeysFor'), byKey = engineConst('CIV_BY_KEY');
        if (!CivDraft.expCivsOn(cfg) || typeof keysFor !== 'function' || !byKey) return base;
        return keysFor({ exp: true, wo: !!(cfg && cfg.wonders) }).map(k => byKey[k]).filter(Boolean);
    }

    /** Every nation this engine knows (lookups: names, abilities, colours). */
    const allCivs = () => engineConst('ALL_CIVS') || engineConst('CIVS') || [];
    const civDef = k => allCivs().find(c => c.k === k) || null;

    /**
     * A lobby choice of nation and ability that this game offers: a nation of civsFor(cfg) (or
     * 'random'), and one of its abilities, 'basis' or 'random'. Returns an error text or null.
     */
    function checkCivChoice(civ, ability, cfg) {
        const RANDOM = ['random', 'zufall'];
        if (RANDOM.includes(civ)) return RANDOM.includes(ability) || ability === 'basis' ? null : fail('unknown_ability');
        const def = civsFor(cfg).find(c => c.k === civ);
        if (!def) return civDef(civ) ? fail('nation_not_in_game') : fail('unknown_nation');
        if (ability === 'basis' || RANDOM.includes(ability)) return null;
        return (def.abilities || []).some(a => a.k === ability) ? null : fail('ability_not_for_nation');
    }

    return {
        createGame, applyAction, stateForPlayer, ensureOracleEvent, checkCivChoice, civsFor, allCivs, civDef, stateIndexOf, rollSetup,
        marathonAvailable, startDraft, draftPick, isDraftDone, finishDraft, draftPayload, sanitizeDraft,
        advanceDraft, assignDoubles, isAutoPlayer, kiLevelFor, randomAbility, checkCustomMap,
        engineConst, turnOrderSlots, peekNext, advanceWithoutBegin, applyLateAbility, autoTurn,
        finishTurnForAbsent, endTurnAsIs, ensureEngineLoaded, attachScenes, finishTurn,
        getEngine: () => E,
        version: () => engineConst('APP_VERSION') || label,
    };
}

const current = makeAdapter(GAME_DIRS.current, 'current');
const older = {};

/** The adapter for a game's engine version: an older one for games started on it, otherwise the current one. */
function forVersion(v) {
    if (!OLD_VERSIONS.includes(v)) return current;
    return older[v] || (older[v] = makeAdapter(GAME_DIRS[v], v));
}

module.exports = Object.assign({}, current, { forVersion, LEGACY_VERSION, OLD_VERSIONS, GAME_DIRS });
