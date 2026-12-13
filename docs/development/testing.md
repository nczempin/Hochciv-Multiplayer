[← Documentation](../README.md)

# Testing

There are two kinds of tests: the game's own tests (in the game folder) and the server's end-to-end tests in `tests/`, which run against the local Docker setup.

## Game tests

In `HochCiv/` (or better, in the game repository before copying, see [Updating the game](updating-the-game.md)):

```bash
node test.js        # rules, KI, maps, translations, version hash
node smoke.js       # the real UI in jsdom: setup, turns, tutorial, first game, editor
```

`smoke.js` needs `jsdom` (`npm i jsdom` in a separate folder, then `NODE_PATH=<that folder>/node_modules node smoke.js`).

## Server tests

Each test is a plain Node script in `tests/<area>/` that talks to a running server, by default `http://localhost:3000` (pass another URL as the first argument). Its header lists exactly how to start the server for it. Common requirements:

* the local Docker setup running: `docker compose -f docker-compose.local.yml up -d --build`
* `npm i --no-save playwright-core` for the tests that drive a browser
* an installed Chrome or Edge – no browser is downloaded; set `HOCHCIV_BROWSER` to its path if it is not found

Tests create their own test accounts and delete them afterwards.

### Running them all

```bash
node tests/run-all.js                 # every test that works with the default settings, one after another
node tests/run-all.js security maps   # only the tests whose path contains one of the words
```

The server limits logins and other requests per minute, so tests run back to back would run into `429`. The runner therefore resets every rate limit before each test (`POST /api/test/reset`, which also resets the [limits per account](../reference/security.md#limits) and drops the server's caches of match statistics, so matches a test writes straight into the database count at once). That endpoint only exists with `TEST_HOOKS=on`, which `docker-compose.local.yml` sets, and never with `NODE_ENV=production`. The limits themselves still apply within a test, so the tests that expect a `429` keep working. At the end it prints which tests failed, with their failing lines, and which tests it skipped because they need other server settings (the last column below). With a filter, those run too – start the server for them first.

| Test | Covers | Server started with |
|---|---|---|
| `account/pages.test.js` | account and admin pages: own pages, sections in the address, admin page only for admins, iframe break-out, phone width | default |
| `admin/running-games.test.js` | admin page *Laufende Spiele* | default |
| `abilities/grow-all.test.js` | opening *Fähigkeiten* sends no action (planned growth stays local) | default |
| `analysis/analysis.test.js` | the analysis board on the end screen: the server's record of a game (only with the ended game, replays it to its end, not in replay frames, late abilities), „Analysebrett“ after a live game, stepping through it, a variant played on the device (nothing sent), state updates leave it alone, ✕ back to the end screen | default |
| `alerts/alerts.test.js` | sound and tab alerts: tones for join, ready, start, turn and chat, the blinking title of a hidden tab, the sound switch | default |
| `auth/code-resume.test.js` | a step waiting for an e-mailed code (activation, password reset) survives a reload of the tab, also in the game's login dialog; logging in to an account not activated yet opens its activation form | default |
| `auth/google-app-login.test.js` | Android Google sign-in (`/api/auth/google/*`) | override file with a token stub (see header) |
| `invite/invite.test.js` | invite links: copying, the preview, joining a private lobby and a Korrespondenzspiel, watching a running game, guests, English | default |
| `ladder/ladder.test.js` | bot ladder: pairing and standings (without a server); with the server's address also the owner's opt-in, the admin's settings and the pairing of bots that ask for their games, the standings table (it resets the limits before each poll of the game list) | `LADDER_TICK_MS=500`, a freshly started server (the ladder's last check is kept in memory) |
| `limits/limits.test.js` | limits per account: the buckets (without a server); with the server's address the game list and its `304`, a bot's other calls, sockets per account, moves per account and per game, open Korrespondenzspiele per owner, the suspension of a bot with its report | default (`ACCOUNT_LIMITS_SCALE` empty or 1) |
| `lobbies/lobby-filter.test.js` | filters of the open games: every lobby setting in `/api/public-sessions`, each filter and combinations on live lobbies and Korrespondenzspiele, search, reset, kept filters, phone | default |
| `bots/bots.test.js` | bot accounts: tokens, owners, limits, the *Meine Bots* tab; player-bots in lobbies, Korrespondenzspiele and matchmaking groups; a bot as friend, invited into a lobby and a Korrespondenzspiel | default |
| `bots/description.test.js` | bot descriptions: owner and admin permissions, length validation, editing and clearing in *Meine Bots*, escaped and wrapped public profile text | default |
| `chat/chat.test.js` | chat, emotes, pings, blocks | default |
| `challenge/challenge.test.js` | weekly challenge: weeks and setup, starting from the menu, the running attempt, refused shortcuts, the result after resigning, the leaderboard order (best attempt per player), play again, start over (one running attempt, also across weeks), past weeks (playable, closed leaderboard, none before the first played week), English | default |
| `scenario/scenario.test.js` | challenges made by players (#144): *+ Challenge erstellen* in the hub (own games with a replay, opened at the last turn with the save dialog and the editor); goals and the cleaned state (unit); from a real replay (`tests/stats/finish-async.js`), in the container (`scenario/play-scenario.js`): what creating refuses, the stored state, hidden until published, by code, an attempt from the challenge's round with its fixed dice (none in the view), no leaving or cancelling, survive won and win-within lost by ending turns only, starting again resigns, the leaderboard, plays, unpublish, delete, the browser (published only, by name, author and goal), favourites (counted once, not of unpublished ones), reports (once, not one's own), an admin unlisting, the editor's changes (what it refuses, a city, an army, a technology and the stock stored), merged and deleted accounts; the routes; in the browser saving a replay turn, publishing, the shared link, starting, the list label, by code, ★ and ⚑ in the dialog, the challenge browser's search, favourites and own tabs, the editor (tap a tile, a refused city, undo, technologies, back to the form, the attempt starts edited), English | default |
| `deadline/deadline.test.js` | time per turn of Korrespondenzspiele: the form, the open games and the filter, the deadline in the list, the takeover after 1 "day" while a 7-day game still waits | `ASYNC_TIMEOUT_MS=70000 ASYNC_REMINDER_MS=50000 ASYNC_SWEEP_MS=1000` |
| `filter/filter.test.js` | word filter, guests emote-only | `CHAT_MUTE_MS=4000` |
| `terms/terms.test.js` | consent to the terms of use: popup for accounts and guests, declining, the server's refusals, new versions | `TERMS_CHECK=on` |
| `friends/friends.test.js` | friends list: requests, accepting, crossing requests, refusals and blocks, suggestions, profile button, live invitation into a lobby, Korrespondenzspiel names, removing, offline, account deletion, English | default |
| `i18n/english.test.js` | every screen in English, no German left | default |
| `i18n/label.test.js` | „waiting for“ (`HC_I18N.label`): German texts become English, player names stay and are not reported missing (static) | default |
| `i18n/log.test.js` | the game log (Protokoll, `logSince`) in English from the server's parts (`e.t`), German unchanged, the compressed WebSocket | default |
| `i18n/victory.test.js` | the end screen in English: every victory text the engine writes, points comparisons with several claims, resign texts, via state and `game:over`; German unchanged | default |
| `layout/hud.test.js` | multiplayer HUD layout on several screen sizes | default |
| `maps/maps.test.js` | map browser: browsing, search, sorting, favorites, the detail view, picking a map for a lobby and a Korrespondenzspiel, map reports and the admin's unpublish, the editor's drag painting and undo, phone layout, account merge and deletion | default |
| `loading/loading.test.js` | fast page load: content hashes, year-long caching, gzip, page files without session queries | default |
| `match/match.test.js` | ranked matchmaking | `MATCH_GROUP_WAIT_MS=3000 MATCH_CONFIRM_MS=5000` |
| `mobile/mobile.test.js` | mobile layer (touch, zoom, narrow layout) | default |
| `nextgame/nextgame.test.js` | "next game" in Korrespondenzspiele: hidden on one's turn, the count, opening the next game, none left, English, leaving | default |
| `push/push.test.js` | push notifications | override file with an FCM stub (see header) |
| `resign/resign.test.js` | resigning: when it ends the game, a ranked live duel (MMR, match record), a live game with KI, Korrespondenzspiele | default |
| `ready/ready.test.js` | lobby ready check: status column, the count on the start button, settings clear the ticks, the host's question, English | default |
| `placement/world.test.js` | the "Welt" button while start tiles are placed in a live game | default |
| `placement/hex.test.js` | the tile map shapes in lobbies and Korrespondenzspiele (14 triangles with four empires; no experimental entry since v111) | default |
| `reload/reload.test.js` | a reload of the tab keeps the player in their lobby, live game (also as a spectator) or Korrespondenzspiel; leaving on purpose, closing the lobby with ✕, a kick, an unknown game or a guest with a Korrespondenzspiel noted all end in the menu | default |
| `rematch/rematch.test.js` | rematch of a live game | default |
| `report/report.test.js` | in-game player list: turn order and positions; the player report (score, rank, victory progress, empire, abilities, read-only tech tree, trend via `game:trend` without income), English | default |
| `replay/replay.test.js` | replays | default |
| `reports/reports.test.js` | chat reports and their admin section | default |
| `scenes/scenes.test.js` | what the others did, played on the map: recording, live game, Korrespondenzspiel | default |
| `turns/engine-log.test.js` | the engine log in `async_log`: a running game's `state` without its log, a game loaded again keeps its entries and adds only new ones, a row with its log still in `state` is split, the last 600 only, the log back in `state` at the end; runs in the server container (`docker exec`) | default |
| `turns/end-turn.test.js` | ending a turn with something left (v109): the game's "Zug beenden?" dialog, nothing sent until its button, "Zurück" keeps the turn, asked once per turn | default |
| `techs/tech-tree-refresh.test.js` | the open tech tree redraws from the server's state after researching (the next age's roll), other modals stay | default |
| `score/win-bonus.test.js` | the winner's points doubled (live, Korrespondenzspiel, end screen) | default |
| `seasons/seasons.test.js` | seasons, leaderboard and badges: tiers, the running and a closed season, the soft reset, profile badges, the page (it restores seasons and every MMR afterwards) | default |
| `security/security.test.js` | origin check, TOTP limits, auth fixes | default |
| `security/params.test.js` | action parameters: coordinates and ids must be integers on the map (R-01); runs without a server | – |
| `security/continuity.test.js` | live-game continuity (findings R-08 – R-12, R-23, R-24): switching sessions releases the old seat, the lobby grace period, cleanup of empty and paused games, a failed start restores the lobby, the kick ban list, the placement deadline; runs in-process without a server | – |
| `security/abuse.test.js` | abuse limits (findings R-15 – R-17): the socket event rate limit (burst, refill, error ack, disconnect of a flood), the lobby password lock (newcomers locked out, players of the lobby and the server's own joins not), the size cap of stored single-player games; runs without a server | – |
| `security/activity-handlers.test.js` | Discord Activity: the bridge's handler allow-list – every handler of `mp.js` and `client/` (with `client/mp/`) fits, injected ones (`fetch`, `alert`, appended calls, `javascript:` addresses) do not, the bundle carries the list (R-04); runs without a server | – |
| `security/ranked.test.js` | ranked integrity: a seat stays with its account after the start (R-02), no timeout penalty in a converted ranked game (R-06), the resign penalty survives the conversion (R-07) | default |
| `security/quickwins.test.js` | small hardening: clientId and join code checked in `sessions.js` (R-13, R-25), short `SESSION_SECRET` refused in production (R-05), CORS only for allowed origins (R-14), Activity log off (R-21), bot deletion needs a recent login (R-20), `/health` without uptime (R-27) | default |
| `sync/rev.test.js` | live games: the `rev` of `game:start` and every `state:update`, the heartbeat `state:rev`, `state:request` (to the asking socket only, once in 2 s, not for a socket of no game), the full state every 4th heartbeat; runs without a server (`LIVE_HEARTBEAT_MS=300`) | – |
| `db/migrations.test.js` | database roles and migrations on an empty database: the setup, every migration, models matching the schema, what the server's role may not do | no server – an empty PostgreSQL (see header); runs on every pull request |
| `security/regression.test.js` | findings of the security audit of 2026-11-16: passkey login, ranked seats, parallel code guesses, sockets after a password change, invitation e-mails, password-change limit (waits a minute three times for the auth limits) | `TURN_TIMER_SCALE=0.05` |
| `spectators/spectators.test.js` | spectator mode | default |
| `stats/overall.test.js` | overall statistics: facts from the engine and a real Korrespondenzspiel, aggregation, API, menu overlay, admin page | default |
| `stats/stats.test.js` | post-game statistics | default |
| `summary/summary.test.js` | "since your last turn" | default |
| `timer/turn-timer.test.js` | turn timer of live games | `TURN_TIMER_SCALE=0.05 TURN_TIMER_AFK_AFTER=2` |

Environment variables for the server are passed from the shell when starting the container, e.g.:

```bash
MATCH_GROUP_WAIT_MS=3000 MATCH_CONFIRM_MS=5000 docker compose -f docker-compose.local.yml up -d
node tests/match/match.test.js
docker compose -f docker-compose.local.yml up -d     # back to the defaults
```

Some tests need the same variable on the test side too (`filter`, `timer`) – the header shows it.

## On GitHub

`.github/workflows/checks.yml` runs on every pull request into `development` and `main`: the tests that need no server (`security/audit`, `security/research`, `security/params`, `security/activity-handlers`, `security/continuity`, `security/abuse`, `sync/rev`, `random/deal`, `draft/civdraft`, `draft/async-draft`, `challenge/challenge-map`, `ladder/ladder`), `db/migrations` against a Postgres service container and `npm audit --omit=dev --audit-level=high`. Workflow actions are pinned to commit SHAs; Dependabot (`.github/dependabot.yml`) proposes updates of the actions and the npm packages as pull requests into `development`.

## Which tests to run

| Change | Run |
|---|---|
| new game version | game tests, `mobile`, `layout`, `i18n`, `match`, `replay`, `placement`, `rematch`, `summary`, `scenes`, `spectators`, `admin/running-games` |
| `client/mobile/` | `mobile`, `maps` (editor painting) |
| `client/fx.js` | `fx` (screenshots in `tests/fx/shots`), `mobile`, `scenes` |
| custom maps, map browser, editor | `maps`, `i18n` |
| new or changed texts | `i18n` |
| a feature from [TASKS.md](../../TASKS.md) | that feature's test (named in its section) |
| auth, origin check, sessions | `security`, `auth`, `loading` |
| bot accounts, player-bots | `bots`, `match`, `security` |
| limits per account (`utils/account-limits.js`) | `limits`, `security/abuse`, `bots`, `ladder` |
| the bot ladder (`async/ladder.js`), `arena_standings` | `ladder` (on a freshly started server), `bots`, `db/migrations` |
| saving Korrespondenzspiele (`async/service.js` flush, `async_chat`, `async_log`) | `turns` (`engine-log`), `chat`, `stats`, `replay`, `scenes`, `summary`, `resign`, `restart`, `deadline`, `db/migrations` |
| live-game sync (`broadcastState`, `state:rev`, `state:request`) | `sync`, `timer`, `pause`, `spectators`, `restart`, `rematch` |
| `server.js` middleware order, `inject.js`, `utils/game-page.js`, static files | `loading`, `quality/serve` |
| `mp.js`, `client/mp/` (the parts' order, globals, `MP` members) | `quality/client`, `i18n`, `lobby`, `mobile`, `layout` |
| `models/`, `migrations/`, database roles | `db/migrations`, then the tests of the feature |
