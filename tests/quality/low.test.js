/**
 * Step 7 of the code quality review (security/CODE_QUALITY_REVIEW.md), without a server:
 *
 *   node tests/quality/low.test.js
 *
 *   · CQ-22 the host's settings are checked once (sessions.cleanHostConfig), the payload is not
 *     changed, lobby:config sends one player update
 *   · CQ-24 section headers sit above their code, no stacked JSDoc blocks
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

// ── CQ-22 ────────────────────────────────────────────────────────────────────
function cq22() {
    const sessions = require('../../sessions');
    const raw = { playerCount: 12, kiCount: -1, civMode: 'draft', turnOrder: 'nope', turnTime: 61, playerBots: 'yes',
        playerBotLimit: 'x', isPublic: 1, hexTiles: true, expCivs: 'x', seed: 5 };
    const copy = JSON.stringify(raw);
    const c = sessions.cleanHostConfig(raw);
    ok(JSON.stringify(raw) === copy, 'CQ-22 cleanHostConfig leaves the payload as it came');
    ok(c.playerCount === 8 && c.kiCount === 0 && c.turnTime === 0 && c.playerBots === false && c.playerBotLimit === null
        && c.isPublic === false && c.hexTiles === true && c.expCivs === false && !('turnOrder' in c) && !('seed' in c),
        'CQ-22 values clamped and switched to booleans', JSON.stringify(c));
    const d = sessions.cleanHostConfig({ randomCivs: 1, turnTime: 120, playerCount: 2.5 });
    ok(d.randomCivs === true && d.civMode === 'random' && d.turnTime === 120 && d.playerCount === undefined,
        'CQ-22 randomCivs sets the nation mode, whole numbers only', JSON.stringify(d));
    const e = sessions.cleanHostConfig({ civMode: 'nope' });
    ok(!('civMode' in e) && !('randomCivs' in e), 'CQ-22 an unknown nation mode is dropped');

    const r = sessions.createSession({ mapKey: '0' }, { name: 'Host', clientId: 'cq22-host-aaaa' });
    const payload = { kiCount: 9, turnTime: 300 };
    const cfg = sessions.updateConfig(r.sessionId, payload);
    ok(cfg.kiCount === 7 && cfg.turnTime === 300 && payload.kiCount === 9, 'CQ-22 updateConfig stores the checked copy');
    sessions.removeSession(r.sessionId);

    const g = live();
    const handler = g.slice(g.indexOf("'lobby:config'"), g.indexOf("'lobby:player:update'"));
    ok(!/newConfig\.\w+ = /.test(handler) && (handler.match(/emit\('lobby:player:updated'/g) || []).length === 1,
        'CQ-22 lobby:config writes nothing into the payload and emits one player update');
}

// ── CQ-24 ────────────────────────────────────────────────────────────────────
function cq24() {
    const files = ['sessions.js', 'sockets/game.js', ...fs.readdirSync(path.join(ROOT, 'sockets/live')).map(f => 'sockets/live/' + f)];
    const stacked = [];
    for (const f of files) {
        const lines = src(f).split(/\r?\n/);
        lines.forEach((l, i) => { if (i && /^\s*\/\*\*/.test(l) && /\*\/\s*$/.test(lines[i - 1])) stacked.push(f + ':' + (i + 1)); });
    }
    ok(!stacked.length, 'CQ-24 no JSDoc block right after another', stacked.join(', '));

    // a header and the first code after it (comment lines between them are part of the header)
    const g = live();
    const after = header => {
        const i = g.indexOf(header);
        if (i === -1) return '';
        return g.slice(i).split(/\r?\n/).slice(1).find(l => l.trim() && !/^\s*(\/\/|\/\*|\*)/.test(l)) || '';
    };
    ok(after('// ── Pause (F27)').includes("'game:pause'"), 'CQ-24 the Pause header is above game:pause');
    ok(after('// ── Resign (F16)').includes("'game:resign'"), 'CQ-24 the Resign header is above game:resign');
    ok(after('// ── Turn timer ──').includes('turnTimeMs'), 'CQ-24 the Turn timer header is above the turn clock');
    ok(after('// for tests/score').includes('module.exports.processGameOverMmr'), 'CQ-24 "for tests/score" marks the export');
    ok(after('keep hostIndex pointing at the same player').includes('function fixHostAfterRemoval'), 'CQ-24 fixHostAfterRemoval has its comment');
}

// ── CQ-25 ────────────────────────────────────────────────────────────────────
function cq25() {
    const sessions = require('../../sessions');
    const r = sessions.createSession({ mapKey: '0' }, { name: 'Host', clientId: 'cq25-host-aaaa' });
    const all = sessions.getAllSessions();
    ok(Array.isArray(all) && all.some(s => s.id === r.sessionId), 'CQ-25 getAllSessions gives an array of the sessions');
    all.length = 0;
    ok(sessions.getSession(r.sessionId) && sessions.getAllSessions().length > 0, 'CQ-25 changing that array leaves the sessions as they are');
    sessions.removeSession(r.sessionId);

    const game = require('../../sockets/game');
    const io = { on() {}, to: () => ({ emit() {} }), sockets: { sockets: new Map() } };
    game(io);
    ok(!Object.keys(io).some(k => k.startsWith('__')), 'CQ-25 the timers are not kept on the io object');
    ok(typeof game.stopTimers === 'function', 'CQ-25 stopTimers for tests');
    game.stopTimers();
    ok(!/io\.__\w+Interval/.test(live()), 'CQ-25 no io.__*Interval left');
}

// ── CQ-26 ────────────────────────────────────────────────────────────────────
function cq26() {
    const g = live();
    const fn = src('sockets/live/result.js');
    const loop = fn.slice(fn.indexOf('for (let i = 0; i < session.players.length'), fn.indexOf('playersData.push'));
    ok(/processGameOverMmr\(session, io, isRanked = false\)/.test(fn) && !/\.over\b/.test(loop) && /seatResult\(/.test(loop),
        'CQ-26 processGameOverMmr: S.over only through seatResult, the id from the session');
    ok(!/processGameOverMmr\([^)]*session\.id/.test(g + src('tests/score/finish-game.js')), 'CQ-26 no caller passes the id any more');

    const s = src('sessions.js');
    const start = s.indexOf('function sessionSummary(');
    const sum = s.slice(start, s.indexOf('\n}', start));
    ok((sum.match(/CivDraft\.modesOf\(/g) || []).length === 1 && !/s\.gameConfig\./.test(sum),
        'CQ-26 sessionSummary: modesOf once, one name for the config');
    const sessions = require('../../sessions');
    const r = sessions.createSession({ mapKey: '0', civMode: 'draft', isPublic: true }, { name: 'Host', clientId: 'cq26-host-aaaa' });
    sessions.getSession(r.sessionId).players[0].connected = true;     // nobody connected: not listed
    const row = sessions.getPublicSessions().find(x => x.id === r.sessionId);
    ok(row && row.civMode === 'draft' && row.mapKey === '0' && 'turnOrder' in row, 'CQ-26 the summary still has the modes', JSON.stringify(row && { civMode: row.civMode, turnOrder: row.turnOrder }));
    sessions.removeSession(r.sessionId);
}

// ── CQ-28 ────────────────────────────────────────────────────────────────────
function cq28() {
    const os = require('os');
    const { execFileSync } = require('child_process');
    const b = src('scripts/build-public.js');
    ok(/fs\.cpSync\(/.test(b) && !/function copyDir/.test(b), 'CQ-28 build-public copies with fs.cpSync');

    // the tags in the order inject.js loads them (its ORDER list)
    const inj = src('inject.js');
    const tagOf = Object.fromEntries([...inj.matchAll(/^const (\w+) = '(<script src="[^"]+"><\/script>)';/gm)].map(m => [m[1], m[2]]));
    const tags = inj.match(/const ORDER = \[([^\]]+)\]/)[1].split(',').map(n => tagOf[n.trim()]);
    const run = html => {
        const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cq28-'));
        fs.writeFileSync(path.join(dir, 'index.html'), html);
        execFileSync(process.execPath, [path.join(ROOT, 'inject.js'), dir], { stdio: 'pipe' });
        const out = fs.readFileSync(path.join(dir, 'index.html'), 'utf8').replace(/\?v=[^"]*"/g, '"');
        fs.rmSync(dir, { recursive: true, force: true });
        return out;
    };
    const order = html => tags.map(t => html.indexOf(t));
    const sorted = a => a.every(x => x !== -1) && a.every((x, i) => !i || x > a[i - 1]);
    const fresh = run('<html><head></head><body>\n<script src="js/game.js"></script>\n</body></html>');
    ok(sorted(order(fresh)), 'CQ-28 a fresh page gets every tag in order');
    // a page patched before i18n.js, logtext.js and fx.js existed
    const partial = fresh.replace(tags[1] + '\n', '').replace(tags[2] + '\n', '').replace(tags[tags.length - 1] + '\n', '');
    const again = run(partial);
    ok(sorted(order(again)), 'CQ-28 a partly patched page gets the missing tags in their place',
        order(again).join(','));
    ok(run(again) === again, 'CQ-28 a second run changes nothing');
}

// ── CQ-31 ────────────────────────────────────────────────────────────────────
function cq31() {
    const sessions = require('../../sessions');
    const router = require('../../routes/admin');
    const layer = router.stack.find(l => l.route && l.route.path === '/metrics' && l.route.methods.get);
    const handler = layer.route.stack[layer.route.stack.length - 1].handle;
    const metrics = () => { let out; handler({}, { json: j => { out = j; } }); return out; };
    const before = metrics().playersOnline;
    const r = sessions.createSession({ mapKey: '0' }, { name: 'Host', clientId: 'cq31-host-aaaa' });
    const s = sessions.getSession(r.sessionId);
    s.players[0].connected = true;
    s.players.push({ kind: 'human', connected: false, name: 'away' }, { kind: 'ki', connected: true, name: 'KI' },
        { kind: 'human', connected: true, playerBot: true, name: 'bot account' }, { kind: 'human', connected: true, name: 'Guest' });
    const m = metrics();
    ok(m.playersOnline - before === 2, 'CQ-31 playersOnline counts connected people only', `${m.playersOnline - before} of 5 seats`);
    sessions.removeSession(r.sessionId);
}

(async () => {
    cq22();
    cq24();
    cq25();
    cq26();
    cq28();
    cq31();
    console.log(failed ? `\n${failed} FAILED` : '\nall passed');
    process.exit(failed ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
