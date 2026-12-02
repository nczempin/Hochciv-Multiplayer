/**
 * Serving the game of the code quality review (security/CODE_QUALITY_REVIEW.md), without a server:
 *
 *   node tests/quality/serve.test.js
 *
 *   · CQ-17 the game is served straight from its folders (utils/game-page.js), not from a copy
 *           in public/: the page at / and at an old version's /vNNN/ with the multiplayer scripts
 *           and their hashes, js/mp.js from the repository, the game's files, but not its
 *           development files and nothing outside the folder. The game folders stay unchanged.
 */
const express = require('express');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const Assets = require('../../utils/assets');
const { OLD_VERSIONS } = require('../../engine-adapter');
const { OUT_FILE: ACTIVITY_BUNDLE } = require('../../activity/build');

const ROOT = path.join(__dirname, '..', '..');
let failed = 0;
const ok = (cond, name, info) => {
    console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${info ? '  (' + info + ')' : ''}`);
    if (!cond) failed++;
};

// a hash of every file of the game folders, to see that serving changes none of them
const folders = ['HochCiv', ...OLD_VERSIONS.map(v => 'HochCiv-' + v)];
const digest = () => {
    const h = crypto.createHash('sha1');
    const walk = d => fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name)).forEach(e => {
        const p = path.join(d, e.name);
        if (e.isDirectory()) walk(p); else h.update(p).update(fs.readFileSync(p));
    });
    folders.forEach(f => walk(path.join(ROOT, f)));
    return h.digest('hex');
};

(async () => {
    const before = digest();
    const staticOpts = { setHeaders: (res, file, stat) => { if (Assets.isCurrent(res.req, file, stat)) res.set('Cache-Control', Assets.YEAR); } };
    const app = express();
    app.use(require('../../utils/game-page')(staticOpts));
    const server = app.listen(0);
    const BASE = `http://127.0.0.1:${server.address().port}`;
    const get = (u, headers) => fetch(BASE + u, { headers, redirect: 'manual' });
    // fetch sends a conditional request with Cache-Control: no-cache – this one is plain
    const status = (u, headers) => new Promise((resolve, reject) =>
        require('http').get(BASE + u, { headers }, r => { r.resume(); resolve(r.statusCode); }).on('error', reject));

    try {
        const mp = fs.readFileSync(path.join(ROOT, 'mp.js'), 'utf8');
        const mpHash = Assets.hashOf(path.join(ROOT, 'mp.js'));
        for (const prefix of ['/', ...OLD_VERSIONS.slice(0, 1).map(v => `/${v}/`)]) {
            const page = await get(prefix);
            const html = await page.text();
            const own = [...html.matchAll(/<(?:script|link)\b[^>]*?\s(?:src|href)="([^"]+\.(?:js|css)(?:\?[^"]*)?)"/g)]
                .map(m => m[1]).filter(u => !u.startsWith('/socket.io/'));
            // the Activity bundle has no hash where it is not built (npm run build:activity)
            const bare = own.filter(u => !/\?v=[0-9a-f]{12}$/.test(u) && (u !== 'js/activity.js' || fs.existsSync(ACTIVITY_BUNDLE)));
            ok(page.status === 200 && own.length >= 20 && !bare.length, `CQ-17 ${prefix}: the page with every script and its hash`, bare.join(', ') || `${own.length} files`);
            const at = s => html.indexOf(s);
            ok(at('/client/util.js') < at('/client/constants.js') && at('/client/constants.js') < at(`js/mp.js?v=${mpHash}`) && at('/client/fx.js') > at('js/mp.js'),
                `CQ-17 ${prefix}: the scripts in their order, mp.js with its hash`);
            ok(page.headers.get('cache-control') === 'no-cache' && page.headers.get('etag'), `CQ-17 ${prefix}: the page is checked again`, page.headers.get('cache-control'));
            const same = await status(prefix + 'index.html', { 'If-None-Match': page.headers.get('etag') });
            ok(same === 304, `CQ-17 ${prefix}index.html: 304 for a browser that has it`, same);

            const js = await get(`${prefix}js/mp.js?v=${mpHash}`);
            ok(js.status === 200 && (await js.text()) === mp && js.headers.get('cache-control') === Assets.YEAR,
                `CQ-17 ${prefix}js/mp.js: the repository's mp.js, kept for a year`, `${js.status} ${js.headers.get('cache-control')}`);
            const plain = await get(`${prefix}js/mp.js`);
            ok(plain.status === 200 && plain.headers.get('cache-control') !== Assets.YEAR, `CQ-17 ${prefix}js/mp.js without the hash: checked again`);

            const engineUrl = own.find(u => u.startsWith('js/engine.js'));
            const eng = await get(prefix + engineUrl, { 'Accept-Encoding': 'gzip' });
            ok(eng.status === 200 && eng.headers.get('cache-control') === Assets.YEAR, `CQ-17 ${prefix}: a game script with its hash, kept for a year`, `${eng.status} ${eng.headers.get('cache-control')}`);
            const css = own.find(u => u.startsWith('css/'));
            ok(!css || (await get(prefix + css)).status === 200, `CQ-17 ${prefix}: a stylesheet`, css);
            ok((await get(prefix + 'manifest.webmanifest')).status === 200, `CQ-17 ${prefix}: the manifest`);
        }

        // what the browser does not need, and nothing outside the folders
        const dev = fs.readdirSync(path.join(ROOT, 'HochCiv')).filter(f => !['index.html', 'sw.js', 'manifest.webmanifest', 'favicon.ico', 'js', 'css', 'data', 'icons'].includes(f));
        const served = [];
        for (const f of dev) if ((await get('/' + f)).status !== 404) served.push(f);
        ok(dev.length > 0 && !served.length, 'CQ-17 the development files of the game are not served', served.join(', ') || dev.join(', '));
        for (const u of ['/js/..%2f..%2fserver.js', '/js/../../package.json', '/server.js', '/v112/../server.js', '/js/..%2f..%2fsecrets.env']) {
            const r = await get(u);
            ok(r.status === 404, `CQ-17 nothing outside the folders: ${u}`, r.status);
        }
        if (OLD_VERSIONS.length) {
            const v = OLD_VERSIONS[0];
            const r = await get(`/${v}?x=1`);
            ok(r.status === 301 && r.headers.get('location') === `/${v}/?x=1`, `CQ-17 /${v} → /${v}/`, `${r.status} ${r.headers.get('location')}`);
        }

        ok(digest() === before, 'CQ-17 the game folders are unchanged');
        ok(!fs.existsSync(path.join(ROOT, 'scripts', 'build-public.js')), 'CQ-17 no build into public/ any more');
        const boot = ['Dockerfile', 'entrypoint.sh'].filter(f => /build-public|\/app\/public/.test(fs.readFileSync(path.join(ROOT, f), 'utf8')));
        ok(!boot.length, 'CQ-17 the image and the start build nothing', boot.join(', '));
    } finally {
        server.close();
    }
    console.log(failed ? `\n${failed} FAILED` : '\nall passed');
    process.exit(failed ? 1 : 0);
})().catch(err => { console.error(err); process.exit(1); });
