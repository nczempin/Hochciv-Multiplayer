/**
 * Step 7 of the code quality review (security/CODE_QUALITY_REVIEW.md), without a server:
 *
 *   node tests/quality/low.test.js
 *
 *   · CQ-22 the host's settings are checked once (sessions.cleanHostConfig), the payload is not
 *     changed, lobby:config sends one player update
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const src = f => fs.readFileSync(path.join(ROOT, f), 'utf8');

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

    const g = src('sockets/game.js');
    const handler = g.slice(g.indexOf("on(socket, 'lobby:config'"), g.indexOf("on(socket, 'lobby:player:update'"));
    ok(!/newConfig\.\w+ = /.test(handler) && (handler.match(/emit\('lobby:player:updated'/g) || []).length === 1,
        'CQ-22 lobby:config writes nothing into the payload and emits one player update');
}

(async () => {
    cq22();
    console.log(failed ? `\n${failed} FAILED` : '\nall passed');
    process.exit(failed ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
