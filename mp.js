/**
 * The multiplayer client on the game page (CQ-16: in parts, loaded in this order by inject.js):
 *
 *   mp.js               MP: the state, the socket and the game sync, scenes, "since your last
 *                       turn", the turn clock
 *   client/mp/lobby.js  MP: the lobby, the multiplayer menu, joining, invitations, the drafts
 *   client/mp/game.js   the patches of the game's functions: moves go to the server
 *   client/mp/async.js  Korrespondenzspiele (ASYNC) and the custom maps in the account (MAPACCOUNT)
 *   client/mp/ui.js     MP: login and account, the buttons and panels on the page, the language
 *
 * Every part is a plain script: they share MP, ASYNC and the helpers below as globals.
 */
/** Escape text for use inside HTML (names come from other players). */
const escHtml = MPUtil.esc;

/* Older game versions served at /<version>/ for Korrespondenzspiele started on them (GAME_DIRS in
   engine-adapter.js), and the version of this page. */
const OLD_VERSIONS = ['v114', 'v113', 'v112', 'v108', 'v107'];
const APP_VERSION_HERE = typeof APP_VERSION !== 'undefined' ? APP_VERSION : null;

/* Texts in the player's language (client/i18n.js, loaded before this file): TX() for our own
   texts – German is the key, as in the game's T() –, TXS() for messages from the server. */
const TX = (de, ...args) => HC_I18N.t(de, ...args);
const TXS = msg => HC_I18N.tr(msg);
const MP = {
    active: false,
    socket: null,
    sessionId: null,
    lobbyIndex: null,
    playerIndex: null,      // own index in the game state (live and Korrespondenzspiel)
    joinCode: null,
    password: null,
    lastTurn: null,
    hostIndex: 0,
    players: [],
    gameConfig: {},
    serverUrl: "",
    user: null,
    asyncId: null,          // id of the open asynchronous game ("Korrespondenzspiel"), else null
    lastTurnKey: null,
    // shared with the server (client/constants.js, loaded before this file by inject.js)
    WIN_FACTOR: MP_CONSTANTS.WIN_FACTOR,                // the winner's victoryScore is multiplied by this
    TURN_TIMES: MP_CONSTANTS.TURN_TIMES,                // turn timer choices in seconds
    MAX_RANKED_EMPIRES: MP_CONSTANTS.MAX_RANKED_EMPIRES, // ranked games: at most three empires
    /** Ranked is possible: the tile map with at most three empires (sockets/game.js, async/logic.js). */
    rankedOk: function (mapKey, total) {
        return (mapKey === 'plaettchen' || mapKey === 'random') && total <= this.MAX_RANKED_EMPIRES;
    },
    turnClock: null,        // live games with a turn timer: { total, deadline (local ms) | null }
    spectator: false,       // watching without a seat (live game or public Korrespondenzspiel)
    spectatorCount: 0,      // live game: how many are watching
    replay: false,          // the page shows a replay (client/replay.js, ?replay=<id>)
    lastRecord: null,       // the stored match of the game that just ended: { id, replay }
    summary: null,          // "since your last turn" of our current / last turn (utils/summary.js)
    summaryShownKey: null,  // the turn whose summary popped up already

    /** Live game: the KI plays our seat because we missed our turns (turn timer). */
    isAfk: function () {
        if (this.asyncId) return false;
        const me = (this.players || []).find(p => p.index === this.lobbyIndex);
        return !!(me && me.afk);
    },
    /** It is our turn and we play it ourselves. */
    isMyTurn: function () {
        return typeof S !== 'undefined' && !!S && S.cur === this.playerIndex && !this.isAfk() && !this.hasResigned()
            && !(this.paused && !this.asyncId);          // a paused live game (client/pause.js)
    },
    /** We gave up (F16): the KI plays our seat to the end, we only watch. */
    hasResigned: function () {
        if (this.asyncId) return !!(typeof ASYNC !== 'undefined' && ASYNC.view && ASYNC.view.resigned);
        const me = (this.players || []).find(p => p.index === this.lobbyIndex);
        return !!(me && me.resigned);
    },
    canResign: function () {
        if (!this.active || this.spectator || typeof S === 'undefined' || !S || S.over || this.hasResigned()) return false;
        if (this.asyncId) return !!(ASYNC.view && ASYNC.view.status === 'playing' && ASYNC.view.myIndex >= 0);
        return this.playerIndex != null && this.playerIndex >= 0;
    },
    resign: function () {
        const ranked = this.asyncId ? !!(ASYNC.view && ASYNC.view.config && ASYNC.view.config.ranked) : !!(this.gameConfig && this.gameConfig.ranked);
        const msg = TX('Wirklich aufgeben? Die KI spielt dein Reich zu Ende, und das Spiel zählt als Niederlage.')
            + (ranked ? ' ' + TX('Gewertetes Spiel: −%s MMR.', this.RESIGN_MMR) : '');
        if (!confirm(msg)) return;
        if (typeof closeModal === 'function') closeModal();
        const done = res => {
            if (res && res.error) return toast(TXS(res));
            this._resignBannerClosed = false;
            toast(TX('Du hast aufgegeben.'));
            this.drawAfkBanner();
        };
        if (this.asyncId) this.socket.emit('async:resign', { id: this.asyncId }, done);
        else this.socket.emit('game:resign', {}, done);
    },
    RESIGN_MMR: MP_CONSTANTS.MMR_PENALTY,     // client/constants.js
    /**
     * The end of the game comes from the server in German: the engine's victory texts (also per
     * claim in over.score) and the two of utils/resign.js. With several claims the engine joins
     * parts with " · ", so each part is translated on its own (no victory text has " · " inside).
     * Each object only once (it can come through view.state and then applyState).
     */
    _overDone: new WeakSet(),
    translateOver: function (over) {
        if (!over || typeof over !== 'object' || MP._overDone.has(over)) return over;
        // split first: as a whole, a loose pattern like "%s von %s" would match and translate a bit of it
        const tr = how => (how ? String(how).split(' · ').map(TXS).join(' · ') : how);
        over.how = tr(over.how);
        if (Array.isArray(over.score)) over.score.forEach(x => { if (x) x.how = tr(x.how); });
        MP._overDone.add(over);
        return over;
    },

    /** Send a game action to the server – live lobby or asynchronous game. */
    sendAction: function (payload, cb) {
        if (this.asyncId) {
            this.socket.emit('async:action', { id: this.asyncId, type: payload.type, params: payload.params }, res => {
                if (res && res.error) { toast(TXS(res)); ASYNC.reload(); }
                if (cb) cb(res);
            });
        } else {
            // The move was already played on the local copy (see ACTIONS below). If the server
            // refuses it, say why and put the board back to the server's state (F30).
            this.socket.emit('action', payload, res => {
                if (res && res.error && payload.type !== 'endTurn') {
                    toast(TXS(res));
                    if (res.state) { MP.applyState(res.state); if (res.rev != null) MP.stateRev = res.rev; }
                }
                if (cb) cb(res);
            });
        }
    },

    /** Sound and tab alerts (client/alerts.js), if loaded. */
    alert: function (kind, title) {
        if (typeof ALERTS !== 'undefined') ALERTS.notify(kind, title);
    },

    /** A new authoritative state arrived: redraw, start our turn if it just began. */
    applyState: function (state) {
        // The analysis board of the ended game is open (client/mp/game.js): it keeps its own state.
        // A running game's state is another game – the board closes for it.
        if (MP.onBoard && MP.onBoard()) {
            if (!state || state.over) return;
            MP.leaveBoard();
        }
        if (state && state.over) MP.translateOver(state.over);
        S = state;
        MP.syncTurnBlocker();
        MP.updateHudDelayed();
        MP.updatePlayerList();
        // round + player: also correct when the same player moves again (everyone else bots)
        const key = S.round + ':' + S.cur;
        if (MP.isMyTurn() && MP.lastTurnKey !== key && !S.over) {
            MP.lastTurnKey = key;
            MP.lastTurn = S.cur;
            humanTurnStart();
            MP.animDeinZug();
            MP.alert('turn', '▶ ' + TX('Du bist dran'));
        } else {
            MP.lastTurnKey = key;
            MP.lastTurn = S.cur;
            redraw();
        }
        if (S.over) gameOver();
        else MP.refreshTechModal();
    },

    /**
     * The tech tree is a modal that draws from S once. After researching it redraws from the
     * client's optimistic local run, whose availability roll for the next age is not the server's:
     * clients don't get the dice seed. Redraw it from the authoritative state, keeping the scroll.
     */
    refreshTechModal: function () {
        const ov = document.getElementById('overlay');
        if (!MP._techOpen || !ov || !ov.classList.contains('show') || typeof techModal !== 'function') return;
        const body = document.getElementById('ov-body');
        const scrolled = [];
        for (let el = body; el && el !== document.body; el = el.parentElement) scrolled.push([el, el.scrollTop]);
        techModal();
        for (const [el, top] of scrolled) el.scrollTop = top;
    },

    fetchUser: async function () {
        try {
            const res = await fetch(`${this.serverUrl}/api/auth/me`, { cache: 'no-cache' });
            if (res.ok) {
                this.user = await res.json();
            } else {
                this.user = null;
            }
        } catch (e) {
            this.user = null;
        }
        MAPACCOUNT.onUser(this.user);
    },

    getClientId: function () {
        let id = sessionStorage.getItem('mp-clientId');
        if (!id) {
            id = (typeof crypto !== 'undefined' && crypto.randomUUID) ? crypto.randomUUID() : Math.random().toString(36).substr(2, 9);
            sessionStorage.setItem('mp-clientId', id);
        }
        return id;
    },

    animDeinZug: function () {
        if (!this.active || document.getElementById('mp-turn-popup')) return;
        const d = document.createElement('div');
        d.id = 'mp-turn-popup';
        d.textContent = TX('DU BIST AM ZUG!');
        d.style.cssText = 'position:fixed;top:50%;left:50%;transform:translate(-50%,-50%);font-size:8vmin;color:white;font-weight:bold;text-shadow:0 0 20px #000, 0 0 10px #702010;z-index:9999;animation: mpAnimPop 2s forwards;pointer-events:none;text-align:center;line-height:1.2;';
        document.body.appendChild(d);
        setTimeout(() => d.remove(), 2100);
    },

    updateHudDelayed: function () {
        if (!this.active) return;

        const updateHudName = (hn) => {
            if (hn && typeof S !== 'undefined' && S && S.players && S.cur !== undefined) {
                const curCiv = S.players[S.cur].civ;
                const sPlayer = S.players[S.cur];
                // Match by seat (state player .slot = lobby index); fall back to civ for old states
                const p = MP.players.find(x => sPlayer.slot != null ? x.index === sPlayer.slot : x.civ === curCiv);

                const civDef = typeof CIV_BY_KEY !== 'undefined' ? CIV_BY_KEY[curCiv] : null;
                const nationName = civDef ? civDef.n : curCiv;

                // abilInfos (v83) knows both the lobby ability and the two drafted in Marathon
                let abils = typeof abilInfos === 'function' ? abilInfos(sPlayer) : null;
                if (!abils) {
                    const abDef = civDef && civDef.abilities ? civDef.abilities.find(a => a.k === (sPlayer.ability || 'basis')) : null;
                    abils = [abDef || { n: sPlayer.ability || 'basis', e: '' }];
                }
                const abBadge = abils.map(a => ` <span title="${(a.e || '').replace(/"/g, '&quot;')}" style="cursor:help; background:rgba(0,0,0,0.1); border:1px solid rgba(0,0,0,0.2); border-radius:4px; padding:1px 6px; font-size:11px; margin-left:6px; display:inline-block; vertical-align:middle; line-height:1.2">${a.n}</span>`).join('');

                let displayName = nationName;
                if (sPlayer.kind === 'bot' || sPlayer.kind === 'ki') {
                    displayName += ` <span style="opacity:0.75;font-weight:normal;">(· ${sPlayer.kind === 'ki' ? TX('KI') : TX('Bot')})</span>`;
                } else if (p && p.name) {
                    displayName += ` <span style="opacity:0.75;font-weight:normal;">(${escHtml(p.name)})</span>`;
                    if (p.mmr) {
                        displayName += ` <span style="opacity:0.6;font-size:11px;background:rgba(0,0,0,0.2);padding:1px 4px;border-radius:3px;margin-left:4px">[${p.mmr} MMR]</span>`;
                    }
                }

                const finalHtml = displayName + abBadge;
                if (hn.innerHTML !== finalHtml) {
                    hn.innerHTML = finalHtml;
                }
            }
        };

        if (!this._hudObserver) {
            this._hudObserver = new MutationObserver(() => {
                const hn = document.getElementById('hud-name');
                if (hn) updateHudName(hn);
            });
            const target = document.getElementById('hud-name');
            if (target) {
                this._hudObserver.observe(target, { childList: true, characterData: true, subtree: true });
            }
        }

        // Trigger initial hit
        const hn = document.getElementById('hud-name');
        if (hn) updateHudName(hn);
    },

    /**
     * Chat and player list are separate floating panels. On small screens the two open ones can
     * cover each other: the one that just opened (keep) stays, the other collapses. Without keep,
     * the chat stays.
     */
    fitPanels: function (keep) {
        if (keep) this._lastPanel = keep;
        clearTimeout(this._fitTimer);
        this._fitTimer = setTimeout(() => {            // after the 0.2 s open transition
            const open = ['mp-chat', 'mp-players-container'].map($)
                .filter(el => el && el.offsetWidth && !el.classList.contains('mp-log-minimized'));
            if (keep) open.sort((a, b) => (b === keep) - (a === keep));
            const kept = [];
            const hit = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
            for (const el of open) {
                const r = el.getBoundingClientRect();
                if (!kept.some(k => hit(k, r))) { kept.push(r); continue; }
                el.classList.add('mp-log-minimized');
                if (el.id === 'mp-chat' && typeof CHAT !== 'undefined') CHAT.cancelPing();
            }
        }, 250);
    },

    connect: function () {
        // The server reads the login only when the socket opens. A socket from before a login or
        // logout would seat the player under the wrong account (or none: game missing from the
        // history), so outside a running game it is replaced.
        const userId = this.user ? this.user.id : null;
        if (this.socket && (this.socketUserId === userId || this.active)) return Promise.resolve();
        if (this.socket) { this.socket.disconnect(); this.socket = null; }
        this.socketUserId = userId;
        return new Promise((resolve) => {
            this.socket = io(this.serverUrl);
            if (typeof CHAT !== 'undefined') CHAT.attach(this.socket);       // client/chat.js
            if (typeof MATCH !== 'undefined') MATCH.attach(this.socket);     // client/matchmaking.js
            if (typeof FRIENDS !== 'undefined') FRIENDS.attach(this.socket); // client/friends.js
            if (typeof PAUSE !== 'undefined') PAUSE.attach(this.socket);     // client/pause.js

            this.socket.on('connect', () => {
                // Auto re-authenticate if we disconnect and reconnect mid-session
                if (MP.active && MP.asyncId) {
                    ASYNC.reload();
                } else if (MP.active && MP.sessionId) {
                    MP.socket.emit('session:connect', {
                        sessionId: MP.sessionId,
                        clientId: MP.getClientId(),
                        password: MP.password
                    }, ack => {
                        if (ack && ack.playerIndex !== undefined) MP.lobbyIndex = ack.playerIndex;
                    });
                }
                resolve();
            });

            // the admin page's broadcast to a lobby (routes/admin.js): free text, so escaped, and
            // in a dialog – a toast is gone after two seconds
            this.socket.on('sys:message', msg => {
                if (typeof msg !== 'string' || !msg) return;
                if (typeof modal === 'function') modal('📢 ' + TX('Nachricht vom Admin'), `<p style="white-space:pre-wrap">${escHtml(msg)}</p>`);
                else toast(msg);
            });

            this.socket.on('player:joined', data => {
                MP.players = data.players;
                if (data.newHostIndex !== undefined) MP.hostIndex = data.newHostIndex;
                toast(TX('%s ist beigetreten.', data.name));
                if (MP.renderLobby) MP.alert('join', TX('%s ist beigetreten', data.name));
                if (MP.renderLobby) MP.renderLobby();
                MP.updatePlayerList();
            });
            this.socket.on('player:left', data => {
                MP.players = data.players;
                if (data.newHostIndex !== undefined) MP.hostIndex = data.newHostIndex;
                toast(TX('%s hat das Spiel verlassen.', data.name));
                if (MP.renderLobby) MP.renderLobby();
                MP.updatePlayerList();
            });
            this.socket.on('lobby:player:updated', players => {
                const wasReady = MP.allReady();
                MP.players = players;
                // the host: everyone ticked "ready" (F17)
                if (!wasReady && MP.allReady() && MP.lobbyIndex === MP.hostIndex && MP.renderLobby) MP.alert('ready', '✓ ' + TX('Alle sind bereit'));
                if (MP.renderLobby) MP.renderLobby();
                MP.updatePlayerList();
                // turn timer: a seat went to the KI or came back
                if (typeof S !== 'undefined' && S && $('screen-game') && $('screen-game').classList.contains('show')) MP.syncTurnBlocker();
            });
            this.socket.on('session:kicked', (data) => {
                MP.active = false;
                MP.forgetGame();
                toast(data && data.reason ? TXS(data.reason) : TX('Du wurdest vom Host gekickt.'));
                MP.setMode('menu'); // Snap directly to menu instead of waiting to reload
            });
            this.socket.on('spectators:update', data => {
                MP.spectatorCount = data && data.count || 0;
                MP.updatePlayerList();
            });
            this.socket.on('session:rematch', data => {
                if (MP.asyncId) return;
                MP.civDraft = null;
                MP.enterRematch(data);
            });
            this.socket.on('session:index', data => {
                MP.lobbyIndex = data.playerIndex;
                if (data.hostIndex !== undefined) MP.hostIndex = data.hostIndex;
                if (MP.renderLobby) MP.renderLobby();
            });
            this.socket.on('lobby:config:update', (newConfig) => {
                // ready check: changed settings have to be confirmed again (the server clears it)
                const me = (MP.players || []).find(p => p.index === MP.lobbyIndex);
                if (me && me.ready && MP.lobbyIndex !== MP.hostIndex) toast(TX('Der Host hat die Einstellungen geändert – bitte bestätige erneut.'));
                MP.gameConfig = newConfig;
                if (MP.renderLobby) MP.renderLobby(); // Re-render to update checkboxes if second player
            });

            // Nation draft (F34): the server runs it; every pick comes back to everybody
            this.socket.on('civdraft:update', data => {
                if (MP.asyncId || !data) return;
                MP.civDraft = data;
                MP.civDraftAt = Date.now();
                document.body.classList.remove('mp-waiting');
                MP.drawCivDraft();
            });
            this.socket.on('game:startFailed', data => {
                if (MP.asyncId) return;
                MP.civDraft = null;
                toast(TXS(data && data.error ? data : 'Fehler beim Spielstart.'));
                if (MP.renderLobby) MP.renderLobby();
            });

            this.socket.on('placement:start', data => {
                MP.civDraft = null;
                MP.renderLobby = null; closeModal();
                // spectators see the map once every start tile lies (game:start)
                if (MP.spectator || (data && data.spectator)) return modal(TX('Zuschauen'), `<p>${TX('Die Spieler legen ihre Startplättchen. Die Karte erscheint, sobald alle gelegt haben.')}</p>`);
                if (!data || !data.plan || !data.cfg) return;

                // Disguise other human seats as bots locally so HochCiv's placement UI only
                // queues our own start tile; KI seats stay KI.
                data.cfg.players = MP.players.map(p => {
                    return p.index === MP.lobbyIndex ? p : { ...p, kind: p.kind === 'ki' ? 'ki' : 'bot' };
                });

                window.placeReveal = function () {
                    // Suppress revealing the map locally since we must wait for server resolution!
                    document.body.classList.add('mp-waiting');
                    if (MP.placementFinished) window.toast(TX('Warten auf andere Spieler...'));
                };

                // the game's own placeSeat – once, a rematch on the same page would wrap the wrapper
                MP.placementFinished = false;
                const origPlaceSeat = MP._origPlaceSeat = MP._origPlaceSeat || window.placeSeat;
                window.placeSeat = function (plan, seat, o, cell) {
                    if (seat.idx === MP.lobbyIndex) {
                        MP.placementFinished = true;
                        MP.socket.emit('placement:action', { o, cell }, res => {
                            if (res && res.error) window.toast(TXS(res));
                        });
                        document.body.classList.add('mp-waiting');
                        window.toast(TX('Warten auf andere Spieler...'));
                    }
                    return origPlaceSeat(plan, seat, o, cell);
                };

                // Render directly from the server-supplied masked plan & setup (never regenerate from seed).
                const mySeat = Array.isArray(data.plan.seats) ? data.plan.seats.find(s => s.idx === MP.lobbyIndex) : null;
                const alreadyPlaced = !!(mySeat && mySeat.cell != null);
                MP.placementFinished = alreadyPlaced;
                placeState = {
                    cfg: data.cfg,
                    plan: data.plan,
                    rnd: mapRng(1),
                    setup: data.setup,
                    queue: mySeat ? [mySeat] : [],
                    at: alreadyPlaced ? 1 : 0,
                    o: alreadyPlaced && mySeat.o != null ? mySeat.o : 0,
                    cell: alreadyPlaced ? mySeat.cell : null,
                    done: false,
                };
                show('screen-place');
                if (alreadyPlaced || !mySeat) {
                    drawPlace();
                    document.body.classList.add('mp-waiting');
                } else {
                    placeStep();
                }
                if ($('pl-ok')) $('pl-ok').onclick = () => (ASYNC.placing && MP.asyncId ? ASYNC.confirmPlacement() : placeConfirm());
                // World and tech overlays need un-disguised player abilities / owner marks in live MP only.
                const withLivePlayers = fn => {
                    if (MP.asyncId || !MP.active || !Array.isArray(MP.players) || !placeState || !placeState.cfg) return fn();
                    const disguised = placeState.cfg.players;
                    placeState.cfg.players = MP.players;
                    try { return fn(); } finally { placeState.cfg.players = disguised; }
                };
                if ($('pl-world')) $('pl-world').onclick = () => withLivePlayers(placeWorldView);
                if ($('pl-tech')) $('pl-tech').onclick = () => withLivePlayers(placeTechView);
            });

            // Marathon (v83): the server runs the ability draft; we draw Hochciv's own draft
            // screen from its preview state V and draft D (see drawDraft/draftChoose patches).
            this.socket.on('draft:update', data => {
                if (!data || typeof drawDraft !== 'function') return;
                MP.civDraft = null;
                MP.renderLobby = null; closeModal();
                document.body.classList.remove('mp-waiting');
                draftState = { cfg: null, V: data.V, D: data.D };
                if (!$('screen-draft').classList.contains('show')) show('screen-draft');
                drawDraft();
            });

            this.socket.on('game:start', data => {
                if (MP.asyncId) return;
                MP.alert('start', '▶ ' + TX('Das Spiel beginnt'));
                MP.clearScenes();
                if (MP.leaveBoard) MP.leaveBoard();
                S = data.state;
                MP.stateRev = data.rev != null ? data.rev : null;
                MP.playerIndex = data.yourIndex;
                MP.lastStats = null;
                MP.lastRecord = null;
                MP.takeSummary(data.summary);
                MP.setTurnClock(data.turn);
                if (typeof PAUSE !== 'undefined') PAUSE.set(data.paused);      // a paused game (client/pause.js)
                MP.lastTurn = S.cur;
                MP.lastTurnKey = S.round + ':' + S.cur;

                if (typeof placeState !== 'undefined') placeState = null;
                if (typeof draftState !== 'undefined') draftState = null;
                MP.civDraft = null;
                document.body.classList.remove('mp-waiting');

                MP.syncTurnBlocker();
                MP.renderLobby = null; // Prevent Lobby from opening mid-game on reconnects
                closeModal();
                startGameScreen();
                MP.updatePlayerList();
            });

            this.socket.on('state:update', data => {
                if (MP.asyncId) return;
                if (data.rev != null) MP.stateRev = data.rev;
                MP.setTurnClock(data.turn);
                if (typeof PAUSE !== 'undefined') PAUSE.set(data.paused);
                MP.takeSummary(data.summary);
                // what the others did plays first (client/scenes.js), then the new state – unless our
                // turn has begun with the clock running: the time is ours, the scenes are skipped
                const hurry = !!(data.turn && data.turn.left != null && data.state && data.state.cur === MP.playerIndex && !MP.isAfk());
                if (hurry) MP.skipScenes();
                MP.queueScenes(hurry ? null : data.scenes, data.scenes && data.scenes.from, () => MP.applyState(data.state));
            });

            // The heartbeat (every 15 s): another rev than our last state – an update was missed,
            // the server sends the state again (at most every 5 s from here)
            this.socket.on('state:rev', data => {
                if (MP.asyncId || !data || data.rev == null || data.rev === MP.stateRev || typeof S === 'undefined' || !S) return;
                if (Date.now() - (MP._stateAsked || 0) < 5000) return;
                MP._stateAsked = Date.now();
                this.socket.emit('state:request', {}, () => { });
            });

            // Turn timer: our time was up – the server (KI) has finished the turn
            this.socket.on('turn:timeout', data => {
                if (MP.asyncId) return;
                if (typeof closeModal === 'function') closeModal();
                if (typeof closeSheet === 'function') closeSheet();
                if (typeof ui !== 'undefined' && ui) { ui.army = null; ui.sel = null; ui.mode = null; }
                toast(data && data.afk ? TX('Die Zeit ist abgelaufen. Du hast dreimal nicht gezogen – die KI spielt jetzt für dich.')
                    : data && data.asIs ? TX('Die Zeit ist abgelaufen – dein Zug wurde so beendet, wie er war.')
                    : TX('Die Zeit ist abgelaufen – die KI hat deinen Zug beendet.'));
            });

            // Asynchronous games: the full view (status, seats, state / placement / draft)
            this.socket.on('async:update', view => {
                if (view && view.id === MP.asyncId) ASYNC.apply(view);
            });

            // Post-game statistics (client/stats.js), right after 'game:over'
            this.socket.on('game:stats', data => {
                if (MP.asyncId || !data) return;
                MP.lastStats = data.stats;
                if (typeof STATS !== 'undefined') STATS.addToEndScreen(MP.lastStats);
            });

            // The match is stored (with its replay): the end screen offers to watch it again
            this.socket.on('game:record', data => {
                if (MP.asyncId || !data) return;
                MP.lastRecord = data;
                if (typeof REPLAY !== 'undefined') REPLAY.addToEndScreen(data);
                if (typeof ENDSCREEN !== 'undefined') ENDSCREEN.setRecord(data);     // its Zeitraffer tab
            });

            this.socket.on('game:resigned', d => {
                if (!d || (d.index === MP.lobbyIndex && !MP.spectator)) return;
                toast(TX('%s hat aufgegeben. Die KI spielt das Reich weiter.', d.name));
            });

            this.socket.on('game:over', winData => {
                if (MP.onBoard && MP.onBoard()) return;
                S.over = MP.translateOver(winData);
                gameOver();
            });
        });
    },

    syncTurnBlocker: function () {
        MP.drawAfkBanner();
        MP.drawSummaryButton();
        // Korrespondenzspiele: our turn just ended → which other games wait for us (F20)
        if (MP.asyncId) {
            const mine = MP.isMyTurn();
            MP.refreshNext(MP._wasMyTurn && !mine);
            MP._wasMyTurn = mine;
        } else MP.drawNextGame();
        const wait = document.querySelector('.mp-waiting-toast');
        if (wait && MP.spectator) wait.textContent = TX('Du schaust zu');
        if (S && !MP.isMyTurn() && !S.over) {
            document.body.classList.add('mp-waiting');
        } else {
            document.body.classList.remove('mp-waiting');
        }
    },

    // ── "Next game" (F20): the other Korrespondenzspiele that wait for us ───────────
    nextIds: [],
    _nextAt: 0,
    /** Asks the server at most every 20 s (force: right after our turn ended). */
    refreshNext: async function (force) {
        if (!this.asyncId || !this.user) return this.drawNextGame();
        if (!force && Date.now() - this._nextAt < 20000) return this.drawNextGame();
        this._nextAt = Date.now();
        const here = this.asyncId;
        try {
            const mine = (await ASYNC.api('')).mine || [];
            // the nearest deadline first
            this.nextIds = mine.filter(g => g.yourTurn && g.id !== here)
                .sort((a, b) => (a.deadline || Infinity) - (b.deadline || Infinity)).map(g => g.id);
        } catch (_) { /* offline – keep the last list */ }
        this.drawNextGame();
    },
    drawNextGame: function () {
        let el = $('mp-next-game');
        if (!el) {
            if (!document.body) return;
            el = document.createElement('button');
            el.id = 'mp-next-game';
            el.type = 'button';
            el.className = 'btn small primary';
            el.hidden = true;
            el.onclick = () => MP.openNextGame();
            document.body.appendChild(el);
        }
        const n = this.nextIds.length;
        const show = !!this.asyncId && n > 0 && typeof S !== 'undefined' && !!S && (S.over || !this.isMyTurn());
        el.hidden = !show;
        if (!show) return;
        el.textContent = '▶ ' + TX('Nächstes Spiel (%s)', n);
        el.title = n === 1 ? TX('Ein anderes Korrespondenzspiel wartet auf deinen Zug.') : TX('%s andere Korrespondenzspiele warten auf deinen Zug.', n);
        // below the banners at the top, if one is shown
        const banner = $('mp-afk-banner');
        const top = banner && !banner.hidden ? banner.getBoundingClientRect().bottom + 6 : null;
        el.style.top = top ? top + 'px' : '';
    },
    openNextGame: function () {
        const id = this.nextIds.shift();
        if (!id) return;
        this.drawNextGame();
        // an older game version only opens its own games: the current page sorts it out
        if (OLD_VERSIONS.includes(APP_VERSION_HERE)) { location.href = '/?async=' + encodeURIComponent(id); return; }
        if (typeof closeModal === 'function') closeModal();
        ASYNC.close();
        this._wasMyTurn = false;
        this._nextAt = 0;
        ASYNC.open(id);
    },

    // ── What the others did, played on the map (client/scenes.js) ───────────
    /* Every update with scenes waits in a queue: its scenes play (the game's own animations,
       "Animationen" in the settings), then its state is applied – in the order they came. The
       turn start (and with it "since your last turn") waits until the queue is empty. A tap on
       the map skips everything queued, not only the empire on screen. */
    sceneQueue: [],
    scenesBusy: false,
    afterScenes: null,
    sceneGen: 0,
    queueScenes: function (chain, after, apply) {
        this.sceneQueue.push({ chain, after, apply, gen: this.sceneGen });
        if (!this.scenesBusy) this.nextScenes();
    },
    nextScenes: function () {
        const it = this.sceneQueue.shift();
        if (!it) {
            this.scenesBusy = false;
            const go = this.afterScenes;
            this.afterScenes = null;
            if (go) go();
            return;
        }
        this.scenesBusy = true;
        // a queue cleared meanwhile (another game opened) ignores what was still playing
        const done = () => { if (it.gen !== this.sceneGen) return; it.apply(); this.nextScenes(); };
        if (this.scenesSkipped || typeof SCENES === 'undefined' || !it.chain) return done();
        SCENES.run(it.chain, it.after, this.playerIndex, done);
    },
    /**
     * The map was tapped during the scenes (or our timed turn has begun): what is on screen ends
     * and the rest of the queue only applies its states.
     */
    skipScenes: function () {
        if (!this.scenesBusy || this.scenesSkipped) return;
        this.scenesSkipped = true;
        setTimeout(() => { this.scenesSkipped = false; }, 0);
        if (typeof ui !== 'undefined' && ui) {
            if (ui.anim) endAnim();
            else if (ui.combat) endCombat();
        }
    },
    clearScenes: function () {
        this.sceneGen++;
        this.sceneQueue = [];
        this.scenesBusy = false;
        this.afterScenes = null;
        if (typeof ui !== 'undefined' && ui) {
            if (ui.anim) endAnim();
            if (ui.combat) endCombat();
        }
        this.scenesSkipped = false;
    },

    // ── "Since your last turn" (utils/summary.js) ────────────────────────────
    /** A summary from the server – ours, and the first one of a turn (later views repeat it). */
    takeSummary: function (sum) {
        if (!sum || sum.me !== this.playerIndex) return;
        if (this.summary && this.summary.key === sum.key) return;
        this.summary = sum;
        this.drawSummaryButton();
    },
    summaryAuto: function () {
        try { return localStorage.getItem('hochciv.summary.auto') !== '0'; } catch (_) { return true; }
    },
    /** Our turn begins: its summary first (if wanted), the game's own turn-start dialogs after it. */
    summaryBeforeTurn: function (go) {
        const sum = this.summary;
        const key = typeof S !== 'undefined' && S ? S.round + ':' + S.cur : null;
        if (!sum || sum.key !== key || this.summaryShownKey === key || !this.summaryAuto()) return false;
        this.summaryShownKey = key;
        this.showSummary(go);
        return true;
    },
    summaryName: function (i) {
        const sp = S.players[i];
        if (!sp) return '?';
        const civ = typeof civOf === 'function' ? civOf(sp).n : sp.civ;
        const lp = this.lobbyPlayerOf(sp) || {};
        return lp.name && !lp.isBot ? `${lp.name} (${civ})` : civ;
    },
    showSummary: function (after) {
        const sum = this.summary;
        if (!sum || typeof S === 'undefined' || !S) return after && after();
        const nm = i => (i === this.playerIndex ? `<b>${TX('du')}</b>` : `<b>${escHtml(this.summaryName(i))}</b>`);
        const city = n => (n === 1 ? TX('eine Stadt') : TX('%s Städte', n));
        const wonder = k => { const w = typeof WONDER_BY_KEY !== 'undefined' && WONDER_BY_KEY[k]; return escHtml(w ? (typeof T === 'function' ? T(w.n) : w.n) : k); };
        const alerts = [];
        for (const l of sum.lost) alerts.push(l.by === -1 ? `⚔ ${TX('Du hast %s verloren.', city(l.n))}` : `⚔ ${TX('%s hat dir %s abgenommen.', nm(l.by), city(l.n))}`);
        for (const g of sum.gained) alerts.push(`🏰 ${TX('Du hast %s von %s erobert.', city(g.n), nm(g.from))}`);
        for (const p of sum.players) if (p.out) alerts.push(`☠ ${TX('%s ist ausgeschieden.', nm(p.pi))}`);
        for (const w of sum.wonders) alerts.push(`🏛 ${TX('%s baut %s.', nm(w.pi), wonder(w.k))}`);
        const diff = d => (d > 0 ? `<span class="mp-sum-up">+${d}</span>` : d < 0 ? `<span class="mp-sum-down">−${-d}</span>` : '');
        const score = i => { try { return victoryScore(S, i).total; } catch (_) { return '–'; } };
        const rows = sum.players.map(p => {
            const sp = S.players[p.pi];
            const cities = S.cities.filter(c => c.owner === p.pi).length;
            const techs = Object.keys(sp.techs || {}).filter(k => sp.techs[k]).length;
            const col = typeof civOf === 'function' ? civOf(sp).color : '#999';
            return `<tr${p.pi === this.playerIndex ? ' class="mp-sum-me"' : ''}>
                <td><span class="mp-pl-dot" style="display:inline-block;vertical-align:middle;background:${escHtml(col)}"></span> ${p.pi === this.playerIndex ? TX('Du') : escHtml(this.summaryName(p.pi))}</td>
                <td class="mp-sum-num">${score(p.pi)} ${diff(p.ds)}</td><td class="mp-sum-num">${cities} ${diff(p.dc)}</td>
                <td class="mp-sum-num">${techs} ${diff(p.dt)}</td><td class="mp-sum-num">${diff(p.da) || '·'}</td></tr>`;
        }).join('');
        const span = sum.since === sum.round ? TX('Runde %s', sum.round) : TX('Runde %s bis %s', sum.since, sum.round);
        modal(TX('Seit deinem letzten Zug'), `
            <p class="sub">${span}</p>
            ${alerts.length ? `<ul class="mp-sum-alerts">${alerts.map(a => `<li>${a}</li>`).join('')}</ul>` : `<p>${TX('Keine Eroberungen, keine Wunder – die anderen haben ausgebaut.')}</p>`}
            <div style="overflow-x:auto"><table class="tbl mp-sum-table">
              <tr><th>${TX('Reich')}</th><th class="mp-sum-num">${TX('Punkte')}</th><th class="mp-sum-num">${TX('Städte')}</th><th class="mp-sum-num">${TX('Technologien')}</th><th class="mp-sum-num">${TX('Armeen')}</th></tr>
              ${rows}</table></div>
            <details class="mp-sum-log"><summary>${TX('Alle Ereignisse (%s)', sum.log.length)}</summary>
              <div>${typeof logHtml === 'function' ? logHtml(sum.log) : ''}</div></details>
            <label class="row mp-sum-auto"><span>${TX('Bei jedem Zug automatisch zeigen')}</span>
              <input type="checkbox" id="mp-sum-auto" ${this.summaryAuto() ? 'checked' : ''}></label>
            <button class="btn wide primary" id="mp-sum-go">${TX('Weiter')}</button>`);
        $('mp-sum-auto').onchange = e => { try { localStorage.setItem('hochciv.summary.auto', e.target.checked ? '1' : '0'); } catch (_) { /* no storage: only for now */ } };
        // however the popup is closed (button, ✕, outside), the turn goes on
        this._afterSummary = after || null;
        $('mp-sum-go').onclick = () => closeModal();
    },
    drawSummaryButton: function () {
        const btn = $('mp-summary-btn');
        if (btn) btn.hidden = !(this.active && !this.spectator && this.summary && typeof S !== 'undefined' && S && !S.over);
    },

    // ── Turn timer (live games, host setting "Zeit pro Zug") ──────────────────
    /** `turn` from the server: { total, left } in ms (left null: no clock now), or null without a limit. */
    setTurnClock: function (turn) {
        const was = this.turnClock;
        this.turnClock = turn && !this.asyncId ? { total: turn.total, deadline: turn.left == null || turn.paused ? null : Date.now() + turn.left,
            frozen: turn.paused && turn.left != null ? turn.left : null } : null;      // paused: the time left stands still
        // warn once per turn, also when the deadline is corrected by a later update
        if (this.turnClock && was && was.deadline && this.turnClock.deadline) this.turnClock.warned = was.warned;
        if (this.turnClock && !this._clockTimer) this._clockTimer = setInterval(() => this.drawTurnClock(), 250);
        if (!this.turnClock && this._clockTimer) { clearInterval(this._clockTimer); this._clockTimer = null; }
        this.drawTurnClock();
    },
    drawTurnClock: function () {
        const el = $('mp-turn-clock');
        if (!el) return;
        const tc = this.turnClock;
        if (this.active && tc && tc.frozen != null && typeof S !== 'undefined' && S && !S.over) {
            const fs = Math.ceil(tc.frozen / 1000);
            el.hidden = false;
            el.classList.remove('mp-clock-low');
            el.textContent = `⏸ ${Math.floor(fs / 60)}:${String(fs % 60).padStart(2, '0')}`;
            return;
        }
        if (!this.active || !tc || !tc.deadline || typeof S === 'undefined' || !S || S.over) { el.hidden = true; return; }
        const left = Math.max(0, tc.deadline - Date.now());
        const sec = Math.ceil(left / 1000);
        el.hidden = false;
        el.classList.toggle('mp-clock-low', sec <= 30);
        el.textContent = `⏱ ${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
        if (sec <= 30 && sec > 0 && !tc.warned && this.isMyTurn() && tc.total > 30000) {
            tc.warned = true;
            toast(TX('Noch 30 Sekunden für deinen Zug!'));
        }
    },
    /** Banner while the KI plays our seat, with the button to take it back. */
    drawAfkBanner: function () {
        const el = $('mp-afk-banner');
        if (!el) return;
        const running = this.active && typeof S !== 'undefined' && !!S && !S.over;
        const resigned = running && this.hasResigned();
        el.hidden = !(running && (resigned ? !this._resignBannerClosed : this.isAfk()));
        const text = $('mp-afk-text'), btn = $('mp-afk-btn'), x = $('mp-afk-x');
        if (text) text.textContent = resigned ? TX('Du hast aufgegeben – die KI spielt dein Reich zu Ende. Du kannst weiter zuschauen.')
            : TX('Die KI spielt für dich, weil du dreimal nicht gezogen hast.');
        if (btn) btn.hidden = resigned;
        if (x) x.hidden = !resigned;
    },
    reclaimSeat: function () {
        this.socket.emit('turn:reclaim', {}, res => {
            if (res && res.error) return toast(TXS(res));
            MP.lastTurnKey = null;            // if it is our turn right now, it starts for us
            toast(TX('Willkommen zurück – du spielst wieder selbst.'));
        });
    },
};
