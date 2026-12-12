const { DataTypes } = require('sequelize');
const { BOT_DESCRIPTION_MAX_LENGTH } = require('../config');

module.exports = (sequelize) => {
    const User = sequelize.define('User', {
        id: {
            type: DataTypes.UUID,
            defaultValue: DataTypes.UUIDV4,
            primaryKey: true,
        },
        username: {
            type: DataTypes.STRING,
            allowNull: false,
        },
        // null for accounts created automatically by the Discord Activity
        email: {
            type: DataTypes.STRING,
            allowNull: true,
        },
        // 'activity': created automatically for a Discord Activity player (merged into a real
        // account when that one links the same Discord account)
        origin: {
            type: DataTypes.STRING,
            allowNull: true,
        },
        password_hash: {
            type: DataTypes.STRING,
            allowNull: true,
        },
        mmr: {
            type: DataTypes.INTEGER,
            defaultValue: 1000,
            allowNull: false,
        },
        gamesPlayed: {
            type: DataTypes.INTEGER,
            defaultValue: 0,
            allowNull: false,
        },
        isActive: {
            type: DataTypes.BOOLEAN,
            defaultValue: false,
            allowNull: false,
        },
        activationCode: {
            type: DataTypes.STRING,
            allowNull: true,
        },
        activationCodeExpiresAt: {
            type: DataTypes.DATE,
            allowNull: true,
        },
        resetCode: {
            type: DataTypes.STRING,
            allowNull: true,
        },
        resetCodeExpiresAt: {
            type: DataTypes.DATE,
            allowNull: true,
        },
        // E-mail change: the new address is only stored as `email` once the code sent there is entered
        pendingEmail: {
            type: DataTypes.STRING,
            allowNull: true,
        },
        emailChangeCode: {
            type: DataTypes.STRING,
            allowNull: true,
        },
        emailChangeCodeExpiresAt: {
            type: DataTypes.DATE,
            allowNull: true,
        },
        // Wrong guesses per code type (utils/auth.js consumeCode) – separate, so requesting one
        // kind of code cannot reset the attempt limit of another
        activationCodeAttempts: { type: DataTypes.INTEGER, defaultValue: 0, allowNull: false },
        resetCodeAttempts: { type: DataTypes.INTEGER, defaultValue: 0, allowNull: false },
        emailOtpCodeAttempts: { type: DataTypes.INTEGER, defaultValue: 0, allowNull: false },
        emailChangeCodeAttempts: { type: DataTypes.INTEGER, defaultValue: 0, allowNull: false },
        // 'user' | 'botcreator' (may create bot accounts) | 'reviewadmin' (sees the admin area, changes
        // nothing) | 'admin' | 'superadmin'
        role: {
            type: DataTypes.STRING,
            defaultValue: 'user',
            allowNull: false,
        },
        // 'human' or 'bot' (utils/bots.js): a bot has an owner and logs in with a token only –
        // no e-mail, password or second factor
        accountType: {
            type: DataTypes.STRING,
            defaultValue: 'human',
            allowNull: false,
        },
        ownerId: {
            type: DataTypes.UUID,
            allowNull: true,
        },
        botDescription: {
            type: DataTypes.STRING(BOT_DESCRIPTION_MAX_LENGTH),
            allowNull: true,
        },
        // a bot account takes part in the bot ladder (async/ladder.js); its owner switches it
        arenaLadderOptIn: {
            type: DataTypes.BOOLEAN,
            allowNull: false,
            defaultValue: false,
        },
        // a bot account takes part in live repeating round-robin tournaments (utils/tournament-scheduler.js)
        arenaOptIn: {
            type: DataTypes.BOOLEAN,
            allowNull: false,
            defaultValue: false,
        },
        // a bot that ran into the limits per account too often is blocked until then (utils/account-limits.js)
        suspendedUntil: {
            type: DataTypes.DATE,
            allowNull: true,
        },
        // SHA-256 of the bot's token; the token itself is shown once when created or renewed
        botTokenHash: {
            type: DataTypes.STRING,
            allowNull: true,
        },
        // How many bots this bot creator may own; null = config.BOTS_PER_OWNER (set by admins)
        botLimit: {
            type: DataTypes.INTEGER,
            allowNull: true,
        },
        isBanned: {
            type: DataTypes.BOOLEAN,
            defaultValue: false,
            allowNull: false,
        },
        googleId: {
            type: DataTypes.STRING,
            allowNull: true,
        },
        discordId: {
            type: DataTypes.STRING,
            allowNull: true,
        },
        avatarUrl: {
            type: DataTypes.STRING,
            allowNull: true,
        },
        totpSecret: {
            type: DataTypes.STRING,
            allowNull: true,
        },
        // Wrong authenticator codes in a row (utils/totp.js checkLimited): after 5 the codes are
        // refused until totpLockedUntil
        totpAttempts: { type: DataTypes.INTEGER, defaultValue: 0, allowNull: false },
        totpLockedUntil: { type: DataTypes.DATE, allowNull: true },
        totpEnabled: {
            type: DataTypes.BOOLEAN,
            defaultValue: false,
            allowNull: false,
        },
        emailOtpEnabled: {
            type: DataTypes.BOOLEAN,
            defaultValue: false,
            allowNull: false,
        },
        emailOtpCode: {
            type: DataTypes.STRING,
            allowNull: true,
        },
        emailOtpExpiry: {
            type: DataTypes.DATE,
            allowNull: true,
        },
        // Async games: e-mail when it is your turn, invitations, reminders (opt-out)
        notifyEmail: {
            type: DataTypes.BOOLEAN,
            defaultValue: true,
            allowNull: false,
        },
        // ... and as a push notification in the Android app (opt-out, utils/push.js)
        notifyPush: {
            type: DataTypes.BOOLEAN,
            defaultValue: true,
            allowNull: false,
        },
        // ... and as a direct message from the Discord bot (opt-in, needs discordId; utils/discord.js)
        notifyDiscord: {
            type: DataTypes.BOOLEAN,
            defaultValue: false,
            allowNull: false,
        },
        // Chat: players whose messages this user doesn't see (utils/reports.js),
        // [{ id (account) | null, name, at }] – guests are blocked by name
        blockedPlayers: {
            type: DataTypes.JSONB,
            defaultValue: [],
            allowNull: false,
        },
        // Lobby presets (F25, utils/presets.js): [{ name, s: { map, events, … } }]
        lobbyPresets: {
            type: DataTypes.JSONB,
            defaultValue: [],
            allowNull: false,
        },
        // The terms of use this account agreed to, and when (utils/terms.js)
        termsVersion: {
            type: DataTypes.STRING,
            allowNull: true,
        },
        termsAcceptedAt: {
            type: DataTypes.DATE,
            allowNull: true,
        },
        currentChallenge: {
            type: DataTypes.STRING,
            allowNull: true,
        }
    }, {
        tableName: 'users',
        // Unique as a named index, not `unique: true`: sync({ alter: true }) re-added that as a new
        // constraint on every start (scripts/dedupe-constraints.js cleans up old copies)
        indexes: [
            { name: 'users_username_key', unique: true, fields: ['username'] },
            { name: 'users_email_key', unique: true, fields: ['email'] },
            { name: 'users_bot_token_key', unique: true, fields: ['botTokenHash'] },
        ],
        timestamps: true,
    });

    return User;
};
