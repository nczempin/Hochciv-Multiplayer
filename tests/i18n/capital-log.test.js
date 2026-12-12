/**
 * Issue #32: city siege/attack, capture, and destruction log messages distinguish capitals
 * (Hauptstadt / capital) from regular cities (Stadt / city), in both DE and EN.
 * Static – no server needed:
 *
 *   node tests/i18n/capital-log.test.js
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const logtextServer = require('../../utils/logtext');

const root = path.join(__dirname, '..', '..');
const read = (...p) => fs.readFileSync(path.join(root, ...p), 'utf8');

let failed = 0;
const ok = (cond, name, info) => {
    console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${info ? '  (' + info + ')' : ''}`);
    if (!cond) failed++;
};

function makeEngineSandbox(lang) {
    const ctx = {
        LANG: lang,
        console,
        Math,
        Object,
        Array,
        JSON,
        Number,
        String,
        Map,
        Set,
        RegExp,
        window: null,
        localStorage: { getItem: () => lang, setItem: () => {} },
        document: { documentElement: { lang }, querySelectorAll: () => [], getElementById: () => null },
    };
    ctx.window = ctx;
    vm.createContext(ctx);
    vm.runInContext(read('HochCiv', 'js', 'i18n.js'), ctx);
    // Stub minimal helpers used by combatPhase & captureCity
    vm.runInContext(`
        const civs = { a: { n: LANG === 'en' ? 'Rome' : 'Rom' }, b: { n: LANG === 'en' ? 'Greece' : 'Griechenland' } };
        function civOf(p) { return civs[p.civ]; }
        function isAbil() { return false; }
        function has() { return false; }
        const CONQUEST_LOSS = 2;
        function techZahl(p, key, def) { return def; }
        function powerOf() { return 10; }
        function attackersOn(S, pi, city) { return S.armies.filter(a => a.owner === pi && a.r === city.r && a.c === city.c); }
        function attackValue() { return 8; }
        function defenseValue() { return 3; }
        function flankSpotsOf() { return []; }
        function canFlank() { return false; }
        function loseCityWonders() {}
        function takeCityWonders() {}
        function capitalsTaken(p) { return (p.capTaken || []).length; }
        function capitalsToWin() { return 2; }
        function citiesOf(S, pi) { return S.cities.filter(c => c.owner === pi); }
        function cityName(city) { return city.nm || T('Stadt auf %s/%s', city.r, city.c); }
        function cityLabel(S, city) { return \`\${cityName(city)} (\${civOf(S.players[city.owner]).n})\`; }
        function log(S, kind, m) {
            const e = { kind, m };
            if (typeof __annotate === 'function') __annotate(S, e);
            S.log.push(e);
        }
    `, ctx);
    // Load engine.js function definitions (extract combatPhase & captureCity cleanly)
    const engineSrc = read('HochCiv', 'js', 'engine.js');
    const startIdx = engineSrc.indexOf('function combatPhase(');
    const endIdx = engineSrc.indexOf('/* ------------------------------------------------------------ Sieg & Zugende */');
    if (startIdx < 0 || endIdx < 0) throw new Error('Could not locate combatPhase/captureCity in engine.js');
    vm.runInContext(engineSrc.slice(startIdx, endIdx), ctx);
    return ctx;
}

function makeState(cap, pop) {
    return {
        players: [
            { civ: 'a', kind: 'human', capTaken: [] },
            { civ: 'b', kind: 'human', capTaken: [] },
        ],
        cities: [
            { id: 'c1', owner: 1, r: 0, c: 0, cap, pop, nm: cap ? 'Athen' : 'Sparta' },
            { id: 'c2', owner: 0, r: 5, c: 5, cap: true, pop: 5 },
        ],
        armies: [{ owner: 0, r: 0, c: 0 }],
        sieges: {},
        wonders: [],
        log: [],
    };
}

// 1. German engine output (combatPhase + captureCity capture + captureCity destroy)
const de = makeEngineSandbox('de');
{
    const sCap = makeState(true, 4);
    de.combatPhase(sCap, 0);
    ok(sCap.log[0].m === 'Kampf um Hauptstadt Athen (Griechenland): Angriff 8 > Verteidigung 3 (Zug 1/2).',
        'DE siege attack on capital', sCap.log[0].m);

    de.combatPhase(sCap, 0);
    ok(sCap.log[1].m === 'Kampf um Hauptstadt Athen (Griechenland): Angriff 8 > Verteidigung 3 (Zug 2/2).',
        'DE siege attack 2/2 on capital', sCap.log[1].m);
    ok(sCap.log[2].m === 'Rom erobert die Hauptstadt Athen von Griechenland (Bevölkerung 2).',
        'DE capture capital', sCap.log[2].m);

    const sCapDestroy = makeState(true, 2);
    de.captureCity(sCapDestroy, 0, sCapDestroy.cities[0]);
    ok(sCapDestroy.log[0].m === 'Rom zerstört die Hauptstadt Athen von Griechenland.',
        'DE destroy capital', sCapDestroy.log[0].m);

    const sCity = makeState(false, 4);
    de.combatPhase(sCity, 0);
    ok(sCity.log[0].m === 'Kampf um Sparta (Griechenland): Angriff 8 > Verteidigung 3 (Zug 1/2).',
        'DE siege attack on regular city', sCity.log[0].m);

    de.combatPhase(sCity, 0);
    ok(sCity.log[2].m === 'Rom erobert Sparta von Griechenland (Bevölkerung 2).',
        'DE capture regular city', sCity.log[2].m);

    const sCityDestroy = makeState(false, 2);
    de.captureCity(sCityDestroy, 0, sCityDestroy.cities[0]);
    ok(sCityDestroy.log[0].m === 'Rom zerstört Sparta von Griechenland.',
        'DE destroy regular city', sCityDestroy.log[0].m);
}

// 2. Server annotation (utils/logtext.js) + English client rendering (client/i18n.js + client/logtext.js)
const srv = makeEngineSandbox('de');
srv.__annotate = logtextServer.install(srv);

const cli = { console };
cli.window = cli;
vm.createContext(cli);
vm.runInContext(read('HochCiv', 'js', 'i18n.js'), cli);
vm.runInContext("LANG = 'en'; DATA_DE = { civ: { rom: 'Rom', griechenland: 'Griechenland' } };", cli);
vm.runInContext(read('client', 'i18n.js'), cli);
vm.runInContext(read('client', 'logtext.js') + '\nwindow.LOGTEXT = LOGTEXT;', cli);

{
    const sCap = makeState(true, 4);
    srv.combatPhase(sCap, 0);
    srv.combatPhase(sCap, 0);
    ok(cli.LOGTEXT.text(sCap.log[0]) === 'Battle for capital Athen (Greece): attack 8 > defence 3 (turn 1/2).',
        'EN siege attack on capital via logtext', cli.LOGTEXT.text(sCap.log[0]));
    ok(cli.LOGTEXT.text(sCap.log[2]) === 'Rome captures the capital Athen from Greece (population 2).',
        'EN capture capital via logtext', cli.LOGTEXT.text(sCap.log[2]));

    const sCapDestroy = makeState(true, 2);
    srv.captureCity(sCapDestroy, 0, sCapDestroy.cities[0]);
    ok(cli.LOGTEXT.text(sCapDestroy.log[0]) === 'Rome destroys the capital Athen of Greece.',
        'EN destroy capital via logtext', cli.LOGTEXT.text(sCapDestroy.log[0]));

    const sCity = makeState(false, 4);
    srv.combatPhase(sCity, 0);
    srv.combatPhase(sCity, 0);
    ok(cli.LOGTEXT.text(sCity.log[0]) === 'Battle for Sparta (Greece): attack 8 > defence 3 (turn 1/2).',
        'EN siege attack on regular city via logtext', cli.LOGTEXT.text(sCity.log[0]));
    ok(cli.LOGTEXT.text(sCity.log[2]) === 'Rome captures Sparta from Greece (population 2).',
        'EN capture regular city via logtext', cli.LOGTEXT.text(sCity.log[2]));

    const sCityDestroy = makeState(false, 2);
    srv.captureCity(sCityDestroy, 0, sCityDestroy.cities[0]);
    ok(cli.LOGTEXT.text(sCityDestroy.log[0]) === 'Rome destroys Sparta of Greece.',
        'EN destroy regular city via logtext', cli.LOGTEXT.text(sCityDestroy.log[0]));
}

console.log(failed ? `\n${failed} check(s) failed` : '\nAll checks passed');
process.exit(failed ? 1 : 0);
