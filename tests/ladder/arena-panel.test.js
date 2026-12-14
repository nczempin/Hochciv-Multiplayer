/**
 * Tests for the standalone Arena management panel moved out of admin.html (issue #28).
 *
 * Runs without a running server or database:
 *
 *   node tests/ladder/arena-panel.test.js
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.resolve(__dirname, '../..');

let failed = 0;
const ok = (cond, name, info) => {
    console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${info ? '  (' + info + ')' : ''}`);
    if (!cond) failed++;
};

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

function makeFakeElement(initial = {}) {
    const classes = new Set();
    const listeners = {};
    return {
        hidden: false,
        disabled: false,
        checked: false,
        value: '',
        valueAsNumber: 0,
        textContent: '',
        dataset: {},
        ...initial,
        classList: {
            add: c => classes.add(c),
            remove: c => classes.delete(c),
            toggle: (c, force) => {
                if (force === undefined) {
                    if (classes.has(c)) classes.delete(c); else classes.add(c);
                } else if (force) classes.add(c);
                else classes.delete(c);
            },
            contains: c => classes.has(c),
        },
        addEventListener: (ev, fn) => {
            if (!listeners[ev]) listeners[ev] = [];
            listeners[ev].push(fn);
        },
        dispatch: async (ev, eventObj = {}) => {
            for (const fn of (listeners[ev] || [])) await fn(eventObj);
        },
    };
}

async function main() {
    // 1. server.js mounts /api/arena-admin and /arena-admin independently of /api/admin
    const serverSrc = fs.readFileSync(path.join(ROOT, 'server.js'), 'utf8');
    ok(serverSrc.includes("app.use('/api/arena-admin', require('./routes/ladder-admin'))"),
        'server.js mounts /api/arena-admin directly');
    ok(serverSrc.includes("app.get('/arena-admin',"),
        'server.js serves /arena-admin page route');

    // 2. routes/ladder-admin.js permissions & exported ladderAccess
    const ladderPath = require.resolve(path.join(ROOT, 'async/ladder.js'));
    const origLadder = require.cache[ladderPath];
    require.cache[ladderPath] = {
        id: ladderPath,
        filename: ladderPath,
        loaded: true,
        exports: {
            settings: async () => ({
                enabled: true,
                turnDays: 3,
                avoidRematches: true,
                sameOwnerRanked: false,
                pairingIntervalSeconds: 30,
                placement: 'leaderboard',
                recentGamesLimit: 10,
            }),
            status: async () => ({ optedIn: 2, available: 2, activeGames: 1, lastCheckAt: null }),
            configure: async (body, by) => ({ ...body, updatedBy: by }),
        },
    };

    try {
        const router = require(path.join(ROOT, 'routes/ladder-admin.js'));
        ok(typeof router.ladderAccess === 'function', 'routes/ladder-admin.js exports ladderAccess');
        ok(router.ladderAccess({ role: 'arena-director' }) === 'manage', 'ladderAccess(arena-director) === manage');
        ok(router.ladderAccess({ role: 'admin' }) === 'manage', 'ladderAccess(admin) === manage');
        ok(router.ladderAccess({ role: 'superadmin' }) === 'manage', 'ladderAccess(superadmin) === manage');
        ok(router.ladderAccess({ role: 'reviewadmin' }) === 'read', 'ladderAccess(reviewadmin) === read');
        ok(router.ladderAccess({ role: 'user' }) === null, 'ladderAccess(user) === null');
        ok(router.ladderAccess({ role: 'botcreator' }) === null, 'ladderAccess(botcreator) === null');

        const dirGet = await runRouter(router, { method: 'GET', url: '/', user: { role: 'arena-director', username: 'dir' } });
        const dirPost = await runRouter(router, { method: 'POST', url: '/', body: { enabled: false }, user: { role: 'arena-director', username: 'dir' } });
        ok(dirGet.statusCode === 200 && dirGet.jsonBody.canManage === true && dirPost.statusCode === 200,
            'arena-director can GET and POST via standalone router');

        const revGet = await runRouter(router, { method: 'GET', url: '/', user: { role: 'reviewadmin', username: 'rev' } });
        const revPost = await runRouter(router, { method: 'POST', url: '/', body: { enabled: false }, user: { role: 'reviewadmin', username: 'rev' } });
        ok(revGet.statusCode === 200 && revGet.jsonBody.canManage === false && revPost.statusCode === 403,
            'reviewadmin is read-only on standalone router');

        const userGet = await runRouter(router, { method: 'GET', url: '/', user: { role: 'user', username: 'u' } });
        ok(userGet.statusCode === 403, 'regular user denied on standalone router');
    } finally {
        if (origLadder) require.cache[ladderPath] = origLadder;
        else delete require.cache[ladderPath];
    }

    // 3. client/ladder-admin.js uses /api/arena-admin and renders/locks/submits cleanly
    const ladderClientSrc = fs.readFileSync(path.join(ROOT, 'client/ladder-admin.js'), 'utf8');
    ok(ladderClientSrc.includes("'/api/arena-admin'") && !ladderClientSrc.includes('/api/admin/'),
        'client/ladder-admin.js defaults to /api/arena-admin without /api/admin/');

    async function testMount(canManage) {
        const fields = {
            enabled: makeFakeElement({ checked: false }),
            turnDays: makeFakeElement({ value: '1' }),
            avoidRematches: makeFakeElement({ checked: false }),
            sameOwnerRanked: makeFakeElement({ checked: false }),
            pairingIntervalSeconds: makeFakeElement({ value: '15', valueAsNumber: 15 }),
            placement: makeFakeElement({ value: 'leaderboard' }),
            recentGamesLimit: makeFakeElement({ value: '5', valueAsNumber: 5 }),
        };
        const fieldList = Object.values(fields);
        const saveBtn = makeFakeElement();
        const form = makeFakeElement({
            elements: Object.assign(fieldList, fields),
            querySelector: sel => sel === 'button[type="submit"]' ? saveBtn : null,
        });
        const elements = {
            '#admin-ladder-form': form,
            '#admin-ladder-status': makeFakeElement(),
            '#admin-ladder-summary': makeFakeElement(),
            '#admin-ladder-pending': makeFakeElement({ hidden: true }),
            '#admin-ladder-msg': makeFakeElement({ hidden: true }),
        };
        const panel = { querySelector: sel => elements[sel] || null };

        const calls = [];
        const request = async (url, opts = {}) => {
            calls.push({ url, method: opts.method || 'GET', body: opts.body });
            if (url.endsWith('/status')) {
                return { ok: true, json: async () => ({ optedIn: 3, available: 2, activeGames: 1, lastCheckAt: null }) };
            }
            if ((opts.method || 'GET') === 'POST') {
                const parsed = JSON.parse(opts.body);
                return { ok: true, json: async () => ({ ...parsed, canManage }) };
            }
            return {
                ok: true,
                json: async () => ({
                    enabled: true,
                    turnDays: 3,
                    avoidRematches: true,
                    sameOwnerRanked: false,
                    pairingIntervalSeconds: 20,
                    placement: 'main-menu',
                    recentGamesLimit: 12,
                    canManage,
                }),
            };
        };

        const sandbox = {
            window: { addEventListener() {}, removeEventListener() {} },
            HC_I18N: { t: (s, ...a) => a.length ? s.replace(/%s/g, () => a.shift()) : s, tr: s => s, locale: () => 'en' },
            fetch: request,
        };
        vm.runInNewContext(ladderClientSrc, sandbox);
        const handle = sandbox.window.HC_LADDER_ADMIN.mount(panel, request);
        // Allow loadSettings microtasks to settle
        await new Promise(r => setImmediate(r));
        await handle.refreshStatus();

        return { fields, elements, calls, form };
    }

    const manageMount = await testMount(true);
    ok(manageMount.calls.some(c => c.url === '/api/arena-admin') && manageMount.calls.every(c => !c.url.startsWith('/api/admin/')),
        'HC_LADDER_ADMIN.mount calls /api/arena-admin and never /api/admin/*');
    ok(manageMount.fields.enabled.checked === true && manageMount.fields.placement.value === 'main-menu'
        && manageMount.fields.pairingIntervalSeconds.value === 20,
        'HC_LADDER_ADMIN.mount populates loaded settings into form fields');
    ok(manageMount.fields.enabled.disabled === false,
        'HC_LADDER_ADMIN.mount unlocks fields when canManage=true');
    ok(manageMount.elements['#admin-ladder-summary'].textContent.includes('3')
        && manageMount.elements['#admin-ladder-summary'].textContent.includes('2'),
        'HC_LADDER_ADMIN.mount renders status summary');

    await manageMount.form.dispatch('submit', { preventDefault() {} });
    const postCall = manageMount.calls.find(c => c.method === 'POST');
    ok(Boolean(postCall) && postCall.url === '/api/arena-admin',
        'HC_LADDER_ADMIN.mount submits updates to /api/arena-admin');

    const readOnlyMount = await testMount(false);
    ok(readOnlyMount.fields.enabled.disabled === true && readOnlyMount.fields.turnDays.disabled === true,
        'HC_LADDER_ADMIN.mount locks all fields when canManage=false');

    // 4. admin.html and admin.js no longer embed the ladder panel
    const adminHtml = fs.readFileSync(path.join(ROOT, 'client/admin.html'), 'utf8');
    const adminJs = fs.readFileSync(path.join(ROOT, 'client/admin.js'), 'utf8');
    ok(!adminHtml.includes('id="admin-ladder-form"') && !adminHtml.includes('id="admin-ladder-panel"')
        && !adminHtml.includes('src="ladder-admin.js"'),
        'client/admin.html removes embedded ladder form and script');
    ok(adminHtml.includes('href="/client/arena-admin.html"'),
        'client/admin.html links to /client/arena-admin.html');
    ok(!adminJs.includes('HC_LADDER_ADMIN'),
        'client/admin.js no longer mounts HC_LADDER_ADMIN');

    // 5. arena-admin.html & arena-admin.js exist and wire the panel
    const arenaHtml = fs.readFileSync(path.join(ROOT, 'client/arena-admin.html'), 'utf8');
    const arenaJs = fs.readFileSync(path.join(ROOT, 'client/arena-admin.js'), 'utf8');
    ok(arenaHtml.includes('id="admin-ladder-panel"') && arenaHtml.includes('id="admin-ladder-form"')
        && arenaHtml.includes('src="/client/ladder-admin.js"') && arenaHtml.includes('src="/client/arena-admin.js"'),
        'client/arena-admin.html embeds the ladder panel and loads scripts');
    ok(arenaJs.includes("ACC.canViewArenaAdmin(currentUser)") && arenaJs.includes("'/api/arena-admin'"),
        'client/arena-admin.js checks canViewArenaAdmin and mounts with /api/arena-admin');

    // 6. account-common.js helpers
    const { capabilitiesOf } = require(path.join(ROOT, 'utils/roles'));
    const accCommonSrc = fs.readFileSync(path.join(ROOT, 'client/account-common.js'), 'utf8');
    const accSandbox = {
        window: { self: 1, top: 1 },
        document: { addEventListener() {} },
        MPUtil: { esc: s => String(s ?? '') },
        fetch: async () => ({ ok: false }),
    };
    vm.runInNewContext(accCommonSrc + '\nthis.ACC = ACC;', accSandbox);
    const { ACC } = accSandbox;
    const userFor = role => ({ role, capabilities: capabilitiesOf({ role }) });
    for (const role of ['arena-director', 'admin', 'superadmin']) {
        ok(ACC.canViewArenaAdmin(userFor(role)) && ACC.canManageArena(userFor(role)),
            `ACC grants view & manage to ${role}`);
    }
    ok(ACC.canViewArenaAdmin(userFor('reviewadmin')) && !ACC.canManageArena(userFor('reviewadmin')),
        'ACC grants view-only to reviewadmin');
    for (const role of ['user', 'botcreator']) {
        ok(!ACC.canViewArenaAdmin(userFor(role)) && !ACC.canManageArena(userFor(role)),
            `ACC denies ${role}`);
    }

    // 7. account.html/js and ranking.js link to arena-admin.html
    const accountHtml = fs.readFileSync(path.join(ROOT, 'client/account.html'), 'utf8');
    const accountJs = fs.readFileSync(path.join(ROOT, 'client/account.js'), 'utf8');
    const rankingJs = fs.readFileSync(path.join(ROOT, 'client/ranking.js'), 'utf8');
    ok(accountHtml.includes('arena-admin.html') && accountJs.includes('ACC.canViewArenaAdmin'),
        'account page links to arena-admin.html for authorized roles');
    ok(rankingJs.includes('/client/arena-admin.html') && rankingJs.includes('arena-director'),
        'ranking/Arena UI links to /client/arena-admin.html for authorized roles');

    // 8. i18n.js has EN translations for new DE strings
    const i18nSrc = fs.readFileSync(path.join(ROOT, 'client/i18n.js'), 'utf8');
    const requiredKeys = [
        'Arena-Verwaltung',
        'Arena-Verwaltung öffnen ›',
        'Einstellungen und Status der Bot-Arena für Rundenspiele.',
        'Einstellungen, Status und Steuerung der Arena befinden sich jetzt in der eigenen Arena-Verwaltung.',
        'Review-Admin: Du siehst die Arena-Einstellungen, kannst aber nichts ändern.',
    ];
    for (const key of requiredKeys) {
        ok(i18nSrc.includes(`'${key}':`), `client/i18n.js translates "${key}"`);
    }

    if (failed) {
        console.error(`\n${failed} assertion(s) failed`);
        process.exit(1);
    }
    console.log('\nAll arena-panel assertions passed');
}

main().catch(err => {
    console.error(err);
    process.exit(1);
});
