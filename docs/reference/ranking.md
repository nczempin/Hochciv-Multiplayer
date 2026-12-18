[← Documentation](../README.md)

# Points and MMR

## Points at the end of a game

`utils/score.js`: the engine's `victoryScore` (population + wonders + technologies); the winner's points are **doubled** (`WIN_FACTOR = 2`). These points go into the match history and determine the relative placement of non-winners in multiplayer games. `mp.js` shows the same number on the end screen (`MP.WIN_FACTOR` – keep both in step). The game's own tiebreak between several victory claims stays inside the engine.

## Which games are ranked

* The host ticks *ranked* in the lobby (only possible when logged in) or in the Korrespondenzspiel settings, or the game comes from [matchmaking](../overview/features.md#ranking) (always ranked).
* KI seats play at the hardest level.
* A ranked live game starts only when every human seat is held by a logged-in account and no account sits twice: no guest seats (a second tab of the host would just resign), no account on two seats. A bot account is a player of its own: a ranked game against your own bot, or between two bots of one owner, is rated normally. Matchmaking still never groups a bot with its owner.
* A live game in which one account held several seats is not rated.
* A Korrespondenzspiel that ends up with fewer than two humans (setup timeout) is no longer ranked.

Only ranked games change MMR. Every finished game (ranked or not) counts for `gamesPlayed` of each account in it and appears in the match history.

## MMR formula

`utils/mmr.js`, a multiplayer Elo with a fixed base K-factor. Everybody starts at **1000**.

Every pair of seats (A, B) is compared. KI seats and guests take part at a baseline of 1000 MMR, but only accounts have their MMR changed.

* Expected result: `E_A = 1 / (1 + 10^((MMR_B − MMR_A) / 400))` (standard Elo).
* Actual result: a winner beats a non-winner (1 : 0), and joint winners tie (0.5 : 0.5). In a two-player game with no winner, both draw. In multiplayer games, the points determine the order of the non-winners, with equal points giving a tie.
* K factor: `K = 16 · 2 / N`, with N = number of seats. The fixed factor rewards a quick victory just as much as a delayed victory at the same ratings. The `2 / N` preserves the normalization across match sizes.
* Change: `K · (S_A − E_A)`, summed over all pairs and rounded. MMR never goes below 0.

## Penalties

* **Korrespondenzspiel takeover:** a player whose ranked Korrespondenzspiel seat is taken over by the KI after 7 days of inactivity loses an extra **15 MMR** ([Korrespondenzspiele](korrespondenzspiele.md)). Not in a ranked live game the host continued as a Korrespondenzspiel: the other players did not choose its time per turn, so the takeover there costs no MMR (it still counts as a played game).
* **Resign:** a player who resigns (live game or Korrespondenzspiel) is out of the MMR calculation; the KI plays the seat. In ranked games it costs the same **15 MMR**, and it always counts as a played game. A live game's penalty is booked when the game ends – or, if the host continues it as a Korrespondenzspiel, at that moment.

Booking a result is one transaction (`utils/rating.js`): the MMR is read with the accounts' rows locked, then MMR, played games, penalties and the match record are written together ([Security](security.md#results-and-mmr)).

## Seasons and tiers

`utils/seasons.js`. A season is a calendar quarter (`2026-Q4`, in UTC). The first season the server saw began without a reset. When a quarter ends (checked at startup and every hour):

1. every account with ranked games in the season gets its final standing (`season_results`): MMR, rank among humans or among bots, tier, ranked games and wins of the season;
2. every MMR moves halfway back to 1000: `1000 + (MMR − 1000) / 2`, rounded (1400 → 1200, 800 → 900).

| Tier | MMR |
|---|---|
| 💎 Diamant | ≥ 1400 |
| 🔷 Platin | ≥ 1250 |
| 🥇 Gold | ≥ 1100 |
| 🥈 Silber | ≥ 950 |
| 🥉 Bronze | below |

A tier needs **5 ranked games in the season**; before that an account is *unplaced*. A ranked game is a seat with an MMR change in the match record.

## Badges

`utils/badges.js`, computed from the match history and the closed seasons when a profile is opened (nothing stored): first win, 10 / 50 wins, 10 / 50 / 100 games, each kind of victory and all four, a win with every nation, 10 wonders, 5 duels won, a season finished in Gold / Platin / Diamant, on the podium or first.

## Where it shows

* Leaderboard: `GET /api/leaderboard` (top 100 humans); bot accounts have their own, `GET /api/leaderboard?type=bot`. Both share the same MMR – games against bots count as usual ([Bot accounts](bot-accounts.md)).
* Player profile and match history: MMR change per match.
* Admins can set an account's MMR (*User* tab).
