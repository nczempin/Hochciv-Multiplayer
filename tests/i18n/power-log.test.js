/**
 * Income summary and power-change log lines include current/updated power in both DE and EN.
 * Static + engine-adapter – no server needed:
 *
 *   node tests/i18n/power-log.test.js
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const engine = require('../../engine-adapter');

const root = path.join(__dirname, '..', '..');
const read = (...p) => fs.readFileSync(path.join(root, ...p), 'utf8');

// Load the game's UI_EN table alongside client/i18n.js + client/logtext.js (as the browser does)
const gameI18n = read('HochCiv', 'js', 'i18n.js');
const ctx = {
    LANG: 'en', console,
    DATA_DE: {
        civ: { england: 'England', wikinger: 'Wikinger', griechenland: 'Griechenland' },
        wonder: { pentagon: ['Das Pentagon', 'Erhalte sofort 15 Macht.'] },
    },
    DATA_EN: {
        civ: { england: 'England', wikinger: 'Vikings', griechenland: 'Greece' },
        wonder: { pentagon: ['The Pentagon', 'Immediately receive 15 power.'] },
    },
};
ctx.window = ctx;
vm.createContext(ctx);
// Expose UI_EN from the game's i18n.js without shadowing global LANG/DATA_DE/DATA_EN
vm.runInContext(
    gameI18n
        .replace(/\blet LANG\s*=\s*'de'/, 'var LANG = "en"')
        .replace(/\bconst DATA_EN\b/, 'var _GAME_DATA_EN')
        .replace(/\blet DATA_DE\s*=\s*null/, 'var _GAME_DATA_DE = null')
        .replace(/\bconst UI_EN\b/, 'var UI_EN') +
    '\nwindow.UI_EN = UI_EN;',
    ctx
);
ctx.LANG = 'en';
vm.runInContext(read('client', 'i18n.js'), ctx);
vm.runInContext(read('client', 'logtext.js') + '\nwindow.LOGTEXT = LOGTEXT;', ctx);

let failed = 0;
const ok = (cond, name, info) => {
    console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${info !== undefined ? '  (' + info + ')' : ''}`);
    if (!cond) failed++;
};

// ── 1. Direct DE -> EN translation via LOGTEXT ──────────────────────────────
const cases = [
    [
        'income summary includes current power',
        { k: 'Einkommen: %s Wissenschaft, %s Nahrung, %s Münzen, %s Macht.', a: [5, 3, 4, 7] },
        'Income: 5 science, 3 food, 4 coins, 7 power.',
    ],
    [
        'legacy income summary still translates',
        { k: 'Einkommen: %s Wissenschaft, %s Nahrung, %s Münzen.', a: [5, 3, 4] },
        'Income: 5 science, 3 food, 4 coins.',
    ],
    [
        'power decay shows updated power',
        { k: 'Macht −%s (1/%s, aufgerundet) → %s.', a: [4, 2, 3] },
        'Power −4 (1/2, rounded up) → 3.',
    ],
    [
        'buy power shows updated power',
        { k: '%s: +%s Macht für %s Münzen → %s.', a: ['England', 2, 10, 9] },
        'England: +2 power for 10 coins → 9.',
    ],
    [
        'pentagon gain shows updated power',
        { k: '%s: +15 Macht (Das Pentagon) → %s.', a: ['Wikinger', 18] },
        'Vikings: +15 power (The Pentagon) → 18.',
    ],
    [
        'legacy pentagon log still translates',
        { k: '%s: +15 Macht (Das Pentagon).', a: ['Wikinger'] },
        'Vikings: +15 power (The Pentagon).',
    ],
    [
        'war weariness reset still translates',
        { k: '%s: Machtwert auf 0 zurückgesetzt.', a: ['Griechenland'] },
        'Greece: power value reset to 0.',
    ],
];

for (const [name, t, want] of cases) {
    const got = ctx.LOGTEXT.text({ m: 'placeholder', t: [t] });
    ok(got === want, `EN ${name}`, got);
}

// ── 2. Engine runtime checks (DE + EN via e.t annotation) ───────────────────
const S = engine.createGame({
    gameConfig: { mapKey: 'random', playerCount: 2, seed: 42 },
    players: [
        { civ: 'england', ability: 'basis', kind: 'human' },
        { civ: 'griechenland', ability: 'basis', kind: 'human' },
    ],
});
const E = engine.getEngine();
const pi = 0;
S.cur = pi;
S.players[pi].power = 7;
const civDe = ctx.DATA_DE.civ[S.players[pi].civ];
const civEn = ctx.DATA_EN.civ[S.players[pi].civ];

// beginTurn: income summary includes current power, then decay shows updated power
const inc = E.income(S, pi);
const wantFood = Math.max(0, inc.food);
S.log = [];
E.beginTurn(S);
const incEntry = S.log.find(e => e.m.startsWith('Einkommen:'));
ok(!!incEntry, 'beginTurn logs income summary');
ok(
    incEntry && incEntry.m === `Einkommen: ${inc.sci} Wissenschaft, ${wantFood} Nahrung, ${inc.coins} Münzen, 7 Macht.`,
    'DE income summary includes current power (7)',
    incEntry && incEntry.m
);
if (incEntry) {
    const enInc = ctx.LOGTEXT.text({
        m: incEntry.m,
        t: [{ k: 'Einkommen: %s Wissenschaft, %s Nahrung, %s Münzen, %s Macht.', a: [inc.sci, wantFood, inc.coins, 7] }],
    });
    ok(
        enInc === `Income: ${inc.sci} science, ${wantFood} food, ${inc.coins} coins, 7 power.`,
        'EN income summary includes current power (7)',
        enInc
    );
}

const decayEntry = S.log.find(e => e.m.startsWith('Macht −'));
ok(!!decayEntry, 'beginTurn logs power decay');
ok(decayEntry && /→ 3\.$/.test(decayEntry.m), 'DE power decay shows updated power (→ 3)', decayEntry && decayEntry.m);
if (decayEntry) {
    const enDecay = ctx.LOGTEXT.text({
        m: decayEntry.m,
        t: [{ k: 'Macht −%s (1/%s, aufgerundet) → %s.', a: [4, 2, 3] }],
    });
    ok(enDecay === 'Power −4 (1/2, rounded up) → 3.', 'EN power decay shows updated power', enDecay);
}

// buyPower: shows updated power
S.players[pi].res.coins = 20;
S.log = [];
const buyErr = engine.applyAction(S, pi, 'buyPower', { n: 2 }, null);
ok(buyErr === null, 'buyPower succeeds', buyErr);
const buyEntry = S.log.find(e => e.m.includes('Macht für'));
ok(!!buyEntry, 'buyPower logs power gain');
ok(buyEntry && buyEntry.m === `${civDe}: +2 Macht für 10 Münzen → 5.`, 'DE buyPower shows updated power (→ 5)', buyEntry && buyEntry.m);
if (buyEntry) {
    const enBuy = ctx.LOGTEXT.text({
        m: buyEntry.m,
        t: [{ k: '%s: +%s Macht für %s Münzen → %s.', a: [civDe, 2, 10, 5] }],
    });
    ok(enBuy === `${civEn}: +2 power for 10 coins → 5.`, 'EN buyPower shows updated power', enBuy);
}

// Pentagon wonder effect: shows updated power
S.log = [];
E.applyWonderEffect(S, pi, null, { k: 'pentagon' });
const pentEntry = S.log.find(e => e.m.includes('Pentagon'));
ok(!!pentEntry, 'pentagon logs power gain');
ok(pentEntry && pentEntry.m === `${civDe}: +15 Macht (Das Pentagon) → 20.`, 'DE pentagon shows updated power (→ 20)', pentEntry && pentEntry.m);
if (pentEntry) {
    const enPent = ctx.LOGTEXT.text({
        m: pentEntry.m,
        t: [{ k: '%s: +15 Macht (Das Pentagon) → %s.', a: [civDe, 20] }],
    });
    ok(enPent === `${civEn}: +15 power (The Pentagon) → 20.`, 'EN pentagon shows updated power', enPent);
}

// Permanent power bonus (Zeus statue: +3) is included in income summary and pentagon log
const S2 = engine.createGame({
    gameConfig: { mapKey: 'random', playerCount: 2, seed: 42 },
    players: [
        { civ: 'england', ability: 'basis', kind: 'human' },
        { civ: 'griechenland', ability: 'basis', kind: 'human' },
    ],
});
S2.cur = pi;
S2.wonders = [...(S2.wonders || []), { owner: pi, k: 'zeus' }];
S2.players[pi].power = 7; // powerOf === 10
const inc2 = E.income(S2, pi);
const wantFood2 = Math.max(0, inc2.food);
S2.log = [];
E.beginTurn(S2);
const incEntry2 = S2.log.find(e => e.m.startsWith('Einkommen:'));
ok(
    incEntry2 && incEntry2.m === `Einkommen: ${inc2.sci} Wissenschaft, ${wantFood2} Nahrung, ${inc2.coins} Münzen, 10 Macht.`,
    'DE income summary includes permanent bonus (Zeus: 7 + 3 = 10)',
    incEntry2 && incEntry2.m
);
const decayEntry2 = S2.log.find(e => e.m.startsWith('Macht −'));
ok(
    decayEntry2 && /→ 5\.$/.test(decayEntry2.m),
    'DE power decay after Zeus matches total powerOf (10 - 5 = 5)',
    decayEntry2 && decayEntry2.m
);
S2.log = [];
E.applyWonderEffect(S2, pi, null, { k: 'pentagon' });
const pentEntry2 = S2.log.find(e => e.m.includes('Pentagon'));
ok(
    pentEntry2 && pentEntry2.m === `${civDe}: +15 Macht (Das Pentagon) → 20.`,
    'DE pentagon includes permanent bonus (5 + 15 = 20)',
    pentEntry2 && pentEntry2.m
);

console.log(failed ? `\n${failed} check(s) failed` : '\nAll checks passed');
process.exit(failed ? 1 : 0);
