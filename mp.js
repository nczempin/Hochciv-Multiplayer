/** Escape text for use inside HTML (names come from other players). */
const escHtml = t => String(t == null ? '' : t).replace(/&/g, '&amp;').replace(/</g, '&lt;')
    .replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

/* Older game versions served at /<version>/ for Rundenspiele started on them (GAME_DIRS in
   engine-adapter.js), and the version of this page. */
const OLD_VERSIONS = ['v112', 'v110', 'v108', 'v107'];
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
    playerIndex: null,      // own index in the game state (live and Rundenspiel)
    joinCode: null,
    password: null,
    lastTurn: null,
    hostIndex: 0,
    players: [],
    gameConfig: {},
    serverUrl: "",
    user: null,
    asyncId: null,          // id of the open asynchronous game ("Rundenspiel"), else null
    lastTurnKey: null,
    WIN_FACTOR: 2,          // the winner's victoryScore is multiplied by this – same as utils/score.js
    TURN_TIMES: [0, 60, 120, 180, 300, 600],    // turn timer choices in seconds (sockets/game.js)
    MAX_RANKED_EMPIRES: 3,                      // ranked games: at most three empires (config.js)
    /** Ranked is possible: the tile map with at most three empires (sockets/game.js, async/logic.js). */
    rankedOk: function (mapKey, total) {
        return (mapKey === 'plaettchen' || mapKey === 'random') && total <= this.MAX_RANKED_EMPIRES;
    },
    turnClock: null,        // live games with a turn timer: { total, deadline (local ms) | null }
    spectator: false,       // watching without a seat (live game or public Rundenspiel)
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
            if (res && res.error) return toast(TXS(res.error));
            this._resignBannerClosed = false;
            toast(TX('Du hast aufgegeben.'));
            this.drawAfkBanner();
        };
        if (this.asyncId) this.socket.emit('async:resign', { id: this.asyncId }, done);
        else this.socket.emit('game:resign', {}, done);
    },
    RESIGN_MMR: 15,                 // utils/resign.js MMR_PENALTY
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
                if (res && res.error) { toast(TXS(res.error)); ASYNC.reload(); }
                if (cb) cb(res);
            });
        } else {
            // The move was already played on the local copy (see ACTIONS below). If the server
            // refuses it, say why and put the board back to the server's state (F30).
            this.socket.emit('action', payload, res => {
                if (res && res.error && payload.type !== 'endTurn') {
                    toast(TXS(res.error));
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

    /** Lobby player (name, account) of a state player – `slot` is the lobby / seat index. */
    lobbyPlayerOf: function (sp) {
        const list = this.players || [];
        return list.find(p => p.index === sp.slot) || list.find(p => p.civ === sp.civ) || null;
    },

    /** KI level for the lobby setting; older lobbies still hold a bot difficulty (see kiLevelFor in engine-adapter.js). */
    kiLevel: function (k) {
        if (KI_LEVELS.some(l => l.k === k)) return k;
        return { siedler: 'leicht', haeuptling: 'leicht', prinz: 'leicht', koenig: 'mittel', david: 'schwer' }[k] || KI_DEFAULT_LEVEL;
    },

    /** How many empires the lobby's map allows (mapLimits in the game's engine.js). */
    lobbyLimits: function () {
        const c = this.gameConfig || {};
        const key = c.mapKey === 'random' ? 'plaettchen' : c.mapKey;
        return typeof mapLimits === 'function' ? mapLimits(key, c.customMap) : { min: 2, max: 4, marathon: key === 'marathon' };
    },
    /** Experimental civs (game v111+): only on free maps, never in Marathon – like the game (civKeysFor) – and not in ranked games. */
    expCivsAvailable: function (mapKey, marathon) {
        return typeof civKeysFor === 'function' && typeof CIV_BY_KEY !== 'undefined'
            && ['random', 'plaettchen', 'eigene'].includes(mapKey) && !marathon;
    },
    /** The civs offered with these settings (Aztecs and Egypt only with wonders). */
    offeredCivs: function (cfg, marathon) {
        cfg = cfg || {};
        if (!cfg.expCivs || cfg.ranked || !this.expCivsAvailable(cfg.mapKey, marathon)) return CIVS;
        return civKeysFor({ exp: true, wo: !!cfg.wonders }).map(k => CIV_BY_KEY[k]).filter(Boolean);
    },
    /** A civ by key, experimental ones included. */
    civByKey: function (k) {
        return (typeof CIV_BY_KEY !== 'undefined' && CIV_BY_KEY[k]) || CIVS.find(c => c.k === k) || null;
    },
    /**
     * Empires in all (T) and KI seats (K) of the lobby. Lobbies from before the extension: 4, or –
     * "Nur Menschen" – exactly the humans. The server checks the same at the start.
     */
    lobbyCounts: function () {
        const c = this.gameConfig || {}, lim = this.lobbyLimits();
        const humans = (this.players || []).length;
        let total = Number.isInteger(c.playerCount) ? c.playerCount : (c.noKi ? humans : Math.max(4, humans));
        total = Math.max(lim.min, Math.min(lim.max, total));
        const ki = Math.max(0, Math.min(total - 1, Number.isInteger(c.kiCount) ? c.kiCount : 0));
        return { total, ki, humans, lim };
    },

    /**
     * Lobby row for the custom map: the host picks one of "Meine Karten" (map editor), a favorite
     * of the map browser (client/maps), a map from the browser or a file; everyone sees its name
     * and size. The server checks the map again (checkCustomMap).
     */
    customMapRow: function (isHost) {
        const cur = this.gameConfig.customMap;
        const info = cur ? `<b>${esc(cur.name)}</b> (${cur.rows.length} × ${cur.rows[0].length})` : `<i>${TX('noch keine gewählt')}</i>`;
        if (!isHost) return `<p class="hint" style="margin:4px 0 8px">${TX('Eigene Karte: %s', info)}</p>`;
        const list = typeof myMaps !== 'undefined' ? myMaps : [];
        const favs = typeof MAPBROWSER !== 'undefined' ? MAPBROWSER.favs : [];
        const opts = list.map(m => `<option value="${esc(m.name)}" ${cur && cur.name === m.name ? 'selected' : ''}>${esc(m.name)}</option>`).join('');
        const favOpts = favs.map(m => `<option value="fav:${esc(m.id)}">★ ${esc(m.name)}${m.author ? ' – ' + esc(m.author) : ''}</option>`).join('');
        return `<label class="row"><span>${TX('Karte wählen')}</span>
              <select id="mp-set-custom" onchange="MP.pickCustomMap(this.value)">
                ${cur && !list.some(m => m.name === cur.name) ? `<option selected>${esc(cur.name)}</option>` : ''}
                ${opts ? `<optgroup label="${esc(TX('Meine Karten'))}">${opts}</optgroup>` : (cur ? '' : `<option value="">${TX('– keine gespeichert –')}</option>`)}
                ${favOpts ? `<optgroup label="${esc(TX('Favoriten'))}">${favOpts}</optgroup>` : ''}
              </select></label>
            <p class="hint" style="margin:4px 0 8px">${TX('Eigene Karte: %s', info)} ·
              ${this.browseLink('MP')}
              <a href="#" onclick="MP.customMapByCode(); return false">${TX('Code eingeben')}</a> ·
              <a href="#" onclick="MP.importCustomMap(); return false">${TX('aus Datei laden')}</a>
              – ${TX('Karten baust du im Karteneditor (Hauptmenü).')}</p>`;
    },
    /** "Karten entdecken" link (map browser, client/maps) – nothing without it. */
    browseLink: function (owner) {
        // the handler is written out (not passed in): the Activity compiles only known handlers (R-04)
        const handler = owner === 'ASYNC' ? 'onclick="ASYNC.browseMaps(); return false"' : 'onclick="MP.browseMaps(); return false"';
        return typeof MAPBROWSER !== 'undefined' ? `<a href="#" ${handler}><b>${TX('Karten entdecken')}</b></a> · ` : '';
    },
    /** A map from the map browser becomes the lobby's map. */
    browseMaps: function () {
        MAPBROWSER.open({ pick: (map, m) => this.setLobbyMap(map, m.author) });
    },
    setLobbyMap: function (map, author) {
        this.socket.emit('lobby:config', { mapKey: 'eigene', customMap: map }, res => {
            if (res && res.error) return toast(TXS(res.error));
            toast(author ? TX('Karte „%s" von %s gewählt.', map.name, author) : TX('Karte „%s" gewählt.', map.name));
        });
    },
    /** A published map (6-character code) becomes the lobby's map. */
    customMapByCode: function () {
        const code = prompt(TX('Kartencode (6 Zeichen):'));
        if (!code) return;
        MAPACCOUNT.account.load(code).then(r => this.setLobbyMap(r.map, r.author)).catch(e => toast(TXS(e.message)));
    },
    pickCustomMap: function (name) {
        if (name.startsWith('fav:')) {
            MAPBROWSER.favMap(name.slice(4)).then(r => this.setLobbyMap(r.map, r.author)).catch(e => { toast(e.message); this.renderLobby(); });
            return;
        }
        const m = typeof myMap === 'function' ? myMap(name) : null;
        if (m) this.socket.emit('lobby:config', { mapKey: 'eigene', customMap: m }, res => { if (res && res.error) toast(TXS(res.error)); });
    },
    importCustomMap: function () {
        importMapFile(m => {
            const r = checkCustomMap(m);
            if (r.error) return;                      // importMapFile already says why
            this.socket.emit('lobby:config', { mapKey: 'eigene', customMap: r.map }, res => { if (res && res.error) toast(TXS(res.error)); });
        });
    },

    /** HTML for a player's name: opens the player profile (client/profile.js) if it has an account. */
    nameLink: function (name, userId) {
        return window.PROFILE ? PROFILE.link(name, userId) : esc(name);
    },

    /** In-game player list (collapsible like the game log): turn, nation, connection, profile. */
    updatePlayerList: function () {
        const box = document.getElementById('mp-players-container');
        const list = document.getElementById('mp-players-content');
        if (!box || !list) return;
        if (!this.active || typeof S === 'undefined' || !S || !S.players) { box.style.display = 'none'; return; }
        box.style.display = '';
        const title = $('mp-players-title');
        if (title) title.textContent = TX('Spieler') + (this.spectatorCount ? ` · 👁 ${this.spectatorCount}` : '');
        // turn order (engine advanceTurn): state order, starting at the start player; out empires are skipped
        const n = S.players.length, first = S.startIdx || 0;
        const order = S.players.map((_, k) => (first + k) % n);
        const pos = {};
        order.filter(i => !S.players[i].dead).forEach((i, k) => { pos[i] = k + 1; });
        list.innerHTML = order.map(i => {
            const sp = S.players[i];
            const lp = this.lobbyPlayerOf(sp) || {};
            const civ = typeof civOf === 'function' ? civOf(sp) : { n: sp.civ, color: '#999' };
            const bot = lp.isBot || sp.kind === 'bot' || sp.kind === 'ki';
            const name = lp.name || civ.n;
            // an absent player's seat (turn timer) is played by the KI, but stays theirs
            const status = lp.resigned ? `<span class="mp-pl-tag off" title="${TX('Hat aufgegeben – die KI spielt das Reich zu Ende')}">${TX('Aufgegeben')}</span>`
                : lp.afk ? `<span class="mp-pl-tag off" title="${TX('Hat dreimal nicht gezogen – die KI spielt den Platz')}">${TX('KI (abwesend)')}</span>`
                : bot ? `<span class="mp-pl-tag">${sp.kind === 'bot' ? TX('Bot') : TX('KI')}</span>`
                : lp.connected === false ? `<span class="mp-pl-tag off" title="${TX('Nicht verbunden')}">${TX('offline')}</span>` : '';
            // a tap on the row: the report on this empire (client/report.js); the name stays the profile
            return `<div class="mp-pl-row${S.cur === i && !S.over ? ' cur' : ''}"${typeof REPORT !== 'undefined' && REPORT.ok() ? ` data-report="${i}" tabindex="0" title="${TX('Bericht über dieses Reich')}"` : ''}>
                <span class="mp-pl-pos" title="${pos[i] ? TX('Zugreihenfolge: %s', pos[i]) : TX('Ausgeschieden')}">${pos[i] || '–'}</span>
                <span class="mp-pl-dot" style="background:${esc(civ.color)}"></span>
                <span class="mp-pl-name">${this.nameLink(name, lp.userId)}${i === this.playerIndex ? ` <small>(${TX('du')})</small>` : ''}</span>
                ${status}
                <span class="mp-pl-civ">${esc(civ.n)}</span>
              </div>`;
        }).join('');
    },

    /** End of game: the engine lists nations – add the players behind them, with profile links. */
    addGameOverPlayers: function () {
        const body = document.getElementById('ov-body');
        if (!body || !S || !S.over || !S.players || document.getElementById('mp-go-players')) return;
        const o = S.over;
        const winners = o.winners || [o.winner];
        // The same points the server stores (utils/score.js): victoryScore for every empire, the
        // winner's is multiplied by WIN_FACTOR. Engines without victoryScore: only the claims are scored.
        const score = pi => {
            if (typeof victoryScore === 'function') { try { return victoryScore(S, pi); } catch (e) { /* below */ } }
            return (o.score || []).find(x => x.pi === pi);
        };
        const rows = S.players.map((sp, i) => {
            const lp = this.lobbyPlayerOf(sp) || {};
            const civ = typeof civOf === 'function' ? civOf(sp) : { n: sp.civ };
            const sc = score(i), won = winners.includes(i);
            return { i, won, name: lp.name || civ.n, userId: lp.userId, bot: lp.isBot, civ: civ.n,
                points: sc ? sc.total * (won ? this.WIN_FACTOR : 1) : null };
        }).filter(r => S.players[r.i].kind !== 'barbar')
            .sort((a, b) => (b.points || 0) - (a.points || 0));
        const scored = rows.some(r => r.points != null);
        const pts = r => r.points == null ? '–'
            : r.won ? `${r.points} <small>(${TX('×%s für den Sieg', this.WIN_FACTOR)})</small>` : r.points;
        const html = `<div id="mp-go-players"><table class="tbl" style="margin:10px 0">
            <tr><th>${TX('Spieler')}</th><th>${TX('Reich')}</th>${scored ? `<th>${TX('Punkte')}</th>` : ''}</tr>
            ${rows.map(r => `<tr${r.won ? ' style="font-weight:700"' : ''}>
                <td>${this.nameLink(r.name, r.userId)}${r.bot ? ` <small>(${TX('Bot')})</small>` : ''}</td>
                <td>${esc(r.civ)}</td>${scored ? `<td>${pts(r)}</td>` : ''}</tr>`).join('')}
            </table></div>`;
        const tip = body.querySelector('.tip');
        if (tip) tip.insertAdjacentHTML('beforebegin', html);
        else body.insertAdjacentHTML('beforeend', html);
    },

    /**
     * End screen of a live game: "Revanche" for the host (back to the lobby with the same group),
     * a note for everyone else. The game's own "Nochmal spielen" would start a local game.
     */
    addRematch: function () {
        const body = document.getElementById('ov-body');
        if (!body || document.getElementById('mp-rematch-box')) return;
        const again = $('go-again');
        if (again) {
            const sub = again.nextElementSibling;
            if (sub && sub.classList.contains('sub')) sub.remove();
            again.remove();
        }
        if (this.asyncId || this.replay) return;
        const box = document.createElement('div');
        box.id = 'mp-rematch-box';
        box.innerHTML = this.lobbyIndex === this.hostIndex
            ? `<button class="btn primary wide" id="mp-rematch" onclick="MP.rematch()">${TX('Revanche')}</button>
               <p class="sub" style="margin:6px 2px 10px;text-align:center">${TX('Alle, die noch verbunden sind, kommen zurück in die Lobby – mit denselben Einstellungen.')}</p>`
            : `<p class="sub" style="margin:6px 2px 10px;text-align:center">${TX('Der Host kann eine Revanche starten – dann geht es für alle zurück in die Lobby.')}</p>`;
        const menu = $('go-menu');
        if (menu) menu.parentNode.insertBefore(box, menu);
        else body.appendChild(box);
    },
    rematch: function () {
        this.socket.emit('session:rematch', {}, res => { if (res && res.error) toast(TXS(res.error)); });
    },
    /** The host started a rematch: leave the finished game for the lobby. Also the way back
     *  when the start failed during the placement or the Marathon draft (data.error, R-09). */
    enterRematch: async function (data) {
        this.lobbyIndex = this.spectator ? null : data.playerIndex;
        this.hostIndex = data.hostIndex;
        this.players = data.players;
        this.gameConfig = data.gameConfig || {};
        this.playerIndex = this.spectator ? -1 : null;
        if (typeof CHAT !== 'undefined') CHAT.setMute(null);     // the word filter's timeout ends with the game
        this.lastStats = null;
        this.lastRecord = null;
        this.lastTurnKey = null;
        this.placementFinished = false;
        this.setTurnClock(null);
        S = null;
        document.body.classList.remove('mp-waiting');
        const pl = $('mp-players-container');
        if (pl) pl.style.display = 'none';
        const confetti = $('confetti');
        if (confetti) confetti.remove();
        closeModal();
        show('screen-menu');
        await this.showLobby();
        this.setMode(this.spectator ? 'watching' : 'waiting');
        toast(data.error ? TXS(data.error) : TX('Revanche! Ihr seid zurück in der Lobby.'));
    },

    /** Lobby code and password in the game's header (spectators: the code only). */
    showCred: function () {
        const box = $('mp-cred-box');
        if (!box) return;
        const code = `<span class="mp-cred-lbl">Code: </span>${escHtml(this.joinCode || '')}`;
        box.innerHTML = this.spectator ? `👁 ${escHtml(TX('Zuschauer'))} · ${code}`
            : `${code} · PW ${escHtml(this.password || '')}`;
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
                toast(TXS((data && data.error) || 'Fehler beim Spielstart.'));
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
                            if (res && res.error) window.toast(TXS(res.error));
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
                S.over = MP.translateOver(winData);
                gameOver();
            });
        });
    },

    syncTurnBlocker: function () {
        MP.drawAfkBanner();
        MP.drawSummaryButton();
        // Rundenspiele: our turn just ended → which other games wait for us (F20)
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

    // ── "Next game" (F20): the other Rundenspiele that wait for us ───────────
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
        el.title = n === 1 ? TX('Ein anderes Rundenspiel wartet auf deinen Zug.') : TX('%s andere Rundenspiele warten auf deinen Zug.', n);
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
        $('mp-sum-auto').onchange = e => { try { localStorage.setItem('hochciv.summary.auto', e.target.checked ? '1' : '0'); } catch (_) { } };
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
            if (res && res.error) return toast(TXS(res.error));
            MP.lastTurnKey = null;            // if it is our turn right now, it starts for us
            toast(TX('Willkommen zurück – du spielst wieder selbst.'));
        });
    },



    renderMainMenuAuth: async function () {
        await this.fetchUser();
        this.drawMainMenuAuth();
        if (this.renderLobby) this.renderLobby();
    },

    drawMainMenuAuth: function () {
        const authContainer = $('mp-main-auth-container');
        if (!authContainer) return;

        // styles: .mp-auth (DOMContentLoaded below), phones: client/mobile/mobile.css
        if (this.user) {
            authContainer.innerHTML = `
                <div class="mp-auth">
                    <span>${TX('Eingeloggt als %s (%s MMR, %s Spiele)', `<b>${escHtml(this.user.username)}</b>`, escHtml(this.user.mmr), escHtml(this.user.gamesPlayed))}</span>
                    <button class="btn small" onclick="MP.showAccountModal()">${TX('Mein Konto')}</button>
                    ${['admin', 'superadmin', 'reviewadmin'].includes(this.user.role)      // only admins (the page checks it again)
                        ? `<button class="btn small" id="mp-admin-btn" onclick="location.href='/client/admin.html'">${TX('Admin')}</button>` : ''}
                    <button class="btn small ghost" onclick="MP.logout()">${TX('Abmelden')}</button>
                </div>
            `;
        } else {
            authContainer.innerHTML = `
                <div class="mp-auth">
                    <span>${TX('Gast')} <span class="mp-auth-soft">(${TX('Ranked gesperrt')})</span></span>
                    <button class="btn small primary" onclick="MP.showAuthModal()">${TX('Anmelden')}</button>
                </div>
            `;
        }
    },

    /** The login dialog; `mfa`: only the second factor is missing (a new Google/Discord link, ?oauth=mfa). */
    showAuthModal: function (mfa) {
        if (typeof modal === 'function') {
            modal(TX('Anmelden'), `<iframe id="mp-auth-frame" src="/client/index.html?modal=true${mfa ? '&mfa=1' : ''}" style="display:block; width:100%; height:520px; border:none; background:transparent;"></iframe>`);
            // The frame is as tall as its form (same origin), so the dialog scrolls, not a box
            // inside it; switching tabs or showing an error resizes it.
            const frame = document.getElementById('mp-auth-frame');
            frame.addEventListener('load', () => {
                try {
                    const doc = frame.contentDocument, fit = () => {
                        const box = doc.querySelector('.portal-container') || doc.body;
                        frame.style.height = Math.ceil(box.getBoundingClientRect().height) + 'px';
                    };
                    fit();
                    if (typeof ResizeObserver === 'function') new ResizeObserver(fit).observe(doc.querySelector('.portal-container') || doc.body);
                } catch (e) { frame.style.height = '75vh'; }
            });
        }
    },

    /** The account page (client/account.html) – a page of its own; `section` e.g. 'history'. */
    showAccountModal: function (section) {
        location.href = '/client/account.html' + (section ? '#' + section : '');
    },

    logout: async function () {
        try {
            await fetch('/api/auth/logout', { method: 'POST' });
            sessionStorage.removeItem('hochciv_guest');
            window.location.reload();
        } catch (e) {
            console.error('Logout failed', e);
        }
    },

    /**
     * The multiplayer menu: live games and Rundenspiele in one place, in two tabs – "Laufend"
     * (your Rundenspiele, public games to watch) and "Offen" (lobbies and Rundenspiele with a free
     * seat, invitations, join by code). Hosting goes straight into the lobby. Later modes of the
     * same dialog: 'waiting' (own lobby), 'watching' (lobby as a spectator).
     */
    showLobby: async function (tab) {
        await this.fetchUser();
        let mode = 'menu';
        if (tab) this.hubTab = tab;
        const render = () => {
            if (this._publicListTimer) clearInterval(this._publicListTimer);
            let h = '';

            if (mode === 'menu') {
                const name = (this.user && this.user.username) || localStorage.getItem('mp-name') || TX('Spieler');
                const tabBtn = (k, label) => `<button type="button" class="mph-tab" data-tab="${k}" onclick="MP.hubShow('${k}')">${label} <span class="mph-count" id="mph-count-${k}"></span></button>`;
                // a new game: title as the button's own text (tests click 'text=…'), one line below
                // (handler: the whole onclick="…" attribute – the Activity compiles only known handlers, R-04)
                const newGame = (cls, handler, title, desc, attrs) =>
                    `<button class="btn mph-mode ${cls}" ${handler} ${attrs || ''}>${title}<small>${desc}</small></button>`;
                h = `<div class="mph">
          <label class="mph-name"><span>${TX('Dein Name')}</span><input type="text" id="mp-n" value="${escHtml(name)}" maxlength="24" autocomplete="nickname"></label>
          <div class="mph-new">
            ${newGame('primary', 'onclick="MP.host()"', TX('Live-Spiel hosten'), TX('Alle spielen gleichzeitig.'))}
            ${newGame('mph-async', 'onclick="ASYNC.newGame()"', TX('Neues Rundenspiel'), this.user ? TX('Nacheinander ziehen, wann es dir passt.') : TX('Nur mit Anmeldung.'))}
            ${typeof MATCH !== 'undefined' ? `<div class="mph-ranked">
              ${newGame('', 'onclick="MATCH.start()"', '🔥 ' + TX('Gewertetes Spiel suchen'), this.user ? TX('Gegner mit ähnlicher MMR, gewertet.') : TX('Nur mit Anmeldung.'),
                    this.user ? '' : `disabled title="${escHtml(TX('Für gewertete Spiele musst du angemeldet sein.'))}"`)}
              ${this.user ? `<label class="mph-bots"><input type="checkbox" id="mpm-allow-bots" onchange="MATCH.allowBots()" ${MATCH.allowBots() ? 'checked' : ''}> 🤖 ${TX('Spieler-Bots in der Suche zulassen')}</label>` : ''}
              ${typeof RANKING !== 'undefined' ? `<a href="#" class="mph-rank-link" onclick="RANKING.open(null); return false">🏆 ${TX('Rangliste und Saison')}</a>` : ''}
            </div>` : ''}
          </div>
          <div class="mph-more">
            ${typeof MAPBROWSER !== 'undefined' ? newGame('mph-maps', 'onclick="MAPBROWSER.open()"', '🗺 ' + TX('Karten entdecken'), TX('Karten anderer Spieler ansehen, favorisieren und spielen.')) : ''}
            ${typeof CHALLENGE !== 'undefined' ? newGame('mph-challenge', 'onclick="CHALLENGE.open()"', '📅 ' + TX('Wochen-Challenge'), CHALLENGE.hubText()) : ''}
          </div>
          ${typeof ALERTS !== 'undefined' ? ALERTS.checkboxHtml(TX('Töne bei deinem Zug, neuen Mitspielern, Spielstart und Nachrichten')) : ''}
          <div class="mph-tabs" id="mph-tabs">${tabBtn('running', TX('Laufende Spiele'))}${tabBtn('open', TX('Offene Spiele'))}${typeof FRIENDS !== 'undefined' ? tabBtn('friends', '👥 ' + TX('Freunde')) : ''}</div>
          <div class="mph-panes">
          <div class="mph-pane" data-pane="running">
            <div id="mph-running"><p class="sub mph-empty">${TX('Lade...')}</p></div>
          </div>
          <div class="mph-pane" data-pane="open">
            <div class="mph-codebox">
              <div class="mph-code">
                <input type="text" id="mp-c" placeholder="${escHtml(TX('Code'))}" maxlength="8" autocomplete="off">
                <input type="number" id="mp-p" placeholder="${escHtml(TX('Passwort'))}" autocomplete="off">
                <button class="btn small primary" onclick="MP.hubJoinCode()">${TX('Beitreten')}</button>
                <button class="btn small ghost" onclick="MP.watch($('mp-c').value.trim(), $('mp-p').value.trim(), $('mp-n').value.trim())">${TX('Zuschauen')}</button>
              </div>
              <p class="sub mph-codehint">${TX('Live-Spiel: Code und Passwort. Rundenspiel: nur der Code.')}</p>
            </div>
            ${this.filterHtml()}
            <div id="mph-open"><p class="sub mph-empty">${TX('Lade...')}</p></div>
          </div>
          ${typeof FRIENDS !== 'undefined' ? `<div class="mph-pane" data-pane="friends"><div id="mph-friends"><p class="sub mph-empty">${TX('Lade...')}</p></div></div>` : ''}
          </div>
        </div>`;
                modal(TX('Multiplayer'), h);
                $('overlay').classList.add('wide');
                this.hubShow(this.hubTab || 'open', true);
                // the lists of the last visit right away, fresh ones follow – no "Lade..." flash
                if (this._hubLast) this.hubDraw(...this._hubLast);
                this.hubLoad();
                this._publicListTimer = setInterval(() => this.hubLoad(), 8000);
                return;
            } else if (mode === 'watching') {
                // spectator of a live game that has not started yet
                h = `
          <h3>${TX('Du schaust zu')} <span class="sub" style="float:right">${TX('Code')}: <b>${escHtml(this.joinCode)}</b></span></h3>
          <p>${TX('Das Spiel beginnt, sobald der Host es startet – du siehst es dann von Anfang an.')}</p>
          <table style="width:100%; text-align:left; border-collapse:collapse; margin-bottom:15px;">
            ${this.players.map(p => `<tr><td><b>${escHtml(p.name)}</b> ${p.index === this.hostIndex ? `(${TX('Host')})` : ''}</td><td>${p.connected ? TX('Verbunden') : TX('Wartet')}</td></tr>`).join('')}
          </table>
          <button class="btn wide ghost" onclick="location.reload()">${TX('Zuschauen beenden')}</button>
        `;
            } else if (mode === 'waiting' && this.civDraft) {
                return this.drawCivDraft();          // F34: the nation draft runs – the lobby is closed
            } else if (mode === 'waiting') {
                const isHost = this.lobbyIndex === this.hostIndex;
                const cnt = this.lobbyCounts();
                // F34: nation mode and turn order – with anything but "Standard" nobody picks a nation here
                const modes = this.lobbyModes();
                const randomAll = modes.civMode !== 'fixed';
                const dealtLabel = { random: TX('Zufall (für alle)'), draft: TX('Draft vor dem Start'), randomDraft: TX('Zufallsdraft vor dem Start') }[modes.civMode];
                // Marathon (v83): abilities are drafted before the first turn – no choice here
                const isMarathon = this.lobbyLimits().marathon;
                let trs = this.players.map(p => {
                    const isMe = p.index === this.lobbyIndex;
                    const isPlayerHost = p.index === this.hostIndex;
                    const civOpts = randomAll ? `<option value="random" selected>${dealtLabel}</option>`
                        : '<option value="random" ' + (p.civ === 'random' ? 'selected' : '') + '>' + TX('Zufall') + '</option>' + MP.offeredCivs(this.gameConfig, this.lobbyLimits().marathon).map(c => `<option value="${c.k}" ${p.civ === c.k ? 'selected' : ''}>${c.n}</option>`).join('');
                    const civDef = MP.civByKey(p.civ || 'griechenland');
                    let abOpts = '';
                    if (p.civ === 'random') {
                        abOpts = `<option value="random" selected>${TX('Zufall')}</option>`;
                    } else if (civDef) {
                        abOpts = '<option value="random" ' + (p.ability === 'random' ? 'selected' : '') + '>' + TX('Zufall') + '</option>' + civDef.abilities.map(a => `<option value="${a.k}" ${p.ability === a.k ? 'selected' : ''}>${a.n}</option>`).join('');
                    }

                    return `
                    <tr>
                        <td><b>${escHtml(p.name)}</b> ${p.botAccount ? this.botBadge() : ''} ${isPlayerHost ? `(${TX('Host')})` : ''} ${p.mmr ? `<span style="font-size:11px; opacity:0.6">[${escHtml(p.mmr)} MMR]</span>` : ''}</td>
                        <td style="padding: 4px;">
                            <select onchange="MP.updateLobbyPlayer()" id="mp-p-civ-${p.index}" ${isMe && !randomAll ? '' : 'disabled'} style="${isMe ? '' : 'opacity: 0.5; filter: grayscale(100%);'}">${civOpts}</select>
                            <br/>
                            <select onchange="MP.updateLobbyPlayer()" id="mp-p-ab-${p.index}" ${isMe && !randomAll ? '' : 'disabled'} style="margin-top: 4px; font-size: 13px; ${isMarathon || randomAll ? 'display:none;' : ''} ${isMe ? '' : 'opacity: 0.5; filter: grayscale(100%);'}">${abOpts}</select>
                            ${isMarathon ? `<small style="display:block; margin-top:4px; font-size:11px; opacity:0.7">${TX('Fähigkeiten: Draft vor dem ersten Zug')}</small>` : ''}
                            ${modes.turnOrder === 'pick' ? this.positionSelect(p, isMe, cnt.total) : ''}
                        </td>
                        <td>${this.readyCell(p, isMe, isPlayerHost)}</td>
                        <td style="text-align:right">${isHost && !isMe ? `<button class="btn small error" onclick="MP.kickPlayer(${p.index})">${TX('Kick')}</button>` : ''}</td>
                    </tr>
                `}).join('');

                h = `
          <h3>${TX('Lobby')} <span class="sub" style="float:right">${TX('Code')}: <b>${this.joinCode}</b> · ${TX('Passwort')}: <b>${this.password}</b></span></h3>
          <div class="mp-invite-bar"><button class="btn small" id="mp-invite-btn" onclick="MP.shareInvite(MP.joinCode, MP.password)">🔗 ${TX('Einladungslink teilen')}</button>
            ${typeof FRIENDS !== 'undefined' ? FRIENDS.lobbyButton() : ''}
            <span class="sub">${TX('Wer den Link öffnet, kommt direkt in diese Lobby.')}</span></div>
          ${typeof FRIENDS !== 'undefined' ? FRIENDS.lobbyPanel() : ''}
          <table style="width:100%; text-align:left; border-collapse:collapse; margin-bottom:15px;">
            <tr style="border-bottom:1px solid #ccc;opacity:0.7"><th>${TX('Spieler')}</th><th>${TX('Ziv')}</th><th>${TX('Status')}</th><th></th></tr>
            ${trs}
          </table>

          <h4>${TX('Spieleinstellungen')}</h4>
          ${isHost && typeof PRESETS !== 'undefined' ? PRESETS.rowHtml('live') : ''}
          <div class="mp-settings" style="pointer-events:${isHost ? 'all' : 'none'}; opacity:${isHost ? 1 : 0.4}; filter:${isHost ? 'none' : 'grayscale(100%)'}">
              <label class="row"><span>${TX('Karte')}</span>
                <select id="mp-set-map" onchange="MP.updateLobbyConfig()">
                  <option value="random" ${this.gameConfig.mapKey === 'random' ? 'selected' : ''}>${TX('Plättchenkarte (2–8 Reiche)')}</option>
                  ${typeof marathonMap === 'function' ? `<option value="marathon" ${isMarathon ? 'selected' : ''}>${TX('Marathon (24 × 36)')}</option>` : ''}
                  ${typeof checkCustomMap === 'function' ? `<option value="eigene" ${this.gameConfig.mapKey === 'eigene' ? 'selected' : ''}>${TX('Eigene Karte')}</option>` : ''}
                </select>
              </label>
              ${this.gameConfig.mapKey === 'eigene' ? this.customMapRow(isHost)
                    : isHost && typeof MAPBROWSER !== 'undefined' ? `<p class="hint" style="margin:4px 0 8px">${TX('Oder eine Karte anderer Spieler:')} ${this.browseLink('MP').replace(/ · $/, '')}</p>` : ''}
              ${isMarathon ? `<p class="hint" style="margin:4px 0 8px">${TX('Marathon: vier Reiche auf einer neuen Zufallskarte, Technologien kosten je Zeitalter das Zwei- bis Fünffache. Vor dem ersten Zug sehen alle Karte und Starttechnologien und draften je zwei Fähigkeiten (Schlangenreihenfolge, auch fremde). Bots draften nicht.')}</p>` : ''}
              <label class="row"><span>${TX('Mit Ereignissen')}</span>
                <input type="checkbox" id="mp-set-events" onchange="MP.updateLobbyConfig()" ${this.gameConfig.events ? 'checked' : ''}>
              </label>
              ${this.gameConfig.events ? `
              <label class="row"><span>${TX('Ereignisstärke')}</span>
                <select id="mp-set-evmode" onchange="MP.updateLobbyConfig()">
                  <option value="hard" ${this.gameConfig.eventMode === 'hard' ? 'selected' : ''}>${TX('Hart (jede Runde)')}</option>
                  <option value="easy" ${this.gameConfig.eventMode === 'easy' ? 'selected' : ''}>${TX('Leicht (selten)')}</option>
                </select>
              </label>` : ''}
              <label class="row"><span>${TX('Mit Weltwundern')}</span>
                <input type="checkbox" id="mp-set-wonders" onchange="MP.updateLobbyConfig()" ${this.gameConfig.wonders ? 'checked' : ''}>
              </label>
              ${MP.expCivsAvailable(this.gameConfig.mapKey, this.lobbyLimits().marathon) && !this.gameConfig.ranked ? `<label class="row"><span>${TX('Experimentelle Zivilisationen')}</span>
                <input type="checkbox" id="mp-set-expciv" onchange="MP.updateLobbyConfig()" ${this.gameConfig.expCivs ? 'checked' : ''}>
              </label>` : ''}
              <label class="row"><span>${TX('Reiche insgesamt')}</span>
                <select id="mp-set-total" onchange="MP.updateLobbyConfig()">
                  ${Array.from({ length: cnt.lim.max - cnt.lim.min + 1 }, (_, i) => cnt.lim.min + i).map(k => `<option value="${k}" ${k === cnt.total ? 'selected' : ''}>${k}${k === 2 ? ` (${TX('1 gegen 1')})` : ''}</option>`).join('')}
                </select>
              </label>
              <label class="row"><span>${TX('davon KI (feste Plätze)')}</span>
                <select id="mp-set-ki" onchange="MP.updateLobbyConfig()">
                  ${Array.from({ length: cnt.total }, (_, k) => `<option value="${k}" ${k === cnt.ki ? 'selected' : ''}>${k}</option>`).join('')}
                </select>
              </label>
              <p class="hint" style="margin:4px 0 8px">${cnt.humans > cnt.total - cnt.ki
                ? '⚠ ' + TX('%s Spieler in der Lobby – Platz ist für %s Menschen.', cnt.humans, cnt.total - cnt.ki)
                : TX('Bis zu %s Menschen.', cnt.total - cnt.ki) + ' ' + (cnt.total - cnt.humans > 1 ? TX('Beim Start spielt die KI %s Reiche.', cnt.total - cnt.humans)
                    : cnt.total - cnt.humans === 1 ? TX('Beim Start spielt die KI 1 Reich.') : TX('Ohne KI.'))}</p>
              <label class="row"><span>${TX('Nationen')}</span>
                <select id="mp-set-civmode" onchange="MP.updateLobbyConfig()">
                  ${[['fixed', TX('Jeder wählt')], ['random', TX('Zufall für alle')], ['draft', TX('Draft')], ['randomDraft', TX('Zufallsdraft')]]
                    .map(([k, n]) => `<option value="${k}" ${modes.civMode === k ? 'selected' : ''}>${n}</option>`).join('')}
                </select>
              </label>
              <label class="row"><span>${TX('Zugreihenfolge')}</span>
                <select id="mp-set-order" onchange="MP.updateLobbyConfig()">
                  ${this.turnOrderOptions(modes).map(([k, n]) => `<option value="${k}" ${modes.turnOrder === k ? 'selected' : ''}>${n}</option>`).join('')}
                </select>
              </label>
              <p class="hint" style="margin:4px 0 8px">${this.modesHint(modes)}</p>
              <label class="row"${cnt.total - cnt.humans > 0 ? '' : ' hidden'}><span>${TX('KI-Stufe')}</span>
                <select id="mp-set-diff" onchange="MP.updateLobbyConfig()">
                  ${KI_LEVELS.map(d => `<option value="${d.k}" ${this.kiLevel(this.gameConfig.difficulty) === d.k ? 'selected' : ''}>${d.n}</option>`).join('')}
                </select>
              </label>
              <label class="row"><span>${TX('Zeit pro Zug')}</span>
                <select id="mp-set-turntime" onchange="MP.updateLobbyConfig()">
                  ${this.TURN_TIMES.map(s => `<option value="${s}" ${(this.gameConfig.turnTime || 0) === s ? 'selected' : ''}>${s ? TX('%s Min.', s / 60) : TX('Unbegrenzt')}</option>`).join('')}
                </select>
              </label>
              ${this.gameConfig.turnTime ? `<p class="hint" style="margin:4px 0 8px">${TX('Ist die Zeit um, endet der Zug so, wie er ist – die KI ändert nichts. Nur wer nicht verbunden ist, dessen Zug spielt die KI. Nach drei verpassten Zügen in Folge spielt sie den Platz weiter, bis der Spieler zurück ist.')}</p>` : ''}
              ${this.playerBotRows(cnt.total - cnt.ki)}
              <label class="row"><span>${TX('Öffentlich')} <small style="font-size:10px;color:#777">(${TX('in der Liste offener Spiele')})</small></span>
                <input type="checkbox" id="mp-set-public" onchange="MP.updateLobbyConfig()" ${this.gameConfig.isPublic ? 'checked' : ''}>
              </label>
              <label class="row" style="margin-top:10px; border-top:1px solid #ddd; padding-top:10px;">
                <span><b>🔥 ${TX('Gewertetes Spiel')}</b> <br><small style="font-size:10px;color:#777">(${TX('Plättchenkarte, 2–3 Reiche, min 2 H-Spieler, KI auf schwer')})</small></span>
                <input type="checkbox" id="mp-set-ranked" onchange="MP.updateLobbyConfig()" ${this.gameConfig.ranked && this.rankedOk(this.gameConfig.mapKey, cnt.total) ? 'checked' : ''} ${!this.user || !this.rankedOk(this.gameConfig.mapKey, cnt.total) ? 'disabled' : ''}>
              </label>
          </div>

          ${isHost ? `<button class="btn wide primary" id="mp-start-btn" onclick="MP.startClick()">${TX('Spiel starten')}${this.readyCount().of ? ` <small>(${TX('%s/%s bereit', this.readyCount().ready, this.readyCount().of)})</small>` : ''}</button>`
                : `<p class="sub mp-ready-hint">${this.readyHint()}</p>`}
        `;
            }
            modal(TX('Multiplayer'), h);
        };
        this.setMode = (m) => {
            // the former sub-menus are parts of the menu now
            if (m === 'host' || m === 'join' || m === 'public-list') { this.hubTab = m === 'host' ? this.hubTab : 'open'; m = 'menu'; }
            mode = m; render();
        };
        this.renderLobby = render; // Export render method to dynamically update when lobby state changes
        render();
    },

    /** Menu: show one of the tabs ('running' | 'open'); `auto` = not picked by the player. */
    hubShow: function (tab, auto) {
        this.hubTab = tab;
        if (!auto) this.hubPicked = true;
        document.querySelectorAll('.mph-tab').forEach(b => b.classList.toggle('on', b.dataset.tab === tab));
        // the other tab stays laid out, only invisible – the dialog keeps the taller tab's height
        document.querySelectorAll('.mph-pane').forEach(p => {
            const off = p.dataset.pane !== tab;
            p.classList.toggle('off', off);
            p.inert = off;
        });
    },

    /** Menu: load public live games and (logged in) the Rundenspiele, then draw both tabs. */
    hubLoad: async function () {
        if (!$('mph-tabs')) { clearInterval(this._publicListTimer); return; }
        const [live, rs] = await Promise.all([
            fetch(`${this.serverUrl}/api/public-sessions`).then(r => r.json()).catch(() => null),
            this.user ? ASYNC.api('').catch(() => null) : Promise.resolve(null),
        ]);
        if (!$('mph-tabs')) return;
        if (rs) ASYNC.data = rs;
        this._hubLast = [live, rs];
        this.hubDraw(live, rs);
        // friends: every third refresh (the list asks for the recent games too)
        if (typeof FRIENDS !== 'undefined') {
            this._hubFriendsN = (this._hubFriendsN || 0) + 1;
            if (this._hubFriendsN % 3 === 1 || this.hubTab === 'friends') FRIENDS.load(); else FRIENDS.drawHub();
        }
    },

    hubDraw: function (live, rs) {
        const section = (title, rows, empty, cls) => `<div class="${cls || ''}"><h4 class="mpa-h">${title}</h4>` +
            (rows.length ? rows.join('') : `<p class="sub mph-empty">${empty}</p>`) + '</div>';
        const loginBox = `<div class="mph-async mph-login"><p class="sub">${TX('Rundenspiele gibt es nur mit Anmeldung.')}</p>
            <button class="btn small" onclick="MP.showAuthModal()">${TX('Anmelden')}</button></div>`;
        const liveErr = live ? '' : `<p class="sub error">${TX('Fehler beim Laden.')}</p>`;
        live = live || [];
        const lobbies = live.filter(l => !l.status || l.status === 'lobby');
        const liveRunning = live.filter(l => l.status && l.status !== 'lobby');

        // Laufend: own Rundenspiele, then public games to watch
        let run = '', mine = 0, turn = [];
        if (rs) {
            const active = rs.mine.filter(g => ['setup', 'civdraft', 'placement', 'draft', 'playing'].includes(g.status) && !g.replaced);
            turn = active.filter(g => g.yourTurn);
            const waiting = active.filter(g => !g.yourTurn);
            const takenOver = rs.mine.filter(g => !active.includes(g));
            const ended = rs.ended || [];             // ended, not opened since: one last click (async/service.js)
            mine = active.length + ended.length;
            if (ended.length) run += section(TX('Beendet – wer hat gewonnen?'), ended.map(g => ASYNC.row(g)), '', 'mph-async mph-ended');
            run += `<p class="sub mph-async">${TX('Gespielt wird nacheinander, ohne dass die anderen online sein müssen. Wer %s Tage nicht zieht, wird von der KI ersetzt (gewertet: −15 MMR).', rs.timeoutDays)}</p>`
                // nothing running: one empty box instead of two
                + (active.length ? section(TX('Du bist am Zug'), turn.map(g => ASYNC.row(g)), TX('Gerade nirgends.'), 'mph-async')
                    + section(TX('Warten auf andere'), waiting.map(g => ASYNC.row(g)), TX('Keine.'), 'mph-async')
                    : section(TX('Rundenspiele'), [], TX('Keine laufenden Rundenspiele.'), 'mph-async'))
                + (takenOver.length ? section(TX('Von der KI übernommen'), takenOver.slice(0, 15).map(g => ASYNC.row(g)), '', 'mph-async') : '');
        } else if (!this.user) run += loginBox;
        const watch = liveRunning.map(l => this.liveRow(l)).concat((rs && rs.watch || []).map(g => ASYNC.row(g)));
        run += liveErr + section(TX('Zuschauen'), watch, TX('Gerade läuft kein öffentliches Spiel.'));
        if (rs) run += `<div class="mph-async">
            <p class="sub">${TX('Beendete Rundenspiele findest du in deiner %s.', `<a href="/client/account.html#history">${TX('Spielhistorie')}</a>`)}</p>
            <label class="row mpa-notify"><span>${TX('E-Mail, wenn ich am Zug bin')}</span>
              <input type="checkbox" ${rs.notifyEmail ? 'checked' : ''} onchange="ASYNC.setNotify(this.checked)"></label>
            ${/HochcivApp\//.test(navigator.userAgent) ? `<label class="row"><span>${TX('Push-Nachricht, wenn ich am Zug bin')}</span>
              <input type="checkbox" ${rs.notifyPush ? 'checked' : ''} onchange="ASYNC.setPush(this.checked)"></label>` : ''}
            ${rs.discord ? `<label class="row"><span>${TX('Discord-Nachricht, wenn ich am Zug bin')}</span>
              <input type="checkbox" id="mpa-notify-discord" ${rs.notifyDiscord ? 'checked' : ''} onchange="ASYNC.setDiscord(this.checked)"></label>
              <p class="sub" id="mpa-discord-hint" hidden></p>` : ''}</div>`;

        // Offen: invitations, lobbies and Rundenspiele with a free seat – the last two through the
        // filters (invitations always show)
        const invites = rs ? rs.invites : [], allRs = rs ? rs.open : [];
        const f = this.filterValues(), on = this.filterCount(f);
        const shownLobbies = lobbies.filter(l => this.filterMatch(this.lobbyTraits(l, true), f));
        const openRs = allRs.filter(g => this.filterMatch(this.lobbyTraits(g, false), f));
        const noMatch = `${TX('Nichts passt zu deinen Filtern.')} <a href="#" onclick="MP.filterReset();return false">${TX('Filter zurücksetzen')}</a>`;
        const showLive = f.kind !== 'async', showRs = f.kind !== 'live';
        let open = (invites.length ? section(TX('Einladungen'), invites.map(g => ASYNC.row(g)), '', 'mph-async') : '')
            + (showLive ? liveErr + section(TX('Live-Lobbys'), shownLobbies.map(l => this.liveRow(l)),
                on && lobbies.length ? noMatch : TX('Keine öffentlichen Lobbys gefunden.')) : '')
            + (!showRs ? '' : rs ? section(TX('Rundenspiele'), openRs.map(g => ASYNC.row(g)),
                on && allRs.length ? noMatch : TX('Keine öffentlichen Spiele mit freiem Platz.'), 'mph-async')
                : this.user ? '' : `<h4 class="mpa-h mph-async">${TX('Rundenspiele')}</h4>` + loginBox);
        const shown = (showLive ? shownLobbies.length : 0) + (showRs ? openRs.length : 0);
        const res = $('mph-f-result');
        if (res) res.textContent = on ? TX('%s von %s', shown, lobbies.length + allRs.length) : '';

        // the 8-second refresh only touches the page when something changed (no flicker, focus
        // and hover stay)
        const put = (id, html) => { const el = $(id); if (el && el._html !== html) { el.innerHTML = html; el._html = html; } };
        put('mph-running', run);
        put('mph-open', open);
        const count = (k, n, hot) => { const el = $('mph-count-' + k); if (el) { el.textContent = n || ''; el.classList.toggle('hot', !!hot); } };
        const endedN = rs && rs.ended ? rs.ended.length : 0;
        count('running', turn.length + endedN || mine, turn.length + endedN);
        count('open', shown + invites.length, invites.length);
        // until the player picks a tab: open on "Laufend" when one of their Rundenspiele runs
        if (!this.hubPicked && mine) this.hubShow('running', true);
        ASYNC.badgeCount = turn.length + endedN;
        ASYNC.drawBadge();
    },

    // ── Filters of the open games ──────────────────────────────────────────────
    // Live lobbies and open Rundenspiele through the same filters, one per lobby setting; they
    // stay in localStorage. '' = any.
    FILTER_KEYS: ['kind', 'map', 'empires', 'ki', 'level', 'civs', 'events', 'wonders', 'ranked', 'turn', 'bots'],

    filterDefs: function () {
        const maps = [['plaettchen', TX('Plättchenkarte')]]
            .concat(typeof marathonMap === 'function' ? [['marathon', TX('Marathon')]] : [])
            .concat(typeof checkCustomMap === 'function' ? [['eigene', TX('Eigene Karte')]] : []);
        return {
            kind: [TX('Art'), [['live', TX('Live-Spiele')], ['async', TX('Rundenspiele')]]],
            map: [TX('Karte'), maps],
            empires: [TX('Reiche insgesamt'), [2, 3, 4, 5, 6, 7, 8].map(n => [String(n), String(n)])],
            ki: [TX('KI-Plätze'), [['none', TX('Ohne KI')], ['some', TX('Mit KI')]]],
            level: [TX('KI-Stufe'), KI_LEVELS.map(l => [l.k, l.n])],
            civs: [TX('Nationen'), [['fixed', TX('Feste Nationen')], ['random', TX('Zufallsnationen')], ['draft', TX('Draft')], ['randomDraft', TX('Zufallsdraft')]]],
            events: [TX('Ereignisse'), [['off', TX('Ohne')], ['easy', TX('Leicht (selten)')], ['hard', TX('Hart (jede Runde)')]]],
            wonders: [TX('Weltwunder'), [['on', TX('Mit')], ['off', TX('Ohne')]]],
            ranked: [TX('Gewertet'), [['yes', TX('Gewertet')], ['no', TX('Ungewertet')]]],
            turn: [TX('Zeit pro Zug'), [['free', TX('Unbegrenzt')], ['timed', TX('Mit Zeitlimit')]]],
            bots: [TX('Spieler-Bots'), [['yes', TX('Erlaubt')], ['no', TX('Nicht erlaubt')]]],
        };
    },

    filterValues: function () {
        if (!this._filter) {
            try { this._filter = JSON.parse(localStorage.getItem('mp-open-filter')) || {}; } catch (e) { this._filter = {}; }
            if (typeof this._filter !== 'object' || Array.isArray(this._filter)) this._filter = {};
        }
        return this._filter;
    },

    /** How many filters are on (the search counts too). */
    filterCount: function (f, noSearch) {
        return this.FILTER_KEYS.filter(k => f[k]).length + (f.free ? 1 : 0) + (!noSearch && f.q && f.q.trim() ? 1 : 0);
    },

    filterHtml: function () {
        const f = this.filterValues(), defs = this.filterDefs(), n = this.filterCount(f, true);
        const sel = k => `<label><span>${defs[k][0]}</span><select data-f="${k}" onchange="MP.filterSet(this)" class="${f[k] ? 'set' : ''}">
              <option value="">${TX('Egal')}</option>
              ${defs[k][1].map(([v, label]) => `<option value="${v}" ${f[k] === v ? 'selected' : ''}>${label}</option>`).join('')}</select></label>`;
        return `<div class="mph-filter${this._filterOpen ? ' open' : ''}" id="mph-filter">
              <div class="mph-f-bar">
                <input type="search" id="mph-f-q" data-f="q" value="${escHtml(f.q || '')}" placeholder="${escHtml(TX('Host, Spieler oder Karte suchen'))}" oninput="MP.filterSet(this)" autocomplete="off">
                <button type="button" class="btn small ghost mph-f-toggle" aria-expanded="${!!this._filterOpen}" aria-controls="mph-f-grid" onclick="MP.filterToggle()">${TX('Filter')} <span class="mph-count${n ? ' hot' : ''}" id="mph-f-count">${n || ''}</span></button>
              </div>
              <div class="mph-f-grid" id="mph-f-grid">
                ${this.FILTER_KEYS.map(sel).join('')}
                <label class="mph-f-check"><input type="checkbox" data-f="free" onchange="MP.filterSet(this)" ${f.free ? 'checked' : ''}> ${TX('Nur mit freiem Platz')}</label>
                <div class="mph-f-foot"><span class="sub" id="mph-f-result"></span>
                  <button type="button" class="btn small ghost" onclick="MP.filterReset()">${TX('Zurücksetzen')}</button></div>
              </div>
            </div>`;
    },

    filterToggle: function () {
        this._filterOpen = !this._filterOpen;
        const box = $('mph-filter');
        if (!box) return;
        box.classList.toggle('open', this._filterOpen);
        box.querySelector('.mph-f-toggle').setAttribute('aria-expanded', String(this._filterOpen));
    },

    filterSet: function (el) {
        const f = this.filterValues(), k = el.dataset.f;
        if (el.type === 'checkbox') f[k] = el.checked || undefined;
        else f[k] = el.value || undefined;
        if (el.tagName === 'SELECT') el.classList.toggle('set', !!el.value);
        this.filterSave();
    },

    filterReset: function () {
        this._filter = {};
        const box = $('mph-filter');
        if (box) box.querySelectorAll('[data-f]').forEach(el => {
            if (el.type === 'checkbox') el.checked = false; else el.value = '';
            el.classList.remove('set');
        });
        this.filterSave();
    },

    filterSave: function () {
        const f = this.filterValues();
        Object.keys(f).forEach(k => f[k] === undefined && delete f[k]);
        try { localStorage.setItem('mp-open-filter', JSON.stringify(f)); } catch (e) { /* private mode */ }
        const n = this.filterCount(f, true), c = $('mph-f-count');
        if (c) { c.textContent = n || ''; c.classList.toggle('hot', !!n); }
        if (this._hubLast) this.hubDraw(...this._hubLast);
    },

    /** One shape for a live lobby (/api/public-sessions) and an open Rundenspiel (ASYNC.row's g). */
    lobbyTraits: function (x, live) {
        if (live) return {
            kind: 'live', map: x.mapKey === 'random' ? 'plaettchen' : String(x.mapKey || '0'),
            customMapName: x.customMapName, empires: x.empires || x.maxPlayers, ki: x.kiCount || 0,
            level: this.kiLevel(x.difficulty), civs: this.lobbyModes(x).civMode,
            events: x.events ? x.eventMode === 'easy' ? 'easy' : 'hard' : 'off', wonders: x.wonders ? 'on' : 'off', hexTiles: !!x.hexTiles, expCivs: !!x.expCivs,
            ranked: x.ranked ? 'yes' : 'no', turn: x.turnTime ? 'timed' : 'free', turnTime: x.turnTime || 0,
            bots: x.playerBots ? 'yes' : 'no', free: x.playersCount < x.maxPlayers,
            names: [x.hostName],
        };
        const c = x.config || {};
        const empires = c.playerCount || (c.noKi ? c.humanCount : 4);
        return {
            kind: 'async', map: c.mapKey === 'random' ? 'plaettchen' : String(c.mapKey || '0'),
            customMapName: c.customMapName, empires, ki: Math.max(0, empires - (c.humanCount || empires)),
            level: this.kiLevel(c.difficulty), civs: this.lobbyModes(c).civMode,
            events: c.events ? c.eventMode === 'easy' ? 'easy' : 'hard' : 'off', wonders: c.wonders ? 'on' : 'off', hexTiles: !!c.hexTiles, expCivs: !!c.expCivs,
            // Rundenspiele have days per turn (F19): fewer than 7 count as "with time limit"
            ranked: c.ranked ? 'yes' : 'no', turn: c.turnDays && c.turnDays < 7 ? 'timed' : 'free', turnTime: 0,
            turnDays: c.turnDays && c.turnDays < 7 ? c.turnDays : 0,
            bots: c.playerBots ? 'yes' : 'no', free: !!(x.freeSeats && x.freeSeats.length),
            names: (x.seats || []).map(s => s.name).filter(Boolean),
        };
    },

    filterMatch: function (t, f) {
        for (const k of this.FILTER_KEYS) {
            const v = f[k];
            if (!v) continue;
            if (k === 'ki') { if ((v === 'none') !== (t.ki === 0)) return false; }
            else if (k === 'level') { if (!t.ki || t.level !== v) return false; }   // only games with KI seats have a level
            else if (String(t[k]) !== v) return false;
        }
        if (f.free && !t.free) return false;
        const q = (f.q || '').trim().toLowerCase();
        if (q) {
            const hay = t.names.concat([ASYNC.mapName(t.map, t).replace(/<[^>]*>/g, ''), t.customMapName || '']).join(' ').toLowerCase();
            if (!hay.includes(q)) return false;
        }
        return true;
    },

    /** The settings of an open game in one line (both kinds). */
    traitsHtml: function (t) {
        const lvl = (KI_LEVELS.find(l => l.k === t.level) || {}).n || t.level;
        const parts = [TX('%s Reiche', t.empires) + (t.ki ? ` (${TX('%s KI', t.ki)}, ${lvl})` : ` (${TX('ohne KI')})`),
            { random: TX('Zufallsnationen'), draft: TX('Draft'), randomDraft: TX('Zufallsdraft') }[t.civs] || TX('Feste Nationen')];
        if (t.events !== 'off') parts.push(t.events === 'easy' ? TX('Ereignisse: leicht') : TX('Ereignisse: hart'));
        if (t.wonders === 'on') parts.push(TX('Weltwunder'));
        if (t.hexTiles) parts.push(TX('Experimenteller Plättchenmodus'));
        if (t.expCivs) parts.push(TX('Experimentelle Zivilisationen'));
        if (t.turnTime) parts.push(TX('%s Min. pro Zug', t.turnTime / 60));
        if (t.turnDays) parts.push(t.turnDays === 1 ? TX('1 Tag pro Zug') : TX('%s Tage pro Zug', t.turnDays));
        if (t.ranked === 'yes') parts.push('🔥 ' + TX('Gewertet'));
        return `<div class="mpa-traits">${parts.join(' · ')}</div>`;
    },

    /** Menu: a public live game – lobby to join, or running game to watch. */
    liveRow: function (l) {
        const running = l.status && l.status !== 'lobby';
        const info = running
            ? (l.round ? TX('Läuft · Runde %s', escHtml(l.round)) : TX('Läuft')) + (l.spectators ? ` · 👁 ${escHtml(l.spectators)}` : '')
            : TX('%s/%s Spieler', escHtml(l.playersCount), escHtml(l.maxPlayers)) + (l.playerBots ? ` · 🤖 ${TX('Spieler-Bots erlaubt')}${l.playerBotFilter ? ` (${TX('mit Bot-Filter')})` : ''}` : '');
        const btn = running
            ? `<button class="btn small" data-code="${escHtml(l.joinCode)}" data-pw="${escHtml(l.password)}" onclick="MP.watch(this.dataset.code, this.dataset.pw, ($('mp-n') || {}).value)">${TX('Zuschauen')}</button>`
            : `<button class="btn small primary" data-code="${escHtml(l.joinCode)}" data-pw="${escHtml(l.password)}" onclick="MP.joinPublic(this.dataset.code, this.dataset.pw)">${TX('Beitreten')}</button>`;
        return `<div class="mpa-row"><div class="mpa-title"><span class="mph-kind live">${TX('Live')}</span> <b>${escHtml(l.hostName)}</b> · ${ASYNC.mapName(l.mapKey || '0', l)}</div>
            ${running ? '' : this.traitsHtml(this.lobbyTraits(l, true))}
            <div class="mpa-foot"><span>${info}</span><span>${btn}</span></div></div>`;
    },

    /** Menu: join by code – with a password a live game, without one a Rundenspiel. */
    hubJoinCode: function () {
        if (!$('mp-c').value.trim()) return toast(TX('Bitte einen Code eingeben.'));
        if ($('mp-p').value.trim()) return this.join();
        ASYNC.joinByCode($('mp-c').value);
    },

    /** "🤖 Bot" next to the name of a seat a bot account plays (utils/bots.js). */
    botBadge: function () {
        return `<span class="mp-bot-badge" title="${escHtml(TX('Bot-Konto: ein Programm, das wie ein Spieler spielt'))}">🤖 ${TX('Bot')}</span>`;
    },

    /**
     * Lobby rows for player-bots: allowed or not, and at most how many of the `seats` human seats
     * they may take (sessions.js playerBotPolicy). A bot as host always allows them.
     */
    playerBotRows: function (seats) {
        const host = (this.players || [])[this.hostIndex];
        const hostIsBot = !!(host && host.botAccount);
        const on = hostIsBot || this.gameConfig.playerBots === true;
        const limit = this.gameConfig.playerBotLimit || '';
        const opts = [`<option value="" ${limit ? '' : 'selected'}>${TX('Unbegrenzt')}</option>`]
            .concat(Array.from({ length: Math.max(1, seats) }, (_, i) => i + 1).map(n => `<option value="${n}" ${n === limit ? 'selected' : ''}>${n}</option>`)).join('');
        return `
              <label class="row"><span>🤖 ${TX('Spieler-Bots erlauben')}</span>
                <input type="checkbox" id="mp-set-bots" onchange="MP.updateLobbyConfig()" ${on ? 'checked' : ''} ${hostIsBot ? 'disabled' : ''}>
              </label>
              ${on ? `<label class="row"><span>${TX('Höchstens so viele Spieler-Bots')}</span>
                <select id="mp-set-botlimit" onchange="MP.updateLobbyConfig()">${opts}</select>
              </label>` : ''}
              ${on ? `<p class="hint" style="margin:4px 0 8px">${TX('Spieler-Bots sind Bot-Konten: Programme, die wie Spieler spielen. Sie nehmen freie Plätze für Menschen – wer zuerst kommt –, nie die Plätze der KI.')}</p>` : ''}
              ${on && !hostIsBot ? this.botFilterRows(this.lobbyBotFilterUi()) : ''}`;
    },

    /**
     * The host's bot filter (utils/botfilter.js): every bot except the excluded ones, or only
     * chosen ones – the host's own bots, bot friends, bots from the list. The same controls for the
     * live lobby (gameConfig.playerBotFilter, sent at once) and the Rundenspiel form
     * (ASYNC.form.playerBotFilter, sent with "Erstellen"): `ui` = { id: the element prefix,
     * get(): the filter, set(f) }. The list (GET /api/playerbots) is loaded when it is opened.
     */
    lobbyBotFilterUi: function () {
        return {
            id: 'mp',
            get: () => this.gameConfig.playerBotFilter,
            set: f => {
                if (this.lobbyIndex !== this.hostIndex) return;
                this.socket.emit('lobby:config', { playerBotFilter: f }, res => { if (res && res.error) toast(TXS(res.error)); });
            },
        };
    },

    botFilterOf: function (ui) {
        const f = (ui || this._botFilterUi || this.lobbyBotFilterUi()).get();
        return { only: !!(f && f.only), own: !!(f && f.own), friends: !!(f && f.friends), allow: (f && f.allow) || [], block: (f && f.block) || [] };
    },

    botFilterRows: function (ui) {
        ui = this._botFilterUi = ui || this.lobbyBotFilterUi();
        const id = ui.id, f = this.botFilterOf(ui);
        const summary = [f.only ? TX('%s zugelassen', f.allow.length) : null, f.block.length ? TX('%s ausgeschlossen', f.block.length) : null].filter(Boolean).join(' · ');
        // stopPropagation: the Rundenspiel form re-reads itself on every change (ASYNC.readForm)
        return `<div id="${id}-botfilter-wrap">
              <label class="row"><span>${TX('Welche Spieler-Bots')}</span>
                <select id="${id}-set-botwho" onchange="event.stopPropagation(); MP.setBotFilter({ only: this.value === 'only' })">
                  <option value="all" ${f.only ? '' : 'selected'}>${TX('Alle außer ausgeschlossenen')}</option>
                  <option value="only" ${f.only ? 'selected' : ''}>${TX('Nur ausgewählte')}</option>
                </select>
              </label>
              ${f.only && this.user ? `
              <label class="row"><span>${TX('Meine eigenen Bots')}</span>
                <input type="checkbox" id="${id}-set-botown" onchange="event.stopPropagation(); MP.setBotFilter({ own: this.checked })" ${f.own ? 'checked' : ''}>
              </label>
              <label class="row"><span>${TX('Bots, mit denen ich befreundet bin')}</span>
                <input type="checkbox" id="${id}-set-botfriends" onchange="event.stopPropagation(); MP.setBotFilter({ friends: this.checked })" ${f.friends ? 'checked' : ''}>
              </label>` : ''}
              <details class="mp-botfilter" id="${id}-botfilter" ${this._botFilterOpen ? 'open' : ''} ontoggle="MP.botFilterToggle(this.open)">
                <summary>${f.only ? TX('Bots zulassen oder ausschließen') : TX('Bots ausschließen')}${summary ? ` <small>(${summary})</small>` : ''}</summary>
                <div id="${id}-botfilter-list">${this.botFilterList()}</div>
              </details>
            </div>`;
    },

    botFilterList: function () {
        if (!this.botDirectory) return `<p class="hint">${TX('Lädt …')}</p>`;
        if (!this.botDirectory.length) return `<p class="hint">${TX('Es gibt noch keine Bot-Konten.')}</p>`;
        const f = this.botFilterOf();
        const opts = f.only ? [['', '–'], ['allow', TX('Zulassen')], ['block', TX('Ausschließen')]] : [['', TX('Darf mitspielen')], ['block', TX('Ausschließen')]];
        const needle = String(this._botFilterQuery || '').trim().toLowerCase();
        const rows = this.botDirectory.map(b => {
            const v = f.block.includes(b.id) ? 'block' : f.only && f.allow.includes(b.id) ? 'allow' : '';
            const tags = [b.own ? TX('eigener') : null, b.friend ? TX('Freund') : null].filter(Boolean).map(t => `<span class="mp-botfilter-tag">${t}</span>`).join(' ');
            return `<label class="row mp-botfilter-row" data-name="${escHtml(b.username.toLowerCase())}" ${needle && !b.username.toLowerCase().includes(needle) ? 'hidden' : ''}>
                <span>🤖 <b>${escHtml(b.username)}</b> ${tags}${b.owner ? ` <small>${TX('von %s', escHtml(b.owner))}</small>` : ''}</span>
                <select data-id="${escHtml(b.id)}" onchange="event.stopPropagation(); MP.setBotFilterEntry(this.dataset.id, this.value)">
                  ${opts.map(([k, n]) => `<option value="${k}" ${k === v ? 'selected' : ''}>${n}</option>`).join('')}
                </select>
              </label>`;
        }).join('');
        const search = this.botDirectory.length > 8 ? `<input type="search" class="mp-botfilter-search" placeholder="${escHtml(TX('Bot suchen'))}" oninput="MP.botFilterSearch(this.value)" onchange="event.stopPropagation()" value="${escHtml(this._botFilterQuery || '')}">` : '';
        return `${search}<div class="mp-botfilter-rows">${rows}</div>`;
    },

    botFilterToggle: function (open) {
        this._botFilterOpen = open;
        if (open && !this.botDirectory && !this._botDirLoading) {
            this._botDirLoading = true;
            fetch('/api/playerbots', { credentials: 'same-origin' })
                .then(r => (r.ok ? r.json() : { bots: [] }))
                .catch(() => ({ bots: [] }))
                .then(d => {
                    this.botDirectory = d.bots || [];
                    this._botDirLoading = false;
                    const el = this._botFilterUi && $(this._botFilterUi.id + '-botfilter-list');
                    if (el) el.innerHTML = this.botFilterList();
                });
        }
    },

    botFilterSearch: function (q) {
        this._botFilterQuery = q;
        const needle = String(q || '').trim().toLowerCase();
        document.querySelectorAll('.mp-botfilter .mp-botfilter-row').forEach(r => { r.hidden = !!needle && !r.dataset.name.includes(needle); });
    },

    setBotFilter: function (patch) {
        const ui = this._botFilterUi || this.lobbyBotFilterUi();
        ui.set(Object.assign(this.botFilterOf(ui), patch));
    },

    /** One bot of the list: '' (the mode decides), 'allow' or 'block'. */
    setBotFilterEntry: function (id, v) {
        const f = this.botFilterOf();
        const allow = f.allow.filter(x => x !== id), block = f.block.filter(x => x !== id);
        if (v === 'allow') allow.push(id);
        if (v === 'block') block.push(id);
        this.setBotFilter({ allow, block });
    },

    updateLobbyConfig: function () {
        if (this.lobbyIndex !== this.hostIndex) return;
        const evModeEl = $('mp-set-evmode');
        // Force the hardest KI level if Ranked is checked
        let diff = $('mp-set-diff').value;
        const isRanked = $('mp-set-ranked') && $('mp-set-ranked').checked;
        if (isRanked) {
            diff = KI_LEVELS[KI_LEVELS.length - 1].k;
            // Temporarily force UI visual to match
            if ($('mp-set-diff')) $('mp-set-diff').value = diff;
        }

        // v107–v110 had an experimental tile-map entry (hexTiles); since v111 four empires always
        // play the 14-triangle map, so new lobbies no longer set it (older Rundenspiele keep theirs)
        const mapKey = $('mp-set-map').value;
        const newConfig = {
            mapKey,
            events: $('mp-set-events').checked,
            eventMode: evModeEl ? evModeEl.value : (this.gameConfig.eventMode || 'hard'),
            wonders: $('mp-set-wonders').checked,
            expCivs: $('mp-set-expciv') ? $('mp-set-expciv').checked : !!this.gameConfig.expCivs,
            hexTiles: false,
            difficulty: diff,
            ranked: isRanked,
            // empires in all and KI seats; "noKi" of older lobbies is replaced by them
            playerCount: $('mp-set-total') ? +$('mp-set-total').value : undefined,
            kiCount: $('mp-set-ki') ? +$('mp-set-ki').value : undefined,
            // F34: nation mode and turn order (randomCivs stays for older readers)
            civMode: $('mp-set-civmode') ? $('mp-set-civmode').value : undefined,
            turnOrder: $('mp-set-order') ? $('mp-set-order').value : undefined,
            turnTime: $('mp-set-turntime') ? +$('mp-set-turntime').value : 0,
            noKi: false,
            // player-bots (bot accounts, sessions.js playerBotPolicy); null = no limit
            playerBots: $('mp-set-bots') ? $('mp-set-bots').checked : undefined,
            playerBotLimit: $('mp-set-botlimit') ? (+$('mp-set-botlimit').value || null) : undefined,
            isPublic: $('mp-set-public') ? $('mp-set-public').checked : undefined,
        };
        if (newConfig.civMode) newConfig.randomCivs = newConfig.civMode === 'random';
        // a map with fewer empires: keep the numbers within what it allows
        const old = this.gameConfig;
        this.gameConfig = Object.assign({}, old, newConfig, { customMap: newConfig.customMap || old.customMap });
        const cnt = this.lobbyCounts();
        this.gameConfig = old;
        newConfig.playerCount = cnt.total;
        newConfig.kiCount = cnt.ki;
        // ranked games: tile map, at most three empires (sockets/game.js checks it at the start)
        if (!this.rankedOk(mapKey, cnt.total)) newConfig.ranked = false;
        // Switching to "Eigene Karte" without a map yet: take the newest one from the library
        if (mapKey === 'eigene' && !this.gameConfig.customMap && typeof myMaps !== 'undefined' && myMaps[0])
            newConfig.customMap = myMaps[0];
        this.socket.emit('lobby:config', newConfig, res => { if (res && res.error) toast(TXS(res.error)); });
    },


    updateLobbyPlayer: function () {
        if (this.lobbyIndex == null) return;
        const civSelect = $(`mp-p-civ-${this.lobbyIndex}`);
        const abSelect = $(`mp-p-ab-${this.lobbyIndex}`);
        if (!civSelect || !abSelect) return;
        this.socket.emit('lobby:player:update', {
            civ: civSelect.value,
            ability: abSelect.value
        });
    },

    kickPlayer: function (playerIndex) {
        if (confirm(TX('Diesen Spieler unwiderruflich kicken?'))) {
            this.socket.emit('session:kick', { playerIndex });
        }
    },

    /** Join form of the menu: code, password and name from the inputs. */
    join: function () {
        const joinCode = $('mp-c').value.trim();
        const password = $('mp-p').value.trim();
        if (!joinCode || !password) return toast(TX('Bitte Code und Passwort eingeben.'));
        return this.joinWith(joinCode, password, $('mp-n').value.trim());
    },

    /** Join a live lobby and open it (form, public list, invite link). */
    joinWith: async function (joinCode, password, name) {
        localStorage.setItem('mp-name', name);
        try {
            toast(TX('Verbinde...'));
            const res = await fetch(`${this.serverUrl}/api/sessions/join`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ joinCode, password, player: { name, clientId: this.getClientId() } })
            });
            const data = await res.json();
            if (!res.ok) return toast(data.error ? TXS(data.error) : TX('Fehler beim Beitritt.'));

            this.sessionId = data.sessionId;
            this.lobbyIndex = data.playerIndex;
            this.joinCode = joinCode.toUpperCase();
            this.password = password;

            this.leaveAsync();          // a live lobby: no Rundenspiel open any more
            await this.connect();

            this.socket.emit('session:connect', {
                sessionId: this.sessionId,
                clientId: this.getClientId(),
                password: this.password
            }, (ack) => {
                if (ack.error) return toast(TXS(ack.error));
                if (ack.playerIndex !== undefined) this.lobbyIndex = ack.playerIndex;

                this.active = true;
                this.spectator = false;
                this.players = ack.players;
                this.gameConfig = ack.gameConfig || {};
                this.hostIndex = ack.hostIndex !== undefined ? ack.hostIndex : 0;

                this.showCred();

                if (ack.status === 'playing' || ack.status === 'draft') {
                    toast(TX('Spiel läuft, lade Zustand...'));
                }
                else {
                    this.setMode('waiting');
                }
            });
        } catch (e) {
            console.error(e);
            toast(TX('Server nicht erreichbar: %s', e.message));
        }
    },

    // ── Invite link: /?join=CODE&pw=PASSWORD (live game) or /?join=CODE (Rundenspiel) ──
    inviteUrl: function (code, pw) {
        const u = new URL('/', location.origin);
        u.searchParams.set('join', code);
        if (pw) u.searchParams.set('pw', pw);
        return u.href;
    },

    /** Phones: the system's share sheet; elsewhere (or if it fails) the clipboard, then a prompt. */
    shareInvite: async function (code, pw) {
        const url = this.inviteUrl(code, pw);
        const text = pw ? TX('Spiel mit mir HochCiv! Lobby %s', code) : TX('Spiel mit mir ein HochCiv-Rundenspiel! Code %s', code);
        if (navigator.share && window.matchMedia && matchMedia('(pointer: coarse)').matches) {
            try { await navigator.share({ title: 'HochCiv', text, url }); return; }
            catch (e) { if (e && e.name === 'AbortError') return; }
        }
        try { await navigator.clipboard.writeText(url); toast(TX('Einladungslink kopiert.')); }
        catch (e) { prompt(TX('Einladungslink:'), url); }
    },

    /** Page opened with an invite link: show whose game it is, then join or watch. */
    openInvite: async function (code, pw) {
        code = String(code || '').trim().toUpperCase().slice(0, 8);
        if (!code) return;
        if (!pw) { if (await ASYNC.requireLogin()) ASYNC.joinByCode(code); return; }
        await this.fetchUser();
        let info;
        try {
            const r = await fetch(`${this.serverUrl}/api/sessions/preview`, {
                method: 'POST', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ joinCode: code, password: String(pw) }),
            });
            info = await r.json();
            if (!r.ok) {
                return modal(TX('Einladung'), `<div id="mp-invite"><p>${escHtml(info.error ? TXS(info.error) : TX('Fehler beim Beitritt.'))}</p>
                    <p class="sub">${TX('Vielleicht ist das Spiel schon vorbei oder der Link unvollständig.')}</p>
                    <button class="btn wide primary" onclick="MP.showLobby('open')">${TX('Multiplayer')}</button>
                    <button class="btn wide ghost" onclick="closeModal()">${TX('Schließen')}</button></div>`);
            }
        } catch (e) { return toast(TX('Server nicht erreichbar: %s', e.message)); }
        this._invite = { code, pw: String(pw) };
        const name = (this.user && this.user.username) || localStorage.getItem('mp-name') || '';
        const lobby = info.status === 'lobby';
        const canJoin = lobby && info.playersCount < info.maxPlayers;
        modal(TX('Einladung'), `<div id="mp-invite">
            <p>${TX('%s lädt dich zu einem Live-Spiel ein.', `<b>${escHtml(info.hostName)}</b>`)}</p>
            <p><b>${ASYNC.mapName(info.mapKey || '0', info)}</b></p>
            ${this.traitsHtml(this.lobbyTraits(info, true))}
            <p class="sub">${TX('Spieler')}: ${info.players.map(n => escHtml(n)).join(', ')} (${TX('%s/%s Spieler', info.playersCount, info.maxPlayers)})</p>
            ${canJoin ? `<label class="row"><span>${TX('Dein Name')}</span><input type="text" id="mp-inv-n" value="${escHtml(name)}" maxlength="24" autocomplete="nickname"></label>`
                : `<p>${lobby ? TX('Die Lobby ist voll.') : TX('Das Spiel läuft schon.')} ${TX('Du kannst zuschauen.')}</p>`}
            ${canJoin ? `<button class="btn wide primary" onclick="MP.acceptInvite()">${TX('Beitreten')}</button>` : ''}
            <button class="btn wide ${canJoin ? 'ghost' : 'primary'}" onclick="MP.acceptInvite(true)">${TX('Zuschauen')}</button>
            <button class="btn wide ghost" onclick="closeModal()">${TX('Abbrechen')}</button></div>`);
    },

    acceptInvite: async function (watch) {
        const inv = this._invite;
        if (!inv) return;
        const name = ($('mp-inv-n') ? $('mp-inv-n').value : (this.user && this.user.username) || localStorage.getItem('mp-name') || '').trim();
        if (!watch && !name) return toast(TX('Bitte Namen eingeben.'));
        if (!this.setMode) await this.showLobby('open');     // the lobby screen lives in showLobby
        if (watch) return this.watch(inv.code, inv.pw, name);
        this.joinWith(inv.code, inv.pw, name);
    },

    /** Spectator mode: watch a live game (or its lobby) with code and password. */
    watch: async function (joinCode, password, name) {
        if (!joinCode || !password) return toast(TX('Bitte Code und Passwort eingeben.'));
        name = (name || localStorage.getItem('mp-name') || TX('Zuschauer')).trim();
        try {
            toast(TX('Verbinde...'));
            const res = await fetch(`${this.serverUrl}/api/sessions/watch`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ joinCode, password, viewer: { name, clientId: this.getClientId() } })
            });
            const data = await res.json();
            if (!res.ok) return toast(data.error ? TXS(data.error) : TX('Fehler beim Beitritt.'));
            // over already (#208) – fast bot games end before anyone clicks: the replay instead
            if (data.ended) {
                if (data.gameId && data.replay) {
                    toast(TX('Das Spiel ist schon zu Ende – die Wiederholung wird geöffnet.'));
                    if (typeof REPLAY !== 'undefined') REPLAY.open(data.gameId);
                    else location.href = '/?replay=' + encodeURIComponent(data.gameId);
                } else {
                    toast(TX('Das Spiel ist schon zu Ende.'));
                    if ($('mph-tabs')) this.hubLoad();               // the stale list: drop the game
                }
                return;
            }
            this.sessionId = data.sessionId;
            this.joinCode = joinCode.toUpperCase();
            this.password = password;
            this.leaveAsync();          // a live lobby: no Rundenspiel open any more
            await this.connect();
            this.socket.emit('session:connect', { sessionId: this.sessionId, clientId: this.getClientId(), password }, ack => {
                if (ack.error) return toast(TXS(ack.error));
                this.enterSession(ack);
            });
        } catch (e) {
            console.error(e);
            toast(TX('Server nicht erreichbar: %s', e.message));
        }
    },
    /** After session:connect: take over the lobby state (players, settings, host, our seat or spectator). */
    /**
     * Into a live lobby from an open Rundenspiel (an invitation, a friend's lobby, matchmaking):
     * leave its view first – before the socket connects, whose reconnect would open it again –
     * or the page still counts as the Rundenspiel ("next game" button, its updates, no game:start).
     */
    leaveAsync: function () {
        if (this.asyncId) ASYNC.close(true);
    },

    enterSession: function (ack) {
        this.leaveAsync();
        this.active = true;
        this.spectator = !!ack.spectator;
        this.lobbyIndex = this.spectator ? null : ack.playerIndex;
        if (this.spectator) this.playerIndex = -1;
        this.players = ack.players;
        this.gameConfig = ack.gameConfig || {};
        this.hostIndex = ack.hostIndex !== undefined ? ack.hostIndex : 0;
        this.spectatorCount = ack.spectators || 0;
        this.showCred();
        if (ack.status === 'lobby') this.setMode(this.spectator ? 'watching' : 'waiting');
        else toast(TX('Spiel läuft, lade Zustand...'));
    },

    joinPublic: function (joinCode, password) {
        const nameInput = $('mp-n');
        if (!nameInput) return;
        const name = nameInput.value.trim();
        if (!name) return toast(TX('Bitte Namen eingeben.'));
        return this.joinWith(joinCode, password, name);
    },

    host: async function () {
        const name = $('mp-n') ? $('mp-n').value.trim() : ((this.user && this.user.username) || localStorage.getItem('mp-name') || TX('Spieler'));
        if (!name) return toast(TX('Bitte Namen eingeben.'));
        // straight into the lobby: public by default, the host can switch it there
        const isPublic = true;
        localStorage.setItem('mp-name', name);

        // Create local config with defaults (server chooses all seeds)
        const config = {
            isPublic: isPublic,
            duel: false, // Could read from setupMode if needed
            events: false,
            eventMode: 'hard',
            wonders: false,
            difficulty: KI_DEFAULT_LEVEL,   // KI level of the computer seats
            mapKey: 'random'        // the classic map is a built-in custom map now (maps/builtin.js)
        };

        try {
            toast(TX('Erstelle Sitzung...'));
            const res = await fetch(`${this.serverUrl}/api/sessions`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ config, host: { name, clientId: this.getClientId() } })
            });
            const data = await res.json();
            if (!res.ok) return toast(data.error ? TXS(data.error) : TX('Fehler beim Hosten.'));

            this.sessionId = data.sessionId;
            this.joinCode = data.joinCode;
            this.password = data.password;
            this.lobbyIndex = 0; // Host is always 0
            this.gameConfig = config;

            this.leaveAsync();          // a live lobby: no Rundenspiel open any more
            await this.connect();

            this.socket.emit('session:connect', {
                sessionId: this.sessionId,
                clientId: this.getClientId(),
                password: this.password
            }, (ack) => {
                if (ack.error) return toast(TXS(ack.error));
                if (ack.playerIndex !== undefined) this.lobbyIndex = ack.playerIndex;
                this.active = true;
                this.spectator = false;
                this.players = ack.players;
                this.gameConfig = ack.gameConfig || config;
                this.hostIndex = ack.hostIndex !== undefined ? ack.hostIndex : 0;

                this.showCred();

                this.setMode('waiting');
            });
        } catch (e) {
            console.error(e);
            toast(TX('Server nicht erreichbar: %s', e.message));
        }
    },

    // ── Lobby ready check (F17) ──────────────────────────────────────────────────
    /** The other humans in the lobby and how many of them are ready (the host doesn't tick). */
    readyCount: function () {
        const others = (this.players || []).filter(p => p.index !== this.hostIndex);
        return { ready: others.filter(p => p.ready).length, of: others.length };
    },
    allReady: function () {
        const c = this.readyCount();
        return c.of > 0 && c.ready === c.of;
    },
    /** The turn orders the host can choose – a draft needs positions, so no classic order there. */
    turnOrderOptions: function (modes) {
        return [['classic', TX('Klassisch')], ['pick', TX('Positionen wählen')], ['random', TX('Zufällige Reihenfolge')]]
            .filter(([k]) => k !== 'classic' || !['draft', 'randomDraft'].includes(modes.civMode));
    },
    civModeLabel: function (c) {
        return { random: TX('Zufallsnationen'), draft: TX('Draft'), randomDraft: TX('Zufallsdraft') }[this.lobbyModes(c).civMode] || TX('Feste Nationen');
    },
    /** Nation mode and turn order of the lobby (F34) – as utils/civdraft.js modesOf. */
    lobbyModes: function (gc) {
        gc = gc || this.gameConfig || {};
        const civMode = ['fixed', 'random', 'draft', 'randomDraft'].includes(gc.civMode) ? gc.civMode : (gc.randomCivs ? 'random' : 'fixed');
        let turnOrder = ['classic', 'pick', 'random'].includes(gc.turnOrder) ? gc.turnOrder : 'classic';
        if ((civMode === 'draft' || civMode === 'randomDraft') && turnOrder === 'classic') turnOrder = 'random';
        return { civMode, turnOrder };
    },
    modesHint: function (m) {
        const civ = {
            fixed: '',
            random: TX('Die Nationen werden beim Start ausgelost.'),
            draft: TX('Draft: Vor dem Start wählt jeder eine Nation mit Fähigkeit – in umgekehrter Zugfolge: wer zuletzt zieht, wählt zuerst.'),
            randomDraft: TX('Zufallsdraft: so viele zufällige Nationen wie Reiche (auch doppelt), die Fähigkeiten ausgelost. Gewählt wird in umgekehrter Zugfolge; wer zuerst zieht, bekommt, was übrig bleibt.'),
        }[m.civMode];
        const order = {
            classic: TX('Der Host zieht zuerst, danach die Reihenfolge der Nationen.'),
            pick: TX('Jeder wählt oben seine Position, Position 1 zieht zuerst. Freie Positionen werden beim Start ausgelost.'),
            random: TX('Die Positionen werden beim Start ausgelost.'),
        }[m.turnOrder];
        const spawns = m.turnOrder !== 'classic' && this.gameConfig.mapKey === 'eigene' ? ' ' + TX('Auf einer eigenen Karte startet Position n auf Startpunkt n.') : '';
        return [civ, order + spawns].filter(Boolean).join(' ');
    },
    /** Turn position of a lobby player (turn order "Positionen wählen"); the own one can be changed. */
    positionSelect: function (p, isMe, total) {
        const taken = new Set((this.players || []).filter(q => q.index !== p.index && Number.isInteger(q.pos)).map(q => q.pos));
        const opts = `<option value="">${TX('Position: offen')}</option>` + Array.from({ length: total }, (_, k) =>
            `<option value="${k}" ${p.pos === k ? 'selected' : ''} ${taken.has(k) ? 'disabled' : ''}>${TX('Position %s', k + 1)}</option>`).join('');
        return `<br/><select id="mp-p-pos-${p.index}" onchange="MP.setPosition(this.value)" ${isMe ? '' : 'disabled'}
            style="margin-top:4px; font-size:13px; ${isMe ? '' : 'opacity:0.5;'}">${opts}</select>`;
    },
    setPosition: function (v) {
        this.socket.emit('lobby:player:update', { pos: v === '' ? null : +v }, res => {
            if (res && res.error) { toast(TXS(res.error)); if (this.renderLobby) this.renderLobby(); }
        });
    },

    /** Nation draft (F34): the server's draft as a dialog – positions, picks so far and what is left. */
    drawCivDraft: function () {
        const d = this.civDraft;
        if (!d) return;
        const civ = k => MP.civByKey(k) || { n: k, abilities: [] };
        const abName = (k, a) => (civ(k).abilities.find(x => x.k === a) || { n: a }).n;
        const showAb = !d.noAbility;
        // a Rundenspiel's seat is its slot; a live lobby's the lobby index
        const me = this.asyncId ? (typeof ASYNC !== 'undefined' && ASYNC.view ? ASYNC.view.mySlot : null) : this.lobbyIndex;
        const mine = !this.spectator && me != null && d.cur === me;
        const left = d.turn && d.turn.left != null ? Math.max(0, Math.round((d.turn.left - (Date.now() - this.civDraftAt)) / 1000)) : null;
        const rows = d.seats.map((s, i) => {
            const pk = d.picks[i];
            const who = escHtml(s.name || TX('KI')) + (i === me ? ` <small>(${TX('du')})</small>` : '') + (s.kind === 'ki' && s.name ? ` <small>(${TX('KI')})</small>` : '');
            const got = pk ? `<b>${escHtml(civ(pk.civ).n)}</b>${showAb ? ' · ' + escHtml(abName(pk.civ, pk.ability)) : ''}` : i === d.cur ? `<i>${TX('wählt …')}</i>` : '';
            return `<tr style="${i === d.cur ? 'background:rgba(255,200,0,.15)' : ''}"><td>${i + 1}.</td><td>${who}</td><td>${got}</td></tr>`;
        }).join('');
        const dis = mine ? '' : 'disabled';
        const open = d.pool.filter(e => e.left > 0);
        const pool = d.mode === 'randomDraft' || !showAb
            ? open.map(e => `<button class="btn small" ${dis} onclick="MP.civDraftPick('${e.id}')">${escHtml(civ(e.civ).n)}${showAb && e.ability ? ' · ' + escHtml(abName(e.civ, e.ability)) : ''}${e.left > 1 ? ` (×${e.left})` : ''}</button>`).join(' ')
            : open.map(e => `<div style="margin:6px 0"><b>${escHtml(civ(e.civ).n)}</b>${e.left > 1 ? ` <small>(${TX('noch %s×', e.left)})</small>` : ''}<br>`
                + civ(e.civ).abilities.map(a => `<button class="btn small" ${dis} title="${escHtml(a.e || '')}" onclick="MP.civDraftPick('${e.id}', '${a.k}')">${escHtml(a.n)}</button>`).join(' ') + '</div>').join('');
        const cur = d.cur != null ? d.seats[d.cur] : null;
        const note = d.cur == null ? TX('Alle haben gewählt – das Spiel startet …')
            : mine ? `<b>${TX('Du bist dran!')}</b> ${TX('Wähle deine Nation.')}`
            : TX('Warte auf %s …', `<b>${escHtml(cur ? cur.name || TX('KI') : '?')}</b>`);
        const h = `
          <p class="sub">${d.mode === 'randomDraft' ? TX('Zufallsdraft: gewählt wird in umgekehrter Zugfolge, die Fähigkeiten sind ausgelost.')
                : TX('Draft: gewählt wird in umgekehrter Zugfolge – wer zuletzt zieht, wählt zuerst.')}${d.noAbility ? ' ' + TX('Die Fähigkeiten folgen im Marathon-Draft.') : ''}</p>
          <table style="width:100%; text-align:left; border-collapse:collapse; margin-bottom:10px">
            <tr style="opacity:.7"><th>${TX('Pos.')}</th><th>${TX('Spieler')}</th><th>${TX('Nation')}</th></tr>${rows}
          </table>
          <p>${note}${left != null && d.cur != null ? ` <span class="sub" id="mp-cd-left">(${TX('%s s', left)})</span>` : ''}</p>
          ${d.cur != null ? `<div id="mp-cd-pool">${pool}</div>` : ''}
          ${this.asyncId ? `<button class="btn wide ghost" style="margin-top:10px" onclick="ASYNC.close(); show('screen-menu'); ASYNC.showList()">${TX('Zurück')}</button>` : ''}`;
        modal(d.mode === 'randomDraft' ? TX('Zufallsdraft') : TX('Nationen-Draft'), h);
        clearInterval(this._cdTimer);
        if (left != null && d.cur != null) this._cdTimer = setInterval(() => {
            const el = $('mp-cd-left');
            if (!el || this.civDraft !== d) return clearInterval(this._cdTimer);
            const s = Math.max(0, Math.round((d.turn.left - (Date.now() - this.civDraftAt)) / 1000));
            el.textContent = `(${TX('%s s', s)})`;
        }, 1000);
    },
    civDraftPick: function (id, ability) {
        const pool = $('mp-cd-pool');
        if (pool) pool.querySelectorAll('button').forEach(b => { b.disabled = true; });
        const done = res => { if (res && res.error) { toast(TXS(res.error)); this.drawCivDraft(); } };
        if (this.asyncId) this.socket.emit('async:civdraft', { id: this.asyncId, pick: id, ability: ability || null }, done);
        else this.socket.emit('civdraft:pick', { id, ability: ability || null }, done);
    },

    readyCell: function (p, isMe, isHost) {
        if (!p.connected) return TX('Wartet');
        if (isHost) return TX('Host');
        if (isMe) return `<button type="button" class="btn small ${p.ready ? 'mp-ready-on' : 'primary'}" id="mp-ready-btn" onclick="MP.setReady(${!p.ready})"
            title="${escHtml(p.ready ? TX('Nochmal tippen, um es zurückzunehmen.') : TX('Zeigt dem Host, dass du startklar bist.'))}">${p.ready ? '✓ ' + TX('Bereit') : TX('Ich bin bereit')}</button>`;
        return p.ready ? `<span class="mp-ready-yes">✓ ${TX('Bereit')}</span>` : `<span class="mp-ready-no">${TX('Wählt noch …')}</span>`;
    },
    readyHint: function () {
        const me = (this.players || []).find(p => p.index === this.lobbyIndex);
        return me && me.ready ? TX('Du bist bereit. Der Host startet das Spiel.') : TX('Wähle deine Nation und tippe auf „Ich bin bereit".');
    },
    setReady: function (ready) {
        this.socket.emit('lobby:ready', { ready }, res => { if (res && res.error) toast(TXS(res.error)); });
    },
    /** The host's start button: asks first when someone isn't ready yet. */
    startClick: function () {
        const c = this.readyCount();
        if (c.ready < c.of && !confirm(TX('%s von %s Mitspielern sind noch nicht bereit. Trotzdem starten?', c.of - c.ready, c.of))) return;
        this.startGame();
    },

    startGame: function () {
        this.socket.emit('game:start', {}, (ack) => {
            if (ack.error) toast(TXS(ack.error));
        });
    }
};

// ── Inject Multiplayer Button and Auth Bar ─────────────────────────────────────────
window.addEventListener('DOMContentLoaded', () => {
    const mNew = $('m-new');
    if (mNew) {
        // Multiplaxer Button
        const btn = document.createElement('button');
        btn.className = 'btn primary';
        btn.id = 'mp-live-btn';
        btn.textContent = TX('Multiplayer');
        btn.onclick = () => MP.showLobby();
        mNew.after(btn);                           // the last of the big ways into a game

        // Auth Container for Main Menu
        const authDiv = document.createElement('div');
        authDiv.id = 'mp-main-auth-container';      // styled below (#mp-main-auth-container)

        const screenMenu = $('screen-menu');
        if (screenMenu) {
            screenMenu.appendChild(authDiv);
        }

        // Legal Footer for Main Menu
        const mVersion = $('m-version');
        if (mVersion && mVersion.parentNode) {
            const footer = document.createElement('p');
            footer.id = 'mp-legal-footer';
            footer.style.textAlign = 'center';
            footer.style.fontSize = '0.8rem';
            footer.style.marginTop = '20px';
            mVersion.parentNode.appendChild(footer);
            MP.drawLegalFooter();
        }

        // Render it
        MP.renderMainMenuAuth();
    }

    // Inject Turn Blocker CSS rules
    const style = document.createElement('style');
    style.textContent = `
        /* Not your turn: the actions are blocked – looking stays possible (own tech tree, world, log) */
        .mp-waiting .actionbar > button:not(#a-tech):not(#a-info):not(#a-log) { pointer-events: none !important; opacity: 0.5 !important; filter: grayscale(100%); }
        .mp-no-viewer .mp-waiting #a-tech { pointer-events: none !important; opacity: 0.5 !important; filter: grayscale(100%); }
        .mp-waiting #sheet { pointer-events: none !important; }
        .mp-waiting .sheet-close { opacity: 0 !important; }
        .mp-waiting-toast {
            display: none; position: fixed; top: 10px; left: 50%; transform: translateX(-50%);
            background: #904030; color: white; padding: 6px 14px; border-radius: 4px; z-index: 1000; font-weight: bold; border: 2px solid white; box-shadow: 0 4px 10px rgba(0,0,0,0.5);
        }
        .mp-waiting .mp-waiting-toast { display: block; }
        #mp-next-game { position: fixed; top: 52px; left: 50%; transform: translateX(-50%); z-index: 1001; width: auto; margin: 0;
            white-space: nowrap; box-shadow: 0 4px 10px rgba(0,0,0,0.3); }
        #mp-next-game[hidden] { display: none; }
        html.w-narrow #mp-next-game { top: calc(var(--hud-h,54px) + 40px); }
        @keyframes mpAnimPop {
            0% { opacity: 0; transform: translate(-50%, -50%) scale(0.5); }
            20% { opacity: 1; transform: translate(-50%, -50%) scale(1.1); }
            80% { opacity: 1; transform: translate(-50%, -50%) scale(1); }
            100% { opacity: 0; transform: translate(-50%, -50%) scale(1.5); }
        }
        /* collapsed panels (player list, chat in client/chat.js): a labelled pill */
        .mp-log-minimized::before { color: #fff; font-weight: bold; font-size: 13px; white-space: nowrap; }
        #mp-players-container {
            position: fixed; left: 10px; top: 60px; width: 240px;
            background: rgba(255,255,240,0.95); pointer-events: auto;
            border: 2px solid #a89f91; border-radius: 6px; z-index: 29;   /* above map, bar and sheet (≤ 26), below the game's dialogs (30) */
            box-shadow: 0 4px 10px rgba(0,0,0,0.2); font-size: 13px; color: #333; overflow: hidden;
            transition: width 0.2s, height 0.2s, border-radius 0.2s;
        }
        #mp-players-container.mp-log-minimized {
            width: auto !important; height: 34px !important; border-radius: 17px !important; padding: 0 12px !important;
            border: none !important; background: #a89f91 !important; cursor: pointer !important;
            display: flex !important; justify-content: center !important; align-items: center !important;
        }
        #mp-players-container.mp-log-minimized > * { display: none !important; }
        #mp-players-container.mp-log-minimized::before { content: "👥 " var(--mp-lbl-players, "Spieler"); }
        #mp-players-container[style*="display: none"] { display: none !important; }
        #mp-players-header {
            background:#a89f91; color:white; padding:6px 10px; cursor:pointer; font-weight:bold; display:flex; justify-content:space-between; align-items:center; user-select:none;
        }
        #mp-players-content { max-height: 40vh; overflow-y: auto; padding: 6px 8px; }
        .mp-pl-row { display: grid; grid-template-columns: 16px 12px 1fr auto; gap: 0 8px; align-items: center; padding: 4px 4px; border-radius: 4px; }
        .mp-pl-row.cur { background: rgba(157,59,47,0.12); }
        .mp-pl-row.cur .mp-pl-name::after { content: var(--mp-on-turn, " ◂ am Zug"); font-size: 11px; color: #9d3b2f; font-weight: normal; }
        .mp-pl-pos { width: 16px; height: 16px; border-radius: 50%; background: #e4dbbe; color: #6f6551; font-size: 10px; font-weight: 700; line-height: 16px; text-align: center; }
        .mp-pl-row.cur .mp-pl-pos { background: #9d3b2f; color: #fff; }
        .mp-pl-dot { width: 12px; height: 12px; border-radius: 50%; border: 1px solid rgba(0,0,0,0.25); }
        .mp-pl-name { font-weight: 600; overflow: hidden; text-overflow: ellipsis; }
        .mp-pl-civ { grid-column: 3 / -1; font-size: 11px; color: #6f6551; }
        .mp-pl-tag { font-size: 10px; padding: 1px 5px; border-radius: 8px; background: #e4dbbe; color: #6f6551; }
        .mp-pl-tag.off { background: #f1d6cf; color: #9d3b2f; }
        /* Turn timer: countdown in the HUD, banner while the KI plays an absent player's seat */
        #mp-turn-clock { font-family: monospace; font-weight: bold; padding: 4px 10px; margin-left: 6px; }
        #mp-cred-wrapper { min-width: 0; }
        #mp-cred-wrapper .res { white-space: nowrap; }
        @media (max-width: 1000px) {
            .mp-cred-lbl { display: none; }
            #mp-cred-box { font-size: 13px !important; }
            #mp-cred-wrapper .res { padding: 4px 6px !important; }
        }
        #mp-turn-clock.mp-clock-low { background: #9d3b2f; color: #fff; }
        #mp-afk-banner {
            position: fixed; top: 52px; left: 50%; transform: translateX(-50%); z-index: 1001;
            background: #fffbe8; color: #333; border: 2px solid #9d3b2f; border-radius: 6px;
            padding: 8px 12px; box-shadow: 0 4px 10px rgba(0,0,0,0.3); display: flex; gap: 10px; align-items: center;
            /* % of the body: the kept versions v102–v110 turn the body on phones held upright (html.turn) */
            width: max-content; max-width: calc(100% - 32px); box-sizing: border-box; font-size: 14px;
        }
        #mp-afk-banner[hidden] { display: none; }
        /* "Since your last turn" */
        #mp-summary-btn { cursor: pointer; margin-left: 6px; padding: 4px 8px; font-size: 15px; border: none; }
        #mp-summary-btn[hidden] { display: none; }
        .mp-sum-alerts { padding-left: 18px; margin: 6px 0 10px; }
        .mp-sum-alerts li { margin: 3px 0; }
        .mp-sum-table td, .mp-sum-table th { white-space: nowrap; }
        .mp-sum-num { text-align: right; font-variant-numeric: tabular-nums; }
        .mp-sum-me td { font-weight: 700; }
        .mp-sum-up { color: #2e6b34; font-size: 12px; }
        .mp-sum-down { color: #9d3b2f; font-size: 12px; }
        .mp-sum-log { margin: 10px 0; }
        .mp-sum-log > div { max-height: 40vh; overflow-y: auto; font-size: 13px; }
        .mp-sum-auto { margin: 8px 0; }
        #mp-afk-banner .btn { width: auto; margin: 0; white-space: nowrap; flex: 0 0 auto; }
    `;
    document.head.appendChild(style);

    // Player list: collapsible to a pill, names open the player profile
    const pList = document.createElement('div');
    pList.id = 'mp-players-container';
    pList.style.display = 'none';
    pList.innerHTML = `
        <div id="mp-players-header">
            <span id="mp-players-title">${TX('Spieler')}</span>
            <span style="font-size: 16px;">✖</span>
        </div>
        <div id="mp-players-content"></div>
    `;
    document.body.appendChild(pList);
    const setPlayersOpen = open => {
        pList.classList.toggle('mp-log-minimized', !open);
        if (open) MP.fitPanels(pList);
        try { localStorage.setItem('mp-players-open', open ? '1' : '0'); } catch (_) { }
    };
    let playersOpen = true;
    try { playersOpen = localStorage.getItem('mp-players-open') !== '0'; } catch (_) { }
    setPlayersOpen(playersOpen);
    document.getElementById('mp-players-header').addEventListener('click', e => {
        setPlayersOpen(false);
        e.stopPropagation();
    });
    pList.addEventListener('click', () => {
        if (pList.classList.contains('mp-log-minimized')) setPlayersOpen(true);
    });

    // Inject Turn Blocker active toast
    const waitToast = document.createElement('div');
    waitToast.className = 'mp-waiting-toast';
    waitToast.textContent = TX('Warte auf deinen Zug...');
    document.body.appendChild(waitToast);

    // Inject Credentials Box into Game Screen HUD Bar
    const headerHud = document.querySelector('.hud');
    if (headerHud && !$('mp-cred-wrapper')) {
        const wrap = document.createElement('div');
        wrap.id = 'mp-cred-wrapper';
        wrap.style.cssText = 'flex-grow: 1; display: flex; justify-content: center; align-items: center;';
        wrap.innerHTML = `
          <span class="res" style="cursor:text; user-select:text; padding: 4px 10px;" title="${TX('Lobby Zugangsdaten')}">
            <i style="font-style:normal; margin-right:4px;">🌐</i> 
            <b id="mp-cred-box" style="font-family:monospace; font-size:14px;"></b>
          </span>
          <span class="res" id="mp-turn-clock" title="${TX('Zeit für diesen Zug')}" hidden></span>
          <button type="button" class="res" id="mp-summary-btn" title="${TX('Seit deinem letzten Zug')}" hidden onclick="event.stopPropagation(); MP.showSummary()">📋</button>
        `;
        headerHud.insertBefore(wrap, document.querySelector('.hud-res'));
    }

    // Turn timer: shown while the KI plays our seat because we missed our turns
    const afk = document.createElement('div');
    afk.id = 'mp-afk-banner';
    afk.hidden = true;
    afk.innerHTML = `<span id="mp-afk-text">${TX('Die KI spielt für dich, weil du dreimal nicht gezogen hast.')}</span>
        <button class="btn small primary" id="mp-afk-btn" onclick="MP.reclaimSeat()">${TX('Ich bin zurück')}</button>
        <button class="btn small ghost" id="mp-afk-x" hidden title="${TX('Schließen')}" onclick="MP._resignBannerClosed = true; MP.drawAfkBanner()">✕</button>`;
    document.body.appendChild(afk);
});

// --- Monkey Patch redraw() to fix army reference sync bug ---
// When the server sends a new state, the S.armies array contains completely new objects.
// If the UI is currently tracking an army (ui.army) for movement, the reference equality 
// check (!S.armies.includes(ui.army)) in the vanilla redraw() will falsely fail and clear the selection.
// We intercept redraw() to proactively restore the reference using the army ID.
const originalRedraw = window.redraw;
if (originalRedraw) {
    window.redraw = function () {
        if (typeof ui !== 'undefined' && ui && ui.army && typeof S !== 'undefined' && S && S.armies) {
            const freshArmy = S.armies.find(a => a.id === ui.army.id);
            if (freshArmy) ui.army = freshArmy;
        }
        return originalRedraw.apply(this, arguments);
    };
}

// ── Monkey Patch closeModal(): after "since your last turn", the turn goes on ──
// The popup comes before the game's turn-start dialogs (food, free pick …). However it is
// closed – "Weiter", ✕ or a tap beside it – those follow.
const originalCloseModal = window.closeModal;
if (originalCloseModal) {
    window.closeModal = function () {
        const r = originalCloseModal.apply(this, arguments);
        const after = MP._afterSummary;
        if (after) { MP._afterSummary = null; setTimeout(after, 0); }
        return r;
    };
}

// ── Monkey Patch techModal() / modal(): remember whether the tech tree is open ──
// MP.applyState redraws it from the server's state (MP.refreshTechModal). Any other modal
// replaces it in the same overlay, so that one clears the mark.
const originalTechModal = window.techModal, originalModal = window.modal;
if (originalTechModal && originalModal) {
    let drawingTechs = false;
    window.modal = function () {
        if (!drawingTechs) MP._techOpen = false;
        return originalModal.apply(this, arguments);
    };
    window.techModal = function () {
        drawingTechs = true;
        try { return originalTechModal.apply(this, arguments); } finally { drawingTechs = false; MP._techOpen = true; }
    };
}

// ── Monkey Patch worldModal() / peekNextEvent(): Oracle prediction comes only from server ──
// In multiplayer, S.seed is stripped and S.evNext is only sent to the Oracle owner. worldModal()
// checks ownership against S.cur and calls peekNextEvent(S), which would roll a fake prediction
// for non-owners during the owner's turn and hide the owner's prediction on other turns.
const originalPeekNextEvent = window.peekNextEvent;
if (typeof originalPeekNextEvent === 'function') {
    window.peekNextEvent = function (state) {
        if (MP.active) return state && state.evNext ? state.evNext : null;
        return originalPeekNextEvent.apply(this, arguments);
    };
}
const originalWorldModal = window.worldModal;
if (typeof originalWorldModal === 'function') {
    window.worldModal = function () {
        if (!MP.active || typeof S === 'undefined' || !S) return originalWorldModal.apply(this, arguments);
        const viewer = Number.isInteger(MP.playerIndex) && MP.playerIndex >= 0 ? MP.playerIndex : -1;
        const origCur = S.cur;
        const origHasWonder = window.hasWonder;
        const canSeeOracle = viewer >= 0 && !!S.evNext && typeof origHasWonder === 'function' && origHasWonder(S, viewer, 'orakel');
        if (viewer >= 0 && viewer < (S.players || []).length) S.cur = viewer;
        if (typeof origHasWonder === 'function') {
            window.hasWonder = function (st, pi, k) {
                if (k === 'orakel' && st === S) return canSeeOracle && pi === viewer;
                return origHasWonder.apply(this, arguments);
            };
        }
        try {
            return originalWorldModal.apply(this, arguments);
        } finally {
            S.cur = origCur;
            if (typeof origHasWonder === 'function') window.hasWonder = origHasWonder;
        }
    };
}

// ── Monkey Patch logHtml() / logSince(): the game log in the player's language ─
// The server writes it in German; client/logtext.js puts each line together again (Protokoll,
// "since your last turn", the turn's log and its battle toast).
for (const name of ['logHtml', 'logSince']) {
    const original = window[name];
    if (typeof original !== 'function' || typeof LOGTEXT === 'undefined') continue;
    window[name] = name === 'logHtml'
        ? function (entries, ...rest) { return original.call(this, MP.active ? LOGTEXT.entries(entries) : entries, ...rest); }
        : function () { const r = original.apply(this, arguments); return MP.active ? LOGTEXT.entries(r) : r; };
}

// ── Monkey Patch saveGame(): the local single-player save is not ours ──────────
// The game saves S as its local game ('hochciv.save') on every redraw. A multiplayer game (live,
// Rundenspiel, watching, replay) would overwrite the player's own local game with it – and
// "Weiterspielen" in the menu would then open the multiplayer state as a local game.
const originalSaveGame = window.saveGame;
if (originalSaveGame) {
    window.saveGame = function () {
        if (MP.active) return;
        return originalSaveGame.apply(this, arguments);
    };
}

// ── Monkey Patch gameOver(): player names (with profile links) under the engine's result ──
const originalGameOver = window.gameOver;
if (originalGameOver) {
    window.gameOver = function () {
        const r = originalGameOver.apply(this, arguments);
        if (MP.active) {
            // "Zurück zum Menü" deletes the local game ('hochciv.save') – here it only leaves
            const menu = $('go-menu');
            if (menu) menu.onclick = () => { location.href = location.pathname; };
            MP.addGameOverPlayers();
            MP.addRematch();
            if (MP.lastStats && typeof STATS !== 'undefined') STATS.addToEndScreen(MP.lastStats);
            if (MP.lastRecord && typeof REPLAY !== 'undefined') REPLAY.addToEndScreen(MP.lastRecord);
            // a weekly challenge attempt: compare it with the week's best (client/challenge.js)
            if (MP.lastRecord && typeof CHALLENGE !== 'undefined') CHALLENGE.addToEndScreen(MP.lastRecord);
            MP.updatePlayerList();
            MP.setTurnClock(null);
        }
        // full screen: "<name> gewinnt das Spiel", then the end screen above (client/victory.js)
        if (typeof VICTORY !== 'undefined') VICTORY.play();
        return r;
    };
}

// ── Monkey Patch automatic turns ────────────────────────────────────────────
// ui.js plays bot / KI turns locally (startGameScreen → runBots, afterAutoTurn). In a
// multiplayer game the server plays them and pushes the result via 'state:update', so
// running them here as well would desync the client.
const originalRunBots = window.runBots;
if (originalRunBots) {
    window.runBots = function () {
        if (MP.active) {
            if (typeof S !== 'undefined' && S && S.over) return gameOver();
            if (MP.isMyTurn()) return humanTurnStart();
            MP.syncTurnBlocker();
            return redraw();
        }
        return originalRunBots.apply(this, arguments);
    };
}
// A tap on the map ends the scene or battle on screen (ui.js) – in multiplayer it skips
// everything that is still queued as well (MP.skipScenes)
for (const name of ['endAnim', 'endCombat']) {
    const original = window[name];
    if (typeof original !== 'function') continue;
    window[name] = function () {
        const running = typeof ui !== 'undefined' && ui && (name === 'endAnim'
            ? ui.anim && ui.anim.i < ui.anim.szenen.length
            : ui.combat && ui.combat.i < ui.combat.kaempfe.length);
        if (MP.active && running) MP.skipScenes();
        return original.apply(this, arguments);
    };
}
const originalHumanTurnStart = window.humanTurnStart;
if (originalHumanTurnStart) {
    window.humanTurnStart = function () {
        // Only open the turn-start dialogs (food, free pick …) for the player whose turn it is.
        if (MP.active && typeof S !== 'undefined' && S && !S.over && !MP.isMyTurn()) {
            MP.syncTurnBlocker();
            return redraw();
        }
        // What the others did plays first (client/scenes.js) – the turn starts after it
        if (MP.active && MP.scenesBusy) {
            MP.afterScenes = () => window.humanTurnStart();
            return redraw();
        }
        // "Since your last turn" pops up first; the game's turn-start dialogs follow when it closes
        const self = this, args = arguments;
        if (MP.active && MP.summaryBeforeTurn(() => originalHumanTurnStart.apply(self, args))) return redraw();
        return originalHumanTurnStart.apply(this, arguments);
    };
}

// ── Monkey Patch Marathon draft (v83) ───────────────────────────────────────
// The server holds the draft and plays the KI picks. Locally we only draw it; a click
// goes to the server, which answers every client with 'draft:update' – and with
// 'game:start' once the last ability is picked (so there is no "Spiel beginnen" here).
MP.draftMine = function () {
    if (typeof draftState === 'undefined' || !draftState || !draftState.V) return -1;
    return draftState.V.players.findIndex(p => p.slot === MP.lobbyIndex);
};
const originalDrawDraft = window.drawDraft;
if (originalDrawDraft) {
    window.drawDraft = function () {
        const out = originalDrawDraft.apply(this, arguments);
        if (MP.active && draftState && draftState.D) {
            const D = draftState.D;
            const cur = D.at < D.order.length ? D.order[D.at] : null;
            const mine = cur != null && cur === MP.draftMine();
            $('dr-go').hidden = true;
            if (!mine) $('dr-pool').querySelectorAll('[data-ab]').forEach(b => { b.disabled = true; });
            const note = $('dr-note');
            if (cur == null) {
                note.innerHTML += ' ' + TX('Das Spiel startet …');
            } else if (mine) {
                note.innerHTML = `<b>${TX('Du bist dran!')}</b> ` + note.innerHTML;
            } else {
                const seat = MP.players.find(x => x.index === draftState.V.players[cur].slot);
                note.innerHTML = TX('Warte auf %s …', `<b>${seat ? escHtml(seat.name) : TX('andere Spieler')}</b>`) + ' ' + note.innerHTML;
            }
        }
        return out;
    };
}
const originalDraftChoose = window.draftChoose;
if (originalDraftChoose) {
    window.draftChoose = function (id) {
        if (MP.active) {
            const D = draftState && draftState.D;
            if (!D || D.at >= D.order.length) return;
            if (D.order[D.at] !== MP.draftMine()) return toast(TX('Du bist nicht am Zug!'));
            $('dr-pool').querySelectorAll('[data-ab]').forEach(b => { b.disabled = true; });
            const done = res => { if (res && res.error) { toast(TXS(res.error)); drawDraft(); } };
            if (MP.asyncId) MP.socket.emit('async:draft', { id: MP.asyncId, abilityId: id }, done);
            else MP.socket.emit('draft:pick', { id }, done);
            return;
        }
        return originalDraftChoose.apply(this, arguments);
    };
}

// ── Monkey Patch Engine Actions ─────────────────────────────────────────────
// The game shows its screens for the player who looks at them (viewer in ui.js) – here that is
// always the own empire, also during other players' turns (e.g. the tech tree).
// Spectators (playerIndex -1) see the screens of the player on turn, as in a local game.
if (typeof viewerHook !== 'undefined') viewerHook = () => (MP.active && Number.isInteger(MP.playerIndex) && MP.playerIndex >= 0 ? MP.playerIndex : null);
// A game without that (v83, only for Rundenspiele started on it) would show the tree of the
// player on turn – there "Forschen" stays blocked while it is not your turn (CSS below).
else document.documentElement.classList.add('mp-no-viewer');

const ACTIONS = {
    doResearch: (state, pi, tech) => ({ type: 'research', params: { tech } }),
    useFreeTech: (state, pi, tech) => ({ type: 'freeTech', params: { tech } }),
    useFreePick: (state, pi, tech) => ({ type: 'freePick', params: { tech } }),
    useBackPick: (state, pi, tech) => ({ type: 'backPick', params: { tech } }),
    copyTech: (state, pi, tech, mode) => ({ type: 'copyTech', params: { tech, mode } }),
    foundCity: (state, pi, r, c) => ({ type: 'foundCity', params: { r, c } }),
    growCity: (state, pi, city, mode) => ({ type: 'growCity', params: { cityId: city.id, mode } }),
    sacrifice: (state, pi, city) => ({ type: 'sacrifice', params: { cityId: city.id } }),
    buildArmy: (state, pi, city) => ({ type: 'buildArmy', params: { cityId: city.id } }),
    moveArmy: (state, army, r, c) => ({ type: 'moveArmy', params: { armyId: army.id, r, c } }),
    buyPower: (state, pi, n) => ({ type: 'buyPower', params: { n } }),
    buildRoad: (state, pi, r, c, target) => ({ type: 'buildRoad', params: { r, c, target } }),
    buyTile: (state, pi, r, c) => ({ type: 'buyTile', params: { r, c } }),          // Kolonialismus up to v100
    claimTile: (state, pi, r, c) => ({ type: 'claimTile', params: { r, c } }),      // Kolonialismus since v103
    collectIncomeNow: (state, pi) => ({ type: 'collectIncomeNow', params: {} }),     // China since v111
    coverPop: (state, pi, kind, amount) => ({ type: 'coverPop', params: { kind, amount } }),
    uncoverPop: (state, pi, kind, amount) => ({ type: 'uncoverPop', params: { kind, amount } }),
    buildWonder: (state, pi, city, wonder) => ({ type: 'buildWonder', params: { cityId: city.id, wonder } }),
    nuke: (state, pi, r, c) => ({ type: 'nuke', params: { r, c } })
};

for (const [fnName, makePayload] of Object.entries(ACTIONS)) {
    const orig = window[fnName];
    if (!orig) continue; // safety check
    window[fnName] = function (state, ...args) {
        // Only actions on the live state go to the server. The game also runs them on throwaway
        // copies to plan (growAllPlan prices "Alle Städte wachsen" when Fähigkeiten opens) –
        // sending those made every city grow just by opening the sheet.
        if (MP.active && state === S) {
            if (MP.spectator) return TX('Du schaust nur zu.');
            const pi = fnName === 'moveArmy' ? args[0].owner : args[0];
            if (pi !== MP.playerIndex) return TX('Du bist nicht am Zug (oder nicht deine Armee).');

            // 1) Test local execution for validation / Optimistic UI
            const err = orig(state, ...args);
            if (err) return err;

            // 2) Validation passed, send command definitively to authoritative server
            MP.sendAction(makePayload(state, ...args));
            return null;
        }
        return orig(state, ...args);
    };
}

// ── Monkey Patch Turn Button ────────────────────────────────────────────────
const patchTurnButton = setInterval(() => {
    const aEnd = $('a-end');
    if (aEnd && aEnd.onclick) {
        clearInterval(patchTurnButton);
        const origEnd = aEnd.onclick;
        aEnd.onclick = () => {
            if (MP.active) {
                if (!S || S.over) return;
                if (MP.spectator) return toast(TX('Du schaust nur zu.'));
                if (!MP.isMyTurn()) return toast(TX('Du bist nicht am Zug!'));
                if (typeof ui !== 'undefined' && ui.botLock) return;
                // Hard block from ui.js (v80+): an army still standing in a city prevents
                // ending the turn – the server rejects it too.
                if (typeof blockingIssues === 'function') {
                    const stop = blockingIssues(S, S.cur);
                    if (stop.length) return toast(stop[0]);
                }
                // Once per turn (round:player of this game): sent – further taps wait for the server
                // and send nothing (a second endTurn could end the next turn, once the KI turns
                // in between have come back round). A click on the bar while the dialog is open
                // is no confirmation, only the dialog's own "Zug beenden" is.
                const key = (MP.asyncId || MP.joinCode || '') + ':' + S.round + ':' + S.cur;
                if (MP.endTurnSent === key) return toast(TX('Warte auf Server...'));
                if ($('end-ok') && $('overlay').classList.contains('show')) return;
                // Ask once per turn, as the game does (turns.js endHumanTurn). Since v109 a dialog
                // ("Zug beenden?": what is left and what it could still buy, open free actions);
                // its "Zug beenden" comes back here. Older versions: a toast, tap again.
                const warn = pendingWarnings(S, S.cur);
                const rest = typeof unspent === 'function' && typeof endTurnAsk === 'function' && !ui.fg
                    ? unspent(S, S.cur) : { kaufbar: [], frei: [] };
                if ((warn.length || rest.kaufbar.length || rest.frei.length) && MP.endConfirmed !== key) {
                    if (typeof endTurnAsk !== 'function') {
                        MP.endConfirmed = key;
                        return toast(warn[0] + ' ' + TX('Nochmal tippen zum Bestätigen.'));
                    }
                    endTurnAsk(warn, rest);
                    const ok = $('end-ok');
                    if (ok) ok.onclick = () => { MP.endConfirmed = key; closeModal(); aEnd.onclick(); };
                    return;
                }
                if ($('end-ok') && $('overlay').classList.contains('show')) closeModal();
                ui.confirmedEnd = false; ui.army = null; ui.sel = null; ui.mode = null;
                closeSheet();

                MP.endTurnSent = key;
                MP.sendAction({ type: 'endTurn', params: { round: S.round } }, res => {
                    if (!res || !res.error) return;
                    if (MP.endTurnSent === key) MP.endTurnSent = null;     // refused: may try again
                    if (!MP.asyncId && res.error !== 'Dieser Zug ist schon beendet.') toast(TXS(res.error));
                });
                toast(TX('Warte auf Server...'));
            } else {
                origEnd();
            }
        };
    }
}, 100);

// ════════════════════════════════════════════════════════════════════════════
// Rundenspiele – asynchronous games (play by turn)
// Games live in the server database, not in an open lobby. Login required. The list
// shows your games (badge where it is your turn), invitations and open public games.
// Opening a game joins its Socket.IO room: every change arrives as 'async:update' with
// the full view { status, seats, state | placement | draft, … }.
// ════════════════════════════════════════════════════════════════════════════
// ── Custom maps in the player account (routes/maps.js, maps/service.js) ────────
/**
 * Connects the game's map library ("Meine Karten", Hochciv's ui.js) with the account. The game
 * works without a server; it only calls the `mapAccount` hooks this module sets.
 *
 * Logged in, the account is the source of truth and the browser list its copy:
 *  · after login (sync) the account's maps replace local ones with the same name, local maps the
 *    account doesn't know go up – unless they were in the account at the last sync on this
 *    device (then they were deleted on another device and go here too);
 *  · saving / deleting in the editor goes to the account right away;
 *  · publishing gives a map its 6-character code; anybody (also logged out) loads it by code.
 * `hochciv.maps.synced.<userId>` remembers which names the account had at the last sync.
 */
const MAPACCOUNT = {
    userId: null,
    rows: {},              // name → { id, code } of the maps in the account

    api: async function (path, method, body) {
        const opts = { method: method || 'GET', cache: 'no-cache', credentials: 'include' };
        if (body !== undefined) Object.assign(opts, { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
        const res = await fetch(`${MP.serverUrl}/api/maps${path}`, opts);
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error ? TXS(data.error) : TX('Fehler'));
        return data;
    },
    syncedKey: function () { return 'hochciv.maps.synced.' + this.userId; },
    markSynced: function (name, on) {
        const set = new Set(load(this.syncedKey()) || []);
        if (on) set.add(name); else set.delete(name);
        store(this.syncedKey(), [...set]);
    },

    onUser: function (user) {
        if (typeof replaceMyMaps !== 'function') return;     // a game version without the map library
        mapAccount = this.account;                           // loading by code works logged out, too
        const id = user ? user.id : null;
        if (id === this.userId) return;
        this.userId = id;
        this.rows = {};
        if (id) this.sync().catch(e => console.warn('[Maps] Abgleich fehlgeschlagen:', e.message));
        if (typeof MAPBROWSER !== 'undefined') MAPBROWSER.loadFavs();
    },

    sync: async function () {
        const uid = this.userId;
        const { maps } = await this.api('');
        if (uid !== this.userId) return;                     // logged out / switched meanwhile
        const synced = new Set(load(this.syncedKey()) || []);
        const server = new Map(maps.map(m => [m.name, m]));
        const onlyHere = myMaps.filter(m => !server.has(m.name) && !synced.has(m.name));
        for (const m of onlyHere) {
            try { const r = await this.api('', 'POST', { map: m }); server.set(r.map.name, r.map); }
            catch (e) { console.warn(`[Maps] „${m.name}" bleibt nur auf diesem Gerät:`, e.message); }
        }
        if (uid !== this.userId) return;
        const fromAccount = [...server.values()].sort((a, b) => new Date(b.updatedAt) - new Date(a.updatedAt)).map(r => r.map);
        replaceMyMaps(fromAccount.concat(onlyHere.filter(m => !server.has(m.name))));
        this.rows = {};
        for (const r of server.values()) this.rows[r.name] = { id: r.id, code: r.code };
        store(this.syncedKey(), [...server.keys()]);
    },

    upload: async function (map) {
        const r = await this.api('', 'POST', { map });
        this.rows[r.map.name] = { id: r.map.id, code: r.map.code };
        this.markSynced(r.map.name, true);
        return this.rows[r.map.name];
    },

    account: {
        loggedIn: () => !!MAPACCOUNT.userId,
        codeOf: name => (MAPACCOUNT.rows[name] || {}).code || null,
        saved: map => {
            if (MAPACCOUNT.userId) MAPACCOUNT.upload(map).catch(e => toast(TX('Konto: %s', e.message)));
        },
        deleted: name => {
            const row = MAPACCOUNT.rows[name];
            if (!MAPACCOUNT.userId || !row) return;
            delete MAPACCOUNT.rows[name];
            MAPACCOUNT.markSynced(name, false);
            MAPACCOUNT.api('/' + row.id, 'DELETE').catch(e => toast(TX('Konto: %s', e.message)));
        },
        publish: async name => {
            if (!MAPACCOUNT.userId) throw new Error(TX('Zum Veröffentlichen musst du angemeldet sein.'));
            const row = MAPACCOUNT.rows[name] || await MAPACCOUNT.upload(myMap(name));
            const r = await MAPACCOUNT.api(`/${row.id}/publish`, 'POST', {});
            row.code = r.map.code;
            return r.map.code;
        },
        unpublish: async name => {
            const row = MAPACCOUNT.rows[name];
            if (!row) return;
            await MAPACCOUNT.api(`/${row.id}/unpublish`, 'POST', {});
            row.code = null;
        },
        load: code => MAPACCOUNT.api('/code/' + encodeURIComponent(String(code).trim())),
    },
};

const ASYNC = {
    view: null,
    data: null,
    placing: false,
    form: null,

    esc: t => String(t == null ? '' : t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'),
    civ: k => (typeof CIVS !== 'undefined' && MP.civByKey(k)) || null,
    civLabel: function (k) {
        const c = this.civ(k);
        return c ? `${typeof SYM !== 'undefined' ? SYM[c.sym] + ' ' : ''}${this.esc(c.n)}` : '?';
    },
    mapName: function (k, c) {
        if (k === 'eigene') return TX('Eigene Karte „%s"', this.esc((c && c.customMapName) || '?'));
        return ({ '0': TX('Originalkarte'), gross: TX('Große Karte'), plaettchen: TX('Plättchenkarte'), random: TX('Plättchenkarte'), marathon: TX('Marathon') })[k] || k;
    },
    seatsHtml: function (seats, mySlot) {
        return `<div class="mpa-seats">${seats.map(s => {
            const who = s.kind === 'bot' ? TX('Bot') : s.resigned ? TX('KI (%s hat aufgegeben)', this.esc(s.name)) : s.replaced ? TX('KI (für %s)', this.esc(s.name)) : s.kind === 'ki' ? TX('KI')
                : s.name ? this.esc(s.name) + (s.botAccount ? ' 🤖' : '') : `<i>${TX('frei')}</i>`;
            return `<span class="mpa-seat${s.slot === mySlot ? ' me' : ''}">${s.civ ? this.civLabel(s.civ) : '?'}${s.roman ? ' ' + s.roman : ''}: ${who}</span>`;
        }).join('')}</div>`;
    },

    api: async function (path, body) {
        const res = await fetch(`${MP.serverUrl}/api/async${path}`, body
            ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), credentials: 'include' }
            : { cache: 'no-cache', credentials: 'include' });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error ? TXS(data.error) : TX('Fehler'));
        return data;
    },

    requireLogin: async function () {
        await MP.fetchUser();
        if (MP.user) return true;
        toast(TX('Rundenspiele gibt es nur mit Anmeldung.'));
        MP.showAuthModal();
        return false;
    },

    // ── "Your turn" badge on the Multiplayer button ───────────────────────────────────
    refreshBadge: async function () {
        const btn = $('mp-live-btn');
        if (!btn) return;
        let n = 0;
        if (MP.user) {
            try { const d = await this.api(''); n = d.mine.filter(g => g.yourTurn).length + (d.ended || []).length; } catch (_) { }
        }
        this.badgeCount = n;
        this.drawBadge();
    },
    drawBadge: function () {
        const btn = $('mp-live-btn'), n = this.badgeCount || 0;
        if (btn) btn.innerHTML = TX('Multiplayer') + (n ? ` <span class="mpa-badge">${n}</span>` : '');
    },

    // ── List: a part of the multiplayer menu (MP.showLobby) ──────────────────
    showList: function (tab) {
        return MP.showLobby(tab);
    },

    /** "Neues Rundenspiel" in the menu: only with an account. */
    newGame: async function () {
        if (await this.requireLogin()) this.showCreate();
    },

    row: function (g) {
        const c = g.config;
        const statusText = {
            setup: TX('Sucht Mitspieler (%s/%s)', g.seats.filter(s => s.userId).length, c.humanCount),
            placement: TX('Startplättchen legen'), draft: TX('Fähigkeiten draften'),
            playing: TX('Runde %s', g.round), finished: TX('Beendet'), cancelled: TX('Abgebrochen'),
        }[g.status] || g.status;
        const leftMs = g.deadline ? Math.max(0, g.deadline - Date.now()) : null;
        const left = leftMs == null ? '' : leftMs >= 864e5 ? TX('noch %s Tag(e)', Math.ceil(leftMs / 864e5)) : TX('noch %s Std.', Math.max(1, Math.ceil(leftMs / 36e5)));
        let info = '';
        if (g.yourTurn) info = `<span class="mpa-badge">${TX('Du bist am Zug')}</span>` + (left ? ' ' + left : '');
        else if (g.status === 'finished' && g.won === true) info = `<span class="mpa-badge won">🏆 ${TX('Du hast gewonnen!')}</span>`;
        else if (g.status === 'finished' && g.won === false) info = `<span class="mpa-badge lost">${TX('Verloren')}</span> ` + TX('Gewonnen: %s', (g.winners || []).map(this.esc).join(', ') || '—');
        else if (g.status === 'finished') info = TX('Gewonnen: %s', (g.winners || []).map(this.esc).join(', ') || '—');
        else if (g.resigned) info = TX('Aufgegeben');
        else if (g.replaced) info = TX('Von der KI übernommen');
        else if (g.waitingFor) info = TX('Wartet auf %s', this.esc(HC_I18N.label(g.waitingFor)));
        const member = g.mySlot != null;
        // a game to join shows all its settings (as the live lobbies, MP.traitsHtml)
        const joinable = !member && g.freeSeats && g.freeSeats.length;
        const btns = [];
        if (member) btns.push(`<button class="btn small primary" onclick="ASYNC.open('${g.id}')">${g.status === 'finished' ? '🏁 ' + TX('Ergebnis ansehen') : TX('Öffnen')}</button>`);
        else if (g.status === 'playing' && !g.freeSeats.length) btns.push(`<button class="btn small" onclick="ASYNC.open('${g.id}')">${TX('Zuschauen')}</button>`);
        else btns.push(`<button class="btn small primary" onclick="ASYNC.showJoin('${g.id}')">${TX('Beitreten')}</button>`);
        if (g.invited && !member) btns.push(`<button class="btn small ghost" onclick="ASYNC.decline('${g.id}')">${TX('Ablehnen')}</button>`);
        if (member && g.freeSeats.length) btns.push(`<button class="btn small ghost" onclick="ASYNC.showInvite('${g.id}', '${g.joinCode}')">${TX('Einladen')}</button>`);
        const end = g.status === 'finished' && g.won != null ? (g.won ? ' ended won' : ' ended lost') : '';
        return `<div class="mpa-row${g.yourTurn ? ' turn' : ''}${end}">
            <div class="mpa-title"><span class="mph-kind">${c.challenge ? '📅 ' + TX('Wochen-Challenge') : TX('Rundenspiel')}</span> <b>${this.mapName(c.mapKey, c)}</b>${joinable ? '' : ` · ${MP.civModeLabel(c)}${c.ranked ? ' · 🔥 ' + TX('Gewertet') : ''}`}${c.isPublic ? ' · ' + TX('öffentlich') : ''} · ${statusText}
              <small class="mpa-c">${g.engine ? this.esc(g.engine) : ''}${member ? `${g.engine ? ' · ' : ''}${TX('Code')} ${g.joinCode}` : ''}</small></div>
            ${joinable ? MP.traitsHtml(MP.lobbyTraits(g, false)) : ''}
            ${this.seatsHtml(g.seats, g.mySlot)}
            <div class="mpa-foot"><span>${info}</span><span>${btns.join(' ')}</span></div></div>`;
    },

    setNotify: function (on) {
        this.api('/notify', { email: on }).then(() => toast(on ? TX('E-Mails an.') : TX('E-Mails aus.'))).catch(e => toast(e.message));
    },

    /** Push notifications of the Android app (the switch is only shown there). */
    setPush: function (on) {
        fetch(`${MP.serverUrl}/api/push/notify`, {
            method: 'POST', credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ on }),
        }).then(r => r.ok ? toast(on ? TX('Push-Nachrichten an.') : TX('Push-Nachrichten aus.')) : Promise.reject(new Error(TX('Speichern fehlgeschlagen'))))
            .catch(e => toast(e.message));
    },

    /**
     * Direct messages from the Hochciv Discord bot (shown with a linked Discord account). Switching
     * on sends a test message; if the bot can't reach the player, the switch goes back off and the
     * hint below it says why (with the server invitation, if there is one).
     */
    setDiscord: function (on) {
        const box = document.getElementById('mpa-notify-discord');
        const hint = document.getElementById('mpa-discord-hint');
        if (hint) hint.hidden = true;
        fetch(`${MP.serverUrl}/api/async/notify/discord`, {
            method: 'POST', credentials: 'include',
            headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ on }),
        }).then(async r => {
            const data = await r.json().catch(() => ({}));
            if (r.ok) return toast(on ? TX('Discord-Nachrichten an.') : TX('Discord-Nachrichten aus.'));
            if (box) box.checked = !on;
            const msg = data.error ? TXS(data.error) : TX('Speichern fehlgeschlagen');
            if (!hint) return toast(msg);
            hint.textContent = msg + ' ';
            if (data.invite && /^https:\/\//.test(data.invite)) {
                const a = document.createElement('a');
                a.href = data.invite; a.target = '_blank'; a.rel = 'noopener';
                a.textContent = TX('Zum Hochciv-Discord');
                hint.appendChild(a);
            }
            hint.hidden = false;
        }).catch(() => {
            if (box) box.checked = !on;
            toast(TX('Speichern fehlgeschlagen'));
        });
    },

    // ── Create ───────────────────────────────────────────────────────────────
    showCreate: function () {
        const f = this.form = this.form || {
            mapKey: 'plaettchen', civMode: 'fixed', turnOrder: 'classic', pos: 0, playerCount: 4, kiCount: 2, civ: 'russland', ability: 'basis',
            events: false, eventMode: 'hard', wonders: false, expCivs: false, hexTiles: false, difficulty: KI_DEFAULT_LEVEL, ranked: false, isPublic: false, invite: '', turnDays: 7,
            playerBots: false, playerBotLimit: '',
        };
        let civ = this.civ(f.civ) || CIVS[0];
        // how many empires the chosen map allows (mapLimits in the game's engine.js)
        const custom = f.mapKey === 'eigene' && typeof myMap === 'function' ? myMap(f.customName) : null;
        const lim = typeof mapLimits === 'function' ? mapLimits(f.mapKey, custom) : { min: 2, max: 4, marathon: f.mapKey === 'marathon' };
        f.playerCount = Math.max(lim.min, Math.min(lim.max, f.playerCount || 4));
        f.kiCount = Math.max(0, Math.min(f.playerCount - 2, f.kiCount || 0));
        const marathon = lim.marathon, modes = MP.lobbyModes(f), random = modes.civMode !== 'fixed', positions = modes.turnOrder !== 'classic';
        const offered = MP.offeredCivs(f, marathon);
        if (!offered.some(c => c.k === f.civ)) { f.civ = offered[0].k; f.ability = 'basis'; civ = this.civ(f.civ) || CIVS[0]; }
        f.pos = Math.max(0, Math.min(f.playerCount - 1, f.pos || 0));
        const opt = (v, cur, label) => `<option value="${v}" ${String(v) === String(cur) ? 'selected' : ''}>${label}</option>`;
        let hint;
        // mirrors async/logic.js create(): when the host can play turn 1 right away
        const humans = f.playerCount - f.kiCount, noKi = f.kiCount === 0;
        const freeCivMap = f.mapKey === 'plaettchen' || f.mapKey === 'eigene';
        const seatsFinal = !random && !positions && !freeCivMap && f.playerCount === 4;      // random: dealt at the start (F32); positions (F34) wait for everybody
        const atOnce = !(f.mapKey === 'plaettchen' || marathon) && !noKi && seatsFinal;
        if (f.mapKey === 'plaettchen' || marathon)
            hint = marathon ? TX('Erst wenn alle beigetreten sind, wird gedraftet – dann beginnt die Partie mit deinem Zug.')
                : TX('Erst wenn alle beigetreten sind, legt jeder sein Startplättchen – dann beginnt die Partie mit deinem Zug.');
        else if (atOnce) hint = TX('Du spielst sofort deinen ersten Zug. Kommt eine Nation an die Reihe, die noch niemand gewählt hat, wartet das Spiel auf sie.');
        else if (positions) hint = TX('Die Partie beginnt, sobald alle beigetreten sind.');
        else if (random) hint = TX('Sobald alle beigetreten sind, werden die Nationen zufällig verteilt – auch deine. Dann beginnt die Partie mit deinem Zug.');
        else hint = TX('Die Partie beginnt mit deinem Zug, sobald alle Mitspieler beigetreten sind.');
        hint = (f.kiCount ? TX('%s Reiche: %s Menschen, %s KI', f.playerCount, humans, f.kiCount) : TX('%s Reiche: %s Menschen, keine KI', f.playerCount, humans))
            + (f.playerCount === 2 ? ' – ' + TX('1 gegen 1 (höhere Siegschwellen)') : '') + '. ' + hint;
        const hardest = KI_LEVELS[KI_LEVELS.length - 1].k;
        const note = text => `<p class="hint" style="margin:4px 0 8px">${text}</p>`;
        modal(TX('Neues Rundenspiel'), `
          <div class="mpa-form" onchange="ASYNC.readForm(true)">
            <table style="width:100%; text-align:left; border-collapse:collapse; margin-bottom:15px;">
              <tr style="border-bottom:1px solid #ccc;opacity:0.7"><th>${TX('Spieler')}</th><th>${TX('Ziv')}</th></tr>
              <tr>
                <td><b>${this.esc(MP.user ? MP.user.username : '')}</b> (${TX('Host')})</td>
                <td style="padding: 4px;">
                  ${random ? `<select disabled><option>${{ random: TX('Zufall'), draft: TX('Draft vor dem Start'), randomDraft: TX('Zufallsdraft vor dem Start') }[modes.civMode]}</option></select>` : `<select id="mpa-civ">
                    ${offered.map(c => opt(c.k, f.civ, c.n)).join('')}</select>`}
                  ${random || marathon ? '' : `<br/><select id="mpa-ab" style="margin-top: 4px; font-size: 13px;">
                    ${opt('random', f.ability, TX('Zufall'))}${civ.abilities.map(a => opt(a.k, f.ability, a.n)).join('')}</select>`}
                  ${marathon ? `<small style="display:block; margin-top:4px; font-size:11px; opacity:0.7">${TX('Fähigkeiten: Draft vor dem ersten Zug')}</small>` : ''}
                  ${modes.turnOrder === 'pick' ? `<br/><select id="mpa-pos" style="margin-top:4px; font-size:13px;">
                    ${Array.from({ length: f.playerCount }, (_, k) => opt(k, f.pos, TX('Position %s', k + 1))).join('')}</select>` : ''}
                </td>
              </tr>
            </table>
            <label class="row"><span>${TX('Einladen')} <small>(${TX('Benutzernamen, mit Komma')})</small></span><input type="text" id="mpa-invite" value="${this.esc(f.invite)}"></label>
            ${typeof FRIENDS !== 'undefined' ? FRIENDS.chipsHtml('mpa-invite', true) : ''}

            <h4>${TX('Spieleinstellungen')}</h4>
            ${typeof PRESETS !== 'undefined' ? PRESETS.rowHtml('async') : ''}
            <div class="mp-settings">
              <label class="row"><span>${TX('Karte')}</span><select id="mpa-map">
                ${opt('plaettchen', f.mapKey, TX('Plättchenkarte (2–8 Reiche)'))}
                ${typeof marathonMap === 'function' ? opt('marathon', f.mapKey, TX('Marathon (24 × 36)')) : ''}
                ${typeof checkCustomMap === 'function' ? opt('eigene', f.mapKey, TX('Eigene Karte')) : ''}</select></label>
              ${f.mapKey === 'eigene' ? `<label class="row"><span>${TX('Karte wählen')}</span><select id="mpa-custom">
                ${myMaps.map(m => `<option value="${this.esc(m.name)}" ${m.name === f.customName ? 'selected' : ''}>${this.esc(m.name)} (${m.marathon ? TX('bis %s Reiche, Marathon', m.maxPlayers || 4) : TX('bis %s Reiche', m.maxPlayers || 4)})</option>`).join('') || `<option value="">${TX('– keine gespeichert –')}</option>`}
                ${typeof MAPBROWSER !== 'undefined' && MAPBROWSER.favs.length ? `<optgroup label="${this.esc(TX('Favoriten'))}">${MAPBROWSER.favs.map(m =>
                    `<option value="fav:${this.esc(m.id)}">★ ${this.esc(m.name)}${m.author ? ' – ' + this.esc(m.author) : ''}</option>`).join('')}</optgroup>` : ''}</select></label>
                ${note(`${MP.browseLink('ASYNC')}<a href="#" onclick="ASYNC.customMapByCode(); return false">${TX('Karte mit Code laden')}</a> ·
                <a href="#" onclick="ASYNC.importCustomMap(); return false">${TX('aus Datei laden')}</a> – ${TX('eigene Karten baust du im Karteneditor (Hauptmenü).')}`)}`
                : typeof MAPBROWSER !== 'undefined' ? note(`${TX('Oder eine Karte anderer Spieler:')} ${MP.browseLink('ASYNC').replace(/ · $/, '')}`) : ''}
              ${marathon ? note(TX('Marathon: vier Reiche auf einer neuen Zufallskarte, Technologien kosten je Zeitalter das Zwei- bis Fünffache. Vor dem ersten Zug sehen alle Karte und Starttechnologien und draften je zwei Fähigkeiten (Schlangenreihenfolge, auch fremde). Bots draften nicht.')) : ''}
              <label class="row"><span>${TX('Mit Ereignissen')}</span><input type="checkbox" id="mpa-events" ${f.events ? 'checked' : ''}></label>
              ${f.events ? `<label class="row"><span>${TX('Ereignisstärke')}</span><select id="mpa-evmode">
                ${opt('hard', f.eventMode, TX('Hart (jede Runde)'))}${opt('easy', f.eventMode, TX('Leicht (selten)'))}</select></label>` : ''}
              <label class="row"><span>${TX('Mit Weltwundern')}</span><input type="checkbox" id="mpa-wonders" ${f.wonders ? 'checked' : ''}></label>
              ${MP.expCivsAvailable(f.mapKey, marathon) && !f.ranked ? `<label class="row"><span>${TX('Experimentelle Zivilisationen')}</span><input type="checkbox" id="mpa-expciv" ${f.expCivs ? 'checked' : ''}></label>` : ''}
              <label class="row"><span>${TX('Reiche insgesamt')}</span><select id="mpa-total" ${lim.min === lim.max ? 'disabled' : ''}>
                ${Array.from({ length: lim.max - lim.min + 1 }, (_, i) => lim.min + i).map(n => opt(n, f.playerCount, n + (n === 2 ? ` (${TX('1 gegen 1')})` : ''))).join('')}</select></label>
              <label class="row"><span>${TX('davon KI (feste Plätze)')}</span><select id="mpa-ki">
                ${Array.from({ length: f.playerCount - 1 }, (_, k) => k).map(k => opt(k, f.kiCount, k + (k === 0 ? ` (${TX('nur Menschen')})` : ''))).join('')}</select></label>
              ${note(hint)}
              <label class="row"><span>${TX('Nationen')}</span><select id="mpa-civmode">
                ${opt('fixed', modes.civMode, TX('Jeder wählt'))}${opt('random', modes.civMode, TX('Zufall für alle'))}${opt('draft', modes.civMode, TX('Draft'))}${opt('randomDraft', modes.civMode, TX('Zufallsdraft'))}</select></label>
              <label class="row"><span>${TX('Zugreihenfolge')}</span><select id="mpa-order">
                ${MP.turnOrderOptions(modes).map(([k, n]) => opt(k, modes.turnOrder, n)).join('')}</select></label>
              ${note(MP.modesHint(modes).replace(TX('Jeder wählt oben seine Position, Position 1 zieht zuerst. Freie Positionen werden beim Start ausgelost.'),
                    TX('Jeder wählt beim Beitreten eine freie Position, Position 1 zieht zuerst. Freie Positionen übernimmt die KI.')))}
              <label class="row"${noKi ? ' hidden' : ''}><span>${TX('KI-Stufe')}</span><select id="mpa-diff" ${f.ranked ? 'disabled' : ''}>
                ${KI_LEVELS.map(d => opt(d.k, f.ranked ? hardest : f.difficulty, d.n)).join('')}</select></label>
              <label class="row"><span>${TX('Zeit pro Zug')}</span><select id="mpa-days">
                ${[1, 3, 7].map(d => `<option value="${d}" ${(f.turnDays || 7) === d ? 'selected' : ''}>${d === 1 ? TX('1 Tag') : TX('%s Tage', d)}</option>`).join('')}</select></label>
              ${note(TX('Wer so lange nicht zieht, wird erinnert und danach von der KI ersetzt.'))}
              <label class="row"><span>🤖 ${TX('Spieler-Bots erlauben')}</span><input type="checkbox" id="mpa-bots" ${f.playerBots ? 'checked' : ''}></label>
              ${f.playerBots ? `<label class="row"><span>${TX('Höchstens so viele Spieler-Bots')}</span><select id="mpa-botlimit">
                ${opt('', f.playerBotLimit, TX('Unbegrenzt'))}${Array.from({ length: Math.max(1, humans - 1) }, (_, i) => i + 1).map(n => opt(n, f.playerBotLimit, n)).join('')}</select></label>
              ${note(TX('Spieler-Bots sind Bot-Konten: Programme, die wie Spieler spielen. Sie nehmen freie Plätze für Menschen – wer zuerst kommt –, nie die Plätze der KI.'))}
              ${MP.botFilterRows(this.botFilterUi())}` : ''}
              <label class="row"><span>${TX('Öffentlich')} <small style="font-size:10px;color:#777">(${TX('in der Liste offener Spiele')})</small></span><input type="checkbox" id="mpa-public" ${f.isPublic ? 'checked' : ''}></label>
              <label class="row" style="margin-top:10px; border-top:1px solid #ddd; padding-top:10px;">
                <span><b>🔥 ${TX('Gewertetes Spiel')}</b> <br><small style="font-size:10px;color:#777">(${TX('Plättchenkarte, 2–3 Reiche, KI auf schwerster Stufe')})</small></span>
                <input type="checkbox" id="mpa-ranked" ${f.ranked && MP.rankedOk(f.mapKey, f.playerCount) ? 'checked' : ''} ${!MP.rankedOk(f.mapKey, f.playerCount) ? 'disabled' : ''}>
              </label>
            </div>
          </div>
          <button class="btn wide primary" onclick="ASYNC.create()">${TX('Erstellen')}</button>
          <button class="btn wide ghost" onclick="ASYNC.showList()">${TX('Zurück')}</button>`);
    },

    /** The bot filter of the form (MP.botFilterRows): kept in the form, sent with "Erstellen". */
    botFilterUi: function () {
        return {
            id: 'mpa',
            get: () => this.form.playerBotFilter,
            set: f => {
                this.form.playerBotFilter = f;
                const el = $('mpa-botfilter-wrap');
                if (el) el.outerHTML = MP.botFilterRows(this.botFilterUi());
            },
        };
    },

    readForm: function (rerender) {
        const f = this.form, v = id => $(id) ? $(id).value : null, c = id => $(id) ? $(id).checked : false;
        const civBefore = f.civ;
        Object.assign(f, {
            mapKey: v('mpa-map'), civMode: v('mpa-civmode') || f.civMode || 'fixed',
            turnOrder: v('mpa-order') || f.turnOrder || 'classic', pos: v('mpa-pos') != null ? +v('mpa-pos') : f.pos,
            playerCount: +v('mpa-total') || f.playerCount, kiCount: v('mpa-ki') != null ? +v('mpa-ki') : f.kiCount,
            civ: v('mpa-civ') || f.civ, ability: v('mpa-ab') || f.ability,
            events: c('mpa-events'), eventMode: v('mpa-evmode') || f.eventMode, wonders: c('mpa-wonders'), expCivs: $('mpa-expciv') ? c('mpa-expciv') : !!f.expCivs, hexTiles: false,
            difficulty: v('mpa-diff') || f.difficulty, ranked: c('mpa-ranked'), isPublic: c('mpa-public'),
            turnDays: +v('mpa-days') || f.turnDays || 7,
            customName: (v('mpa-custom') || '').startsWith('fav:') ? f.customName
                : v('mpa-custom') || f.customName || (typeof myMaps !== 'undefined' && myMaps[0] ? myMaps[0].name : ''),
            invite: v('mpa-invite') || '',
            playerBots: c('mpa-bots'), playerBotLimit: v('mpa-botlimit') || '',
        });
        if (f.civ !== civBefore) f.ability = 'basis';
        // a favorite of the map browser: into "Meine Karten" first, like a map loaded by code
        const fav = (v('mpa-custom') || '').startsWith('fav:') ? v('mpa-custom').slice(4) : null;
        if (fav) {
            MAPBROWSER.favMap(fav).then(r => this.useBrowsedMap(r.map, r.code)).catch(e => { toast(e.message); this.showCreate(); });
            return;
        }
        if (rerender) this.showCreate();
    },

    /** "6 Reiche · 3 Menschen · 3 KI" (older games: 4, or the humans without KI). */
    countText: function (c) {
        const total = c.playerCount || (c.noKi ? c.humanCount : 4), ki = total - c.humanCount;
        return `${TX('%s Reiche', total)} · ${TX('%s Menschen', c.humanCount)} · ${ki ? TX('%s KI', ki) : TX('ohne KI')}`;
    },

    /** A map from the map browser goes into "Meine Karten" first, then it is the form's custom map. */
    browseMaps: function () {
        this.readForm(false);
        MAPBROWSER.open({ pick: (map, m) => this.useBrowsedMap(map, m.code) });
    },
    useBrowsedMap: function (map, code) {
        const a = addMapFromCode(map, code);
        if (a.error) { toast(a.error); return this.showCreate(); }
        Object.assign(this.form, { mapKey: 'eigene', customName: a.name });
        this.showCreate();
    },

    /** A published map (code) goes into "Meine Karten" first, then it is the form's custom map. */
    customMapByCode: function () {
        loadMapByCodeAsk(name => {
            Object.assign(this.form, { mapKey: 'eigene', customName: name });
            this.showCreate();
        });
    },

    /** A map file goes into "Meine Karten" first, then it is the form's custom map. */
    importCustomMap: function () {
        importMapFile(m => {
            const r = checkCustomMap(m);
            if (r.error) return;                      // importMapFile already says why
            const err = saveMyMap(r.map);
            if (err) return toast(err);
            Object.assign(this.form, { mapKey: 'eigene', customName: r.map.name });
            this.showCreate();
        });
    },

    create: async function () {
        this.readForm(false);
        const f = this.form;
        const customMap = f.mapKey === 'eigene' ? myMap(f.customName) : undefined;
        if (f.mapKey === 'eigene' && !customMap) return toast(TX('Wähle eine eigene Karte oder lade eine aus einer Datei.'));
        try {
            toast(TX('Erstelle Rundenspiel…'));
            const r = await this.api('', {
                config: {
                    mapKey: f.mapKey, civMode: f.civMode, turnOrder: f.turnOrder, playerCount: f.playerCount, kiCount: f.kiCount, events: f.events, eventMode: f.eventMode,
                    wonders: f.wonders, expCivs: !!f.expCivs, hexTiles: f.mapKey === 'plaettchen' && f.hexTiles, difficulty: f.difficulty, ranked: f.ranked && MP.rankedOk(f.mapKey, f.playerCount), isPublic: f.isPublic, turnDays: f.turnDays || 7,
                    playerBots: f.playerBots, playerBotLimit: f.playerBots && f.playerBotLimit ? +f.playerBotLimit : null,
                    playerBotFilter: f.playerBots ? f.playerBotFilter || null : null,
                    customMap,
                },
                civ: f.civ, ability: f.ability, pos: f.pos,
                invite: f.invite.split(',').map(x => x.trim()).filter(Boolean),
            });
            if (r.inviteErrors && r.inviteErrors.length) toast(r.inviteErrors.map(TXS).join(' '));
            this.open(r.id);
        } catch (e) { toast(e.message); }
    },

    // ── Join / invite / decline ──────────────────────────────────────────────
    joinByCode: async function (code) {
        code = (code || '').trim().toUpperCase();
        if (!code) return toast(TX('Bitte einen Code eingeben.'));
        try {
            const g = await this.api('/code/' + encodeURIComponent(code));
            if (g.mySlot != null) return this.open(g.id);
            this.showJoin(g.id, code, g);
        } catch (e) { toast(e.message); }
    },

    showJoin: async function (id, code, g) {
        try { g = g || await this.api('/' + id + (code ? '?code=' + encodeURIComponent(code) : '')); }
        catch (e) { return toast(e.message); }
        if (!g.freeSeats.length) return toast(TX('Kein Platz mehr frei.'));
        this.joining = { id, code };
        const c = g.config;
        let pickHtml;
        const modes = MP.lobbyModes(c);
        if (modes.turnOrder !== 'classic') {
            // F34: a free position ('pick') and, with civMode fixed, the nation
            const slots = [...new Set(g.freeSeats.map(s => s.slot))];
            const civs = [...new Set(g.freeSeats.map(s => s.civ).filter(Boolean))];
            pickHtml = (modes.turnOrder === 'pick'
                ? `<label class="row"><span>${TX('Position')}</span><select id="mpa-jpos">
                    ${slots.map(k => `<option value="${k}">${TX('Position %s', k + 1)}</option>`).join('')}</select></label>`
                : `<p>${TX('Die Positionen werden beim Start ausgelost.')}</p>`)
                + (civs.length ? `<label class="row"><span>${TX('Nation')}</span><select id="mpa-jciv" onchange="ASYNC.joinAbilities()">
                    ${civs.map(k => `<option value="${k}">${this.esc((this.civ(k) || {}).n || k)}</option>`).join('')}</select></label>
                  ${c.mapKey === 'marathon' ? `<p class="sub">${TX('Fähigkeiten werden vor dem ersten Zug gedraftet.')}</p>`
                    : `<label class="row"><span>${TX('Fähigkeit')}</span><select id="mpa-jab"></select></label>`}`
                : `<p>${MP.modesHint({ civMode: modes.civMode, turnOrder: 'classic' }).replace(TX('Der Host zieht zuerst, danach die Reihenfolge der Nationen.'), '')}</p>`);
        } else if (c.civMode === 'random') {
            const s = g.seats[g.freeSeats[0].slot];
            const ab = (this.civ(s.civ) || { abilities: [] }).abilities.find(a => a.k === s.ability);
            // F32: nations are dealt once every seat is taken – nobody knows theirs before
            pickHtml = !s.civ ? `<p>${TX('Die Nationen werden zufällig verteilt, sobald alle Plätze besetzt sind – auch der Host kennt seine noch nicht.')}</p>`
                : `<p>${ab && c.mapKey !== 'marathon' ? TX('Du bekommst den nächsten Platz in der Zugfolge: %s mit „%s".', `<b>${this.civLabel(s.civ)}</b>`, this.esc(ab.n))
                : TX('Du bekommst den nächsten Platz in der Zugfolge: %s.', `<b>${this.civLabel(s.civ)}</b>`)}</p>`;
        } else {
            const civs = [...new Set(g.freeSeats.map(s => s.civ))];
            pickHtml = `<label class="row"><span>${TX('Nation')}</span><select id="mpa-jciv" onchange="ASYNC.joinAbilities()">
                ${civs.map(k => `<option value="${k}">${this.esc((this.civ(k) || {}).n || k)}</option>`).join('')}</select></label>
              ${c.mapKey === 'marathon' ? `<p class="sub">${TX('Fähigkeiten werden vor dem ersten Zug gedraftet.')}</p>`
                : `<label class="row"><span>${TX('Fähigkeit')}</span><select id="mpa-jab"></select></label>`}`;
        }
        modal(TX('Rundenspiel beitreten'), `
            <p><b>${this.mapName(c.mapKey, c)}</b> · ${ASYNC.countText(c)}${c.ranked ? ' · 🔥 ' + TX('Gewertet') : ''}${g.engine ? ' · ' + this.esc(g.engine) : ''}</p>
            ${this.seatsHtml(g.seats, null)}
            ${pickHtml}
            <p class="sub">${TX('Du kannst sofort beitreten – ziehen kannst du, sobald du an der Reihe bist. Bis zu deinem ersten Zug kannst du ohne Folgen wieder aussteigen.')}</p>
            <button class="btn wide primary" onclick="ASYNC.join()">${TX('Beitreten')}</button>
            <button class="btn wide ghost" onclick="ASYNC.showList()">${TX('Zurück')}</button>`);
        this.joinAbilities();
    },

    joinAbilities: function () {
        const sel = $('mpa-jab'), civ = $('mpa-jciv') && this.civ($('mpa-jciv').value);
        if (!sel || !civ) return;
        sel.innerHTML = `<option value="random">${TX('Zufall')}</option>` +
            civ.abilities.map(a => `<option value="${a.k}" ${a.k === 'basis' ? 'selected' : ''}>${this.esc(a.n)}</option>`).join('');
    },

    join: async function () {
        const j = this.joining;
        if (!j) return;
        try {
            await this.api(`/${j.id}/join`, {
                code: j.code, civ: $('mpa-jciv') ? $('mpa-jciv').value : undefined,
                pos: $('mpa-jpos') ? +$('mpa-jpos').value : undefined,
                ability: $('mpa-jab') ? $('mpa-jab').value : undefined,
            });
            this.open(j.id);
        } catch (e) { toast(e.message); }
    },

    decline: async function (id) {
        try { await this.api(`/${id}/decline`, {}); this.showList(); } catch (e) { toast(e.message); }
    },

    showInvite: function (id, code) {
        const back = MP.asyncId === id ? 'onclick="ASYNC.reopenModal()"' : 'onclick="ASYNC.showList()"';
        modal(TX('Mitspieler einladen'), `
            <p>${TX('Code zum Weitergeben:')} <b style="font-family:monospace;font-size:16px">${code}</b></p>
            <p class="sub">${TX('Oder Link:')} <span id="mpa-inv-link" style="user-select:all">${this.esc(MP.inviteUrl(code))}</span></p>
            <button class="btn wide" onclick="MP.shareInvite('${this.esc(code)}')">🔗 ${TX('Einladungslink teilen')}</button>
            <label class="row"><span>${TX('Benutzername')}</span><input type="text" id="mpa-inv-name"></label>
            ${typeof FRIENDS !== 'undefined' ? FRIENDS.chipsHtml('mpa-inv-name') : ''}
            <button class="btn wide primary" onclick="ASYNC.invite('${id}')">${TX('Einladen')}</button>
            <button class="btn wide ghost" ${back}>${TX('Zurück')}</button>`);
    },

    reopenModal: function () {
        if (this.view && ['setup', 'placement'].includes(this.view.status)) this.apply(this.view);
        else closeModal();
    },

    invite: async function (id) {
        const name = ($('mpa-inv-name') && $('mpa-inv-name').value || '').trim();
        if (!name) return toast(TX('Bitte einen Benutzernamen eingeben.'));
        try { await this.api(`/${id}/invite`, { username: name }); toast(TX('%s ist eingeladen.', name)); $('mpa-inv-name').value = ''; }
        catch (e) { toast(e.message); }
    },

    leave: async function (id) {
        if (!confirm(TX('Dieses Rundenspiel verlassen?'))) return;
        try { await this.api(`/${id}/leave`, {}); this.close(); show('screen-menu'); this.showList(); } catch (e) { toast(e.message); }
    },

    cancel: async function (id) {
        if (!confirm(TX('Dieses Rundenspiel für alle abbrechen?'))) return;
        try { await this.api(`/${id}/cancel`, {}); this.close(); show('screen-menu'); this.showList(); } catch (e) { toast(e.message); }
    },

    // ── Open a game ──────────────────────────────────────────────────────────
    open: async function (id) {
        if (!(await this.requireLogin())) return;
        await MP.connect();
        MP.socket.emit('async:open', { id }, res => {
            if (res && res.error === 'Bitte anmelden.' && MP.user && !this._retried) {
                // the socket was opened before logging in – reconnect with the session cookie
                this._retried = true;
                MP.socket.disconnect(); MP.socket = null;
                return this.open(id);
            }
            this._retried = false;
            if (!res || res.error) return toast(res && res.error ? TXS(res.error) : TX('Fehler'));
            if (ASYNC.switchVersion(id, res.view.engine)) return;
            this.enter(res.view);
        });
    },

    /**
     * Rundenspiele are played with the version they were started on. The server runs that
     * engine; the page has to match: games from an older version open in that game at
     * /<version>/ (OLD_VERSIONS), all others in the current game at /. Returns true when the
     * page is being switched.
     */
    switchVersion: function (id, engineVersion) {
        const here = OLD_VERSIONS.includes(APP_VERSION_HERE) ? APP_VERSION_HERE : null;
        const want = OLD_VERSIONS.includes(engineVersion) ? engineVersion : null;
        if (here === want) return false;
        location.href = (want ? '/' + want + '/' : '/') + '?async=' + encodeURIComponent(id);
        return true;
    },

    reload: function () {
        if (!MP.asyncId || !MP.socket) return;
        MP.socket.emit('async:open', { id: MP.asyncId }, res => { if (res && res.view) this.apply(res.view); });
    },

    enter: function (view) {
        MP.active = true;
        MP.asyncId = view.id;
        MP.spectator = view.mySlot == null;          // a public game opened to watch
        MP.sessionId = null;
        MP.renderLobby = null;
        MP.lobbyIndex = view.mySlot;
        MP.lastTurnKey = null;
        this.view = null;
        this.placing = false;
        const credBox = $('mp-cred-box');
        if (credBox) credBox.textContent = view.mySlot == null ? `👁 ${TX('Zuschauer')} · ${TX('Liste')}` : TX('Rundenspiel %s · Liste', view.joinCode);
        this.apply(view);
    },

    /** Leave the game view (the game itself goes on). `stay`: on this page (into a live lobby). */
    close: function (stay) {
        if (MP.socket && MP.asyncId) MP.socket.emit('async:close', {});
        MP.clearScenes();
        MP.asyncId = null;
        MP.nextIds = [];
        MP._nextAt = 0;                 // the list is gone: the next game opened asks again at once
        MP.drawNextGame();
        MP.active = false;
        MP.spectator = false;
        this.view = null;
        this.placing = false;
        document.body.classList.remove('mp-waiting');
        const credBox = $('mp-cred-box');
        if (credBox) credBox.textContent = '';
        // older versions are only there for Rundenspiele started on them – afterwards back to the current game
        if (!stay && OLD_VERSIONS.includes(APP_VERSION_HERE)) { location.href = '/'; return; }
    },

    apply: function (view) {
        const prev = this.view;
        this.view = view;
        MP.lastStats = view.stats || null;            // a finished game: its statistics (client/stats.js)
        MP.lastRecord = view.record || null;          // … and its stored match with the replay (client/replay.js)
        // the end screen is already up (the own last move ended the game on this device before the
        // server's finished view came): give it the statistics and the match now, not on the next open
        if (typeof ENDSCREEN !== 'undefined' && $('hce-panel')) {
            if (view.stats && !ENDSCREEN.stats) ENDSCREEN.add(view.stats);
            if (view.record) ENDSCREEN.setRecord(view.record);
        }
        MP.players = view.seats.map(s => ({ index: s.slot, name: s.name, civ: s.civ, userId: s.replaced ? null : s.userId, isBot: s.kind === 'bot' || (s.kind === 'ki' && !s.replaced), resigned: !!s.resigned }));
        if (view.state && view.state.over) MP.translateOver(view.state.over);
        const toastEl = document.querySelector('.mp-waiting-toast');
        if (toastEl) toastEl.textContent = MP.spectator ? TX('Du schaust zu') : view.waitingFor ? TX('Warte auf %s …', HC_I18N.label(view.waitingFor)) : TX('Warte auf deinen Zug...');

        if (view.status === 'cancelled') {
            toast(TX('Das Rundenspiel wurde abgebrochen.'));
            this.close(); show('screen-menu'); return this.showList();
        }
        if (view.status === 'setup') return this.waitingModal(view, TX('Das Spiel beginnt, sobald alle beigetreten sind.'));
        if (view.status === 'placement') {
            if (view.placement.placed) {
                this.placing = false;
                return this.waitingModal(view, TX('Dein Startplättchen liegt. Aufgedeckt wird, wenn alle gelegt haben.'));
            }
            if (!this.placing) this.startPlacement(view);
            return;
        }
        if (view.status === 'civdraft') {
            // F34: the nation draft – the live dialog with the Rundenspiel's seats (no clock: the turn deadline counts)
            MP.civDraft = Object.assign({}, view.civdraft, { seats: view.seats.map(s => ({ index: s.slot, name: s.name, kind: s.kind })), turn: null });
            MP.civDraftAt = Date.now();
            return MP.drawCivDraft();
        }
        MP.civDraft = null;
        if (view.status === 'draft') {
            closeModal();
            draftState = { cfg: null, V: view.draft.V, D: view.draft.D };
            if (!$('screen-draft').classList.contains('show')) show('screen-draft');
            return drawDraft();
        }
        // playing / finished
        this.placing = false;
        const fresh = !prev || !['playing', 'finished'].includes(prev.status) || !$('screen-game').classList.contains('show');
        MP.playerIndex = view.myIndex;
        MP.takeSummary(view.summary);                 // "since your last turn" – needs our index
        // What the others did as scenes (client/scenes.js): the server sends everything since our
        // last turn; played is only what this device has not shown yet (sceneSeen)
        const sc = view.scenes, seen = this.sceneSeen(view.id);
        if (sc) this.sceneSeen(view.id, sc.to);
        if (fresh) {
            closeModal();
            if (typeof draftState !== 'undefined') draftState = null;
            placeState = null;
            S = view.state;
            MP.lastTurnKey = S.round + ':' + S.cur;
            MP.lastTurn = S.cur;
            MP.syncTurnBlocker();
            MP.clearScenes();
            startGameScreen();
            MP.updateHudDelayed();
                MP.updatePlayerList();
            // opened in our turn: the away time plays first; otherwise it is only marked as seen
            const mine = S.cur === MP.playerIndex && !S.over;
            MP.queueScenes(sc, sc && mine ? Math.max(sc.from, seen == null ? -1 : seen) : null,
                () => { if (mine) MP.animDeinZug(); });
        } else {
            MP.queueScenes(sc, sc ? Math.max(sc.from, seen == null ? sc.from : seen) : null, () => MP.applyState(view.state));
        }
    },

    /** The last scene this device has shown of a Rundenspiel (read, or with `n` write). */
    sceneSeen: function (id, n) {
        const key = 'hochciv.scenes.' + id;
        try {
            if (n == null) { const v = localStorage.getItem(key); return v == null ? null : +v; }
            localStorage.setItem(key, String(n));
        } catch (_) { }
        return n == null ? null : n;
    },

    waitingModal: function (view, text) {
        const c = view.config;
        const me = view.seats.find(s => s.slot === view.mySlot);
        const host = view.isHost;
        modal(TX('Rundenspiel'), `
            <p><b>${this.mapName(c.mapKey, c)}</b> · ${MP.civModeLabel(c)} · ${ASYNC.countText(c)}${c.ranked ? ' · 🔥 ' + TX('Gewertet') : ''}${view.engine ? ' · ' + this.esc(view.engine) : ''}</p>
            ${this.seatsHtml(view.seats, view.mySlot)}
            <p>${text}</p>
            ${view.waitingFor ? `<p class="sub">${TX('Wartet auf: %s', this.esc(HC_I18N.label(view.waitingFor)))}</p>` : ''}
            ${view.freeSeats.length ? `<button class="btn wide" onclick="ASYNC.showInvite('${view.id}', '${view.joinCode}')">${TX('Mitspieler einladen (Code %s)', view.joinCode)}</button>` : ''}
            <button class="btn wide primary" onclick="ASYNC.close(); show('screen-menu'); ASYNC.showList()">${TX('Zur Liste')}</button>
            ${view.status === 'setup' && host ? `<button class="btn wide ghost" onclick="ASYNC.cancel('${view.id}')">${TX('Spiel abbrechen')}</button>` : ''}
            ${view.status === 'setup' && !host && me ? `<button class="btn wide ghost" onclick="ASYNC.leave('${view.id}')">${TX('Spiel verlassen')}</button>` : ''}`);
    },

    // ── Start tile placement (tile maps) ─────────────────────────────────────
    startPlacement: function (view) {
        const pl = view.placement;
        const seat = pl.plan.seats.find(s => s.idx === view.mySlot);
        if (!seat) return this.waitingModal(view, TX('Warte auf die anderen Spieler.'));
        closeModal();
        this.placing = true;
        placeState = {
            cfg: { players: pl.players, wonders: pl.wonders, events: pl.events, startPlayer: pl.startPlayer }, plan: pl.plan, rnd: mapRng(1),
            setup: pl.setup, queue: [seat], at: 0, o: 0, cell: null, done: false,
        };
        show('screen-place');
        placeStep();
        // "Fertig" is bound to placeConfirm at boot – route it to the server while placing
        $('pl-ok').onclick = () => (ASYNC.placing && MP.asyncId ? ASYNC.confirmPlacement() : placeConfirm());
        if ($('pl-world')) $('pl-world').onclick = placeWorldView;
        if ($('pl-tech')) $('pl-tech').onclick = placeTechView;
    },

    confirmPlacement: function () {
        const st = placeState;
        if (!st) return;
        if (st.cell == null) return toast(TX('Erst die Hauptstadt setzen.'));
        MP.socket.emit('async:place', { id: MP.asyncId, o: st.o, cell: st.cell }, res => {
            if (res && res.error) return toast(TXS(res.error));
            toast(TX('Startplättchen gelegt.'));
        });
    },
};

// ── Language ────────────────────────────────────────────────────────────────
/* The legal texts exist in German only – in English the link texts say so (client/i18n.js). */
MP.drawLegalFooter = function () {
    const footer = $('mp-legal-footer');
    if (!footer) return;
    const link = (href, text) => `<a href="${href}" target="_blank" style="color:inherit">${text}</a>`;
    footer.innerHTML = `&copy; 2026 Hochciv Multiplayer. ${TX('Alle Rechte vorbehalten.')} |
        ${link('/datenschutzerklaerung.html', TX('Datenschutzerklärung'))} |
        ${link('/nutzungsbedingungen.html', TX('Nutzungsbedingungen'))} |
        ${link('/impressum.html', TX('Impressum'))}${MP.discordInvite ? ' | ' + link(escHtml(MP.discordInvite), 'Discord') : ''}`;
};
/* Site settings control the Arena entry point and the Discord invite. The invite is only shown
   outside the Discord Activity, where the players are already in Discord. */
MP.IN_ACTIVITY = new URLSearchParams(location.search).has('frame_id') || /\.discordsays\.com$/.test(location.hostname);
MP.loadSiteSettings = async function () {
    let site = {};
    try {
        const r = await fetch(`${this.serverUrl}/api/settings`, { cache: 'no-cache' });
        if (r.ok) site = await r.json();
    } catch (_) { /* keep the default navigation */ }
    this.ladderPlacement = site.ladderPlacement === 'main-menu' ? 'main-menu' : 'leaderboard';
    this.drawLadderButton();
    if (this.IN_ACTIVITY) return;
    this.discordInvite = site.discordInvite || null;
    this.drawDiscordButton();
    this.drawLegalFooter();
};
MP.drawLadderButton = function () {
    const ranking = $('mp-ranking-btn');
    if (!ranking || this.ladderPlacement !== 'main-menu') return;
    const btn = document.createElement('button');
    btn.className = 'btn';
    btn.id = 'mp-bot-ladder-btn';
    btn.textContent = TX('Arena');
    btn.onclick = () => RANKING.openLadder();
    ranking.after(btn);
};
MP.drawDiscordButton = function () {
    let btn = $('mp-discord-btn');
    if (!this.discordInvite) { if (btn) btn.remove(); return; }
    const mNew = $('m-new');
    if (!btn) {
        if (!mNew) return;
        btn = document.createElement('button');
        btn.className = 'btn';
        btn.id = 'mp-discord-btn';
        btn.onclick = () => window.open(MP.discordInvite, '_blank', 'noopener');
        mNew.parentNode.insertBefore(btn, $('m-continue'));
    }
    btn.textContent = '💬 ' + TX('Discord-Server');
    btn.title = TX('Tritt unserem Discord-Server bei: Mitspieler finden, Neuigkeiten, Feedback');
};
/* Main menu: the ways into a game stay big (Erstes Spiel, Spiel fortsetzen, Neues Spiel,
   Multiplayer); tutorial, statistics, editor, rules, settings and loading go into a compact grid
   below. The buttons keep their ids and handlers, only their place changes. */
MP.arrangeMenu = function () {
    const actions = document.querySelector('#screen-menu .menu-actions');
    if (!actions || $('mp-menu-more')) return;
    // Up to v101 "Spiel fortsetzen" came after "Neues Spiel" – it goes up next to "Erstes Spiel".
    // Since v102 the game puts it on top itself (and makes it the red button when there is a save).
    const cont = $('m-continue'), first = $('m-first');
    if (cont && first && (first.compareDocumentPosition(cont) & Node.DOCUMENT_POSITION_FOLLOWING)) first.after(cont);
    const more = document.createElement('div');
    more.id = 'mp-menu-more';
    ['m-tutorial', 'mp-overall-btn', 'mp-ranking-btn', 'm-editor', 'mp-maps-btn', 'm-rules', 'm-options', 'm-load'].forEach(id => {
        const b = $(id);
        if (!b) return;
        b.classList.add('btn');                // since v102 Regeln, Editor and Laden are plain links
        more.appendChild(b);
    });
    actions.after(more);
    // v102+ has its own row of small links (Regeln · Karte bearbeiten · Spielstand laden) –
    // they are in the grid now, so the empty row goes
    const links = document.querySelector('#screen-menu .menu-links');
    if (links && !links.children.length) links.hidden = true;
    // one red button on the page: the game's own choice (Erstes Spiel, or Spiel fortsetzen since v102)
    const live = $('mp-live-btn');
    if (live) live.classList.remove('primary');
};
/* The game's language buttons (switchLang in ui.js) redraw the game's own texts – this redraws
   what mp.js has put on the page. Modals are closed by switchLang anyway. */
MP.applyLang = function () {
    const set = (id, text) => { const el = $(id); if (el) el.textContent = text; };
    set('mp-live-btn', TX('Multiplayer'));
    set('mp-overall-btn', TX('Statistiken'));
    set('mp-ranking-btn', '🏆 ' + TX('Rangliste'));
    set('mp-bot-ladder-btn', TX('Arena'));
    if ($('mp-discord-btn')) this.drawDiscordButton();
    set('mp-maps-btn', TX('Karten entdecken'));
    set('mp-players-title', TX('Spieler'));
    set('dc-group-btn', TX('Mit der Discord-Gruppe spielen'));      // activity/bridge.js
    const wait = document.querySelector('.mp-waiting-toast');
    if (wait && !MP.asyncId) wait.textContent = TX('Warte auf deinen Zug...');
    const cred = document.querySelector('#mp-cred-wrapper .res');
    if (cred) cred.title = TX('Lobby Zugangsdaten');
    set('mp-afk-text', TX('Die KI spielt für dich, weil du dreimal nicht gezogen hast.'));
    set('mp-afk-btn', TX('Ich bin zurück'));
    const clock = $('mp-turn-clock');
    if (clock) clock.title = TX('Zeit für diesen Zug');
    const sumBtn = $('mp-summary-btn');
    if (sumBtn) sumBtn.title = TX('Seit deinem letzten Zug');
    document.documentElement.style.setProperty('--mp-on-turn', JSON.stringify(' ◂ ' + TX('am Zug')));
    [['--mp-lbl-players', 'Spieler'], ['--mp-lbl-chat', 'Chat']]
        .forEach(([v, t]) => document.documentElement.style.setProperty(v, JSON.stringify(TX(t))));
    if (this.joinCode) this.showCred();
    this.drawLegalFooter();
    if ($('mp-main-auth-container') && $('mp-main-auth-container').innerHTML) this.drawMainMenuAuth();
    ASYNC.drawBadge();
    if (typeof CHAT !== 'undefined') CHAT.applyLang();
};
const originalSwitchLang = window.switchLang;
if (originalSwitchLang) {
    window.switchLang = function () {
        const r = originalSwitchLang.apply(this, arguments);
        MP.applyLang();
        return r;
    };
}

// ?async=<id> links from e-mails; Rundenspiele are in the multiplayer menu (MP.showLobby)
window.addEventListener('DOMContentLoaded', () => {
    const mNew = $('m-new');
    // Menu button "Statistiken": win rates over all matches (client/gamestats.js)
    if (mNew && !$('mp-overall-btn') && typeof GAMESTATS !== 'undefined') {
        const btn = document.createElement('button');
        btn.className = 'btn';
        btn.id = 'mp-overall-btn';
        btn.textContent = TX('Statistiken');
        btn.onclick = () => GAMESTATS.open();
        mNew.parentNode.insertBefore(btn, $('m-continue'));
    }
    // Menu button "Rangliste": seasons, tiers, the top 100 (client/ranking.js)
    if (mNew && !$('mp-ranking-btn') && typeof RANKING !== 'undefined') {
        const btn = document.createElement('button');
        btn.className = 'btn';
        btn.id = 'mp-ranking-btn';
        btn.textContent = '🏆 ' + TX('Rangliste');
        btn.onclick = () => RANKING.open(null);
        mNew.parentNode.insertBefore(btn, $('m-continue'));
    }
    MP.arrangeMenu();
    MP.applyLang();
    MP.siteSettingsReady = MP.loadSiteSettings();
    // Tap the code box in the HUD to go back to the list (the game goes on)
    const cred = $('mp-cred-wrapper');
    if (cred) cred.addEventListener('click', () => {
        if (!MP.asyncId) return;
        ASYNC.close(); show('screen-menu'); ASYNC.showList('running');
    });
    // In-game menu (☰) of a multiplayer game: "Zurück zum Hauptmenü" instead of "Spiel beenden"
    // (which would wipe the local single-player save). A Rundenspiel goes on without us, a live
    // game, a watched game or a replay is left. Deferred so ui.js has built the modal.
    const gMenu = $('g-menu');
    if (gMenu) gMenu.addEventListener('click', () => setTimeout(() => {
        if (!MP.active) return;
        const quit = $('mm-quit');
        if (!quit || $('mm-async-menu')) return;
        const btn = document.createElement('button');
        btn.className = 'btn wide primary';
        btn.id = 'mm-async-menu';
        btn.textContent = TX('Zurück zum Hauptmenü');
        btn.onclick = MP.asyncId
            ? () => { closeModal(); ASYNC.close(); show('screen-menu'); ASYNC.refreshBadge(); }
            : () => { location.href = location.pathname; };
        quit.parentNode.insertBefore(btn, quit);
        if (MP.canResign()) {
            const r = document.createElement('button');
            r.className = 'btn wide ghost';
            r.id = 'mm-resign';
            r.textContent = '🏳 ' + TX('Aufgeben');
            r.onclick = () => MP.resign();
            quit.parentNode.insertBefore(r, btn.nextSibling);
        }
        if (typeof ALERTS !== 'undefined') {
            const snd = document.createElement('button');
            snd.className = 'btn wide ghost';
            snd.id = 'mm-sound';
            const label = () => { snd.textContent = ALERTS.soundOn() ? '🔔 ' + TX('Töne: an') : '🔕 ' + TX('Töne: aus'); };
            label();
            snd.onclick = () => { ALERTS.setSound(!ALERTS.soundOn()); label(); };
            quit.parentNode.insertBefore(snd, quit);
        }
        // the host of a live game: pause, continue as a Rundenspiel (client/pause.js)
        if (typeof PAUSE !== 'undefined') PAUSE.menu(quit.parentNode, quit);
        quit.remove();
    }, 0));
    MP.fetchUser().then(() => {
        ASYNC.refreshBadge();
        if (typeof FRIENDS !== 'undefined') FRIENDS.start();      // online for friends (client/friends.js)
        const params = new URLSearchParams(location.search);
        // Back from Google/Discord: the server redirects here with ?oauth=<result>
        const oauth = params.get('oauth');
        if (oauth === 'mfa') {
            // A new Google/Discord link or a re-confirmation: the second factor is still missing
            history.replaceState(null, '', location.pathname);
            MP.showAuthModal(true);
        } else if (oauth) {
            history.replaceState(null, '', location.pathname);
            const OAUTH_MESSAGES = {
                ok: MP.user ? TX('Angemeldet als %s.', MP.user.username) : TX('Anmeldung erfolgreich.'),
                linked: TX('Konto erfolgreich verknüpft.'),
                failed: TX('Anmeldung abgebrochen oder abgelehnt.'),
                taken: TX('Dieses Google-/Discord-Konto ist bereits mit einem anderen Hochciv-Konto verknüpft.'),
                banned: TX('Dieses Konto ist gesperrt.'),
                merge_async: TX('Dein Discord-Konto hat noch laufende Rundenspiele. Beende sie zuerst und verknüpfe danach erneut.'),
                state: TX('Die Anmeldung ist abgelaufen. Bitte starte sie erneut.'),
                reauth: TX('Bitte bestätige zuerst auf der Kontoseite deine Identität und verknüpfe danach erneut.'),
                error: TX('Bei der Anmeldung ist ein Fehler aufgetreten. Bitte versuche es erneut.'),
            };
            toast(OAUTH_MESSAGES[oauth] || OAUTH_MESSAGES.error);
            if (MP.renderMainMenuAuth) MP.renderMainMenuAuth();
        }
        const id = params.get('async');
        const replay = params.get('replay');
        const join = params.get('join');
        if (join && OLD_VERSIONS.includes(APP_VERSION_HERE)) {
            location.replace('/' + location.search);   // invites always open the current version
        } else if (join) {
            history.replaceState(null, '', location.pathname);
            MP.openInvite(join, params.get('pw'));
        } else if (replay && typeof REPLAY !== 'undefined') {
            history.replaceState(null, '', location.pathname);
            REPLAY.open(replay, params.get('turn'));
        } else if (id) {
            history.replaceState(null, '', location.pathname);
            ASYNC.open(id);
        } else if (OLD_VERSIONS.includes(APP_VERSION_HERE)) {
            location.replace('/');           // /v98/ only opens Rundenspiele and replays of that version
        }
    });

    const style = document.createElement('style');
    style.textContent = `
        .mph-sound { display:flex; align-items:center; gap:6px; font-size:13px; color:var(--ink-soft); margin:10px 0 0; cursor:pointer; }
        .mph-sound input { width:auto; margin:0; }
        .mp-ready-yes { color:#2e6b34; font-weight:600; white-space:nowrap; }
        .mp-ready-no { opacity:.65; }
        .btn.mp-ready-on { background:#2e6b34; color:#fff; border-color:#2e6b34; }
        .mp-ready-hint { text-align:center; margin:8px 0 0; }
        .mp-invite-bar { display:flex; align-items:center; gap:10px; flex-wrap:wrap; margin:-4px 0 12px; clear:both; }
        .mp-invite-bar .btn { flex:0 0 auto; width:auto; margin:0; white-space:nowrap; }
        .mp-invite-bar .sub { font-size:12px; flex:1 1 180px; }
        .mp-settings { background:#f4ebd8; padding:10px; border-radius:4px; margin-bottom:15px; }
        .mpa-badge { display:inline-block; background:#c0392b; color:#fff; border-radius:10px; padding:0 7px; font-size:12px; font-weight:bold; line-height:18px; }
        /* Main menu (MP.arrangeMenu): login bar on top, the secondary buttons in a grid */
        #mp-main-auth-container { position:absolute; top:0; left:0; right:0; z-index:1000; display:flex; justify-content:flex-end; align-items:center; padding:12px 20px; }
        .mp-auth { display:flex; align-items:center; gap:10px; font-size:14px; color:var(--ink-soft); }
        .mp-auth b { color:var(--ink); }
        .mp-auth-soft { opacity:.75; }
        .mp-auth .btn { flex:0 0 auto; margin:0; padding:6px 12px; font-size:13px; box-shadow:none; }
        #mp-menu-more { display:grid; grid-template-columns:1fr 1fr; gap:8px; margin-top:16px; padding-top:16px; border-top:1px solid var(--rule); }
        #mp-menu-more .btn { padding:10px 12px; font-size:14px; background:transparent; box-shadow:none; }
        #screen-menu .btn:not(.primary):not([disabled]):hover { background:var(--paper); border-color:var(--ink-soft); }
        #screen-menu .btn.primary:hover { filter:brightness(1.08); }

        /* Multiplayer menu (MP.showLobby): name, the three new games, then the tabs "Laufend" / "Offen" */
        .mph { animation:mph-in .18s ease-out; }
        @keyframes mph-in { from { opacity:0; transform:translateY(6px); } to { opacity:1; transform:none; } }
        @keyframes mph-fade { from { opacity:0; } to { opacity:1; } }
        .mph input[type=text], .mph input[type=number] { min-width:0; padding:8px 10px; border:1px solid var(--rule); border-radius:8px; background:#fffdf6; font-size:15px; }
        .mph input[type=text]:focus, .mph input[type=number]:focus { outline:none; border-color:var(--red); box-shadow:0 0 0 3px rgba(157,59,47,.15); }
        .mph input[type=number] { -moz-appearance:textfield; }
        .mph input[type=number]::-webkit-inner-spin-button, .mph input[type=number]::-webkit-outer-spin-button { -webkit-appearance:none; margin:0; }
        .mph .btn { margin:0; width:auto; }
        .mph .sub { font-size:13px; color:var(--ink-soft); margin:0 0 8px; line-height:1.45; }
        .mph-name { display:flex; gap:10px; align-items:center; margin-bottom:12px; font-size:13px; font-weight:600; color:var(--ink-soft); }
        .mph-name input { flex:0 1 220px; color:var(--ink); font-weight:500; }
        /* a grid: with flex:1 1 0 the buttons stay wider than .mph-ranked by their padding */
        .mph-new { display:grid; grid-auto-flow:column; grid-auto-columns:minmax(0, 1fr); gap:10px; align-items:start; margin-bottom:18px; }
        .mph-mode { display:flex; flex-direction:column; justify-content:center; gap:3px; min-height:72px; text-align:left; padding:12px 14px; font-weight:600; }
        .mph-mode small { font-size:12px; font-weight:400; line-height:1.35; opacity:.75; }
        .mph-mode:not([disabled]):hover { filter:brightness(1.04); }
        .mph-mode.primary:not([disabled]):hover { filter:brightness(1.1); }
        /* the player-bot switch belongs to the ranked search only (lobbies have their own) */
        .mph-ranked { display:flex; flex-direction:column; gap:6px; }
        .mph-more { display:flex; gap:10px; margin:-8px 0 16px; }
        .mph-more .btn { flex:1 1 0; min-width:0; min-height:0; padding:10px 14px; }
        .mph-ranked .btn { flex:1 1 auto; }
        .mph-bots { display:flex; gap:6px; align-items:center; font-size:12px; color:var(--ink-soft); cursor:pointer; }
        .mph-rank-link { display:inline-block; font-size:12px; margin-top:4px; color:var(--ink-soft); }
        .mph-bots input[type=checkbox] { width:18px; height:18px; flex:0 0 auto; margin:0; }
        .mph-tabs { display:flex; border-bottom:1px solid var(--rule); margin-bottom:12px; }
        .mph-tab { flex:1; background:none; border:none; border-bottom:3px solid transparent; margin-bottom:-1px; padding:10px 6px; font:inherit; font-weight:600; color:var(--ink-soft); cursor:pointer; transition:color .15s, border-color .15s; }
        .mph-tab:hover { color:var(--ink); }
        .mph-tab.on { color:var(--red); border-bottom-color:var(--red); }
        .mph-count:not(:empty) { display:inline-block; min-width:18px; border-radius:9px; padding:0 5px; font-size:12px; line-height:18px; background:var(--parchment); color:var(--ink-soft); }
        .mph-count.hot { background:#c0392b; color:#fff; }
        /* both tabs keep one height while loading and switching – the dialog does not jump */
        .mph-panes { display:grid; min-height:240px; }
        .mph-pane { grid-area:1 / 1; min-width:0; }
        .mph-pane.off { visibility:hidden; }
        .mph-pane:not(.off) { animation:mph-fade .15s ease-out; }
        .mph .mpa-h { margin:16px 0 8px; font-size:11px; font-weight:700; letter-spacing:.08em; text-transform:uppercase; color:var(--ink-soft); }
        .mph-empty { padding:12px; border:1px dashed var(--rule); border-radius:8px; text-align:center; }
        .mph .sub.mph-empty { margin:0; }
        .mph-codebox { padding:12px; border-radius:10px; background:var(--paper-2); border:1px solid var(--rule); }
        .mph-code { display:flex; gap:6px; align-items:center; }
        .mph-code input { flex:0 1 170px; width:auto; }
        .mph-code #mp-c { text-transform:uppercase; font-family:var(--mono); letter-spacing:.06em; }
        .mph-code .btn { flex:0 0 auto; }
        .mph .mph-codehint { margin:8px 0 0; font-size:12px; }
        .mph-login { display:flex; gap:10px; align-items:center; justify-content:space-between; padding:12px; border:1px dashed var(--rule); border-radius:8px; }
        .mph .mph-login .sub { margin:0; }
        .mph-login .btn { flex:0 0 auto; }
        .mph .mpa-row { background:#fffdf6; border-color:var(--rule); border-radius:8px; }
        .mph .mpa-notify { border-top-color:var(--rule); }
        .mph .row { font-size:14px; }
        .mph a { color:var(--red); }
        /* phones: the new games one below the other, title and line side by side. Not on a page a kept
           version turned (html.turn, v102–v110, phone held upright in a game): the query measures the screen,
           the turned page is as wide as the screen is tall. */
        @media (max-width:640px) {
            html:not(.turn) .mph-new { grid-auto-flow:row; align-items:stretch; gap:8px; }
            html:not(.turn) .mph-more { flex-direction:column; gap:8px; }
            html:not(.turn) .mph-more .btn { flex:0 0 auto; }
            html:not(.turn) .mph-mode { min-height:0; padding:10px 14px; }
            html:not(.turn) .mph-name input { flex:1 1 auto; }
            html:not(.turn) .mph-code { flex-wrap:wrap; }
            html:not(.turn) .mph-code input { flex:1 1 40%; }
            html:not(.turn) .mph-code .btn { flex:1 1 auto; }
            html:not(.turn) .mph-panes { min-height:180px; }
        }
        @media (prefers-reduced-motion:reduce) { .mph, .mph-pane { animation:none !important; } }
        .mph-kind { display:inline-block; font-size:11px; padding:1px 6px; border-radius:4px; background:#e4dbbe; color:#6f6551; vertical-align:1px; }
        .mph-kind.live { background:#3b7d4f; color:#fff; }
        .mpa-h { margin:14px 0 6px; }
        .mpa-row { border:1px solid rgba(0,0,0,.15); border-radius:6px; padding:8px 10px; margin-bottom:8px; background:rgba(255,255,255,.4); }
        .mpa-row.turn { border-color:#c0392b; box-shadow:0 0 0 1px #c0392b inset; }
        .mpa-row.ended.won { border-color:#c8952c; box-shadow:0 0 0 1px #c8952c inset, 0 0 14px rgba(200,149,44,.35); }
        .mpa-row.ended.lost { border-color:#7a6a58; }
        .mpa-badge.won { background:linear-gradient(135deg,#f5d76e,#c8952c); color:#3a2300; }
        .mpa-badge.lost { background:#6b5d50; }
        .mpa-title { font-size:14px; }
        .mpa-c { float:right; font-family:monospace; opacity:.6; }
        .mpa-traits { font-size:12px; color:var(--ink-soft); margin:3px 0 2px; line-height:1.4; }
        /* filters of the open games: search and a button, the selects fold out below */
        .mph-filter { margin:12px 0 0; }
        .mph-f-bar { display:flex; gap:6px; align-items:center; }
        .mph .mph-f-bar input[type=search] { flex:1 1 auto; min-width:0; padding:8px 10px; border:1px solid var(--rule); border-radius:8px; background:#fffdf6; font:inherit; font-size:14px; }
        .mph .mph-f-bar input[type=search]:focus { outline:none; border-color:var(--red); box-shadow:0 0 0 3px rgba(157,59,47,.15); }
        .mph .mph-f-toggle, .mph .mph-f-foot .btn { flex:0 0 auto; width:auto; }
        .mph-f-toggle { display:inline-flex; gap:6px; align-items:center; }
        .mph-f-toggle::after { content:'▾'; font-size:13px; line-height:1; transition:transform .15s; }
        .mph-filter.open .mph-f-toggle::after { transform:rotate(180deg); }
        .mph-f-grid { display:none; grid-template-columns:repeat(3, minmax(0, 1fr)); gap:8px 10px; margin-top:8px; padding:12px; border:1px solid var(--rule); border-radius:10px; background:var(--paper-2); }
        .mph-filter.open .mph-f-grid { display:grid; }
        .mph-f-grid label { display:flex; flex-direction:column; gap:3px; min-width:0; font-size:12px; font-weight:600; color:var(--ink-soft); }
        .mph-f-grid select { width:100%; min-width:0; padding:6px 8px; border:1px solid var(--rule); border-radius:8px; background:#fffdf6; color:var(--ink); font:inherit; font-size:13px; font-weight:400; }
        .mph-f-grid select.set { border-color:var(--red); box-shadow:0 0 0 1px var(--red) inset; }
        .mph-f-grid .mph-f-check { flex-direction:row; align-items:center; gap:6px; align-self:end; padding-bottom:6px; cursor:pointer; }
        .mph-f-check input { width:18px; height:18px; margin:0; flex:0 0 auto; }
        .mph-f-foot { grid-column:1 / -1; display:flex; justify-content:space-between; align-items:center; gap:8px; }
        .mph .mph-f-foot .sub { margin:0; }
        @media (max-width:640px) { html:not(.turn) .mph-f-grid { grid-template-columns:repeat(2, minmax(0, 1fr)); padding:10px; } }
        .mpa-seats { display:flex; flex-wrap:wrap; gap:4px 10px; font-size:12px; margin:4px 0; }
        .mpa-seat.me { font-weight:bold; }
        .mp-bot-badge { display:inline-block; font-size:11px; padding:1px 5px; border-radius:4px; background:#3b5f7d; color:#fff; vertical-align:1px; }
        .mp-botfilter { margin:2px 0 8px; }
        .mp-botfilter > summary { cursor:pointer; padding:4px 0; }
        .mp-botfilter-rows { max-height:220px; overflow-y:auto; }
        .mp-botfilter-row[hidden] { display:none; }
        .mp-botfilter-row small { opacity:0.7; }
        .mp-botfilter-search { width:100%; box-sizing:border-box; margin:4px 0; }
        .mp-botfilter-tag { display:inline-block; font-size:10px; padding:0 4px; border-radius:3px; background:#e4ecd8; color:#3c5a1e; }
        .mpa-foot { display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap; font-size:12px; }
        .mpa-foot .btn { width:auto; margin:0; }
        .mpa-notify { margin-top:14px; border-top:1px solid rgba(0,0,0,.1); padding-top:10px; }
        #mp-cred-wrapper { cursor:pointer; }
    `;
    document.head.appendChild(style);
});
// A turned phone or a smaller window: open panels may now cover each other
window.addEventListener('resize', () => MP.fitPanels(MP._lastPanel));
