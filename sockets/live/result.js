/** The end of a live game: results, MMR, statistics and the match record (sockets/game.js, CQ-09). */
const sessions = require('../../sessions');
const engine = require('../../engine-adapter');
const Rating = require('../../utils/rating');
const { seatResult } = require('../../game-core/result');
const Stats = require('../../utils/stats');
const Facts = require('../../utils/facts');
const Replay = require('../../utils/replay');
const Resign = require('../../utils/resign');
const { isBotSeat, stateNames } = require('./players');

/**
 * Handle game over stats processing, database persistence, and Rating scaling.
 */
async function processGameOverMmr(session, io, isRanked = false) {
    const sessionId = session.id;
    try {
        if (!engine.getEngine().victoryScore) return console.error('victoryScore function not exposed from engine');

        // Compile participant data
        const playersData = [];
        for (let i = 0; i < session.players.length; i++) {
            const lp = session.players[i];
            
            // Map lobby player to state player (indexes can differ due to sorting/barbarians)
            const finalIndex = engine.stateIndexOf(session.state, i, lp);

            // winner, victory score and points (× WIN_FACTOR for the winner), as in a Korrespondenzspiel
            const { isWinner, scoreDetails, points } = seatResult(engine.getEngine(), session.state, finalIndex, lp.civ);

            // a player who resigned is out of the rating, like a Korrespondenzspiel seat the KI took over
            const gaveUp = !!lp.resigned;
            playersData.push({
                dbUserId: gaveUp ? null : lp.dbUserId,
                dbUsername: gaveUp ? null : lp.dbUsername,
                replaced: gaveUp || undefined,
                replacedUserId: gaveUp ? lp.dbUserId || null : undefined,
                resigned: gaveUp || undefined,
                name: lp.name,
                civ: lp.civ,
                ability: lp.ability,
                drafted: lp.drafted || null,
                ...(lp.entryId ? { entryId: lp.entryId } : {}),
                ...(lp.entryLabel ? { entryLabel: lp.entryLabel } : {}),
                isBot: isBotSeat(lp),
                ...(lp.kind === 'ki' ? {
                    isKi: true,
                    kiLevel: lp.kiLevel || null,
                    kiId: lp.kiId || (lp.kiLevel ? `ki:${lp.kiLevel}` : null),
                    kiRanked: Boolean(lp.kiRanked),
                } : {}),
                botAccount: !!lp.playerBot,
                points: points,
                scoreDetails: scoreDetails,
                isWinner: isWinner
            });
        }

        // One account on several seats would rate itself against itself – no MMR then; a bot
        // account rates as a player of its own, also against its owner (as in startGame)
        const userIds = session.players.filter(lp => !lp.resigned && lp.dbUserId).map(lp => lp.dbUserId);
        if (isRanked && new Set(userIds).size !== userIds.length) {
            console.warn(`[Stats] Game ${sessionId}: one account held several seats – not rated.`);
            isRanked = false;
        }

        // MMR, games played, the resign penalty and the match record in one transaction
        // (utils/rating.js, R-18); resigned accounts: a played (lost) game, ranked a fixed penalty
        const resigned = playersData.filter(x => x.resigned && x.replacedUserId);
        if (isRanked) resigned.forEach(p => { p.penalty = -Resign.MMR_PENALTY; });
        const version = engine.getEngine().APP_VERSION || 'Unknown';
        const game = await Rating.book({
            players: playersData,
            ranked: isRanked,
            penalty: { userIds: resigned.map(p => p.replacedUserId), mmr: Resign.MMR_PENALTY },
            record: players => ({
                version,
                durationRounds: session.state.round,
                winnerUsername: players.find(p => p.isWinner)?.dbUsername || null,
                participants: players,
                stats: Stats.publicStats(session.stats),
            }),
        });

        // The replay (utils/replay.js) – then the end screen can offer it
        let replay = false;
        try {
            replay = await Replay.save(game.id, version, stateNames(session), session.replay && session.replay.frames);
        } catch (err) {
            console.error(`[Replay] Saving failed for ${sessionId}:`, err);
        }
        session.replay = null;
        Facts.storeLater(game.id);                     // overall statistics (utils/facts.js), from the replay
        session.gameRecord = { id: game.id, replay };
        sessions.noteGameRecord(session);              // session already gone: "Zuschauen" still finds it (#208)
        if (io) io.to(sessionId).emit('game:record', session.gameRecord);

        console.log(`[Stats] Successfully processed game ${sessionId}. Ranked: ${isRanked}. History saved.`);

    } catch (err) {
        console.error('[Stats] Failed to process game over logic:', err);
    }
}

module.exports = { processGameOverMmr };
