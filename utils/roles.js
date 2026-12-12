/**
 * Roles and what they may do – the one place that knows it (CQ-04 of the code quality review).
 * Code asks for a capability, never for a role name:
 *
 *   admin.view          the admin area, Grafana, the ladder (read)    admin, superadmin, reviewadmin
 *   admin.manage        change things there, moderate maps, any number of bots    admin, superadmin
 *   admin.super         privileged accounts, superadmin routes, Grafana 'Admin'          superadmin
 *   admin.personalData  unmasked e-mails, other users' second factors          admin, superadmin
 *   bots.create         own bots (bot accounts never – utils/bots.js)  botcreator, admin, superadmin
 *   ladder.manage       manage arena / ladder settings                 arena-director, admin, superadmin
 *
 * The review admin (admin.view without admin.manage) sees everything and changes nothing.
 * The client gets the list in /api/auth/me (utils/auth.js userJson) to hide buttons only – the
 * server checks every request itself.
 */
const { fail } = require('./errors');

const ROLES = ['user', 'botcreator', 'arena-director', 'reviewadmin', 'admin', 'superadmin'];

const CAPABILITIES = {
    'admin.view': ['admin', 'superadmin', 'reviewadmin'],
    'admin.manage': ['admin', 'superadmin'],
    'admin.super': ['superadmin'],
    'admin.personalData': ['admin', 'superadmin'],
    'bots.create': ['botcreator', 'admin', 'superadmin'],
    'ladder.manage': ['arena-director', 'admin', 'superadmin'],
};

/** May a user with `role` do `cap`? (Unknown capabilities: never.) */
const roleCan = (role, cap) => !!CAPABILITIES[cap] && CAPABILITIES[cap].includes(role);

/** May `user` do `cap`? */
const can = (user, cap) => !!user && roleCan(user.role, cap);

/** Sees the admin area but changes nothing (the review admin). */
const readOnlyAdmin = user => can(user, 'admin.view') && !can(user, 'admin.manage');

/** All capabilities of `user`, for the client. */
const capabilitiesOf = user => Object.keys(CAPABILITIES).filter(cap => can(user, cap));

/** Middleware: only logged-in users with `cap` pass, everyone else gets 403 with the error of `code`. */
function requireCapability(cap, code) {
    return (req, res, next) => {
        if (req.isAuthenticated && req.isAuthenticated() && can(req.user, cap)) return next();
        res.status(403).json(fail(code));
    };
}

module.exports = { ROLES, CAPABILITIES, roleCan, can, readOnlyAdmin, capabilitiesOf, requireCapability };
