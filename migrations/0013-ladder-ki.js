/**
 * Optional KI opponents in the correspondence bot ladder (issue #19):
 *
 *   · arena_standings."userId": widen from uuid to varchar(64) so canonical KI identities
 *     ('ki:leicht', 'ki:mittel', 'ki:schwer') share the same standings table and primary key
 *     (version, "userId") as bot user UUIDs. Backfill any existing KI seats from ladder games.
 *   · arena_ki_ratings: persistent MMR and gamesPlayed per canonical KI level id, updated
 *     inside the shared result transaction (utils/rating.js book).
 */
exports.up = async db => {
    await db.query(`ALTER TABLE arena_standings ALTER COLUMN "userId" TYPE varchar(64) USING "userId"::text`);

    await db.query(`INSERT INTO arena_standings (version, "userId", name, games, wins, draws)
        SELECT g.data->>'engine',
               'ki:' || (s.seat->>'kiLevel'),
               (array_agg(coalesce(nullif(s.seat->>'name', ''), 'KI ' || initcap(s.seat->>'kiLevel')) ORDER BY g."createdAt", g.id))[1],
               count(*) FILTER (WHERE c.counted),
               count(*) FILTER (WHERE c.counted AND NOT c.replaced AND c.winners = 1
                   AND (g.data->'result'->'winners') ? coalesce(nullif(s.seat->>'name', ''), 'KI ' || initcap(s.seat->>'kiLevel'))),
               count(*) FILTER (WHERE c.counted AND NOT c.replaced AND c.winners <> 1)
          FROM async_games g
         CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(g.data->'seats') = 'array' THEN g.data->'seats' ELSE '[]' END) AS s(seat)
         CROSS JOIN LATERAL (SELECT
                g.status = 'finished' AND g.data->'result'->>'gameId' IS NOT NULL AS counted,
                coalesce(s.seat->>'replaced', 'false') = 'true' AS replaced,
                CASE WHEN jsonb_typeof(g.data->'result'->'winners') = 'array' THEN jsonb_array_length(g.data->'result'->'winners') ELSE 0 END AS winners) c
         WHERE g."arenaLadder" AND g.data->>'engine' IS NOT NULL
           AND s.seat->>'userId' IS NULL
           AND s.seat->>'kind' = 'ki'
           AND s.seat->>'kiLevel' IN ('leicht', 'mittel', 'schwer')
         GROUP BY 1, 2
        ON CONFLICT DO NOTHING`);

    await db.query(`CREATE TABLE IF NOT EXISTS arena_ki_ratings (
        id varchar(64) PRIMARY KEY,
        mmr integer NOT NULL DEFAULT 1000,
        "gamesPlayed" integer NOT NULL DEFAULT 0,
        "updatedAt" timestamptz NOT NULL DEFAULT now()
    )`);
};
