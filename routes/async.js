/**
 * REST API for asynchronous games ("Korrespondenzspiele"). Login required throughout.
 * Playing itself (actions, placement, draft) runs over Socket.IO – see sockets/async.js.
 */
const express = require('express');
const router = express.Router();
const service = require('../async/service');
const serverState = require('../utils/serverState');
const ladder = require('../async/ladder');
const Bots = require('../utils/bots');

router.use(require('../utils/auth').requireLogin('async_login_needed'));
// per account: creating games and inviting send e-mails and push messages
router.use(require('../utils/rateLimit').perMinute(60, { keyGenerator: req => 'u:' + req.user.id }));
// limits per account (utils/account-limits.js): the game list, a bot's other calls
router.use(require('../utils/account-limits').asyncRoutes);

const send = require('../utils/http').sendResult('[Async API]');
const { fail } = require('../utils/errors');

// List: own games, invitations, open public games
router.get('/', (req, res) => send(res, service.list(req.user)));

// Create { config: { mapKey, civMode, humanCount, events, eventMode, wonders, hexTiles, difficulty, ranked, isPublic }, civ, ability, invite: [usernames] }
router.post('/', (req, res) => {
    if (serverState.state.maintenanceMode)
        return res.status(503).json(fail('maintenance'));
    send(res, service.create(req.user, req.body || {}));
});

// Look up a game by join code (for "Mit Code beitreten")
router.get('/code/:code', (req, res) => send(res, service.info(req.user, null, req.params.code)));

// The bot ladder (async/ladder.js): standings and the latest games of a game version
router.get('/ladder', (req, res) => send(res, ladder.report(req.query.version)));

// Bot capability advertisement for ladder rule matching (e.g. marathon draft support)
router.post('/ladder/capabilities', (req, res) => {
    if (!Bots.isBot(req.user)) return res.status(403).json({ error: 'Nur für Bots.' });
    const result = ladder.advertiseCapabilities(req.user, (req.body || {}).capabilities);
    if (result.error) return res.status(400).json(result);
    res.json(result);
});

// Notification preference
router.post('/notify', (req, res) => send(res, service.setNotifyEmail(req.user, !!(req.body || {}).email)));
router.post('/notify/discord', (req, res) => send(res, service.setNotifyDiscord(req.user, !!(req.body || {}).on)));

router.get('/:id', (req, res) => send(res, service.info(req.user, req.params.id, req.query.code)));
router.post('/:id/join', (req, res) => send(res, service.join(req.user, req.params.id, req.body || {})));
router.post('/:id/leave', (req, res) => send(res, service.leave(req.user, req.params.id)));
router.post('/:id/resign', (req, res) => send(res, service.resign(req.user, req.params.id)));
router.post('/:id/cancel', (req, res) => send(res, service.cancel(req.user, req.params.id)));
router.post('/:id/invite', (req, res) => send(res, service.invite(req.user, req.params.id, (req.body || {}).username)));
router.post('/:id/decline', (req, res) => send(res, service.decline(req.user, req.params.id)));

module.exports = router;
