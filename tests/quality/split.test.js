/**
 * Step 6 of the code quality review (security/CODE_QUALITY_REVIEW.md), without a server:
 *
 *   node tests/quality/split.test.js
 *
 *   · CQ-09 seated-player events, the state change and the bot seat each written once in sockets/game.js
 *           and its areas in sockets/live/
 *   · CQ-07 one HTML escape (client/util.js) for every page, loaded first
 *   · CQ-10 one builder for game:start, one emitter each for session:rematch and player:left
 *     (the messages themselves: tests/rematch, tests/spectators, tests/security/continuity)
 *   · CQ-13 one seat literal and one join-code lookup in sessions.js
 *   · CQ-16 one JSON request helper (MPUtil.api) for the map browser and the player profile
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
// a folder: all its files (sockets/live: the areas of sockets/game.js, CQ-09)
const src = f => (fs.statSync(path.join(ROOT, f)).isDirectory()
    ? fs.readdirSync(path.join(ROOT, f)).map(n => src(f + '/' + n)).join('\n')
    : fs.readFileSync(path.join(ROOT, f), 'utf8'));
const live = () => src('sockets/game.js') + '\n' + src('sockets/live');

let failed = 0;
const ok = (cond, name, info) => {
    console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${info ? '  (' + info + ')' : ''}`);
    if (!cond) failed++;
};

// ── CQ-13 ────────────────────────────────────────────────────────────────────
function cq13() {
    const sessions = require('../../sessions');
    const r = sessions.createSession({}, { name: 'Host', clientId: 'cq13-host-aaaa', civ: 'rom' });
    const j = sessions.joinSession(r.joinCode.toLowerCase(), r.password, { name: 'Gast', clientId: 'cq13-guest-bbbb' });
    const S = sessions.getSession(r.sessionId);
    const keys = p => Object.keys(p).sort().join(',');
    ok(j.playerIndex === 1 && keys(S.players[0]) === keys(S.players[1]), 'CQ-13 host and joined seats have the same fields', keys(S.players[1]));
    ok(S.players[0].civ === 'rom' && S.players[1].civ === 'griechenland' && S.players.every(p => p.kind === 'human' && p.connected === false),
        'CQ-13 the seat keeps its values');
    ok(sessions.lobbyByCode(r.joinCode.toLowerCase()) === S && sessions.lobbyByCode(undefined) === null, 'CQ-13 lobbyByCode: any case, none for no code');
    ok(sessions.previewSession(undefined, r.password) === 'Ungültiger Beitrittscode.', 'CQ-13 previewSession without a code');
    sessions.removeSession(r.sessionId);
    ok((src('sessions.js').match(/toUpperCase\(\)/g) || []).length === 1 && (src('sessions.js').match(/kind: 'human'/g) || []).length === 1,
        'CQ-13 one code normalizer, one seat literal');
}

// ── CQ-09 ────────────────────────────────────────────────────────────────────
function cq09() {
    const g = live();
    const count = re => (g.match(re) || []).length;
    // chat:send answers spectators first, so it keeps its own check
    ok(count(/if \(!bound\(\)\) return ack\(\{ error: 'Nicht verbunden\.' \}\)/g) === 1 && count(/onPlayer\('/g) === 13,
        'CQ-09 the bound guard lives in onPlayer');
    // (each count includes the function's own definition)
    ok(count(/checkGameOver\(io, session\)/g) === 2 && count(/afterStateChange\(io, (c\.)?session\)/g) === 7,
        'CQ-09 broadcastState + checkGameOver only in afterStateChange');
    ok(count(/kind === 'bot' \|\| \w+\.kind === 'ki'/g) === 1, 'CQ-09 one bot seat check');
    ok(typeof require('../../sockets/game') === 'function', 'CQ-09 sockets/game.js loads');
}

// ── CQ-07 / CQ-16 ────────────────────────────────────────────────────────────
// client/util.js in a browser-like context: one escape and one JSON request for every page
async function cq16() {
    const vm = require('vm');
    const os = require('os');
    const calls = [];
    const ctx = { window: {}, HC_I18N: { tr: m => 'tr:' + m, t: m => 't:' + m } };
    ctx.fetch = async (url, opts) => { calls.push({ url, opts }); return ctx.reply; };
    vm.createContext(ctx);
    vm.runInContext(src('client/util.js'), ctx);
    const U = ctx.window.MPUtil;
    ok(U.esc(`<a href="x" title='y'>&</a>`) === '&lt;a href=&quot;x&quot; title=&#39;y&#39;&gt;&amp;&lt;/a&gt;' && U.esc(null) === '' && U.esc(0) === '0',
        'CQ-07 MPUtil.esc escapes & < > " \'');
    ctx.reply = { ok: true, json: async () => ({ maps: [1] }) };
    const d = await U.api('/api/maps/x', { method: 'POST', body: { on: true } });
    ok(d.maps[0] === 1 && calls[0].opts.method === 'POST' && calls[0].opts.body === '{"on":true}'
        && calls[0].opts.headers['Content-Type'] === 'application/json', 'CQ-16 MPUtil.api: JSON body, parsed answer');
    await U.api('/api/profile/u');
    ok(calls[1].opts.method === 'GET' && !('body' in calls[1].opts), 'CQ-16 MPUtil.api: GET without a body');
    const err = async (reply, opts) => { ctx.reply = reply; try { await U.api('/x', opts); return null; } catch (e) { return e.message; } };
    ok(await err({ ok: false, json: async () => ({ error: 'Spieler nicht gefunden.' }) }) === 'tr:Spieler nicht gefunden.'
        && await err({ ok: true, json: async () => ({ error: 'Nein.' }) }) === 'tr:Nein.'
        && await err({ ok: false, json: async () => { throw new Error('html'); } }, { error: 'Profil konnte nicht geladen werden.' }) === 't:Profil konnte nicht geladen werden.',
        'CQ-16 MPUtil.api: the server message translated, else the fallback');

    // no escape bodies and JSON wrappers of their own left
    const files = ['mp.js', 'client/account-common.js', 'client/account.html', 'client/admin.html', 'client/challenge.js', 'client/endscreen.js',
        'client/friends.js', 'client/gamestats.js', 'client/maps/maps.js', 'client/pause.js', 'client/presets.js', 'client/profile.js',
        'client/ranking.js', 'client/victory.js'];
    const copies = files.filter(f => /\/&\/g, '&amp;'|'&': '&amp;'/.test(src(f)) || !/= MPUtil\.esc;/.test(src(f)));
    ok(copies.length === 0, 'CQ-07 every page uses MPUtil.esc', copies.join(', '));
    ok(['client/maps/maps.js', 'client/profile.js'].every(f => /MPUtil\.api\(/.test(src(f)) && !/res\.json\(\)/.test(src(f))),
        'CQ-16 maps and profile use MPUtil.api');
    ok(['client/account.html', 'client/admin.html'].every(f => src(f).indexOf('src="util.js"') !== -1 && src(f).indexOf('src="util.js"') < src(f).indexOf('src="i18n.js"')),
        'CQ-07 account and admin load util.js first');

    // inject.js on a fresh game copy and on one patched before util.js existed: util.js before i18n.js and mp.js
    const { execFileSync } = require('child_process');
    for (const old of [false, true]) {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cq16-'));
        fs.mkdirSync(path.join(dir, 'js'));
        fs.writeFileSync(path.join(dir, 'js', 'mp.js'), '');
        const pre = old ? '<script src="/client/i18n.js"></script>\n<script src="js/mp.js"></script>\n' : '';
        fs.writeFileSync(path.join(dir, 'index.html'), `<html><head></head><body>\n${pre}</body></html>`);
        execFileSync(process.execPath, [path.join(ROOT, 'inject.js'), dir], { cwd: ROOT, stdio: 'ignore' });
        const html = fs.readFileSync(path.join(dir, 'index.html'), 'utf8');
        const at = s => html.indexOf(s);
        ok(at('/client/util.js') !== -1 && at('/client/util.js') < at('/client/i18n.js') && at('/client/i18n.js') < at('js/mp.js')
            && html.split('/client/util.js').length === 2, `CQ-07 inject.js loads util.js first (${old ? 'patched before' : 'fresh copy'})`);
        fs.rmSync(dir, { recursive: true, force: true });
    }
}

// ── CQ-10 ────────────────────────────────────────────────────────────────────
function cq10() {
    const g = live();
    const count = re => (g.match(re) || []).length;
    ok(count(/emit\('game:start', \{/g) === 0 && count(/gameStartPayload\(/g) === 5, 'CQ-10 every game:start comes from gameStartPayload');
    ok(count(/emit\('session:rematch'/g) === 2 && count(/emitRematch\(/g) === 3, 'CQ-10 session:rematch only in emitRematch');
    ok(count(/emit\('player:left'/g) === 1 && count(/emitPlayerLeft\(/g) === 5, 'CQ-10 player:left only in emitPlayerLeft');
}

(async () => {
    cq09();
    cq10();
    cq13();
    await cq16();
    console.log(failed ? `\n${failed} FAILED` : '\nall passed');
    process.exit(failed ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
