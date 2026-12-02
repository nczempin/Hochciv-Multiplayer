/**
 * Roles and capabilities of the code quality review (security/CODE_QUALITY_REVIEW.md, CQ-04):
 *
 *   node tests/quality/roles.test.js
 *
 *   · utils/roles.js gives every role exactly the rights the scattered role lists gave it before
 *     (admin area, managing, superadmin, personal data, bots, the bot limit)
 *   · the admin middleware answers 403 with its German message
 */
const roles = require('../../utils/roles');
const Bots = require('../../utils/bots');

let failed = 0;
const ok = (cond, name, info) => {
    console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${info ? '  (' + info + ')' : ''}`);
    if (!cond) failed++;
};

// what the role lists said before (routes/admin.js, utils/grafana.js, utils/bots.js, routes/bots.js,
// routes/ladder-admin.js, maps/service.js, client/account-common.js, mp.js)
const BEFORE = {
    'admin.view': r => ['admin', 'superadmin', 'reviewadmin'].includes(r),
    'admin.manage': r => r === 'admin' || r === 'superadmin',
    'admin.super': r => r === 'superadmin',
    'admin.personalData': r => ['admin', 'superadmin', 'reviewadmin'].includes(r) && r !== 'reviewadmin',
    'bots.create': r => ['botcreator', 'admin', 'superadmin'].includes(r),
};
for (const role of [...roles.ROLES, 'unknown', undefined]) {
    for (const [cap, before] of Object.entries(BEFORE)) {
        ok(roles.can({ role }, cap) === before(role), `CQ-04 ${role} ${cap}: ${before(role)}`);
    }
    ok(roles.readOnlyAdmin({ role }) === (role === 'reviewadmin'), `CQ-04 ${role} read-only admin: ${role === 'reviewadmin'}`);
}
ok(!roles.can(null, 'admin.view') && !roles.can({ role: 'superadmin' }, 'nope'), 'CQ-04 no user, unknown capability → no');
ok(JSON.stringify(roles.capabilitiesOf({ role: 'reviewadmin' })) === '["admin.view"]', 'CQ-04 the list of the review admin for the client');

// bots: creating and the limit as before
ok(Bots.canCreateBots({ role: 'botcreator' }) && !Bots.canCreateBots({ role: 'admin', accountType: 'bot' }) && !Bots.canCreateBots({ role: 'reviewadmin' }),
    'CQ-04 bot creators and admins create bots, bot accounts and review admins not');
ok(Bots.botLimitOf({ role: 'admin' }) === Infinity && Bots.botLimitOf({ role: 'botcreator', botLimit: 3 }) === 3 && Bots.botLimitOf({ role: 'user' }) === 0,
    'CQ-04 bot limit: admins unlimited, creators their own, users none');

// the middleware
{
    const mw = roles.requireCapability('admin.view', 'admin_only');
    const run = user => {
        let out = null;
        const res = { status: s => ({ json: b => { out = [s, b]; } }) };
        mw({ isAuthenticated: () => !!user, user }, res, () => { out = 'next'; });
        return out;
    };
    ok(run({ role: 'reviewadmin' }) === 'next', 'CQ-04 requireCapability lets the review admin in');
    const r = run({ role: 'botcreator' });
    ok(r[0] === 403 && r[1].code === 'admin_only' && r[1].error === 'Nur für Administratoren', 'CQ-04 requireCapability: 403 with the error of the code');
    ok(run(null)[0] === 403, 'CQ-04 requireCapability: not logged in → 403');
}

console.log(failed ? `\n${failed} FAILED` : '\nall passed');
process.exit(failed ? 1 : 0);
