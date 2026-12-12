const express = require('express');
const Ladder = require('../async/ladder');
const { can } = require('../utils/roles');
const { fail } = require('../utils/errors');
const router = express.Router();

// Scope the ladder's permissions to this router so an organizer need not inherit global Admin.
function ladderAccess(user) {
    if (can(user, 'admin.manage')) return 'manage';
    if (can(user, 'admin.view')) return 'read';
    return null;
}

router.use((req, res, next) => {
    const access = req.isAuthenticated() ? ladderAccess(req.user) : null;
    if (!access) return res.status(403).json(fail('admin_only'));
    res.locals.canManageLadder = access === 'manage';
    if (!res.locals.canManageLadder && req.method !== 'GET' && req.method !== 'HEAD') {
        return res.status(403).json(fail('review_admin_read_only'));
    }
    next();
});

router.get('/', async (req, res) => {
    try {
        res.json({
            ...await Ladder.settings(),
            availableEngineVersions: Ladder.availableEngineVersions(),
            canManage: res.locals.canManageLadder,
        });
    } catch (err) {
        console.error('[Ladder]', err);
        res.status(500).json(fail('server_error'));
    }
});

router.get('/status', async (req, res) => {
    res.json(await Ladder.status());
});

router.post('/', async (req, res) => {
    const settings = await Ladder.configure(req.body, req.user.username);
    if (settings.error) return res.status(400).json(settings);
    console.log(`[Ladder] ${req.user.username} (${req.user.role}): ${JSON.stringify(settings)}`);
    res.json(settings);
});

module.exports = router;
