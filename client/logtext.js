/**
 * The game log in the player's language. The server writes it in German and records with each
 * entry what it is made of (e.t, utils/logtext.js): T() keys with their arguments, and literal
 * text. Here a line is put together again in the player's language:
 *
 *   · a key goes through HC_I18N.t (our table, then the game's UI_EN), its arguments first,
 *   · literal text that is a German game name or text (nations, abilities, techs, events,
 *     wonders, ages, fields, terrain – the game has both languages in DATA_DE / DATA_EN) is
 *     swapped, also inside a list ("Astronomie, Philosophie"),
 *   · an entry without e.t (older states, older game versions) is translated as a server
 *     message (HC_I18N.tr) – close, not always complete.
 *
 * Used by mp.js for the game's log (logHtml: Protokoll, "since your last turn", the turn's log)
 * and by client/scenes.js for the scene texts. Loaded after client/i18n.js (inject.js).
 */
const LOGTEXT = (function () {
    'use strict';
    let names = null;

    /** German game name or text → the player's language, from the game's two data tables. */
    function buildNames() {
        names = new Map();
        if (typeof DATA_DE === 'undefined' || !DATA_DE || typeof DATA_EN === 'undefined') return;
        const D = DATA_DE, E = DATA_EN;
        const add = (de, en) => { if (de && en && de !== en && typeof de === 'string' && !names.has(de)) names.set(de, en); };
        const pairs = (d, e) => { if (!d || !e) return; add(d[0], e[0]); add(d[1], e[1]); };
        (D.ages || []).forEach((n, i) => add(n, E.ages && E.ages[i]));
        (D.fields || []).forEach((n, i) => add(n, E.fields && E.fields[i]));
        for (const k in D.terrain || {}) add(D.terrain[k], E.terrain && E.terrain[k]);
        for (const k in D.civ || {}) add(D.civ[k], E.civ && E.civ[k]);
        for (const c in D.abil || {}) for (const k in D.abil[c]) pairs(D.abil[c][k], E.abil && E.abil[c] && E.abil[c][k]);
        for (const k in D.tech || {}) pairs(D.tech[k], E.tech && E.tech[k]);
        for (const k in D.event || {}) pairs(D.event[k], E.event && E.event[k]);
        for (const k in D.wonder || {}) pairs(D.wonder[k], E.wonder && E.wonder[k]);
        for (const k in D.tile || {}) add(k, E.tile && E.tile[k]);
        (D.maps || []).forEach((n, i) => add(n, E.maps && E.maps[i]));
    }

    /* Lines the engine writes without T() (game repo: bots.js, expansion.js, engine.js). Their
       English is in client/i18n.js; here only the German template, %s for the parts. */
    const TEMPLATES = [
        '%s: Siedler findet keinen Platz.',
        '%s: nichts mehr zu forschen in %s.',
        '%s: %s gebaut (Stufe %s, %s Münzen).',
        '%s: %s gebaut (Stufe %s).',
        '%s: Der Koloss stellt zwei kostenlose Armeen.',
        'Ereignis: %s',
        'Rundenende: %s gewinnt nach Punkten (%s).',
        'Rundenende: %s gewinnt nach Punkten (%s)',
        'Rundenende: %s gewinnt. ',
        'Neues Spiel — %s',
    ].map(k => [k, new RegExp('^' + k.split('%s').map(x => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('([\\s\\S]+?)') + '$')]);
    // fixed bits inside those lines
    const PHRASES = [['1 gegen 1: '], [' · Ereignisse (leicht)'], [' · Ereignisse (hart)']];

    function template(s) {
        for (const [k, re] of TEMPLATES) {
            const m = re.exec(s);
            if (m) return HC_I18N.t(k, ...m.slice(1).map(x => literal(x, true)));
        }
        return null;
    }

    /** Literal text: a name as a whole, or the names in a list; anything else stays. */
    function literal(s, inner) {
        if (typeof s !== 'string' || !s) return s;
        if (!names) buildNames();
        if (names.has(s)) return names.get(s);
        if (!inner) { const tp = template(s); if (tp != null) return tp; }
        for (const [de] of PHRASES) if (s.includes(de)) s = s.split(de).join(HC_I18N.t(de));
        // names joined with " und " (several winners)
        if (s.includes(' und ')) return s.split(' und ').map(x => literal(x, true)).join(HC_I18N.t(' und '));
        const t = s.trim();
        if (t !== s && names.has(t)) return s.replace(t, names.get(t));
        // "Astronomie, Philosophie" / "Russland (KI)" / "Russland II": swap the known pieces
        return s.replace(/[^,·:()\n]+/g, piece => {
            const p = piece.trim();
            if (!p) return piece;
            if (names.has(p)) return piece.replace(p, names.get(p));
            const roman = /^(.*\S)\s+([IVX]+|\d+)$/.exec(p);        // a second empire of the same nation, or "Russland 12"
            if (roman && names.has(roman[1])) return piece.replace(p, names.get(roman[1]) + ' ' + roman[2]);
            return piece;
        });
    }

    function arg(x) {
        if (Array.isArray(x)) return parts(x);
        return typeof x === 'string' ? literal(x) : x;
    }

    function parts(list) {
        return list.map(p => (p && typeof p === 'object' && typeof p.k === 'string')
            ? HC_I18N.t(p.k, ...(p.a || []).map(arg))
            : literal(p)).join('');
    }

    /** The text of log entry e ({ m, t }) in the player's language. */
    function text(e) {
        if (!e || typeof e.m !== 'string' || HC_I18N.lang() === 'de') return e && e.m;
        // a line the engine writes without T() as a whole first: the server's e.t for it is
        // accidental (a name in it was a T output a moment before) and would leave the
        // template's fixed text German, piece by piece
        const whole = template(e.m);
        if (whole != null) return whole;
        if (Array.isArray(e.t)) {
            try { return parts(e.t); } catch (_) { /* fall back below */ }
        }
        // game texts (event descriptions …) and the engine's lines without T() first – as a server
        // message a loose pattern would translate bits of them and leave the rest German
        if (!names) buildNames();
        if (names.has(e.m)) return names.get(e.m);
        const roll = /^(🎲 \d+ — )([\s\S]*)$/.exec(e.m);
        return roll ? roll[1] + literal(HC_I18N.tr(roll[2])) : literal(HC_I18N.tr(e.m));
    }

    /** Copies of the entries with their text in the player's language. */
    function entries(list) {
        if (!Array.isArray(list) || HC_I18N.lang() === 'de') return list;
        return list.map(e => (e && typeof e.m === 'string' && !e.lt ? Object.assign({}, e, { m: text(e), lt: 1 }) : e));
    }

    const BATCH_LOG_KEY = 'hochciv.log.batchTimes';

    function showBatchTimes() {
        try { return localStorage.getItem(BATCH_LOG_KEY) === '1'; } catch (_) { return false; }
    }

    function setShowBatchTimes(on) {
        try { localStorage.setItem(BATCH_LOG_KEY, on ? '1' : '0'); } catch (_) { }
    }

    function pad2(n) { return n < 10 ? '0' + n : String(n); }

    function formatBatchTime(ms) {
        if (typeof ms !== 'number' || !Number.isFinite(ms)) return '';
        const d = new Date(ms);
        if (Number.isNaN(d.getTime())) return '';
        return `${pad2(d.getHours())}:${pad2(d.getMinutes())}:${pad2(d.getSeconds())}`;
    }

    function formatBatchBudget(batch) {
        if (!batch || typeof batch !== 'object') return '';
        const spentMs = typeof batch.turnElapsedMs === 'number' && Number.isFinite(batch.turnElapsedMs)
            ? batch.turnElapsedMs
            : (typeof batch.elapsedMs === 'number' && Number.isFinite(batch.elapsedMs) ? batch.elapsedMs : null);
        if (spentMs == null) return '';
        const spentSec = Math.round(Math.max(0, spentMs) / 1000);
        if (typeof batch.totalMs === 'number' && Number.isFinite(batch.totalMs) && batch.totalMs > 0) {
            const totalSec = Math.round(batch.totalMs / 1000);
            return `${spentSec} / ${totalSec} s`;
        }
        return `${spentSec} s`;
    }

    function escAttr(s) {
        return String(s).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    }

    function batchBadgeHtml(batch) {
        if (!batch || typeof batch !== 'object') return '';
        const timeStr = formatBatchTime(batch.submittedAt);
        const budgetStr = formatBatchBudget(batch);
        const parts = [];
        if (timeStr) parts.push(timeStr);
        if (budgetStr) parts.push(budgetStr);
        if (!parts.length) return '';
        const count = typeof batch.count === 'number' && batch.count > 0 ? batch.count : null;
        const title = count === 1
            ? HC_I18N.t('Batch eingereicht (1 Aktion)')
            : (count != null ? HC_I18N.t('Batch eingereicht (%s Aktionen)', count) : HC_I18N.t('Batch eingereicht'));
        const seqAttr = Number.isInteger(batch.logSeq) ? ` data-log-seq="${batch.logSeq}"` : '';
        return `<div class="logline batch-ts"${seqAttr} title="${escAttr(title)}">⏱ ${escAttr(parts.join(' · '))}</div>`;
    }

    function batchTargetSeq(b) {
        if (!b || typeof b !== 'object') return null;
        if (Number.isInteger(b.logSeq)) return b.logSeq;
        if (Number.isInteger(b.fromLogSeq)) return b.fromLogSeq;
        return null;
    }

    /**
     * Render log entries with one concise batch timestamp badge per submitted batch.
     * Opt-in via showBatchTimes() (default off) or opts.enabled.
     */
    function renderWithBatchTimes(list, batchLog, renderChunk, opts) {
        if (!Array.isArray(list) || !Array.isArray(batchLog) || !batchLog.length) {
            return renderChunk(list);
        }
        const enabled = opts && typeof opts.enabled === 'boolean' ? opts.enabled : showBatchTimes();
        if (!enabled) return renderChunk(list);

        let firstSeq = null;
        let lastSeq = null;
        for (let i = 0; i < list.length; i++) {
            const s = list[i] && list[i].seq;
            if (Number.isInteger(s)) {
                if (firstSeq == null || s < firstSeq) firstSeq = s;
                if (lastSeq == null || s > lastSeq) lastSeq = s;
            }
        }
        if (firstSeq == null || lastSeq == null) return renderChunk(list);

        const batches = batchLog
            .map((b, idx) => ({ b, seq: batchTargetSeq(b), idx }))
            .filter(x => x.seq != null && x.seq >= firstSeq && x.seq <= lastSeq)
            .sort((a, b) => a.seq - b.seq || a.idx - b.idx);

        if (!batches.length) return renderChunk(list);

        const out = [];
        let chunk = [];
        let bi = 0;
        const flushChunk = () => {
            if (chunk.length) {
                out.push(renderChunk(chunk));
                chunk = [];
            }
        };

        for (let i = 0; i < list.length; i++) {
            const e = list[i];
            chunk.push(e);
            const eseq = e && Number.isInteger(e.seq) ? e.seq : null;
            if (eseq != null && bi < batches.length && batches[bi].seq <= eseq) {
                flushChunk();
                while (bi < batches.length && batches[bi].seq <= eseq) {
                    const badge = batchBadgeHtml(batches[bi].b);
                    if (badge) out.push(badge);
                    bi++;
                }
            }
        }
        flushChunk();
        while (bi < batches.length) {
            const badge = batchBadgeHtml(batches[bi].b);
            if (badge) out.push(badge);
            bi++;
        }
        return out.join('');
    }

    return {
        text,
        entries,
        literal,
        BATCH_LOG_KEY,
        showBatchTimes,
        setShowBatchTimes,
        formatBatchTime,
        formatBatchBudget,
        batchBadgeHtml,
        renderWithBatchTimes,
    };
})();
