/**
 * The server's errors as codes (CQ-32 of the code quality review). Static – no server needed:
 *
 *   node tests/quality/codes.test.js
 *
 *   · every fail('code', ...) of the server names a code of client/errors.js, with as many args as
 *     its text has %s
 *   · every code has its English in client/i18n.js (ERRORS), with the same %s, and no code there
 *     is left over
 *   · the server sends no literal error text any more ({ error: '…' }, return '…' of a check)
 *   · the page translates by the code: args too (the engine's refusal in rule), an Error of
 *     MPUtil.api, an older answer without a code by its text; German shows the server's text
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { execSync } = require('child_process');
const { fail, is } = require('../../utils/errors');

const ROOT = path.join(__dirname, '..', '..');
const read = (f, enc = 'utf8') => fs.readFileSync(path.join(ROOT, f), enc);
const DE = require('../../client/errors');
let failed = 0;
const ok = (cond, name, info) => {
    console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${info ? '  (' + info + ')' : ''}`);
    if (!cond) failed++;
};
const holes = s => (s.match(/%s/g) || []).length;

// the server's own files (engine-adapter.js is not valid UTF-8 as a whole: latin1 keeps its ASCII)
const SERVER = execSync('git ls-files "*.js"', { cwd: ROOT }).toString().split('\n').filter(f => f
    && !/^(HochCiv|tests\/|client\/|activity\/|scripts\/|migrations\/|mp\.js$|inject\.js$)/.test(f));
const sources = SERVER.map(f => [f, read(f, 'latin1')]);

/** The args of the call that starts at `from` (just after its '('): how many, at the top level. */
function argCount(src, from) {
    let depth = 0, n = 1, quote = null;
    for (let i = from; i < src.length; i++) {
        const ch = src[i];
        if (quote) { if (ch === '\\') i++; else if (ch === quote) quote = null; continue; }
        if (ch === "'" || ch === '"' || ch === '`') quote = ch;
        else if ('([{'.includes(ch)) depth++;
        else if (')]}'.includes(ch)) { if (!depth) return n; depth--; }
        else if (ch === ',' && !depth) n++;
    }
    return n;
}

// ── the server's calls ──────────────────────────────────────────────────────────────────
{
    const unknown = [], wrongArgs = [];
    let calls = 0;
    for (const [f, src] of sources) {
        for (const m of src.matchAll(/\bfail\('([a-z_]+)'/g)) {
            calls++;
            const code = m[1];
            if (!(code in DE)) { unknown.push(`${f}: ${code}`); continue; }
            const args = argCount(src, m.index + 5) - 1;
            if (args !== holes(DE[code])) wrongArgs.push(`${f}: ${code} with ${args} of ${holes(DE[code])}`);
        }
    }
    ok(calls > 300, 'the server answers with fail(code)', String(calls));
    ok(!unknown.length, 'every code the server uses is in client/errors.js', unknown.join(' | '));
    ok(!wrongArgs.length, 'every fail() has as many args as its text has %s', wrongArgs.join(' | '));
    let threw = false;
    try { fail('no_such_code'); } catch { threw = true; }
    ok(threw, 'an unknown code is a bug: fail() throws');
    const r = fail('map_empire_range', 2, 4);
    ok(r.code === 'map_empire_range' && r.error === DE.map_empire_range.replace('%s', '2').replace('%s', '4') && r.args.join() === '2,4' && is(r, 'map_empire_range'),
        'fail(): code, the German text filled in order, args as strings', JSON.stringify(r));
    ok(!('args' in fail('game_not_found')), 'fail(): no args without placeholders');
}

// ── no literal error texts left ─────────────────────────────────────────────────────────
{
    // internal reports of the shutdown conversion (logged, not shown to players)
    const INTERNAL = new Set(['no account', 'account gone']);
    const left = [];
    for (const [f, src] of sources) {
        if (f === 'utils/errors.js') continue;   // fail() itself: its comment shows what it returns
        for (const m of src.matchAll(/\berror:\s*(['"`])((?:(?!\1)[^\\\n]|\\.)*)\1/g))
            if (!INTERNAL.has(m[2])) left.push(`${f}: ${m[2]}`);
        for (const m of src.matchAll(/\breturn\s+(['`])([A-ZÃ][^'`\n]*[.!])\1\s*;/g)) left.push(`${f}: return ${m[2]}`);
        for (const m of src.matchAll(/\bconst\s+[A-Z_]+\s*=\s*(['`])([A-ZÃ][^'`\n]*[.!])\1\s*;/g)) left.push(`${f}: const ${m[2]}`);
        for (const m of src.matchAll(/requireLogin\('([^']*)'\)|requireCapability\('[^']*',\s*'([^']*)'\)/g)) {
            const code = m[1] || m[2];
            if (!(code in DE)) left.push(`${f}: ${m[0]}`);
        }
    }
    ok(!left.length, 'the server sends no literal error text', left.slice(0, 5).map(s => Buffer.from(s, 'latin1').toString('utf8')).join(' | '));
}

// ── the page: English by code ───────────────────────────────────────────────────────────
function page(lang) {
    const ctx = { LANG: lang, console };
    ctx.window = ctx;
    vm.createContext(ctx);
    vm.runInContext(read('client/errors.js'), ctx);
    vm.runInContext(read('client/i18n.js'), ctx);
    return ctx.HC_I18N;
}
{
    const I = page('en');
    const EN = I.ERRORS;
    const missing = Object.keys(DE).filter(k => !(k in EN));
    const extra = Object.keys(EN).filter(k => !(k in DE));
    const holesDiffer = Object.keys(DE).filter(k => k in EN && holes(EN[k]) !== holes(DE[k]));
    ok(!missing.length, 'every code has its English (client/i18n.js ERRORS)', missing.join(' | '));
    ok(!extra.length, 'no English for a code that is gone', extra.join(' | '));
    ok(!holesDiffer.length, 'English and German have the same %s', holesDiffer.join(' | '));
    const doubled = Object.values(DE).filter(t => Object.prototype.hasOwnProperty.call(I.EN, t));
    ok(!doubled.length, 'no error text keeps a German key in EN as well', doubled.slice(0, 5).join(' | '));

    const r = fail('map_empire_range', 2, 4);
    ok(I.tr(r) === EN.map_empire_range.replace('%s', '2').replace('%s', '4'), 'tr(): by the code, args filled in', I.tr(r));
    const engine = fail('rule', DE.not_your_turn);
    ok(I.tr(engine) === EN.not_your_turn, 'tr(): rule – the engine\'s text, translated too', I.tr(engine));
    const err = Object.assign(new Error(DE.game_not_found), { code: 'game_not_found' });
    ok(I.tr(err) === EN.game_not_found, 'tr(): an Error of MPUtil.api by its code', I.tr(err));
    ok(I.tr({ error: DE.game_not_found }) === EN.game_not_found && I.tr(DE.game_not_found) === EN.game_not_found,
        'tr(): an answer without a code, or just the text: by the text');
    const custom = fail('custom_map', DE.not_your_turn);
    ok(I.tr(custom) === EN.custom_map.replace('%s', EN.not_your_turn), 'tr(): an engine refusal inside a message', I.tr(custom));
    ok(I.t(DE.game_not_found) === EN.game_not_found, 't(): a client text that is also a server error');
    ok(!I.missing().length, 'nothing reported missing', I.missing().join(' | '));

    const G = page('de');
    ok(G.tr(r) === r.error && G.tr(err) === DE.game_not_found, 'German: the server\'s text');
}

console.log(failed ? `\n${failed} FAILED` : '\nall passed');
process.exit(failed ? 1 : 0);
