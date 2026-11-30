/**
 * Which games may be ranked – one rule for live games (sockets/game.js) and Rundenspiele
 * (async/logic.js), CQ-01 / CQ-03 of the code quality review. mp.js rankedOk shows the same
 * rule in the lobby; the server decides.
 */
const config = require('../config');

// 'random' is the live lobby's name of the tile map (mp.js, async/service.js fromLive)
const isTileMap = mapKey => mapKey === 'plaettchen' || mapKey === 'random';

/** Why a game on this map with `total` empires can't be ranked, null if it can. */
function rankedError(mapKey, total) {
    if (!isTileMap(mapKey)) return 'Gewertete Spiele werden auf der Plättchenkarte gespielt.';
    if (total > config.MAX_RANKED_EMPIRES) return `Gewertete Spiele haben höchstens ${config.MAX_RANKED_EMPIRES} Reiche.`;
    return null;
}

module.exports = { isTileMap, rankedError };
