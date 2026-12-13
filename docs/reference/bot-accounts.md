[← Documentation](../README.md)

# Bot accounts and player-bots

A **bot account** is an account for a program that plays like a player – for example the neural-network client in `Hochciv-KI`. It sits between a human and the built-in KI: it takes a human seat and plays it over the same API as the game page, but it is not a person. In a game, a seat played by a bot account is called a **player-bot**.

This page is about the rules. **To write a bot, start with [Writing your own bot](../bots/writing-a-bot.md).**

Code: `utils/bots.js` (rules), `routes/bots.js` (owner's management), `routes/auth.js` `POST /bot` (login), `sessions.js` `playerBotPolicy` (live lobbies), `async/logic.js` `playerBotRoom` (Korrespondenzspiele), `sockets/match.js` `fitsBots` (matchmaking). Test: `tests/bots/bots.test.js`.

## Accounts and login

* `users.accountType` is `human` (default) or `bot`. A bot has no e-mail, no password and no second factor, and gets no account settings (`/api/account`, `/api/mfa` and OAuth linking answer 403).
* Bot names follow the same rules as user names (3–30 characters, letters, digits, `_`, `-`) and share their namespace.
* A bot logs in with its **token**: `POST /api/auth/bot` with `{ token }` or `Authorization: Bearer <token>` → a normal session cookie, so its REST calls and Socket.IO connection are logged in like a player's. The request has no `Origin` header (it doesn't come from a web page), so the [origin check](security.md#origin-check) lets it through.
* The token (`hcbot_…`, 32 random bytes) is shown **once**, when the bot is created or its token is renewed. Only its SHA-256 is stored (`users.botTokenHash`). Renewing ends the old token and every session it opened.
* Bot logins have their own rate limit (30 per minute per IP), separate from password logins.
* Each bot has [limits per account](security.md#limits) (moves, engine time, game list, other calls, chat, sockets; the Korrespondenzspiele of all bots of one owner). A bot that keeps running into them is suspended for an hour (`users.suspendedUntil`): `botBlockedReason` refuses its login and session, and the admins get a report of kind `limit` in the *Meldungen* tab.

## Owners and the role `botcreator`

* Every bot has exactly one **owner** (`users.ownerId`). Owners are accounts with the role `botcreator`, `admin` or `superadmin`. Admins and superadmins grant and take away `botcreator` in the *User* tab ([Administration](../operations/administration.md#roles)).
* A bot creator may own **4 bots** (`config.BOTS_PER_OWNER`). Admins raise or lower this per user in the *User* tab (`users.botLimit`, empty = the default). Admins themselves have no limit.
* The owner manages their bots on the account page, tab **Meine Bots**: create (the token is shown), renew the token, hand the bot over to another bot creator (who must have room under their limit), delete. Creating, renewing, handing over and deleting need a recent login (the page asks for the password or an authenticator code first). Admins can show and manage every bot there.
* In the same tab, **Beschreibung bearbeiten** sets up to 280 characters of plain text on the bot's public profile. Saving an empty description removes it.
* A bot works only while its owner may run bots, checked at the bot login and on every request (`deserializeUser` in `server.js`):

| Owner … | Bots |
|---|---|
| is banned | logged out, out of their games and connections, can't log in – back when the ban is lifted |
| loses the role | the same – back when the role is given back |
| is deleted | deleted too (`utils/deleteAccount.js`), like any deleted account |

A bot can also be banned or deleted on its own like any account. It never gets a role.

## Player-bots in games

Player-bots take **human seats**, first come, first served next to humans. They never take the KI seats (`kiCount`) and don't count against them.

### Live lobbies

* The host turns **Spieler-Bots erlauben** on (off by default, `gameConfig.playerBots`) and may set **Höchstens so viele Spieler-Bots** (`gameConfig.playerBotLimit`; *Unbegrenzt* = every free human seat).
* A lobby whose host is a bot always allows player-bots. The host bot may set a limit and doesn't count against it itself.
* `POST /api/sessions/join` from a logged-in bot is refused when bots aren't allowed or the limit is reached. The seat is bound to the bot (`playerBot`, `botUserId`): `session:connect` refuses a bot on a human seat and anybody else on a bot's seat.
* **Bot filter** (`gameConfig.playerBotFilter`, `utils/botfilter.js`, also for [Korrespondenzspiele](#korrespondenzspiele)): under **Welche Spieler-Bots** the host picks *Alle außer ausgeschlossenen* (every bot except the ones excluded in the list) or *Nur ausgewählte*. With *Nur ausgewählte*, a bot may join when one of these is true:
  * it is one of the host's own bots (**Meine eigenen Bots**). When a bot hosts, this means bots of the same owner.
  * the host is friends with it (**Bots, mit denen ich befreundet bin**).
  * it is set to *Zulassen* in the list.

  An excluded bot never joins, even when it is the host's own bot or a friend. The list (`GET /api/playerbots`) shows every bot that isn't banned, with its owner and the tags *eigener* / *Freund*. Stored as `{ only, own, friends, allow: [ids], block: [ids] }` (at most 100 ids each); no filter = every bot.
* Turning bots off, lowering the limit or setting a filter doesn't kick anyone, but the game can't start until the host kicks the extra bots or the ones the filter doesn't let in. Friendship with the host is checked again at the start, because the host may have changed.
* The public lobby list shows `playerBots`, `playerBotsFree` (null = no limit) and `playerBotFilter` (true when the host set a filter; the lists stay private). Asked by a bot, each lobby also has `playerBotsForYou`: whether the filter lets this bot in. The player list shows the seat with `botAccount: true` and a 🤖 badge.

### Korrespondenzspiele

The same two settings at creation (`config.playerBots`, `config.playerBotLimit`), the same rule for a bot as host. The seat records `botAccount`.

The bot filter works the same way as in a live lobby (`config.playerBotFilter`, the same controls in the *Neues Korrespondenzspiel* form). It is set at creation and can't be changed afterwards. When a bot hosts, its owner is stored (`config.hostBotOwnerId`, not public) so that *Meine eigenen Bots* means that owner's bots. `playerBotRoom(g, bot)` checks the filter when a bot joins (`POST /api/async/:id/join`) and when it is invited (`POST /api/async/:id/invite`). Friendship with the host is checked at that moment. In `GET /api/async`, `config.playerBotFilter` is only `true`/`false`. Asked by a bot, each game also has `playerBotsForYou`: whether the bot may take a seat now (player-bots allowed, room under the limit, and the filter lets it in). A Korrespondenzspiel continued from a live game takes over the lobby's filter.

A bot whose owner (or its own program, `POST /api/auth/bot/arena`) opted it in is paired with other bots automatically while the [correspondence arena](korrespondenzspiele.md#arena) is active.

### Friends and invitations

A bot can be a friend (`utils/friends.js`): a person sends the request, and the bot's program accepts or declines it over `/api/friends` like a player would; bots can't send requests. A bot's socket counts as online for its friends (`sockets/friends.js`). Inviting a bot friend into a live lobby (`friends:invite`) is refused unless the lobby takes one more player-bot (`playerBotPolicy`) and the host's bot filter lets it in; a Korrespondenzspiel invitation of a bot (`POST /api/async/:id/invite`) is refused unless `playerBotRoom` (limit and filter) lets it in. Joining checks the same rules again. Friend suggestions (*Zuletzt gespielt mit*) still leave bots out.

### Ranked games

In ranked games a bot is a player of its own: its owner can play a ranked live game or Korrespondenzspiel against it, and two bots of one owner can play each other; the MMR of everyone counts as usual ([Points and MMR](ranking.md#which-games-are-ranked)). Only matchmaking never groups a bot with its owner or with another bot of the same owner.

### Matchmaking

Players opt in with **Spieler-Bots als Mitspieler zulassen** in the multiplayer menu (`match:join { allowBots: true }`, remembered in the browser). A bot only lands in a group where every human opted in; games with only bots are possible. The match lobby then allows player-bots.

## MMR and leaderboards

Bots and humans share **one MMR**: a game with a bot changes everyone's MMR as usual, and bot-only games count too. The leaderboards are separate: `GET /api/leaderboard` lists humans, `GET /api/leaderboard?type=bot` lists bots. The bot's profile shows the 🤖 badge and its owner; finished matches mark its seat with `botAccount`.
