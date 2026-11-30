/**
 * Quick fixes of the code quality review (security/CODE_QUALITY_REVIEW.md, step 1) that need no
 * server:
 *
 *   node tests/quality/quickfixes.test.js
 *
 *   · CQ-14 a third, fourth … player with a taken name gets "(3)", "(4)" … – no two seats share a name
 *   · CQ-20 the reported MMR shift is the booked one, also where MMR stops at 0
 */
const crypto = require('crypto');
const sessions = require('../../sessions');

let failed = 0;
const ok = (cond, name, info) => {
    console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${info ? '  (' + info + ')' : ''}`);
    if (!cond) failed++;
};
const id = () => crypto.randomUUID();

// ── CQ-14 ────────────────────────────────────────────────────────────────────
{
    const l = sessions.createSession({ playerCount: 5 }, { name: 'Anna', clientId: id() });
    for (let i = 0; i < 3; i++) sessions.joinSession(l.joinCode, l.password, { name: 'Anna', clientId: id() });
    const names = sessions.getSession(l.sessionId).players.map(p => p.name);
    ok(names.join('|') === 'Anna|Anna (2)|Anna (3)|Anna (4)', 'CQ-14 duplicate names count up', names.join(', '));
    ok(new Set(names).size === names.length, 'CQ-14 no two seats share a name');
    sessions.removeSession(l.sessionId);
}

// ── CQ-20 ────────────────────────────────────────────────────────────────────
{
    const { calculateMMR } = require('../../utils/mmr');
    const [a, b] = calculateMMR([
        { dbUserId: 'a', mmr: 5, points: 0, isWinner: false },
        { dbUserId: 'b', mmr: 5, points: 400, isWinner: true },
    ]);
    ok(a.newMmr === 0 && a.mmrChange === -5, 'CQ-20 the shift at the 0 floor is the booked one', `${a.mmrChange} → ${a.newMmr}`);
    ok(b.newMmr - b.oldMmr === b.mmrChange && b.mmrChange > 0, 'CQ-20 the winner\'s shift matches newMmr − oldMmr', b.mmrChange);
    const [c, d] = calculateMMR([{ dbUserId: 'c', mmr: 1000, points: 10 }, { dbUserId: 'd', mmr: 1000, points: 10 }]);
    ok(c.mmrChange === 0 && d.mmrChange === 0, 'CQ-20 a draw between equals moves nothing');
}

console.log(failed ? `\n${failed} FAILED` : '\nall passed');
process.exit(failed ? 1 : 0);
