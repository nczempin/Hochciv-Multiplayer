/**
 * The lobby of a live game, the multiplayer menu (live games and Korrespondenzspiele), joining and
 * invitations, the ready check and the drafts – part of MP (mp.js, CQ-16).
 */
Object.assign(MP, {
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
            if (res && res.error) return toast(TXS(res));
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
        if (m) this.socket.emit('lobby:config', { mapKey: 'eigene', customMap: m }, res => { if (res && res.error) toast(TXS(res)); });
    },
    importCustomMap: function () {
        importMapFile(m => {
            const r = checkCustomMap(m);
            if (r.error) return;                      // importMapFile already says why
            this.socket.emit('lobby:config', { mapKey: 'eigene', customMap: r.map }, res => { if (res && res.error) toast(TXS(res)); });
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
        this.socket.emit('session:rematch', {}, res => { if (res && res.error) toast(TXS(res)); });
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
        toast(data.error ? TXS(data) : TX('Revanche! Ihr seid zurück in der Lobby.'));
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
     * The multiplayer menu: live games and Korrespondenzspiele in one place, in two tabs – "Laufend"
     * (your Korrespondenzspiele, public games to watch) and "Offen" (lobbies and Korrespondenzspiele with a free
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
            ${newGame('mph-async', 'onclick="ASYNC.newGame()"', TX('Neues Korrespondenzspiel'), this.user ? TX('Nacheinander ziehen, wann es dir passt.') : TX('Nur mit Anmeldung.'))}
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
            ${typeof SCENARIO !== 'undefined' ? newGame('mph-scenario', 'onclick="SCENARIO.openHub()"', '🎯 ' + TX('Challenges'), SCENARIO.hubText()) : ''}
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
              <p class="sub mph-codehint">${TX('Live-Spiel: Code und Passwort. Korrespondenzspiel: nur der Code.')}</p>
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
          <button class="btn wide ghost" id="mp-watch-end" onclick="MP.leaveToMenu()">${TX('Zuschauen beenden')}</button>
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
        this.hookLobbyClose();
        render();
    },

    /**
     * The lobby dialog closed with ✕ or a tap beside it: out of the lobby, as before – a reload
     * then doesn't bring it back (MP.resumeGame). Capture phase: the dialog is still open then.
     */
    hookLobbyClose: function () {
        if (this._lobbyCloseHooked) return;
        this._lobbyCloseHooked = true;
        document.addEventListener('click', e => {
            const ov = $('overlay');
            if (!ov || !ov.classList.contains('show') || (e.target !== ov && e.target.id !== 'ov-close')) return;
            if (typeof S !== 'undefined' && S) return;      // in the game: a dialog of the game
            if ($('mp-start-btn') || document.querySelector('#ov-body .mp-ready-hint') || $('mp-watch-end')) this.forgetGame();
        }, true);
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

    /** Menu: load public live games and (logged in) the Korrespondenzspiele, then draw both tabs. */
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
        const loginBox = `<div class="mph-async mph-login"><p class="sub">${TX('Korrespondenzspiele gibt es nur mit Anmeldung.')}</p>
            <button class="btn small" onclick="MP.showAuthModal()">${TX('Anmelden')}</button></div>`;
        const liveErr = live ? '' : `<p class="sub error">${TX('Fehler beim Laden.')}</p>`;
        live = live || [];
        const lobbies = live.filter(l => !l.status || l.status === 'lobby');
        const liveRunning = live.filter(l => l.status && l.status !== 'lobby');

        // Laufend: own Korrespondenzspiele, then public games to watch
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
                    : section(TX('Korrespondenzspiele'), [], TX('Keine laufenden Korrespondenzspiele.'), 'mph-async'))
                + (takenOver.length ? section(TX('Von der KI übernommen'), takenOver.slice(0, 15).map(g => ASYNC.row(g)), '', 'mph-async') : '');
        } else if (!this.user) run += loginBox;
        const watch = liveRunning.map(l => this.liveRow(l)).concat((rs && rs.watch || []).map(g => ASYNC.row(g)));
        run += liveErr + section(TX('Zuschauen'), watch, TX('Gerade läuft kein öffentliches Spiel.'));
        if (rs) run += `<div class="mph-async">
            <p class="sub">${TX('Beendete Korrespondenzspiele findest du in deiner %s.', `<a href="/client/account.html#history">${TX('Spielhistorie')}</a>`)}</p>
            <label class="row mpa-notify"><span>${TX('E-Mail, wenn ich am Zug bin')}</span>
              <input type="checkbox" ${rs.notifyEmail ? 'checked' : ''} onchange="ASYNC.setNotify(this.checked)"></label>
            ${/HochcivApp\//.test(navigator.userAgent) ? `<label class="row"><span>${TX('Push-Nachricht, wenn ich am Zug bin')}</span>
              <input type="checkbox" ${rs.notifyPush ? 'checked' : ''} onchange="ASYNC.setPush(this.checked)"></label>` : ''}
            ${rs.discord ? `<label class="row"><span>${TX('Discord-Nachricht, wenn ich am Zug bin')}</span>
              <input type="checkbox" id="mpa-notify-discord" ${rs.notifyDiscord ? 'checked' : ''} onchange="ASYNC.setDiscord(this.checked)"></label>
              <p class="sub" id="mpa-discord-hint" hidden></p>` : ''}</div>`;

        // Offen: invitations, lobbies and Korrespondenzspiele with a free seat – the last two through the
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
            + (!showRs ? '' : rs ? section(TX('Korrespondenzspiele'), openRs.map(g => ASYNC.row(g)),
                on && allRs.length ? noMatch : TX('Keine öffentlichen Spiele mit freiem Platz.'), 'mph-async')
                : this.user ? '' : `<h4 class="mpa-h mph-async">${TX('Korrespondenzspiele')}</h4>` + loginBox);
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
        // until the player picks a tab: open on "Laufend" when one of their Korrespondenzspiele runs
        if (!this.hubPicked && mine) this.hubShow('running', true);
        ASYNC.badgeCount = turn.length + endedN;
        ASYNC.drawBadge();
    },

    // ── Filters of the open games ──────────────────────────────────────────────
    // Live lobbies and open Korrespondenzspiele through the same filters, one per lobby setting; they
    // stay in localStorage. '' = any.
    FILTER_KEYS: ['kind', 'map', 'empires', 'ki', 'level', 'civs', 'events', 'wonders', 'ranked', 'turn', 'bots'],

    filterDefs: function () {
        const maps = [['plaettchen', TX('Plättchenkarte')]]
            .concat(typeof marathonMap === 'function' ? [['marathon', TX('Marathon')]] : [])
            .concat(typeof checkCustomMap === 'function' ? [['eigene', TX('Eigene Karte')]] : []);
        return {
            kind: [TX('Art'), [['live', TX('Live-Spiele')], ['async', TX('Korrespondenzspiele')]]],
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

    /** One shape for a live lobby (/api/public-sessions) and an open Korrespondenzspiel (ASYNC.row's g). */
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
            // Korrespondenzspiele have days per turn (F19): fewer than 7 count as "with time limit"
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

    /** Menu: join by code – with a password a live game, without one a Korrespondenzspiel. */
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
     * live lobby (gameConfig.playerBotFilter, sent at once) and the Korrespondenzspiel form
     * (ASYNC.form.playerBotFilter, sent with "Erstellen"): `ui` = { id: the element prefix,
     * get(): the filter, set(f) }. The list (GET /api/playerbots) is loaded when it is opened.
     */
    lobbyBotFilterUi: function () {
        return {
            id: 'mp',
            get: () => this.gameConfig.playerBotFilter,
            set: f => {
                if (this.lobbyIndex !== this.hostIndex) return;
                this.socket.emit('lobby:config', { playerBotFilter: f }, res => { if (res && res.error) toast(TXS(res)); });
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
        // stopPropagation: the Korrespondenzspiel form re-reads itself on every change (ASYNC.readForm)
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
        // play the 14-triangle map, so new lobbies no longer set it (older Korrespondenzspiele keep theirs)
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
        this.socket.emit('lobby:config', newConfig, res => { if (res && res.error) toast(TXS(res)); });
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
            if (!res.ok) return toast(data.error ? TXS(data) : TX('Fehler beim Beitritt.'));

            this.sessionId = data.sessionId;
            this.lobbyIndex = data.playerIndex;
            this.joinCode = joinCode.toUpperCase();
            this.password = password;

            this.leaveAsync();          // a live lobby: no Korrespondenzspiel open any more
            await this.connect();

            this.socket.emit('session:connect', {
                sessionId: this.sessionId,
                clientId: this.getClientId(),
                password: this.password
            }, (ack) => {
                if (ack.error) return toast(TXS(ack));
                if (ack.playerIndex !== undefined) this.lobbyIndex = ack.playerIndex;

                this.active = true;
                this.spectator = false;
                this.rememberGame();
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

    // ── Invite link: /?join=CODE&pw=PASSWORD (live game) or /?join=CODE (Korrespondenzspiel) ──
    inviteUrl: function (code, pw) {
        const u = new URL('/', location.origin);
        u.searchParams.set('join', code);
        if (pw) u.searchParams.set('pw', pw);
        return u.href;
    },

    /** Phones: the system's share sheet; elsewhere (or if it fails) the clipboard, then a prompt. */
    shareInvite: async function (code, pw) {
        const url = this.inviteUrl(code, pw);
        const text = pw ? TX('Spiel mit mir HochCiv! Lobby %s', code) : TX('Spiel mit mir ein HochCiv-Korrespondenzspiel! Code %s', code);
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
                return modal(TX('Einladung'), `<div id="mp-invite"><p>${escHtml(info.error ? TXS(info) : TX('Fehler beim Beitritt.'))}</p>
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
            if (!res.ok) return toast(data.error ? TXS(data) : TX('Fehler beim Beitritt.'));
            // over already (#208) – fast bot games end before anyone clicks: the replay instead
            if (data.ended) {
                if (data.gameId && data.replay) {
                    toast(TX('Das Spiel ist schon zu Ende – die Wiederholung wird geöffnet.'));
                    if (typeof REPLAY !== 'undefined') REPLAY.open(data.gameId);
                    else location.href = '/?replay=' + encodeURIComponent(data.gameId);
                } else {
                    toast(TXS({ code: 'game_ended' }));
                    if ($('mph-tabs')) this.hubLoad();               // the stale list: drop the game
                }
                return;
            }
            this.sessionId = data.sessionId;
            this.joinCode = joinCode.toUpperCase();
            this.password = password;
            this.leaveAsync();          // a live lobby: no Korrespondenzspiel open any more
            await this.connect();
            this.socket.emit('session:connect', { sessionId: this.sessionId, clientId: this.getClientId(), password }, ack => {
                if (ack.error) return toast(TXS(ack));
                this.enterSession(ack);
            });
        } catch (e) {
            console.error(e);
            toast(TX('Server nicht erreichbar: %s', e.message));
        }
    },
    /** After session:connect: take over the lobby state (players, settings, host, our seat or spectator). */
    /**
     * Into a live lobby from an open Korrespondenzspiel (an invitation, a friend's lobby, matchmaking):
     * leave its view first – before the socket connects, whose reconnect would open it again –
     * or the page still counts as the Korrespondenzspiel ("next game" button, its updates, no game:start).
     */
    leaveAsync: function () {
        if (this.asyncId) ASYNC.close(true);
    },

    enterSession: function (ack) {
        this.leaveAsync();
        this.active = true;
        this.spectator = !!ack.spectator;
        this.rememberGame();
        this.lobbyIndex = this.spectator ? null : ack.playerIndex;
        if (this.spectator) this.playerIndex = -1;
        this.players = ack.players;
        this.gameConfig = ack.gameConfig || {};
        this.hostIndex = ack.hostIndex !== undefined ? ack.hostIndex : 0;
        this.spectatorCount = ack.spectators || 0;
        this.showCred();
        const lobbyMode = this.spectator ? 'watching' : 'waiting';
        if (ack.status !== 'lobby') toast(TX('Spiel läuft, lade Zustand...'));
        else if (this.setMode) this.setMode(lobbyMode);
        else this.showLobby().then(() => { if (this.active && this.sessionId) this.setMode(lobbyMode); });   // the lobby screen lives in showLobby
    },

    // ── A reload keeps the game ──────────────────────────────────────────────
    // The server keeps a seat whose socket is gone (sockets/live/connect.js: in a running game
    // it waits offline, in a lobby for LOBBY_GRACE_MS). So that a reload – F5, or a phone that
    // reloads a tab left in the background – doesn't drop the player into the main menu, the
    // tab remembers its live game (or lobby, or watched game) or Korrespondenzspiel and opens it again
    // at boot (client/mp/ui.js). sessionStorage: this tab only, like the seat's clientId.
    // Leaving on purpose (MP.leaveToMenu, a kick, logout) forgets it.
    GAME_KEY: 'mp-current-game',
    rememberGame: function () {
        const g = this.asyncId ? { asyncId: this.asyncId }
            : this.sessionId ? { sessionId: this.sessionId, password: this.password, joinCode: this.joinCode } : null;
        if (!g) return;
        try { sessionStorage.setItem(this.GAME_KEY, JSON.stringify(g)); } catch (_) { /* storage off: a reload leaves the game */ }
    },
    forgetGame: function () {
        try { sessionStorage.removeItem(this.GAME_KEY); } catch (_) { /* storage off */ }
    },
    /** Out of the game on purpose: the main menu, as a fresh page. */
    leaveToMenu: function () {
        this.forgetGame();
        location.href = location.pathname;
    },
    /** At boot: back into the game this tab was in before the reload. False when there is none. */
    resumeGame: async function () {
        let g = null;
        try { g = JSON.parse(sessionStorage.getItem(this.GAME_KEY)); } catch (_) { /* none or broken */ }
        if (!g || typeof g !== 'object') { this.forgetGame(); return false; }
        if (typeof g.asyncId === 'string') {
            if (!this.user) { this.forgetGame(); return false; }     // logged out meanwhile: Korrespondenzspiele need a login
            ASYNC.open(g.asyncId);
            return true;
        }
        if (typeof g.sessionId !== 'string') { this.forgetGame(); return false; }
        this.sessionId = g.sessionId;
        this.password = g.password;
        this.joinCode = g.joinCode;
        await this.connect();
        this.socket.emit('session:connect', { sessionId: g.sessionId, clientId: this.getClientId(), password: g.password }, ack => {
            // over, or the seat is gone (kicked, the lobby closed after its grace period): the menu
            if (!ack || ack.error || ack.status === 'finished') {
                this.forgetGame();
                this.sessionId = null;
                if (ack && ack.status === 'finished') toast(TXS({ code: 'game_ended' }));
                return;
            }
            this.enterSession(ack);
        });
        return true;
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

        // Create local config with valid defaults (since Singleplayer UI is bypassed)
        const config = {
            seed: Math.floor(Math.random() * 2 ** 31) | 0,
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
            if (!res.ok) return toast(data.error ? TXS(data) : TX('Fehler beim Hosten.'));

            this.sessionId = data.sessionId;
            this.joinCode = data.joinCode;
            this.password = data.password;
            this.lobbyIndex = 0; // Host is always 0
            this.gameConfig = config;

            this.leaveAsync();          // a live lobby: no Korrespondenzspiel open any more
            await this.connect();

            this.socket.emit('session:connect', {
                sessionId: this.sessionId,
                clientId: this.getClientId(),
                password: this.password
            }, (ack) => {
                if (ack.error) return toast(TXS(ack));
                if (ack.playerIndex !== undefined) this.lobbyIndex = ack.playerIndex;
                this.active = true;
                this.spectator = false;
                this.rememberGame();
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
            if (res && res.error) { toast(TXS(res)); if (this.renderLobby) this.renderLobby(); }
        });
    },

    /** Nation draft (F34): the server's draft as a dialog – positions, picks so far and what is left. */
    drawCivDraft: function () {
        const d = this.civDraft;
        if (!d) return;
        const civ = k => MP.civByKey(k) || { n: k, abilities: [] };
        const abName = (k, a) => (civ(k).abilities.find(x => x.k === a) || { n: a }).n;
        const showAb = !d.noAbility;
        // a Korrespondenzspiel's seat is its slot; a live lobby's the lobby index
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
        const done = res => { if (res && res.error) { toast(TXS(res)); this.drawCivDraft(); } };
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
        this.socket.emit('lobby:ready', { ready }, res => { if (res && res.error) toast(TXS(res)); });
    },
    /** The host's start button: asks first when someone isn't ready yet. */
    startClick: function () {
        const c = this.readyCount();
        if (c.ready < c.of && !confirm(TX('%s von %s Mitspielern sind noch nicht bereit. Trotzdem starten?', c.of - c.ready, c.of))) return;
        this.startGame();
    },

    startGame: function () {
        this.socket.emit('game:start', {}, (ack) => {
            if (ack.error) toast(TXS(ack));
        });
    }
});
