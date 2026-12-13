/**
 * Books a finished game (R-18 of the findings report): the MMR of every rated account, the
 * "games played" counters and the match record (games) in one database transaction – either all
 * of it is stored or nothing. The accounts' rows are locked (SELECT … FOR UPDATE, in id order)
 * and their MMR read inside the transaction, so a live and a Korrespondenzspiel result of the same
 * account at the same time can't overwrite each other.
 *
 * Used by the live games (sockets/game.js processGameOverMmr) and the Korrespondenzspiele
 * (async/service.js processResult).
 *
 *   book({ players, ranked, penalty, record, after }) → the created Game
 *
 *   players  – participants { dbUserId, points, isWinner, … }; gets mmr (and mmrShift, oldMmr,
 *              newMmr when ranked)
 *   penalty  – { userIds, mmr } – resigned accounts: a played game, in ranked games −mmr
 *   record   – players → the fields of the Game row
 *   after    – (game, transaction) → more writes that belong to the same result
 *
 *   penalize(userIds, mmr, { transaction }) – the penalty alone (book's penalty, a Korrespondenzspiel
 *              seat the KI took over): each account a played game and −mmr, not below 0 – in
 *              the given transaction or a new one
 */
const { sequelize, User, Game, Setting } = require('../models');
const { calculateMMR } = require('./mmr');
const T = require('./tournaments');

const { BASE_MMR } = require('../config');
const PLAYED = () => sequelize.literal('"gamesPlayed" + 1');

function kiRatingKeyOf(p) {
    if (!p || p.dbUserId || !p.isKi) return null;
    const level = T.parseKiIdentity(p.kiId) || (T.KI_LEVELS.includes(p.kiLevel) ? p.kiLevel : null);
    return level ? T.kiIdentity(level) : null;
}

async function book({ players, ranked, penalty, record, after }) {
    return sequelize.transaction(async transaction => {
        const penalized = (penalty && penalty.userIds) || [];
        const ids = [...new Set(players.map(p => p.dbUserId).filter(Boolean).concat(penalized))].sort();
        const rows = ids.length ? await User.findAll({
            where: { id: ids }, attributes: ['id', 'mmr'], order: [['id', 'ASC']],
            lock: transaction.LOCK.UPDATE, transaction,
        }) : [];
        const mmr = new Map(rows.map(r => [r.id, r.mmr]));

        const kiEntries = players.map(p => ({ p, kiId: kiRatingKeyOf(p) })).filter(x => x.kiId);
        let kiRow = null;
        let kiRatings = null;
        if (ranked && kiEntries.length > 0 && Setting) {
            await Setting.findOrCreate({
                where: { key: T.KI_RATINGS_KEY },
                defaults: { value: JSON.stringify(T.defaultKiRatings()) },
                transaction,
            });
            kiRow = await Setting.findByPk(T.KI_RATINGS_KEY, { transaction, lock: transaction.LOCK.UPDATE });
            const parsed = kiRow && kiRow.value ? JSON.parse(kiRow.value) : {};
            kiRatings = { ...T.defaultKiRatings(), ...parsed };
        }

        for (const p of players) {
            const kiId = kiRatingKeyOf(p);
            if (p.dbUserId && mmr.has(p.dbUserId)) {
                p.mmr = mmr.get(p.dbUserId);
            } else if (kiId && kiRatings && kiRatings[kiId]) {
                p.mmr = typeof kiRatings[kiId].mmr === 'number' ? kiRatings[kiId].mmr : BASE_MMR;
            } else {
                p.mmr = BASE_MMR;
            }
        }

        if (ranked) {
            const mmrInput = players.map(p => ({
                ...p,
                dbUserId: p.dbUserId || kiRatingKeyOf(p),
            }));
            for (const r of calculateMMR(mmrInput)) {
                const p = players.find(x => (x.dbUserId != null && x.dbUserId === r.dbUserId) || (kiRatingKeyOf(x) === r.dbUserId));
                if (!p) continue;
                Object.assign(p, { mmrShift: r.mmrChange, oldMmr: r.oldMmr, newMmr: r.newMmr });
                if (p.dbUserId) {
                    await User.update({ mmr: r.newMmr, gamesPlayed: PLAYED() }, { where: { id: p.dbUserId }, transaction });
                } else {
                    const kiId = kiRatingKeyOf(p);
                    if (kiId && kiRatings && kiRatings[kiId]) {
                        const rec = kiRatings[kiId];
                        const level = T.parseKiIdentity(kiId);
                        kiRatings[kiId] = {
                            ...rec,
                            id: kiId,
                            level,
                            label: rec.label || T.kiLabel(level),
                            mmr: r.newMmr,
                            gamesPlayed: (rec.gamesPlayed || 0) + 1,
                            wins: (rec.wins || 0) + (p.isWinner ? 1 : 0),
                            seasonGames: (rec.seasonGames || 0) + 1,
                            seasonWins: (rec.seasonWins || 0) + (p.isWinner ? 1 : 0),
                        };
                    }
                }
            }
            if (kiRow && kiRatings) {
                await kiRow.update({ value: JSON.stringify(kiRatings) }, { transaction });
            }
        } else {
            for (const p of players.filter(x => x.dbUserId))
                await User.update({ gamesPlayed: PLAYED() }, { where: { id: p.dbUserId }, transaction });
        }
        await penalize(penalized, ranked && penalty ? penalty.mmr : 0, { transaction });

        const game = await Game.create(record(players), { transaction });
        if (after) await after(game, transaction);
        return game;
    });
}

async function penalize(userIds, mmr, { transaction } = {}) {
    const run = async t => {
        for (const id of userIds) {
            await User.update({
                gamesPlayed: PLAYED(),
                ...(mmr ? { mmr: sequelize.literal(`GREATEST("mmr" - ${Number(mmr)}, 0)`) } : {}),
            }, { where: { id }, transaction: t });
        }
    };
    return transaction ? run(transaction) : sequelize.transaction(run);
}

module.exports = { book, penalize, BASE_MMR };
