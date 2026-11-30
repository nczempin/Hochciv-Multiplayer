/**
 * Friends list (F8, utils/friends.js). Login required.
 *
 *   GET    /api/friends              – friends (online, activity), requests in and out, live
 *                                      invitations, suggestions from recent games
 *   POST   /api/friends              – { username } or { id }: send a request (or accept theirs)
 *   POST   /api/friends/:id/accept   – accept the request of account :id
 *   DELETE /api/friends/:id          – decline, withdraw or end the friendship with account :id
 *
 * Live invitations go over Socket.IO ('friends:invite', sockets/friends.js).
 */
const express = require('express');
const rateLimitLib = require('../utils/rateLimit');
const friends = require('../utils/friends');

const router = express.Router();
// per account (players behind one router share an IP), guests by IP
const limit = rateLimitLib.perMinute(60, { keyGenerator: (req, res) => (req.user ? 'u:' + req.user.id : rateLimitLib.ipKeyGenerator(req.ip)) });
router.use(limit);
router.use(require('../utils/auth').requireLogin('Freunde gibt es nur mit Anmeldung.'));

const send = require('../utils/http').sendResult('[Friends API]');

router.get('/', (req, res) => send(res, friends.list(req.user)));
router.post('/', (req, res) => {
    const b = req.body || {};
    send(res, friends.request(req.user, typeof b.id === 'string' ? { id: b.id } : { username: typeof b.username === 'string' ? b.username.slice(0, 40) : '' }));
});
router.post('/:id/accept', (req, res) => send(res, friends.accept(req.user, req.params.id)));
router.delete('/:id', (req, res) => send(res, friends.remove(req.user, req.params.id)));

module.exports = router;
