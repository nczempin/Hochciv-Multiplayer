/**
 * Role permission checks for 'arena-director' (issue #27).
 *
 * Runs without a running server or database:
 *
 *   node tests/ladder/arena-director.test.js
 *
 * Covered:
 * - routes/ladder-admin.js grants manage access to 'arena-director', 'admin' and 'superadmin',
 *   keeps 'reviewadmin' read-only, and denies 'user', 'botcreator' and unauthenticated requests.
 * - routes/admin.js includes 'arena-director' in ROLES, does NOT include it in isPrivileged or
 *   isAdmin (so arena-director cannot access general /api/admin/* endpoints).
 * - utils/bots.js does NOT grant bot-creator privileges to 'arena-director'.
 * - client/admin.js and client/i18n.js expose the role selector label.
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '../..');

let failed = 0;
const ok = (cond, name, info) => {
    console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${info ? '  (' + info + ')' : ''}`);
    if (!cond) failed++;
};

/** Run an Express router through a single synthetic request without binding a port. */
function runRouter(router, { method = 'GET', url = '/', body = {}, user = null, authenticated = !!user }) {
    return new Promise((resolve, reject) => {
        const req = {
            method,
            url,
            originalUrl: url,
            path: url.split('?')[0],
            body,
            user,
            isAuthenticated: () => authenticated,
            headers: {},
        };
        const res = {
            statusCode: 200,
            locals: {},
            jsonBody: undefined,
            status(code) { this.statusCode = code; return this; },
            json(payload) { this.jsonBody = payload; resolve(this); return this; },
            end() { resolve(this); return this; },
        };
        router.handle(req, res, err => {
            if (err) reject(err);
            else resolve(res);
        });
    });
}

async function main() {
    // Stub async/ladder so routes/ladder-admin.js loads without DB/engine side effects
    const ladderPath = require.resolve(path.join(ROOT, 'async/ladder.js'));
    const origLadder = require.cache[ladderPath];
    require.cache[ladderPath] = {
        id: ladderPath,
        filename: ladderPath,
        loaded: true,
        exports: {
            settings: async () => ({ enabled: false }),
            status: async () => ({ running: 0 }),
            configure: async (body, by) => ({ ...body, updatedBy: by }),
        },
    };

    try {
        const ladderRouter = require(path.join(ROOT, 'routes/ladder-admin.js'));

        // Manage roles: arena-director, admin, superadmin
        for (const role of ['arena-director', 'admin', 'superadmin']) {
            const getRes = await runRouter(ladderRouter, { method: 'GET', url: '/', user: { role, username: role } });
            ok(getRes.statusCode === 200 && getRes.jsonBody.canManage === true,
                `${role} can GET /ladder with canManage=true`, `status=${getRes.statusCode}`);
            const statusRes = await runRouter(ladderRouter, { method: 'GET', url: '/status', user: { role, username: role } });
            ok(statusRes.statusCode === 200, `${role} can GET /ladder/status`, `status=${statusRes.statusCode}`);
            const postRes = await runRouter(ladderRouter, {
                method: 'POST', url: '/', body: { enabled: true }, user: { role, username: role },
            });
            ok(postRes.statusCode === 200 && postRes.jsonBody.updatedBy === role,
                `${role} can POST /ladder`, `status=${postRes.statusCode}`);
        }

        // Read-only role: reviewadmin
        const revGet = await runRouter(ladderRouter, { method: 'GET', url: '/', user: { role: 'reviewadmin', username: 'rev' } });
        ok(revGet.statusCode === 200 && revGet.jsonBody.canManage === false,
            'reviewadmin can GET /ladder with canManage=false', `status=${revGet.statusCode}`);
        const revPost = await runRouter(ladderRouter, {
            method: 'POST', url: '/', body: { enabled: true }, user: { role: 'reviewadmin', username: 'rev' },
        });
        ok(revPost.statusCode === 403, 'reviewadmin is refused POST /ladder with 403', `status=${revPost.statusCode}`);

        // Denied roles and unauthenticated
        for (const role of ['user', 'botcreator']) {
            const getRes = await runRouter(ladderRouter, { method: 'GET', url: '/', user: { role, username: role } });
            const postRes = await runRouter(ladderRouter, { method: 'POST', url: '/', body: {}, user: { role, username: role } });
            ok(getRes.statusCode === 403 && postRes.statusCode === 403,
                `${role} is refused GET and POST /ladder with 403`, `${getRes.statusCode}/${postRes.statusCode}`);
        }
        const anonGet = await runRouter(ladderRouter, { method: 'GET', url: '/', authenticated: false });
        ok(anonGet.statusCode === 403, 'unauthenticated user is refused GET /ladder with 403', `status=${anonGet.statusCode}`);
    } finally {
        if (origLadder) require.cache[ladderPath] = origLadder;
        else delete require.cache[ladderPath];
    }

    // routes/admin.js role definitions & isolation
    const adminSrc = fs.readFileSync(path.join(ROOT, 'routes/admin.js'), 'utf8');
    const rolesMatch = adminSrc.match(/const ROLES = \[([^\]]+)\];/);
    ok(rolesMatch && rolesMatch[1].includes("'arena-director'"),
        'routes/admin.js ROLES includes arena-director');

    const privMatch = adminSrc.match(/const isPrivileged = ([^\n;]+);/);
    ok(privMatch && !privMatch[1].includes('arena-director'),
        'routes/admin.js isPrivileged does not include arena-director');

    const isAdminMatch = adminSrc.match(/function isAdmin[\s\S]*?\[([^\]]+)\]\.includes\(req\.user\.role\)/);
    ok(isAdminMatch && !isAdminMatch[1].includes('arena-director'),
        'routes/admin.js isAdmin excludes arena-director');

    const mountIdx = adminSrc.indexOf("router.use('/ladder', require('./ladder-admin'))");
    const guardIdx = adminSrc.indexOf('router.use(isAdmin)');
    ok(mountIdx !== -1 && guardIdx !== -1 && mountIdx < guardIdx,
        'routes/admin.js mounts /ladder before isAdmin guard');

    // utils/bots.js does not grant bot creation to arena-director
    const Bots = require(path.join(ROOT, 'utils/bots.js'));
    ok(!Bots.BOT_CREATOR_ROLES.includes('arena-director') && !Bots.canCreateBots({ role: 'arena-director', accountType: 'human' }),
        'utils/bots.js does not grant bot-creator rights to arena-director');

    // client/admin.js & client/i18n.js & models/User.js
    const clientAdminSrc = fs.readFileSync(path.join(ROOT, 'client/admin.js'), 'utf8');
    ok(clientAdminSrc.includes("'arena-director': tx('Arena-Director')")
        && clientAdminSrc.includes('<option value="arena-director"'),
        'client/admin.js exposes arena-director in ROLE_NAMES and role selector');

    const i18nSrc = fs.readFileSync(path.join(ROOT, 'client/i18n.js'), 'utf8');
    ok(i18nSrc.includes("'Arena-Director': 'Arena director'"),
        'client/i18n.js provides English label for Arena-Director');

    const userModelSrc = fs.readFileSync(path.join(ROOT, 'models/User.js'), 'utf8');
    ok(userModelSrc.includes("'arena-director'"),
        'models/User.js documents arena-director role');

    if (failed) {
        console.error(`\n${failed} assertion(s) failed`);
        process.exit(1);
    }
    console.log('\nAll arena-director assertions passed');
}

main().catch(err => {
    console.error(err);
    process.exit(1);
});
