/**
 * client/logtext.js: game-start log header ("Neues Spiel — ...") translates the tile map name
 * and triangle count ("Plättchenkarte (8 Dreiecke)" -> "Tile map (8 triangles)") in English,
 * while leaving German unchanged. Static – no server needed:
 *
 *   node tests/i18n/log-header.test.js
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const read = f => fs.readFileSync(path.join(__dirname, '..', '..', 'client', f), 'utf8');

function makeCtx(lang) {
    const ctx = {
        LANG: lang,
        console,
        DATA_DE: { civ: { griechenland: 'Griechenland', england: 'England' } },
        DATA_EN: { civ: { griechenland: 'Greece', england: 'England' } },
    };
    ctx.window = ctx;
    vm.createContext(ctx);
    vm.runInContext(read('i18n.js'), ctx);
    vm.runInContext(read('logtext.js') + '\nwindow.LOGTEXT = LOGTEXT;', ctx);
    return ctx;
}

const en = makeCtx('en');
const de = makeCtx('de');

let failed = 0;
const ok = (cond, name, info) => {
    console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${info ? '  (' + info + ')' : ''}`);
    if (!cond) failed++;
};

for (const [label, input, want] of [
    [
        '1 vs 1 header with 8 triangles',
        'Neues Spiel — 1 gegen 1: NeuraBot, DonTheBot · Plättchenkarte (8 Dreiecke)',
        'New game — 1 vs 1: NeuraBot, DonTheBot · Tile map (8 triangles)',
    ],
    [
        '3-player header with 9 triangles and easy events',
        'Neues Spiel — Griechenland, England · Plättchenkarte (9 Dreiecke) · Ereignisse (leicht)',
        'New game — Greece, England · Tile map (9 triangles) · events (easy)',
    ],
    [
        '4-player header with 14 triangles and hard events',
        'Neues Spiel — Griechenland, England · Plättchenkarte (14 Dreiecke) · Ereignisse (hart)',
        'New game — Greece, England · Tile map (14 triangles) · events (hard)',
    ],
    [
        'header with bare Plättchenkarte',
        'Neues Spiel — NeuraBot, DonTheBot · Plättchenkarte',
        'New game — NeuraBot, DonTheBot · Tile map',
    ],
    [
        'header with standalone triangle count',
        'Neues Spiel — NeuraBot, DonTheBot · 18 Dreiecke',
        'New game — NeuraBot, DonTheBot · 18 triangles',
    ],
    [
        'custom map containing Plättchenkarte is preserved',
        'Neues Spiel — 1 gegen 1: NeuraBot, DonTheBot · Meine Plättchenkarte',
        'New game — 1 vs 1: NeuraBot, DonTheBot · Meine Plättchenkarte',
    ],
    [
        'custom map containing Plättchenkarte (8 Dreiecke) is preserved',
        'Neues Spiel — 1 gegen 1: NeuraBot, DonTheBot · Meine Plättchenkarte (8 Dreiecke)',
        'New game — 1 vs 1: NeuraBot, DonTheBot · Meine Plättchenkarte (8 Dreiecke)',
    ],
    [
        'custom map containing triangle count is preserved',
        'Neues Spiel — Griechenland, England · Arena 8 Dreiecke · Ereignisse (leicht)',
        'New game — Greece, England · Arena 8 Dreiecke · events (easy)',
    ],
]) {
    const got = en.LOGTEXT.text({ m: input });
    ok(got === want, label, got);
}

// Even if server annotation split the header, template() still translates the whole line
const splitGot = en.LOGTEXT.text({
    m: 'Neues Spiel — 1 gegen 1: NeuraBot, DonTheBot · Plättchenkarte (8 Dreiecke)',
    t: ['Neues Spiel — 1 gegen 1: NeuraBot, DonTheBot', ' · ', 'Plättchenkarte (8 Dreiecke)'],
});
ok(
    splitGot === 'New game — 1 vs 1: NeuraBot, DonTheBot · Tile map (8 triangles)',
    'header with e.t annotation',
    splitGot
);

// German stays untouched
const deInput = 'Neues Spiel — 1 gegen 1: NeuraBot, DonTheBot · Plättchenkarte (8 Dreiecke)';
const deGot = de.LOGTEXT.text({ m: deInput });
ok(deGot === deInput, 'German header unchanged', deGot);

console.log(failed ? `\n${failed} check(s) failed` : '\nAll checks passed');
process.exit(failed ? 1 : 0);
