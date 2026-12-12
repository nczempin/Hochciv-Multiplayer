/**
 * Login and account, the buttons and panels mp.js puts on the page, the main menu and the
 * language – part of MP (mp.js, CQ-16).
 */
Object.assign(MP, {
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
                    ${(this.user.capabilities || []).includes('admin.view')      // only admins (utils/roles.js; the page checks it again)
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
            MP.forgetGame();
            window.location.reload();
        } catch (e) {
            console.error('Logout failed', e);
        }
    },
});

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
            /* % of the body: the kept versions v107 and v108 turn the body on phones held upright (html.turn) */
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
        .mp-log-batch-toggle { display: flex; align-items: center; gap: 6px; font-size: 12px; opacity: 0.8; margin: 0 0 8px; cursor: pointer; user-select: none; }
        .mp-log-batch-toggle input { margin: 0; }
        .logline.batch-ts { font-size: 11px; opacity: 0.72; font-variant-numeric: tabular-nums; margin: 1px 0 4px; padding-left: 2px; border-left: 2px solid currentColor; }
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
        // no storage (private mode, blocked in a frame): the list opens again next time
        try { localStorage.setItem('mp-players-open', open ? '1' : '0'); } catch (_) { /* see above */ }
    };
    let playersOpen = true;
    try { playersOpen = localStorage.getItem('mp-players-open') !== '0'; } catch (_) { /* no storage: open */ }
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

// ?async=<id> links from e-mails; Korrespondenzspiele are in the multiplayer menu (MP.showLobby)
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
    // (which would wipe the local single-player save). A Korrespondenzspiel goes on without us, a live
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
            : () => MP.leaveToMenu();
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
        // the host of a live game: pause, continue as a Korrespondenzspiel (client/pause.js)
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
                merge_async: TX('Dein Discord-Konto hat noch laufende Korrespondenzspiele. Beende sie zuerst und verknüpfe danach erneut.'),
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
        const scenario = params.get('scenario');
        if (join && OLD_VERSIONS.includes(APP_VERSION_HERE)) {
            location.replace('/' + location.search);   // invites always open the current version
        } else if (join) {
            history.replaceState(null, '', location.pathname);
            MP.openInvite(join, params.get('pw'));
        } else if (replay && typeof REPLAY !== 'undefined') {
            history.replaceState(null, '', location.pathname);
            REPLAY.open(replay, params.get('turn'), params.get('challenge') === '1');
        } else if (id) {
            history.replaceState(null, '', location.pathname);
            ASYNC.open(id);
        } else if (scenario && typeof SCENARIO !== 'undefined' && !OLD_VERSIONS.includes(APP_VERSION_HERE)) {
            history.replaceState(null, '', location.pathname);
            SCENARIO.open(scenario);              // a shared challenge (client/scenario.js)
        } else if (OLD_VERSIONS.includes(APP_VERSION_HERE)) {
            location.replace('/');           // /v98/ only opens Korrespondenzspiele and replays of that version
        } else if (!MP.IN_ACTIVITY && MP.resumeGame) {
            // reloaded in a game: back into it (client/mp/lobby.js); else a pending login step
            MP.resumeGame().then(resumed => {
                if (!resumed && !MP.user && !oauth && MPUtil.authPending.load()) MP.showAuthModal();
            });
        } else if (!MP.user && !oauth && MPUtil.authPending.load()) {
            // the tab was reloaded while the player fetched a code from their mail (phones do
            // that): the login dialog again, on that step (client/app.js)
            MP.showAuthModal();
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
