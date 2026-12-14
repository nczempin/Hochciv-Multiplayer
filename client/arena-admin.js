/**
 * Dedicated Arena management page (/arena-admin, client/arena-admin.html).
 * Accessible to arena-director, admin, superadmin, and (read-only) reviewadmin
 * using the scoped /api/arena-admin endpoints without requiring /api/admin/* access.
 */
document.addEventListener('DOMContentLoaded', async () => {
    HC_I18N.apply(document);
    const currentUser = await ACC.me();
    if (!currentUser) { window.location.href = '/'; return; }
    if (!ACC.canViewArenaAdmin(currentUser)) { window.location.href = '/client/account.html'; return; }

    ACC.drawWho(currentUser);
    if (ACC.isAdmin(currentUser)) {
        document.querySelectorAll('.admin-link').forEach(el => el.hidden = false);
    }
    if (ACC.isReviewAdmin(currentUser)) {
        document.body.classList.add('admin-readonly');
        const note = document.getElementById('arena-readonly-note');
        if (note) note.hidden = false;
    }

    const panel = document.getElementById('admin-ladder-panel');
    if (panel) {
        const ladderAdmin = HC_LADDER_ADMIN.mount(panel, fetch, '/api/arena-admin');
        ladderAdmin.refreshStatus();
        setInterval(() => ladderAdmin.refreshStatus(), 10000);
    }
});
