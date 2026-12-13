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
const { sequelize, User, Game } = require('../models');
const { calculateMMR } = require('./mmr');

const { BASE_MMR } = require('../config');
const PLAYED = () => sequelize.literal('"gamesPlayed" + 1');

async function book({ players, ranked, penalty, record, after }) {
    return sequelize.transaction(async transaction => {
        const penalized = (penalty && penalty.userIds) || [];
        const ids = [...new Set(players.map(p => p.dbUserId).filter(Boolean).concat(penalized))].sort();
        const rows = ids.length ? await User.findAll({
            where: { id: ids }, attributes: ['id', 'mmr'], order: [['id', 'ASC']],
            lock: transaction.LOCK.UPDATE, transaction,
        }) : [];
        const mmr = new Map(rows.map(r => [r.id, r.mmr]));

        const kiIds = [...new Set(players.map(p => p.kiId).filter(Boolean))].sort();
        const kiMmr = new Map();
        if (kiIds.length) {
            await sequelize.query(
                `INSERT INTO arena_ki_ratings (id) SELECT unnest(ARRAY[:kiIds]::varchar[]) ON CONFLICT (id) DO NOTHING`,
                { replacements: { kiIds }, transaction }
            );
            const kiRows = await sequelize.query(
                `SELECT id, mmr FROM arena_ki_ratings WHERE id IN (:kiIds) ORDER BY id ASC FOR UPDATE`,
                { replacements: { kiIds }, type: sequelize.QueryTypes.SELECT, transaction }
            );
            for (const r of kiRows) kiMmr.set(r.id, r.mmr);
        }

        for (const p of players) {
            if (p.dbUserId && mmr.has(p.dbUserId)) p.mmr = mmr.get(p.dbUserId);
            else if (p.kiId && kiMmr.has(p.kiId)) p.mmr = kiMmr.get(p.kiId);
            else p.mmr = BASE_MMR;
        }

        if (ranked) {
            if (players.length > 1) {
                const results = calculateMMR(players);
                for (let i = 0; i < results.length; i++) {
                    const r = results[i], p = players[i];
                    if (!p) continue;
                    if (p.dbUserId != null) {
                        Object.assign(p, { mmrShift: r.mmrChange, oldMmr: r.oldMmr, newMmr: r.newMmr });
                        await User.update({ mmr: r.newMmr, gamesPlayed: PLAYED() }, { where: { id: p.dbUserId }, transaction });
                    } else if (p.kiId) {
                        Object.assign(p, { mmrShift: r.mmrChange, oldMmr: r.oldMmr, newMmr: r.newMmr });
                        await sequelize.query(
                            `UPDATE arena_ki_ratings SET mmr = :mmr, "gamesPlayed" = "gamesPlayed" + 1, "updatedAt" = now() WHERE id = :id`,
                            { replacements: { mmr: r.newMmr, id: p.kiId }, transaction }
                        );
                    }
                }
            }
        } else {
            for (const p of players.filter(x => x.dbUserId))
                await User.update({ gamesPlayed: PLAYED() }, { where: { id: p.dbUserId }, transaction });
            for (const id of kiIds) {
                await sequelize.query(
                    `UPDATE arena_ki_ratings SET "gamesPlayed" = "gamesPlayed" + 1, "updatedAt" = now() WHERE id = :id`,
                    { replacements: { id }, transaction }
                );
            }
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
