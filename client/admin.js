/**
 * The admin page (admin.html): overview (server status, global switches, lobbies), running and
 * finished games, statistics, users, chat reports with the word filter, and – for super admins –
 * the OAuth providers. Shared helpers (esc, tx, navigation, game result dialog) are in
 * account-common.js. Players without the admin role are sent to their account page.
 */
document.addEventListener('DOMContentLoaded', async () => {
    HC_I18N.apply(document);
    let currentUser = null;
    let adminUsers = [];           // the loaded pages of the user list (adminDeleteUser, adminBotLimit)
    let adminUsersTotal = 0;       // how many users match the search on the server

    // Each section loads when it is opened; the overview also every 10 seconds while it is open
    let current = null;
    const LOAD = {
        'tab-admin-dashboard': () => loadDashboard(),
        'tab-admin-running': () => loadAdminRunning(),
        'tab-admin-games': () => loadAdminGames(false),
        'tab-admin-stats': () => GAMESTATS.render(document.getElementById('admin-stats-body'), { admin: true }),
        'tab-admin-users': () => loadUsers(),
        'tab-admin-reports': () => { loadAdminReports(false); loadAdminWords(); },
        'tab-admin-oauth': () => loadOAuthConfig(),
        'tab-admin-perf': () => loadPerf(),
    };
    const openFromHash = ACC.tabs(id => {
        current = id;
        if (currentUser && LOAD[id]) LOAD[id]();
    });

    currentUser = await ACC.me();
    if (!currentUser) { window.location.href = '/'; return; }
    if (!ACC.isAdmin(currentUser)) { window.location.href = 'account.html'; return; }
    ACC.drawWho(currentUser);
    document.querySelectorAll('.admin-tab').forEach(el => el.hidden = false);
    const readOnly = ACC.isReviewAdmin(currentUser);      // sees everything, changes nothing
    if (ACC.can(currentUser, 'admin.super') || readOnly) document.querySelectorAll('.superadmin-tab').forEach(el => el.hidden = false);
    if (readOnly) {
        document.body.classList.add('admin-readonly');
        document.getElementById('admin-readonly-note').hidden = false;
        // switches and fields keep showing their state, but can't be used
        document.querySelectorAll('.w-lock').forEach(el => { el.disabled = true; el.readOnly = true; });
    }
    loadReportCount();
    setInterval(loadReportCount, 60000);

    // Changes to accounts (password, second factors, roles, deleting) and the OAuth settings need a
    // recent login (routes/admin.js requireRecentAuth): the server answers 403 { reauthRequired },
    // the admin confirms with password or authenticator code, and the request is sent again.
    function askReauth(methods) {
        const form = document.getElementById('reauth-form');
        const msg = document.getElementById('reauth-msg');
        const pw = document.getElementById('reauth-password');
        const code = document.getElementById('reauth-totp');
        const viaOAuth = !methods.password && !methods.totp;
        document.getElementById('reauth-password-group').style.display = methods.password ? 'block' : 'none';
        document.getElementById('reauth-totp-group').style.display = methods.totp ? 'block' : 'none';
        document.getElementById('reauth-oauth-group').style.display = viaOAuth ? 'block' : 'none';
        document.getElementById('reauth-google').style.display = currentUser.googleLinked ? 'inline-flex' : 'none';
        document.getElementById('reauth-discord').style.display = currentUser.discordLinked ? 'inline-flex' : 'none';
        document.getElementById('reauth-submit').style.display = viaOAuth ? 'none' : 'inline-flex';
        document.getElementById('reauth-google').onclick = () => window.location.href = '/api/auth/google';
        document.getElementById('reauth-discord').onclick = () => window.location.href = '/api/auth/discord';
        pw.value = '';
        code.value = '';
        msg.textContent = '';
        ACC.openModal('reauth-modal');
        (methods.password ? pw : code).focus();
        return new Promise(resolve => {
            const close = ok => { ACC.closeModal('reauth-modal'); form.onsubmit = null; resolve(ok); };
            document.getElementById('reauth-cancel').onclick = () => close(false);
            form.onsubmit = async e => {
                e.preventDefault();
                const body = pw.value ? { password: pw.value } : { token: code.value.trim() };
                const res = await fetch('/api/account/reauth', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
                if (res.ok) return close(true);
                msg.textContent = txs((await res.json().catch(() => ({}))).error || 'Bestätigung fehlgeschlagen.');
            };
        });
    }
    /** fetch() that asks for the re-confirmation when the server wants it, then tries once more. */
    async function authFetch(url, options) {
        const res = await fetch(url, options);
        if (res.status !== 403) return res;
        const data = await res.clone().json().catch(() => ({}));
        if (!data.reauthRequired || !(await askReauth(data.methods || {}))) return res;
        return fetch(url, options);
    }
    const post = (url, body) => authFetch(url, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    const fail = async res => {
        const err = res ? await res.json().catch(() => ({})) : {};
        alert(tx('Fehler: %s', err.error ? txs(err) : tx('Unbekannt')));
    };

    // --- Overview: metrics, global switches, lobbies ---
    const ladderAdmin = HC_LADDER_ADMIN.mount(document.getElementById('admin-ladder-panel'), authFetch);
    const LIVE_STATUS = { placement: tx('Startplättchen'), draft: tx('Draft'), playing: tx('Läuft'), finished: tx('Beendet') };
    async function loadDashboard() {
        ladderAdmin.refreshStatus();
        try {
            const mData = await (await fetch('/api/admin/metrics')).json();
            document.getElementById('admin-lobbies-count').textContent = mData.lobbiesActive;
            document.getElementById('admin-players-count').textContent = mData.playersOnline;
            const mins = Math.floor(mData.uptime / 60);
            document.getElementById('admin-uptime').textContent = mins < 120 ? mins + ' min' : Math.floor(mins / 60) + ' h';
            const btn = document.getElementById('btn-toggle-maintenance');
            window._maintenanceMode = mData.maintenanceMode;
            btn.textContent = mData.maintenanceMode ? tx('Deaktivieren') : tx('Aktivieren');
            btn.classList.toggle('error', !!mData.maintenanceMode);
            document.getElementById('admin-registration').checked = mData.registrationEnabled;

            const lobbies = await (await fetch('/api/admin/lobbies')).json();
            document.querySelector('#table-admin-lobbies tbody').innerHTML = lobbies.length === 0
                ? `<tr><td colspan="4" class="acc-empty">${tx('Keine Lobbys aktiv.')}</td></tr>`
                : lobbies.map(l => `
                <tr>
                    <td><b>${esc(l.joinCode)}</b></td>
                    <td>${esc(({ lobby: tx('Lobby'), ...LIVE_STATUS })[l.status] || l.status)}</td>
                    <td>${tx('%s Spieler', l.players.length)}</td>
                    <td>
                        <button onclick="adminAction('lobby', '${esc(l.id)}', 'broadcast')" class="btn small w">${tx('Rundruf')}</button>
                        <button onclick="adminAction('lobby', '${esc(l.id)}', 'close')" class="btn small error w">${tx('Schließen')}</button>
                    </td>
                </tr>`).join('');
        } catch (e) {
            console.error(e);
        }
    }

    window.toggleConfig = async (key, val) => { await post('/api/admin/config', { [key]: val }); };

    // Discord invite link (utils/settings.js, stored in the database): loaded once, not with every
    // 10-second refresh of the overview, so an entry being typed is not overwritten
    async function loadSettings() {
        try {
            const st = await (await fetch('/api/admin/settings')).json();
            document.getElementById('admin-discord-invite').value = st.discordInvite || '';
        } catch (e) {
            console.error(e);
        }
    }
    window.saveDiscordInvite = async ev => {
        ev.preventDefault();
        const input = document.getElementById('admin-discord-invite');
        const msg = document.getElementById('admin-discord-msg');
        const res = await post('/api/admin/settings', { discordInvite: input.value.trim() });
        const data = await res.json().catch(() => ({}));
        msg.hidden = false;
        msg.classList.toggle('error', !res.ok);
        if (!res.ok) { msg.textContent = txs(data.error ? data : 'Fehler'); return; }
        input.value = data.discordInvite || '';
        msg.textContent = data.discordInvite ? tx('Gespeichert.') : tx('Entfernt – der Discord-Knopf ist ausgeblendet.');
    };
    loadSettings();

    window.toggleMaintenance = async () => {
        await post('/api/admin/config', { maintenanceMode: !window._maintenanceMode });
        loadDashboard();
    };

    // --- Running games (live and Korrespondenzspiele) with their game version ---
    const ASYNC_STATUS = { setup: tx('Spielersuche'), placement: tx('Startplättchen'), draft: tx('Draft'), playing: tx('Läuft') };
    // "12.10.2026, 14:03 (vor 3 T.)" – how long ago, so stuck games stand out
    function whenAgo(t) {
        const d = new Date(t), mins = Math.floor((Date.now() - d.getTime()) / 60000);
        const ago = mins < 60 ? tx('vor %s Min.', Math.max(0, mins)) : mins < 1440 ? tx('vor %s Std.', Math.floor(mins / 60)) : tx('vor %s T.', Math.floor(mins / 1440));
        return `${esc(d.toLocaleString(HC_I18N.locale()))} <small>(${ago})</small>`;
    }

    async function loadAdminRunning() {
        const vBody = document.querySelector('#table-admin-versions tbody');
        const lBody = document.querySelector('#table-admin-live tbody');
        const rBody = document.querySelector('#table-admin-running tbody');
        try {
            const res = await fetch('/api/admin/running');
            const data = await res.json();
            if (!res.ok) throw new Error(data.error);

            vBody.innerHTML = Object.entries(data.versions).map(([v, n]) => `
                <tr>
                    <td><b>${esc(v)}</b>${v === data.current ? ` <small>(${tx('aktuell')})</small>` : n.live + n.rundenspiele === 0 ? ` <small>(${tx('keine Spiele mehr')})</small>` : ''}</td>
                    <td>${esc(n.live)}</td>
                    <td>${esc(n.rundenspiele)}</td>
                </tr>`).join('');

            document.getElementById('admin-live-total').textContent = `(${data.live.length})`;
            lBody.innerHTML = data.live.length === 0 ? `<tr><td colspan="7" class="acc-empty">${tx('Keine laufenden Live-Spiele.')}</td></tr>`
                : data.live.map(g => `
                <tr>
                    <td><b>${esc(g.joinCode)}</b></td>
                    <td>${esc(g.version)}</td>
                    <td>${esc(LIVE_STATUS[g.status] || g.status)}</td>
                    <td>${esc(g.round || '-')}</td>
                    <td>${esc(g.turn || '-')}</td>
                    <td style="font-size:13px">${g.players.map(p => esc(p.name) + (p.kind !== 'human' ? ` (${tx('KI')})` : p.connected ? '' : ` <small>(${tx('getrennt')})</small>`)).join(', ')}</td>
                    <td>${whenAgo(g.lastActivity)}</td>
                </tr>`).join('');

            document.getElementById('admin-async-total').textContent = `(${data.rundenspiele.length})`;
            rBody.innerHTML = data.rundenspiele.length === 0 ? `<tr><td colspan="7" class="acc-empty">${tx('Keine laufenden Korrespondenzspiele.')}</td></tr>`
                : data.rundenspiele.map(g => `
                <tr>
                    <td><b>${esc(g.joinCode)}</b>${g.ranked ? ` <small>(${tx('gewertet')})</small>` : ''}${g.isPublic ? ` <small>(${tx('öffentlich')})</small>` : ''}</td>
                    <td>${esc(g.version)}</td>
                    <td>${esc(ASYNC_STATUS[g.status] || g.status)}</td>
                    <td>${esc(g.round || '-')}</td>
                    <td>${esc(g.waitingFor ? HC_I18N.label(g.waitingFor) : '-')}</td>
                    <td style="font-size:13px">${g.players.map(p => nameLink(p.name, p.userId) + (p.isBot ? ` (${tx('Bot')})` : p.replaced ? ` (${tx('KI')})` : '')).join(', ')}</td>
                    <td>${whenAgo(g.waitSince)}</td>
                </tr>`).join('');
        } catch (e) {
            vBody.innerHTML = `<tr><td colspan="3" class="acc-empty">${tx('Fehler beim Laden.')}</td></tr>`;
            lBody.innerHTML = rBody.innerHTML = `<tr><td colspan="7" class="acc-empty">${tx('Fehler beim Laden.')}</td></tr>`;
        }
    }
    document.getElementById('btn-admin-running-reload').addEventListener('click', loadAdminRunning);

    // --- Finished games ---
    let adminGames = [];
    let adminGamesQuery = '';
    const winnerNames = g => g.participants.filter(p => p.isWinner).map(p => p.name);

    async function loadAdminGames(append) {
        const tbody = document.querySelector('#table-admin-games tbody');
        const moreBtn = document.getElementById('btn-admin-games-more');
        if (!append) {
            adminGames = [];
            tbody.innerHTML = `<tr><td colspan="6" class="acc-empty">${tx('Lade Spiele …')}</td></tr>`;
        }
        try {
            const params = new URLSearchParams({ offset: adminGames.length });
            if (adminGamesQuery) params.set('q', adminGamesQuery);
            const res = await fetch('/api/admin/games?' + params);
            const data = await res.json();
            if (!res.ok) throw new Error(data.error);

            const start = adminGames.length;
            adminGames = adminGames.concat(data.finished);
            document.getElementById('admin-games-total').textContent = `(${data.total})`;
            const rows = data.finished.map((g, i) => {
                const ranked = g.participants.some(p => p.mmrShift != null);
                const type = (g.participants.some(p => p.async) ? tx('Runden') : tx('Live')) + (ranked ? ', ' + tx('gewertet') : '');
                return `
                <tr class="clickable" onclick="showAdminGameDetails(${start + i})">
                    <td>${esc(new Date(g.matchDate).toLocaleString(HC_I18N.locale()))}</td>
                    <td>${esc(type)}</td>
                    <td>${esc(g.durationRounds)}</td>
                    <td>${esc(winnerNames(g).join(', ') || '-')}</td>
                    <td style="font-size:13px">${g.participants.map(p => nameLink(p.name, p.dbUserId) + (p.isBot ? ` (${tx('Bot')})` : '')).join(', ')}</td>
                    <td>${esc(g.version || '-')}</td>
                </tr>`;
            }).join('');
            if (append) tbody.insertAdjacentHTML('beforeend', rows);
            else tbody.innerHTML = rows || `<tr><td colspan="6" class="acc-empty">${adminGamesQuery ? tx('Keine Spiele gefunden.') : tx('Noch keine Spiele.')}</td></tr>`;
            moreBtn.style.display = adminGames.length < data.total ? 'inline-flex' : 'none';
        } catch (e) {
            if (!append) tbody.innerHTML = `<tr><td colspan="6" class="acc-empty">${tx('Fehler beim Laden.')}</td></tr>`;
        }
    }

    window.showAdminGameDetails = idx => ACC.gameDetails(adminGames[idx], currentUser);
    document.getElementById('btn-admin-games-more').addEventListener('click', () => loadAdminGames(true));
    document.getElementById('form-admin-games-search').addEventListener('submit', e => {
        e.preventDefault();
        adminGamesQuery = document.getElementById('admin-games-q').value.trim();
        loadAdminGames(false);
    });

    // --- Users ---
    // in pages of 50, searched on the server (CQ-31); "Weitere laden" appends the next page
    async function loadUsers(append = false) {
        try {
            const params = new URLSearchParams({ offset: append ? adminUsers.length : 0 });
            const q = document.getElementById('admin-users-q').value.trim();
            if (q) params.set('q', q);
            const res = await fetch('/api/admin/users?' + params);
            const data = await res.json();
            if (!res.ok) throw new Error(data.error);
            adminUsers = append ? adminUsers.concat(data.users) : data.users;
            adminUsersTotal = data.total;
            drawUsers();
        } catch (e) {
            console.error(e);
        }
    }

    const ROLE_NAMES = { user: tx('User'), botcreator: tx('Bot-Ersteller'), 'arena-director': tx('Arena-Director'), reviewadmin: tx('Review Admin'), admin: 'Admin', superadmin: tx('Super Admin') };
    function drawUsers() {
        const users = adminUsers;
        document.getElementById('admin-users-total').textContent = `(${adminUsersTotal})`;
        document.getElementById('btn-admin-users-more').style.display = adminUsers.length < adminUsersTotal ? 'inline-flex' : 'none';
        const uBody = document.querySelector('#table-admin-users tbody');
        uBody.innerHTML = users.length === 0 ? `<tr><td colspan="5" class="acc-empty">${tx('Keine Nutzer gefunden.')}</td></tr>` : users.map(u => {
            const id = esc(u.id);
            const isBotUser = u.accountType === 'bot';
            let badges = '';
            if (u.isBanned) badges += `<span class="badge banned">${tx('Gesperrt')}</span> `;
            if (isBotUser) {
                badges += `<span class="badge bot">${tx('Bot')}</span> `;
                if (u.botDisabled) badges += `<br><small style="color:var(--red);">${esc(txs(u.botDisabled))}</small>`;
            }
            // bot accounts: whose bot it is; bot creators: how many bots, and the limit
            const sub = isBotUser ? tx('Besitzer: %s', u.owner ? u.owner.username : '–') : (u.email || '');
            const botLimit = !u.bots ? '' : `<br><small>${u.bots.limit == null ? tx('%s Bots (ohne Obergrenze)', u.bots.count) : tx('%s von %s Bots', u.bots.count, u.bots.limit)}</small>
                    ${u.bots.limit == null ? '' : `<button onclick="adminBotLimit('${id}')" class="btn small w">${tx('Bot-Limit')}</button>`}`;
            const roleSelect = isBotUser ? '' : readOnly ? `<span>${esc(ROLE_NAMES[u.role] || u.role)}</span>` : `
                    <select onchange="adminChangeRole('${id}', this.value)" style="padding:4px 6px; font-size:13px;">
                        <option value="user" ${u.role === 'user' ? 'selected' : ''}>${tx('User')}</option>
                        <option value="botcreator" ${u.role === 'botcreator' ? 'selected' : ''}>${tx('Bot-Ersteller')}</option>
                        <option value="arena-director" ${u.role === 'arena-director' ? 'selected' : ''}>${tx('Arena-Director')}</option>
                        <option value="reviewadmin" ${u.role === 'reviewadmin' ? 'selected' : ''}>${tx('Review Admin')}</option>
                        <option value="admin" ${u.role === 'admin' ? 'selected' : ''}>Admin</option>
                        <option value="superadmin" ${u.role === 'superadmin' ? 'selected' : ''}>${tx('Super Admin')}</option>
                    </select>`;
            return `
            <tr>
                <td><b>${esc(u.username)}</b><br><small>${esc(sub)}</small></td>
                <td>${roleSelect} ${badges} ${botLimit}</td>
                <td>${esc(u.gamesPlayed)}</td>
                <td>${esc(u.mmr)}</td>
                <td>
                    <div class="acc-btns" style="gap:4px;">
                        <button onclick="adminAction('user', '${id}', '${u.isBanned ? 'unban' : 'ban'}')" class="btn small w ${u.isBanned ? '' : 'error'}">${u.isBanned ? tx('Entbannen') : tx('Bannen')}</button>
                        ${isBotUser ? '' : `<button onclick="adminAction('user', '${id}', 'force_password')" class="btn small w">${tx('PW Reset')}</button>
                        ${readOnly ? '' : `<button onclick="toggleAdminUserMfa('${id}')" class="btn small">${tx('MFA Verwalten')}</button>`}`}
                        ${u.id === currentUser.id ? '' : `<button onclick="adminDeleteUser('${id}')" class="btn small error w">${tx('Konto löschen')}</button>`}
                    </div>
                    <div id="admin-user-mfa-${id}" class="acc-sub-panel" style="display:none;"></div>
                </td>
            </tr>`;
        }).join('');
    }
    let usersSearch = null;
    document.getElementById('admin-users-q').addEventListener('input', () => {
        clearTimeout(usersSearch);
        usersSearch = setTimeout(() => loadUsers(false), 300);
    });
    document.getElementById('btn-admin-users-more').addEventListener('click', () => loadUsers(true));

    window.toggleAdminUserMfa = async (id) => {
        const container = document.getElementById(`admin-user-mfa-${id}`);
        if (!container) return;
        if (container.style.display === 'block') {
            container.style.display = 'none';
            return;
        }
        container.style.display = 'block';
        container.innerHTML = tx('Lade...');
        try {
            const res = await fetch(`/api/admin/users/${id}/mfa`);
            if (!res.ok) throw new Error();
            const tokens = await res.json();
            if (tokens.length === 0) {
                container.innerHTML = tx('Keine MFA-Tokens aktiv.');
                return;
            }
            container.innerHTML = tokens.map(t => {
                const tokenId = t.id ? `'${esc(t.id)}'` : 'null';
                return `<div><span>${esc(txs(t.name))}</span>
                    <button class="link-btn w" onclick="adminDeleteUserMfa('${esc(id)}', '${esc(t.type)}', ${tokenId})">${tx('Löschen')}</button></div>`;
            }).join('');
        } catch (e) {
            container.innerHTML = `<span style="color:var(--red);">${tx('Fehler beim Laden.')}</span>`;
        }
    };

    window.adminDeleteUserMfa = async (userId, type, tokenId) => {
        if (!confirm(tx('Diesen MFA-Token wirklich löschen?'))) return;
        let url = `/api/admin/users/${userId}/mfa/${type}`;
        if (tokenId) url += `/${tokenId}`;
        const res = await authFetch(url, { method: 'DELETE' });
        if (res.ok) {
            // Reload just the MFA container
            document.getElementById(`admin-user-mfa-${userId}`).style.display = 'none';
            window.toggleAdminUserMfa(userId);
        } else {
            alert(tx('Fehler beim Löschen.'));
        }
    };

    // The name is looked up in adminUsers, not put into the onclick attribute
    window.adminDeleteUser = async (id) => {
        const u = adminUsers.find(x => x.id === id);
        if (!u) return;
        const typed = prompt(tx('Konto „%s“ endgültig löschen? Das lässt sich nicht rückgängig machen.', u.username) + '\n' +
            tx('Gib zur Bestätigung den Benutzernamen ein:'));
        if (typed === null) return;
        if (typed.trim() !== u.username) return alert(tx('Der Benutzername stimmt nicht – nichts gelöscht.'));
        const res = await authFetch(`/api/admin/users/${encodeURIComponent(id)}`, { method: 'DELETE' });
        if (res.ok) loadUsers();
        else fail(res);
    };

    window.adminChangeRole = async (id, role) => {
        if (!confirm(tx('Sicher, dass du die Rolle auf „%s“ ändern möchtest?', role))) {
            drawUsers();      // reset the dropdown
            return;
        }
        const res = await post(`/api/admin/users/${id}/action`, { action: 'set_role', role });
        if (res.ok) loadUsers();
        else { fail(res); drawUsers(); }
    };

    // How many bots a bot creator may own; empty = the default again
    window.adminBotLimit = async (id) => {
        const u = adminUsers.find(x => x.id === id);
        if (!u || !u.bots) return;
        const value = prompt(tx('Wie viele Bots darf %s besitzen? (leer = Standard)', u.username), String(u.bots.limit));
        if (value === null) return;
        const res = await post(`/api/admin/users/${encodeURIComponent(id)}/action`,
            { action: 'set_bot_limit', botLimit: value.trim() === '' ? null : Number(value) });
        if (res.ok) loadUsers();
        else fail(res);
    };

    window.adminAction = async (type, id, action) => {
        const payload = { action };
        if (action === 'broadcast') {
            const msg = prompt(tx('Nachricht an Lobby senden:'));
            if (!msg) return;
            payload.message = msg;
        } else if (action === 'force_password') {
            const pwd = prompt(tx('Neues Passwort eingeben:'));
            if (!pwd) return;
            payload.newPassword = pwd;
        } else if (!confirm(tx('Sicher, dass du „%s“ ausführen möchtest?', action))) return;

        const endpoint = type === 'lobby' ? `/api/admin/lobbies/${id}/action` : `/api/admin/users/${id}/action`;
        const res = await post(endpoint, payload);
        if (!res.ok) return fail(res);
        if (type === 'lobby') loadDashboard();
        else loadUsers();
    };

    // --- Chat reports (routes/admin.js /reports) ---
    let adminReports = [];
    const fmtTime = t => new Date(t).toLocaleString(HC_I18N.locale(), { dateStyle: 'short', timeStyle: 'short' });
    const chatText = m => (m.kind === 'emote' ? m.emote : m.text);

    async function loadReportCount() {
        try {
            const res = await fetch('/api/admin/reports?status=open&offset=0');
            if (!res.ok) return;
            const data = await res.json();
            document.getElementById('admin-reports-badge').textContent = data.open ? String(data.open) : '';
        } catch (_) { }
    }

    async function loadAdminReports(more) {
        const box = document.getElementById('admin-reports-list');
        const status = document.getElementById('admin-reports-status').value;
        if (!more) adminReports = [];
        try {
            const res = await fetch(`/api/admin/reports?status=${status}&offset=${adminReports.length}`);
            const data = await res.json();
            if (!res.ok) throw new Error(data.error);
            adminReports = adminReports.concat(data.reports);
            document.getElementById('admin-reports-total').textContent = `(${data.total})`;
            document.getElementById('admin-reports-badge').textContent = data.open ? String(data.open) : '';
            document.getElementById('btn-admin-reports-more').style.display = adminReports.length < data.total ? 'inline-flex' : 'none';
            box.innerHTML = adminReports.map(renderReport).join('')
                || `<p class="acc-desc" style="margin:0;">${status === 'open' ? tx('Keine offenen Meldungen.') : tx('Noch keine erledigten Meldungen.')}</p>`;
            box.querySelectorAll('.report-chat').forEach(el => {
                const hit = el.querySelector('.reported');
                if (hit) el.scrollTop = hit.offsetTop - el.clientHeight / 2;
            });
        } catch (err) {
            box.innerHTML = `<p style="color:var(--red);">${tx('Fehler beim Laden.')}</p>`;
        }
    }

    /* A reported map (map browser): a small picture of it – the game's terrain colours, one path
       per terrain, starting points as dots (the same drawing as mapThumb in the game's ui.js). */
    const TERRAIN_COLORS = { G: '#adba7c', W: '#708a58', B: '#aa967e', F: '#70a0ba', M: '#96bac6', I: '#d0c48a', V: '#6b5a4c' };
    const SPAWN_COLORS = ['#2f6f8f', '#8f2f3f', '#3f6f3f', '#6f4f8f', '#c8691c', '#b39a22', '#b2477d', '#42505e'];
    function mapPreview(map) {
        if (!map || !Array.isArray(map.rows) || !map.rows.length) return '';
        const rows = map.rows, s = 10, w = Math.sqrt(3) * s;
        const W = w * (Math.max(...rows.map(r => r.length)) + 0.5), H = s * 1.5 * rows.length + s * 0.5;
        const corners = [0, 1, 2, 3, 4, 5].map(i => [s * Math.cos(Math.PI / 180 * (60 * i - 30)), s * Math.sin(Math.PI / 180 * (60 * i - 30))]);
        const centre = (r, c) => [w * (c + 0.5 * (r & 1)) + w / 2, s * 1.5 * r + s];
        const d = {};
        rows.forEach((row, r) => [...String(row)].forEach((t, c) => {
            if (!TERRAIN_COLORS[t]) return;
            const [x, y] = centre(r, c);
            d[t] = (d[t] || '') + 'M' + corners.map(([a, b]) => (x + a).toFixed(1) + ' ' + (y + b).toFixed(1)).join('L') + 'Z';
        }));
        const dots = (map.spawns || []).map((p, i) => {
            if (!Array.isArray(p)) return '';
            const [x, y] = centre(p[0], p[1]);
            return `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="6" fill="${SPAWN_COLORS[i % 8]}" stroke="#2a2721" stroke-width="2.4"/>`;
        }).join('');
        return `<svg class="report-map" viewBox="0 0 ${W.toFixed(1)} ${H.toFixed(1)}" aria-hidden="true">` +
            Object.keys(d).map(t => `<path d="${d[t]}" fill="${TERRAIN_COLORS[t]}" stroke="${TERRAIN_COLORS[t]}" stroke-width=".6"/>`).join('') + dots + '</svg>';
    }

    function renderMapReport(r, i, acc, closed, ban) {
        const m = r.message || {};
        const actions = r.status === 'open'
            ? `<input type="text" id="report-note-${i}" maxlength="1000" placeholder="${tx('Notiz (freiwillig)')}">
               <button class="btn small error" onclick="reportAction(${i}, 'unlist')">${tx('Karte zurückziehen')}</button>
               <button class="btn small btn-primary" onclick="reportAction(${i}, 'resolved')">${tx('Erledigt')}</button>
               <button class="btn small" onclick="reportAction(${i}, 'dismissed')">${tx('Verwerfen')}</button>${ban}`
            : `<button class="btn small" onclick="reportAction(${i}, 'open')">${tx('Wieder öffnen')}</button>${ban}`;
        return `<div class="report-card">
            <div class="report-head">
                <strong>${esc(r.reportedName)}</strong>
                <span class="report-meta">${tx('gemeldet von %s', esc(r.reporterName))} · ${fmtTime(r.createdAt)} · ${tx('Karte')}</span>
            </div>
            <div><strong>${tx('Karte:')}</strong> ${esc(m.name)} <span class="report-meta">(${tx('Code')} ${esc(m.code)})</span></div>
            ${r.reason ? `<div><strong>${tx('Grund:')}</strong> ${esc(r.reason)}</div>` : ''}
            <div class="report-map-box">${mapPreview(r.context)}</div>
            ${closed}
            <div class="report-actions w">${actions}</div>
        </div>`;
    }

    // A reported challenge (#144): name, code, goal and description, to take out of the browser
    function renderScenarioReport(r, i, acc, closed, ban) {
        const m = r.message || {}, c = r.context || {};
        const actions = r.status === 'open'
            ? `<input type="text" id="report-note-${i}" maxlength="1000" placeholder="${tx('Notiz (freiwillig)')}">
               <button class="btn small error" onclick="reportAction(${i}, 'unlist')">${tx('Challenge zurückziehen')}</button>
               <button class="btn small btn-primary" onclick="reportAction(${i}, 'resolved')">${tx('Erledigt')}</button>
               <button class="btn small" onclick="reportAction(${i}, 'dismissed')">${tx('Verwerfen')}</button>${ban}`
            : `<button class="btn small" onclick="reportAction(${i}, 'open')">${tx('Wieder öffnen')}</button>${ban}`;
        const g = c.goal || {};
        const goal = g.type === 'winBy' ? tx('Gewinne innerhalb von %s Runden', g.rounds)
            : g.type === 'survive' ? tx('Überlebe %s Runden', g.rounds)
                : g.type === 'points' ? tx('Erreiche %s Punkte innerhalb von %s Runden', g.points, g.rounds) : tx('Gewinne das Spiel');
        return `<div class="report-card">
            <div class="report-head">
                <strong>${esc(r.reportedName)}</strong>
                <span class="report-meta">${tx('gemeldet von %s', esc(r.reporterName))} · ${fmtTime(r.createdAt)} · ${tx('Challenge')}</span>
            </div>
            <div><strong>${tx('Challenge:')}</strong> ${esc(m.name)} <span class="report-meta">(${tx('Code')} ${esc(m.code)})</span></div>
            <div><strong>${tx('Ziel:')}</strong> ${esc(goal)}</div>
            ${c.description ? `<div><strong>${tx('Beschreibung:')}</strong> ${esc(c.description)}</div>` : ''}
            ${r.reason ? `<div><strong>${tx('Grund:')}</strong> ${esc(r.reason)}</div>` : ''}
            ${closed}
            <div class="report-actions w">${actions}</div>
        </div>`;
    }

    // A bot suspended by the limits per account (utils/account-limits.js): what it ran into how often
    function renderLimitReport(r, i, acc, closed, ban) {
        const m = r.message || {};
        const what = {
            move: tx('Züge'), list: tx('Spielliste'), call: tx('Anfragen'), chat: tx('Chat'),
            engine_budget: tx('Rechenzeit'), too_many_sockets: tx('Verbindungen'),
        };
        const rows = (Array.isArray(r.context) ? r.context : [])
            .map(c => `<li>${esc(what[c.what] || c.what)}: ${Number(c.n) || 0}×</li>`).join('');
        const actions = r.status === 'open'
            ? `<input type="text" id="report-note-${i}" maxlength="1000" placeholder="${tx('Notiz (freiwillig)')}">
               <button class="btn small btn-primary" onclick="reportAction(${i}, 'resolved')">${tx('Erledigt')}</button>
               <button class="btn small" onclick="reportAction(${i}, 'dismissed')">${tx('Verwerfen')}</button>${ban}`
            : `<button class="btn small" onclick="reportAction(${i}, 'open')">${tx('Wieder öffnen')}</button>${ban}`;
        return `<div class="report-card">
            <div class="report-head">
                <strong>${esc(r.reportedName)}</strong>
                <span class="report-meta">${fmtTime(r.createdAt)} · ${tx('Limits')}</span>
            </div>
            <div>${tx('Bot für eine Stunde gesperrt (bis %s): zu viele Anfragen.', m.until ? fmtTime(m.until) : '?')}</div>
            ${m.owner ? `<div><strong>${tx('Besitzer:')}</strong> ${esc(m.owner)}</div>` : ''}
            <ul>${rows}</ul>
            ${closed}
            <div class="report-actions w">${actions}</div>
        </div>`;
    }

    function renderReport(r, i) {
        const acc = r.reportedAccount;
        const where = r.source === 'async' ? tx('Korrespondenzspiel') : tx('Live-Spiel');
        const statusTxt = { resolved: tx('Erledigt'), dismissed: tx('Verworfen') }[r.status];
        const closed = r.status !== 'open'
            ? `<p class="report-meta">${esc(statusTxt)} ${tx('von %s', esc(r.handledBy || '?'))}, ${r.handledAt ? fmtTime(r.handledAt) : ''}${r.note ? ' – ' + esc(r.note) : ''}</p>` : '';
        const ban = acc && !acc.isBanned
            ? `<button class="btn small error" onclick="reportAction(${i}, 'ban')">${tx('Konto sperren')}</button>`
            : (acc && acc.isBanned ? `<span class="badge banned">${tx('Gesperrt')}</span>` : '');
        if (r.kind === 'map') return renderMapReport(r, i, acc, closed, ban);
        if (r.kind === 'scenario') return renderScenarioReport(r, i, acc, closed, ban);
        if (r.kind === 'limit') return renderLimitReport(r, i, acc, closed, ban);
        const chat = (r.context || []).map(m => {
            const cls = m.id === r.message.id ? 'reported' : (m.name === r.reportedName ? 'by-reported' : '');
            return `<div class="${cls}"><time>${fmtTime(m.t)}</time><strong>${esc(m.name)}</strong> ${esc(chatText(m))}</div>`;
        }).join('');
        const actions = r.status === 'open'
            ? `<input type="text" id="report-note-${i}" maxlength="1000" placeholder="${tx('Notiz (freiwillig)')}">
               <button class="btn small btn-primary" onclick="reportAction(${i}, 'resolved')">${tx('Erledigt')}</button>
               <button class="btn small" onclick="reportAction(${i}, 'dismissed')">${tx('Verwerfen')}</button>${ban}`
            : `<button class="btn small" onclick="reportAction(${i}, 'open')">${tx('Wieder öffnen')}</button>${ban}`;
        return `<div class="report-card">
            <div class="report-head">
                <strong>${esc(r.reportedName)}</strong>${acc ? '' : ` <small>${tx('(Gast)')}</small>`}
                <span class="report-meta">${tx('gemeldet von %s', esc(r.reporterName))} · ${fmtTime(r.createdAt)} · ${esc(where)}</span>
            </div>
            <div><strong>${tx('Nachricht:')}</strong> ${esc(chatText(r.message))}</div>
            ${r.reason ? `<div><strong>${tx('Grund:')}</strong> ${esc(r.reason)}</div>` : ''}
            ${r.auto ? `<div><strong>${tx('Gefunden:')}</strong> ${esc((r.matches || []).join(', '))} · ${esc(r.penalty === 'game'
                ? tx('Folge: keine Texte mehr in diesem Spiel (2. Verstoß)') : tx('Folge: 5 Minuten keine Texte'))}</div>` : ''}
            <div class="report-chat">${chat}</div>
            ${closed}
            <div class="report-actions w">${actions}</div>
        </div>`;
    }

    window.reportAction = async (i, action) => {
        const r = adminReports[i];
        if (!r) return;
        if (action === 'ban') {
            if (!r.reportedAccount) return;
            await window.adminAction('user', r.reportedAccount.id, 'ban');
            return loadAdminReports(false);
        }
        const note = document.getElementById(`report-note-${i}`);
        // a reported challenge: out of the challenge browser, then the report is done
        if (action === 'unlist' && r.kind === 'scenario') {
            if (!confirm(tx('„%s" aus dem Challenge-Browser nehmen? Die Challenge bleibt bei %s, ihr Code funktioniert nicht mehr.', r.message.name, r.reportedName))) return;
            const un = await post(`/api/admin/scenarios/${encodeURIComponent(r.sourceId)}/unpublish`, {}).catch(() => null);
            if (!un || !un.ok) return fail(un);
            action = 'resolved';
            if (note && !note.value.trim()) note.value = tx('Challenge zurückgezogen');
        }
        // a reported map: out of the map browser, then the report is done
        if (action === 'unlist') {
            if (!confirm(tx('„%s" aus dem Kartenbrowser nehmen? Die Karte bleibt im Konto von %s, ihr Code funktioniert nicht mehr.', r.message.name, r.reportedName))) return;
            const un = await post(`/api/admin/maps/${encodeURIComponent(r.sourceId)}/unpublish`, {}).catch(() => null);
            if (!un || !un.ok) return fail(un);
            action = 'resolved';
            if (note && !note.value.trim()) note.value = tx('Karte zurückgezogen');
        }
        const res = await post(`/api/admin/reports/${encodeURIComponent(r.id)}`,
            { status: action, note: note ? note.value : undefined }).catch(() => null);
        if (!res || !res.ok) return fail(res);
        loadAdminReports(false);
    };
    document.getElementById('admin-reports-status').addEventListener('change', () => loadAdminReports(false));
    document.getElementById('btn-admin-reports-reload').addEventListener('click', () => loadAdminReports(false));
    document.getElementById('btn-admin-reports-more').addEventListener('click', () => loadAdminReports(true));

    // --- The chat word filter (routes/admin.js /words) ---
    function renderAdminWords(list) {
        const tbody = document.querySelector('#table-admin-words tbody');
        tbody.innerHTML = list.length ? list.map(w => `<tr>
            <td><strong>${esc(w.word)}</strong></td>
            <td>${w.kind === 'allow' ? tx('Erlauben') : tx('Sperren')}</td>
            <td>${w.kind === 'allow' ? '–' : (w.match === 'part' ? tx('auch als Wortteil') : tx('nur als ganzes Wort'))}</td>
            <td>${esc(w.addedBy || '')}</td>
            <td><button class="btn small w" data-word="${esc(w.id)}" title="${tx('Entfernen')}">✕</button></td>
        </tr>`).join('') : `<tr><td colspan="5" class="acc-empty">${tx('Noch keine eigenen Wörter – es gelten die eingebauten Listen.')}</td></tr>`;
    }
    async function loadAdminWords() {
        try {
            const res = await fetch('/api/admin/words');
            if (res.ok) renderAdminWords((await res.json()).list || []);
        } catch (_) { }
    }
    const wordMsg = (text, okay) => {
        const el = document.getElementById('msg-admin-word');
        el.textContent = text;
        el.style.color = okay ? 'var(--ok)' : 'var(--red)';
    };
    document.getElementById('admin-word-kind').addEventListener('change', e => {
        document.getElementById('admin-word-match').disabled = e.target.value === 'allow';
    });
    document.getElementById('form-admin-word').addEventListener('submit', async e => {
        e.preventDefault();
        const input = document.getElementById('admin-word');
        const res = await post('/api/admin/words', {
            word: input.value, kind: document.getElementById('admin-word-kind').value, match: document.getElementById('admin-word-match').value,
        }).catch(() => null);
        const data = res ? await res.json().catch(() => ({})) : {};
        if (!res || !res.ok) return wordMsg(data.error ? txs(data) : tx('Netzwerkfehler.'), false);
        input.value = '';
        wordMsg(tx('Gespeichert. Der Filter gilt sofort.'), true);
        renderAdminWords(data.list || []);
    });
    document.querySelector('#table-admin-words tbody').addEventListener('click', async e => {
        const btn = e.target.closest('[data-word]');
        if (!btn) return;
        const res = await fetch('/api/admin/words/' + encodeURIComponent(btn.dataset.word), { method: 'DELETE' }).catch(() => null);
        if (res && res.ok) renderAdminWords((await res.json()).list || []);
    });
    document.getElementById('form-admin-wordcheck').addEventListener('submit', async e => {
        e.preventDefault();
        const out = document.getElementById('msg-admin-wordcheck');
        const res = await post('/api/admin/words/check', { text: document.getElementById('admin-wordcheck').value }).catch(() => null);
        const data = res && res.ok ? await res.json() : null;
        if (!data) { out.textContent = tx('Netzwerkfehler.'); out.style.color = 'var(--red)'; return; }
        out.textContent = data.words.length ? tx('Würde gesperrt: %s', data.words.join(', ')) : tx('Kein Treffer – der Text würde gesendet.');
        out.style.color = data.words.length ? 'var(--red)' : 'var(--ok)';
    });

    // --- OAuth Config (Super Admin) ---
    let oauthLoaded = false;
    // Performance: the Grafana dashboard in a frame (kiosk: without Grafana's own menus), loaded once
    async function loadPerf() {
        const frame = document.getElementById('admin-perf-frame');
        if (frame.src) return;
        let on = false;
        try { on = (await (await fetch('/api/admin/monitoring', { credentials: 'include' })).json()).enabled; } catch (_) { /* off */ }
        document.getElementById('admin-perf-off').hidden = on;
        document.getElementById('admin-perf-open').hidden = !on;
        if (!on) return;
        const theme = matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark';
        frame.src = `/admin/grafana/d/hochciv-overview/?orgId=1&kiosk&theme=${theme}`;
        frame.hidden = false;
    }

    async function loadOAuthConfig() {
        if (oauthLoaded) return;          // keep what is being typed when the section is opened again
        try {
            const res = await fetch('/api/admin/oauth');
            if (!res.ok) return;
            const data = await res.json();
            oauthLoaded = true;

            // Callback URLs exactly as the server sends them to Google/Discord (from BASE_URL)
            const baseUrl = data.callbackBase || window.location.origin;
            const cbGoogle = document.getElementById('oauth-callback-google');
            const cbDiscord = document.getElementById('oauth-callback-discord');
            if (cbGoogle) cbGoogle.value = `${baseUrl}/api/auth/google/callback`;
            if (cbDiscord) cbDiscord.value = `${baseUrl}/api/auth/discord/callback`;
            if (cbDiscord && baseUrl !== window.location.origin) {
                const warn = document.createElement('div');
                warn.style.cssText = 'color:var(--red); font-weight:bold; margin-top:6px;';
                warn.textContent = tx('Achtung: Der Server verwendet %s, die Seite läuft aber unter %s.', baseUrl, window.location.origin) + ' ' +
                    tx('BASE_URL in der .env des Servers setzen, sonst schlägt der Login fehl (redirect_uri).');
                cbDiscord.parentNode.after(warn);
            }
            // the secrets themselves never come from the server – only whether they are stored
            const stored = (id, has) => {
                const el = document.getElementById(id);
                el.value = '';
                el.placeholder = has ? tx('Gespeichert – leer lassen, um es zu behalten') : tx('Nicht gesetzt');
            };
            if (data.google) {
                document.getElementById('oauth-google-clientid').value = data.google.clientId || '';
                stored('oauth-google-secret', data.google.hasClientSecret);
                document.getElementById('oauth-google-enabled').checked = data.google.enabled || false;
            }
            if (data.discord) {
                document.getElementById('oauth-discord-clientid').value = data.discord.clientId || '';
                stored('oauth-discord-secret', data.discord.hasClientSecret);
                stored('oauth-discord-bottoken', data.discord.hasBotToken);
                document.getElementById('oauth-discord-clear-bottoken').parentNode.hidden = !data.discord.hasBotToken;
                document.getElementById('oauth-discord-enabled').checked = data.discord.enabled || false;
            }
        } catch (e) {
            console.error('Failed to load OAuth config', e);
        }
    }

    // "Kopieren" next to a callback URL
    document.querySelectorAll('[data-copy]').forEach(btn => btn.addEventListener('click', () => {
        const input = document.getElementById(btn.dataset.copy);
        input.select();
        (navigator.clipboard ? navigator.clipboard.writeText(input.value) : Promise.reject()).then(() => {
            btn.textContent = '✓ ' + tx('Kopiert');
            setTimeout(() => { btn.textContent = tx('Kopieren'); }, 1500);
        }, () => { });           // not allowed: the URL is selected, Ctrl+C works
    }));

    window.saveOAuthConfig = async (provider) => {
        const msg = document.getElementById(`oauth-${provider}-msg`);
        msg.textContent = tx('Speichert...');
        msg.style.color = '';
        const botTokenEl = document.getElementById(`oauth-${provider}-bottoken`);
        const body = {
            clientId: document.getElementById(`oauth-${provider}-clientid`).value,
            clientSecret: document.getElementById(`oauth-${provider}-secret`).value,
            enabled: document.getElementById(`oauth-${provider}-enabled`).checked,
        };
        if (botTokenEl) body.botToken = botTokenEl.value;
        const clearEl = document.getElementById(`oauth-${provider}-clear-bottoken`);
        if (clearEl && clearEl.checked) body.clearBotToken = true;
        try {
            const res = await post(`/api/admin/oauth/${provider}`, body);
            if (res.ok) {
                msg.textContent = tx('Gespeichert! Strategien neu geladen.');
                msg.style.color = 'var(--ok)';
                if (clearEl) clearEl.checked = false;
                oauthLoaded = false;          // show what is stored now (the fields empty again)
                loadOAuthConfig();
            } else {
                const err = await res.json();
                msg.textContent = txs(err.error ? err : 'Fehler beim Speichern.');
                msg.style.color = 'var(--red)';
            }
        } catch (e) {
            msg.textContent = tx('Netzwerkfehler.');
            msg.style.color = 'var(--red)';
        }
    };

    // only now: the sections' state (adminReports, adminGames, …) is declared above – opening
    // admin.html#reports directly ran into it before ("Cannot access 'adminReports' before initialization")
    openFromHash();
    setInterval(() => { if (current === 'tab-admin-dashboard' && !document.hidden) loadDashboard(); }, 10000);
});
