/**
 * Game and ranking constants of the server and the game page – the only copy (CQ-02 of the code
 * quality review). The server reads them through config.js; the page loads this file before mp.js
 * (inject.js) and finds them in window.MP_CONSTANTS. The server stays the authority: it checks
 * every value a client sends.
 */
(function (root) {
    const C = {
        WIN_FACTOR: 2,                               // the winner's victoryScore × this (utils/score.js)
        TURN_TIMES: [0, 60, 120, 180, 300, 600],     // turn timer choices in seconds, 0: none
        MAX_RANKED_EMPIRES: 3,                       // ranked games: at most this many empires
        MMR_PENALTY: 15,                             // resigning / the KI taking over a ranked seat
        KI_TAKEOVER_LEVEL: { ranked: 'schwer', normal: 'mittel' },   // the KI on a seat left behind
        BASE_MMR: 1000,                              // a new account's MMR
    };
    if (typeof module !== 'undefined' && module.exports) module.exports = C;
    else root.MP_CONSTANTS = C;
})(typeof window !== 'undefined' ? window : globalThis);
