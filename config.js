// Public URL of the server (no trailing slash). Used for OAuth callbacks, e-mail links and
// as the fixed WebAuthn origin. If unset, WebAuthn falls back to the request's host.
const RAW_BASE_URL = (process.env.BASE_URL || '').trim();

/** BASE_URL must be exactly scheme + host (+ port), e.g. https://hochciv.example – typos fail at startup. */
function parseBaseUrl(raw) {
    let u;
    try { u = new URL(raw); } catch (e) { u = null; }
    if (!u || !['http:', 'https:'].includes(u.protocol) || !/^[a-z0-9.-]+$/i.test(u.hostname)
        || u.pathname !== '/' || u.search || u.hash || u.username || u.password) {
        throw new Error(`Invalid BASE_URL "${raw}". Expected only scheme and host, e.g. https://hochciv.example (no path, no trailing characters).`);
    }
    return u;
}

let BASE_URL = '';
let WEBAUTHN = null;
if (RAW_BASE_URL) {
    const u = parseBaseUrl(RAW_BASE_URL);
    BASE_URL = u.origin;
    WEBAUTHN = { rpID: u.hostname, origin: u.origin };
}

module.exports = {
    // the game and ranking constants the game page shares (WIN_FACTOR, TURN_TIMES, MAX_RANKED_EMPIRES,
    // MMR_PENALTY, KI_TAKEOVER_LEVEL, BASE_MMR) – client/constants.js
    ...require('./client/constants'),
    PORT: process.env.PORT || 3000,
    BASE_URL: BASE_URL || 'http://localhost:3000',
    WEBAUTHN,
    JOIN_CODE_LENGTH: 6,
    PASSWORD_LENGTH: 6,        // 6-digit numeric password
    MAX_PLAYERS: 8,              // empires per game (the tile map and custom maps go up to 8)
    // Ranked games: only on the tile map, with at most MAX_RANKED_EMPIRES empires (client/constants.js;
    // player feedback: the original map and 4+ empires aren't fair yet)
    MAX_SESSIONS: 500,         // in-memory lobbies/games at once
    MAX_NAME_LENGTH: 30,
    MAX_SPECTATORS: 20,        // watching a live game without a seat
    SESSION_TIMEOUT_MS: 2 * 60 * 60 * 1000,  // a running live game without any action for 2 hours is removed
    LOBBY_TIMEOUT_MS: 10 * 60 * 1000,        // lobbies and finished games: 10 minutes
    PAUSE_TIMEOUT_MS: 8 * 60 * 60 * 1000,    // a paused live game: 8 hours, even with nobody connected (R-11)
    EMPTY_RUNNING_GRACE_MS: 30 * 60 * 1000,  // a running game everyone lost the connection to: 30 minutes (R-10)
    CLEANUP_INTERVAL_MS: 5 * 60 * 1000,       // check every 5 min
    UNUSED_LOBBY_MS: 60 * 1000,               // a lobby nobody ever connected to is removed after a minute
    // A player who loses the connection in the lobby keeps the seat this long (reload, network
    // drop, phone in the background – R-12); then the seat is freed, a host's lobby handed over
    LOBBY_GRACE_MS: Number(process.env.LOBBY_GRACE_MS) > 0 ? Number(process.env.LOBBY_GRACE_MS) : 45 * 1000,
    // Turn timer of live games: the host's seconds are multiplied by this (tests: e.g. 0.05)
    TURN_TIMER_SCALE: Number(process.env.TURN_TIMER_SCALE) > 0 ? Number(process.env.TURN_TIMER_SCALE) : 1,
    // … and after this many timed-out turns in a row the KI keeps the seat (tests: 2 – shorter games)
    TURN_TIMER_AFK_AFTER: Number(process.env.TURN_TIMER_AFK_AFTER) >= 1 ? Number(process.env.TURN_TIMER_AFK_AFTER) : 3,
    // Bot accounts (utils/bots.js) a bot creator may own; admins raise it per user, admins have no limit
    BOTS_PER_OWNER: 4,
    BOT_DESCRIPTION_MAX_LENGTH: 280,
};
