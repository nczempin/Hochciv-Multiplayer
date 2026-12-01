/**
 * Single source of truth of the code quality review (security/CODE_QUALITY_REVIEW.md, step 3),
 * without a server:
 *
 *   node tests/quality/single-source.test.js
 *
 *   · CQ-02 the game constants exist once (client/constants.js): the server modules and mp.js
 *           read them from there, inject.js loads them before mp.js
 *   · CQ-19 one join-code generator: live and async codes skip taken codes
 */
const JoinCode = require('../../utils/joinCode');

let failed = 0;
const ok = (cond, name, info) => {
    console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${info ? '  (' + info + ')' : ''}`);
    if (!cond) failed++;
};

// ── CQ-02 ────────────────────────────────────────────────────────────────────
function cq02() {
    const fs = require('fs');
    const os = require('os');
    const path = require('path');
    const { execFileSync } = require('child_process');
    const ROOT = path.join(__dirname, '..', '..');
    const C = require('../../client/constants');
    const config = require('../../config');
    ok(['WIN_FACTOR', 'TURN_TIMES', 'MAX_RANKED_EMPIRES', 'MMR_PENALTY', 'KI_TAKEOVER_LEVEL', 'BASE_MMR'].every(k => config[k] === C[k]),
        'CQ-02 config.js hands out the shared constants');
    ok(require('../../utils/score').WIN_FACTOR === C.WIN_FACTOR && require('../../utils/score').finalPoints({ total: 10 }, true) === 10 * C.WIN_FACTOR,
        'CQ-02 utils/score.js: WIN_FACTOR');
    ok(require('../../utils/resign').MMR_PENALTY === C.MMR_PENALTY && require('../../async/logic').MMR_PENALTY === C.MMR_PENALTY,
        'CQ-02 resign and Rundenspiel: one MMR_PENALTY');
    ok(require('../../async/logic').KI_TAKEOVER_LEVEL === C.KI_TAKEOVER_LEVEL, 'CQ-02 Rundenspiel: KI_TAKEOVER_LEVEL');
    ok(require('../../utils/rating').BASE_MMR === C.BASE_MMR, 'CQ-02 utils/rating.js: BASE_MMR');
    const Presets = require('../../utils/presets');
    ok(C.TURN_TIMES.every(t => Presets.cleanSettings({ turnTime: t }).turnTime === t) && Presets.cleanSettings({ turnTime: 61 }).turnTime === undefined,
        'CQ-02 presets take exactly TURN_TIMES');
    // no literal copies left
    const src = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
    const copies = [
        ['mp.js', /WIN_FACTOR:\s*\d|TURN_TIMES:\s*\[|MAX_RANKED_EMPIRES:\s*\d|RESIGN_MMR:\s*\d/],
        ...['sockets/game.js', ...fs.readdirSync(path.join(ROOT, 'sockets/live')).map(f => 'sockets/live/' + f)]
            .map(f => [f, /\[0, 60, 120, 180, 300, 600\]|ranked: 'schwer'|mmr \|\| 1000/]),
        ['utils/presets.js', /\[0, 60, 120, 180, 300, 600\]/],
        ['async/logic.js', /ranked: 'schwer'|MMR_PENALTY = \d/],
        ['async/service.js', /ranked \? 'schwer'/],
        ['sockets/match.js', /mmr \|\| 1000/],
    ].filter(([f, re]) => re.test(src(f))).map(([f]) => f);
    ok(copies.length === 0, 'CQ-02 no copies of the constants left', copies.join(', '));
    // the page loads the constants right before mp.js
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cq02-'));
    fs.mkdirSync(path.join(dir, 'js'));
    fs.writeFileSync(path.join(dir, 'js', 'mp.js'), 'serverUrl: ""');
    fs.writeFileSync(path.join(dir, 'index.html'), '<html><head></head><body>\n<script src="js/mp.js"></script>\n</body></html>');
    execFileSync(process.execPath, [path.join(ROOT, 'inject.js'), dir]);
    const html = fs.readFileSync(path.join(dir, 'index.html'), 'utf8');
    const at = html.indexOf('/client/constants.js'), mp = html.indexOf('js/mp.js');
    ok(at > 0 && at < mp, 'CQ-02 inject.js: client/constants.js before mp.js');
    fs.rmSync(dir, { recursive: true, force: true });
}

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
    cq02();
    await cq19();
    console.log(failed ? `\n${failed} FAILED` : '\nall passed');
    process.exit(failed ? 1 : 0);
})().catch(e => { console.error(e); process.exit(1); });
