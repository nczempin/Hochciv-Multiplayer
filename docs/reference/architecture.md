[← Documentation](../README.md)

# Architecture

Node.js (Express, Socket.IO, Passport), PostgreSQL through Sequelize. The big picture is in [How it works](../overview/how-it-works.md); this page maps the code.

## Server

| Path | Purpose |
|---|---|
| `server.js` | Entry point: gzip, security headers, origin check, static files (before the session, so the page's files cost no database queries; hashed files cached for a year), sessions (stored in PostgreSQL via `connect-pg-simple`), Passport, routes, Socket.IO, database sync |
| `config.js` | Central settings: port, `BASE_URL` (checked at startup), WebAuthn origin, limits, turn-timer factors |
| `engine-adapter.js` | Loads the game engine into Node (one sandbox per game version, `GAME_DIRS`) and wraps it: new game, apply/validate actions, KI turns, start-tile placement, Marathon draft, the per-player view of the state, custom-map check |
| `sessions.js` | In-memory store of live lobbies and games: create, join, spectate, kick, config, rematch reset, public list, cleanup |
| `sockets/game.js` | Live games over Socket.IO: registers the event handlers per connection; the shutdown conversion to Korrespondenzspiele |
| `sockets/live/` | The live game by area: `connect.js` (seat or spectator place, reconnects), `lobby.js`, `play.js` (moves, drafts, placement, pause, resign), `chat.js` (handlers); `start.js` (start up to the first turn), `state.js` (state updates, end check), `players.js`, `clock.js` (turn clock), `timers.js` (heartbeat, turn timer), `result.js` (results, MMR, statistics, replay) |
| `sockets/async.js` | Socket.IO side of Korrespondenzspiele: open a game, send actions, chat |
| `sockets/match.js` | Ranked matchmaking queue (in memory) |
| `async/logic.js` | Rules of the Korrespondenzspiel meta game on a plain object: seats, invitations, pre-phases, KI fill-in, timeouts – no database, no sockets |
| `async/service.js` | Korrespondenzspiele persistence: one change at a time per game, save after every action, live updates, notifications, MMR, reminder/timeout sweep |
| `maps/service.js` | Custom maps in the account: save (checked with the engine's `checkCustomMap`), publish with a code, load by code; the map browser (browse, pick, favorites, admin unpublish) |
| `routes/` | REST API – see [REST API](rest-api.md) |
| `models/` | Database models – see [Database](database.md) |
| `elevate.js` | Command-line tool to assign admin roles |
| `scripts/` | `migrate.js` (database migrations), `dedupe-constraints.js` (database cleanup) |
| `inject.js` | Adds the multiplayer scripts to a game folder's `index.html` in memory and writes the content hash into every script and stylesheet tag |
| `entrypoint.sh`, `Dockerfile` | Container start (migrations, start the server) and image build (including the Activity bundle) |

### `utils/`

| File | Purpose |
|---|---|
| `auth.js` | Login guard, the user object sent to the client, input validation, one-time codes, recent-login check |
| `bots.js` | Bot accounts: who may own bots and how many, tokens, whether a bot may play ([Bot accounts](bot-accounts.md)) |
| `friends.js`, `presence.js` | Friends list: requests, the list with online status, live invitations; who is online (open sockets) |
| `resign.js` | Resigning: when it ends the game, the log line, the MMR penalty |
| `challenge.js` | Weekly challenge: ISO weeks, the week's setup, starting attempts (also of past weeks, start over), recording the results, the leaderboard (closed when the week ends) |
| `seasons.js`, `badges.js` | Ranked seasons (closing, soft reset, tiers, leaderboard); badges from the match history |
| `oauth.js`, `discordStrategy.js` | Google/Discord login strategies from the database configuration |
| `totp.js`, `webauthn.js` | Authenticator codes; passkey relying party from `BASE_URL` |
| `origin.js` | Which web pages may use a visitor's login ([Security](security.md#origin-check)) |
| `mailer.js` | E-mail through SMTP, or to the log |
| `notify.js`, `push.js` | Korrespondenzspiel notifications: e-mail and push channels |
| `mmr.js`, `score.js` | MMR calculation and end-of-game points ([Points and MMR](ranking.md)) |
| `chat.js`, `profanity.js`, `reports.js` | Chat messages and rate limit, word filter, reports and blocks |
| `stats.js`, `summary.js`, `replay.js` | Statistics over the rounds, "since your last turn", replays |
| `assets.js` | Content hashes of the page's scripts and styles (`inject.js`), whether a request may be cached for a year, and these files gzipped once in memory (`server.js`) |
| `scenes.js` | What happened as scenes for the clients (actions and battles as a chain of map diffs) |
| `deleteAccount.js`, `detachUser.js`, `rename.js`, `mergeAccounts.js` | Deleting/banning accounts, removing names from game states, merging Discord Activity accounts |
| `serverState.js` | Maintenance mode, registration switch, metrics (in memory) |

## Browser

| Path | Purpose |
|---|---|
| `HochCiv/`, `HochCiv-v114/`, `HochCiv-v113/`, `HochCiv-v112/`, `HochCiv-v108/`, `HochCiv-v107/` | The game (current version, and the old versions for Korrespondenzspiele started on them) |
| `mp.js` | Multiplayer client injected into the game, first part: helpers (`TX`, `OLD_VERSIONS`), state, socket, HUD, spectators, turn clock, end-of-game summary. The other parts add to the same `MP` and load right after it (`inject.js`) |
| `client/mp/lobby.js` | The live lobby: players, seats, settings, invites, start |
| `client/mp/game.js` | The hooks into the game: patched `redraw`/`endTurn`/…, `ACTIONS` (which game functions are sent to the server) |
| `client/mp/async.js` | Korrespondenzspiele (`ASYNC`) and the map account (`MAPACCOUNT`) |
| `client/mp/ui.js` | Main menu: login bar, multiplayer hub, legal footer, site settings, language switch |
| `client/i18n.js` | English texts of everything the server adds ([Languages](../development/languages.md)) |
| `client/chat.js` | In-game chat panel |
| `client/stats.js`, `client/replay.js` | Post-game statistics, replay viewer (`?replay=<id>`) |
| `client/endscreen.js` | End screen tabs in Civ IV style: score history, demographics, wonders & cities, chronicle, time-lapse (the map, points and log round by round from the stored replay) |
| `utils/logtext.js`, `client/logtext.js` | The game log in every language: the server records what each log line is made of (`e.t`: `T()` keys with arguments, literal text), the client puts it together in the player's language |
| `client/report.js` | Player report: tap a row of the in-game player list – score, victory progress, empire, abilities, tech tree, trend and key moments |
| `client/scenes.js` | Plays what the others did on the map (also the diff code `utils/scenes.js` uses) |
| `client/profile.js` | Player profiles |
| `client/matchmaking.js` | Ranked matchmaking UI |
| `client/alerts.js` | Sound and tab alerts (own turn, lobby, start, match found, chat) |
| `client/ranking.js` | Leaderboard with seasons and tiers (tier and badge display: `client/profile.js`) |
| `client/challenge.js` | Weekly challenge: week picker, the week's setup, start / play again / continue / start over, own results, leaderboard |
| `client/victory.js` | The end of a game in full screen (explosion, "<name> gewinnt das Spiel", Sieg / Niederlage), played once per game from the `gameOver()` patch in mp.js |
| `client/friends.js` | Friends list: the menu tab, lobby invitations, friend names for Korrespondenzspiel invitations, the profile button |
| `client/maps/` | Map browser ("Karten entdecken"): published maps, favorites, reports, picking a map for a lobby or a Korrespondenzspiel |
| `client/mobile/` | [Mobile layer](../development/mobile-layer.md) |
| `client/fx.js` | [Map effects](../development/map-effects.md) |
| `client/account.html`, `account.js` | Account page and admin panel |
| `client/passkey.js` | Passkey helpers and the wrong-address message |
| `client/index.html`, `app.js`, `style.css` | Portal page |
| `client/*.html` (legal) | Impressum, Datenschutzerklärung, Nutzungsbedingungen |
| `activity/bridge.js`, `activity/build.js` | Discord Activity bridge and its bundler ([Discord Activity](../operations/discord-activity.md)) |

The game folders (`HochCiv*/`) are served as they are – never edit them for the multiplayer (`inject.js`, `mp.js`, `client/`).

## Request paths

| Path | Served from |
|---|---|
| `/` | `HochCiv/` (current game; `index.html` with the injected scripts, `js/mp.js` = `mp.js`; `utils/game-page.js`) |
| `/v114/`, `/v113/`, `/v112/`, `/v108/`, `/v107/` | `HochCiv-<version>/` |
| `/client/…` | `client/` |
| `/api/…` | `routes/` |
| `/socket.io/…` | Socket.IO (also serves its client script) |
| `/js/activity.js` | the bundled Discord Activity bridge |
| `/health` | health check |
