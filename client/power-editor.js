/**
 * Browser controller for client/power-editor.html (issue #34).
 * Uses window.CustomPowers (client/custom-powers.js) and window.HC_I18N (client/i18n.js).
 */
(function () {
    'use strict';

    const CP = window.CustomPowers;
    const I18N = window.HC_I18N;
    const STORAGE_KEY = 'hochciv.customPowers.v1';

    const tr = msg => (I18N && I18N.t ? I18N.t(msg) : msg);
    const lang = () => (I18N && I18N.lang ? I18N.lang() : 'de');

    const VENICE_TEMPLATE = {
        id: 'venedig:basis',
        name: 'Lagunenrepublik',
        description: 'Gründen geht nicht, Wachsen kostet nichts, beanspruchen wie Kolonialismus.',
        civ: 'venedig',
        category: 'expansion',
        compatibleModes: ['standard', 'exp'],
        effects: [
            {
                kind: 'alwaysActiveTech',
                tech: 'kolonialismus',
                stack: true,
                claimsPerRound: 3,
                keepsTechResearchable: true,
            },
            {
                kind: 'disableAction',
                action: 'foundCity',
                reason: 'Venedig gründet keine Städte.',
            },
            {
                kind: 'overrideActionCost',
                action: 'growCity',
                cost: { food: 0, coins: 0 },
                preservesLimits: true,
                preservesSustainability: true,
            },
        ],
    };

    const SCIENCE_TEMPLATE = {
        id: 'custom:gelehrtenstadt',
        name: 'Gelehrtenstadt',
        description: 'Wissenschaftsbonus basierend auf der Bevölkerung der Hauptstadt.',
        civ: 'griechenland',
        category: 'custom',
        compatibleModes: ['standard', 'exp'],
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

    function defaultEffect(kind) {
        if (kind === 'alwaysActiveTech') {
            return { kind, tech: 'kolonialismus', stack: true, claimsPerRound: 3, keepsTechResearchable: true };
        }
        if (kind === 'disableAction') {
            return { kind, action: 'foundCity', reason: '' };
        }
        if (kind === 'overrideActionCost') {
            return { kind, action: 'growCity', cost: { food: 0, coins: 0 }, preservesLimits: true, preservesSustainability: true };
        }
        return { kind: 'formulaBonus', target: 'science', expression: 'floor(capitalPop / 2)', min: 0, max: 6 };
    }

    function loadInitial() {
        try {
            const raw = localStorage.getItem(STORAGE_KEY);
            if (!raw) return [VENICE_TEMPLATE];
            const res = CP.importCollection(raw);
            return res.ok && res.powers.length ? res.powers : [VENICE_TEMPLATE];
        } catch (_) {
            return [VENICE_TEMPLATE];
        }
    }

    const store = CP.createStore(loadInitial());
    let current = store.listPowers()[0] || CP.normalizePower(VENICE_TEMPLATE);
    let selectedId = store.getPower(current.id) ? current.id : null;

    function persist() {
        try {
            localStorage.setItem(STORAGE_KEY, store.exportJson());
        } catch (_) {
            // ignore storage quota errors
        }
    }

    const $ = id => document.getElementById(id);

    function setStatus(elId, ok, text) {
        const el = $(elId);
        if (!el) return;
        el.className = `pe-status ${ok ? 'ok' : 'err'}`;
        el.textContent = text;
    }

    function clearStatus(elId) {
        const el = $(elId);
        if (!el) return;
        el.className = '';
        el.textContent = '';
    }

    function populateCivs() {
        const sel = $('pe-civ');
        sel.innerHTML = '';
        for (const civ of CP.DEFAULT_CIVS) {
            const opt = document.createElement('option');
            opt.value = civ;
            opt.textContent = civ;
            sel.appendChild(opt);
        }
    }

    function renderList() {
        const ul = $('pe-list');
        ul.innerHTML = '';
        const list = store.listPowers();
        if (!list.length) {
            const li = document.createElement('li');
            li.className = 'pe-hint';
            li.textContent = tr('Noch keine Fähigkeiten gespeichert.');
            ul.appendChild(li);
            return;
        }
        for (const p of list) {
            const li = document.createElement('li');
            li.className = 'pe-list-item' + (p.id === selectedId ? ' active' : '');
            const info = document.createElement('div');
            const title = document.createElement('strong');
            title.textContent = p.name;
            const meta = document.createElement('small');
            meta.textContent = `${p.id} · ${p.civ} · rev ${p.revision}`;
            info.appendChild(title);
            info.appendChild(meta);
            li.appendChild(info);
            li.addEventListener('click', () => {
                selectedId = p.id;
                current = store.getPower(p.id);
                renderForm();
                renderList();
                clearStatus('pe-status');
            });
            ul.appendChild(li);
        }
    }

    function renderPreview() {
        $('pe-preview').textContent = CP.describePower(current, lang());
    }

    function makeSelect(options, value, onChange) {
        const sel = document.createElement('select');
        for (const v of options) {
            const opt = document.createElement('option');
            opt.value = v;
            opt.textContent = v;
            if (v === value) opt.selected = true;
            sel.appendChild(opt);
        }
        sel.addEventListener('change', () => onChange(sel.value));
        return sel;
    }

    function renderEffects() {
        const host = $('pe-effects');
        host.innerHTML = '';
        current.effects.forEach((eff, idx) => {
            const box = document.createElement('div');
            box.className = 'pe-effect';

            const head = document.createElement('div');
            head.className = 'pe-effect-head';
            const label = document.createElement('span');
            label.textContent = `${idx + 1}. ${eff.kind}`;
            const rm = document.createElement('button');
            rm.type = 'button';
            rm.className = 'pe-btn pe-btn-small';
            rm.textContent = tr('Entfernen');
            rm.addEventListener('click', () => {
                current.effects.splice(idx, 1);
                renderEffects();
                renderPreview();
            });
            head.appendChild(label);
            head.appendChild(rm);
            box.appendChild(head);

            if (eff.kind === 'alwaysActiveTech') {
                const grid = document.createElement('div');
                grid.className = 'pe-grid2';

                const techField = document.createElement('div');
                techField.className = 'pe-field';
                techField.innerHTML = `<label>${tr('Technologie')}</label>`;
                techField.appendChild(makeSelect(CP.DEFAULT_TECHS, eff.tech, v => {
                    eff.tech = v;
                    renderPreview();
                }));

                const claimsField = document.createElement('div');
                claimsField.className = 'pe-field';
                claimsField.innerHTML = `<label>${tr('Ansprüche pro Runde')}</label>`;
                const inp = document.createElement('input');
                inp.type = 'number';
                inp.min = '1';
                inp.max = '20';
                inp.value = String(eff.claimsPerRound);
                inp.addEventListener('input', () => {
                    eff.claimsPerRound = Number(inp.value);
                    renderPreview();
                });
                claimsField.appendChild(inp);

                grid.appendChild(techField);
                grid.appendChild(claimsField);
                box.appendChild(grid);

                const row = document.createElement('div');
                row.className = 'pe-row';
                const stackLbl = document.createElement('label');
                stackLbl.className = 'pe-check';
                const stackCb = document.createElement('input');
                stackCb.type = 'checkbox';
                stackCb.checked = !!eff.stack;
                stackCb.addEventListener('change', () => {
                    eff.stack = stackCb.checked;
                    renderPreview();
                });
                stackLbl.appendChild(stackCb);
                stackLbl.append(` ${tr('Stapeln')}`);

                const resLbl = document.createElement('label');
                resLbl.className = 'pe-check';
                const resCb = document.createElement('input');
                resCb.type = 'checkbox';
                resCb.checked = !!eff.keepsTechResearchable;
                resCb.addEventListener('change', () => {
                    eff.keepsTechResearchable = resCb.checked;
                    renderPreview();
                });
                resLbl.appendChild(resCb);
                resLbl.append(` ${tr('Tech bleibt erforschbar')}`);

                row.appendChild(stackLbl);
                row.appendChild(resLbl);
                box.appendChild(row);
            } else if (eff.kind === 'disableAction') {
                const grid = document.createElement('div');
                grid.className = 'pe-grid2';

                const actField = document.createElement('div');
                actField.className = 'pe-field';
                actField.innerHTML = `<label>${tr('Aktion')}</label>`;
                actField.appendChild(makeSelect(CP.VALID_ACTIONS, eff.action, v => {
                    eff.action = v;
                    renderPreview();
                }));

                const reasonField = document.createElement('div');
                reasonField.className = 'pe-field';
                reasonField.innerHTML = `<label>${tr('Begründung')}</label>`;
                const inp = document.createElement('input');
                inp.type = 'text';
                inp.value = eff.reason || '';
                inp.addEventListener('input', () => {
                    eff.reason = inp.value;
                    renderPreview();
                });
                reasonField.appendChild(inp);

                grid.appendChild(actField);
                grid.appendChild(reasonField);
                box.appendChild(grid);
            } else if (eff.kind === 'overrideActionCost') {
                const grid = document.createElement('div');
                grid.className = 'pe-grid2';

                const actField = document.createElement('div');
                actField.className = 'pe-field';
                actField.innerHTML = `<label>${tr('Aktion')}</label>`;
                actField.appendChild(makeSelect(CP.VALID_ACTIONS, eff.action, v => {
                    eff.action = v;
                    renderPreview();
                }));

                const costRow = document.createElement('div');
                costRow.className = 'pe-grid2';

                const foodField = document.createElement('div');
                foodField.className = 'pe-field';
                foodField.innerHTML = `<label>${tr('Nahrung')}</label>`;
                const foodInp = document.createElement('input');
                foodInp.type = 'number';
                foodInp.min = '0';
                foodInp.value = String(eff.cost ? eff.cost.food : 0);
                foodInp.addEventListener('input', () => {
                    eff.cost = eff.cost || { food: 0, coins: 0 };
                    eff.cost.food = Number(foodInp.value);
                    renderPreview();
                });
                foodField.appendChild(foodInp);

                const coinField = document.createElement('div');
                coinField.className = 'pe-field';
                coinField.innerHTML = `<label>${tr('Münzen')}</label>`;
                const coinInp = document.createElement('input');
                coinInp.type = 'number';
                coinInp.min = '0';
                coinInp.value = String(eff.cost ? eff.cost.coins : 0);
                coinInp.addEventListener('input', () => {
                    eff.cost = eff.cost || { food: 0, coins: 0 };
                    eff.cost.coins = Number(coinInp.value);
                    renderPreview();
                });
                coinField.appendChild(coinInp);

                costRow.appendChild(foodField);
                costRow.appendChild(coinField);

                grid.appendChild(actField);
                grid.appendChild(costRow);
                box.appendChild(grid);
            } else if (eff.kind === 'formulaBonus') {
                const grid = document.createElement('div');
                grid.className = 'pe-grid2';

                const targetField = document.createElement('div');
                targetField.className = 'pe-field';
                targetField.innerHTML = `<label>${tr('Zielwert')}</label>`;
                targetField.appendChild(makeSelect(CP.VALID_RESOURCES, eff.target, v => {
                    eff.target = v;
                    renderPreview();
                }));

                const exprField = document.createElement('div');
                exprField.className = 'pe-field';
                exprField.innerHTML = `<label>${tr('Ausdruck')}</label>`;
                const exprInp = document.createElement('input');
                exprInp.type = 'text';
                exprInp.value = eff.expression || '';
                exprInp.placeholder = 'floor(capitalPop / 2)';
                exprInp.addEventListener('input', () => {
                    eff.expression = exprInp.value;
                    renderPreview();
                });
                exprField.appendChild(exprInp);

                grid.appendChild(targetField);
                grid.appendChild(exprField);
                box.appendChild(grid);

                const bRow = document.createElement('div');
                bRow.className = 'pe-grid2';

                const minField = document.createElement('div');
                minField.className = 'pe-field';
                minField.innerHTML = `<label>${tr('Minimum')}</label>`;
                const minInp = document.createElement('input');
                minInp.type = 'number';
                minInp.value = eff.min !== undefined ? String(eff.min) : '';
                minInp.addEventListener('input', () => {
                    if (minInp.value === '') delete eff.min;
                    else eff.min = Number(minInp.value);
                    renderPreview();
                });
                minField.appendChild(minInp);

                const maxField = document.createElement('div');
                maxField.className = 'pe-field';
                maxField.innerHTML = `<label>${tr('Maximum')}</label>`;
                const maxInp = document.createElement('input');
                maxInp.type = 'number';
                maxInp.value = eff.max !== undefined ? String(eff.max) : '';
                maxInp.addEventListener('input', () => {
                    if (maxInp.value === '') delete eff.max;
                    else eff.max = Number(maxInp.value);
                    renderPreview();
                });
                maxField.appendChild(maxInp);

                bRow.appendChild(minField);
                bRow.appendChild(maxField);
                box.appendChild(bRow);
            }

            host.appendChild(box);
        });
    }

    function renderForm() {
        $('pe-id').value = current.id || '';
        $('pe-name').value = current.name || '';
        $('pe-civ').value = current.civ || CP.DEFAULT_CIVS[0];
        $('pe-rev').value = String(current.revision || 1);
        $('pe-desc').value = current.description || '';
        renderEffects();
        renderPreview();
    }

    function syncFields() {
        current.id = $('pe-id').value.trim();
        current.name = $('pe-name').value.trim();
        current.civ = $('pe-civ').value;
        current.description = $('pe-desc').value.trim();
        renderPreview();
    }

    function bindEvents() {
        ['pe-id', 'pe-name', 'pe-civ', 'pe-desc'].forEach(id => {
            $(id).addEventListener('input', syncFields);
            $(id).addEventListener('change', syncFields);
        });

        $('pe-new').addEventListener('click', () => {
            selectedId = null;
            current = CP.normalizePower({
                id: 'custom:new_power',
                name: tr('Neue Fähigkeit'),
                description: '',
                civ: 'griechenland',
                effects: [defaultEffect('formulaBonus')],
            });
            renderForm();
            renderList();
            clearStatus('pe-status');
        });

        $('pe-load-venice').addEventListener('click', () => {
            selectedId = null;
            current = CP.normalizePower(VENICE_TEMPLATE);
            renderForm();
            renderList();
            clearStatus('pe-status');
        });

        $('pe-load-science').addEventListener('click', () => {
            selectedId = null;
            current = CP.normalizePower(SCIENCE_TEMPLATE);
            renderForm();
            renderList();
            clearStatus('pe-status');
        });

        $('pe-add-effect').addEventListener('click', () => {
            const kind = $('pe-add-kind').value;
            current.effects.push(defaultEffect(kind));
            renderEffects();
            renderPreview();
        });

        $('pe-save').addEventListener('click', () => {
            syncFields();
            const exists = selectedId && store.getPower(selectedId);
            const res = exists && selectedId === current.id
                ? store.updatePower(selectedId, current)
                : store.createPower(current);
            if (!res.ok) {
                setStatus('pe-status', false, res.errors.join(' | '));
                return;
            }
            current = res.power;
            selectedId = res.power.id;
            persist();
            renderForm();
            renderList();
            setStatus('pe-status', true, `${tr('Gespeichert')} (rev ${res.power.revision}).`);
        });

        $('pe-delete').addEventListener('click', () => {
            if (!selectedId || !store.deletePower(selectedId)) {
                setStatus('pe-status', false, tr('Keine gespeicherte Fähigkeit ausgewählt.'));
                return;
            }
            persist();
            const remaining = store.listPowers();
            current = remaining[0] || CP.normalizePower(VENICE_TEMPLATE);
            selectedId = remaining[0] ? remaining[0].id : null;
            renderForm();
            renderList();
            setStatus('pe-status', true, tr('Fähigkeit gelöscht.'));
        });

        $('pe-pin').addEventListener('click', () => {
            try {
                const pinned = CP.pinPowerDefinition(current);
                $('pe-json').value = JSON.stringify(pinned, null, 2);
                setStatus('pe-status', true, tr('Unveränderlicher Snapshot im JSON-Feld erstellt.'));
            } catch (err) {
                setStatus('pe-status', false, err.message);
            }
        });

        $('pe-export').addEventListener('click', () => {
            syncFields();
            try {
                $('pe-json').value = CP.exportPower(current);
                setStatus('pe-json-status', true, tr('JSON erzeugt.'));
            } catch (err) {
                setStatus('pe-json-status', false, err.message);
            }
        });

        $('pe-import').addEventListener('click', () => {
            const res = CP.importPower($('pe-json').value);
            if (!res.ok) {
                setStatus('pe-json-status', false, res.errors.join(' | '));
                return;
            }
            current = res.power;
            selectedId = store.getPower(current.id) ? current.id : null;
            renderForm();
            renderList();
            setStatus('pe-json-status', true, tr('JSON gültig und geladen.'));
        });
    }

    populateCivs();
    if (I18N && I18N.apply) I18N.apply(document);
    renderList();
    renderForm();
    bindEvents();
}());
