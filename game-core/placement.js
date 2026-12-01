/**
 * Start tiles placed by the server – for KI seats, and for humans whose placing time ran out
 * (sockets/game.js launch / placementTimeout, async/logic.js), CQ-11 of the code quality review.
 */

/**
 * The KI places `seat`'s start tile in `plan` as a human in that seat would (it needs the rolled
 * setup); bot rules are the fallback – for engines without kiPlaceSeat or when it finds nothing.
 * pick: { civ, ability } of the seat, rnd: the plan's random generator (E.mapRng).
 */
function autoPlaceSeat(E, plan, seat, pick, setup, rnd) {
    const err = typeof E.kiPlaceSeat === 'function' ? E.kiPlaceSeat(plan, seat, pick, setup) : 'no ki';
    if (err) E.botPlaceSeat(plan, seat, rnd);
}

module.exports = { autoPlaceSeat };
