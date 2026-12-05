# Hisab — Clean-Slate PostgreSQL Schema & Migration Architecture

**Source of Truth:**
- Versioned SQL migration: [`packages/db/migrations/0001_initial_schema.sql`](../packages/db/migrations/0001_initial_schema.sql)
- Embedded runtime bundle: [`packages/db/src/migrations.ts`](../packages/db/src/migrations.ts) (matches disk SQL via SHA-256 checksum)
- Drizzle schema definitions: [`packages/db/src/schema.ts`](../packages/db/src/schema.ts)
- CLI migration runner: [`packages/db/migrate.mjs`](../packages/db/migrate.mjs) (`pnpm db:migrate`, `pnpm db:status`, `pnpm db:reset`)

**Core Invariants:**
- **IDs:** 128-bit URL-safe random base64url strings (`TEXT` PKs).
- **Timestamps:** Unix milliseconds (`BIGINT` with `> 0` checks where required).
- **Money:** Strictly integer minor units (`BIGINT`) with DB `CHECK` constraints (`> 0` or `>= 0`). Never float/decimal.
- **Balances:** Computed dynamically from immutable ledger rows (`expenses`, `expense_shares`, `settlements`, `loans`, `loan_repayments`, `collection_contributions`). No stored running balance columns.
- **Foreign-Key Indexing:** Every foreign-key column across all 35 tables (`_hisab_migrations` + 34 domain tables) has a backing B-tree index (`0` unindexed FKs).

---

## Tables Overview (35 Tables Total)

| Category | Tables | Key Upgrades & Constraints |
|---|---|---|
| **Migrations** | `_hisab_migrations` | Checksum-verified SQL migration ledger protected by `pg_advisory_lock(7247241)` |
| **Identity & Auth** | `users`, `sessions`, `email_otps` | SHA-256 hashed session & OTP IDs; `users.payment_qr_key` FK (`ON DELETE SET NULL`) + partial index |
| **Media Vault** | `receipt_blobs` | `storage_provider` (`postgres` \| `vercel_blob` \| `r2`), `object_url`, `sha256` per-uploader dedup partial index, max 10 MB `CHECK`, orphan/deleted GC |
| **Groups & Splitwise** | `trips`, `trip_members`, `itinerary_items`, `expenses`, `expense_shares`, `expense_comments`, `settlements`, `activity`, `recurring_bills`, `turn_trackers`, `kitty_contributions`, `dish_claim_sessions` | `CHECK (end_date >= start_date)`, `CHECK (from_member <> to_member)`, split/category/method enums, partial unique `(trip_id, user_id)` seats, removed redundant `dish_claim_sessions.token_hash` |
| **Notifications & Links** | `email_outbox`, `email_daily`, `idempotency_keys`, `public_links` | `email_outbox` supports both digests (`activity_digest`) & direct alerts (`direct_notice`) with exponential retry (`attempts < 5`, `next_attempt_at`); composite PK `(user_id, scope, idempotency_key)` + `expires_at`; `public_links_target_active_uq` enforces 1 active link per `(owner_id, kind, target_type, target_id)` for collections/loans/claims; opaque `eh:...` target hashes |
| **Friends, Udhaar & Quick Tabs** | `pay_claims`, `loans`, `loan_repayments`, `loan_events`, `nudge_logs`, `user_contacts`, `friend_links`, `friend_activity`, `quick_tabs`, `quick_tab_entries` | `loans.status` includes `'deleted'`, `'cancelled'` added cleanly to `loan_repayments`, removed `loans.confirm_token_hash`, loan deletion cascades link revocation + pending repayment cancellation |
| **Collections (Money Pots)** | `collections`, `collection_members`, `collection_invitees`, `collection_contributions` | Removed redundant `collections.token_hash`; `UNIQUE(collection_id, user_id)` on `collection_members`; `entry_kind` (`contribution` \| `spend` \| `refund` \| `carryover`) on contributions |
