import { PGlite } from "@electric-sql/pglite";
import { drizzle as drizzlePg, type PostgresJsDatabase } from "drizzle-orm/postgres-js";
import { drizzle as drizzlePglite, type PgliteDatabase } from "drizzle-orm/pglite";
import postgres from "postgres";
import { getPendingPgMigrations, runMigrationsPg, runMigrationsPglite } from "./migrate";
import * as schema from "./schema";

export * from "./migrate";
export * from "./schema";

export type HisabDb = PostgresJsDatabase<typeof schema> | PgliteDatabase<typeof schema>;

export function sslOptionsForUrl(url: string): { ssl?: "require" } {
  // Never pass `{ ssl: undefined }` into postgres.js: `"ssl" in opts` would overwrite URL `?sslmode=require`.
  if (url.includes("sslmode=")) return {};
  if (url.includes("localhost") || url.includes("127.0.0.1")) return {};
  return { ssl: "require" };
}

let cachedDb: HisabDb | null = null;
let dbPromise: Promise<HisabDb> | null = null;

async function ensurePostgresReady(pooledClient: postgres.Sql, directUrl: string | undefined): Promise<void> {
  const autoMigrate =
    process.env.AUTO_MIGRATE === "1" ||
    process.env.VITEST === "true" ||
    process.env.NODE_ENV !== "production";

  const checkUrl = directUrl && directUrl.startsWith("postgres") ? directUrl : null;
  if (autoMigrate) {
    if (checkUrl) {
      const direct = postgres(checkUrl, {
        max: 1,
        connect_timeout: 15,
        onnotice: () => {},
        ...sslOptionsForUrl(checkUrl),
      });
      try {
        await runMigrationsPg(direct);
      } finally {
        await direct.end();
      }
    } else {
      await runMigrationsPg(pooledClient);
    }
    return;
  }

  const pending = await getPendingPgMigrations(pooledClient);
  if (pending.length > 0) {
    throw new Error(
      `[hisab/db] Unapplied migrations in production (${pending.join(", ")}). Run "pnpm db:migrate" before starting the server.`,
    );
  }
}

export async function getDb(databaseUrl = process.env.DATABASE_URL): Promise<HisabDb> {
  if (cachedDb) return cachedDb;
  if (dbPromise) return dbPromise;

  dbPromise = (async () => {
    if (databaseUrl && databaseUrl.startsWith("postgres")) {
      const unpooledUrl = process.env.DATABASE_URL_UNPOOLED;
      const isPooled = databaseUrl.includes("-pooler");
      const maxPool = Math.min(20, Math.max(2, Number(process.env.DB_POOL_MAX ?? "10") || 10));
      const client = postgres(databaseUrl, {
        max: maxPool,
        prepare: !isPooled,
        idle_timeout: 20,
        connect_timeout: 15,
        onnotice: () => {},
        ...sslOptionsForUrl(databaseUrl),
      });
      await ensurePostgresReady(client, unpooledUrl);
      cachedDb = drizzlePg(client, { schema });
      return cachedDb;
    }

    const dataDir = process.env.PGLITE_DIR ?? "memory://";
    const pglite = new PGlite(dataDir);
    await runMigrationsPglite(pglite);
    cachedDb = drizzlePglite(pglite, { schema });
    return cachedDb;
  })().catch((err) => {
    dbPromise = null;
    throw err;
  });

  return dbPromise;
}

export function resetDbCache() {
  cachedDb = null;
  dbPromise = null;
}
