/**
 * Custom maps ("Meine Karten") and the map browser – see maps/service.js.
 *
 *   GET    /api/maps/code/:code     – a published map by its code (no login needed)
 *   GET    /api/maps/browse         – published maps: ?sort=popular|new|played &only=favorites|mine
 *                                     &q= &players= &page= &limit= (no login needed, except `only`)
 *   POST   /api/maps/browse/:id/pick – a published map to play or keep (counted like a load)
 *   POST   /api/maps/:id/favorite   – { on } mark or unmark a published map as a favorite
 *   POST   /api/maps/:id/report     – { reason } report a published map (utils/reports.js)
 *   GET    /api/maps                – the own maps
 *   POST   /api/maps                – save { map } (same name replaces)
 *   DELETE /api/maps/:id
 *   POST   /api/maps/:id/publish    – gives the map its 6-character code
 *   POST   /api/maps/:id/unpublish
 */
const express = require('express');
const rateLimitLib = require('../utils/rateLimit');
const service = require('../maps/service');
const reports = require('../utils/reports');

const router = express.Router();

const limit = rateLimitLib.perMinute(60);
// the map browser: read-only, a search per typing pause – more than saving and favorites
const browseLimit = rateLimitLib.perMinute(120);
// guessing codes: far fewer tries than normal use needs
const codeLimit = rateLimitLib.perMinute(20, { message: { error: 'Zu viele Code-Abfragen. Bitte warte eine Minute.' } });

const send = require('../utils/http').sendResult('[Maps API]');

router.get('/code/:code', codeLimit, (req, res) =>
    send(res, service.byCode(req.params.code, req.user ? req.user.id : null)));

const viewer = req => (req.isAuthenticated && req.isAuthenticated() ? req.user : null);
router.get('/browse', browseLimit, (req, res) => send(res, service.browse(viewer(req), req.query || {})));
router.post('/browse/:id/pick', browseLimit, (req, res) => send(res, service.pick(viewer(req), req.params.id)));

router.use(require('../utils/auth').requireLogin('Karten im Konto gibt es nur mit Anmeldung.'));
router.use(limit);

router.get('/', (req, res) => send(res, service.list(req.user)));
router.post('/', (req, res) => send(res, service.save(req.user, (req.body || {}).map)));
router.delete('/:id', (req, res) => send(res, service.remove(req.user, req.params.id)));
router.post('/:id/publish', (req, res) => send(res, service.publish(req.user, req.params.id)));
router.post('/:id/unpublish', (req, res) => send(res, service.unpublish(req.user, req.params.id)));
router.post('/:id/favorite', (req, res) => send(res, service.setFavorite(req.user, req.params.id, !!(req.body || {}).on)));
router.post('/:id/report', async (req, res) => send(res, reports.reportMap({
    map: await service.forReport(req.params.id).catch(() => null), reporter: req.user, reason: (req.body || {}).reason,
})));

module.exports = router;
