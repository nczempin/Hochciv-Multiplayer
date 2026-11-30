/**
 * express-rate-limit, with one difference: every limiter keeps its counters in a store this module
 * knows, so the local test runner can reset all of them before each test (tests/run-all.js,
 * POST /api/test/reset – only with TEST_HOOKS=on outside production, see server.js).
 *
 * Use it exactly like express-rate-limit: `require('../utils/rateLimit')({ windowMs, max, … })`.
 */
const { rateLimit, MemoryStore } = require('express-rate-limit');

const stores = [];

function limiter(options = {}) {
    const store = options.store || new MemoryStore();
    stores.push(store);
    return rateLimit({ ...options, store });
}

/** Forgets every counter of every limiter. */
async function resetAll() {
    await Promise.all(stores.map(s => (s.resetAll ? s.resetAll() : null)));
    return stores.length;
}

/** The answer of a full limiter, unless a route has its own. */
const TOO_MANY = { error: 'Zu viele Anfragen. Bitte versuche es später erneut.' };

/**
 * The usual limiter of a route file (CQ-06 of the code quality review): `max` requests per minute
 * (per IP unless `options.keyGenerator` says otherwise), the standard message and headers. Every
 * call has its own counters; `options` override the defaults.
 */
function perMinute(max, options = {}) {
    return limiter({ windowMs: 60 * 1000, max, message: TOO_MANY, standardHeaders: true, legacyHeaders: false, ...options });
}

module.exports = limiter;
module.exports.perMinute = perMinute;
module.exports.resetAll = resetAll;
