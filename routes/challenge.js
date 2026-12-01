/**
 * Weekly challenge (F21, utils/challenge.js).
 *
 *   GET  /api/challenge?week=<YYYY-Www>  – the week's setup, leaderboard (top 20), how many play,
 *                                          the weeks that can be played, and – logged in – one's
 *                                          own attempts (public)
 *   POST /api/challenge/start            – { week? }: start an attempt at this week (or a past
 *                                          one); a running attempt is resigned (login)
 *   GET  /api/challenge/compare?week=<YYYY-Www>&game=<match id>
 *                                        – an attempt (without `game`: one's best) next to the
 *                                          week's best, the challenger's empire per round (F26)
 */
const express = require('express');
const rateLimitLib = require('../utils/rateLimit');
const challenge = require('../utils/challenge');

const router = express.Router();
router.use(rateLimitLib.perMinute(60));

const send = require('../utils/http').sendResult('[Challenge API]');
const { fail } = require('../utils/errors');

router.get('/', (req, res) => send(res, challenge.info(req.user || null, typeof req.query.week === 'string' ? req.query.week : null)));
router.get('/compare', (req, res) => send(res, challenge.compare(req.user || null,
    typeof req.query.week === 'string' ? req.query.week : null, typeof req.query.game === 'string' ? req.query.game : null)));
router.post('/start', (req, res) => {
    if (!(req.isAuthenticated && req.isAuthenticated())) return res.status(401).json(fail('challenge_login_needed'));
    const b = req.body || {};
    send(res, challenge.start(req.user, typeof b.week === 'string' ? b.week : null));
});

module.exports = router;
