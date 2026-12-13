[← Documentation](../README.md)

# Updating the game

The game in `HochCiv/` is upstream [timooom-hash/Hochciv](https://github.com/timooom-hash/Hochciv) plus the multiplayer extension (more empires, KI seats, custom maps, viewer hooks for `mp.js`, …). The extension lives on a branch of the game repository, `multiplayer-on-<version>`, which is **not** pushed upstream. The server repository only receives the built result.

## Steps

1. **Find what production runs.** `git fetch`, then look at `origin/main:HochCiv/js/data.js` (`APP_VERSION`). Never start from a stale local branch – a version may have been released in between.
2. **Bring the extension onto the new release** in the game repository:
   ```bash
   git fetch origin
   git switch -c multiplayer-on-v<new> multiplayer-on-v<old>
   git merge origin/main          # or rebase the extension commits onto origin/main
   ```
   A single merge resolves all conflicts at once; a rebase resolves them per extension commit. Typical conflicts are in `js/ui/*.js` (until v101 a single `js/ui.js`), `smoke.js`, `js/i18n.js`, `sw.js` and the notes (`ANNAHMEN.md`, `UEBERGABE.md`): usually both sides are kept.
3. **Version and cache list.** Keep upstream's version number. `STATIC` in `sw.js` must also list the extension's favicons (`./favicon.ico`, `./icons/favicon-32.png`); the scripts it takes from `index.html` since v102. The install test in `test.js` counts them. Then run `node tools_version.js v<new>`, which writes `VERSION` and `BUILD_HASH` in `sw.js` and `APP_VERSION` in `js/data.js`.
4. **Game tests** in the game repository: `node test.js` and `node smoke.js` (and `node check_single.js` for the single-file build). `smoke.js` and `check_single.js` need `jsdom`, which the game repository does not install – install it somewhere outside and point `NODE_PATH` at its `node_modules`. `test.js` also fails when a translation key is no longer used anywhere.
5. **Copy into the server** on a branch from `origin/development`:
   ```bash
   git rm -rq HochCiv && rm -rf HochCiv && mkdir HochCiv
   (cd ../Hochciv && git archive multiplayer-on-v<new>) | tar -x -C HochCiv
   ```
   `git status` should then show only the game files that changed upstream.
6. **Check the server side.** If upstream added a rule file that the server needs, add it to `FILES` in `engine-adapter.js` (DOM-only files such as `firstgame.js` and `js/ui/*.js` are not loaded there). If upstream renames an action function (v103: `buyTile` → `claimTile`), add it to `ACTIONS` in `client/mp/game.js` and to the action switch in `engine-adapter.js`, keeping the old one for the kept versions.
   The server records every game for the analysis board (v115, `js/analyse.js` in `FILES`, `recordGames` in `engine-adapter.js`): if upstream adds an action to `HIST_AKTIONEN`, the server's switch in `engine-adapter.js` and `ACTIONS` in `client/mp/game.js` need it as well.
   A new script whose name content blockers refuse (`analyse`, `analytics`, `ads`, `track` …) is blocked in many browsers, and the game's `boot()` stops at its first call into it – no button of the page works then. Add it to `RENAMED` in `inject.js` (v115: `js/analyse.js` → `js/brett.js`); `utils/game-page.js` serves it under the new name.
7. **Server tests** against the local Docker setup ([Testing](testing.md)): at least `tests/mobile`, `tests/layout`, `tests/i18n`, plus the game-flow tests (`match`, `replay`, `rematch`, `summary`, `spectators`, `admin/running-games`). The mobile layer relies on ids, classes and functions of the game, so `tests/mobile/mobile.test.js` must pass after **every** game update.
8. Commit, PR into `development`, test on staging ([Branches and release flow](release-flow.md)).

## Keeping or dropping an old version

Running Korrespondenzspiele are not affected by a new version only if their version is kept. Before replacing `HochCiv/`, check on the admin page under *Laufende Spiele* which versions running games use.

**To keep the version** that production runs now, copy the old `HochCiv/` to `HochCiv-<version>/` before replacing it and add it everywhere the other old versions appear:

* `GAME_DIRS` in `engine-adapter.js` (the server also serves the folders named there, `utils/game-page.js`)
* `OLD_VERSIONS` in `mp.js`
* the volumes in `docker-compose.local.yml`
* the version lists in this documentation ([How it works](../overview/how-it-works.md))

**To drop it** (no running game uses it), just replace `HochCiv/`. An old `HochCiv-<version>/` folder that no running game needs any more can be removed together with those entries.

## History

| Version | Server PR | Kept old versions |
|---|---|---|
| v88 | #19 | v87, v83 |
| v91 | #21 | v88, v87, v83 |
| v93 | #48 | v88, v87, v83 (v91 dropped – no running games) |
| v96 | #51 | v93, v88, v83 (v87 dropped – no running games) |
| v98 | #59 | v96, v93, v83 (v88 dropped – no running games) |
| v100 | #95 | v98 (v96, v93, v83 dropped – no running games) |
| v106 | #114 | v100, v98 |
| v107 | #145 | v106, v100, v98 |
| v108 | #177 | v107, v106, v100, v98 |
| v109 | #187 | v108, v107, v106, v100, v98 |
| v110 | #190 | v109, v108, v107, v106, v100, v98 |
| v112 | #199 | v110, v108, v107 (v109, v106, v100, v98 dropped – no running games) |
| v113 | #234 | v112, v108, v107 (v110 dropped afterwards – no running games) |
| v114 | #276 | v113, v112, v108, v107 |
| v116 | #287 | v114, v113, v112, v108, v107 |

## Removed maps

v99 removed the big map from the game, so `mapKey: 'gross'` is no longer offered. Korrespondenzspiele on kept versions still play it, and a lobby that was set to it falls back to the original map. The map lives on in the map browser as a published map without an owner, code `GRKART` (`maps/builtin.js`).
