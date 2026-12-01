/**
 * HTTP helpers shared by the route files (code quality review CQ-05, CQ-06).
 */
const { fail } = require('./errors');

/**
 * Central error handler, registered last in server.js (CQ-05). Every error a route throws, an async
 * route rejects with (Express 5) or passes to next() ends here as JSON – no HTML error page.
 * Client errors of the body parser & co. (http-errors with expose, e.g. 413 "request entity too
 * large") keep their status and text; everything else is logged and answered with 500
 * 'Serverfehler'. Logged is the path without the query string (tokens travel there).
 */
function errorHandler(err, req, res, next) {
    if (res.headersSent) return next(err);
    const client = !!err && err.expose === true && err.status >= 400 && err.status < 500;
    if (!client) console.error(`[HTTP] ${req.method} ${req.originalUrl.split('?')[0]}`, err);
    res.status(client ? err.status : 500).json(client ? { error: err.message } : fail('server_error'));
}

/**
 * Answers with the result of a service call (CQ-06): `{ error }` → 400, anything else as it is
 * (nothing → `{ ok: true }`), a rejected promise → logged under `tag` and 500 'Serverfehler'.
 *   const send = sendResult('[Maps API]');  …  send(res, service.list(req.user))
 */
function sendResult(tag) {
    return (res, p) => p.then(r => {
        if (r && r.error) return res.status(400).json(r);
        res.json(r || { ok: true });
    }).catch(err => {
        console.error(tag, err);
        res.status(500).json(fail('server_error'));
    });
}

module.exports = { errorHandler, sendResult };
