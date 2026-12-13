[← Documentation](../README.md)

# Socket.IO events

One Socket.IO connection per browser tab carries live games, the open Korrespondenzspiel and matchmaking. Connections must pass the [origin check](security.md#origin-check). Every handler takes an object payload and answers through the acknowledgement callback with `{ ok: true, … }` or an error `{ code, error, args? }`: `code` a fixed name (`game_not_found`, `not_your_turn`, …), `error` its German text with the placeholders filled from `args` (all codes and texts: `client/errors.js`; `rule` is a refusal of the game engine in its own words, the text in `args[0]`); a handler error never takes the server down. Every event passes a rate limit per connection (`utils/socket-limit.js`: game moves 30 a second, 100 at once; other events 10 a second, 40 at once): over it the event is not handled and the acknowledgement is `{ code: 'rate_limited', error: 'Zu viele Anfragen – warte einen Moment.' }`; a connection that keeps flooding is disconnected ([Security](security.md#limits)). On top of that each account has [limits per account](security.md#limits) (`utils/account-limits.js`): moves (`async:action`, `async:place`, `async:draft`, `async:civdraft`) per account and per game, a bot's other `async:*` events and its chat (`async:chat`, `chat:send`). Over them an event is first held back for up to 2 seconds, then refused with the acknowledgement `{ code, error, retryAfter }` – `code` is `rate_limited`, `engine_budget` (a bot's engine time is spent) or `suspended`; wait `retryAfter` seconds. A new socket of an account with too many sockets (3 for a bot, 5 for a person) or of a suspended bot gets the event `limit` (`{ code: 'too_many_sockets' | 'suspended', error, retryAfter }`) and is closed; when a bot is suspended, its open sockets are closed too.

The server is authoritative: the client sends intentions (`action`), the server applies them with the game engine and sends the new state to everyone. Each player gets their own view of the state (`engine.stateForPlayer`).

Bots use the same events; [Writing your own bot](../bots/writing-a-bot.md) walks through them in the order a bot needs them.

## Live games

Handled by `sockets/game.js` and its areas in `sockets/live/`. A live game is a Socket.IO room named after its `sessionId`. The lobby is created and joined over REST first ([REST API](rest-api.md#live-lobbies--api)).

### Client → server

| Event | Payload | Who | Purpose |
|---|---|---|---|
| `session:connect` | `{ sessionId, password, clientId }` | player or spectator | Bind the socket to the seat whose `clientId` matches (or the spectator). Also used for reconnects. A socket bound to another session before gives up that seat first (it goes offline, the socket leaves the old room). A player the host kicked is refused (`Der Host hat dich aus dieser Lobby entfernt.`). After the start, a seat held by an account only takes that account back (another account is refused). Ack: `playerIndex`, `status`, `players`, `gameConfig`, `hostIndex`, `spectators`. |
| `session:kick` | `{ playerIndex }` | host | Remove a player from the lobby. The player's tab (`clientId`) and account can't join this session again |
| `lobby:config` | game settings | host | Change the lobby settings (map, empires, KI, events, timer, ranked, player-bots `playerBots` / `playerBotLimit` / `playerBotFilter` `{ only, own, friends, allow, block }` (cleaned by `utils/botfilter.js`), public listing `isPublic`, nation mode `civMode` `fixed` / `random` / `draft` / `randomDraft` and turn order `turnOrder` `classic` / `pick` / `random`, …); a custom map is checked with `checkCustomMap`. `randomCivs` still works and follows `civMode` |
| `lobby:player:update` | `{ civ, ability, pos }` | player | Own nation and ability in the lobby; `pos` (0-based, `null` = none) is the turn position asked for with turn order `pick` – a taken one is refused (`Diese Position ist schon vergeben.`) |
| `lobby:ready` | `{ ready }` | player | Ready check: tick or take back; new lobby settings clear every tick. The players in `lobby:player:updated` carry `ready` (player-bots always `true`) |
| `game:start` | – | host | Start the game |
| `draft:pick` | `{ id }` | player | Marathon draft: pick an ability |
| `civdraft:pick` | `{ id, ability }` | player whose pick it is | Nation draft: pick the pool entry `id` (a nation in `draft`, a dealt nation with its ability in `randomDraft`); `ability` only in `draft` (none: a random one of that nation) |
| `placement:action` | placement action | player | Tile map: place the start tile (all players at once) |
| `action` | `{ type, params }` | player on turn | A game action, applied by the engine (`engine.applyAction`). Answer `{ ok }`, or the error with the player's unchanged state (`{ code, error, args?, state }`) |
| `chat:send` | `{ kind: 'text' \| 'emote' \| 'ping', … }` | player | Chat message, emote or map ping (texts need an account) |
| `chat:report` | `{ id, reason }` (message id) | player or spectator | Report a message ([chat moderation](../overview/features.md#during-and-after-a-game)) |
| `session:rematch` | – | host | Back to the lobby after the game |
| `state:request` | – | player or spectator | The full state again, as `state:update` with `resync: true` (no `summary`, no `scenes`) – for a client whose last `rev` differs from the heartbeat `state:rev`. At most once in 2 s per socket |
| `turn:reclaim` | – | player | *Ich bin zurück*: take the seat back from the KI after missed turns |
| `game:trend` | – | player, spectator | The statistics so far for the player report (`client/report.js`): `{ trend }`, only points, cities, population, techs, armies, wonders and key moments (`utils/stats.js` `trend`, no income); a finished game answers with its full statistics. Korrespondenzspiele have `trend` in their view while they run |
| `game:resign` | – | player | Resign: the KI plays the seat to the end; may end the game ([Resign](#resign)) |
| `game:pause` | `{ pause }` | host | Pause / resume a running game: moves are refused (`Das Spiel ist pausiert.`), the turn timer stands still; everybody gets `game:paused`, and `state:update` / `game:start` carry `paused` (`{ by, at }` or null) and `turn.paused` |
| `game:toAsync` | `{ turnDays }` (1 / 3 / 7, default 3) | host with an account | Continue the game as a Korrespondenzspiel (`async/service.js` fromLive): same state, statistics, chat and replay frames; accounts keep their seats, the KI takes the guests' empires (and those of players who resigned; in ranked games they get their resign penalty now). In a converted ranked game a missed deadline costs no MMR. Refused while a KI turn is being played. Ack `{ ok, asyncId }`; everybody gets `game:toAsync`, then the live session is removed |

### Server → client

| Event | Purpose |
|---|---|
| `player:joined`, `player:left` | Someone joined or left the lobby. A lobby seat whose player lost the connection stays 45 s (`LOBBY_GRACE_MS`, `connected: false` in `lobby:player:updated`) before `player:left` |
| `lobby:player:updated` | The lobby's player list changed |
| `lobby:config:update` | The lobby settings changed |
| `session:index` | Your seat number / the host changed |
| `session:kicked` | You were removed (by the host, an admin, a ban) |
| `spectators:update` | `{ count }` of spectators |
| `placement:start` | Start-tile placement begins (tile map). Placing has the turn time, without a turn timer 3 minutes; then the KI places the missing tiles |
| `draft:update` | Marathon draft state |
| `civdraft:update` | Nation draft state after every pick: `{ mode, order, at, cur, pool: [{ id, civ, ability, left }], picks: { seat: { civ, ability } }, noAbility, seats, turn: { total, left } }`. The seats sit in turn order already (lobby index = position); the last to move picks first. A pick has the turn time (2 minutes without a timer), then a random one is made. Then `placement:start`, `draft:update` or `game:start` |
| `game:startFailed` | The error (`{ code, error, args? }`) – the start after the nation draft failed, the lobby is back as before the start (no KI seats, the players' nations and settings) |
| `game:start` | `{ state, yourIndex, rev, turn }` – the game begins (or the state after a reconnect) |
| `state:update` | New state after every action or KI turn, with turn/timer info and the scenes since the last update (`scenes`, `client/scenes.js`). `rev` numbers the updates of a game; every update has a new one |
| `state:rev` | `{ rev }` every 15 s while the game runs: the rev of the latest update. A client with another rev missed one and sends `state:request`. The full state itself is sent again only every 60 s, to games played in the last minute |
| `turn:timeout` | Your turn ran out; `{ afk }` when the KI keeps the seat |
| `game:resigned` | `{ index, name }`: a player resigned (the player list follows with `resigned: true`) |
| `game:paused` | `{ paused }`: the host paused (`{ by, at }`) or resumed (null) the game |
| `game:toAsync` | `{ asyncId, by, guests }`: the game goes on as that Korrespondenzspiel – players with an account open it (`/?async=<id>`) |
| `chat:history` | `{ list, guest, mute }` – the chat so far, on connect |
| `chat:msg` | A new chat message or ping |
| `game:over` | The result |
| `game:record` | The stored match (id for statistics, replay, profile links) |
| `game:stats` | Statistics over the rounds |
| `session:rematch` | The host started a rematch: back to the lobby. With `code` and `error` (as an error): the start failed during the tile placement or the Marathon draft, the lobby is back as before the start |
| `sys:message` | Admin broadcast |

## Korrespondenzspiele

Handled by `sockets/async.js`; login required. A client has one Korrespondenzspiel open at a time. The list, creating and joining go over REST ([REST API](rest-api.md#korrespondenzspiele--apiasync-login)).

| Event | Direction | Payload | Purpose |
|---|---|---|---|
| `async:open` | → server | `{ id }` | Open a game; ack `{ ok, view }`; followed by `chat:history` |
| `async:close` | → server | – | Close it (no more updates) |
| `async:action` | → server | `{ id, type, params }` | A game action |
| `async:place` | → server | `{ id, o, cell }` | Place the start tile |
| `async:draft` | → server | `{ id, abilityId }` | Marathon draft pick |
| `async:civdraft` | → server | `{ id, pick, ability }` | Nation draft pick (`view.status == "civdraft"`, `view.civdraft` as in `civdraft:update`, seats by slot) |
| `async:chat` | → server | `{ id, kind, … }` | Chat message, emote or ping |
| `async:report` | → server | `{ id, msgId, reason }` | Report a message |
| `async:resign` | → server | `{ id }` | Resign (same as `POST /api/async/:id/resign`) |
| `async:update` | → client | view | The player's new view after every change (also KI turns); `scenes`: what happened since the player's last turn |
| `async:chat` | → client | `{ id, msg }` | A new chat message |
| `chat:history` | → client | `{ id, list, guest, mute }` | The chat so far |

## Matchmaking

Handled by `sockets/match.js`; login required. Queue and pending matches live in memory.

| Event | Direction | Payload | Purpose |
|---|---|---|---|
| `match:join` | → server | `{ allowBots }` | Enter the queue (refused in maintenance mode); `allowBots`: player-bots may be in the game ([Bot accounts](bot-accounts.md#matchmaking)) |
| `match:leave` | → server | – | Leave the queue |
| `match:accept` / `match:decline` | → server | `{ matchId }` | Answer a found match |
| `match:status` | → client | `{ waiting, window, queued }` | While in the queue |
| `match:found` | → client | `{ matchId, players, confirmMs }` | Confirm now |
| `match:progress` | → client | `{ accepted, total }` | How many have accepted |
| `match:cancelled` | → client | `{ reason, requeued }` | Someone didn't confirm |
| `match:ready` | → client | `{ sessionId, joinCode, password, clientId }` | Join the created lobby; the game starts when everyone is there |

Rules (MMR window, group sizes, waits): [Features → Ranking](../overview/features.md#ranking).

## Resign

A player who resigns (live `game:resign`, Korrespondenzspiel `async:resign`) gives the seat to the KI (level *mittel*, ranked *schwer*) for the rest of the game, and the game log says so. Two cases end the game at once (`utils/resign.js`, `S.over.resign = true`): the game began without KI seats and one human is left (that human wins), or nobody human is left (the most points win). A resigned player is out of the rating like a Korrespondenzspiel seat taken over by the KI: the match record has `resigned`, `replaced`, `replacedUserId`, and in ranked games `penalty: -15`.

## Friends

A logged-in page keeps its socket open; while it is connected the account counts as online for its friends (`utils/presence.js`). A bot account's socket counts the same.

| Event | Direction | Payload | Meaning |
|---|---|---|---|
| `friends:invite` | → server | `{ userId, joinCode }` | Invite an online friend into the live lobby one sits in (at most 10 a minute); a bot friend only when the lobby takes one more player-bot |
| `friends:invited` | ← server | `{ fromId, fromName, joinCode, password, hostName, at }` | An invitation; it is also listed in `GET /api/friends` for 15 minutes while the lobby waits |
| `friends:changed` | ← server | `{ type: request | accepted | removed | self, from? }` | The friends list changed – reload it |
