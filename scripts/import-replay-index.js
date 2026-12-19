#!/usr/bin/env node
/**
 * Import local bot `replays/index.jsonl` match records into the PostgreSQL `users` and `games`
 * tables, reconstructing `oldMmr` / `newMmr` from `mmrShift` (#100).
 *
 * Usage:
 *   node scripts/import-replay-index.js <index.jsonl> [--since YYYY-MM-DD] [--until YYYY-MM-DD]
 *        [--ranked-only] [--bots-only] [--arena] [--limit N] [--base-mmr 1000] [--sql]
 *
 * Pipe `--sql` directly into psql:
 *   node scripts/import-replay-index.js H:/git/hochciv-bot/runs/replays/index.jsonl --since 2026-11-30 --ranked-only --bots-only --arena --sql \
 *     | ssh b6700 "docker exec -i hochciv-ladder-mvp-db-1 psql -X -v ON_ERROR_STOP=1 -U hochciv -d hochciv"
 */
const fs = require('fs');
const path = require('path');

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function parseDateBound(raw, endOfDay) {
    if (raw == null || raw === '') return null;
    const s = String(raw).trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
        const d = new Date(s + (endOfDay ? 'T23:59:59.999Z' : 'T00:00:00.000Z'));
        return Number.isNaN(d.getTime()) ? null : d.getTime();
    }
    const d = new Date(s);
    return Number.isNaN(d.getTime()) ? null : d.getTime();
}

function parseArgs(argv) {
    const opts = {
        indexPath: null,
        since: null,
        until: null,
        rankedOnly: false,
        botsOnly: false,
        arena: false,
        limit: null,
        baseMmr: 1000,
        sql: false,
        dryRun: false,
    };
    for (let i = 0; i < argv.length; i++) {
        const a = argv[i];
        if (a === '--since') opts.since = parseDateBound(argv[++i], false);
        else if (a === '--until') opts.until = parseDateBound(argv[++i], true);
        else if (a === '--ranked-only') opts.rankedOnly = true;
        else if (a === '--bots-only') opts.botsOnly = true;
        else if (a === '--arena') opts.arena = true;
        else if (a === '--limit') opts.limit = Math.max(1, parseInt(argv[++i], 10) || 0) || null;
        else if (a === '--base-mmr') opts.baseMmr = Math.max(0, parseInt(argv[++i], 10) || 1000);
        else if (a === '--sql') opts.sql = true;
        else if (a === '--dry-run') opts.dryRun = true;
        else if (!a.startsWith('-') && !opts.indexPath) opts.indexPath = a;
    }
    return opts;
}

function parseIndexLines(text, opts = {}) {
    const byId = new Map();
    for (const line of String(text || '').split(/\r?\n/)) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        let row;
        try { row = JSON.parse(trimmed); } catch { continue; }
        if (!row || !UUID_RE.test(String(row.id || '')) || !row.date || !Array.isArray(row.players)) continue;
        if (byId.has(row.id)) continue;

        const ms = new Date(row.date).getTime();
        if (!Number.isFinite(ms)) continue;
        if (opts.since != null && ms < opts.since) continue;
        if (opts.until != null && ms > opts.until) continue;
        if (opts.rankedOnly && row.ranked !== true) continue;
        if (opts.botsOnly && (!row.players.length || !row.players.every(p => p && p.kind === 'bot'))) continue;

        byId.set(row.id, row);
    }

    let entries = [...byId.values()].sort((a, b) =>
        (new Date(a.date).getTime() - new Date(b.date).getTime()) || String(a.id).localeCompare(String(b.id))
    );
    if (opts.limit && entries.length > opts.limit) entries = entries.slice(-opts.limit);
    return entries;
}

function sqlStr(v) {
    if (v == null) return 'NULL';
    return "'" + String(v).replace(/'/g, "''") + "'";
}

/**
 * Generate an idempotent transactional SQL script that creates missing accounts,
 * inserts non-duplicate `games` rows with reconstructed `oldMmr`/`newMmr`, and
 * updates `users.mmr` and `users."gamesPlayed"`.
 */
function buildImportSql(entries, { baseMmr = 1000, arena = false } = {}) {
    const users = new Map();
    for (const e of entries) {
        for (const p of e.players) {
            if (!p || !p.name || p.kind === 'ki') continue;
            if (!users.has(p.name)) users.set(p.name, p.kind === 'bot' ? 'bot' : 'user');
        }
    }

    const userInserts = [...users.entries()].map(([name, accountType]) =>
        `INSERT INTO users (id, username, email, password_hash, "accountType", "isActive", mmr, "gamesPlayed", "createdAt", "updatedAt")\n` +
        `VALUES (gen_random_uuid(), ${sqlStr(name)}, NULL, NULL, ${sqlStr(accountType)}, true, ${Number(baseMmr)}, 0, NOW(), NOW())\n` +
        `ON CONFLICT (username) DO NOTHING;`
    ).join('\n');

    const payload = entries.map(e => ({
        id: e.id,
        date: new Date(e.date).toISOString(),
        version: e.version || null,
        rounds: Number.isInteger(e.rounds) ? e.rounds : 1,
        winner: Array.isArray(e.winners) && e.winners.length === 1 ? e.winners[0] : null,
        players: e.players.filter(p => p && p.name).map(p => ({
            name: p.name,
            kind: p.kind || 'human',
            civ: p.nation || null,
            points: Number(p.points) || 0,
            isWinner: !!p.winner,
            mmrShift: typeof p.mmrShift === 'number' && Number.isFinite(p.mmrShift) ? p.mmrShift : null,
        })),
    }));

    return [
        'BEGIN;',
        userInserts,
        'CREATE TEMP TABLE _imp_users (username TEXT PRIMARY KEY, id UUID NOT NULL, mmr INT NOT NULL, added INT NOT NULL DEFAULT 0) ON COMMIT DROP;',
        `INSERT INTO _imp_users (username, id, mmr, added)
SELECT username, id, mmr, 0 FROM users WHERE username IN (${[...users.keys()].map(sqlStr).join(', ') || "''"});`,
        `DO $$
DECLARE
    g jsonb;
    p jsonb;
    plist jsonb;
    u_id uuid;
    cur_mmr int;
    new_mmr int;
    shift_val int;
    p_obj jsonb;
    facts_obj jsonb := ${arena ? `'{"arena": true}'::jsonb` : 'NULL::jsonb'};
    inserted_count int := 0;
BEGIN
    FOR g IN SELECT * FROM jsonb_array_elements(${sqlStr(JSON.stringify(payload))}::jsonb)
    LOOP
        IF EXISTS (SELECT 1 FROM games WHERE id = (g->>'id')::uuid) THEN
            CONTINUE;
        END IF;
        plist := '[]'::jsonb;
        FOR p IN SELECT * FROM jsonb_array_elements(g->'players')
        LOOP
            u_id := NULL;
            cur_mmr := NULL;
            IF (p->>'kind') <> 'ki' THEN
                SELECT id, mmr INTO u_id, cur_mmr FROM _imp_users WHERE username = p->>'name';
            END IF;
            p_obj := jsonb_build_object(
                'name', p->>'name',
                'dbUserId', u_id,
                'civ', p->'civ',
                'points', COALESCE((p->>'points')::int, 0),
                'isWinner', COALESCE((p->>'isWinner')::boolean, false),
                'isKi', (p->>'kind') = 'ki'
            );
            IF ${arena ? 'true' : 'false'} THEN
                p_obj := p_obj || '{"arena": true}'::jsonb;
            END IF;
            IF (p->>'mmrShift') IS NOT NULL AND cur_mmr IS NOT NULL THEN
                shift_val := (p->>'mmrShift')::int;
                new_mmr := GREATEST(0, cur_mmr + shift_val);
                p_obj := p_obj || jsonb_build_object('mmrShift', shift_val, 'oldMmr', cur_mmr, 'newMmr', new_mmr);
                UPDATE _imp_users SET mmr = new_mmr, added = added + 1 WHERE id = u_id;
            ELSIF u_id IS NOT NULL THEN
                UPDATE _imp_users SET added = added + 1 WHERE id = u_id;
            END IF;
            plist := plist || jsonb_build_array(p_obj);
        END LOOP;
        INSERT INTO games (id, version, "durationRounds", "matchDate", "winnerUsername", participants, facts, "createdAt", "updatedAt")
        VALUES (
            (g->>'id')::uuid,
            g->>'version',
            COALESCE((g->>'rounds')::int, 1),
            (g->>'date')::timestamptz,
            g->>'winner',
            plist::json,
            facts_obj,
            (g->>'date')::timestamptz,
            (g->>'date')::timestamptz
        )
        ON CONFLICT (id) DO NOTHING;
        inserted_count := inserted_count + 1;
    END LOOP;
    UPDATE users u
    SET mmr = t.mmr, "gamesPlayed" = u."gamesPlayed" + t.added, "updatedAt" = NOW()
    FROM _imp_users t
    WHERE u.id = t.id AND t.added > 0;
    RAISE NOTICE 'Imported % new games.', inserted_count;
END $$;`,
        'COMMIT;',
    ].filter(Boolean).join('\n');
}

if (require.main === module) {
    const opts = parseArgs(process.argv.slice(2));
    if (!opts.indexPath) {
        console.error('Usage: node scripts/import-replay-index.js <index.jsonl> [--since YYYY-MM-DD] [--until YYYY-MM-DD] [--ranked-only] [--bots-only] [--arena] [--limit N] [--base-mmr 1000] [--sql] [--dry-run]');
        process.exit(1);
    }
    const text = fs.readFileSync(path.resolve(opts.indexPath), 'utf8');
    const entries = parseIndexLines(text, opts);
    if (opts.dryRun) {
        console.log(JSON.stringify({
            matchedGames: entries.length,
            earliest: entries[0]?.date || null,
            latest: entries[entries.length - 1]?.date || null,
        }, null, 2));
        process.exit(0);
    }
    if (opts.sql || !process.env.DATABASE_URL) {
        process.stdout.write(buildImportSql(entries, { baseMmr: opts.baseMmr, arena: opts.arena }) + '\n');
        process.exit(0);
    }
}

module.exports = { parseArgs, parseDateBound, parseIndexLines, buildImportSql };
