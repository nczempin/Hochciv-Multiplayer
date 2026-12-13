/**
 * The game, served straight from the game folders of this repository – nothing is copied (CQ-17):
 *
 *   HochCiv/      at /       the current game
 *   HochCiv-v114/ at /v114/
 *   HochCiv-v113/ at /v113/
 *   HochCiv-v112/ at /v112/
 *   HochCiv-v108/ at /v108/  the versions deployed before: only for Korrespondenzspiele that were
 *   HochCiv-v107/ at /v107/  started on them (mp.js sends their players there)
 *
 * index.html gets the multiplayer scripts in memory (inject.js), js/mp.js is this repository's
 * mp.js, and only what the browser needs is served – the development files of the game (tests,
 * tools, notes) are not. The folders are those of engine-adapter.js (GAME_DIRS).
 */
const express = require('express');
const fs = require('fs');
const path = require('path');
const Assets = require('./assets');
const { patch, MP_FILE, RENAMED } = require('../inject');
const { GAME_DIRS, OLD_VERSIONS } = require('../engine-adapter');

// the old versions first – the current game at / comes last
const GAMES = [...OLD_VERSIONS.map(v => ({ prefix: '/' + v, dir: path.dirname(GAME_DIRS[v]) })),
    { prefix: '/', dir: path.dirname(GAME_DIRS.current) }];
// what the browser needs – everything else in a game folder is development material
const KEEP = new Set(['index.html', 'sw.js', 'manifest.webmanifest', 'favicon.ico', 'js', 'css', 'data', 'icons']);

for (const g of GAMES) {
    if (!fs.existsSync(path.join(g.dir, 'index.html'))) {
        console.error(`[Game] ${path.basename(g.dir)}/index.html fehlt – das Spiel liegt nicht im Repository.`);
    }
}

/**
 * The game pages, mp.js and the game files. `staticOpts`: those of server.js (a file with its
 * current hash is kept for a year).
 */
module.exports = function gamePages(staticOpts) {
    const router = express.Router();
    for (const g of GAMES) {
        const r = express.Router();
        // the page is checked again on every visit (ETag) – its tags carry the hashes of the files
        r.get(['/', '/index.html'], (req, res) => {
            // /v112 → /v112/: the page's files are relative to its folder
            if (req.path === '/' && !req.originalUrl.split('?')[0].endsWith('/')) {
                return res.redirect(301, req.originalUrl.replace(/^[^?]*/, p => p + '/'));
            }
            const html = patch(fs.readFileSync(path.join(g.dir, 'index.html'), 'utf8'), g.dir);
            res.set('Cache-Control', 'no-cache').type('html').send(html);
        });
        r.get('/js/mp.js', (req, res) => {
            if (Assets.sendGzipped(req, res, MP_FILE)) return;
            res.set('Cache-Control', Assets.isCurrent(req, MP_FILE) ? Assets.YEAR : 'public, max-age=0');
            res.sendFile(MP_FILE);
        });
        // scripts a content blocker would refuse by their name, under the name the page uses (inject.js)
        for (const [from, to] of Object.entries(RENAMED)) {
            const file = path.join(g.dir, from);
            if (!fs.existsSync(file)) continue;              // versions before v115
            r.get('/' + to, (req, res) => {
                if (Assets.sendGzipped(req, res, file)) return;
                res.set('Cache-Control', Assets.isCurrent(req, file) ? Assets.YEAR : 'public, max-age=0');
                res.sendFile(file);
            });
        }
        r.use((req, res, next) => next(KEEP.has(req.path.split('/')[1]) ? undefined : 'router'));
        r.use(Assets.gzipped(g.dir), express.static(g.dir, { ...staticOpts, index: false, redirect: false }));
        router.use(g.prefix, r);
    }
    return router;
};
