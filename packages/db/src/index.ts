import { PGlite } from "@electric-sql/pglite";
import { drizzle as drizzlePg, type PostgresJsDatabase } from "drizzle-orm/postgres-js";
import { drizzle as drizzlePglite, type PgliteDatabase } from "drizzle-orm/pglite";
import postgres from "postgres";
import * as schema from "./schema";

export * from "./schema";

export type HisabDb = PostgresJsDatabase<typeof schema> | PgliteDatabase<typeof schema>;

const DDL = `
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  password_hash TEXT,
  google_sub TEXT UNIQUE,
  apple_sub TEXT UNIQUE,
  avatar TEXT,
  lang TEXT NOT NULL DEFAULT 'en',
  currency TEXT NOT NULL DEFAULT 'INR',
  upi_id TEXT,
  push_token TEXT,
  notify_group BOOLEAN NOT NULL DEFAULT true,
  notify_expense BOOLEAN NOT NULL DEFAULT true,
  notify_payment BOOLEAN NOT NULL DEFAULT true,
  created_at BIGINT NOT NULL
);
ALTER TABLE users ADD COLUMN IF NOT EXISTS password_hash TEXT;
CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  expires_at BIGINT NOT NULL,
  created_at BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_user_idx ON sessions(user_id);
CREATE TABLE IF NOT EXISTS email_otps (
  email TEXT PRIMARY KEY,
  code_hash TEXT NOT NULL,
  expires_at BIGINT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  sent_at BIGINT NOT NULL
);
CREATE TABLE IF NOT EXISTS trips (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  type TEXT NOT NULL DEFAULT 'trip',
  destination TEXT,
  currency TEXT NOT NULL DEFAULT 'INR',
  budget_minor BIGINT,
  simplify BOOLEAN NOT NULL DEFAULT true,
  invite_token TEXT NOT NULL UNIQUE,
  start_date TEXT,
  end_date TEXT,
  created_by TEXT NOT NULL REFERENCES users(id),
  created_at BIGINT NOT NULL,
  deleted_at BIGINT
);
CREATE TABLE IF NOT EXISTS trip_members (
  id TEXT PRIMARY KEY,
  trip_id TEXT NOT NULL REFERENCES trips(id),
  user_id TEXT REFERENCES users(id),
  name TEXT NOT NULL,
  email TEXT,
  created_at BIGINT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS trip_members_user_uq ON trip_members(trip_id, user_id) WHERE user_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS trip_members_trip_idx ON trip_members(trip_id);
CREATE INDEX IF NOT EXISTS trip_members_email_idx ON trip_members(email) WHERE user_id IS NULL;
CREATE TABLE IF NOT EXISTS itinerary_items (
  id TEXT PRIMARY KEY,
  trip_id TEXT NOT NULL REFERENCES trips(id),
  day_number INTEGER NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0,
  type TEXT NOT NULL DEFAULT 'explore',
  title TEXT NOT NULL,
  place_id TEXT,
  address TEXT,
  lat DOUBLE PRECISION,
  lng DOUBLE PRECISION,
  phone TEXT,
  price_estimate TEXT,
  rating REAL,
  notes TEXT,
  start_time TEXT,
  created_by TEXT NOT NULL REFERENCES users(id),
  created_at BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS itinerary_trip_idx ON itinerary_items(trip_id, day_number, sort_order);
CREATE TABLE IF NOT EXISTS expenses (
  id TEXT PRIMARY KEY,
  trip_id TEXT NOT NULL REFERENCES trips(id),
  description TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'general',
  currency TEXT NOT NULL,
  amount BIGINT NOT NULL,
  date TEXT NOT NULL,
  split_mode TEXT NOT NULL DEFAULT 'equal',
  split_inputs JSONB,
  receipt_key TEXT,
  created_by TEXT NOT NULL REFERENCES users(id),
  created_at BIGINT NOT NULL,
  updated_at BIGINT NOT NULL,
  deleted_at BIGINT
);
CREATE INDEX IF NOT EXISTS expenses_trip_idx ON expenses(trip_id);
CREATE TABLE IF NOT EXISTS expense_shares (
  expense_id TEXT NOT NULL REFERENCES expenses(id),
  member_id TEXT NOT NULL REFERENCES trip_members(id),
  paid BIGINT NOT NULL DEFAULT 0,
  owed BIGINT NOT NULL DEFAULT 0,
  PRIMARY KEY (expense_id, member_id)
);
CREATE INDEX IF NOT EXISTS expense_shares_member_idx ON expense_shares(member_id);
CREATE TABLE IF NOT EXISTS settlements (
  id TEXT PRIMARY KEY,
  trip_id TEXT NOT NULL REFERENCES trips(id),
  currency TEXT NOT NULL,
  from_member TEXT NOT NULL REFERENCES trip_members(id),
  to_member TEXT NOT NULL REFERENCES trip_members(id),
  amount BIGINT NOT NULL,
  date TEXT NOT NULL,
  method TEXT NOT NULL DEFAULT 'upi',
  note TEXT,
  created_by TEXT NOT NULL REFERENCES users(id),
  created_at BIGINT NOT NULL,
  deleted_at BIGINT
);
CREATE INDEX IF NOT EXISTS settlements_trip_idx ON settlements(trip_id);
CREATE TABLE IF NOT EXISTS activity (
  id TEXT PRIMARY KEY,
  trip_id TEXT NOT NULL REFERENCES trips(id),
  actor_id TEXT NOT NULL REFERENCES users(id),
  type TEXT NOT NULL,
  data JSONB NOT NULL,
  created_at BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS activity_trip_idx ON activity(trip_id, created_at);
CREATE TABLE IF NOT EXISTS email_outbox (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  activity_id TEXT NOT NULL REFERENCES activity(id),
  created_at BIGINT NOT NULL,
  sent_at BIGINT
);
CREATE INDEX IF NOT EXISTS email_outbox_pending_idx ON email_outbox(user_id) WHERE sent_at IS NULL;
CREATE TABLE IF NOT EXISTS email_daily (
  day TEXT PRIMARY KEY,
  count INTEGER NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS receipt_blobs (
  key TEXT PRIMARY KEY,
  content_type TEXT NOT NULL,
  bytes_b64 TEXT NOT NULL,
  size_bytes INTEGER NOT NULL,
  uploaded_by TEXT NOT NULL REFERENCES users(id),
  created_at BIGINT NOT NULL,
  deleted_at BIGINT
);
CREATE INDEX IF NOT EXISTS receipt_blobs_deleted_idx ON receipt_blobs(deleted_at);
CREATE TABLE IF NOT EXISTS idempotency_keys (
  key TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  scope TEXT NOT NULL,
  status_code INTEGER NOT NULL,
  response JSONB NOT NULL,
  created_at BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS idempotency_created_idx ON idempotency_keys(created_at);
CREATE TABLE IF NOT EXISTS public_links (
  token_hash TEXT PRIMARY KEY,
  kind TEXT NOT NULL,
  owner_id TEXT NOT NULL REFERENCES users(id),
  target_type TEXT NOT NULL,
  target_id TEXT NOT NULL,
  meta JSONB,
  expires_at BIGINT NOT NULL,
  revoked_at BIGINT,
  created_at BIGINT NOT NULL,
  last_accessed_at BIGINT
);
CREATE INDEX IF NOT EXISTS public_links_owner_idx ON public_links(owner_id, created_at);
CREATE INDEX IF NOT EXISTS public_links_target_idx ON public_links(target_type, target_id);
CREATE TABLE IF NOT EXISTS pay_claims (
  id TEXT PRIMARY KEY,
  token_hash TEXT REFERENCES public_links(token_hash),
  from_user_id TEXT,
  from_name TEXT NOT NULL,
  to_user_id TEXT NOT NULL REFERENCES users(id),
  friend_key TEXT NOT NULL,
  currency TEXT NOT NULL,
  amount BIGINT NOT NULL,
  method TEXT NOT NULL DEFAULT 'upi',
  reference TEXT,
  status TEXT NOT NULL DEFAULT 'pending',
  settlement_ids JSONB,
  note TEXT,
  created_at BIGINT NOT NULL,
  resolved_at BIGINT,
  resolved_by TEXT
);
CREATE INDEX IF NOT EXISTS pay_claims_to_user_idx ON pay_claims(to_user_id, status);
CREATE INDEX IF NOT EXISTS pay_claims_token_idx ON pay_claims(token_hash);
CREATE TABLE IF NOT EXISTS loans (
  id TEXT PRIMARY KEY,
  lender_user_id TEXT REFERENCES users(id),
  borrower_user_id TEXT REFERENCES users(id),
  lender_name TEXT NOT NULL,
  borrower_name TEXT NOT NULL,
  lender_email TEXT,
  borrower_email TEXT,
  created_by TEXT NOT NULL REFERENCES users(id),
  currency TEXT NOT NULL,
  principal BIGINT NOT NULL,
  forgiven_minor BIGINT NOT NULL DEFAULT 0,
  note TEXT,
  date TEXT NOT NULL,
  due_date TEXT,
  confirmed_by_counterparty BOOLEAN NOT NULL DEFAULT FALSE,
  status TEXT NOT NULL DEFAULT 'pending_confirm',
  confirm_token_hash TEXT,
  created_at BIGINT NOT NULL,
  updated_at BIGINT NOT NULL,
  deleted_at BIGINT
);
CREATE INDEX IF NOT EXISTS loans_lender_idx ON loans(lender_user_id);
CREATE INDEX IF NOT EXISTS loans_borrower_idx ON loans(borrower_user_id);
CREATE INDEX IF NOT EXISTS loans_lender_email_idx ON loans(lender_email);
CREATE INDEX IF NOT EXISTS loans_borrower_email_idx ON loans(borrower_email);
CREATE TABLE IF NOT EXISTS loan_repayments (
  id TEXT PRIMARY KEY,
  loan_id TEXT NOT NULL REFERENCES loans(id),
  amount BIGINT NOT NULL,
  date TEXT NOT NULL,
  method TEXT NOT NULL DEFAULT 'upi',
  note TEXT,
  entered_by TEXT NOT NULL REFERENCES users(id),
  status TEXT NOT NULL DEFAULT 'confirmed',
  created_at BIGINT NOT NULL,
  resolved_at BIGINT
);
CREATE INDEX IF NOT EXISTS loan_repayments_loan_idx ON loan_repayments(loan_id, created_at);
CREATE TABLE IF NOT EXISTS loan_events (
  id TEXT PRIMARY KEY,
  loan_id TEXT NOT NULL REFERENCES loans(id),
  actor_id TEXT NOT NULL REFERENCES users(id),
  type TEXT NOT NULL,
  data JSONB NOT NULL,
  created_at BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS loan_events_loan_idx ON loan_events(loan_id, created_at);
CREATE TABLE IF NOT EXISTS nudge_logs (
  id TEXT PRIMARY KEY,
  from_user_id TEXT NOT NULL REFERENCES users(id),
  friend_key TEXT NOT NULL,
  scenario TEXT NOT NULL,
  tone TEXT NOT NULL,
  lang TEXT NOT NULL,
  channel TEXT NOT NULL,
  currency TEXT,
  amount BIGINT,
  remind_after BIGINT,
  created_at BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS nudge_logs_user_friend_idx ON nudge_logs(from_user_id, friend_key, created_at);
ALTER TABLE trips ADD COLUMN IF NOT EXISTS presets JSONB NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE expenses ADD COLUMN IF NOT EXISTS from_kitty BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE expenses ADD COLUMN IF NOT EXISTS hidden_from_member TEXT;
ALTER TABLE expenses ADD COLUMN IF NOT EXISTS pin_tag TEXT;
ALTER TABLE loans ADD COLUMN IF NOT EXISTS tag TEXT;
CREATE TABLE IF NOT EXISTS recurring_bills (
  id TEXT PRIMARY KEY,
  trip_id TEXT NOT NULL REFERENCES trips(id),
  title TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'utilities',
  currency TEXT NOT NULL,
  amount BIGINT,
  is_variable BOOLEAN NOT NULL DEFAULT false,
  cadence TEXT NOT NULL DEFAULT 'monthly',
  day_of_period INTEGER NOT NULL DEFAULT 1,
  paid_by_member TEXT NOT NULL,
  member_ids JSONB NOT NULL,
  next_due_date TEXT NOT NULL,
  last_posted_date TEXT,
  paused BOOLEAN NOT NULL DEFAULT false,
  created_by TEXT NOT NULL REFERENCES users(id),
  created_at BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS recurring_bills_trip_idx ON recurring_bills(trip_id, next_due_date);
CREATE TABLE IF NOT EXISTS turn_trackers (
  id TEXT PRIMARY KEY,
  trip_id TEXT NOT NULL REFERENCES trips(id),
  title TEXT NOT NULL,
  member_ids JSONB NOT NULL,
  current_index INTEGER NOT NULL DEFAULT 0,
  last_done_at BIGINT,
  last_done_by TEXT,
  created_by TEXT NOT NULL REFERENCES users(id),
  created_at BIGINT NOT NULL,
  deleted_at BIGINT
);
CREATE INDEX IF NOT EXISTS turn_trackers_trip_idx ON turn_trackers(trip_id);
CREATE TABLE IF NOT EXISTS kitty_contributions (
  id TEXT PRIMARY KEY,
  trip_id TEXT NOT NULL REFERENCES trips(id),
  member_id TEXT NOT NULL REFERENCES trip_members(id),
  holder_member_id TEXT NOT NULL REFERENCES trip_members(id),
  currency TEXT NOT NULL,
  amount BIGINT NOT NULL,
  kind TEXT NOT NULL DEFAULT 'deposit',
  note TEXT,
  date TEXT NOT NULL,
  created_by TEXT NOT NULL REFERENCES users(id),
  created_at BIGINT NOT NULL,
  deleted_at BIGINT
);
CREATE INDEX IF NOT EXISTS kitty_trip_idx ON kitty_contributions(trip_id, created_at);
ALTER TABLE users ADD COLUMN IF NOT EXISTS monthly_allowance_minor BIGINT;
ALTER TABLE trip_members ADD COLUMN IF NOT EXISTS rent_weight INTEGER NOT NULL DEFAULT 100;
ALTER TABLE trip_members ADD COLUMN IF NOT EXISTS deposit_minor BIGINT NOT NULL DEFAULT 0;
ALTER TABLE trip_members ADD COLUMN IF NOT EXISTS stay_days INTEGER;
ALTER TABLE pay_claims ADD COLUMN IF NOT EXISTS claim_type TEXT NOT NULL DEFAULT 'pay';
ALTER TABLE loans ADD COLUMN IF NOT EXISTS delete_requested_by TEXT;
ALTER TABLE loans ADD COLUMN IF NOT EXISTS delete_requested_at BIGINT;
CREATE TABLE IF NOT EXISTS user_contacts (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  name TEXT NOT NULL,
  email TEXT,
  phone TEXT,
  created_at BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS user_contacts_user_idx ON user_contacts(user_id);
CREATE TABLE IF NOT EXISTS expense_comments (
  id TEXT PRIMARY KEY,
  expense_id TEXT NOT NULL REFERENCES expenses(id),
  author_user_id TEXT NOT NULL REFERENCES users(id),
  author_name TEXT NOT NULL,
  body TEXT NOT NULL,
  created_at BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS expense_comments_exp_idx ON expense_comments(expense_id, created_at);
CREATE TABLE IF NOT EXISTS collections (
  id TEXT PRIMARY KEY,
  trip_id TEXT REFERENCES trips(id),
  owner_id TEXT NOT NULL REFERENCES users(id),
  title TEXT NOT NULL,
  mode TEXT NOT NULL DEFAULT 'per_head',
  currency TEXT NOT NULL,
  target_amount BIGINT,
  per_head_amount BIGINT,
  deadline TEXT,
  status TEXT NOT NULL DEFAULT 'open',
  token_hash TEXT,
  created_at BIGINT NOT NULL,
  closed_at BIGINT
);
CREATE INDEX IF NOT EXISTS collections_owner_idx ON collections(owner_id, created_at);
CREATE TABLE IF NOT EXISTS collection_contributions (
  id TEXT PRIMARY KEY,
  collection_id TEXT NOT NULL REFERENCES collections(id),
  contributor_user_id TEXT,
  contributor_name TEXT NOT NULL,
  amount BIGINT NOT NULL,
  method TEXT NOT NULL DEFAULT 'upi',
  reference TEXT,
  note TEXT,
  is_spend BOOLEAN NOT NULL DEFAULT false,
  status TEXT NOT NULL DEFAULT 'confirmed',
  created_at BIGINT NOT NULL,
  resolved_at BIGINT
);
CREATE INDEX IF NOT EXISTS collection_contribs_col_idx ON collection_contributions(collection_id, created_at);
CREATE TABLE IF NOT EXISTS dish_claim_sessions (
  id TEXT PRIMARY KEY,
  trip_id TEXT NOT NULL REFERENCES trips(id),
  owner_id TEXT NOT NULL REFERENCES users(id),
  merchant TEXT NOT NULL,
  date TEXT NOT NULL,
  currency TEXT NOT NULL,
  receipt_key TEXT,
  items JSONB NOT NULL,
  tax_minor BIGINT NOT NULL DEFAULT 0,
  tip_minor BIGINT NOT NULL DEFAULT 0,
  discount_minor BIGINT NOT NULL DEFAULT 0,
  selections JSONB NOT NULL DEFAULT '[]'::jsonb,
  locked BOOLEAN NOT NULL DEFAULT false,
  applied_expense_id TEXT,
  token_hash TEXT,
  created_at BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS dish_claim_trip_idx ON dish_claim_sessions(trip_id, created_at);
ALTER TABLE users ADD COLUMN IF NOT EXISTS payment_rail TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS payment_qr_key TEXT;
ALTER TABLE collections ADD COLUMN IF NOT EXISTS start_date TEXT;
ALTER TABLE collections ADD COLUMN IF NOT EXISTS description TEXT;
ALTER TABLE collections ADD COLUMN IF NOT EXISTS occasion TEXT NOT NULL DEFAULT 'other';
ALTER TABLE collections ADD COLUMN IF NOT EXISTS emoji TEXT NOT NULL DEFAULT '🎯';
ALTER TABLE collections ADD COLUMN IF NOT EXISTS surprise BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE collections ADD COLUMN IF NOT EXISTS reopen_until BIGINT;
ALTER TABLE collections ADD COLUMN IF NOT EXISTS deleted_at BIGINT;
ALTER TABLE collection_contributions ADD COLUMN IF NOT EXISTS receipt_key TEXT;
ALTER TABLE collection_contributions ADD COLUMN IF NOT EXISTS invitee_id TEXT;
ALTER TABLE collection_contributions ADD COLUMN IF NOT EXISTS deleted_at BIGINT;
CREATE TABLE IF NOT EXISTS collection_invitees (
  id TEXT PRIMARY KEY,
  collection_id TEXT NOT NULL REFERENCES collections(id),
  name TEXT NOT NULL,
  phone TEXT,
  email TEXT,
  user_id TEXT,
  status TEXT NOT NULL DEFAULT 'invited',
  pledge_date TEXT,
  last_reminded_at BIGINT,
  reminder_count INTEGER NOT NULL DEFAULT 0,
  created_at BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS col_invitees_col_idx ON collection_invitees(collection_id, created_at);
CREATE TABLE IF NOT EXISTS collection_members (
  id TEXT PRIMARY KEY,
  collection_id TEXT NOT NULL REFERENCES collections(id),
  user_id TEXT NOT NULL REFERENCES users(id),
  role TEXT NOT NULL DEFAULT 'treasurer',
  created_at BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS col_members_col_idx ON collection_members(collection_id, user_id);
CREATE INDEX IF NOT EXISTS trip_members_user_idx ON trip_members(user_id);
CREATE INDEX IF NOT EXISTS col_contrib_user_idx ON collection_contributions(contributor_user_id);
CREATE INDEX IF NOT EXISTS collections_trip_idx ON collections(trip_id);
CREATE INDEX IF NOT EXISTS expenses_receipt_idx ON expenses(receipt_key);
CREATE INDEX IF NOT EXISTS expenses_deleted_idx ON expenses(trip_id, deleted_at);
CREATE INDEX IF NOT EXISTS sessions_expires_idx ON sessions(expires_at);
CREATE INDEX IF NOT EXISTS email_otps_expires_idx ON email_otps(expires_at);
CREATE INDEX IF NOT EXISTS trips_created_by_idx ON trips(created_by);
CREATE INDEX IF NOT EXISTS trips_deleted_idx ON trips(deleted_at);
CREATE INDEX IF NOT EXISTS settlements_from_idx ON settlements(from_member);
CREATE INDEX IF NOT EXISTS settlements_to_idx ON settlements(to_member);
CREATE INDEX IF NOT EXISTS settlements_deleted_idx ON settlements(trip_id, deleted_at);
CREATE INDEX IF NOT EXISTS email_outbox_activity_idx ON email_outbox(activity_id);
ALTER TABLE user_contacts ADD COLUMN IF NOT EXISTS pinned BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE user_contacts ADD COLUMN IF NOT EXISTS muted BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE user_contacts ADD COLUMN IF NOT EXISTS note TEXT;
ALTER TABLE user_contacts ADD COLUMN IF NOT EXISTS last_nudged_at BIGINT;
ALTER TABLE user_contacts ADD COLUMN IF NOT EXISTS nudge_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE user_contacts ADD COLUMN IF NOT EXISTS deleted_at BIGINT;
CREATE TABLE IF NOT EXISTS friend_links (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES users(id),
  friend_key TEXT NOT NULL,
  pinned BOOLEAN NOT NULL DEFAULT false,
  muted BOOLEAN NOT NULL DEFAULT false,
  note TEXT,
  last_nudged_at BIGINT,
  nudge_count INTEGER NOT NULL DEFAULT 0,
  baari_dismissed_until BIGINT,
  auto_remind_every_days INTEGER,
  auto_remind_max INTEGER NOT NULL DEFAULT 3,
  auto_remind_sent INTEGER NOT NULL DEFAULT 0,
  next_remind_at BIGINT,
  created_at BIGINT NOT NULL,
  updated_at BIGINT NOT NULL,
  deleted_at BIGINT
);
CREATE UNIQUE INDEX IF NOT EXISTS friend_links_owner_key_uq ON friend_links(owner_id, friend_key);
CREATE INDEX IF NOT EXISTS friend_links_owner_pin_idx ON friend_links(owner_id, pinned);
CREATE TABLE IF NOT EXISTS friend_activity (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES users(id),
  friend_key TEXT NOT NULL,
  type TEXT NOT NULL,
  ref_type TEXT,
  ref_id TEXT,
  trip_id TEXT,
  currency TEXT,
  amount_minor BIGINT,
  summary TEXT NOT NULL,
  meta JSONB,
  created_at BIGINT NOT NULL,
  deleted_at BIGINT
);
CREATE INDEX IF NOT EXISTS friend_activity_owner_friend_idx ON friend_activity(owner_id, friend_key, created_at);
CREATE TABLE IF NOT EXISTS quick_tabs (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES users(id),
  direction TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'chai',
  currency TEXT NOT NULL DEFAULT 'INR',
  note TEXT,
  total_minor BIGINT NOT NULL,
  source TEXT NOT NULL DEFAULT 'sheet',
  idempotency_key TEXT NOT NULL,
  created_at BIGINT NOT NULL,
  updated_at BIGINT NOT NULL,
  deleted_at BIGINT
);
CREATE INDEX IF NOT EXISTS quick_tabs_owner_created_idx ON quick_tabs(owner_id, created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS quick_tabs_owner_idem_uq ON quick_tabs(owner_id, idempotency_key);
CREATE TABLE IF NOT EXISTS quick_tab_entries (
  id TEXT PRIMARY KEY,
  quick_tab_id TEXT NOT NULL REFERENCES quick_tabs(id),
  owner_id TEXT NOT NULL REFERENCES users(id),
  friend_id TEXT NOT NULL,
  counterparty_user_id TEXT,
  contact_id TEXT,
  friend_name_snapshot TEXT NOT NULL,
  amount_minor BIGINT NOT NULL,
  ledger_entry_id TEXT NOT NULL REFERENCES loans(id),
  dispute_status TEXT NOT NULL DEFAULT 'none',
  dispute_reason TEXT,
  disputed_at BIGINT,
  deleted_at BIGINT,
  created_at BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS quick_tab_entries_friend_idx ON quick_tab_entries(friend_id, created_at DESC);
CREATE INDEX IF NOT EXISTS quick_tab_entries_tab_idx ON quick_tab_entries(quick_tab_id);
CREATE INDEX IF NOT EXISTS quick_tab_entries_ledger_idx ON quick_tab_entries(ledger_entry_id);
`;

// Increment whenever DDL above changes so existing Postgres databases apply the update once.
const PG_SCHEMA_VERSION = 2;

async function ensurePgSchema(sql: postgres.Sql): Promise<void> {
  const existing = await sql<{ tbl: string | null }[]>`SELECT to_regclass('public._hisab_schema_meta') AS tbl`;
  if (existing[0]?.tbl) {
    const rows = await sql<{ version: number }[]>`SELECT version FROM _hisab_schema_meta WHERE id = 1`;
    if ((rows[0]?.version ?? 0) >= PG_SCHEMA_VERSION) {
      return;
    }
  }
  await sql.unsafe(DDL);
  await sql.unsafe(
    "CREATE TABLE IF NOT EXISTS _hisab_schema_meta (id INTEGER PRIMARY KEY, version INTEGER NOT NULL, updated_at BIGINT NOT NULL)",
  );
  await sql`
    INSERT INTO _hisab_schema_meta (id, version, updated_at)
    VALUES (1, ${PG_SCHEMA_VERSION}, ${Date.now()})
    ON CONFLICT (id) DO UPDATE SET version = EXCLUDED.version, updated_at = EXCLUDED.updated_at
  `;
}

function sslOptionsForUrl(url: string): { ssl?: "require" } {
  // Never pass `{ ssl: undefined }` into postgres.js: `"ssl" in opts` would overwrite URL `?sslmode=require`.
  if (url.includes("sslmode=")) return {};
  if (url.includes("localhost") || url.includes("127.0.0.1")) return {};
  return { ssl: "require" };
}

let cachedDb: HisabDb | null = null;
let dbPromise: Promise<HisabDb> | null = null;

export async function getDb(databaseUrl = process.env.DATABASE_URL): Promise<HisabDb> {
  if (cachedDb) return cachedDb;
  if (dbPromise) return dbPromise;

  dbPromise = (async () => {
    if (databaseUrl && databaseUrl.startsWith("postgres")) {
      // Follow Neon best practice: run schema DDL on direct/unpooled URL when available,
      // and disable named prepared statements when using PgBouncer (-pooler) transaction pooling.
      const unpooledUrl = process.env.DATABASE_URL_UNPOOLED;
      if (unpooledUrl && unpooledUrl.startsWith("postgres")) {
        const direct = postgres(unpooledUrl, {
          max: 1,
          connect_timeout: 15,
          onnotice: () => {},
          ...sslOptionsForUrl(unpooledUrl),
        });
        try {
          await ensurePgSchema(direct);
        } finally {
          await direct.end();
        }
      }
      const isPooled = databaseUrl.includes("-pooler");
      const client = postgres(databaseUrl, {
        max: 10,
        prepare: !isPooled,
        idle_timeout: 20,
        connect_timeout: 15,
        onnotice: () => {},
        ...sslOptionsForUrl(databaseUrl),
      });
      if (!unpooledUrl || !unpooledUrl.startsWith("postgres")) {
        await ensurePgSchema(client);
      }
      cachedDb = drizzlePg(client, { schema });
      return cachedDb;
    }
    const dataDir = process.env.PGLITE_DIR ?? "memory://";
    const pglite = new PGlite(dataDir);
    await pglite.exec(DDL);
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
