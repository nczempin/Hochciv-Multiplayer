[← Documentation](../README.md)

# How it works

The server takes the single-player browser game [Hochciv](https://github.com/timooom-hash/Hochciv), serves it with a multiplayer layer on top, and runs the game's own rule engine on the server so that every move is checked there.

```
             Browser                                       Server (Node.js)
 ┌───────────────────────────────┐            ┌──────────────────────────────────────┐
 │ HochCiv game (index.html, js/)│            │ server.js  Express + Socket.IO        │
 │   + mp.js        (multiplayer)│  REST API  │   routes/      accounts, lobbies, …   │
 │   + client/*.js  (chat, stats,│◀──────────▶│   sockets/     live games, Korrespondenzspiele│
 │     profile, replay, mobile)  │  Socket.IO │   engine-adapter.js                   │
 │   + activity.js  (Discord)    │            │     └─ the same game files, one       │
 └───────────────────────────────┘            │        sandbox per game version        │
                                              │ PostgreSQL  accounts, matches, async  │
                                              └──────────────────────────────────────┘
```

## The game ships with this repository

Nothing is downloaded, neither when the image is built nor at container start:

* `HochCiv/` – the current game (based on timooom-hash/Hochciv, with the multiplayer changes). Served at `/`; its engine runs live games and new Korrespondenzspiele.
* `HochCiv-v114/`, `HochCiv-v113/`, `HochCiv-v112/`, `HochCiv-v108/`, `HochCiv-v107/` – the versions deployed before, unchanged. Korrespondenzspiele started on them keep playing with their rules until they end: the server runs their engine for them, and `mp.js` opens them in that version at `/v114/`, `/v113/`, `/v112/`, `/v108/` or `/v107/`.

The game files are never edited in this repository by hand: a new version is built in the game repository and copied over – see [Updating the game](../development/updating-the-game.md).

## From game files to the multiplayer page

1. **Serve** – `utils/game-page.js` serves every version straight from its folder: `HochCiv/` at `/`, `HochCiv-v114/` at `/v114/`, `HochCiv-v113/` at `/v113/`, `HochCiv-v112/` at `/v112/`, `HochCiv-v108/` at `/v108/` and `HochCiv-v107/` at `/v107/`, leaving out development files (tests, tools, notes). Nothing is copied, and the game's files are never changed.
2. **Inject** – each folder's `js/mp.js` is this repository's `mp.js`, and `inject.js` adds script tags to its `index.html` in memory: the Socket.IO client (served by this server, because the Discord Activity may not use CDNs), the multiplayer texts (`client/i18n.js`), the player profile, `mp.js` and its parts (`client/mp/`), the chat, the statistics, the replay viewer, matchmaking, the mobile layer and the Discord Activity bridge. Every script and stylesheet tag gets the file's content hash (`js/ui.js?v=…`, `utils/assets.js`): the server lets browsers keep such a file for a year, and a new deploy changes the hash, so a returning visitor only loads `index.html` and the API answers.
3. **Hook** – in the browser, `mp.js` (with `client/mp/game.js`) replaces the game's action functions so that moves are sent to the server instead of being applied locally, and adds the lobby, login and account UI. The game's own screens show the state the server sends.
4. **Rules on the server** – `engine-adapter.js` loads the same game files (`data.js`, `civs.js`, `i18n.js`, `hex.js`, `tiles.js`, `engine.js`, `expansion.js`, `bots.js`, `ki.js`, `marathon.js`, `anim.js` – everything except the DOM code) into a sandbox, one per game version, and applies every move there. The server's state is the only true one; clients only display it.

## Game versions

Each Korrespondenzspiel records the version it was started with (`engine`); games from before that have none and are labelled v83, whose engine is gone, so they would run on the current one. Live games last only hours, so they always use the current version. Finished matches store their version too, which is how replays open in the version they were played with, or in the current one if that version is gone.

Whether an old version has to be kept when a new one comes in is decided per update – see [Updating the game](../development/updating-the-game.md#keeping-or-dropping-an-old-version).

## Live games vs. Korrespondenzspiele

| | Live games | Korrespondenzspiele |
|---|---|---|
| Kept in | memory (`sessions.js`) | the database (`async_games`), saved after every action |
| Transport | Socket.IO room per lobby | REST for the list, Socket.IO for the open game |
| Join | code + password, public list, matchmaking, Discord Activity | invitation, join code, public list |
| Accounts | optional (guests) | required |
| Missing players | turn timer, KI takes over | reminder after 5 days, KI takes over after 7 |
| Cleanup | after 2 hours without action (paused: 8 hours; lobbies: 10 minutes), or 30 minutes after everyone lost the connection (empty lobbies at the next check) | when finished or cancelled |

Details: [Socket.IO events](../reference/socket-events.md), [Korrespondenzspiele](../reference/korrespondenzspiele.md).
