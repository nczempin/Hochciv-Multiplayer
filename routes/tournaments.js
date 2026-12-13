/**
 * REST endpoints for repeating live round-robin bot tournaments (#17).
 *
 * Public read endpoints:
 *   GET  /api/tournaments                  – list recent/archived tournaments (?limit=5&offset=0)
 *   GET  /api/tournaments/active           – current schedule status & active tournament summary
 *   GET  /api/tournaments/:id              – full tournament (fixtures with watch/replay links, standings, cross-table)
 *   GET  /api/tournaments/:id/standings    – standings ranked by points + Sonneborn–Berger
 *   GET  /api/tournaments/:id/cross-table  – head-to-head cross-table matrix
 *   GET  /api/tournaments/:id/fixtures     – fixtures with live watch codes and replay links
 *
 * Bot endpoint:
 *   GET  /api/tournaments/opt-in           – returns { optedIn } for the authenticated bot account
 *
 * Organizer endpoints (admin, superadmin, tournamentdirector; reviewadmin read-only):
 *   GET  /api/tournaments/schedule         – schedule status & configuration (incl. kiOpponents)
 *   POST /api/tournaments/schedule         – start, save, or drain the repeating schedule (incl. kiOpponents)
 *   POST /api/tournaments/nations-league   – create & start an unranked nations league (#26)
 *   POST /api/tournaments/:id/resume       – resume an unfinished nations league with profile check (#26)
 */
const express = require('express');
const T = require('../utils/tournaments');
const scheduler = require('../utils/tournament-scheduler');

const router = express.Router();

function requireOrganizer(req, res, next) {
    const access = req.isAuthenticated && req.isAuthenticated() ? T.organizerAccess(req.user) : null;
    if (!access) return res.status(403).json({ error: 'Nur für Administratoren' });
    res.locals.canManageTournaments = access === 'manage';
    if (!res.locals.canManageTournaments && req.method !== 'GET' && req.method !== 'HEAD') {
        return res.status(403).json({ error: 'Nur Lesezugriff: Als Review-Admin kannst du nichts ändern.' });
    }
    next();
}

router.get('/opt-in', (req, res) => {
    if (!req.user || req.user.accountType !== 'bot') {
        return res.status(403).json({ error: 'Nur für Spieler-Bots.' });
    }
    res.json({ optedIn: Boolean(req.user.arenaOptIn) });
});

router.get('/schedule', requireOrganizer, async (_req, res) => {
    try {
        const s = await scheduler.status();
        res.json({ ...s, canManage: res.locals.canManageTournaments });
    } catch (err) {
        console.error('[Tournaments] GET /schedule', err);
        res.status(500).json({ error: 'Serverfehler' });
    }
});

router.post('/schedule', requireOrganizer, async (req, res) => {
    const validated = T.validateScheduleRequest(req.body);
    if (!validated.ok) return res.status(400).json({ error: validated.error });
    if (validated.options && req.body && req.body.kiOpponents !== undefined) {
        const kiCheck = T.validateKiOpponents(req.body.kiOpponents);
        if (!kiCheck.ok) return res.status(400).json({ error: kiCheck.error });
        validated.options.kiOpponents = kiCheck.value;
    }
    try {
        await scheduler.configure(validated.action, validated.options, req.user.username);
        const s = await scheduler.status();
        console.log(`[Tournaments] ${req.user.username} (${req.user.role}): ${validated.action}`);
        res.json({ ...s, canManage: true });
    } catch (err) {
        console.error('[Tournaments] POST /schedule', err);
        res.status(500).json({ error: 'Serverfehler' });
    }
});

router.post('/nations-league', requireOrganizer, async (req, res) => {
    try {
        const result = await scheduler.createNationsLeague(req.body, req.user.username);
        if (!result.ok) {
            return res.status(result.status || 400).json({ error: result.error });
        }
        console.log(`[Tournaments] ${req.user.username} (${req.user.role}): created nations league ${result.event.id}`);
        const event = await scheduler.getEvent(result.event.id);
        res.status(201).json(event || result.event);
    } catch (err) {
        console.error('[Tournaments] POST /nations-league', err);
        res.status(500).json({ error: 'Serverfehler' });
    }
});

router.post('/:id/resume', requireOrganizer, async (req, res) => {
    try {
        const botProfile = req.body && typeof req.body === 'object' ? req.body.botProfile : undefined;
        const result = await scheduler.resumeNationsLeague(req.params.id, botProfile, req.user.username);
        if (!result.ok) {
            return res.status(result.status || 400).json({ error: result.error });
        }
        console.log(`[Tournaments] ${req.user.username} (${req.user.role}): resumed nations league ${result.event.id}`);
        const event = await scheduler.getEvent(result.event.id);
        res.json(event || result.event);
    } catch (err) {
        console.error('[Tournaments] POST /:id/resume', err);
        res.status(500).json({ error: 'Serverfehler' });
    }
});

router.get('/active', async (_req, res) => {
    try {
        const s = await scheduler.status();
        res.json({ enabled: s.enabled, waiting: s.waiting, active: s.active });
    } catch (err) {
        console.error('[Tournaments] GET /active', err);
        res.status(500).json({ error: 'Serverfehler' });
    }
});

router.get('/', async (req, res) => {
    try {
        const result = await scheduler.listEvents({
            limit: req.query.limit,
            offset: req.query.offset,
        });
        res.json(result);
    } catch (err) {
        console.error('[Tournaments] GET /', err);
        res.status(500).json({ error: 'Serverfehler' });
    }
});

router.get('/:id', async (req, res) => {
    try {
        const event = await scheduler.getEvent(req.params.id);
        if (!event) return res.status(404).json({ error: 'Turnier nicht gefunden.' });
        res.json(event);
    } catch (err) {
        console.error('[Tournaments] GET /:id', err);
        res.status(500).json({ error: 'Serverfehler' });
    }
});

router.get('/:id/standings', async (req, res) => {
    try {
        const event = await scheduler.getEvent(req.params.id);
        if (!event) return res.status(404).json({ error: 'Turnier nicht gefunden.' });
        res.json({ id: event.id, name: event.name, standings: event.standings });
    } catch (err) {
        console.error('[Tournaments] GET /:id/standings', err);
        res.status(500).json({ error: 'Serverfehler' });
    }
});

router.get('/:id/cross-table', async (req, res) => {
    try {
        const event = await scheduler.getEvent(req.params.id);
        if (!event) return res.status(404).json({ error: 'Turnier nicht gefunden.' });
        res.json({ id: event.id, name: event.name, crossTable: event.crossTable });
    } catch (err) {
        console.error('[Tournaments] GET /:id/cross-table', err);
        res.status(500).json({ error: 'Serverfehler' });
    }
});

router.get('/:id/fixtures', async (req, res) => {
    try {
        const event = await scheduler.getEvent(req.params.id);
        if (!event) return res.status(404).json({ error: 'Turnier nicht gefunden.' });
        res.json({ id: event.id, name: event.name, fixtures: event.fixtures });
    } catch (err) {
        console.error('[Tournaments] GET /:id/fixtures', err);
        res.status(500).json({ error: 'Serverfehler' });
    }
});

module.exports = router;
