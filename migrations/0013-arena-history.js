/** Persist the origin of finished matches independently of replay retention. */
exports.up = async db => {
    await db.query('ALTER TABLE games ADD COLUMN IF NOT EXISTS arena jsonb');
    await db.query(`UPDATE games AS finished
        SET arena = '{"kind":"ladder"}'::jsonb,
            facts = CASE WHEN finished.facts IS NOT NULL
                THEN finished.facts || '{"arena":{"kind":"ladder"}}'::jsonb END
        FROM async_games AS active
        WHERE active."arenaLadder" AND active.data->'result'->>'gameId' = finished.id::text
          AND finished.arena IS NULL`);
    await db.query('CREATE INDEX IF NOT EXISTS games_arena_metadata ON games USING gin (arena jsonb_path_ops)');
};
