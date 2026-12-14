/**
 * MMR vs. time SVG chart (#83 MVP + #84 multi-player overlay & arena windows).
 */
(function () {
    'use strict';
    if (typeof window !== 'undefined' && window.MMR_CHART) return;
    const esc = typeof MPUtil !== 'undefined' ? MPUtil.esc : (s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])));
    const T = (de, ...a) => (typeof HC_I18N !== 'undefined' ? HC_I18N.t(de, ...a) : de);
    const COLORS = ['#702010', '#1d5c8b', '#2b7a3d', '#8c4fb8', '#c46a10', '#117a7a', '#a12559', '#5a6321'];

    function isoDay(d) { return d.toISOString().slice(0, 10); }

    function presetRange(preset) {
        if (preset === 'all') return { from: '', to: '' };
        const days = preset === '7d' ? 7 : 30;
        const now = new Date();
        const from = new Date(now.getTime() - days * 86400000);
        return { from: isoDay(from), to: isoDay(now) };
    }

    function fmtShortDate(iso) {
        const d = new Date(iso);
        if (Number.isNaN(d.getTime())) return '';
        const loc = typeof HC_I18N !== 'undefined' ? HC_I18N.locale() : undefined;
        return d.toLocaleDateString(loc, { day: '2-digit', month: '2-digit' });
    }

    function fmtDateTime(iso) {
        const d = new Date(iso);
        if (Number.isNaN(d.getTime())) return '';
        const loc = typeof HC_I18N !== 'undefined' ? HC_I18N.locale() : undefined;
        return d.toLocaleString(loc, { day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit' });
    }

    function buildSvg(series, arenaWindows, showArena) {
        const nonEmpty = (series || []).filter(s => s.points && s.points.length);
        if (!nonEmpty.length) return `<p class="sub">${esc(T('Keine MMR-Daten in diesem Zeitraum.'))}</p>`;

        const W = 540, H = 200, PL = 46, PR = 14, PT = 14, PB = 26;
        const pw = W - PL - PR, ph = H - PT - PB;
        let minT = Infinity, maxT = -Infinity, minM = Infinity, maxM = -Infinity;
        for (const s of nonEmpty) {
            for (const p of s.points) {
                const ms = new Date(p.t).getTime();
                if (ms < minT) minT = ms;
                if (ms > maxT) maxT = ms;
                if (p.mmr < minM) minM = p.mmr;
                if (p.mmr > maxM) maxM = p.mmr;
            }
        }
        if (minT === maxT) { minT -= 3600000; maxT += 3600000; }
        if (minM === maxM) { minM -= 25; maxM += 25; }
        const padM = Math.max(10, Math.round((maxM - minM) * 0.08));
        minM = Math.max(0, minM - padM);
        maxM += padM;

        const xOf = ms => PL + ((ms - minT) / (maxT - minT)) * pw;
        const yOf = m => PT + ph - ((m - minM) / (maxM - minM)) * ph;

        let bands = '';
        if (showArena && Array.isArray(arenaWindows)) {
            for (const w of arenaWindows) {
                const s = Math.max(minT, new Date(w.start).getTime());
                const e = Math.min(maxT, new Date(w.end).getTime());
                if (e <= s) continue;
                const x1 = xOf(s).toFixed(1), x2 = xOf(e).toFixed(1);
                bands += `<rect x="${x1}" y="${PT}" width="${Math.max(2, x2 - x1).toFixed(1)}" height="${ph}" fill="rgba(112,32,16,0.10)"><title>${esc(T('Arena aktiv'))}: ${esc(fmtDateTime(w.start))} – ${esc(fmtDateTime(w.end))}</title></rect>`;
            }
        }

        const gridY = [minM, Math.round((minM + maxM) / 2), maxM].map(v => {
            const y = yOf(v).toFixed(1);
            return `<line x1="${PL}" y1="${y}" x2="${W - PR}" y2="${y}" stroke="rgba(0,0,0,0.10)" stroke-dasharray="2,2"/><text x="${PL - 6}" y="${Number(y) + 3}" text-anchor="end" font-size="10" fill="rgba(0,0,0,0.65)">${v}</text>`;
        }).join('');

        const midT = (minT + maxT) / 2;
        const labelsX = [minT, midT, maxT].map((ms, idx) => {
            const x = xOf(ms).toFixed(1);
            const anchor = idx === 0 ? 'start' : idx === 2 ? 'end' : 'middle';
            return `<text x="${x}" y="${H - 6}" text-anchor="${anchor}" font-size="10" fill="rgba(0,0,0,0.65)">${esc(fmtShortDate(new Date(ms).toISOString()))}</text>`;
        }).join('');

        const lines = nonEmpty.map((s, idx) => {
            const col = COLORS[idx % COLORS.length];
            const pts = s.points.map(p => `${xOf(new Date(p.t).getTime()).toFixed(1)},${yOf(p.mmr).toFixed(1)}`).join(' ');
            const dots = s.points.length <= 80 ? s.points.map(p =>
                `<circle cx="${xOf(new Date(p.t).getTime()).toFixed(1)}" cy="${yOf(p.mmr).toFixed(1)}" r="2.8" fill="${col}"><title>${esc(s.username)}: ${p.mmr} MMR (${esc(fmtDateTime(p.t))})</title></circle>`
            ).join('') : '';
            return `<polyline fill="none" stroke="${col}" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" points="${pts}"/>${dots}`;
        }).join('');

        const legend = nonEmpty.length > 1 ? `<div class="hcm-legend">${nonEmpty.map((s, idx) =>
            `<span><i style="background:${COLORS[idx % COLORS.length]}"></i>${esc(s.username)}</span>`).join('')}</div>` : '';

        return `<svg class="hcm-svg" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(T('MMR-Verlauf'))}">
            ${bands}${gridY}${labelsX}
            <line x1="${PL}" y1="${PT}" x2="${PL}" y2="${PT + ph}" stroke="rgba(0,0,0,0.22)"/>
            <line x1="${PL}" y1="${PT + ph}" x2="${W - PR}" y2="${PT + ph}" stroke="rgba(0,0,0,0.22)"/>
            ${lines}
        </svg>${legend}`;
    }

    function controlsHtml(state, showArenaOption) {
        const btn = (k, label) => `<button type="button" class="btn small ${state.preset === k ? 'on' : ''}" data-preset="${k}">${esc(label)}</button>`;
        return `<div class="hcm-controls">
            <div class="hcm-presets">${btn('7d', T('7 Tage'))}${btn('30d', T('30 Tage'))}${btn('all', T('Alle'))}</div>
            <label class="hcm-date">${esc(T('Von'))} <input type="date" data-bound="from" value="${esc(state.from)}"></label>
            <label class="hcm-date">${esc(T('Bis'))} <input type="date" data-bound="to" value="${esc(state.to)}"></label>
            ${showArenaOption ? `<label class="hcm-check"><input type="checkbox" data-arena ${state.showArena ? 'checked' : ''}> ${esc(T('Arena-Zeiträume'))}</label>` : ''}
        </div>`;
    }

    async function renderSingle(container, userId) {
        if (!container || !userId) return;
        const init = presetRange('30d');
        const state = { preset: '30d', from: init.from, to: init.to, showArena: false };

        async function load() {
            const chartEl = container.querySelector('.hcm-plot');
            if (chartEl) chartEl.innerHTML = `<p class="sub">${esc(T('Lade …'))}</p>`;
            const q = new URLSearchParams({ user: userId });
            if (state.from) q.set('from', state.from);
            if (state.to) q.set('to', state.to);
            try {
                const res = await fetch('/api/stats/mmr-history?' + q, { credentials: 'same-origin' });
                const data = await res.json();
                if (!res.ok) throw new Error((data && data.error) || T('Fehler'));
                if (chartEl) chartEl.innerHTML = buildSvg(data.series, data.arenaWindows, false);
            } catch (e) {
                if (chartEl) chartEl.innerHTML = `<p class="sub error">${esc(e.message)}</p>`;
            }
        }

        function drawShell() {
            container.innerHTML = `${controlsHtml(state, false)}<div class="hcm-plot"></div>`;
            container.querySelectorAll('[data-preset]').forEach(b => b.onclick = () => {
                state.preset = b.dataset.preset;
                const r = presetRange(state.preset);
                state.from = r.from; state.to = r.to;
                drawShell();
                load();
            });
            container.querySelectorAll('[data-bound]').forEach(inp => inp.onchange = () => {
                state.preset = '';
                state[inp.dataset.bound] = inp.value;
                drawShell();
                load();
            });
        }
        drawShell();
        load();
    }

    async function renderOverlay(container, { users = [], selectedIds = null, group = null } = {}) {
        if (!container) return;
        const init = presetRange('30d');
        const picked = new Set(selectedIds || users.slice(0, 6).map(u => u.id));
        const state = { preset: '30d', from: init.from, to: init.to, showArena: true, users: users.slice() };

        async function load() {
            const chartEl = container.querySelector('.hcm-plot');
            const ids = [...picked];
            if (!ids.length && group !== 'bots') {
                if (chartEl) chartEl.innerHTML = `<p class="sub">${esc(T('Mindestens einen Spieler auswählen.'))}</p>`;
                return;
            }
            if (chartEl) chartEl.innerHTML = `<p class="sub">${esc(T('Lade …'))}</p>`;
            const q = new URLSearchParams();
            if (ids.length) q.set('users', ids.join(','));
            else if (group) q.set('group', group);
            if (state.from) q.set('from', state.from);
            if (state.to) q.set('to', state.to);
            if (state.showArena) q.set('arenaWindows', '1');
            try {
                const res = await fetch('/api/stats/mmr-history?' + q, { credentials: 'same-origin' });
                const data = await res.json();
                if (!res.ok) throw new Error((data && data.error) || T('Fehler'));
                if (!state.users.length && Array.isArray(data.series)) {
                    state.users = data.series.map(s => ({ id: s.id, username: s.username }));
                    state.users.forEach(u => picked.add(u.id));
                    drawShell();
                }
                const target = container.querySelector('.hcm-plot');
                if (target) target.innerHTML = buildSvg(data.series, data.arenaWindows, state.showArena);
            } catch (e) {
                const target = container.querySelector('.hcm-plot');
                if (target) target.innerHTML = `<p class="sub error">${esc(e.message)}</p>`;
            }
        }

        function drawShell() {
            const picker = state.users.length ? `<div class="hcm-pick">${state.users.slice(0, 20).map(u =>
                `<label class="hcm-check"><input type="checkbox" data-uid="${esc(u.id)}" ${picked.has(u.id) ? 'checked' : ''}> ${esc(u.username)}</label>`).join('')}</div>` : '';
            container.innerHTML = `${controlsHtml(state, true)}${picker}<div class="hcm-plot"></div>`;
            container.querySelectorAll('[data-preset]').forEach(b => b.onclick = () => {
                state.preset = b.dataset.preset;
                const r = presetRange(state.preset);
                state.from = r.from; state.to = r.to;
                drawShell();
                load();
            });
            container.querySelectorAll('[data-bound]').forEach(inp => inp.onchange = () => {
                state.preset = '';
                state[inp.dataset.bound] = inp.value;
                drawShell();
                load();
            });
            const arenaCb = container.querySelector('[data-arena]');
            if (arenaCb) arenaCb.onchange = () => { state.showArena = arenaCb.checked; load(); };
            container.querySelectorAll('[data-uid]').forEach(cb => cb.onchange = () => {
                if (cb.checked) picked.add(cb.dataset.uid);
                else picked.delete(cb.dataset.uid);
                load();
            });
        }
        drawShell();
        load();
    }

    if (typeof document !== 'undefined') {
        const st = document.createElement('style');
        st.textContent = `
            .hcm-controls { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; margin: 6px 0 8px; font-size: 13px; }
            .hcm-presets { display: flex; gap: 4px; }
            .hcm-presets .btn.on { background: #702010; color: #fff; }
            .hcm-date, .hcm-check { display: inline-flex; align-items: center; gap: 4px; font-size: 12px; }
            .hcm-pick { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 8px; max-height: 90px; overflow-y: auto; }
            .hcm-svg { width: 100%; height: auto; display: block; background: rgba(255,255,255,0.45); border: 1px solid rgba(0,0,0,0.12); border-radius: 6px; }
            .hcm-legend { display: flex; flex-wrap: wrap; gap: 10px; margin-top: 6px; font-size: 12px; }
            .hcm-legend span { display: inline-flex; align-items: center; gap: 5px; }
            .hcm-legend i { width: 10px; height: 10px; border-radius: 2px; display: inline-block; }
        `;
        document.head.appendChild(st);
    }

    const API = { renderSingle, renderOverlay, buildSvg, presetRange };
    if (typeof window !== 'undefined') window.MMR_CHART = API;
    if (typeof module !== 'undefined' && module.exports) module.exports = API;
})();
