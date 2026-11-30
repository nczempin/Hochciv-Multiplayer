/**
 * HTTP helpers shared by the route files (code quality review CQ-05, CQ-06).
 */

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
    res.status(client ? err.status : 500).json({ error: client ? err.message : 'Serverfehler' });
}

module.exports = { errorHandler };
