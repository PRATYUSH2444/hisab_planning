#!/usr/bin/env node
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import postgres from "postgres";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const migrationsDir = path.join(__dirname, "migrations");

// Load root .env when running locally if connection strings are not already in process.env
if (!process.env.DATABASE_URL_UNPOOLED && !process.env.DATABASE_URL) {
  for (const candidate of [
    path.resolve(__dirname, "../../.env"),
    path.resolve(process.cwd(), ".env"),
  ]) {
    if (!fs.existsSync(candidate)) continue;
    const raw = fs.readFileSync(candidate, "utf8");
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const eqIdx = trimmed.indexOf("=");
      if (eqIdx <= 0) continue;
      const key = trimmed.slice(0, eqIdx).trim();
      let val = trimmed.slice(eqIdx + 1).trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1);
      }
      if (!(key in process.env)) process.env[key] = val;
    }
    break;
  }
}

const args = new Set(process.argv.slice(2));
const shouldReset = args.has("--reset");
const dryRun = args.has("--status");

const targetUrl = process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL;
if (!targetUrl || !targetUrl.startsWith("postgres")) {
  console.error("[db:migrate] Missing DATABASE_URL_UNPOOLED / DATABASE_URL pointing to PostgreSQL.");
  process.exit(1);
}

const sslOpts =
  targetUrl.includes("sslmode=") || targetUrl.includes("localhost") || targetUrl.includes("127.0.0.1")
    ? {}
    : { ssl: "require" };

const sql = postgres(targetUrl, {
  max: 1,
  prepare: false,
  connect_timeout: 20,
  onnotice: () => {},
  ...sslOpts,
});

const files = fs
  .readdirSync(migrationsDir)
  .filter((f) => f.endsWith(".sql"))
  .sort();

const migrations = files.map((f) => {
  const content = fs.readFileSync(path.join(migrationsDir, f), "utf8").replace(/\r\n/g, "\n");
  return {
    id: f.replace(/\.sql$/, ""),
    checksum: crypto.createHash("sha256").update(content, "utf8").digest("hex"),
    sql: content,
  };
});

const ADVISORY_LOCK_ID = 7247241;

try {
  await sql`SELECT pg_advisory_lock(${ADVISORY_LOCK_ID})`;
  if (shouldReset) {
    console.log("[db:migrate] --reset: dropping and recreating public schema...");
    await sql.begin(async (tx) => {
      await tx.unsafe("DROP SCHEMA IF EXISTS public CASCADE");
      await tx.unsafe("CREATE SCHEMA public");
      await tx.unsafe("GRANT ALL ON SCHEMA public TO CURRENT_USER");
      await tx.unsafe("GRANT ALL ON SCHEMA public TO public");
    });
  }

  await sql.unsafe(`
    CREATE TABLE IF NOT EXISTS _hisab_migrations (
      id TEXT PRIMARY KEY,
      checksum TEXT NOT NULL,
      applied_at BIGINT NOT NULL
    )
  `);

  const rows = await sql`SELECT id, checksum, applied_at FROM _hisab_migrations ORDER BY id`;
  const applied = new Map(rows.map((r) => [r.id, r.checksum]));

  if (dryRun) {
    for (const m of migrations) {
      const state = applied.has(m.id) ? (applied.get(m.id) === m.checksum ? "APPLIED" : "CHECKSUM_MISMATCH") : "PENDING";
      console.log(`  ${m.id}: ${state}`);
    }
  } else {
    let appliedCount = 0;
    for (const m of migrations) {
      const existing = applied.get(m.id);
      if (existing) {
        if (existing !== m.checksum) {
          throw new Error(`Migration checksum mismatch for ${m.id}: DB=${existing}, disk=${m.checksum}`);
        }
        continue;
      }
      await sql.begin(async (tx) => {
        await tx.unsafe(m.sql);
        await tx`
          INSERT INTO _hisab_migrations (id, checksum, applied_at)
          VALUES (${m.id}, ${m.checksum}, ${Date.now()})
        `;
      });
      appliedCount += 1;
      console.log(`[db:migrate] Applied ${m.id} cleanly.`);
    }
    if (appliedCount === 0) {
      console.log("[db:migrate] Database already up to date.");
    }
  }
} finally {
  await sql`SELECT pg_advisory_unlock(${ADVISORY_LOCK_ID})`.catch(() => {});
  await sql.end();
}
