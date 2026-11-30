/**
 * Step 6 of the code quality review (security/CODE_QUALITY_REVIEW.md), without a server:
 *
 *   node tests/quality/split.test.js
 *
 *   · CQ-13 one seat literal and one join-code lookup in sessions.js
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

(async () => {
    cq13();
    console.log(failed ? `\n${failed} FAILED` : '\nall passed');
    process.exit(failed ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
