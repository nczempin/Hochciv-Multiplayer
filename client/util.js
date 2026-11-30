/**
 * Helpers every client page shares (window.MPUtil). Loaded first: by inject.js on the game page,
 * by account.html and admin.html on theirs – the scripts after it keep a short local name
 * (const esc = MPUtil.esc) instead of a copy of their own.
 */
(function () {
    'use strict';

    /** Escape text for use inside HTML – element text and attributes in either quote. */
    const esc = t => String(t == null ? '' : t).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

    window.MPUtil = { esc };
})();
