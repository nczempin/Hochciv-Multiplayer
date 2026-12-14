/**
 * Unit tests for custom faction power model, validation, arithmetic evaluator,
 * revisions/pinning, JSON import/export, and consistency with POWER_EFFECT_DEFS (#33, #34).
 *
 *   node tests/civs/custom-power-editor.test.js
 */
const vm = require('vm');
const engine = require('../../engine-adapter');
const CP = require('../../utils/custom-powers');
const CPBrowser = require('../../client/custom-powers');

let failed = 0;
const ok = (cond, name, info) => {
    console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${!cond && info ? '  (' + info + ')' : ''}`);
    if (!cond) failed++;
};

const E = engine.getEngine();
const readConst = name => vm.runInContext(name, E);
const CIV_BY_KEY = readConst('CIV_BY_KEY');
const TECHS = readConst('TECHS');
const engineCivs = Object.keys(CIV_BY_KEY);
const engineTechs = TECHS.map(t => t.k);

// ── 1. Module re-export & consistency with POWER_EFFECT_DEFS ────────────────
ok(CP === CPBrowser, 'utils/custom-powers.js re-exports client/custom-powers.js');

const defs = E.powerDefs();
const missingCivs = engineCivs.filter(c => !CP.DEFAULT_CIVS.includes(c));
const missingTechs = engineTechs.filter(t => !CP.DEFAULT_TECHS.includes(t));
ok(missingCivs.length === 0, 'DEFAULT_CIVS includes all engine civs', missingCivs.join(','));
ok(missingTechs.length === 0, 'DEFAULT_TECHS includes all engine techs', missingTechs.join(','));

// Every effect kind in POWER_EFFECT_DEFS must be supported by CustomPowers
for (const [id, def] of Object.entries(defs)) {
    const converted = CP.createFromEngineDef(def);
    const v = CP.validatePower(converted, { knownCivs: engineCivs, knownTechs: engineTechs });
    ok(v.valid, `engine def '${id}' converts cleanly and validates`, v.errors.join('; '));
    ok(converted.effects.length === def.effects.length, `engine def '${id}' preserves all ${def.effects.length} effects`);
}

// Reproducing Venice's Lagoon Republic specifically
const veniceDef = E.powerDefById('venedig:basis');
const venicePower = CP.createFromEngineDef(veniceDef);
ok(venicePower.id === 'venedig:basis', 'Venice power reproduces id venedig:basis');
ok(venicePower.name === 'Lagunenrepublik', 'Venice power reproduces label Lagunenrepublik');
ok(venicePower.civ === 'venedig', 'Venice power reproduces civ venedig');
ok(venicePower.effects.some(e => e.kind === 'alwaysActiveTech' && e.tech === 'kolonialismus' && e.stack === true && e.claimsPerRound === 3), 'Venice reproduces alwaysActiveTech kolonialismus');
ok(venicePower.effects.some(e => e.kind === 'disableAction' && e.action === 'foundCity'), 'Venice reproduces disableAction foundCity');
ok(venicePower.effects.some(e => e.kind === 'overrideActionCost' && e.action === 'growCity' && e.cost.food === 0 && e.cost.coins === 0), 'Venice reproduces overrideActionCost growCity {0,0}');

// ── 2. CRUD & revisions & pinning ───────────────────────────────────────────
const store = CP.createStore();
ok(store.listPowers().length === 0, 'empty store starts with 0 powers');

const sciencePower = {
    id: 'custom:scholar_city',
    name: 'Gelehrtenstadt',
    description: 'Wissenschaft aus Hauptstadt-Bevölkerung',
    civ: 'griechenland',
    effects: [
        {
            kind: 'formulaBonus',
            target: 'science',
            expression: 'floor(capitalPop / 2)',
            min: 0,
            max: 6,
        },
    ],
};

const created = store.createPower(sciencePower);
ok(created.ok && created.power.revision === 1, 'createPower creates rev 1', created.errors.join('; '));
ok(store.getPower('custom:scholar_city').name === 'Gelehrtenstadt', 'getPower returns created power');

const dup = store.createPower(sciencePower);
ok(!dup.ok, 'createPower rejects duplicate id');

const updated = store.updatePower('custom:scholar_city', { name: 'Akademiestadt' });
ok(updated.ok && updated.power.revision === 2 && updated.power.name === 'Akademiestadt', 'updatePower increments revision to 2');

const revs = store.getRevisions('custom:scholar_city');
ok(revs.length === 2 && revs[0].name === 'Gelehrtenstadt' && revs[1].name === 'Akademiestadt', 'getRevisions retains both revisions');

const pinned = store.pinPower('custom:scholar_city');
ok(pinned.pinned === true && Object.isFrozen(pinned) && Object.isFrozen(pinned.effects), 'pinPower returns deeply frozen snapshot');
store.updatePower('custom:scholar_city', { name: 'Spätere Änderung' });
ok(pinned.name === 'Akademiestadt' && pinned.revision === 2, 'later edits do not mutate pinned definition');

ok(store.deletePower('custom:scholar_city') === true, 'deletePower removes existing power');
ok(store.deletePower('custom:scholar_city') === false, 'deletePower returns false for missing power');
ok(store.getPower('custom:scholar_city') === null, 'getPower returns null after delete');

// ── 3. Schema & parameter validation (negative cases) ───────────────────────
const invalidCases = [
    ['null power', null],
    ['bad id format', { ...sciencePower, id: 'Invalid ID!' }],
    ['empty name', { ...sciencePower, name: '   ' }],
    ['unknown civ', { ...sciencePower, civ: 'atlantis' }],
    ['empty effects', { ...sciencePower, effects: [] }],
    ['unknown effect hook', { ...sciencePower, effects: [{ kind: 'execArbitraryCode', code: '1+1' }] }],
    ['unknown extra param', { ...sciencePower, effects: [{ kind: 'disableAction', action: 'foundCity', reason: 'x', extra: true }] }],
    ['unknown action', { ...sciencePower, effects: [{ kind: 'disableAction', action: 'nukeWorld', reason: 'x' }] }],
    ['empty disableAction reason', { ...sciencePower, effects: [{ kind: 'disableAction', action: 'foundCity', reason: '' }] }],
    ['unknown tech', { ...sciencePower, effects: [{ kind: 'alwaysActiveTech', tech: 'quantum_magic', stack: true, claimsPerRound: 2, keepsTechResearchable: true }] }],
    ['non-boolean stack', { ...sciencePower, effects: [{ kind: 'alwaysActiveTech', tech: 'kolonialismus', stack: 'yes', claimsPerRound: 2, keepsTechResearchable: true }] }],
    ['float claimsPerRound', { ...sciencePower, effects: [{ kind: 'alwaysActiveTech', tech: 'kolonialismus', stack: true, claimsPerRound: 2.5, keepsTechResearchable: true }] }],
    ['zero claimsPerRound', { ...sciencePower, effects: [{ kind: 'alwaysActiveTech', tech: 'kolonialismus', stack: true, claimsPerRound: 0, keepsTechResearchable: true }] }],
    ['negative override cost', { ...sciencePower, effects: [{ kind: 'overrideActionCost', action: 'growCity', cost: { food: -1, coins: 0 } }] }],
    ['unknown cost field', { ...sciencePower, effects: [{ kind: 'overrideActionCost', action: 'growCity', cost: { food: 0, coins: 0, mana: 5 } }] }],
    ['duplicate effects', { ...sciencePower, effects: [
        { kind: 'disableAction', action: 'foundCity', reason: 'a' },
        { kind: 'disableAction', action: 'foundCity', reason: 'b' },
    ] }],
    ['unknown resource target', { ...sciencePower, effects: [{ kind: 'formulaBonus', target: 'gold', expression: '1 + 1' }] }],
    ['min > max', { ...sciencePower, effects: [{ kind: 'formulaBonus', target: 'science', expression: 'capitalPop', min: 5, max: 2 }] }],
    ['unknown variable in expr', { ...sciencePower, effects: [{ kind: 'formulaBonus', target: 'science', expression: 'secretVar + 1' }] }],
    ['unknown function in expr', { ...sciencePower, effects: [{ kind: 'formulaBonus', target: 'science', expression: 'eval(1)' }] }],
    ['injection attempt in expr', { ...sciencePower, effects: [{ kind: 'formulaBonus', target: 'science', expression: 'process.exit(1)' }] }],
];

for (const [label, payload] of invalidCases) {
    const res = CP.validatePower(payload);
    ok(!res.valid && res.errors.length > 0, `rejects invalid power: ${label}`, res.valid ? 'unexpectedly valid' : '');
}

// ── 4. Bounded arithmetic evaluator ─────────────────────────────────────────
ok(CP.evaluateFormula('floor(capitalPop / 2)', { capitalPop: 7 }, { min: 0, max: 6 }) === 3, 'floor(capitalPop/2) with cap=7 => 3');
ok(CP.evaluateFormula('floor(capitalPop / 2)', { capitalPop: 20 }, { min: 0, max: 6 }) === 6, 'bounds clamp result to max 6');
ok(CP.evaluateFormula('ceil(techCount * 0.5)', { techCount: 5 }) === 3, 'ceil(techCount * 0.5) with 5 => 3');
ok(CP.evaluateFormula('round((combatSuperiority + 1) / 2)', { combatSuperiority: 2 }) === 2, 'round((combatSuperiority+1)/2) with 2 => 2');
ok(CP.evaluateFormula('min(max(totalPop - 3, 0), 8)', { totalPop: 2 }) === 0, 'min/max lower clamp');
ok(CP.evaluateFormula('min(max(totalPop - 3, 0), 8)', { totalPop: 20 }) === 8, 'min/max upper clamp');
ok(CP.evaluateFormula('10 / 0', {}) === 0, 'division by zero safely yields 0');
ok(CP.evaluateFormula('1', {}, { min: 20000, max: 30000 }) === 10000, 'MAX_RESULT_ABS clamps result after user min bound');
ok(CP.evaluateFormula('1', {}, { min: -30000, max: -20000 }) === -10000, 'MAX_RESULT_ABS clamps result after user max bound');
ok(CP.VALID_ACTIONS.includes('research') && !CP.VALID_ACTIONS.includes('researchTech') && !CP.VALID_ACTIONS.includes('attack'), 'VALID_ACTIONS exposes research and omits unsupported researchTech/attack');
ok(CP.validateExpression('floor(capitalPop / 2)').valid === true, 'valid expression accepted');
ok(CP.validateExpression('floor()').valid === false, 'missing function args rejected');
ok(CP.validateExpression('(capitalPop + 1').valid === false, 'unclosed parenthesis rejected');

// ── 5. Export / import JSON round-trip ──────────────────────────────────────
const exported = CP.exportPower(venicePower);
const imported = CP.importPower(exported);
ok(imported.ok, 'exportPower -> importPower round-trip succeeds', imported.errors.join('; '));
ok(imported.power.id === venicePower.id && imported.power.effects.length === venicePower.effects.length, 'round-trip preserves id and effects');

const badJson = CP.importPower('{not valid json');
ok(!badJson.ok && badJson.errors.length > 0, 'importPower rejects malformed JSON');

const badHookJson = CP.importPower(JSON.stringify({ ...sciencePower, effects: [{ kind: 'bogusHook' }] }));
ok(!badHookJson.ok, 'importPower rejects unknown hook in JSON');

const colJson = CP.exportCollection([venicePower, sciencePower]);
const colImp = CP.importCollection(colJson);
ok(colImp.ok && colImp.powers.length === 2, 'exportCollection -> importCollection round-trip preserves 2 powers');

const revStore = CP.createStore();
revStore.createPower(sciencePower);
revStore.updatePower('custom:scholar_city', { name: 'Akademie v2' });
const savedJson = revStore.exportJson();
const loadedCol = CP.importCollection(savedJson);
const restoredStore = CP.createStore(loadedCol.powers, { revisions: loadedCol.revisions });
const restoredPower = restoredStore.getPower('custom:scholar_city');
const restoredRevs = restoredStore.getRevisions('custom:scholar_city');
ok(loadedCol.ok && restoredPower && restoredPower.revision === 2, 'store export/import preserves revision number');
ok(restoredRevs.length === 2 && restoredRevs[0].name === 'Gelehrtenstadt' && restoredRevs[1].name === 'Akademie v2', 'store export/import preserves revision history snapshots');

const emptyImp = CP.importCollection(CP.exportCollection([]));
ok(emptyImp.ok && emptyImp.powers.length === 0, 'empty collection export/import succeeds with 0 powers');

// ── 6. Human-readable rule preview ──────────────────────────────────────────
const previewDe = CP.describePower(venicePower, 'de');
const previewEn = CP.describePower(venicePower, 'en');
ok(previewDe.includes('Lagunenrepublik') && previewDe.includes('kolonialismus') && previewDe.includes('foundCity'), 'DE preview includes name, tech, and action');
ok(previewEn.includes('Always-active tech') && previewEn.includes('Disables action') && previewEn.includes('Overrides cost'), 'EN preview includes readable effect descriptions');

console.log(failed ? `\n${failed} check(s) failed` : '\nAll checks passed');
process.exit(failed ? 1 : 0);
