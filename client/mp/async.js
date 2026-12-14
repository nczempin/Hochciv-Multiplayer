// ════════════════════════════════════════════════════════════════════════════
// Korrespondenzspiele – asynchronous games (play by turn)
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
        if (!res.ok) throw new Error(data.error ? TXS(data) : TX('Fehler'));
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

    esc: MPUtil.esc,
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
        if (!res.ok) throw new Error(data.error ? TXS(data) : TX('Fehler'));
        return data;
    },

    requireLogin: async function () {
        await MP.fetchUser();
        if (MP.user) return true;
        toast(TX('Korrespondenzspiele gibt es nur mit Anmeldung.'));
        MP.showAuthModal();
        return false;
    },

    // ── "Your turn" badge on the Multiplayer button ───────────────────────────────────
    refreshBadge: async function () {
        const btn = $('mp-live-btn');
        if (!btn) return;
        let n = 0;
        if (MP.user) {
            // offline or the server away: no badge until the next refresh
            try { const d = await this.api(''); n = d.mine.filter(g => g.yourTurn).length + (d.ended || []).length; } catch (e) { console.debug('[MP] badge:', e); }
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

    /** "Neues Korrespondenzspiel" in the menu: only with an account. */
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
            <div class="mpa-title"><span class="mph-kind">${c.challenge ? '📅 ' + TX('Wochen-Challenge') : c.scenario && typeof SCENARIO !== 'undefined' ? this.esc(SCENARIO.label(c)) : TX('Korrespondenzspiel')}</span> <b>${this.mapName(c.mapKey, c)}</b>${joinable ? '' : ` · ${MP.civModeLabel(c)}${c.ranked ? ' · 🔥 ' + TX('Gewertet') : ''}`}${c.isPublic ? ' · ' + TX('öffentlich') : ''} · ${statusText}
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
            const msg = data.error ? TXS(data) : TX('Speichern fehlgeschlagen');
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
        modal(TX('Neues Korrespondenzspiel'), `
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
            toast(TX('Erstelle Korrespondenzspiel…'));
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
            // a full public game that runs or has ended: the code opens it to watch, as "Zuschauen" in the list
            if (!g.freeSeats.length && g.config && g.config.isPublic && ['playing', 'finished'].includes(g.status)) return this.open(g.id);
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
        modal(TX('Korrespondenzspiel beitreten'), `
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
        if (!confirm(TX('Dieses Korrespondenzspiel verlassen?'))) return;
        try { await this.api(`/${id}/leave`, {}); this.close(); show('screen-menu'); this.showList(); } catch (e) { toast(e.message); }
    },

    cancel: async function (id) {
        if (!confirm(TX('Dieses Korrespondenzspiel für alle abbrechen?'))) return;
        try { await this.api(`/${id}/cancel`, {}); this.close(); show('screen-menu'); this.showList(); } catch (e) { toast(e.message); }
    },

    // ── Open a game ──────────────────────────────────────────────────────────
    open: async function (id) {
        if (!(await this.requireLogin())) return;
        await MP.connect();
        MP.socket.emit('async:open', { id }, res => {
            if (res && res.code === 'please_log_in' && MP.user && !this._retried) {
                // the socket was opened before logging in – reconnect with the session cookie
                this._retried = true;
                MP.socket.disconnect(); MP.socket = null;
                return this.open(id);
            }
            this._retried = false;
            if (!res || res.error) return toast(res && res.error ? TXS(res) : TX('Fehler'));
            if (ASYNC.switchVersion(id, res.view.engine)) return;
            this.enter(res.view);
        });
    },

    /**
     * Korrespondenzspiele are played with the version they were started on. The server runs that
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
        MP.rememberGame();              // a reload opens it again (client/mp/lobby.js)
        MP.lastTurnKey = null;
        this.view = null;
        this.placing = false;
        const credBox = $('mp-cred-box');
        if (credBox) credBox.textContent = view.mySlot == null ? `👁 ${TX('Zuschauer')} · ${TX('Liste')}` : TX('Korrespondenzspiel %s · Liste', view.joinCode);
        this.apply(view);
    },

    /** Leave the game view (the game itself goes on). `stay`: on this page (into a live lobby). */
    close: function (stay) {
        if (MP.socket && MP.asyncId) MP.socket.emit('async:close', {});
        MP.forgetGame();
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
        // older versions are only there for Korrespondenzspiele started on them – afterwards back to the current game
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
            toast(TX('Das Korrespondenzspiel wurde abgebrochen.'));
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
            // F34: the nation draft – the live dialog with the Korrespondenzspiel's seats (no clock: the turn deadline counts)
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
            if (MP.leaveBoard) MP.leaveBoard();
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

    /** The last scene this device has shown of a Korrespondenzspiel (read, or with `n` write). */
    sceneSeen: function (id, n) {
        const key = 'hochciv.scenes.' + id;
        try {
            if (n == null) { const v = localStorage.getItem(key); return v == null ? null : +v; }
            localStorage.setItem(key, String(n));
        } catch (_) { /* no storage (private mode, blocked in a frame): the scenes play again */ }
        return n == null ? null : n;
    },

    waitingModal: function (view, text) {
        const c = view.config;
        const me = view.seats.find(s => s.slot === view.mySlot);
        const host = view.isHost;
        modal(TX('Korrespondenzspiel'), `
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
            if (res && res.error) return toast(TXS(res));
            toast(TX('Startplättchen gelegt.'));
        });
    },
};
