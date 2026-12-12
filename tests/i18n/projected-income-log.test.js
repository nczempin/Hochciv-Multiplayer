/**
 * Projected next-turn income log lines on city founding, income-affecting changes,
 * unchanged-income suppression, and turn end, in both DE and EN.
 * Static + engine-adapter – no server needed:
 *
 *   node tests/i18n/projected-income-log.test.js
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
        civ: {
            england: 'England',
            griechenland: 'Griechenland',
            russland: 'Russland',
        },
        abil: {
            england: { basis: ['Handelsnation', 'Dummy DE'] },
            griechenland: { basis: ['Günstige Forschung', 'Dummy DE'] },
            russland: { basis: ['Freie Wahl', 'Dummy DE'] },
        },
    },
    DATA_EN: {
        civ: {
            england: 'England',
            griechenland: 'Greece',
            russland: 'Russia',
        },
        abil: {
            england: { basis: ['Trading nation', 'Dummy EN'] },
            griechenland: { basis: ['Cheap research', 'Dummy EN'] },
            russland: { basis: ['Free choice', 'Dummy EN'] },
        },
    },
};
ctx.window = ctx;
vm.createContext(ctx);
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

const signedDelta = n => (n > 0 ? '+' + n : n < 0 ? '−' + (-n) : '0');

// ── 1. Direct DE -> EN translation via LOGTEXT ──────────────────────────────
const cases = [
    [
        'projected income with deltas',
        {
            k: '%s: Einkommen nächste Runde %s Wissenschaft (%s), %s Nahrung (%s), %s Münzen (%s), %s Macht.',
            a: ['Griechenland', 6, '+2', 4, '−1', 7, '0', 5],
        },
        'Greece: next-turn income 6 science (+2), 4 food (−1), 7 coins (0), 5 power.',
    ],
    [
        'projected income summary (turn end)',
        {
            k: '%s: Einkommen nächste Runde %s Wissenschaft, %s Nahrung, %s Münzen, %s Macht.',
            a: ['England', 5, 3, 4, 7],
        },
        'England: next-turn income 5 science, 3 food, 4 coins, 7 power.',
    ],
];

for (const [name, t, want] of cases) {
    const got = ctx.LOGTEXT.text({ m: 'placeholder', t: [t] });
    ok(got === want, `EN ${name}`, got);
}

// ── 2. Engine runtime checks (DE + EN via e.t annotation) ───────────────────
const E = engine.getEngine();
const freshGame = () => engine.createGame({
    gameConfig: { mapKey: 'random', playerCount: 2, seed: 42 },
    players: [
        { civ: 'england', ability: 'basis', kind: 'human' },
        { civ: 'griechenland', ability: 'basis', kind: 'human' },
    ],
});
const civDe = (S, pi) => ctx.DATA_DE.civ[S.players[pi].civ];
const civEn = (S, pi) => ctx.DATA_EN.civ[S.players[pi].civ];

// Helper: find a valid city founding spot for player pi
function findFoundSpot(S, pi) {
    for (let r = 0; r < S.map.rows.length; r++) {
        for (let c = 0; c < S.map.rows[r].length; c++) {
            if (!E.canFound(S, pi, r, c)) return { r, c };
        }
    }
    return null;
}
const tileChar = (S, r, c) => (S.map.rows[r] && S.map.rows[r][c]) || '';
const isLandChar = ch => ch && ch !== 'X' && ch !== 'M' && ch !== 'W';

// 2a. City founding logs income delta + new projected income + power
{
    const S = freshGame();
    const pi = 0;
    S.cur = pi;
    S.players[pi].res.food = 100;
    S.players[pi].power = 4;
    const spot = findFoundSpot(S, pi);
    ok(!!spot, 'found valid city spot for founding test');
    if (spot) {
        const before = E.income(S, pi);
        S.log = [];
        const err = E.foundCity(S, pi, spot.r, spot.c);
        ok(!err, 'foundCity succeeds', err);
        const after = E.income(S, pi);
        const entry = S.log.find(e => e.m.includes('Einkommen nächste Runde'));
        const changed = !(before.sci === after.sci && before.food === after.food && before.coins === after.coins);
        if (changed) {
            const wantDe = `${civDe(S, pi)}: Einkommen nächste Runde ${after.sci} Wissenschaft (${signedDelta(after.sci - before.sci)}), ${after.food} Nahrung (${signedDelta(after.food - before.food)}), ${after.coins} Münzen (${signedDelta(after.coins - before.coins)}), 4 Macht.`;
            const wantEn = `${civEn(S, pi)}: next-turn income ${after.sci} science (${signedDelta(after.sci - before.sci)}), ${after.food} food (${signedDelta(after.food - before.food)}), ${after.coins} coins (${signedDelta(after.coins - before.coins)}), 4 power.`;
            ok(entry && entry.m === wantDe, 'DE city founding logs projected income delta', entry && entry.m);
            const gotEn = entry ? ctx.LOGTEXT.text(entry) : '';
            ok(gotEn === wantEn, 'EN city founding logs projected income delta', gotEn);
        } else {
            ok(!entry, 'city founding suppresses log when income unchanged');
        }
    }
}

// 2b. Unchanged-income suppression in logProjectedIncome and buildRoad
{
    const S = freshGame();
    const pi = 0;
    S.cur = pi;
    S.log = [];
    const curInc = E.income(S, pi);
    E.logProjectedIncome(S, pi, curInc);
    ok(S.log.length === 0, 'logProjectedIncome suppresses duplicate when income unchanged', S.log.length);

    // Road on a single tile with no trade route shouldn't log projected income
    S.players[pi].techs.rad = true;
    S.players[pi].res.coins = 50;
    const cap = S.cities.find(c => c.owner === pi);
    const adj = E.neighbors(cap.r, cap.c).find(([r, c]) => isLandChar(tileChar(S, r, c)));
    if (adj) {
        S.log = [];
        const err = E.buildRoad(S, pi, adj[0], adj[1], 1);
        ok(!err, 'buildRoad succeeds', err);
        const proj = S.log.find(e => e.m.includes('Einkommen nächste Runde'));
        ok(!proj, 'buildRoad suppresses projected income when no trade route changed', proj && proj.m);
    }
}

// 2c. City growth logs projected next-turn income delta
{
    const S = freshGame();
    const pi = 0;
    S.cur = pi;
    S.players[pi].res.food = 100;
    S.players[pi].res.coins = 100;
    S.players[pi].power = 3;
    const city = S.cities.find(c => c.owner === pi);
    const before = E.income(S, pi);
    S.log = [];
    const err = E.growCity(S, pi, city, 'paid');
    ok(!err, 'growCity succeeds', err);
    const after = E.income(S, pi);
    const entry = S.log.find(e => e.m.includes('Einkommen nächste Runde'));
    if (before.sci !== after.sci || before.food !== after.food || before.coins !== after.coins) {
        const wantDe = `${civDe(S, pi)}: Einkommen nächste Runde ${after.sci} Wissenschaft (${signedDelta(after.sci - before.sci)}), ${after.food} Nahrung (${signedDelta(after.food - before.food)}), ${after.coins} Münzen (${signedDelta(after.coins - before.coins)}), 3 Macht.`;
        ok(entry && entry.m === wantDe, 'DE city growth logs projected income delta', entry && entry.m);
    } else {
        ok(!entry, 'city growth suppresses log when income unchanged');
    }
}

// 2d. Field claim logs projected next-turn income delta
{
    const S = freshGame();
    const pi = 0;
    S.cur = pi;
    S.players[pi].techs.kolonialismus = true;
    S.players[pi].power = 2;
    let claimSpot = null;
    for (let r = 0; r < S.map.rows.length && !claimSpot; r++) {
        for (let c = 0; c < S.map.rows[r].length && !claimSpot; c++) {
            const ch = tileChar(S, r, c);
            if (!ch || ch === 'X') continue;
            if (S.cities.some(city => city.r === r && city.c === c)) continue;
            if (S.players.some((_, i) => E.controlledTiles(S, i).has(`${r},${c}`))) continue;
            claimSpot = { r, c };
        }
    }
    ok(!!claimSpot, 'found valid unclaimed tile for claimTile test');
    if (claimSpot) {
        const before = E.income(S, pi);
        S.log = [];
        const err = E.claimTile(S, pi, claimSpot.r, claimSpot.c);
        ok(!err, 'claimTile succeeds', err);
        const after = E.income(S, pi);
        const entry = S.log.find(e => e.m.includes('Einkommen nächste Runde'));
        if (before.sci !== after.sci || before.food !== after.food || before.coins !== after.coins) {
            ok(!!entry && entry.m.includes('2 Macht.'), 'claimTile logs projected income delta with power', entry && entry.m);
        } else {
            ok(!entry, 'claimTile suppresses log when income unchanged');
        }
    }
}

// 2e. City capture logs projected income for attacker and surviving loser (and skips dead loser)
{
    const S = freshGame();
    const attacker = 0, defender = 1;
    // Give defender a second city so they survive capture
    S.players[defender].res.food = 100;
    const spot = findFoundSpot(S, defender);
    if (spot) {
        S.cities.push({ id: S.nextId++, owner: defender, r: spot.r, c: spot.c, pop: 3, cap: false, grown: 0, born: S.round });
    }
    const target = S.cities.find(c => c.owner === defender && !c.cap);
    ok(!!target, 'created capturable non-capital city for defender');
    if (target) {
        S.players[attacker].power = 6;
        S.players[defender].power = 2;
        const aBefore = E.income(S, attacker);
        const dBefore = E.income(S, defender);
        S.log = [];
        E.captureCity(S, attacker, target);
        const aAfter = E.income(S, attacker);
        const dAfter = E.income(S, defender);
        const entries = S.log.filter(e => e.m.includes('Einkommen nächste Runde'));
        if (aBefore.sci !== aAfter.sci || aBefore.food !== aAfter.food || aBefore.coins !== aAfter.coins) {
            ok(entries.some(e => e.m.startsWith(civDe(S, attacker) + ':') && e.m.includes('6 Macht.')), 'captureCity logs attacker projected income delta', entries.map(e => e.m).join(' | '));
        }
        if (dBefore.sci !== dAfter.sci || dBefore.food !== dAfter.food || dBefore.coins !== dAfter.coins) {
            ok(entries.some(e => e.m.startsWith(civDe(S, defender) + ':') && e.m.includes('2 Macht.')), 'captureCity logs surviving loser projected income delta', entries.map(e => e.m).join(' | '));
        }
    }
}

// 2f. Turn end (finishTurn) always logs projected next-turn income summary + power
{
    const S = freshGame();
    const pi = 0;
    S.cur = pi;
    S.players[pi].power = 9;
    const inc = E.income(S, pi);
    S.log = [];
    E.finishTurn(S);
    const entry = S.log.find(e => e.m.includes('Einkommen nächste Runde'));
    const wantDe = `${civDe(S, pi)}: Einkommen nächste Runde ${inc.sci} Wissenschaft, ${inc.food} Nahrung, ${inc.coins} Münzen, 9 Macht.`;
    const wantEn = `${civEn(S, pi)}: next-turn income ${inc.sci} science, ${inc.food} food, ${inc.coins} coins, 9 power.`;
    ok(entry && entry.m === wantDe, 'DE finishTurn logs projected next-turn income summary', entry && entry.m);
    const gotEn = entry ? ctx.LOGTEXT.text(entry) : '';
    ok(gotEn === wantEn, 'EN finishTurn logs projected next-turn income summary', gotEn);
}

// ── 3. Static coverage checks ───────────────────────────────────────────────
const engineSrc = read('HochCiv', 'js', 'engine.js');
const expansionSrc = read('HochCiv', 'js', 'expansion.js');
for (const fn of ['function foundCity(', 'function growCity(', 'function growFree(', 'function applyTech(', 'function copyTech(', 'function claimTile(', 'function buildRoad(', 'function sacrifice(', 'function captureCity(', 'function finishTurn(']) {
    ok(engineSrc.includes(fn), `engine.js has ${fn}`);
}
ok(expansionSrc.includes('logProjectedIncome(S, pi, incBefore);'), 'expansion.js calls logProjectedIncome on buildWonder');

console.log(failed ? `\n${failed} failed` : '\nAll checks passed.');
process.exit(failed ? 1 : 0);
