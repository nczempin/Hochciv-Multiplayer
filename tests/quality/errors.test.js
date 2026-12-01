/**
 * Central error handling of the code quality review (security/CODE_QUALITY_REVIEW.md, step 2):
 *
 *   node tests/quality/errors.test.js [http://localhost:3000]
 *
 *   · CQ-05 a thrown, rejected or next(err) error answers JSON 500 'Serverfehler' and is logged;
 *           client errors of the body parser keep their status; on the server a broken JSON
 *           body gets JSON, not Express's HTML page
 *   · CQ-06 the shared sendResult, requireLogin and perMinute answer like the copies they replace
 */
const express = require('express');
const { errorHandler, sendResult } = require('../../utils/http');
const { requireLogin } = require('../../utils/auth');
const { perMinute } = require('../../utils/rateLimit');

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

async function shared() {
    const app = express();
    const send = sendResult('[Test API]');
    app.get('/ok', (req, res) => send(res, Promise.resolve({ a: 1 })));
    app.get('/none', (req, res) => send(res, Promise.resolve(undefined)));
    app.get('/err', (req, res) => send(res, Promise.resolve({ error: 'Gibt es nicht.' })));
    app.get('/fail', (req, res) => send(res, Promise.reject(new Error('boom'))));
    app.get('/login', requireLogin('friends_login_needed'), (req, res) => res.json({ ok: true }));
    app.get('/limit', perMinute(2, { message: { error: 'Zu viele Code-Abfragen. Bitte warte eine Minute.' } }), (req, res) => res.json({ ok: true }));
    app.get('/limit2', perMinute(1), (req, res) => res.json({ ok: true }));
    const server = app.listen(0);
    const url = `http://127.0.0.1:${server.address().port}`;
    const get = async p => { const r = await fetch(url + p); return [r.status, await r.json().catch(() => null), r]; };
    const logged = [];
    const orig = console.error;
    console.error = (...a) => logged.push(a.map(String).join(' '));
    try {
        let [st, b] = await get('/ok');
        ok(st === 200 && b.a === 1, 'CQ-06 sendResult passes a result on');
        [st, b] = await get('/none');
        ok(st === 200 && b.ok === true, 'CQ-06 sendResult: nothing → { ok: true }');
        [st, b] = await get('/err');
        ok(st === 400 && b.error === 'Gibt es nicht.', 'CQ-06 sendResult: { error } → 400', st);
        [st, b] = await get('/fail');
        ok(st === 500 && b.error === 'Serverfehler' && logged.some(l => l.startsWith('[Test API]')), 'CQ-06 sendResult: a rejection → logged 500', st);
        [st, b] = await get('/login');
        ok(st === 401 && b.code === 'friends_login_needed' && b.error === 'Freunde gibt es nur mit Anmeldung.', 'CQ-06 requireLogin keeps the message of the route', b && b.error);
        await get('/limit'); await get('/limit');
        const [st3, b3, r3] = await get('/limit');
        ok(st3 === 429 && b3.error === 'Zu viele Code-Abfragen. Bitte warte eine Minute.' && r3.headers.get('ratelimit-limit') === '2' && !r3.headers.get('x-ratelimit-limit'),
            'CQ-06 perMinute: limit, own message, standard headers only', st3);
        const [st4] = await get('/limit2');
        const [st5, b5] = await get('/limit2');
        ok(st4 === 200 && st5 === 429 && b5.error === 'Zu viele Anfragen. Bitte versuche es später erneut.', 'CQ-06 perMinute: own counters, the usual message', `${st4} ${st5}`);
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
    await shared();
    await onServer();
    console.log(failed ? `\n${failed} FAILED` : '\nall passed');
    process.exit(failed ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
