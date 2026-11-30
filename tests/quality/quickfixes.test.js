/**
 * Quick fixes of the code quality review (security/CODE_QUALITY_REVIEW.md, step 1) that need no
 * server:
 *
 *   node tests/quality/quickfixes.test.js
 *
 *   · CQ-14 a third, fourth … player with a taken name gets "(3)", "(4)" … – no two seats share a name
 *   · CQ-20 the reported MMR shift is the booked one, also where MMR stops at 0
 *   · CQ-23 the seat and preset limits follow config.MAX_PLAYERS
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

// ── CQ-23 ────────────────────────────────────────────────────────────────────
{
    const config = require('../../config');
    const Presets = require('../../utils/presets');
    const M = config.MAX_PLAYERS;
    const s = Presets.cleanSettings({ total: M, ki: M - 1, playerBotLimit: M });
    ok(s.total === M && s.ki === M - 1 && s.playerBotLimit === M, 'CQ-23 presets take the maximum');
    const t = Presets.cleanSettings({ total: M + 1, ki: M, playerBotLimit: M + 1 });
    ok(t.total === undefined && t.ki === undefined && t.playerBotLimit === undefined, 'CQ-23 presets drop values above it');
    const l = sessions.createSession({}, { name: 'Host', clientId: id() });
    sessions.updatePlayer(l.sessionId, 0, { pos: M - 1 });
    const pos1 = sessions.getSession(l.sessionId).players[0].pos;
    sessions.updatePlayer(l.sessionId, 0, { pos: M });
    const pos2 = sessions.getSession(l.sessionId).players[0].pos;
    ok(pos1 === M - 1 && pos2 === null, 'CQ-23 start positions 0 … MAX_PLAYERS − 1', `${pos1}, ${pos2}`);
    sessions.removeSession(l.sessionId);
}

console.log(failed ? `\n${failed} FAILED` : '\nall passed');
process.exit(failed ? 1 : 0);
