import type { PGlite } from "@electric-sql/pglite";
import type postgres from "postgres";
import { MIGRATIONS } from "./migrations";

const ADVISORY_LOCK_ID = 7247241;

const CREATE_MIGRATIONS_TABLE_SQL = `
CREATE TABLE IF NOT EXISTS _hisab_migrations (
  id TEXT PRIMARY KEY,
  checksum TEXT NOT NULL,
  applied_at BIGINT NOT NULL
);`;

/**
 * Verifies that all embedded migrations are recorded in `_hisab_migrations`.
 * Returns any pending migration IDs.
 */
export async function getPendingPgMigrations(sql: postgres.Sql): Promise<string[]> {
  const exists = await sql<{ tbl: string | null }[]>`SELECT to_regclass('public._hisab_migrations') AS tbl`;
  if (!exists[0]?.tbl) return MIGRATIONS.map((m) => m.id);
  const applied = await sql<{ id: string; checksum: string }[]>`SELECT id, checksum FROM _hisab_migrations`;
  const appliedMap = new Map(applied.map((r) => [r.id, r.checksum]));
  const pending: string[] = [];
  for (const m of MIGRATIONS) {
    const existing = appliedMap.get(m.id);
    if (!existing) {
      pending.push(m.id);
    } else if (existing !== m.checksum) {
      throw new Error(
        `[hisab/db] Migration checksum mismatch for ${m.id}: DB has ${existing}, code expects ${m.checksum}`,
      );
    }
  }
  return pending;
}

/**
 * Applies any pending SQL migrations inside individual transactions protected by an advisory lock.
 */
export async function runMigrationsPg(sql: postgres.Sql): Promise<string[]> {
  await sql`SELECT pg_advisory_lock(${ADVISORY_LOCK_ID})`;
  try {
    await sql.unsafe(CREATE_MIGRATIONS_TABLE_SQL);
    const pendingIds = new Set(await getPendingPgMigrations(sql));
    const appliedNow: string[] = [];
    for (const m of MIGRATIONS) {
      if (!pendingIds.has(m.id)) continue;
      await sql.begin(async (tx) => {
        await tx.unsafe(m.sql);
        await tx`
          INSERT INTO _hisab_migrations (id, checksum, applied_at)
          VALUES (${m.id}, ${m.checksum}, ${Date.now()})
        `;
      });
      appliedNow.push(m.id);
    }
    return appliedNow;
  } finally {
    await sql`SELECT pg_advisory_unlock(${ADVISORY_LOCK_ID})`;
  }
}

/**
 * Drops and recreates the `public` schema, then applies all migrations from scratch.
 * DESTRUCTIVE — only invoke via explicit clean-slate reset tooling.
 */
export async function resetAndMigratePg(sql: postgres.Sql): Promise<string[]> {
  await sql`SELECT pg_advisory_lock(${ADVISORY_LOCK_ID})`;
  try {
    await sql.begin(async (tx) => {
      await tx.unsafe("DROP SCHEMA IF EXISTS public CASCADE");
      await tx.unsafe("CREATE SCHEMA public");
      await tx.unsafe("GRANT ALL ON SCHEMA public TO CURRENT_USER");
      await tx.unsafe("GRANT ALL ON SCHEMA public TO public");
    });
    return await runMigrationsPg(sql);
  } finally {
    await sql`SELECT pg_advisory_unlock(${ADVISORY_LOCK_ID})`;
  }
}

/**
 * Applies all pending migrations on an embedded PGlite instance (dev/test).
 */
export async function runMigrationsPglite(pglite: PGlite): Promise<string[]> {
  await pglite.exec(CREATE_MIGRATIONS_TABLE_SQL);
  const res = await pglite.query<{ id: string; checksum: string }>("SELECT id, checksum FROM _hisab_migrations");
  const applied = new Map(res.rows.map((r) => [r.id, r.checksum]));
  const appliedNow: string[] = [];
  for (const m of MIGRATIONS) {
    const prev = applied.get(m.id);
    if (prev) {
      if (prev !== m.checksum) {
        throw new Error(`[hisab/db] PGlite migration checksum mismatch for ${m.id}`);
      }
      continue;
    }
    await pglite.exec("BEGIN");
    try {
      await pglite.exec(m.sql);
      await pglite.query(
        "INSERT INTO _hisab_migrations (id, checksum, applied_at) VALUES ($1, $2, $3)",
        [m.id, m.checksum, Date.now()],
      );
      await pglite.exec("COMMIT");
    } catch (err) {
      await pglite.exec("ROLLBACK");
      throw err;
    }
    appliedNow.push(m.id);
  }
  return appliedNow;
}
