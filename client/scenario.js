/**
 * Challenges made by players (#144) on the game page – loaded after mp.js (inject.js).
 *
 *   · In a replay, *🎯 Als Challenge speichern* (client/replay.js) turns the shown turn into a
 *     challenge: one empire to play, a goal (win, win within N rounds, survive N rounds, reach X
 *     points within N rounds), the KI level of the others, a name and a description.
 *   · *🎯 Challenges* in the multiplayer menu: one's own challenges and opening one by its code.
 *     *+ Challenge erstellen* there lists one's games with a replay; picking one opens its replay
 *     at the last turn with the save dialog (?replay=<id>&challenge=1, client/replay.js).
 *   · A challenge's dialog: what it is, its leaderboard, start / continue an attempt, and for its
 *     author publish (a 6-character code and a link ?scenario=<id>), unpublish and delete.
 * An attempt is a Korrespondenzspiel (ASYNC.open). Server: utils/scenario.js, /api/scenarios.
 */
(function () {
    'use strict';
    if (window.SCENARIO) return;
    const $ = id => document.getElementById(id);
    const esc = MPUtil.esc;
    const T = (de, ...a) => HC_I18N.t(de, ...a);
    const TS = m => HC_I18N.tr(m);

    async function api(path, method, body) {
        const r = await fetch('/api/scenarios' + path, {
            method: method || 'GET', credentials: 'same-origin',
            headers: body ? { 'Content-Type': 'application/json' } : undefined,
            body: body ? JSON.stringify(body) : undefined,
        });
        const d = await r.json().catch(() => ({}));
        if (!r.ok) throw new Error(d.error ? TS(d) : T('Fehler'));
        return d;
    }
    const civName = k => { const c = (typeof CIVS !== 'undefined' ? CIVS : []).find(x => x.k === k); return c ? c.n : k; };
    const levelName = k => { const l = (typeof KI_LEVELS !== 'undefined' ? KI_LEVELS : []).find(x => x.k === k); return l ? l.n : k; };
    const wide = () => { const ov = $('overlay'); if (ov) ov.classList.add('wide'); };
    const fail = (id, e) => { const b = $(id); if (b) b.innerHTML = `<p class="sub error">${esc(e.message)}</p>`; };

    const SCENARIO = {
        data: null,

        hubText: () => T('Spielsituationen anderer Spieler mit einem Ziel – oder mach eine aus einer Wiederholung.'),

        goalText: function (g) {
            if (!g) return '';
            if (g.type === 'winBy') return T('Gewinne innerhalb von %s Runden', g.rounds);
            if (g.type === 'survive') return T('Überlebe %s Runden', g.rounds);
            if (g.type === 'points') return T('Erreiche %s Punkte innerhalb von %s Runden', g.points, g.rounds);
            return T('Gewinne das Spiel');
        },

        resultText: function (r, goal) {
            if (r.won) return goal && goal.type === 'survive' ? T('Geschafft') : T('Geschafft in %s Runden', r.rounds);
            return T('%s Punkte, nicht geschafft', r.points);
        },

        // ── Browser: published challenges, favourites, own ones, by code ───────

        // tab, search, goal filter and page of the browser; `list`: the entries shown
        hub: { tab: 'popular', q: '', goal: '', page: 0, list: [], more: false, loading: 0 },

        openHub: function () {
            const h = this.hub;
            if ((h.tab === 'favorites' || h.tab === 'mine') && !MP.user) h.tab = 'popular';
            const tabs = [['popular', T('Beliebt')], ['new', T('Neu')], ['played', T('Meistgespielt')],
                ['favorites', '★ ' + T('Favoriten'), true], ['mine', T('Meine'), true]];
            modal('🎯 ' + T('Challenges'), `<div id="sc-box">
                <p class="sub">${T('Eine Challenge ist eine Spielsituation mit einem Ziel: du spielst ein Reich, die KI alle anderen.')}</p>
                <button class="btn wide primary" id="sc-create" onclick="SCENARIO.createPick()">+ ${T('Challenge erstellen')}</button>
                <form class="sc-code" id="sc-code-form" onsubmit="SCENARIO.openCode(this.code.value); return false">
                  <input name="code" id="sc-code" maxlength="8" autocomplete="off" placeholder="${esc(T('Code, z. B. K7QX2M'))}" aria-label="${esc(T('Challenge-Code'))}">
                  <button class="btn" type="submit">${T('Öffnen')}</button></form>
                <div class="mph-tabs sc-tabs" role="tablist">${tabs.filter(t => !t[2] || MP.user).map(([k, label]) =>
                    `<button class="mph-tab sc-tab" role="tab" data-tab="${k}" onclick="SCENARIO.hubTab('${k}')">${esc(label)}</button>`).join('')}</div>
                <div class="sc-bar" id="sc-bar">
                  <input type="search" id="sc-q" maxlength="40" autocomplete="off" placeholder="${esc(T('Challenge oder Autor suchen'))}" value="${esc(h.q)}">
                  <select id="sc-goal-filter" aria-label="${esc(T('Ziel'))}" onchange="SCENARIO.hub.goal = this.value; SCENARIO.hubLoad(true)">
                    <option value="">${T('Alle Ziele')}</option>
                    ${['win', 'winBy', 'survive', 'points'].map(k => `<option value="${k}"${h.goal === k ? ' selected' : ''}>${esc(this.goalKind(k))}</option>`).join('')}
                  </select></div>
                <div id="sc-list"></div>
                <button class="btn ghost wide" id="sc-more" hidden onclick="SCENARIO.hubLoad(false)">${T('Mehr laden')}</button></div>`);
            wide();
            let timer = null;
            $('sc-q').oninput = () => {
                clearTimeout(timer);
                timer = setTimeout(() => { h.q = ($('sc-q') || {}).value.trim(); this.hubLoad(true); }, 300);
            };
            this.hubLoad(true);
        },

        // ── Making one: pick an own game with a replay ─────────────────────────

        /** The own games with a replay; picking one opens its replay with the save dialog. */
        createPick: async function () {
            if (!MP.user) { toast(T('Eigene Challenges gibt es nur mit Anmeldung.')); return MP.showAuthModal(); }
            const box = $('sc-box');
            if (!box) return;
            box.innerHTML = `<p><a href="#" id="sc-create-back" onclick="SCENARIO.openHub(); return false">‹ ${T('Zurück')}</a></p>
                <h3 class="sc-name">${T('Challenge erstellen')}</h3>
                <p class="sub">${T('Wähle eines deiner Spiele. Seine Wiederholung öffnet sich am letzten Zug: Dort suchst du dir den Zug aus, bearbeitest den Spielstand, wenn du willst, und legst Reich und Ziel fest.')}</p>
                <div id="sc-games"><p class="sub">${T('Lade...')}</p></div>`;
            let games;
            try {
                const r = await fetch('/api/account/history', { credentials: 'same-origin' });
                if (!r.ok) throw new Error(T('Fehler beim Laden.'));
                games = (await r.json()).filter(g => g.hasReplay);
            } catch (e) { return fail('sc-games', e); }
            const list = $('sc-games');
            if (!list) return;
            list.innerHTML = games.length ? `<ul class="sc-list sc-games">${games.map(g => {
                const date = new Date(g.matchDate).toLocaleDateString(HC_I18N.locale());
                const names = (g.participants || []).map(p => p.name).filter(Boolean).join(', ');
                return `<li><a href="/?replay=${esc(encodeURIComponent(g.id))}&amp;challenge=1" class="sc-game"><b>${esc(date)}</b> · ${esc(T('%s Runden', g.durationRounds))}</a>
                    <span class="sub">${esc(names)}</span></li>`;
            }).join('')}</ul>`
                : `<p class="sub mph-empty">${T('Noch keine Spiele mit Wiederholung. Spiel eine Partie – danach kannst du aus jedem ihrer Züge eine Challenge machen.')}</p>`;
        },

        hubTab: function (tab) {
            this.hub.tab = tab;
            this.hubLoad(true);
        },

        /** The goal types for the filter. */
        goalKind: k => ({ win: T('Gewinnen'), winBy: T('Gewinnen innerhalb von N Runden'), survive: T('N Runden überleben'), points: T('X Punkte innerhalb von N Runden') })[k],

        hubLoad: async function (reset) {
            const h = this.hub;
            if (reset) { h.page = 0; h.list = []; }
            document.querySelectorAll('#sc-box .sc-tab').forEach(b => { b.classList.toggle('on', b.dataset.tab === h.tab); b.setAttribute('aria-selected', String(b.dataset.tab === h.tab)); });
            const mine = h.tab === 'mine';
            if ($('sc-bar')) $('sc-bar').hidden = mine;
            const ticket = ++h.loading;
            if (reset && $('sc-list')) $('sc-list').innerHTML = `<p class="sub">${T('Lade...')}</p>`;
            let d;
            try {
                if (mine) d = await api('');
                else {
                    const only = h.tab === 'favorites' ? 'favorites' : '';
                    const params = new URLSearchParams({ sort: only ? 'new' : h.tab, page: h.page });
                    if (only) params.set('only', only);
                    if (h.q) params.set('q', h.q);
                    if (h.goal) params.set('goal', h.goal);
                    d = await api('/browse?' + params);
                }
            } catch (e) {
                if (ticket === h.loading) fail('sc-list', e);
                return;
            }
            if (ticket !== h.loading || !$('sc-list')) return;          // a newer search is on its way
            h.list = h.list.concat(d.scenarios);
            h.more = !mine && d.more;
            h.page++;
            h.max = d.max;
            this.hubRender();
        },

        hubRender: function () {
            const h = this.hub, box = $('sc-list');
            if (!box) return;
            const mine = h.tab === 'mine';
            const empty = mine ? T('Du hast noch keine Challenge gemacht.')
                : h.tab === 'favorites' ? T('Noch keine Favoriten. Tippe bei einer Challenge auf ★.')
                    : h.q || h.goal ? T('Keine Challenge gefunden.') : T('Noch keine veröffentlichten Challenges.');
            box.innerHTML = h.list.length ? `<ul class="sc-list">${h.list.map((s, i) => `<li>
                <div class="sc-li-head"><a href="#" class="sc-open" data-id="${esc(s.id)}" onclick="SCENARIO.open(this.dataset.id); return false"><b>${esc(s.name)}</b></a>
                  ${!mine && MP.user ? `<button class="icon-btn sc-fav${s.fav ? ' on' : ''}" data-i="${i}" onclick="SCENARIO.toggleFav(SCENARIO.hub.list[this.dataset.i])" aria-pressed="${s.fav}" title="${esc(T('Favorit'))}">${s.fav ? '★' : '☆'}</button>` : ''}</div>
                <span class="sub">${esc(this.goalText(s.goal))} · ${esc(civName(s.civ))} · ${esc(T('Runde %s', s.round))}${mine
                    ? (s.code ? ' · ' + esc(T('Code %s', s.code)) : ' · ' + esc(T('nicht veröffentlicht')))
                    : (s.author ? ' · ' + esc(T('von %s', s.author)) : '')}</span>
                ${mine ? '' : `<span class="sub sc-stats"><span title="${esc(T('Favoriten'))}">★ ${esc(s.favorites)}</span> <span title="${esc(T('Gespielt'))}">▶ ${esc(s.plays)}</span></span>`}</li>`).join('')}</ul>
                ${mine ? `<p class="sub">${esc(T('%s von %s', h.list.length, h.max))}</p>` : ''}`
                : `<p class="sub mph-empty">${empty}</p>`;
            if ($('sc-more')) $('sc-more').hidden = !h.more;
        },

        /** Mark or unmark a published challenge as a favourite – from the list or its dialog. */
        toggleFav: async function (s) {
            if (!s) return;
            if (!MP.user) return toast(T('Melde dich an, um Favoriten zu speichern.'));
            const on = !s.fav;
            let r;
            try { r = await api('/' + encodeURIComponent(s.id) + '/favorite', 'POST', { on }); } catch (e) { return toast(e.message); }
            for (const x of this.hub.list.filter(x => x.id === s.id).concat(s)) Object.assign(x, { fav: r.fav, favorites: r.favorites });
            if (!on && this.hub.tab === 'favorites') this.hub.list = this.hub.list.filter(x => x.id !== s.id);
            if (this.data && this.data.scenario.id === s.id) {
                Object.assign(this.data.scenario, { favorites: r.favorites });
                if (this.data.me) this.data.me.fav = r.fav;
                if ($('sc-name')) return this.show();
            }
            this.hubRender();
        },

        report: async function () {
            const s = this.data.scenario;
            const reason = prompt(T('Warum meldest du „%s“? (z. B. beleidigender Name oder Text)', s.name));
            if (reason === null) return;
            try {
                await api('/' + encodeURIComponent(s.id) + '/report', 'POST', { reason });
                toast(T('Danke – ein Admin sieht sich die Challenge an.'));
            } catch (e) { toast(e.message); }
        },

        /** Admin: out of the browser – the challenge stays with its author, its code stops working. */
        unlist: async function () {
            const s = this.data.scenario;
            if (!confirm(T('„%s“ aus dem Browser entfernen? Die Challenge bleibt bei %s, ihr Code funktioniert nicht mehr.', s.name, s.author || '?'))) return;
            try {
                await MPUtil.api(`${MP.serverUrl}/api/admin/scenarios/${encodeURIComponent(s.id)}/unpublish`, { method: 'POST' });
            } catch (e) { return toast(e.message); }
            this.hub.list = this.hub.list.filter(x => x.id !== s.id);
            toast(T('Entfernt'));
            this.openHub();
        },

        openCode: async function (code) {
            try { this.data = await api('/code/' + encodeURIComponent(String(code || '').trim())); }
            catch (e) { return toast(e.message); }
            this.show();
        },

        // ── One challenge ──────────────────────────────────────────────────────

        open: async function (id) {
            modal('🎯 ' + T('Challenge'), `<div id="sc-box"><p class="sub">${T('Lade...')}</p></div>`);
            wide();
            try { this.data = await api('/' + encodeURIComponent(id)); } catch (e) { return fail('sc-box', e); }
            this.show();
        },

        show: function () {
            const d = this.data, s = d.scenario;
            if (!$('sc-box')) { modal('🎯 ' + T('Challenge'), '<div id="sc-box"></div>'); wide(); }
            const row = (k, v) => `<tr><th>${k}</th><td>${v}</td></tr>`;
            const players = s.players.map(p => `<span class="sc-civ${p.me ? ' me' : ''}${p.dead ? ' dead' : ''}"${p.color ? ` style="border-color:${esc(p.color)}"` : ''}>${esc(civName(p.civ))}${p.roman ? ' ' + esc(p.roman) : ''}</span>`).join(' ');
            const meId = MP.user ? MP.user.id : null;
            $('sc-box').innerHTML = `
              <h3 class="sc-name" id="sc-name">${esc(s.name)}</h3>
              ${s.author ? `<p class="sub">${esc(T('von %s', s.author))}${s.plays ? ' · ' + esc(T('%s-mal gespielt', s.plays)) : ''}</p>` : ''}
              ${s.description ? `<p class="sc-desc">${esc(s.description)}</p>` : ''}
              ${this.socialHtml(d)}
              <p class="sc-goal" id="sc-goal">🎯 ${esc(this.goalText(s.goal))}</p>
              <table class="ch-setup">
                ${row(T('Start'), esc(T('Runde %s', s.round)))}
                ${row(T('Deine Nation'), `<b>${esc(civName(s.civ))}</b>`)}
                ${row(T('Reiche'), players)}
                ${row(T('Gegner'), esc(T('KI · %s', levelName(s.kiLevel))))}
                ${row(T('Ereignisse'), s.events ? (s.events === 'easy' ? T('Leicht (selten)') : T('Hart (jede Runde)')) : T('Ohne'))}
                ${row(T('Weltwunder'), s.wonders ? T('Mit') : T('Ohne'))}</table>
              ${s.source ? `<p class="sub"><a href="/?replay=${esc(encodeURIComponent(s.source.gameId))}&turn=${esc(s.source.turn + 1)}">▶ ${T('Zur Wiederholung dieses Zugs')}</a>${s.edits ? ` · <span id="sc-edited">✏ ${esc(T('bearbeitet (%s Änderungen)', s.edits))}</span>` : ''}</p>`
                : s.edits ? `<p class="sub" id="sc-edited">✏ ${esc(T('bearbeitet (%s Änderungen)', s.edits))}</p>` : ''}
              <p class="sub">${T('Allein gegen die KI als Korrespondenzspiel, so oft du willst. Die Würfel für Techniken und Ereignisse fallen bei jedem Versuch gleich. Aufgeben zählt als Niederlage.')}</p>
              ${this.meHtml(d)}
              ${d.me && d.me.own ? this.ownerHtml(s) : ''}
              <h4 class="mpa-h">${T('Bestenliste')} <span class="sub">${esc(T('%s Spieler, %s Versuche laufen', d.finished, d.playing))}</span></h4>
              ${d.list.length ? `<table class="rk-table ch-table" id="sc-board"><thead><tr><th>#</th><th>${T('Name')}</th><th>${T('Ergebnis')}</th><th>${T('Runden')}</th><th>${T('Punkte')}</th></tr></thead><tbody>
                ${d.list.map(r => `<tr class="${r.userId === meId ? 'rk-me' : ''}"><td class="rk-num">${esc(r.rank)}</td>
                  <td><a href="#" class="hcp-link" data-profile="${esc(r.userId)}">${esc(r.username)}</a></td>
                  <td>${r.won ? '✓ ' + esc(T('Geschafft')) : '–'}</td><td class="rk-num">${esc(r.rounds)}</td><td class="rk-num">${esc(r.points)}</td></tr>`).join('')}
              </tbody></table>` : `<p class="sub mph-empty">${T('Noch hat niemand diese Challenge beendet.')}</p>`}`;
        },

        /** ★ favourite, ⚑ report and – for admins – out of the browser: only for a published challenge. */
        socialHtml: function (d) {
            const s = d.scenario, me = d.me;
            if (!s.code) return '';
            const parts = [];
            parts.push(me
                ? `<button class="btn small ghost sc-fav${me.fav ? ' on' : ''}" id="sc-fav" aria-pressed="${!!me.fav}" onclick="SCENARIO.toggleFav(Object.assign(SCENARIO.data.scenario, { fav: SCENARIO.data.me.fav }))">${me.fav ? '★' : '☆'} ${esc(s.favorites === 1 ? T('1 Favorit') : T('%s Favoriten', s.favorites || 0))}</button>`
                : `<span class="sub">★ ${esc(s.favorites === 1 ? T('1 Favorit') : T('%s Favoriten', s.favorites || 0))}</span>`);
            if (me && !me.own) parts.push(`<button class="btn small ghost" id="sc-report" onclick="SCENARIO.report()">⚑ ${T('Melden')}</button>`);
            if (d.moderator && !(me && me.own)) parts.push(`<button class="btn small error" id="sc-unlist" onclick="SCENARIO.unlist()">${T('Aus dem Browser entfernen')}</button>`);
            return `<div class="sc-social">${parts.join(' ')}</div>`;
        },

        meHtml: function (d) {
            if (!MP.user) return `<p>${T('Eigene Challenges gibt es nur mit Anmeldung.')}</p>
                <button class="btn wide" onclick="MP.showAuthModal()">${T('Anmelden')}</button>`;
            const me = d.me || {};
            const lines = [];
            if (me.best) lines.push(`<p class="ch-mine" id="sc-best">${T('Dein Ergebnis: Platz %s', me.best.rank)} · ${esc(this.resultText(me.best, d.scenario.goal))}</p>`);
            if (me.attempts) lines.push(`<p class="sub">${T('%s Versuch(e) beendet', me.attempts)}</p>`);
            if (me.running) lines.push(`<p>${T('Dein Versuch läuft.')}</p>
                <div class="ch-actions"><button class="btn primary" id="sc-continue" onclick="SCENARIO.continue_('${esc(me.running.asyncId)}')">${T('Weiterspielen')}</button>
                <button class="btn ghost" id="sc-restart" onclick="SCENARIO.start()">${T('Neu starten')}</button></div>`);
            else lines.push(`<button class="btn wide primary" id="sc-start" onclick="SCENARIO.start()">${me.attempts ? T('Nochmal spielen') : T('Challenge starten')}</button>`);
            return lines.join('');
        },

        ownerHtml: function (s) {
            const pub = s.code
                ? `<p id="sc-published">${T('Veröffentlicht – Code %s', `<b class="sc-codeval">${esc(s.code)}</b>`)}
                     · <a href="#" onclick="SCENARIO.copyLink(); return false">${T('Link kopieren')}</a></p>
                   <button class="btn ghost" id="sc-unpublish" onclick="SCENARIO.setPublished(false)">${T('Nicht mehr veröffentlichen')}</button>`
                : `<p class="sub">${T('Nur du siehst diese Challenge. Veröffentlicht bekommt sie einen Code, mit dem jeder sie spielen kann.')}</p>
                   <button class="btn" id="sc-publish" onclick="SCENARIO.setPublished(true)">${T('Veröffentlichen')}</button>`;
            return `<div class="sc-owner">${pub} <button class="btn ghost" id="sc-delete" onclick="SCENARIO.remove()">🗑 ${T('Löschen')}</button></div>`;
        },

        link: function () {
            return location.origin + '/?scenario=' + encodeURIComponent(this.data.scenario.id);
        },
        copyLink: function () {
            const url = this.link();
            const done = () => toast(T('Link kopiert.'));
            if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(url).then(done, () => prompt(T('Link zur Challenge:'), url));
            else prompt(T('Link zur Challenge:'), url);
        },

        setPublished: async function (on) {
            const id = this.data.scenario.id;
            try {
                const r = await api('/' + encodeURIComponent(id) + (on ? '/publish' : '/unpublish'), 'POST');
                Object.assign(this.data.scenario, { code: r.scenario.code, publishedAt: r.scenario.publishedAt });
            } catch (e) { return toast(e.message); }
            this.show();
        },

        remove: async function () {
            if (!confirm(T('Diese Challenge mit ihrer Bestenliste löschen?'))) return;
            try { await api('/' + encodeURIComponent(this.data.scenario.id), 'DELETE'); } catch (e) { return toast(e.message); }
            toast(T('Challenge gelöscht.'));
            this.openHub();
        },

        start: async function () {
            const run = this.data && this.data.me && this.data.me.running;
            if (run && !confirm(T('Dein laufender Versuch wird aufgegeben und zählt als Niederlage. Neu beginnen?'))) return;
            const btn = $(run ? 'sc-restart' : 'sc-start');
            if (btn) btn.disabled = true;
            try {
                const d = await api('/' + encodeURIComponent(this.data.scenario.id) + '/start', 'POST');
                this.continue_(d.asyncId);
            } catch (e) {
                toast(e.message);
                if (btn) btn.disabled = false;
            }
        },

        continue_: function (asyncId) {
            // from a replay the page is in replay mode: open the attempt on a fresh page
            if (MP.replay) { location.href = '/?async=' + encodeURIComponent(asyncId); return; }
            if (typeof closeModal === 'function') closeModal();
            ASYNC.open(asyncId);
        },

        // ── Making one from a replay turn (client/replay.js) ───────────────────

        /** Whether the replay's shown turn can become a challenge. */
        canSave: function () {
            if (typeof REPLAY === 'undefined' || !REPLAY.doc || !MP.user || MP.user.accountType === 'bot') return false;
            const f = REPLAY.doc.frames[REPLAY.at];
            return !!f && !f.over;
        },

        saveFromReplay: function () {
            if (!MP.user) { toast(T('Eigene Challenges gibt es nur mit Anmeldung.')); return MP.showAuthModal(); }
            if (typeof REPLAY !== 'undefined') REPLAY.pause();
            if (this.ed && this.ed.at !== REPLAY.at) this.ed = null;      // the changes belong to another turn
            const f = this.ed ? this.edState() : REPLAY.doc.frames[REPLAY.at];
            if (!f || f.over) return toast(T('In diesem Zug ist das Spiel schon zu Ende.'));
            const n = this.ed ? this.ed.edits.length : 0;
            const empires = f.players.map((p, i) => ({ p, i })).filter(x => x.p.kind !== 'barbar' && !x.p.dead);
            const who = p => { const lp = MP.lobbyPlayerOf ? MP.lobbyPlayerOf(p) : null; return lp && lp.name ? ' – ' + lp.name : ''; };
            const score = i => { try { return typeof victoryScore === 'function' ? (victoryScore(f, i) || {}).total || 0 : null; } catch (_) { return null; } };
            const levels = typeof KI_LEVELS !== 'undefined' ? KI_LEVELS : [{ k: 'leicht', n: 'leicht' }, { k: 'mittel', n: 'mittel' }, { k: 'schwer', n: 'schwer' }];
            const mine = empires.find(x => x.i === f.cur) || empires[0];
            modal('🎯 ' + T('Als Challenge speichern'), `<form id="sc-save" class="sc-save" onsubmit="SCENARIO.submitSave(); return false">
                <p class="sub">${esc(T('Runde %s, Zug %s: Die Challenge beginnt hier. Du spielst ein Reich, die KI alle anderen.', f.round, REPLAY.at + 1))}</p>
                <p class="sc-edit-line"><button type="button" class="btn" id="sc-edit-btn" onclick="SCENARIO.editStart()">✏ ${n ? esc(T('%s Änderungen – weiter bearbeiten', n)) : T('Spielstand vorher bearbeiten')}</button></p>
                <label>${T('Dein Reich')}<select id="sc-seat">${empires.map(x => {
                    const s = score(x.i);
                    return `<option value="${x.i}"${x === mine ? ' selected' : ''}>${esc(civName(x.p.civ))}${x.p.roman ? ' ' + esc(x.p.roman) : ''}${esc(who(x.p))}${s != null ? ' · ' + esc(T('%s Punkte', s)) : ''}</option>`;
                }).join('')}</select></label>
                <label>${T('Ziel')}<select id="sc-goal-type" onchange="SCENARIO.goalFields()">
                  <option value="winBy">${T('Gewinnen innerhalb von N Runden')}</option>
                  <option value="win">${T('Gewinnen')}</option>
                  <option value="survive">${T('N Runden überleben')}</option>
                  <option value="points">${T('X Punkte innerhalb von N Runden')}</option></select></label>
                <div class="sc-row"><label id="sc-rounds-l">${T('Runden')}<input type="number" id="sc-rounds" min="1" max="50" value="10"></label>
                  <label id="sc-points-l" hidden>${T('Punkte')}<input type="number" id="sc-points" min="1" max="10000" value="100"></label></div>
                <label>${T('KI-Stufe der Gegner')}<select id="sc-ki">${levels.map(l => `<option value="${esc(l.k)}"${l.k === 'mittel' ? ' selected' : ''}>${esc(l.n)}</option>`).join('')}</select></label>
                <label>${T('Name')}<input id="sc-title" maxlength="40" required></label>
                <label>${T('Beschreibung (freiwillig)')}<textarea id="sc-description" maxlength="300" rows="3"></textarea></label>
                <p class="sub">${T('Gespeichert werden nur der Spielstand und das Ziel – keine Namen und kein Protokoll.')}</p>
                <button class="btn wide primary" id="sc-save-btn" type="submit">${T('Speichern')}</button></form>`);
            wide();
            const d = this.draft;
            if (d) for (const [id, v] of Object.entries(d)) { const el = $(id); if (el && v != null && (id !== 'sc-seat' || [...el.options].some(o => o.value === v))) el.value = v; }
            this.goalFields();
        },

        /** The save form as typed – kept while the author edits the turn. */
        keepDraft: function () {
            const d = {};
            for (const id of ['sc-seat', 'sc-goal-type', 'sc-rounds', 'sc-points', 'sc-ki', 'sc-title', 'sc-description']) { const el = $(id); if (el) d[id] = el.value; }
            this.draft = d;
        },

        goalFields: function () {
            const t = ($('sc-goal-type') || {}).value;
            const r = $('sc-rounds-l'), p = $('sc-points-l');
            if (r) r.hidden = t === 'win';
            if (p) p.hidden = t !== 'points';
        },

        submitSave: async function () {
            const type = $('sc-goal-type').value;
            const goal = { type };
            if (type !== 'win') goal.rounds = parseInt($('sc-rounds').value, 10);
            if (type === 'points') goal.points = parseInt($('sc-points').value, 10);
            const btn = $('sc-save-btn');
            btn.disabled = true;
            try {
                const d = await api('', 'POST', {
                    gameId: REPLAY.id, turn: REPLAY.at, seat: parseInt($('sc-seat').value, 10),
                    goal, kiLevel: $('sc-ki').value, name: $('sc-title').value, description: $('sc-description').value,
                    edits: this.ed ? this.ed.edits : [],
                });
                this.ed = null;
                this.draft = null;
                toast(T('Challenge gespeichert.'));
                this.open(d.scenario.id);
            } catch (e) {
                toast(e.message);
                btn.disabled = false;
            }
        },

        // ── Editor (#144): change the turn before saving it (client/scenario-edit.js) ──────────
        ed: null,
        draft: null,

        /** The engine rules of this page (the replay's version) for client/scenario-edit.js. */
        edLib: function () {
            /* global TERRAIN, TECHS, techActive, techFeld, hexDistance, foreignClaimNear, claimsApart, moveAllowance, isVenice, popFoodCost */
            const g = f => { try { return f(); } catch (_) { return undefined; } };
            return {
                TERRAIN: g(() => TERRAIN), TECHS: g(() => TECHS), techActive: g(() => techActive), techFeld: g(() => techFeld),
                hexDistance: g(() => hexDistance), foreignClaimNear: g(() => foreignClaimNear), claimsApart: g(() => claimsApart),
                moveAllowance: g(() => moveAllowance), isVenice: g(() => isVenice), popFoodCost: g(() => popFoodCost),
            };
        },
        /** The turn with the changes so far. */
        edState: function () {
            const S2 = JSON.parse(JSON.stringify(this.ed.base));
            SCENARIO_EDIT.apply(S2, this.ed.edits, this.edLib());
            return S2;
        },
        edError: function (r) {
            const de = (window.MP_ERRORS || {})[r.error] || T('Fehler');
            let i = 0;
            return TS({ code: r.error, error: de.replace(/%s/g, () => String((r.args || [])[i++])), args: (r.args || []).map(String) });
        },

        editStart: function () {
            this.keepDraft();
            if (!this.ed || this.ed.at !== REPLAY.at) this.ed = { at: REPLAY.at, base: JSON.parse(JSON.stringify(REPLAY.doc.frames[REPLAY.at])), edits: [] };
            closeModal();
            document.documentElement.classList.add('sc-editing');
            this.edBar();
            this.edShow();
            if (!this.edHooked) {
                this.edHooked = true;
                // a tap on the map edits that tile instead of the game's own sheet (capture: before attachTaps)
                const map = $('map');
                if (map) map.addEventListener('click', e => {
                    if (!this.ed || !document.documentElement.classList.contains('sc-editing')) return;
                    e.stopImmediatePropagation();
                    const el = e.target.closest ? e.target.closest('[data-r]') : null;
                    if (el) this.edTile(+el.dataset.r, +el.dataset.c);
                }, true);
            }
        },
        edShow: function () {
            S = this.edState();
            if (typeof ui !== 'undefined' && ui) { ui.army = null; ui.mode = null; }
            redraw();
            if (window.MP) { MP.updateHudDelayed(); MP.updatePlayerList(); }
            const n = $('sc-ed-n');
            if (n) n.textContent = T('%s Änderungen', this.ed.edits.length);
            const u = $('sc-ed-undo');
            if (u) u.disabled = !this.ed.edits.length;
        },
        edBar: function () {
            let bar = $('sc-ed-bar');
            if (!bar) {
                bar = document.createElement('div');
                bar.id = 'sc-ed-bar';
                document.body.appendChild(bar);
            }
            bar.hidden = false;
            bar.innerHTML = `<div class="sc-ed-row"><b>✏ ${T('Challenge bearbeiten')}</b><span class="sub">${T('Feld antippen')}</span><span id="sc-ed-n" class="sub"></span></div>
              <div class="sc-ed-row"><button type="button" class="btn" id="sc-ed-undo" onclick="SCENARIO.edUndo()">↶ ${T('Zurück')}</button>
              <button type="button" class="btn" id="sc-ed-empires" onclick="SCENARIO.edEmpires()">${T('Reiche')}</button>
              <button type="button" class="btn" id="sc-ed-discard" onclick="SCENARIO.edStop(false)">${T('Verwerfen')}</button>
              <button type="button" class="btn primary" id="sc-ed-done" onclick="SCENARIO.edStop(true)">${T('Fertig')}</button></div>`;
        },
        /** Add a change – it stays only if the rules allow it. */
        edAdd: function (e) {
            const S2 = this.edState();
            const r = SCENARIO_EDIT.applyOne(S2, e, this.edLib());
            if (r) { toast(this.edError(r)); return false; }
            if (this.ed.edits.length >= SCENARIO_EDIT.MAX_EDITS) { toast(this.edError({ error: 'scenario_edit_too_many', args: [SCENARIO_EDIT.MAX_EDITS] })); return false; }
            this.ed.edits.push(e);
            closeModal();
            this.edShow();
            return true;
        },
        edUndo: function () {
            if (!this.ed || !this.ed.edits.length) return;
            this.ed.edits.pop();
            this.edShow();
        },
        /** Done: back to the save dialog (keep) – or throw the changes away. */
        edStop: function (keep) {
            document.documentElement.classList.remove('sc-editing');
            const bar = $('sc-ed-bar');
            if (bar) bar.hidden = true;
            closeModal();
            if (!keep) { this.ed = null; REPLAY.go(REPLAY.at); }
            this.saveFromReplay();
        },
        edOwners: function (S2, withBarbs, sel) {
            return S2.players.map((p, i) => ({ p, i })).filter(x => !x.p.dead && (withBarbs || x.p.kind !== 'barbar'))
                .map(x => `<option value="${x.i}"${x.i === sel ? ' selected' : ''}>${esc(x.p.kind === 'barbar' ? T('Barbaren') : civName(x.p.civ) + (x.p.roman ? ' ' + x.p.roman : ''))}</option>`).join('');
        },
        /** What can be changed on tile r/c. */
        edTile: function (r, c) {
            const S2 = this.edState();
            const city = S2.cities.find(x => x.r === r && x.c === c), army = S2.armies.find(x => x.r === r && x.c === c);
            const owner = i => { const p = S2.players[i]; return p ? (p.kind === 'barbar' ? T('Barbaren') : civName(p.civ) + (p.roman ? ' ' + p.roman : '')) : '?'; };
            const parts = [];
            if (city) {
                parts.push(`<h4 class="mpa-h">${city.cap ? '★ ' + T('Hauptstadt') : T('Stadt')} · ${esc(owner(city.owner))}</h4>
                  <div class="sc-row sc-ed-form"><label>${T('Bevölkerung')}<input type="number" id="sc-ed-pop" min="1" max="${SCENARIO_EDIT.MAX_POP}" value="${city.pop}"></label>
                  <button type="button" class="btn" id="sc-ed-pop-btn" onclick="SCENARIO.edAdd({ t: 'cityPop', id: ${city.id}, pop: parseInt(document.getElementById('sc-ed-pop').value, 10) })">${T('Übernehmen')}</button></div>`);
                if (!city.cap) parts.push(`<div class="sc-row sc-ed-form"><label>${T('Gehört')}<select id="sc-ed-city-owner">${this.edOwners(S2, false, city.owner)}</select></label>
                  <button type="button" class="btn" id="sc-ed-city-owner-btn" onclick="SCENARIO.edAdd({ t: 'cityOwner', id: ${city.id}, owner: parseInt(document.getElementById('sc-ed-city-owner').value, 10) })">${T('Übernehmen')}</button></div>
                  <button type="button" class="btn" id="sc-ed-city-del" onclick="SCENARIO.edAdd({ t: 'cityDel', id: ${city.id} })">${T('Stadt entfernen')}</button>`);
            } else {
                parts.push(`<h4 class="mpa-h">${T('Stadt gründen')}</h4>
                  <div class="sc-row sc-ed-form"><label>${T('Reich')}<select id="sc-ed-new-city-owner">${this.edOwners(S2, false, S2.cur)}</select></label>
                  <label>${T('Bevölkerung')}<input type="number" id="sc-ed-new-pop" min="1" max="${SCENARIO_EDIT.MAX_POP}" value="1"></label></div>
                  <button type="button" class="btn" id="sc-ed-city-add" onclick="SCENARIO.edAdd({ t: 'city', r: ${r}, c: ${c}, owner: parseInt(document.getElementById('sc-ed-new-city-owner').value, 10), pop: parseInt(document.getElementById('sc-ed-new-pop').value, 10) })">${T('Stadt gründen')}</button>`);
            }
            if (army) {
                parts.push(`<h4 class="mpa-h">${T('Armee')} · ${esc(owner(army.owner))}</h4>
                  <button type="button" class="btn" id="sc-ed-army-del" onclick="SCENARIO.edAdd({ t: 'armyDel', id: ${army.id} })">${T('Armee entfernen')}</button>`);
            } else {
                parts.push(`<h4 class="mpa-h">${T('Armee aufstellen')}</h4>
                  <div class="sc-row sc-ed-form"><label>${T('Reich')}<select id="sc-ed-army-owner">${this.edOwners(S2, true, city ? city.owner : S2.cur)}</select></label>
                  <button type="button" class="btn" id="sc-ed-army-add" onclick="SCENARIO.edAdd({ t: 'army', r: ${r}, c: ${c}, owner: parseInt(document.getElementById('sc-ed-army-owner').value, 10) })">${T('Armee aufstellen')}</button></div>`);
            }
            modal('✏ ' + T('Feld %s/%s', r, c), `<div class="sc-ed-tile">${parts.join('')}</div>`);
        },
        /** Technologies of an empire, and the stock of the one whose turn it is. */
        edEmpires: function (pick) {
            const S2 = this.edState();
            const empires = S2.players.map((p, i) => ({ p, i })).filter(x => !x.p.dead && x.p.kind !== 'barbar');
            const pi = empires.some(x => x.i === pick) ? pick : S2.cur;
            const p = S2.players[pi];
            const gT = s => (typeof window.T === 'function' ? window.T(s) : s);
            const techs = SCENARIO_EDIT.techsOf(this.edLib(), S2);
            const fields = [...new Set(techs.map(t => t.f))].sort((a, b) => a - b);
            const fieldName = f => (typeof FIELDS !== 'undefined' && FIELDS[f] ? gT(FIELDS[f]) : String(f));
            const res = p.res || { sci: 0, food: 0, coins: 0 };
            modal('✏ ' + T('Reiche'), `<div class="sc-ed-emp">
              <label>${T('Reich')}<select id="sc-ed-emp" onchange="SCENARIO.edEmpires(parseInt(this.value, 10))">${this.edOwners(S2, false, pi)}</select></label>
              ${pi === S2.cur ? `<h4 class="mpa-h">${T('Vorrat (am Zug)')}</h4><div class="sc-row sc-ed-form">
                <label>🔬<input type="number" id="sc-ed-sci" min="0" max="${SCENARIO_EDIT.MAX_RES}" value="${res.sci}"></label>
                <label>🌾<input type="number" id="sc-ed-food" min="0" max="${SCENARIO_EDIT.MAX_RES}" value="${res.food}"></label>
                <label>🪙<input type="number" id="sc-ed-coins" min="0" max="${SCENARIO_EDIT.MAX_RES}" value="${res.coins}"></label></div>`
                : `<p class="sub">${T('Den Vorrat gibt es nur für das Reich am Zug – die anderen bekommen ihr Einkommen zu Beginn ihres Zugs.')}</p>`}
              <h4 class="mpa-h">${T('Technologien')}</h4>
              <div class="sc-ed-techs">${fields.map(f => `<fieldset><legend>${esc(fieldName(f))}</legend>${techs.filter(t => t.f === f).sort((a, b) => (a.age - b.age) || (a.c - b.c))
                .map(t => `<label class="sc-ed-tech"><input type="checkbox" data-tech="${esc(t.k)}"${p.techs[t.k] ? ' checked' : ''}> ${esc(t.n)}</label>`).join('')}</fieldset>`).join('')}</div>
              <button type="button" class="btn wide primary" id="sc-ed-emp-ok" onclick="SCENARIO.edEmpiresOk(${pi})">${T('Übernehmen')}</button></div>`);
            wide();
        },
        edEmpiresOk: function (pi) {
            const S2 = this.edState(), p = S2.players[pi];
            const list = [];
            document.querySelectorAll('.sc-ed-techs input[data-tech]').forEach(cb => {
                const k = cb.dataset.tech;
                if (cb.checked !== !!p.techs[k]) list.push({ t: 'tech', owner: pi, k, on: cb.checked });
            });
            if ($('sc-ed-sci')) {
                const v = id => parseInt($(id).value, 10);
                const res = { sci: v('sc-ed-sci'), food: v('sc-ed-food'), coins: v('sc-ed-coins') };
                const old = p.res || {};
                if (res.sci !== old.sci || res.food !== old.food || res.coins !== old.coins) list.push(Object.assign({ t: 'res', owner: pi }, res));
            }
            if (!list.length) return closeModal();
            // all or nothing: check them together, as the server will
            const r = SCENARIO_EDIT.apply(S2, list, this.edLib());
            if (r.error) return toast(this.edError(r));
            if (this.ed.edits.length + list.length > SCENARIO_EDIT.MAX_EDITS) return toast(this.edError({ error: 'scenario_edit_too_many', args: [SCENARIO_EDIT.MAX_EDITS] }));
            this.ed.edits.push(...list);
            closeModal();
            this.edShow();
        },

        /** The challenge's name for lists of Korrespondenzspiele (client/mp/async.js). */
        label: c => '🎯 ' + T('Challenge „%s“', c.scenario.name),
    };

    const style = document.createElement('style');
    style.textContent = `
        #sc-create { margin:8px 0 4px; }
        .sc-games .sc-game { text-decoration:none; color:inherit; }
        .sc-games .sc-game:hover b { text-decoration:underline; }
        .sc-code { display:flex; gap:8px; margin:8px 0 4px; }
        .sc-code input { flex:1; font:inherit; text-transform:uppercase; letter-spacing:.08em; }
        .sc-code .btn { flex:0 0 auto; width:auto; margin:0; }
        .sc-list { list-style:none; padding:0; margin:0; }
        .sc-list li { padding:6px 0; border-bottom:1px solid rgba(127,127,127,.2); display:flex; flex-direction:column; gap:2px; }
        .sc-li-head { display:flex; align-items:center; justify-content:space-between; gap:8px; }
        .sc-fav { font-size:18px; line-height:1; color:#c9a227; background:none; border:0; cursor:pointer; padding:2px 4px; }
        .btn.sc-fav { font-size:13px; width:auto; }
        .sc-fav.on { color:#e0b400; }
        .sc-stats span { margin-right:8px; }
        .sc-tabs { margin:10px 0 6px; }
        .sc-bar { display:flex; gap:8px; margin:0 0 8px; }
        .sc-bar[hidden] { display:none; }
        .sc-bar input { flex:1; font:inherit; min-width:0; }
        .sc-bar select { flex:0 0 auto; font:inherit; max-width:45%; }
        .sc-social { display:flex; flex-wrap:wrap; gap:6px; align-items:center; margin:4px 0; }
        .sc-social .btn { width:auto; margin:0; }
        .sc-name { margin:0 0 2px; }
        .sc-desc { margin:6px 0; white-space:pre-wrap; }
        .sc-goal { font-weight:600; font-size:16px; margin:8px 0; }
        .sc-civ { display:inline-block; border-left:4px solid #999; padding:0 5px; margin:1px 2px 1px 0; background:rgba(127,127,127,.1); border-radius:3px; font-size:13px; }
        .sc-civ.me { font-weight:700; }
        .sc-civ.dead { opacity:.5; text-decoration:line-through; }
        .sc-owner { margin:12px 0; padding:8px 10px; border-radius:6px; background:rgba(127,127,127,.12); }
        .sc-owner .btn { width:auto; margin:4px 6px 0 0; }
        .sc-codeval { letter-spacing:.1em; }
        .sc-save label { display:block; margin:0 0 8px; font-size:14px; }
        .sc-save select, .sc-save input, .sc-save textarea { display:block; width:100%; box-sizing:border-box; font:inherit; margin-top:2px; }
        .sc-row { display:flex; gap:10px; }
        .sc-row label { flex:1; }
        .sc-edit-line .btn { width:auto; margin:0 0 8px; }
        #sc-ed-bar { position:fixed; left:50%; transform:translateX(-50%); bottom:calc(var(--bar-h, 58px) + 10px); z-index:29;
            width:min(640px, calc(100% - 32px)); box-sizing:border-box; background:rgba(255,255,240,.97); border:2px solid #9d3b2f;
            border-radius:8px; padding:6px 10px; box-shadow:0 4px 10px rgba(0,0,0,.2); font-size:13px; color:#333; }
        #sc-ed-bar[hidden], html.sc-editing #mp-replay-bar { display:none; }
        .sc-ed-row { display:flex; flex-wrap:wrap; align-items:center; gap:6px 10px; }
        .sc-ed-row + .sc-ed-row { margin-top:4px; }
        .sc-ed-row .btn { width:auto; margin:0; }
        .sc-ed-tile .btn, .sc-ed-form .btn { width:auto; margin:4px 0; align-self:flex-end; }
        .sc-ed-form { align-items:flex-end; }
        .sc-ed-tile label, .sc-ed-emp label { display:block; font-size:14px; }
        .sc-ed-tile input, .sc-ed-tile select, .sc-ed-emp input, .sc-ed-emp select { display:block; width:100%; box-sizing:border-box; font:inherit; }
        .sc-ed-techs { display:flex; flex-wrap:wrap; gap:8px; }
        .sc-ed-techs fieldset { flex:1 1 200px; margin:0; border:1px solid rgba(127,127,127,.3); border-radius:6px; }
        .sc-ed-techs label.sc-ed-tech { display:flex; gap:6px; align-items:center; font-size:13px; }
        .sc-ed-techs label.sc-ed-tech input { width:auto; display:inline; }
    `;
    document.head.appendChild(style);

    window.SCENARIO = SCENARIO;
})();
