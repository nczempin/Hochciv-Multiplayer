/**
 * The multiplayer client of the code quality review (security/CODE_QUALITY_REVIEW.md), without a server:
 *
 *   node tests/quality/client.test.js
 *
 *   · CQ-16 mp.js is split into parts (client/mp/): the page loads them right after mp.js in
 *           their order, each part is a plain script, no two declare the same global (the
 *           browser would refuse the second), and together they set up the whole MP
 *   · CQ-15 no empty catch left in the client's parts: what is left says why
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { patch } = require('../../inject');

const ROOT = path.join(__dirname, '..', '..');
const PARTS = ['mp.js', 'client/mp/lobby.js', 'client/mp/game.js', 'client/mp/async.js', 'client/mp/ui.js'];
const src = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
let failed = 0;
const ok = (cond, name, info) => {
    console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${info ? '  (' + info + ')' : ''}`);
    if (!cond) failed++;
};

// ── CQ-16 ────────────────────────────────────────────────────────────────────
{
    ok(fs.readdirSync(path.join(ROOT, 'client/mp')).sort().join() === PARTS.slice(1).map(f => path.basename(f)).sort().join(),
        'CQ-16 client/mp/ holds the parts');
    const html = patch('<html><head></head><body>\n<script src="js/game.js"></script>\n</body></html>', path.join(ROOT, 'HochCiv'));
    const urls = [...html.matchAll(/<script src="([^"?]+)/g)].map(m => m[1]);
    const at = urls.indexOf('js/mp.js');
    ok(at > 0 && urls.slice(at, at + PARTS.length).join() === ['js/mp.js', ...PARTS.slice(1).map(f => '/' + f)].join(),
        'CQ-16 the page loads the parts right after mp.js, in order', urls.slice(at, at + PARTS.length).join(' '));
    ok(urls.indexOf('/client/constants.js') < at && urls.indexOf('/client/alerts.js') > at + PARTS.length - 1,
        'CQ-16 the constants before, the scripts that use MP after all parts');

    let parsed = true;
    for (const f of PARTS) { try { new vm.Script(src(f), { filename: f }); } catch (e) { parsed = false; console.log(f, e.message); } }
    ok(parsed, 'CQ-16 every part is a plain script');

    // top-level declarations of each part (the parts share one global scope)
    const globals = new Map();
    for (const f of PARTS) {
        for (const m of src(f).matchAll(/^(?:const|let|class|function|async function) ([\w$]+)/gm)) {
            globals.set(m[1], [...(globals.get(m[1]) || []), f]);
        }
    }
    const twice = [...globals].filter(([, fs]) => fs.length > 1).map(([n, fs]) => `${n}: ${fs.join(', ')}`);
    ok(globals.size >= 10 && !twice.length, 'CQ-16 no global is declared in two parts', twice.join('; ') || `${globals.size} globals`);
    ok(/^const MP = \{/m.test(src('mp.js')) && PARTS.filter(f => /^Object\.assign\(MP, \{/m.test(src(f))).length === 2
        && !PARTS.slice(1).some(f => /^const MP\b/m.test(src(f))), 'CQ-16 MP is set up in mp.js, lobby.js and ui.js add to it');

    // run the parts in a bare context: MP gets every member, and none is defined twice
    const keys = [];
    const stub = () => new Proxy(function () { }, { get: (t, k) => (k === Symbol.toPrimitive ? () => '' : stub()), apply: () => stub() });
    const ctx = vm.createContext({
        MPUtil: { esc: s => s, api: stub() }, HC_I18N: { t: s => s, tr: s => s }, MP_CONSTANTS: {},
        window: { addEventListener() { } }, document: stub(), location: { search: '', hostname: 'localhost', pathname: '/' },
        localStorage: stub(), navigator: stub(), setInterval: () => 0, setTimeout: () => 0, clearInterval() { }, console,
        URLSearchParams,
    });
    const assign = Object.assign;
    ctx.Object = new Proxy(Object, { get: (t, k) => (k === 'assign' ? (o, ...rest) => { rest.forEach(r => keys.push(...Object.keys(r))); return assign(o, ...rest); } : t[k]) });
    let ran = true;
    for (const f of PARTS) { try { vm.runInContext(src(f), ctx, { filename: f }); } catch (e) { ran = false; console.log(f, e.message); } }
    const MP = vm.runInContext('MP', ctx);
    const base = vm.runInContext('Object.keys(MP)', ctx);
    ok(ran, 'CQ-16 the parts load one after the other');
    const dupes = keys.filter(k => base.filter(b => b === k).length > 1 || keys.filter(x => x === k).length > 1);
    ok(!dupes.length, 'CQ-16 no MP member is defined in two parts', [...new Set(dupes)].join(', '));
    const need = ['connect', 'applyState', 'sendAction', 'showLobby', 'joinWith', 'host', 'startGame', 'logout', 'showAuthModal',
        'drawMainMenuAuth', 'draftMine', 'drawLegalFooter', 'applyLang', 'fitPanels'];
    const missing = need.filter(k => typeof MP[k] !== 'function');
    ok(!missing.length && typeof vm.runInContext('ASYNC.refreshBadge', ctx) === 'function' && typeof vm.runInContext('MAPACCOUNT', ctx) === 'object',
        'CQ-16 MP, ASYNC and MAPACCOUNT are complete', missing.join(', ') || `${Object.keys(MP).length} MP members`);
}

// ── CQ-15 ────────────────────────────────────────────────────────────────────
{
    const empty = PARTS.flatMap(f => src(f).split(/\r?\n/).map((l, i) => [f, i + 1, l]))
        .filter(([, , l]) => /catch\s*(\([^)]*\))?\s*\{\s*\}/.test(l)).map(([f, n]) => `${f}:${n}`);
    ok(!empty.length, 'CQ-15 no empty catch in the client\'s parts', empty.join(', '));
}

console.log(failed ? `\n${failed} FAILED` : '\nall passed');
process.exit(failed ? 1 : 0);
