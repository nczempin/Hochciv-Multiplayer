/**
 * A seat's result at the end of a game – the part of the participant rows (utils/rating.js) that
 * live games (sockets/game.js processGameOverMmr) and Korrespondenzspiele (async/service.js
 * processResult) compute alike, CQ-01 of the code quality review.
 */
const { finalPoints } = require('../utils/score');

/**
 * Whether the player at state index `idx` (-1: not in the state) won, their victory score and
 * their points (× WIN_FACTOR for a winner). S.over = { winners: [stateIndex, ...] } (current
 * engines); very old engines used { id: civ }.
 */
function seatResult(E, state, idx, civ) {
    const over = state.over || {};
    const isWinner = Array.isArray(over.winners) ? (idx !== -1 && over.winners.includes(idx))
        : over.id ? (civ === over.id) : false;
    let scoreDetails = null;
    if (idx !== -1) {
        try {
            scoreDetails = E.victoryScore(state, idx) || null;
        } catch (err) {
            console.error('[Result] Score of player', idx, 'failed:', err);
        }
    }
    return { isWinner, scoreDetails, points: finalPoints(scoreDetails, isWinner) };
}

module.exports = { seatResult };
