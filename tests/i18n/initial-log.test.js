/**
 * Initial game snapshot log lines: faction (with ability), starting power, and initial income
 * for every player before Round 1 begins, in both DE and EN.
 * Static + engine-adapter – no server needed:
 *
 *   node tests/i18n/initial-log.test.js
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
            russland: 'Russland',
            griechenland: 'Griechenland',
            england: 'England',
            wikinger: 'Wikingerreich',
        },
        abil: {
            russland: {
                basis: ['Freie Wahl', 'Dummy DE'],
                siedler: ['Siedlertrecks', 'Dummy DE'],
            },
            griechenland: {
                basis: ['Günstige Forschung', 'Dummy DE'],
            },
            england: {
                basis: ['Handelsnation', 'Dummy DE'],
            },
            wikinger: {
                basis: ['Startarmee', 'Dummy DE'],
            },
        },
    },
    DATA_EN: {
        civ: {
            russland: 'Russia',
            griechenland: 'Greece',
            england: 'England',
            wikinger: 'Vikings',
        },
        abil: {
            russland: {
                basis: ['Free choice', 'Dummy EN'],
                siedler: ['Settler trains', 'Dummy EN'],
            },
            griechenland: {
                basis: ['Cheap research', 'Dummy EN'],
            },
            england: {
                basis: ['Trading nation', 'Dummy EN'],
            },
            wikinger: {
                basis: ['Starting army', 'Dummy EN'],
            },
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

// ── 1. Direct DE -> EN translation via LOGTEXT ──────────────────────────────
const cases = [
    [
        'human with ability',
        {
            k: 'Start %s%s (%s): Macht %s, Einkommen %s Wissenschaft, %s Nahrung, %s Münzen.',
            a: ['England', '', 'Handelsnation', 0, 2, 1, 3],
        },
        'Start England (Trading nation): power 0, income 2 science, 1 food, 3 coins.',
    ],
    [
        'AI with alternative ability',
        {
            k: 'Start %s%s (%s): Macht %s, Einkommen %s Wissenschaft, %s Nahrung, %s Münzen.',
            a: ['Russland', [{ k: ' (KI)', a: [] }], 'Siedlertrecks', 0, 3, 2, 1],
        },
        'Start Russia (AI) (Settler trains): power 0, income 3 science, 2 food, 1 coins.',
    ],
    [
        'bot without ability',
        {
            k: 'Start %s%s: Macht %s, Einkommen %s Wissenschaft, %s Nahrung, %s Münzen.',
            a: ['Wikingerreich', [{ k: ' (Bot)', a: [] }], 0, 1, 1, 2],
        },
        'Start Vikings (bot): power 0, income 1 science, 1 food, 2 coins.',
    ],
    [
        'marathon multiple abilities',
        {
            k: 'Start %s%s (%s): Macht %s, Einkommen %s Wissenschaft, %s Nahrung, %s Münzen.',
            a: ['Russland', '', 'Siedlertrecks, Günstige Forschung', 0, 3, 2, 1],
        },
        'Start Russia (Settler trains, Cheap research): power 0, income 3 science, 2 food, 1 coins.',
    ],
    [
        'named human with faction and ability',
        {
            k: 'Start %s%s (%s): Macht %s, Einkommen %s Wissenschaft, %s Nahrung, %s Münzen.',
            a: ['Alice', '', 'Russland, Siedlertrecks', 0, 3, 2, 1],
        },
        'Start Alice (Russia, Settler trains): power 0, income 3 science, 2 food, 1 coins.',
    ],
    [
        'named human with faction only',
        {
            k: 'Start %s%s (%s): Macht %s, Einkommen %s Wissenschaft, %s Nahrung, %s Münzen.',
            a: ['Alice', '', 'Russland', 0, 3, 2, 1],
        },
        'Start Alice (Russia): power 0, income 3 science, 2 food, 1 coins.',
    ],
];

for (const [name, t, want] of cases) {
    const got = ctx.LOGTEXT.text({ m: 'placeholder', t: [t] });
    ok(got === want, `EN ${name}`, got);
}

// ── 2. Engine runtime checks (DE + EN + ordering before Round 1) ────────────
const S = engine.createGame({
    gameConfig: { mapKey: 'random', playerCount: 3, seed: 42 },
    players: [
        { civ: 'russland', ability: 'siedler', kind: 'human' },
        { civ: 'griechenland', ability: 'basis', kind: 'ki' },
        { civ: 'wikinger', ability: 'basis', kind: 'bot' },
    ],
});
const E = engine.getEngine();

const headIdx = S.log.findIndex(e => e.m.startsWith('Neues Spiel — '));
const round1Idx = S.log.findIndex(e => e.m.startsWith('Runde 1 — '));
ok(headIdx >= 0, 'log contains Neues Spiel header', headIdx);
ok(round1Idx > headIdx, 'log contains Runde 1 header after Neues Spiel', round1Idx);

const startEntries = S.log.map((e, idx) => ({ e, idx })).filter(x => x.e.m.startsWith('Start '));
ok(startEntries.length === S.players.length, 'one Start entry per player', startEntries.length);

for (let i = 0; i < S.players.length; i++) {
    const p = S.players[i];
    const inc = E.income(S, i);
    const civDe = ctx.DATA_DE.civ[p.civ];
    const civEn = ctx.DATA_EN.civ[p.civ];
    const abils = E.abilInfos(p);
    const abilDe = abils.map(a => a.n).join(', ');
    const abilEn = abils.length ? ctx.DATA_EN.abil[p.civ][p.ability || 'basis'][0] : '';
    const tagDe = p.kind === 'bot' ? ' (Bot)' : p.kind === 'ki' ? ' (KI)' : '';
    const tagEn = p.kind === 'bot' ? ' (bot)' : p.kind === 'ki' ? ' (AI)' : '';

    const wantDe = abilDe
        ? `Start ${civDe}${tagDe} (${abilDe}): Macht ${p.power}, Einkommen ${inc.sci} Wissenschaft, ${inc.food} Nahrung, ${inc.coins} Münzen.`
        : `Start ${civDe}${tagDe}: Macht ${p.power}, Einkommen ${inc.sci} Wissenschaft, ${inc.food} Nahrung, ${inc.coins} Münzen.`;
    const wantEn = abilEn
        ? `Start ${civEn}${tagEn} (${abilEn}): power ${p.power}, income ${inc.sci} science, ${inc.food} food, ${inc.coins} coins.`
        : `Start ${civEn}${tagEn}: power ${p.power}, income ${inc.sci} science, ${inc.food} food, ${inc.coins} coins.`;

    const found = startEntries.find(x => x.e.m === wantDe);
    ok(!!found, `DE initial snapshot for player ${i} (${p.civ}/${p.kind})`, found ? found.e.m : wantDe);
    if (found) {
        ok(
            found.idx > headIdx && found.idx < round1Idx,
            `player ${i} snapshot logged after Neues Spiel and before Round 1`,
            `idx=${found.idx}, head=${headIdx}, round1=${round1Idx}`
        );
        const t = found.e.t || [abilDe
            ? {
                k: 'Start %s%s (%s): Macht %s, Einkommen %s Wissenschaft, %s Nahrung, %s Münzen.',
                a: [civDe, tagDe ? [{ k: tagDe, a: [] }] : '', abilDe, p.power, inc.sci, inc.food, inc.coins],
            }
            : {
                k: 'Start %s%s: Macht %s, Einkommen %s Wissenschaft, %s Nahrung, %s Münzen.',
                a: [civDe, tagDe ? [{ k: tagDe, a: [] }] : '', p.power, inc.sci, inc.food, inc.coins],
            }];
        const gotEn = ctx.LOGTEXT.text({ m: found.e.m, t });
        ok(gotEn === wantEn, `EN initial snapshot for player ${i} (${p.civ}/${p.kind})`, gotEn);
    }
}

// ── 3. Named multiplayer human, Marathon drafted abilities, and roman duplicate ──
const S2 = engine.createGame({
    gameConfig: { mapKey: 'random', playerCount: 2, seed: 7, marathon: true },
    players: [
        {
            civ: 'russland',
            kind: 'human',
            name: 'Alice',
            drafted: ['russland:siedler', 'griechenland:basis'],
        },
        {
            civ: 'russland',
            kind: 'ki',
            roman: 'II',
            drafted: ['england:basis', 'wikinger:basis'],
        },
    ],
});
const start2 = S2.log.filter(e => e.m.startsWith('Start '));
ok(start2.length === 2, 'marathon game logs two Start entries', start2.length);
{
    const inc0 = E.income(S2, 0);
    const wantDe0 = `Start Alice (Russland, Siedlertrecks, Günstige Forschung): Macht ${S2.players[0].power}, Einkommen ${inc0.sci} Wissenschaft, ${inc0.food} Nahrung, ${inc0.coins} Münzen.`;
    const wantEn0 = `Start Alice (Russia, Settler trains, Cheap research): power ${S2.players[0].power}, income ${inc0.sci} science, ${inc0.food} food, ${inc0.coins} coins.`;
    const entry0 = start2.find(e => e.m === wantDe0);
    ok(!!entry0, 'DE named marathon player snapshot includes faction and comma-separated abilities', entry0 ? entry0.m : start2.map(e => e.m).join(' | '));
    if (entry0) {
        const gotEn0 = ctx.LOGTEXT.text({
            m: entry0.m,
            t: [{
                k: 'Start %s%s (%s): Macht %s, Einkommen %s Wissenschaft, %s Nahrung, %s Münzen.',
                a: ['Alice', '', 'Russland, Siedlertrecks, Günstige Forschung', S2.players[0].power, inc0.sci, inc0.food, inc0.coins],
            }],
        });
        ok(gotEn0 === wantEn0, 'EN named marathon player snapshot translates faction and both abilities', gotEn0);
    }

    const inc1 = E.income(S2, 1);
    const abilDe1 = E.abilInfos(S2.players[1]).map(a => a.n).join(', ');
    const wantDe1 = `Start Russland II (KI) (${abilDe1}): Macht ${S2.players[1].power}, Einkommen ${inc1.sci} Wissenschaft, ${inc1.food} Nahrung, ${inc1.coins} Münzen.`;
    const entry1 = start2.find(e => e.m === wantDe1);
    ok(!!entry1, 'DE roman duplicate does not repeat faction name', entry1 ? entry1.m : start2.map(e => e.m).join(' | '));
}

console.log(failed ? `\n${failed} check(s) failed` : '\nAll checks passed');
process.exit(failed ? 1 : 0);
