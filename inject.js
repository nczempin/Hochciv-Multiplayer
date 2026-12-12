/**
 * The game page with multiplayer: utils/game-page.js patches each game folder's index.html with
 * it in memory – the game's files stay as they are (CQ-17):
 *   • loads the Socket.IO client from this server (Discord Activities may not use CDNs),
 *   • adds to index.html the multiplayer texts (client/i18n.js), the game log in the player's
 *     language (client/logtext.js), the player profile (client/profile.js), mp.js, the scene
 *     player (client/scenes.js), the in-game chat (client/chat.js), the post-game statistics
 *     (client/stats.js), the player report (client/report.js), the overall statistics
 *     (client/gamestats.js), the replay viewer (client/replay.js), the matchmaking
 *     (client/matchmaking.js), the sound and tab alerts (client/alerts.js), the friends list
 *     (client/friends.js), the leaderboard (client/ranking.js), the weekly challenge
 *     (client/challenge.js), the challenges made by players (client/scenario.js, its editor's rules client/scenario-edit.js), the end of a game in full screen (client/victory.js), the lobby
 *     presets (client/presets.js), pause and "continue as a Korrespondenzspiel" (client/pause.js), the
 *     single-player recorder (client/solo.js), the Discord Activity bridge, the map browser
 *     (client/maps), the mobile layer (client/mobile) and the map effects (client/fx.js),
 *   • writes a content hash into every script and stylesheet tag (utils/assets.js), so browsers
 *     keep these files until they change.
 * Each step checks on its own, so an already patched page is brought up to date.
 */
const path = require('path');
const Assets = require('./utils/assets');
const { OUT_FILE: ACTIVITY_BUNDLE } = require('./activity/build');

// mp.js is served from here at <game>/js/mp.js (utils/game-page.js)
const MP_FILE = path.join(__dirname, 'mp.js');

const SOCKET_IO = '<script src="/socket.io/socket.io.min.js"></script>';
// Multiplayer texts in the player's language – before profile.js and mp.js, which use them
// Shared client helpers (client/util.js: MPUtil.esc, MPUtil.api) – first, every script below uses them
const UTIL = '<script src="/client/util.js"></script>';
// The server's error texts by code (client/errors.js, CQ-32) – before client/i18n.js, which translates them
const ERRORS_JS = '<script src="/client/errors.js"></script>';
const I18N = '<script src="/client/i18n.js"></script>';
// The game log in the player's language (after client/i18n.js, before mp.js, which uses it)
const LOGTEXT_JS = '<script src="/client/logtext.js"></script>';
const PROFILE = '<script src="/client/profile.js"></script>';
const MP = '<script src="js/mp.js"></script>';
// The other parts of the multiplayer client, right after mp.js in this order (CQ-16)
const MP_LOBBY = '<script src="/client/mp/lobby.js"></script>';
const MP_GAME = '<script src="/client/mp/game.js"></script>';
const MP_ASYNC = '<script src="/client/mp/async.js"></script>';
const MP_UI = '<script src="/client/mp/ui.js"></script>';
// The game constants of the server (window.MP_CONSTANTS) – before mp.js, which reads them
const CONSTANTS = '<script src="/client/constants.js"></script>';
// In-game chat (after mp.js, which it uses)
const CHAT = '<script src="/client/chat.js"></script>';
// The popup for the terms of use (after mp.js, whose login and lobby it wraps)
const CONSENT = '<script src="/client/consent.js"></script>';
// Post-game statistics (after mp.js)
const STATS = '<script src="/client/stats.js"></script>';
// The end screen's tabs, Civ IV style (after client/stats.js and client/solo.js, whose data it shows)
const ENDSCREEN = '<script src="/client/endscreen.js"></script>';
// Player report (after mp.js and client/stats.js, whose chart it uses)
const REPORT = '<script src="/client/report.js"></script>';
// Overall statistics over all matches (menu button "Statistiken", mp.js)
const GAMESTATS = '<script src="/client/gamestats.js"></script>';
// What the others did, played on the map (after mp.js, which queues it)
const SCENES = '<script src="/client/scenes.js"></script>';
// Analysis board session model (Issue #35, before client/replay.js)
const ANALYSIS = '<script src="/client/analysis.js"></script>';
// Replay viewer, ?replay=<id> (after mp.js)
const REPLAY = '<script src="/client/replay.js"></script>';
// Ranked matchmaking (after mp.js)
const MATCH = '<script src="/client/matchmaking.js"></script>';
// Sound and tab alerts (after mp.js, which calls them)
const ALERTS = '<script src="/client/alerts.js"></script>';
// Friends list (after mp.js, which it uses)
const FRIENDS = '<script src="/client/friends.js"></script>';
// Leaderboard and seasons (after mp.js and profile.js)
const RANKING = '<script src="/client/ranking.js"></script>';
// Single-player games for the statistics (after mp.js: it follows saveGame / gameOver and the login)
const SOLO = '<script src="/client/solo.js"></script>';
// Pause a live game, continue it as a Korrespondenzspiel (after mp.js, which calls it)
const PAUSE = '<script src="/client/pause.js"></script>';
// Lobby presets (after mp.js, whose lobby and Korrespondenzspiel form show them)
const PRESETS = '<script src="/client/presets.js"></script>';
// Weekly challenge (after mp.js)
const CHALLENGE = '<script src="/client/challenge.js"></script>';
// Challenges made by players (#144, after mp.js)
// The challenge editor's rules (#144, shared with the server; before scenario.js)
const SCENARIO_EDIT = '<script src="/client/scenario-edit.js"></script>';
const SCENARIO = '<script src="/client/scenario.js"></script>';
// The end of a game, full screen (after mp.js, whose gameOver() patch plays it)
const VICTORY = '<script src="/client/victory.js"></script>';
const ACTIVITY = '<script src="js/activity.js"></script>';
// Map browser (client/maps): published maps and favorites. After mp.js, whose MAPACCOUNT it uses.
const MAPS_CSS = '<link rel="stylesheet" href="/client/maps/maps.css">';
const MAPS_JS = '<script src="/client/maps/maps.js"></script>';
// Mobile layer (client/mobile): zoomable maps, compact layout on phones. After mp.js – it wraps
// game functions and styles mp.js's widgets.
const MOBILE_CSS = '<link rel="stylesheet" href="/client/mobile/mobile.css">';
const MOBILE_JS = '<script src="/client/mobile/mobile.js"></script>';
// Map effects (client/fx.js): events, battles, cities. Last – it wraps drawMap outside of
// client/chat.js and client/mobile/mobile.js.
const FX = '<script src="/client/fx.js"></script>';

// Game scripts that content blockers (uBlock, Firefox tracking protection) refuse by their name:
// v115's analysis board is js/analyse.js and js/ui/analyse.js, and "analyse.js" is on their lists.
// A blocked file stops the game's boot() at anInit(), and no button of the page works. The page
// loads them under these names; utils/game-page.js serves the game's files there.
const RENAMED = { 'js/analyse.js': 'js/brett.js', 'js/ui/analyse.js': 'js/ui/brett.js' };
const ORIGINAL = Object.fromEntries(Object.entries(RENAMED).map(([from, to]) => [to, from]));

// The file behind a url of the page in the game folder `dir` – null for what is not ours
// (Socket.IO serves its own client)
function fileOf(url, dir) {
    if (url === 'js/activity.js') return ACTIVITY_BUNDLE;           // server.js serves the bundle
    if (url === 'js/mp.js') return MP_FILE;
    if (url.startsWith('/client/')) return path.join(__dirname, url);
    if (url.startsWith('/')) return null;
    return path.join(dir, ORIGINAL[url] || url);
}

/** `html`, the index.html of the game folder `dir`, with the multiplayer scripts and their hashes. */
function patch(html, dir) {
    // without the hashes of an earlier run, so the tags below are found again
    html = html.replace(/(\s(?:src|href)="[^"?#]+\.(?:js|css))\?v=[^"]*"/g, '$1"');
    for (const [from, to] of Object.entries(RENAMED)) html = html.split(`src="${from}"`).join(`src="${to}"`);
    html = html.replace(/<script\s+src="https:\/\/cdn\.socket\.io\/[^"]*"\s*><\/script>/g, SOCKET_IO);
    if (!html.includes(MAPS_CSS)) html = html.replace('</head>', MAPS_CSS + '\n</head>');
    if (!html.includes(MOBILE_CSS)) html = html.replace('</head>', MOBILE_CSS + '\n</head>');
    // The order the scripts load in. A missing tag goes right after the nearest one before it on
    // the page (or before the nearest one after it), so a partly patched page keeps this order.
    const ORDER = [SOCKET_IO, UTIL, ERRORS_JS, I18N, LOGTEXT_JS, PROFILE, CONSTANTS, MP, MP_LOBBY, MP_GAME, MP_ASYNC, MP_UI, ALERTS, FRIENDS, RANKING, CHALLENGE, SCENARIO_EDIT, SCENARIO, VICTORY, PRESETS, PAUSE, SOLO, SCENES, CHAT, CONSENT, STATS, ENDSCREEN, REPORT, GAMESTATS, ANALYSIS, REPLAY, MATCH, ACTIVITY, MAPS_JS, MOBILE_JS, FX];
    ORDER.forEach((tag, i) => {
        if (html.includes(tag)) return;
        const prev = ORDER.slice(0, i).reverse().find(t => html.includes(t));
        const next = ORDER.slice(i + 1).find(t => html.includes(t));
        html = prev ? html.replace(prev, prev + '\n' + tag)
            : next ? html.replace(next, tag + '\n' + next)
            : html.replace('</body>', tag + '\n</body>');
    });
    return Assets.versioned(html, url => fileOf(url, dir));
}

module.exports = { patch, MP_FILE, RENAMED };
