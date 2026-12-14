/**
 * Structured faction power effect definitions (issue #33) and Venice's Lagoon Republic migration.
 * Runs without a server or docker setup:
 *
 *   node tests/civs/faction-power-defs.test.js
 */
const vm = require('vm');
const engine = require('../../engine-adapter');

let failed = 0;
const ok = (cond, name, info) => {
    console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${!cond && info ? '  (' + info + ')' : ''}`);
    if (!cond) failed++;
};

const E = engine.getEngine();
const readConst = name => vm.runInContext(name, E);
const CIV_BY_KEY = readConst('CIV_BY_KEY');
const TECHS = readConst('TECHS');
const VENICE_CLAIMS = readConst('VENICE_CLAIMS');
const COLONY_CLAIMS = readConst('COLONY_CLAIMS');

const newGame = (civs = ['venedig', 'england'], seed = 17) => engine.createGame({
    gameConfig: { mapKey: 'random', playerCount: civs.length, seed, expCivs: true },
    players: civs.map(civ => ({ civ, ability: 'basis', kind: 'human' })),
});

const cityAt = readConst('cityAt');
const tileKey = readConst('key');

// Helper: find free grass tile far from existing cities
function findFreeTile(S, predicate) {
    for (let r = 0; r < S.map.rows.length; r++) {
        for (let c = 0; c < S.map.rows[r].length; c++) {
            const t = S.map.rows[r][c];
            if (t !== 'G' && t !== 'F' && t !== 'W') continue;
            if (cityAt(S, r, c)) continue;
            if (S.players.some((_, i) => E.controlledTiles(S, i).has(tileKey(r, c)))) continue;
            if (!predicate || predicate(r, c, t)) return [r, c];
        }
    }
    return null;
}

// ── 1. Schema completeness, uniqueness & civ/ability consistency ────────────
const defs = E.powerDefs();
ok(defs && typeof defs === 'object', 'powerDefs() returns POWER_EFFECT_DEFS object');

const ids = Object.keys(defs);
ok(ids.length >= 1, 'at least one power definition exists', ids.join(','));
ok(ids.includes('venedig:basis'), 'venedig:basis definition is present');

const seenIds = new Set();
const VALID_EFFECT_KINDS = new Set(['alwaysActiveTech', 'disableAction', 'overrideActionCost']);

for (const key of ids) {
    const def = defs[key];
    ok(def.id === key, `${key}: id matches registry key`, `${def.id} vs ${key}`);
    ok(!seenIds.has(def.id), `${key}: id is unique`);
    seenIds.add(def.id);

    ok(typeof def.civ === 'string' && def.civ.length > 0, `${key}: civ is non-empty string`);
    ok(typeof def.ability === 'string' && def.ability.length > 0, `${key}: ability is non-empty string`);
    ok(def.id === `${def.civ}:${def.ability}`, `${key}: id matches civ:ability`);
    ok(typeof def.label === 'string' && def.label.length > 0, `${key}: label is non-empty string`);
    ok(typeof def.category === 'string' && def.category.length > 0, `${key}: category is non-empty string`);
    ok(Array.isArray(def.compatibleCivs) && def.compatibleCivs.length > 0, `${key}: compatibleCivs is non-empty array`);
    ok(Array.isArray(def.compatibleModes) && def.compatibleModes.length > 0, `${key}: compatibleModes is non-empty array`);
    ok(Array.isArray(def.effects) && def.effects.length > 0, `${key}: effects is non-empty array`);

    // Consistency with CIV_BY_KEY
    const civ = CIV_BY_KEY[def.civ];
    ok(!!civ, `${key}: civ exists in CIV_BY_KEY`);
    const abil = civ && civ.abilities.find(a => a.k === def.ability);
    ok(!!abil, `${key}: ability exists in CIV_BY_KEY[${def.civ}].abilities`);
    ok(abil && def.label === abil.n, `${key}: label matches civs.js ability name`, `${def.label} vs ${abil && abil.n}`);
    ok(def.compatibleCivs.every(ck => !!CIV_BY_KEY[ck]), `${key}: all compatibleCivs exist in CIV_BY_KEY`);

    // Effect uniqueness & shape
    const effKeys = new Set();
    for (const eff of def.effects) {
        ok(VALID_EFFECT_KINDS.has(eff.kind), `${key}: known effect kind`, eff.kind);
        const effKey = `${eff.kind}:${eff.action || eff.tech || ''}`;
        ok(!effKeys.has(effKey), `${key}: no duplicate effect ${effKey}`);
        effKeys.add(effKey);

        if (eff.kind === 'alwaysActiveTech') {
            ok(TECHS.some(t => t.k === eff.tech), `${key}: alwaysActiveTech ${eff.tech} exists in TECHS`);
            ok(typeof eff.stack === 'boolean', `${key}: alwaysActiveTech has boolean stack`);
            ok(typeof eff.claimsPerRound === 'number' && eff.claimsPerRound > 0, `${key}: alwaysActiveTech has positive claimsPerRound`);
            ok(eff.keepsTechResearchable === true, `${key}: alwaysActiveTech keeps tech researchable`);
        } else if (eff.kind === 'disableAction') {
            ok(typeof eff.action === 'string' && eff.action.length > 0, `${key}: disableAction has action`);
            ok(typeof eff.reason === 'string' && eff.reason.length > 0, `${key}: disableAction has reason`);
        } else if (eff.kind === 'overrideActionCost') {
            ok(typeof eff.action === 'string' && eff.action.length > 0, `${key}: overrideActionCost has action`);
            ok(eff.cost && typeof eff.cost.food === 'number' && typeof eff.cost.coins === 'number', `${key}: overrideActionCost has numeric food/coins`);
        }
    }
}

// ── 2. Lookup helpers ───────────────────────────────────────────────────────
const vDef = E.powerDefById('venedig:basis');
ok(vDef === defs['venedig:basis'], 'powerDefById returns matching definition');
ok(E.powerDefById('unknown:power') === null, 'powerDefById returns null for unknown id');
ok(E.powerEffectsOf(null).length === 0, 'powerEffectsOf(null) returns []');
ok(E.powerEffectsOf({ civ: 'venedig', kind: 'bot', ability: 'basis' }).length === 0, 'powerEffectsOf ignores bots');
ok(E.powerEffectsOf({ civ: 'england', kind: 'human', ability: 'basis' }).length === 0, 'powerEffectsOf returns [] for unmigrated civ');
ok(E.powerEffectsOf({ civ: 'england', kind: 'human', drafted: ['venedig:basis'] }).length === 0, 'powerEffectsOf enforces requiresCiv');
ok(E.powerEffectsOf({ civ: 'venedig', kind: 'human', ability: 'basis' }).length === 3, 'powerEffectsOf returns 3 effects for Venice');
ok(E.powerEffectsOf({ civ: 'venedig', kind: 'human', ability: 'basis' }, 'alwaysActiveTech').length === 1, 'powerEffectsOf filters by kind');
ok(E.powerActionDisabled({ civ: 'venedig', kind: 'human', ability: 'basis' }, 'foundCity').reason === 'Venedig gründet keine Städte.', 'powerActionDisabled returns foundCity block');
ok(E.powerActionDisabled({ civ: 'england', kind: 'human', ability: 'basis' }, 'foundCity') === null, 'powerActionDisabled returns null for England');
const gOv = E.powerCostOverride({ civ: 'venedig', kind: 'human', ability: 'basis' }, 'growCity');
ok(gOv && gOv.cost.food === 0 && gOv.cost.coins === 0, 'powerCostOverride returns {0,0} for Venice growCity');
ok(E.powerClaimMax({ civ: 'venedig', kind: 'human', ability: 'basis' }, 'kolonialismus', 0) === VENICE_CLAIMS, 'powerClaimMax returns 3 before tech');
ok(E.powerClaimMax({ civ: 'venedig', kind: 'human', ability: 'basis' }, 'kolonialismus', COLONY_CLAIMS) === COLONY_CLAIMS + VENICE_CLAIMS, 'powerClaimMax stacks to 6 with tech');

// ── 3. Venice gameplay: Colonialism stacking, shared counter & research ─────
const S = newGame(['venedig', 'england'], 23);
const vi = S.players.findIndex(p => p.civ === 'venedig');
const ei = S.players.findIndex(p => p.civ === 'england');
S.cur = vi;
const vp = S.players[vi];
const ep = S.players[ei];

ok(E.abilitiesOf(vp)[0] === 'venedig:basis', 'Venice keeps existing ability ID venedig:basis');
ok(readConst('isVenice')(vp) === true && readConst('isVenice')(ep) === false, 'isVenice matches Venice only');
const has = readConst('has');
ok(!has(vp, 'kolonialismus'), 'Colonialism is NOT pre-added to Venice techs');
ok(E.claimMax(S, vi) === 3, 'Venice has 3 claims/round before Colonialism');
ok(E.claimsLeft(S, vi) === 3, 'Venice starts with 3 claims left');
ok(E.claimMax(S, ei) === 0, 'England has 0 claims/round without Colonialism');

// Verify Colonialism remains researchable (not already owned)
ok(TECHS.some(t => t.k === 'kolonialismus') && !vp.techs.kolonialismus, 'Colonialism stays available to research');

// Claim 3 tiles using the existing Claim Hex action
const claimed = [];
for (let i = 0; i < 3; i++) {
    const spot = findFreeTile(S);
    ok(!!spot, `found unowned tile ${i + 1} to claim`);
    const err = engine.applyAction(S, vi, 'claimTile', { r: spot[0], c: spot[1] }, null);
    ok(!err, `Venice claims tile ${i + 1}`, err);
    claimed.push(spot);
}
ok(E.claimsLeft(S, vi) === 0, '0 claims left after 3 claims');
ok(vp.claimCount === 3 && vp.claimRound === S.round, 'shared claim counter tracks 3 claims');
const spot4 = findFreeTile(S);
const err4 = engine.applyAction(S, vi, 'claimTile', { r: spot4[0], c: spot4[1] }, null);
ok(!!err4 && err4.code === 'rule' && String(err4.error || '').includes('3'), '4th claim refused before researching Colonialism', JSON.stringify(err4));

// Research Colonialism via the real research action in the same round -> stacks to 6 with shared counter
const colTech = TECHS.find(t => t.k === 'kolonialismus');
vp.avail.kolonialismus = true;
ok(E.researchable(S, vi).some(t => t.k === 'kolonialismus'), 'Colonialism is offered by researchable()');
vp.res.sci = E.techCost(S, vi, colTech);
const rErr = engine.applyAction(S, vi, 'research', { tech: 'kolonialismus' }, null);
ok(!rErr && has(vp, 'kolonialismus'), 'Venice researches Colonialism via applyAction', rErr);
ok(E.claimMax(S, vi) === 6, 'Venice has 6 claims/round after Colonialism');
ok(E.claimsLeft(S, vi) === 3, 'shared counter leaves 3 claims after Colonialism (6 - 3)');
for (let i = 0; i < 3; i++) {
    const spot = findFreeTile(S);
    const err = engine.applyAction(S, vi, 'claimTile', { r: spot[0], c: spot[1] }, null);
    ok(!err, `Venice claims extra tile ${i + 4} after Colonialism`, err);
}
ok(E.claimsLeft(S, vi) === 0 && vp.claimCount === 6, '0 claims left and counter=6 after 6 claims');
const spot7 = findFreeTile(S);
const err7 = engine.applyAction(S, vi, 'claimTile', { r: spot7[0], c: spot7[1] }, null);
ok(!!err7 && err7.code === 'rule' && String(err7.error || '').includes('6'), '7th claim refused after Colonialism', JSON.stringify(err7));

// ── 4. Save / reload round-trip compatibility ───────────────────────────────
const reloaded = JSON.parse(JSON.stringify(S));
ok(E.claimMax(reloaded, vi) === 6, 'after reload: claimMax is still 6');
ok(E.claimsLeft(reloaded, vi) === 0, 'after reload: claimsLeft is still 0');
ok(reloaded.bought[vi].length === 6, 'after reload: all 6 claimed tiles persisted in S.bought');
ok(reloaded.players[vi].claimCount === 6 && reloaded.players[vi].claimRound === reloaded.round, 'after reload: shared claim counter persisted');
ok(E.abilitiesOf(reloaded.players[vi])[0] === 'venedig:basis', 'after reload: ability ID preserved');

// ── 5. Found City disabled ──────────────────────────────────────────────────
const fSpot = findFreeTile(S, (r, c, t) => t === 'G');
const fErr = E.foundSiteError(S, vi, fSpot[0], fSpot[1]);
ok(fErr === 'Venedig gründet keine Städte.', 'Venice foundSiteError blocks founding with existing message', fErr);
const cfErr = E.canFound(S, vi, fSpot[0], fSpot[1]);
ok(cfErr === 'Venedig gründet keine Städte.', 'Venice canFound blocks founding with existing message', cfErr);

// England is not blocked by disableAction
ok(E.foundSiteError(S, ei, fSpot[0], fSpot[1]) !== 'Venedig gründet keine Städte.', 'England is not blocked by Venice foundCity rule');

// ── 6. Grow City zero cost + preserved limits & sustainability ──────────────
const cSpot = findFreeTile(S, (r, c, t) => t === 'G');
const city = { id: S.nextId++, owner: vi, r: cSpot[0], c: cSpot[1], pop: 2, cap: true, grown: 0, born: 0 };
S.cities.push(city);
vp.res = { sci: 0, food: 0, coins: 0 };

const gp = E.growPrice(S, vi, city);
ok(gp.food === 0 && gp.coins === 0, 'Venice growPrice is { food: 0, coins: 0 }', JSON.stringify(gp));
// Mutating returned object must not mutate POWER_EFFECT_DEFS
gp.food = 99;
ok(E.growPrice(S, vi, city).food === 0, 'mutating growPrice return value does not affect POWER_EFFECT_DEFS');

const gc = E.growCost(S, vi, city);
ok(gc.food === 0 && gc.coins === 0, 'Venice growCost is { food: 0, coins: 0 }', JSON.stringify(gc));

// Ensure city can grow sustainably (set food income high enough via farms/tile or test normal grow)
const eCity = { id: S.nextId++, owner: ei, r: (cSpot[0] + 5) % S.map.rows.length, c: cSpot[1], pop: 2, cap: true, grown: 0, born: 0 };
const egp = E.growPrice(S, ei, eCity);
ok(egp.food > 0 && egp.coins > 0, 'England growPrice remains non-zero', JSON.stringify(egp));

// Growth limit: born this round
city.born = S.round;
ok(!!E.canGrow(S, vi, city), 'Venice cannot grow a city born this round', E.canGrow(S, vi, city));
city.born = 0;

// Growth limit: storm surge (noGrow)
city.noGrow = S.round;
const ngErr = E.canGrow(S, vi, city);
ok(!!ngErr && ngErr.includes('Sturmflut'), 'Venice respects noGrow sustainability/event block', ngErr);
delete city.noGrow;

// Enable a feeding technology so the positive fixture is guaranteed to allow growth
const prevTechs = { ...vp.techs };
vp.techs.gentechnik = true;
const canGrowErr = E.canGrow(S, vi, city);
ok(!canGrowErr, 'Venice canGrow succeeds with 0 food and 0 coins', canGrowErr);
const gErr = E.growCity(S, vi, city);
ok(!gErr && city.pop === 3, 'Venice grows city for 0 food and 0 coins', gErr);
const gErr2 = E.growCity(S, vi, city);
ok(!gErr2 && city.pop === 4, 'Venice grows same city a second time in one round (VENICE_GROWTH)', gErr2);
const gErr3 = E.canGrow(S, vi, city);
ok(!!gErr3, 'Venice cannot grow the same city a third time in one round', gErr3);

// Restore original technologies before the separate huge-city sustainability check
vp.techs = prevTechs;

// Check food sustainability check explicitly with a huge pop city
const hugeCity = { id: S.nextId++, owner: vi, r: cSpot[0], c: cSpot[1], pop: 20, cap: true, grown: 0, born: 0 };
S.cities[S.cities.indexOf(city)] = hugeCity;
const sustErr = E.canGrow(S, vi, hugeCity);
ok(!!sustErr && sustErr.includes('Nahrungsproduktion'), 'Venice still enforces food sustainability check', sustErr);

console.log(failed ? `\n${failed} FAILED` : '\nall passed');
process.exit(failed ? 1 : 0);
