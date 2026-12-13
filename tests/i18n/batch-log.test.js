/**
 * Unit tests for opt-in batch submission timestamps and time-spent indicator (X / Y s)
 * in client/logtext.js and client/i18n.js (issue #30).
 * Static – no server needed:
 *
 *   node tests/i18n/batch-log.test.js
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const read = f => fs.readFileSync(path.join(__dirname, '..', '..', 'client', f), 'utf8');

function createCtx(lang, initialStorage = {}) {
    const store = Object.assign({}, initialStorage);
    const localStorage = {
        getItem: k => (Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null),
        setItem: (k, v) => { store[k] = String(v); },
        removeItem: k => { delete store[k]; },
    };
    const ctx = { LANG: lang, console, localStorage };
    ctx.window = ctx;
    vm.createContext(ctx);
    vm.runInContext(read('i18n.js'), ctx);
    vm.runInContext(read('logtext.js') + '\nwindow.LOGTEXT = LOGTEXT;', ctx);
    return { ctx, store };
}

let failed = 0;
const ok = (cond, name, info) => {
    console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${info !== undefined ? '  (' + info + ')' : ''}`);
    if (!cond) failed++;
};

// 1. Default-off behavior & persistence
{
    const { ctx, store } = createCtx('en');
    ok(ctx.LOGTEXT.showBatchTimes() === false, 'default setting is off');

    ctx.LOGTEXT.setShowBatchTimes(true);
    ok(store[ctx.LOGTEXT.BATCH_LOG_KEY] === '1', 'setShowBatchTimes(true) persists "1"');
    ok(ctx.LOGTEXT.showBatchTimes() === true, 'showBatchTimes() returns true after enable');

    ctx.LOGTEXT.setShowBatchTimes(false);
    ok(store[ctx.LOGTEXT.BATCH_LOG_KEY] === '0', 'setShowBatchTimes(false) persists "0"');
    ok(ctx.LOGTEXT.showBatchTimes() === false, 'showBatchTimes() returns false after disable');
}

// 2. Timestamp formatting
{
    const { ctx } = createCtx('en');
    const ts = new Date(2026, 11, 12, 9, 5, 7).getTime();
    ok(ctx.LOGTEXT.formatBatchTime(ts) === '09:05:07', 'formatBatchTime pads HH:MM:SS', ctx.LOGTEXT.formatBatchTime(ts));
    ok(ctx.LOGTEXT.formatBatchTime(null) === '', 'formatBatchTime returns empty string for null');
    ok(ctx.LOGTEXT.formatBatchTime(NaN) === '', 'formatBatchTime returns empty string for NaN');
}

// 3. Budget / time-spent indicator (X / Y s and X s)
{
    const { ctx } = createCtx('en');
    ok(
        ctx.LOGTEXT.formatBatchBudget({ elapsedMs: 20000, turnElapsedMs: 20000, totalMs: 60000 }) === '20 / 60 s',
        'formatBatchBudget renders "20 / 60 s" with budget',
        ctx.LOGTEXT.formatBatchBudget({ elapsedMs: 20000, turnElapsedMs: 20000, totalMs: 60000 })
    );
    ok(
        ctx.LOGTEXT.formatBatchBudget({ elapsedMs: 15000, turnElapsedMs: 35000, totalMs: 60000 }) === '35 / 60 s',
        'formatBatchBudget prefers turnElapsedMs over elapsedMs',
        ctx.LOGTEXT.formatBatchBudget({ elapsedMs: 15000, turnElapsedMs: 35000, totalMs: 60000 })
    );
    ok(
        ctx.LOGTEXT.formatBatchBudget({ elapsedMs: 12400, totalMs: null }) === '12 s',
        'formatBatchBudget falls back to elapsedMs without totalMs',
        ctx.LOGTEXT.formatBatchBudget({ elapsedMs: 12400, totalMs: null })
    );
    ok(
        ctx.LOGTEXT.formatBatchBudget({ elapsedMs: 8600, totalMs: 0 }) === '9 s',
        'formatBatchBudget omits budget denominator when totalMs is 0',
        ctx.LOGTEXT.formatBatchBudget({ elapsedMs: 8600, totalMs: 0 })
    );
    ok(
        ctx.LOGTEXT.formatBatchBudget({ submittedAt: Date.now() }) === '',
        'formatBatchBudget returns empty string when no timing fields exist'
    );
}

// 4. Badge HTML & DE/EN i18n
{
    const ts = new Date(2026, 11, 12, 14, 22, 5).getTime();
    const batch = { submittedAt: ts, elapsedMs: 20000, turnElapsedMs: 20000, totalMs: 60000, count: 3, logSeq: 12 };

    const en = createCtx('en').ctx;
    const enHtml = en.LOGTEXT.batchBadgeHtml(batch);
    ok(enHtml.includes('14:22:05') && enHtml.includes('20 / 60 s'), 'EN badge shows timestamp and X / Y s', enHtml);
    ok(enHtml.includes('title="Batch submitted (3 actions)"'), 'EN badge translates tooltip (plural)', enHtml);
    ok(en.HC_I18N.t('Batch-Zeitstempel anzeigen') === 'Show batch timestamps', 'EN toggle label translated');

    const de = createCtx('de').ctx;
    const deHtml = de.LOGTEXT.batchBadgeHtml({ ...batch, count: 1 });
    ok(deHtml.includes('title="Batch eingereicht (1 Aktion)"'), 'DE badge uses singular tooltip', deHtml);
    ok(de.HC_I18N.t('Batch-Zeitstempel anzeigen') === 'Batch-Zeitstempel anzeigen', 'DE toggle label intact');
}

// 5. One badge per batch (not per action), default off, range scoping
{
    const { ctx } = createCtx('en');
    const ts1 = new Date(2026, 11, 12, 14, 0, 10).getTime();
    const ts2 = new Date(2026, 11, 12, 14, 0, 25).getTime();
    const entries = [
        { seq: 10, c: 'act', m: 'Action 1a' },
        { seq: 11, c: 'act', m: 'Action 1b' },
        { seq: 12, c: 'act', m: 'Action 1c' },
        { seq: 13, c: 'act', m: 'Action 2a' },
        { seq: 14, c: 'act', m: 'Action 2b' },
    ];
    const batchLog = [
        // Outside visible slice (seq 5 < 10) -> must not render
        { submittedAt: ts1 - 30000, elapsedMs: 5000, totalMs: 60000, count: 2, fromLogSeq: 3, logSeq: 5 },
        // Batch 1 covering seq 10..12
        { submittedAt: ts1, elapsedMs: 10000, turnElapsedMs: 10000, totalMs: 60000, count: 3, fromLogSeq: 9, logSeq: 12 },
        // Batch 2 covering seq 13..14 (no totalMs)
        { submittedAt: ts2, elapsedMs: 15000, turnElapsedMs: 25000, totalMs: null, count: 2, fromLogSeq: 12, logSeq: 14 },
        // Outside visible slice (seq 20 > 14) -> must not render
        { submittedAt: ts2 + 10000, elapsedMs: 10000, totalMs: 60000, count: 1, fromLogSeq: 19, logSeq: 20 },
    ];
    const renderChunk = chunk => chunk.map(e => `<div class="logline ${e.c}">${e.m}</div>`).join('');

    const offHtml = ctx.LOGTEXT.renderWithBatchTimes(entries, batchLog, renderChunk);
    ok(!offHtml.includes('batch-ts'), 'renderWithBatchTimes emits no badges when default-off');

    ctx.LOGTEXT.setShowBatchTimes(true);
    const onHtml = ctx.LOGTEXT.renderWithBatchTimes(entries, batchLog, renderChunk);
    const badges = onHtml.match(/class="logline batch-ts"/g) || [];
    ok(badges.length === 2, 'renders exactly one badge per visible batch (2, not 5)', String(badges.length));
    ok(onHtml.includes('14:00:10 · 10 / 60 s'), 'batch 1 renders timestamp and "10 / 60 s"');
    ok(onHtml.includes('14:00:25 · 25 s'), 'batch 2 renders timestamp and "25 s" without budget');
    ok(
        onHtml.indexOf('Action 1c') < onHtml.indexOf('14:00:10') &&
        onHtml.indexOf('14:00:10') < onHtml.indexOf('Action 2a'),
        'batch 1 badge appears right after its last action and before batch 2'
    );
    ok(
        onHtml.indexOf('Action 2b') < onHtml.indexOf('14:00:25'),
        'batch 2 badge appears right after its last action'
    );
}

console.log(failed ? `\n${failed} check(s) failed` : '\nAll checks passed');
process.exit(failed ? 1 : 0);
