/**
 * Helpers every client page shares (window.MPUtil). Loaded first: by inject.js on the game page,
 * by account.html and admin.html on theirs – the scripts after it keep a short local name
 * (const esc = MPUtil.esc) instead of a copy of their own.
 */
(function () {
    'use strict';

    /** Escape text for use inside HTML – element text and attributes in either quote. */
    const esc = t => String(t == null ? '' : t).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

    /**
     * A JSON request to the server: the answer's data, or an Error with the server's message in
     * the player's language (client/i18n.js), with the server's code and args (CQ-32) – `error` is the
 * German text when there is none.
     */
    async function api(url, { method = 'GET', body, error = 'Fehler' } = {}) {
        const opts = { method, cache: 'no-cache', credentials: 'include' };
        if (body !== undefined) Object.assign(opts, { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
        const res = await fetch(url, opts);
        const data = await res.json().catch(() => ({}));
        if (!res.ok || data.error) throw Object.assign(new Error(data.error ? HC_I18N.tr(data) : HC_I18N.t(error)), { code: data.code, args: data.args });
        return data;
    }

    window.MPUtil = { esc, api };
})();
