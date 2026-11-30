/**
 * Single source of truth of the code quality review (security/CODE_QUALITY_REVIEW.md, step 3),
 * without a server:
 *
 *   node tests/quality/single-source.test.js
 *
 *   · CQ-19 one join-code generator: live and async codes skip taken codes
 */
const JoinCode = require('../../utils/joinCode');

let failed = 0;
const ok = (cond, name, info) => {
    console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${info ? '  (' + info + ')' : ''}`);
    if (!cond) failed++;
};

// ── CQ-19 ────────────────────────────────────────────────────────────────────
async function cq19() {
    const re = new RegExp(`^[${JoinCode.CHARS}]{8}$`);
    let tries = 0;
    const code = JoinCode.joinCode(8, () => ++tries < 4);
    ok(re.test(code) && tries === 4, 'CQ-19 a taken code is drawn again', `${tries} draws`);
    let asyncTries = 0;
    const code2 = await JoinCode.joinCodeAsync(8, async () => ++asyncTries < 3);
    ok(re.test(code2) && asyncTries === 3, 'CQ-19 the async generator checks every code', `${asyncTries} draws`);
    const config = require('../../config');
    const sessions = require('../../sessions');
    const l = sessions.createSession({}, { name: 'Host', clientId: 'cq19' });
    ok(l.joinCode.length === config.JOIN_CODE_LENGTH && !/[01IO]/.test(l.joinCode), 'CQ-19 live codes keep their length and letters', l.joinCode);
    sessions.removeSession(l.sessionId);
}

(async () => {
    await cq19();
    console.log(failed ? `\n${failed} FAILED` : '\nall passed');
    process.exit(failed ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
