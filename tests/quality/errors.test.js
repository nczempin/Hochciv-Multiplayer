/**
 * Central error handling of the code quality review (security/CODE_QUALITY_REVIEW.md, step 2):
 *
 *   node tests/quality/errors.test.js [http://localhost:3000]
 *
 *   · CQ-05 a thrown, rejected or next(err) error answers JSON 500 'Serverfehler' and is logged;
 *           client errors of the body parser keep their status; on the server a broken JSON
 *           body gets JSON, not Express's HTML page
 */
const express = require('express');
const { errorHandler } = require('../../utils/http');

const BASE = (process.argv[2] || 'http://localhost:3000').replace(/\/$/, '');
let failed = 0;
const ok = (cond, name, info) => {
    console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${info ? '  (' + info + ')' : ''}`);
    if (!cond) failed++;
};

async function inProcess() {
    const app = express();
    const router = express.Router();
    router.get('/throw', () => { throw new Error('boom'); });
    router.get('/reject', async () => { await null; throw new Error('boom'); });
    router.get('/next', (req, res, next) => next(new Error('boom')));
    router.post('/json', express.json({ limit: '1kb' }), (req, res) => res.json({ ok: true }));
    router.get('/upstream', async () => { const e = new Error('Google said 401'); e.status = 401; throw e; });
    app.use('/api/x', router);
    app.use(errorHandler);
    const server = app.listen(0);
    const url = `http://127.0.0.1:${server.address().port}/api/x`;
    const logged = [];
    const orig = console.error;
    console.error = (...a) => logged.push(a.map(String).join(' '));
    try {
        for (const path of ['/throw', '/reject', '/next?token=secret-token']) {
            const r = await fetch(url + path);
            const body = await r.json().catch(() => null);
            ok(r.status === 500 && body && body.error === 'Serverfehler', `CQ-05 ${path} → JSON 500 Serverfehler`, r.status);
        }
        ok(logged.length === 3, 'CQ-05 each 500 is logged', logged.length);
        ok(logged.some(l => l.includes('GET /api/x/next')) && !logged.some(l => l.includes('secret-token')),
            'CQ-05 the log names the path, not the query string');
        const bad = await fetch(url + '/json', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{bad' });
        const badBody = await bad.json().catch(() => null);
        ok(bad.status === 400 && badBody && typeof badBody.error === 'string', 'CQ-05 a broken JSON body → JSON 400', bad.status);
        const big = await fetch(url + '/json', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ x: 'y'.repeat(4000) }) });
        ok(big.status === 413 && (await big.json().catch(() => null)), 'CQ-05 a too large body → JSON 413', big.status);
        const up = await fetch(url + '/upstream');
        ok(up.status === 500 && (await up.json()).error === 'Serverfehler', 'CQ-05 an upstream library\'s err.status is not passed on', up.status);
    } finally {
        console.error = orig;
        server.close();
    }
}

async function onServer() {
    const r = await fetch(BASE + '/api/auth/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{bad' });
    ok(r.status === 400 && /application\/json/.test(r.headers.get('content-type') || ''), 'CQ-05 server: a broken JSON body gets JSON', `${r.status} ${r.headers.get('content-type')}`);
}

(async () => {
    await inProcess();
    await onServer();
    console.log(failed ? `\n${failed} FAILED` : '\nall passed');
    process.exit(failed ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
