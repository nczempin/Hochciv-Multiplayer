const { DataTypes } = require('sequelize');

/**
 * An attempt at a player-made challenge (#144, utils/scenario.js), like ChallengeResult for the
 * weekly one: made when the attempt starts (asyncId: its Korrespondenzspiel), filled in when it ends.
 * `rounds`: the rounds played since the challenge's start. Goes with its challenge (ON DELETE
 * CASCADE).
 */
module.exports = (sequelize) => sequelize.define('ScenarioResult', {
    id: { type: DataTypes.UUID, defaultValue: DataTypes.UUIDV4, primaryKey: true },
    scenarioId: { type: DataTypes.UUID, allowNull: false },
    userId: { type: DataTypes.UUID, allowNull: false },
    username: { type: DataTypes.STRING, allowNull: false },
    asyncId: { type: DataTypes.UUID, allowNull: true },
    finished: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    won: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: false },
    rounds: { type: DataTypes.INTEGER, allowNull: true },
    points: { type: DataTypes.INTEGER, allowNull: true },
    gameId: { type: DataTypes.UUID, allowNull: true },
    finishedAt: { type: DataTypes.DATE, allowNull: true },
}, {
    tableName: 'scenario_results',
    timestamps: true,
    indexes: [
        { name: 'scenario_results_scenario_user', fields: ['scenarioId', 'userId'] },
        { name: 'scenario_results_user', fields: ['userId'] },
        { name: 'scenario_results_async', fields: ['asyncId'] },
    ],
});
