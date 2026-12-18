/**
 * Dedicated Bot Arena rating calculator (recency-weighted Bradley-Terry on the Elo scale).
 *
 * Completely separate from casual human+bot `User.mmr` (utils/mmr.js / utils/rating.js):
 * this module is pure, deterministic, has no database dependencies, and never mutates
 * input game records or user objects.
 *
 * Model:
 *   Each competitor i has latent strength theta_i on the natural-log scale.
 *   For a pairwise game between i and j with score s_ij in {0, 0.5, 1}:
 *       P(i beats j) = sigmoid(theta_i - theta_j) = 1 / (1 + exp(-(theta_i - theta_j)))
 *   We maximize the L2-regularized log-likelihood:
 *       L(theta) = sum_games w * [ s_ij * ln(p_ij) + (1 - s_ij) * ln(1 - p_ij) ]
 *                  - (ridge / 2) * sum_i theta_i^2
 *   A bot account can change strength within a rules version. Each half-life before
 *   the latest rated game halves w. Raw scores and timeout counts use every result.
 *   The small L2 ridge penalty ensures strict concavity, finite ratings for undefeated
 *   or winless bots, and unique deterministic convergence via coordinate Newton updates.
 *   Finally, log-strengths are converted to Elo:
 *       R_i = anchorRating + (400 / ln(10)) * (theta_i - theta_anchor)
 *   where theta_anchor is the anchor player's log-strength (default 'ki:schwer' at 1000)
 *   if present among rated players, or the mean rated log-strength otherwise.
 *
 * Timeout / KI-replacement handling:
 *   When a seat has `replaced: true` (the bot timed out and the KI took over), that bot
 *   always counts as a loss (score 0) regardless of whether the KI subsequently won.
 *   If only one seat was replaced, its opponent wins the pairwise BT comparison (score 1).
 *   If both seats were replaced, both record a loss and timeout in stats, and no directional
 *   win edge is added to the BT likelihood.
 */

const DEFAULT_ANCHOR_ID = 'ki:schwer';
const DEFAULT_ANCHOR_RATING = 1000;
const DEFAULT_HALF_LIFE_DAYS = 90;
const DAY_MS = 24 * 60 * 60 * 1000;
const ELO_SCALE = 400 / Math.LN10; // ~173.71779
const DEFAULT_RIDGE = 0.05;
const DEFAULT_MAX_ITERATIONS = 500;
const DEFAULT_TOLERANCE = 1e-8;

const sigmoid = x => {
    if (x >= 0) {
        const e = Math.exp(-x);
        return 1 / (1 + e);
    }
    const e = Math.exp(x);
    return e / (1 + e);
};

/** Standard Elo expected score for ratingA against ratingB. */
function expectedScore(ratingA, ratingB) {
    return 1 / (1 + Math.pow(10, (ratingB - ratingA) / 400));
}

const isCountedGame = game => Boolean(game && game.status === 'finished' && game.result && game.result.gameId);

const seatOutcome = (winners, name) => {
    const list = Array.isArray(winners) ? winners : [];
    const draw = list.length !== 1;
    const win = list.length === 1 && list.includes(name);
    return { draw, win };
};

/**
 * Extract pairwise comparison edges and seat stats from an array of AsyncGame-like objects.
 * Does not mutate any input object.
 */
function extractMatchesAndStats(games = [], options = {}) {
    const halfLifeDays = options.halfLifeDays ?? DEFAULT_HALF_LIFE_DAYS;
    if (!Number.isFinite(halfLifeDays) || halfLifeDays <= 0) {
        throw new RangeError('halfLifeDays must be a positive finite number');
    }
    const stats = new Map();
    const matches = [];
    let earliest = Infinity;
    let latest = -Infinity;

    const ensure = (id, name) => {
        if (!stats.has(id)) {
            stats.set(id, {
                id,
                name: name || id,
                games: 0,
                wins: 0,
                draws: 0,
                losses: 0,
                timeouts: 0,
            });
        }
        return stats.get(id);
    };

    for (const game of games) {
        const seats = Array.isArray(game?.seats) ? game.seats.filter(s => s && s.userId) : [];
        for (const seat of seats) {
            ensure(seat.userId, seat.name);
        }
        if (!isCountedGame(game)) continue;

        const winners = game.result.winners;

        // Individual game stats (matching async/ladder.js semantics: replaced = loss)
        for (const seat of seats) {
            const st = ensure(seat.userId, seat.name);
            st.games++;
            if (seat.replaced) {
                st.losses++;
                st.timeouts++;
                continue;
            }
            const { draw, win } = seatOutcome(winners, seat.name);
            if (draw) st.draws++;
            else if (win) st.wins++;
            else st.losses++;
        }

        // settle() resets waitSince on entry to finished. Viewing the result can change updatedAt.
        const finishedAt = new Date(game.waitSince ?? NaN).getTime();
        // Pairwise Bradley-Terry edges
        for (let i = 0; i < seats.length; i++) {
            for (let j = i + 1; j < seats.length; j++) {
                const a = seats[i];
                const b = seats[j];
                if (a.userId === b.userId) continue;

                const replacedA = Boolean(a.replaced);
                const replacedB = Boolean(b.replaced);

                // Both timed out: record losses above, no directional BT edge
                if (replacedA && replacedB) continue;

                let scoreA;
                if (replacedA) {
                    scoreA = 0;
                } else if (replacedB) {
                    scoreA = 1;
                } else {
                    const outA = seatOutcome(winners, a.name);
                    const outB = seatOutcome(winners, b.name);
                    if (outA.win && !outB.win) scoreA = 1;
                    else if (outB.win && !outA.win) scoreA = 0;
                    else scoreA = 0.5;
                }

                if (Number.isFinite(finishedAt)) {
                    earliest = Math.min(earliest, finishedAt);
                    latest = Math.max(latest, finishedAt);
                }
                matches.push({
                    a: a.userId,
                    b: b.userId,
                    scoreA,
                    scoreB: 1 - scoreA,
                    finishedAt: Number.isFinite(finishedAt) ? finishedAt : null,
                    weight: 1,
                    replacedA,
                    replacedB,
                    gameId: game.result.gameId,
                });
            }
        }
    }

    // Use the last comparison as the clock so archived editions stay reproducible.
    // Undated results get the oldest observed weight, or unit weight in an undated field.
    const asOf = Number.isFinite(latest) ? new Date(latest).toISOString() : null;
    if (asOf) {
        for (const match of matches) {
            const time = match.finishedAt ?? earliest;
            match.weight = 2 ** ((time - latest) / (halfLifeDays * DAY_MS));
        }
    }
    return { matches, stats, asOf, halfLifeDays };
}

/**
 * Pure Bradley-Terry MLE solver using deterministic coordinate Newton-Raphson updates.
 *
 * @param {Array<{ a: string, b: string, scoreA: number, scoreB?: number, weight?: number }>} matches
 * @param {object} [options]
 * @param {string} [options.anchorId='ki:schwer']
 * @param {number} [options.anchorRating=1000]
 * @param {number} [options.ridge=0.05]
 * @param {number} [options.maxIterations=500]
 * @param {number} [options.tolerance=1e-8]
 * @returns {{ ratings: Map<string, number>, iterations: number, converged: boolean, anchoredTo: string|null }}
 */
function computeBradleyTerry(matches = [], options = {}) {
    const anchorId = options.anchorId ?? DEFAULT_ANCHOR_ID;
    const anchorRating = options.anchorRating ?? DEFAULT_ANCHOR_RATING;
    const ridge = options.ridge ?? DEFAULT_RIDGE;
    const maxIterations = options.maxIterations ?? DEFAULT_MAX_ITERATIONS;
    const tolerance = options.tolerance ?? DEFAULT_TOLERANCE;

    const idSet = new Set();
    const adj = new Map(); // id -> Array<{ opponent: string, score: number, weight: number }>

    const addEdge = (from, to, score, weight) => {
        idSet.add(from);
        if (!adj.has(from)) adj.set(from, []);
        adj.get(from).push({ opponent: to, score, weight });
    };

    for (const m of matches) {
        if (!m || m.a == null || m.b == null || m.a === m.b) continue;
        const w = m.weight ?? 1;
        if (!Number.isFinite(w) || w <= 0) continue;
        const sA = Math.max(0, Math.min(1, Number(m.scoreA)));
        const sB = m.scoreB !== undefined ? Math.max(0, Math.min(1, Number(m.scoreB))) : 1 - sA;
        if (!Number.isFinite(sA) || !Number.isFinite(sB)) continue;
        addEdge(m.a, m.b, sA, w);
        addEdge(m.b, m.a, sB, w);
    }

    // Sort IDs for fully deterministic iteration order
    const ids = [...idSet].sort();
    const ratings = new Map();
    if (!ids.length) {
        return { ratings, iterations: 0, converged: true, anchoredTo: null };
    }

    // Partition into connected components so each component's strengths are
    // centered to zero mean after every sweep (exact ridge optimum condition).
    const visited = new Set();
    const components = [];
    for (const startId of ids) {
        if (visited.has(startId)) continue;
        const comp = [];
        const stack = [startId];
        visited.add(startId);
        while (stack.length) {
            const cur = stack.pop();
            comp.push(cur);
            for (const edge of adj.get(cur)) {
                if (!visited.has(edge.opponent)) {
                    visited.add(edge.opponent);
                    stack.push(edge.opponent);
                }
            }
        }
        components.push(comp);
    }

    const theta = new Map(ids.map(id => [id, 0]));
    let converged = false;
    let iterations = 0;

    for (let iter = 1; iter <= maxIterations; iter++) {
        iterations = iter;
        let maxDelta = 0;

        for (const id of ids) {
            const edges = adj.get(id);
            let grad = -ridge * theta.get(id);
            let hess = ridge;
            const tI = theta.get(id);

            for (const edge of edges) {
                const p = sigmoid(tI - theta.get(edge.opponent));
                grad += edge.weight * (edge.score - p);
                hess += edge.weight * p * (1 - p);
            }

            if (hess <= 0) continue;
            // Damped step prevents overshoot on extreme win/loss streaks
            let step = grad / hess;
            if (step > 2) step = 2;
            else if (step < -2) step = -2;

            theta.set(id, tI + step);
            const absStep = Math.abs(step);
            if (absStep > maxDelta) maxDelta = absStep;
        }

        for (const comp of components) {
            let sum = 0;
            for (const id of comp) sum += theta.get(id);
            const mean = sum / comp.length;
            if (mean !== 0) {
                for (const id of comp) theta.set(id, theta.get(id) - mean);
                const absMean = Math.abs(mean);
                if (absMean > maxDelta) maxDelta = absMean;
            }
        }

        if (maxDelta < tolerance) {
            converged = true;
            break;
        }
    }

    let offset;
    let anchoredTo = null;
    if (anchorId && theta.has(anchorId)) {
        offset = theta.get(anchorId);
        anchoredTo = anchorId;
    } else {
        let sum = 0;
        for (const id of ids) sum += theta.get(id);
        offset = sum / ids.length;
    }

    for (const id of ids) {
        const elo = anchorRating + ELO_SCALE * (theta.get(id) - offset);
        ratings.set(id, Math.round(elo));
    }

    return { ratings, iterations, converged, anchoredTo };
}

/**
 * Compute full arena ratings and sorted standings from an array of AsyncGame-like records.
 * Players with zero counted games have `rating: null` and `score: null` and sort last.
 *
 * @param {Array<object>} games
 * @param {object} [options]
 * @param {number} [options.halfLifeDays=90] Days between successive halvings of a result's weight.
 * @returns {{ standings: Array<object>, asOf: string|null, halfLifeDays: number, anchoredTo: string|null, anchorRating: number, converged: boolean, iterations: number }}
 */
function rateArenaGames(games = [], options = {}) {
    const anchorRating = options.anchorRating ?? DEFAULT_ANCHOR_RATING;
    const { matches, stats, asOf, halfLifeDays } = extractMatchesAndStats(games, options);
    const bt = computeBradleyTerry(matches, options);

    const standings = [...stats.values()]
        .map(st => ({
            id: st.id,
            name: st.name,
            games: st.games,
            wins: st.wins,
            draws: st.draws,
            losses: st.losses,
            timeouts: st.timeouts,
            score: st.games ? (st.wins + st.draws / 2) / st.games : null,
            rating: st.games && bt.ratings.has(st.id) ? bt.ratings.get(st.id) : null,
        }))
        .sort((a, b) => (b.rating ?? -Infinity) - (a.rating ?? -Infinity)
            || (b.score ?? -1) - (a.score ?? -1)
            || b.games - a.games
            || a.name.localeCompare(b.name));

    return {
        standings,
        asOf,
        halfLifeDays,
        anchoredTo: bt.anchoredTo,
        anchorRating,
        converged: bt.converged,
        iterations: bt.iterations,
    };
}

module.exports = {
    DEFAULT_ANCHOR_ID,
    DEFAULT_ANCHOR_RATING,
    DEFAULT_HALF_LIFE_DAYS,
    ELO_SCALE,
    DEFAULT_RIDGE,
    expectedScore,
    extractMatchesAndStats,
    computeBradleyTerry,
    rateArenaGames,
};
