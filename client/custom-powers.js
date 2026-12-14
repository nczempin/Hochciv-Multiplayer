/**
 * Custom faction power model, validation, bounded arithmetic evaluator, and JSON import/export.
 * Built on POWER_EFFECT_DEFS from HochCiv/js/engine.js (issue #33, issue #34).
 *
 * Usable in both Node.js (`require('./client/custom-powers')` or `require('./utils/custom-powers')`)
 * and the browser (`window.CustomPowers`).
 */
(function (root, factory) {
    if (typeof module === 'object' && module.exports) {
        module.exports = factory();
    } else {
        root.CustomPowers = factory();
    }
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
    'use strict';

    const SCHEMA_VERSION = 1;

    const VALID_EFFECT_KINDS = Object.freeze([
        'alwaysActiveTech',
        'disableAction',
        'overrideActionCost',
        'formulaBonus',
    ]);

    const VALID_ACTIONS = Object.freeze([
        'foundCity',
        'growCity',
        'buildArmy',
        'claimTile',
        'research',
    ]);

    const VALID_RESOURCES = Object.freeze([
        'science',
        'food',
        'coins',
        'power',
        'claims',
    ]);

    const VALID_MODES = Object.freeze([
        'standard',
        'exp',
    ]);

    const FORMULA_VARS = Object.freeze([
        'capitalPop',
        'totalPop',
        'techCount',
        'cityCount',
        'armyCount',
        'combatSuperiority',
        'round',
    ]);

    const FORMULA_FUNCS = Object.freeze([
        'floor',
        'ceil',
        'round',
        'min',
        'max',
    ]);

    const DEFAULT_CIVS = Object.freeze([
        'griechenland',
        'england',
        'russland',
        'wikinger',
        'rom',
        'venedig',
        'azteken',
        'aegypten',
        'deutschland',
        'maya',
        'china',
        'usa',
    ]);

    const DEFAULT_TECHS = Object.freeze([
        'schrift', 'mathematik', 'astronomie', 'philosophie', 'papier', 'alchemie',
        'buchdruck', 'universitaet', 'wiss_methode', 'chemie', 'elektrizitaet', 'biologie',
        'computertechnik', 'gentechnik', 'raumfahrt', 'ki',
        'landwirtschaft', 'fischerei', 'rad', 'keramik', 'bewaesserung', 'segeln',
        'muehlentechnik', 'baukraene', 'gilden', 'dampfmaschine', 'eisenbahn',
        'kunstduenger', 'fliessband', 'verbundwerkstoffe', 'gruene_revolution',
        'containerlogistik', 'robotik',
        'taktik', 'eisenverarbeitung', 'belagerung', 'stadtmauern', 'burgenbau', 'stahl',
        'militaerlogistik', 'schiesspulver', 'gewehre', 'panzerschiff', 'dynamit',
        'maschinengewehr', 'panzer', 'luftwaffe', 'raketentechnik', 'atomwaffen',
        'navigation', 'demokratie', 'wallfahrt', 'sklaverei', 'rittertum',
        'kundschafterei', 'buerokratie', 'kartografie', 'theologie', 'nationalismus',
        'spionage', 'militaergericht', 'kolonialismus', 'massenmedien', 'un',
        'oekologie', 'internet',
    ]);

    const MAX_EXPR_LENGTH = 200;
    const MAX_EXPR_DEPTH = 12;
    const MAX_EFFECTS = 12;
    const MAX_RESULT_ABS = 10000;
    const ID_RE = /^[a-z0-9][a-z0-9:_-]{1,63}$/;

    const EFFECT_HOOK_SPECS = Object.freeze({
        alwaysActiveTech: {
            kind: 'alwaysActiveTech',
            params: {
                tech: { type: 'tech', required: true },
                stack: { type: 'boolean', required: true },
                claimsPerRound: { type: 'number', required: true, min: 1, max: 20, integer: true },
                keepsTechResearchable: { type: 'boolean', required: true },
            },
        },
        disableAction: {
            kind: 'disableAction',
            params: {
                action: { type: 'action', required: true },
                reason: { type: 'string', required: true, maxLen: 200 },
            },
        },
        overrideActionCost: {
            kind: 'overrideActionCost',
            params: {
                action: { type: 'action', required: true },
                cost: { type: 'cost', required: true },
                preservesLimits: { type: 'boolean', required: false },
                preservesSustainability: { type: 'boolean', required: false },
            },
        },
        formulaBonus: {
            kind: 'formulaBonus',
            params: {
                target: { type: 'resource', required: true },
                expression: { type: 'expression', required: true, maxLen: MAX_EXPR_LENGTH },
                min: { type: 'number', required: false },
                max: { type: 'number', required: false },
            },
        },
    });

    function deepClone(value) {
        return JSON.parse(JSON.stringify(value));
    }

    function deepFreeze(obj) {
        if (obj === null || typeof obj !== 'object') return obj;
        Object.freeze(obj);
        for (const key of Object.keys(obj)) {
            const val = obj[key];
            if (val !== null && typeof val === 'object' && !Object.isFrozen(val)) {
                deepFreeze(val);
            }
        }
        return obj;
    }

    // ── Bounded arithmetic expression parser & deterministic evaluator ────────
    function tokenizeExpr(src) {
        const tokens = [];
        let i = 0;
        while (i < src.length) {
            const ch = src[i];
            if (/\s/.test(ch)) {
                i++;
                continue;
            }
            if (/[0-9]/.test(ch) || (ch === '.' && /[0-9]/.test(src[i + 1] || ''))) {
                let numStr = '';
                let seenDot = false;
                while (i < src.length && (/[0-9]/.test(src[i]) || (src[i] === '.' && !seenDot))) {
                    if (src[i] === '.') seenDot = true;
                    numStr += src[i++];
                }
                const num = Number(numStr);
                if (!Number.isFinite(num)) {
                    throw new Error(`Invalid number literal: ${numStr}`);
                }
                tokens.push({ type: 'num', value: num });
                continue;
            }
            if (/[a-zA-Z_]/.test(ch)) {
                let ident = '';
                while (i < src.length && /[a-zA-Z0-9_]/.test(src[i])) {
                    ident += src[i++];
                }
                tokens.push({ type: 'ident', value: ident });
                continue;
            }
            if ('+-*/(),'.includes(ch)) {
                tokens.push({ type: 'op', value: ch });
                i++;
                continue;
            }
            throw new Error(`Unexpected character in expression: '${ch}'`);
        }
        return tokens;
    }

    function parseExpression(src, allowedVars) {
        if (typeof src !== 'string') {
            return { ok: false, error: 'Expression must be a string' };
        }
        const trimmed = src.trim();
        if (!trimmed) {
            return { ok: false, error: 'Expression must not be empty' };
        }
        if (trimmed.length > MAX_EXPR_LENGTH) {
            return { ok: false, error: `Expression exceeds max length (${MAX_EXPR_LENGTH})` };
        }

        const varSet = new Set(allowedVars || FORMULA_VARS);
        const funcSet = new Set(FORMULA_FUNCS);
        let tokens;
        try {
            tokens = tokenizeExpr(trimmed);
        } catch (err) {
            return { ok: false, error: err.message };
        }
        if (!tokens.length) {
            return { ok: false, error: 'Expression must not be empty' };
        }

        let pos = 0;
        const peek = () => tokens[pos] || null;
        const consume = () => tokens[pos++];

        function parseAddSub(depth) {
            if (depth > MAX_EXPR_DEPTH) throw new Error('Expression nesting too deep');
            let node = parseMulDiv(depth + 1);
            while (peek() && peek().type === 'op' && (peek().value === '+' || peek().value === '-')) {
                const op = consume().value;
                const right = parseMulDiv(depth + 1);
                node = { type: 'bin', op, left: node, right };
            }
            return node;
        }

        function parseMulDiv(depth) {
            if (depth > MAX_EXPR_DEPTH) throw new Error('Expression nesting too deep');
            let node = parseUnary(depth + 1);
            while (peek() && peek().type === 'op' && (peek().value === '*' || peek().value === '/')) {
                const op = consume().value;
                const right = parseUnary(depth + 1);
                node = { type: 'bin', op, left: node, right };
            }
            return node;
        }

        function parseUnary(depth) {
            if (depth > MAX_EXPR_DEPTH) throw new Error('Expression nesting too deep');
            if (peek() && peek().type === 'op' && (peek().value === '+' || peek().value === '-')) {
                const op = consume().value;
                const arg = parseUnary(depth + 1);
                return { type: 'unary', op, arg };
            }
            return parsePrimary(depth + 1);
        }

        function parsePrimary(depth) {
            if (depth > MAX_EXPR_DEPTH) throw new Error('Expression nesting too deep');
            const tok = peek();
            if (!tok) throw new Error('Unexpected end of expression');

            if (tok.type === 'num') {
                consume();
                return { type: 'num', value: tok.value };
            }

            if (tok.type === 'op' && tok.value === '(') {
                consume();
                const node = parseAddSub(depth + 1);
                const close = consume();
                if (!close || close.type !== 'op' || close.value !== ')') {
                    throw new Error('Missing closing parenthesis');
                }
                return node;
            }

            if (tok.type === 'ident') {
                consume();
                if (peek() && peek().type === 'op' && peek().value === '(') {
                    if (!funcSet.has(tok.value)) {
                        throw new Error(`Unknown function: '${tok.value}'`);
                    }
                    consume(); // '('
                    const args = [];
                    if (!(peek() && peek().type === 'op' && peek().value === ')')) {
                        args.push(parseAddSub(depth + 1));
                        while (peek() && peek().type === 'op' && peek().value === ',') {
                            consume();
                            args.push(parseAddSub(depth + 1));
                        }
                    }
                    const close = consume();
                    if (!close || close.type !== 'op' || close.value !== ')') {
                        throw new Error(`Missing closing parenthesis for '${tok.value}'`);
                    }
                    if ((tok.value === 'floor' || tok.value === 'ceil' || tok.value === 'round') && args.length !== 1) {
                        throw new Error(`Function '${tok.value}' expects 1 argument`);
                    }
                    if ((tok.value === 'min' || tok.value === 'max') && args.length < 2) {
                        throw new Error(`Function '${tok.value}' expects at least 2 arguments`);
                    }
                    return { type: 'call', fn: tok.value, args };
                }
                if (!varSet.has(tok.value)) {
                    throw new Error(`Unknown variable: '${tok.value}'`);
                }
                return { type: 'var', name: tok.value };
            }

            throw new Error(`Unexpected token: '${tok.value}'`);
        }

        try {
            const ast = parseAddSub(0);
            if (pos < tokens.length) {
                throw new Error(`Unexpected trailing token: '${tokens[pos].value}'`);
            }
            return { ok: true, ast };
        } catch (err) {
            return { ok: false, error: err.message };
        }
    }

    function evalAst(node, vars) {
        switch (node.type) {
            case 'num':
                return node.value;
            case 'var': {
                const v = vars && Object.prototype.hasOwnProperty.call(vars, node.name) ? vars[node.name] : 0;
                if (typeof v !== 'number' || !Number.isFinite(v)) return 0;
                return v;
            }
            case 'unary': {
                const v = evalAst(node.arg, vars);
                return node.op === '-' ? -v : v;
            }
            case 'bin': {
                const l = evalAst(node.left, vars);
                const r = evalAst(node.right, vars);
                if (node.op === '+') return l + r;
                if (node.op === '-') return l - r;
                if (node.op === '*') return l * r;
                if (node.op === '/') return r === 0 ? 0 : l / r;
                throw new Error(`Unsupported operator: ${node.op}`);
            }
            case 'call': {
                const args = node.args.map(a => evalAst(a, vars));
                if (node.fn === 'floor') return Math.floor(args[0]);
                if (node.fn === 'ceil') return Math.ceil(args[0]);
                if (node.fn === 'round') return Math.round(args[0]);
                if (node.fn === 'min') return Math.min(...args);
                if (node.fn === 'max') return Math.max(...args);
                throw new Error(`Unsupported function: ${node.fn}`);
            }
            default:
                throw new Error(`Unknown AST node type: ${node.type}`);
        }
    }

    function validateExpression(src, opts) {
        const res = parseExpression(src, opts && opts.allowedVars);
        return { valid: res.ok, error: res.ok ? null : res.error };
    }

    function evaluateFormula(src, vars, bounds) {
        const parsed = parseExpression(src, bounds && bounds.allowedVars);
        if (!parsed.ok) {
            throw new Error(parsed.error);
        }
        let val = evalAst(parsed.ast, vars || {});
        if (!Number.isFinite(val)) val = 0;
        if (bounds && typeof bounds.min === 'number' && Number.isFinite(bounds.min)) {
            val = Math.max(bounds.min, val);
        }
        if (bounds && typeof bounds.max === 'number' && Number.isFinite(bounds.max)) {
            val = Math.min(bounds.max, val);
        }
        if (val > MAX_RESULT_ABS) val = MAX_RESULT_ABS;
        if (val < -MAX_RESULT_ABS) val = -MAX_RESULT_ABS;
        return val;
    }

    // ── Effect & power definition validation ──────────────────────────────────
    function effectKey(eff) {
        if (!eff || typeof eff !== 'object') return '';
        if (eff.kind === 'alwaysActiveTech') return `alwaysActiveTech:${eff.tech || ''}`;
        if (eff.kind === 'disableAction') return `disableAction:${eff.action || ''}`;
        if (eff.kind === 'overrideActionCost') return `overrideActionCost:${eff.action || ''}`;
        if (eff.kind === 'formulaBonus') return `formulaBonus:${eff.target || ''}`;
        return `${eff.kind || ''}`;
    }

    function validateEffect(eff, idx, opts) {
        const errors = [];
        const prefix = `effects[${idx}]`;
        if (!eff || typeof eff !== 'object' || Array.isArray(eff)) {
            return [`${prefix}: must be an object`];
        }
        if (typeof eff.kind !== 'string' || !Object.prototype.hasOwnProperty.call(EFFECT_HOOK_SPECS, eff.kind)) {
            return [`${prefix}.kind: unknown effect hook '${String(eff.kind)}'`];
        }

        const spec = EFFECT_HOOK_SPECS[eff.kind];
        const allowedCivTechs = new Set((opts && opts.knownTechs) || DEFAULT_TECHS);
        const allowedActions = new Set((opts && opts.knownActions) || VALID_ACTIONS);
        const allowedResources = new Set((opts && opts.knownResources) || VALID_RESOURCES);

        // Reject unexpected keys on the effect object
        for (const key of Object.keys(eff)) {
            if (key !== 'kind' && !Object.prototype.hasOwnProperty.call(spec.params, key)) {
                errors.push(`${prefix}.${key}: unknown parameter for hook '${eff.kind}'`);
            }
        }

        for (const [param, pSpec] of Object.entries(spec.params)) {
            const val = eff[param];
            if (val === undefined) {
                if (pSpec.required) {
                    errors.push(`${prefix}.${param}: required parameter is missing`);
                }
                continue;
            }
            if (pSpec.type === 'boolean') {
                if (typeof val !== 'boolean') {
                    errors.push(`${prefix}.${param}: must be a boolean`);
                }
            } else if (pSpec.type === 'number') {
                if (typeof val !== 'number' || !Number.isFinite(val)) {
                    errors.push(`${prefix}.${param}: must be a finite number`);
                } else {
                    if (pSpec.integer && !Number.isInteger(val)) {
                        errors.push(`${prefix}.${param}: must be an integer`);
                    }
                    if (typeof pSpec.min === 'number' && val < pSpec.min) {
                        errors.push(`${prefix}.${param}: must be >= ${pSpec.min}`);
                    }
                    if (typeof pSpec.max === 'number' && val > pSpec.max) {
                        errors.push(`${prefix}.${param}: must be <= ${pSpec.max}`);
                    }
                }
            } else if (pSpec.type === 'string') {
                if (typeof val !== 'string' || !val.trim()) {
                    errors.push(`${prefix}.${param}: must be a non-empty string`);
                } else if (pSpec.maxLen && val.length > pSpec.maxLen) {
                    errors.push(`${prefix}.${param}: exceeds max length (${pSpec.maxLen})`);
                }
            } else if (pSpec.type === 'tech') {
                if (typeof val !== 'string' || !allowedCivTechs.has(val)) {
                    errors.push(`${prefix}.${param}: unknown tech '${String(val)}'`);
                }
            } else if (pSpec.type === 'action') {
                if (typeof val !== 'string' || !allowedActions.has(val)) {
                    errors.push(`${prefix}.${param}: unknown action '${String(val)}'`);
                }
            } else if (pSpec.type === 'resource') {
                if (typeof val !== 'string' || !allowedResources.has(val)) {
                    errors.push(`${prefix}.${param}: unknown resource '${String(val)}'`);
                }
            } else if (pSpec.type === 'expression') {
                const res = parseExpression(val, opts && opts.allowedVars);
                if (!res.ok) {
                    errors.push(`${prefix}.${param}: ${res.error}`);
                }
            } else if (pSpec.type === 'cost') {
                if (!val || typeof val !== 'object' || Array.isArray(val)) {
                    errors.push(`${prefix}.${param}: must be an object with numeric food and coins`);
                } else {
                    if (typeof val.food !== 'number' || !Number.isFinite(val.food) || val.food < 0) {
                        errors.push(`${prefix}.${param}.food: must be a non-negative finite number`);
                    }
                    if (typeof val.coins !== 'number' || !Number.isFinite(val.coins) || val.coins < 0) {
                        errors.push(`${prefix}.${param}.coins: must be a non-negative finite number`);
                    }
                    for (const ck of Object.keys(val)) {
                        if (ck !== 'food' && ck !== 'coins') {
                            errors.push(`${prefix}.${param}.${ck}: unknown cost field`);
                        }
                    }
                }
            }
        }

        if (eff.kind === 'formulaBonus' && typeof eff.min === 'number' && typeof eff.max === 'number') {
            if (eff.min > eff.max) {
                errors.push(`${prefix}: min (${eff.min}) must not exceed max (${eff.max})`);
            }
        }

        return errors;
    }

    function validatePower(power, opts) {
        const errors = [];
        if (!power || typeof power !== 'object' || Array.isArray(power)) {
            return { valid: false, errors: ['Power definition must be an object'] };
        }

        if (typeof power.id !== 'string' || !ID_RE.test(power.id)) {
            errors.push('id: must match /^[a-z0-9][a-z0-9:_-]{1,63}$/');
        }
        if (typeof power.name !== 'string' || !power.name.trim()) {
            errors.push('name: must be a non-empty string');
        } else if (power.name.trim().length > 80) {
            errors.push('name: exceeds max length (80)');
        }
        if (power.description !== undefined && typeof power.description !== 'string') {
            errors.push('description: must be a string');
        } else if (typeof power.description === 'string' && power.description.length > 400) {
            errors.push('description: exceeds max length (400)');
        }

        const knownCivs = new Set((opts && opts.knownCivs) || DEFAULT_CIVS);
        if (typeof power.civ !== 'string' || !knownCivs.has(power.civ)) {
            errors.push(`civ: unknown civilization '${String(power.civ)}'`);
        }

        if (power.compatibleModes !== undefined) {
            if (!Array.isArray(power.compatibleModes) || !power.compatibleModes.length) {
                errors.push('compatibleModes: must be a non-empty array');
            } else {
                for (const m of power.compatibleModes) {
                    if (!VALID_MODES.includes(m)) {
                        errors.push(`compatibleModes: unknown mode '${String(m)}'`);
                    }
                }
            }
        }

        if (power.revision !== undefined) {
            if (typeof power.revision !== 'number' || !Number.isInteger(power.revision) || power.revision < 1) {
                errors.push('revision: must be a positive integer');
            }
        }

        if (!Array.isArray(power.effects) || power.effects.length === 0) {
            errors.push('effects: must be a non-empty array');
        } else {
            if (power.effects.length > MAX_EFFECTS) {
                errors.push(`effects: exceeds maximum of ${MAX_EFFECTS} effects`);
            }
            const seenKeys = new Set();
            power.effects.forEach((eff, idx) => {
                const effErrors = validateEffect(eff, idx, opts);
                errors.push(...effErrors);
                if (eff && typeof eff === 'object' && typeof eff.kind === 'string') {
                    const k = effectKey(eff);
                    if (seenKeys.has(k)) {
                        errors.push(`effects[${idx}]: duplicate effect '${k}'`);
                    }
                    seenKeys.add(k);
                }
            });
        }

        return { valid: errors.length === 0, errors };
    }

    function normalizePower(input) {
        const out = {
            schemaVersion: SCHEMA_VERSION,
            id: String(input.id || '').trim(),
            name: String(input.name || '').trim(),
            description: typeof input.description === 'string' ? input.description.trim() : '',
            civ: String(input.civ || '').trim(),
            category: typeof input.category === 'string' && input.category.trim() ? input.category.trim() : 'custom',
            compatibleModes: Array.isArray(input.compatibleModes) && input.compatibleModes.length
                ? [...input.compatibleModes]
                : ['standard', 'exp'],
            revision: typeof input.revision === 'number' && Number.isInteger(input.revision) && input.revision >= 1
                ? input.revision
                : 1,
            effects: Array.isArray(input.effects) ? deepClone(input.effects) : [],
        };
        if (input.pinned === true) out.pinned = true;
        return out;
    }

    function createFromEngineDef(def) {
        if (!def || typeof def !== 'object') {
            throw new Error('Engine power definition is required');
        }
        return normalizePower({
            id: def.id,
            name: def.label || def.name || def.id,
            description: def.description || '',
            civ: def.civ,
            category: def.category || 'expansion',
            compatibleModes: def.compatibleModes || ['standard', 'exp'],
            revision: 1,
            effects: def.effects || [],
        });
    }

    function pinPowerDefinition(power, opts) {
        const normalized = normalizePower(power);
        const check = validatePower(normalized, opts);
        if (!check.valid) {
            throw new Error(`Cannot pin invalid power: ${check.errors.join('; ')}`);
        }
        normalized.pinned = true;
        return deepFreeze(normalized);
    }

    // ── Human-readable rule preview ───────────────────────────────────────────
    function describeEffect(eff, lang) {
        const en = lang === 'en';
        if (!eff || typeof eff !== 'object') return '';
        switch (eff.kind) {
            case 'alwaysActiveTech':
                return en
                    ? `Always-active tech "${eff.tech}" (+${eff.claimsPerRound} claims/round, ${eff.stack ? 'stacks' : 'does not stack'}, ${eff.keepsTechResearchable ? 'still researchable' : 'blocks research'}).`
                    : `Ständig aktive Tech „${eff.tech}“ (+${eff.claimsPerRound} Ansprüche/Runde, ${eff.stack ? 'stapelt' : 'stapelt nicht'}, ${eff.keepsTechResearchable ? 'weiter erforschbar' : 'sperrt Forschung'}).`;
            case 'disableAction':
                return en
                    ? `Disables action "${eff.action}": ${eff.reason}`
                    : `Deaktiviert Aktion „${eff.action}“: ${eff.reason}`;
            case 'overrideActionCost': {
                const food = eff.cost ? eff.cost.food : 0;
                const coins = eff.cost ? eff.cost.coins : 0;
                const extra = [];
                if (eff.preservesLimits) extra.push(en ? 'keeps limits' : 'Limits bleiben');
                if (eff.preservesSustainability) extra.push(en ? 'keeps sustainability' : 'Nachhaltigkeit bleibt');
                const suffix = extra.length ? ` (${extra.join(', ')})` : '';
                return en
                    ? `Overrides cost of "${eff.action}" to ${food} food, ${coins} coins${suffix}.`
                    : `Überschreibt Kosten für „${eff.action}“ auf ${food} Nahrung, ${coins} Münzen${suffix}.`;
            }
            case 'formulaBonus': {
                const bounds = [];
                if (typeof eff.min === 'number') bounds.push(`min ${eff.min}`);
                if (typeof eff.max === 'number') bounds.push(`max ${eff.max}`);
                const bText = bounds.length ? ` [${bounds.join(', ')}]` : '';
                return en
                    ? `Bonus to "${eff.target}" = ${eff.expression}${bText}.`
                    : `Bonus auf „${eff.target}“ = ${eff.expression}${bText}.`;
            }
            default:
                return `${eff.kind}`;
        }
    }

    function describePower(power, lang) {
        const en = lang === 'en';
        if (!power || typeof power !== 'object') return '';
        const header = `${power.name || power.id} (${power.civ}, rev ${power.revision || 1})`;
        const desc = power.description ? `\n${power.description}` : '';
        const lines = (power.effects || []).map((e, i) => `${i + 1}. ${describeEffect(e, lang)}`);
        if (!lines.length) {
            return en ? `${header}${desc}\nNo effects.` : `${header}${desc}\nKeine Effekte.`;
        }
        return `${header}${desc}\n${lines.join('\n')}`;
    }

    // ── JSON Export / Import ──────────────────────────────────────────────────
    function exportPower(power, opts) {
        const normalized = normalizePower(power);
        const check = validatePower(normalized, opts);
        if (!check.valid) {
            throw new Error(`Invalid power definition: ${check.errors.join('; ')}`);
        }
        return JSON.stringify(normalized, null, 2);
    }

    function importPower(json, opts) {
        let parsed;
        try {
            parsed = typeof json === 'string' ? JSON.parse(json) : json;
        } catch (err) {
            return { ok: false, power: null, errors: [`Invalid JSON: ${err.message}`] };
        }
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
            return { ok: false, power: null, errors: ['Imported JSON must be an object'] };
        }
        const check = validatePower(parsed, opts);
        if (!check.valid) {
            return { ok: false, power: null, errors: check.errors };
        }
        return { ok: true, power: normalizePower(parsed), errors: [] };
    }

    function exportCollection(powers, opts, revisionsById) {
        if (!Array.isArray(powers)) {
            throw new Error('powers must be an array');
        }
        const out = powers.map(p => {
            const norm = normalizePower(p);
            const check = validatePower(norm, opts);
            if (!check.valid) {
                throw new Error(`Invalid power '${norm.id}': ${check.errors.join('; ')}`);
            }
            return norm;
        });
        const payload = { schemaVersion: SCHEMA_VERSION, powers: out };
        if (revisionsById && typeof revisionsById === 'object' && !Array.isArray(revisionsById)) {
            const revOut = {};
            for (const p of out) {
                const list = revisionsById[p.id];
                if (Array.isArray(list) && list.length) {
                    revOut[p.id] = list.map(snap => normalizePower(snap));
                }
            }
            if (Object.keys(revOut).length) {
                payload.revisions = revOut;
            }
        }
        return JSON.stringify(payload, null, 2);
    }

    function importCollection(json, opts) {
        let parsed;
        try {
            parsed = typeof json === 'string' ? JSON.parse(json) : json;
        } catch (err) {
            return { ok: false, powers: [], revisions: {}, errors: [`Invalid JSON: ${err.message}`] };
        }
        const list = Array.isArray(parsed) ? parsed : (parsed && Array.isArray(parsed.powers) ? parsed.powers : null);
        if (!list) {
            return { ok: false, powers: [], revisions: {}, errors: ['Imported JSON must be an array or { powers: [...] }'] };
        }
        const errors = [];
        const powers = [];
        const seenIds = new Set();
        list.forEach((item, idx) => {
            const check = validatePower(item, opts);
            if (!check.valid) {
                errors.push(...check.errors.map(e => `powers[${idx}].${e}`));
                return;
            }
            const norm = normalizePower(item);
            if (seenIds.has(norm.id)) {
                errors.push(`powers[${idx}].id: duplicate id '${norm.id}'`);
                return;
            }
            seenIds.add(norm.id);
            powers.push(norm);
        });
        const revisions = {};
        if (!Array.isArray(parsed) && parsed.revisions !== undefined) {
            if (!parsed.revisions || typeof parsed.revisions !== 'object' || Array.isArray(parsed.revisions)) {
                errors.push('revisions: must be an object mapping power id to snapshot arrays');
            } else {
                for (const [id, snaps] of Object.entries(parsed.revisions)) {
                    if (!Array.isArray(snaps)) {
                        errors.push(`revisions.${id}: must be an array`);
                        continue;
                    }
                    const normSnaps = [];
                    snaps.forEach((snap, sIdx) => {
                        const check = validatePower(snap, opts);
                        if (!check.valid) {
                            errors.push(...check.errors.map(e => `revisions.${id}[${sIdx}].${e}`));
                            return;
                        }
                        const norm = normalizePower(snap);
                        if (norm.id !== id) {
                            errors.push(`revisions.${id}[${sIdx}].id: must match key '${id}'`);
                            return;
                        }
                        normSnaps.push(norm);
                    });
                    revisions[id] = normSnaps;
                }
            }
        }
        const ok = errors.length === 0;
        return { ok, powers: ok ? powers : [], revisions: ok ? revisions : {}, errors };
    }

    // ── In-memory CRUD store with revisions ───────────────────────────────────
    function createStore(initialPowers, opts) {
        const items = new Map();
        const revisions = new Map(); // id -> frozen array of snapshots

        function recordRevision(power) {
            const list = revisions.get(power.id) || [];
            list.push(deepFreeze(deepClone(power)));
            revisions.set(power.id, list);
        }

        function createPower(input) {
            const normalized = normalizePower({ ...input, revision: 1 });
            const check = validatePower(normalized, opts);
            if (!check.valid) return { ok: false, power: null, errors: check.errors };
            if (items.has(normalized.id)) {
                return { ok: false, power: null, errors: [`id: power '${normalized.id}' already exists`] };
            }
            items.set(normalized.id, normalized);
            recordRevision(normalized);
            return { ok: true, power: deepClone(normalized), errors: [] };
        }

        function updatePower(id, patch) {
            const existing = items.get(id);
            if (!existing) {
                return { ok: false, power: null, errors: [`id: power '${id}' not found`] };
            }
            const next = normalizePower({
                ...existing,
                ...patch,
                id: existing.id,
                revision: existing.revision + 1,
            });
            const check = validatePower(next, opts);
            if (!check.valid) return { ok: false, power: null, errors: check.errors };
            items.set(id, next);
            recordRevision(next);
            return { ok: true, power: deepClone(next), errors: [] };
        }

        function deletePower(id) {
            if (!items.has(id)) return false;
            items.delete(id);
            return true;
        }

        function getPower(id) {
            const p = items.get(id);
            return p ? deepClone(p) : null;
        }

        function listPowers() {
            return [...items.values()].map(deepClone);
        }

        function getRevisions(id) {
            const list = revisions.get(id) || [];
            return list.map(deepClone);
        }

        function restorePower(input, snapshotList) {
            const normalized = normalizePower(input);
            const check = validatePower(normalized, opts);
            if (!check.valid) {
                throw new Error(`Invalid initial power: ${check.errors.join('; ')}`);
            }
            if (items.has(normalized.id)) {
                throw new Error(`Invalid initial power: id: power '${normalized.id}' already exists`);
            }
            items.set(normalized.id, normalized);
            if (Array.isArray(snapshotList) && snapshotList.length) {
                const frozenSnaps = snapshotList.map(snap => deepFreeze(deepClone(normalizePower(snap))));
                revisions.set(normalized.id, frozenSnaps);
            } else {
                recordRevision(normalized);
            }
        }

        const initialRevisions = opts && opts.revisions && typeof opts.revisions === 'object' ? opts.revisions : {};
        if (Array.isArray(initialPowers)) {
            for (const p of initialPowers) {
                restorePower(p, initialRevisions[p && p.id]);
            }
        }

        return {
            createPower,
            updatePower,
            deletePower,
            getPower,
            listPowers,
            getRevisions,
            pinPower: id => {
                const p = items.get(id);
                if (!p) throw new Error(`Power '${id}' not found`);
                return pinPowerDefinition(p, opts);
            },
            exportJson: () => {
                const revMap = {};
                for (const id of items.keys()) {
                    const list = revisions.get(id);
                    if (list && list.length) revMap[id] = list;
                }
                return exportCollection(listPowers(), opts, revMap);
            },
            importJson: json => {
                const res = importCollection(json, opts);
                if (!res.ok) return res;
                for (const p of res.powers) {
                    const importedRevs = res.revisions && Array.isArray(res.revisions[p.id]) && res.revisions[p.id].length
                        ? res.revisions[p.id]
                        : null;
                    if (items.has(p.id) && !importedRevs) {
                        updatePower(p.id, p);
                    } else {
                        items.set(p.id, p);
                        if (importedRevs) {
                            revisions.set(p.id, importedRevs.map(snap => deepFreeze(deepClone(snap))));
                        } else {
                            recordRevision(p);
                        }
                    }
                }
                return { ok: true, powers: listPowers(), errors: [] };
            },
        };
    }

    return {
        SCHEMA_VERSION,
        VALID_EFFECT_KINDS,
        VALID_ACTIONS,
        VALID_RESOURCES,
        VALID_MODES,
        FORMULA_VARS,
        FORMULA_FUNCS,
        DEFAULT_CIVS,
        DEFAULT_TECHS,
        EFFECT_HOOK_SPECS,
        validateExpression,
        evaluateFormula,
        validateEffect,
        validatePower,
        normalizePower,
        createFromEngineDef,
        pinPowerDefinition,
        describeEffect,
        describePower,
        exportPower,
        importPower,
        exportCollection,
        importCollection,
        createStore,
    };
}));
