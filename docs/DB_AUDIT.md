# Hisab Production Database Audit (`neondb` — Neon Postgres 18.7)

> **Mode:** Strictly Read-Only Audit (`BEGIN READ ONLY`, `SET LOCAL statement_timeout = '15s'`).  
> **Scope:** Schema, data integrity, money units, real vs. demo/test footprint, receipt/image storage, collections redundancy, security/ops, and target-state architecture across all **35 tables** in `public`.  
> **Audit Date:** 2026-12-03 | **Schema Meta:** `_hisab_schema_meta { id: 1, version: 2, updated_at: 1796301752560 }` | **Status:** No DDL, DML, or code modifications applied.

---

## 1. Executive Summary

### 1.1 Money-Unit Verdict (Why ₹500 Appears as `50000` and ₹16,000 as `1600000`)

**`CONFIRMED` — NOT a database corruption or multiplier bug.** Every monetary `BIGINT` column in Hisab stores **integer minor units** (for `INR`, `1 INR = 100 paise` via `CURRENCY_DIGITS.INR = 2` in `packages/core/src/currencies.ts`, `parseAmount`/`formatMoney` in `packages/core/src/money.ts`). What looks like `50000` or `1600000` in Neon's raw table viewer is formatted cleanly by the app UI:

| Entity | Row ID | Stored `BIGINT` | Currency (`digits`) | Human Display (`formatMoney`) | Classification | Evidence |
| :--- | :--- | ---: | :--- | :--- | :--- | :--- |
| **Prabhat Kumar Singh** contribution (`Jijaji Birthday`) | `6wdRyw9ZMbTSLgUzW5ymzQ` | `50000` | `INR` (2) | **₹500** (`per_head_amount = 50000`) | Real User Data | `03_phase3_money_units.sql` STMT 1 |
| **Beach Villa Deposit** (`Goa Weekend Escape`) | `53PIjS7E-RUGrF_IKjTB_A` | `1600000` | `INR` (2) | **₹16,000** | Seeded Demo Data | `03_phase3_money_units.sql` STMT 2 |
| **Artjuna Cafe & Brunch** (`Goa Weekend Escape`) | `8ENrODYMcdyFHlD1yTv1nA` | `360000` | `INR` (2) | **₹3,600** | Seeded Demo Data | `03_phase3_money_units.sql` STMT 2 |
| **Scooter Rentals (4x)** (`Goa Weekend Escape`) | `HRmvhPjTBBiXf_7Kpcpkxg` | `240000` | `INR` (2) | **₹2,400** | Seeded Demo Data | `03_phase3_money_units.sql` STMT 2 |
| **Fiber Wi-Fi & Electricity** (`Flat 402 Monthly`) | `jrSvnfOcw8vBW7f3xpT_CQ` | `320000` | `INR` (2) | **₹3,200** | Seeded Demo Data | `03_phase3_money_units.sql` STMT 2 |
| **Neon Verification Coffee** (`Flat 402 Monthly`) | `bWqE6degKbsYTORj8m3_HA` | `25000` | `INR` (2) | **₹250** (soft-deleted) | Test / Verification | `03_phase3_money_units.sql` STMT 2 |
| **MetroFuel Junction** (`Nikhil Bhaiya Wedding`) | `YjehjAPn2p67Yq_TGHYh3w` | `573800` | `INR` (2) | **₹5,738** (has receipt) | Real User Data | `03_phase3_money_units.sql` STMT 2 |
| **Taxi** (`Nikhil Bhaiya Wedding`) | `6p2F_hrkV5qm_94WhsG93w` | `350000` | `INR` (2) | **₹3,500** | Real User Data | `03_phase3_money_units.sql` STMT 2 |
| **Train Delhi - Patna** / **Train Ticket** loans | `0vKs4X...`, `1IrbuL...` | `250000` each | `INR` (2) | **₹2,500** each (both soft-deleted) | Real/Test Deleted | `04_phase4_integrity.sql` STMT 4 |
| **Siwan** (`chai`) & **Auto** (`auto`) loans | `MXNl-...`, `sPbEx2...` | `4000`, `2000` | `INR` (2) | **₹40**, **₹20** | Real Quick Tab / Loan | `04_phase4_integrity.sql` STMT 4 |

- **Why the database still "feels messy":**
  1. Seeded demo groups (`Goa Weekend Escape`, `Flat 402 Monthly` belonging to `d***@hisab.app`) and E2E/smoke artifacts (`Neon Verification Coffee`, `PPj-POEAOeu-xTOTifrMOw`, `D48ye39CCMWncEjzqxZ8Zw`) live alongside real user groups (`Nikhil Bhaiya Wedding`) and collections (`Jijaji Birthday`) in the **same production tables**.
  2. Minor-unit precision is **inconsistent in app config** (`PKR: 0` in `packages/core/src/currencies.ts` vs. real ISO 4217 `PKR = 2` decimals), and column names mix `amount`, `amount_minor`, `budget_minor`, `principal`, `forgiven_minor`, `total_minor` with zero SQL `CHECK` constraints enforcing positivity.

### 1.2 Database Health Score: **54 / 100 (Structurally Functional Math, High Operational & Governance Debt)**

- **Double-entry math & balances:** **95/100** (`0` expense share mismatches, all 3 active groups net to `0` minor units).
- **Schema governance, constraints & isolation:** **38/100** (`0` CHECK constraints, all `71` FKs `ON DELETE NO ACTION`, `13` live indexes & `_hisab_schema_meta` missing from `packages/db/src/schema.ts`, zero service-level schema isolation).
- **Storage, lifecycle & ops hygiene:** **30/100** (base64 receipts stored directly in Postgres with 2/3 blobs orphaned, `158` revoked `public_links` cluttering 1 collection, `3` stuck `email_outbox` rows, high dead-tuple ratios).

### 1.3 Top 10 Findings

| Rank | ID | Severity | Finding | Status |
| :---: | :--- | :--- | :--- | :--- |
| 1 | **F-01** | **CRITICAL** | **Binary receipt images stored as base64 in Postgres (`receipt_blobs`) + 2 of 3 uploads are permanent unlinked orphans** (`BLOB_READ_WRITE_TOKEN` unset; `purgeDeletedReceipts()` is dead code; 1 duplicate 75.3 KB image) | `CONFIRMED` |
| 2 | **F-02** | **HIGH** | **159 `public_links` rows for 1 collection (`158` revoked, `51` sealed, `1` accessed) + raw user email PII leaked in `public_links.target_id` (`e:p***@gmail.com`)** | `CONFIRMED` |
| 3 | **F-03** | **HIGH** | **Soft-delete integrity & ghost state holes:** soft-deleted loans retain `2` active `pending` `loan_repayments` (`₹5,000` vs `₹2,500` principal) AND `2` active/unrevoked `public_links`; `idempotency_keys` stores `"pub:<hash>"` in `user_id` with single-column PK `key` | `CONFIRMED` |
| 4 | **F-04** | **HIGH** | **Collections data model 4-way redundancy & overloaded pot ledger:** `collections.token_hash` duplicates `public_links`; 4 overlapping person concepts (`owner_id`, `collection_members`, `collection_invitees`, `collection_contributions`); `is_spend` overloads contributions, expenses, refunds, and carryovers | `CONFIRMED` |
| 5 | **F-05** | **HIGH** | **Drizzle ORM vs. Live DB schema drift & zero DDL migration tracking:** `packages/db/src/schema.ts` is missing `_hisab_schema_meta` and `13` live indexes declared in `packages/db/src/index.ts`; runtime `DDL` relies on `CREATE TABLE IF NOT EXISTS` gated by a manual integer `PG_SCHEMA_VERSION = 2` | `CONFIRMED` |
| 6 | **F-06** | **MEDIUM** | **Zero `CHECK` constraints (`0` in catalog) & all `71` FKs use `ON DELETE NO ACTION`:** DB accepts negative money/epochs, invalid enums, and blocks user/trip purges; `17` FK columns lack supporting leading indexes | `CONFIRMED` |
| 7 | **F-07** | **MEDIUM** | **Email delivery & maintenance gaps:** `3/3` `email_outbox` rows stuck with `sent_at = NULL` (no retry/error tracking); `notifyUsersDirect()` bypasses `email_outbox` completely | `CONFIRMED` |
| 8 | **F-08** | **MEDIUM** | **Zero service-boundary DB isolation & silent fallback secrets:** all 4 services import from one `@hisab/db` `public` schema; `receiptVault.ts` & `publicLinkHelpers.ts` derive signing/AES keys from `DATABASE_URL` when `RECEIPT_SIGNING_SECRET`/`AUTH_SECRET` are unset | `CONFIRMED` |
| 9 | **F-09** | **MEDIUM** | **Demo/test records mixed in live tables + severe tuple bloat on low-row tables:** `collections` has **96% dead tuples** (`1` live / `24` dead), `loans` **50%** (`4`/`4`), `sessions` **47.2%** (`19`/`17`); `demo@hisab.app` owns 2 active demo trips | `CONFIRMED` |
| 10 | **F-10** | **LOW** | **Column naming, timestamp & currency precision inconsistencies:** epochs in `BIGINT` ms vs. `YYYY-MM-DD` `TEXT` dates; mixed `amount`/`amount_minor`/`principal`/`total_minor`; `PKR: 0` fractional digit bug in `CURRENCY_DIGITS` | `CONFIRMED` |

---

## 2. Architecture & Domain Map

### 2.1 One-Page Ownership Map (Logical vs. Physical Reality)

Physically, Neon `neondb` exposes **one schema (`public`) containing all 35 tables** (`~2.25 MiB` total relation + index footprint across `274` live rows). Logically, code ownership is **not isolated at the Postgres role or schema level** — `auth-svc`, `trip-svc`, `ledger-svc`, and `notify-svc` all query the same shared Drizzle instance (`packages/db`).

| Logical Domain | Intended Owner Service | Actual Tables Written/Read Across Services | Table Count |
| :--- | :--- | :--- | :---: |
| **Identity & Sessions** | `auth-svc` | `users` (`auth`, `trip`, `ledger`, `notify`), `sessions` (`auth`, `ledger`, `notify`), `email_otps` (`auth`, `notify`), `user_contacts` (`auth`, `ledger`) | 4 |
| **Groups, Splits & Flat** | `trip-svc` + `ledger-svc` | `trips`, `trip_members`, `itinerary_items`, `expenses`, `expense_shares`, `expense_comments`, `settlements`, `recurring_bills`, `turn_trackers`, `kitty_contributions`, `dish_claim_sessions`, `activity` | 12 |
| **Friend Ledger, Loans & Quick Tab** | `ledger-svc` | `loans` (`ledger`, `notify`), `loan_repayments`, `loan_events`, `quick_tabs`, `quick_tab_entries`, `friend_links`, `friend_activity`, `pay_claims`, `nudge_logs` (`ledger`, `notify`) | 9 |
| **Collections (Money Pots)** | `ledger-svc` | `collections`, `collection_members`, `collection_invitees`, `collection_contributions` | 4 |
| **Public Sharing, Receipts & Infra** | `ledger-svc` + `notify-svc` | `public_links` (`auth`, `ledger`, `notify`), `receipt_blobs` (`auth`, `ledger`), `idempotency_keys` (`ledger`, `notify`), `email_outbox` (`notify`), `email_daily` (`notify`), `_hisab_schema_meta` (`packages/db`) | 6 |

### 2.2 Service Domain ERDs

#### Auth, Contacts & Infrastructure (`auth-svc` + `notify-svc` + `@hisab/db`)
```mermaid
erDiagram
    users ||--o{ sessions : "authenticates"
    users ||--o{ user_contacts : "owns"
    users ||--o{ receipt_blobs : "uploads"
    users ||--o{ public_links : "creates"
    users ||--o{ email_outbox : "receives"
    activity ||--o{ email_outbox : "queues"
    users {
        text id PK
        text email UK
        text google_sub UK
        text apple_sub UK
        text payment_qr_key
        bigint monthly_allowance_minor
    }
    sessions {
        text id PK
        text user_id FK
        bigint expires_at
    }
    email_otps {
        text email PK
        text code_hash
        bigint expires_at
    }
    email_daily {
        text day PK
        int count
    }
    idempotency_keys {
        text key PK
        text user_id
        text scope
    }
    _hisab_schema_meta {
        int id PK
        int version
        bigint updated_at
    }
```

#### Groups, Expenses, Settlements & Flat Features (`trip-svc` + `ledger-svc`)
```mermaid
erDiagram
    trips ||--o{ trip_members : "has_seats"
    trips ||--o{ itinerary_items : "plans"
    trips ||--o{ expenses : "records"
    trips ||--o{ settlements : "settles"
    trips ||--o{ activity : "logs"
    trips ||--o{ recurring_bills : "schedules"
    trips ||--o{ turn_trackers : "rotates"
    trips ||--o{ kitty_contributions : "pools"
    trips ||--o{ dish_claim_sessions : "itemizes"
    expenses ||--o{ expense_shares : "allocates"
    expenses ||--o{ expense_comments : "discusses"
    trip_members ||--o{ expense_shares : "owes_or_paid"
    trip_members ||--o{ settlements : "from_to_member"
    trip_members ||--o{ kitty_contributions : "member_holder"
    users ||--o{ trip_members : "claims_seat"
    receipt_blobs |o--o{ expenses : "receipt_key (logical)"
```

#### Friend Ledger, Loans, Quick Tab & Collections (`ledger-svc`)
```mermaid
erDiagram
    loans ||--o{ loan_repayments : "repaid_by"
    loans ||--o{ loan_events : "audited_by"
    loans ||--o{ quick_tab_entries : "mirrors_iou"
    quick_tabs ||--o{ quick_tab_entries : "splits_header"
    collections ||--o{ collection_members : "treasurers"
    collections ||--o{ collection_invitees : "invite_list"
    collections ||--o{ collection_contributions : "payments_and_spends"
    trips |o--o{ collections : "optional_group_link"
    public_links |o--o{ pay_claims : "token_hash"
    users ||--o{ friend_links : "prefs"
    users ||--o{ friend_activity : "timeline"
    users ||--o{ nudge_logs : "reminds"
```

---

## 3. Complete 35-Table Catalogue

All metrics below are from `01_phase1_inventory.sql`, `02_phase2_exact_counts_and_drift.sql`, and `05_phase5_fake_demo.sql` on live `neondb`. All 71 foreign keys across the database currently specify `ON DELETE NO ACTION` (`confdeltype = 'a'`) and there are **0 `CHECK` constraints** in Postgres.

### Summary Index of All 35 Tables

| # | Table | Exact Rows | Dead Tuples | Total Size | Lifecycle | Severity |
| :---: | :--- | ---: | ---: | ---: | :--- | :--- |
| 1 | `_hisab_schema_meta` | 1 | 1 | 24 KB | Static singleton | Medium |
| 2 | `users` | 7 | 1 | 80 KB | Active (1 demo, 6 OAuth) | Medium |
| 3 | `sessions` | 19 | 17 | 64 KB | TTL 60d (47.2% dead) | Medium |
| 4 | `email_otps` | 0 | 0 | 24 KB | TTL 10m | Low |
| 5 | `user_contacts` | 0 | 0 | 24 KB | Unused in prod | Low |
| 6 | `trips` | 5 | 1 | 80 KB | 2 demo, 2 real, 1 deleted | Low |
| 7 | `trip_members` | 10 | 0 | 96 KB | 6 claimed, 4 unclaimed | Low |
| 8 | `itinerary_items` | 3 | 0 | 48 KB | Demo only (`Goa`) | Low |
| 9 | `expenses` | 7 | 3 | 80 KB | 4 demo, 2 real, 1 deleted | Medium |
| 10 | `expense_shares` | 19 | 3 | 48 KB | Balanced (`paid === owed`) | Low |
| 11 | `expense_comments` | 0 | 0 | 24 KB | Unused in prod | Low |
| 12 | `settlements` | 1 | 0 | 96 KB | Demo only (`Goa`) | Low |
| 13 | `activity` | 15 | 0 | 48 KB | Append log (mixed real/demo) | Low |
| 14 | `recurring_bills` | 0 | 0 | 24 KB | Unused in prod | Low |
| 15 | `turn_trackers` | 0 | 0 | 24 KB | Unused in prod | Low |
| 16 | `kitty_contributions` | 0 | 0 | 24 KB | Unused in prod | Low |
| 17 | `dish_claim_sessions` | 0 | 0 | 24 KB | Unused in prod | Medium |
| 18 | `loans` | 4 | 4 | 96 KB | 2 active, 2 deleted (50% dead) | High |
| 19 | `loan_repayments` | 2 | 0 | 48 KB | **2 orphaned on deleted loan** | High |
| 20 | `loan_events` | 10 | 0 | 48 KB | Append audit trail | Low |
| 21 | `quick_tabs` | 1 | 0 | 64 KB | 1 real v2 entry | Low |
| 22 | `quick_tab_entries` | 1 | 0 | 80 KB | Linked to `loans` | Low |
| 23 | `friend_links` | 0 | 0 | 32 KB | Unused in prod | Low |
| 24 | `friend_activity` | 0 | 0 | 24 KB | Unused in prod | Low |
| 25 | `pay_claims` | 0 | 0 | 32 KB | Unused in prod | Medium |
| 26 | `nudge_logs` | 1 | 0 | 48 KB | 14d prune (`cron/tick`) | Low |
| 27 | `collections` | 1 | 24 | 104 KB | **96% dead tuples**; real pot | High |
| 28 | `collection_members` | 0 | 0 | 24 KB | Unused co-organisers | Medium |
| 29 | `collection_invitees` | 0 | 0 | 24 KB | Redundant invite list | Medium |
| 30 | `collection_contributions` | 1 | 1 | 64 KB | Overloaded cash + spend ledger | High |
| 31 | `public_links` | 168 | 9 | 336 KB | **159 for 1 col (158 revoked)** | **Critical** |
| 32 | `receipt_blobs` | 3 | 1 | **368 KB** | **#1 table; 2/3 blobs orphaned** | **Critical** |
| 33 | `idempotency_keys` | 9 | 0 | 48 KB | 30d prune; weak PK `key` | Medium |
| 34 | `email_outbox` | 3 | 0 | 64 KB | **3/3 stuck `sent_at = NULL`** | Medium |
| 35 | `email_daily` | 0 | 0 | 16 KB | Daily Resend quota counter | Low |

---

### Table Sheets (All 35 Tables)

#### 1. `_hisab_schema_meta`
- **Purpose & Owner:** Tracks single integer `PG_SCHEMA_VERSION` (`2`) for `packages/db/src/index.ts` `ensurePgSchema()`.
- **Columns & Units:** `id(int4! PK)`, `version(int4!)`, `updated_at(int8! epoch ms)`.
- **Writers / Readers:** Written & read exclusively by `packages/db/src/index.ts` on cold startup.
- **Keys / Constraints / Missing Indexes:** PK `(_hisab_schema_meta_pkey)`. No missing indexes.
- **Volume & Data:** `1` live row (`version = 2`), `1` dead tuple, `24 KB`. Window: `1796301752560`. Real/Infra.
- **Lifecycle:** Singleton upserted (`id = 1`) whenever `PG_SCHEMA_VERSION` increments.
- **Problems & Severity:** **[Medium / Drift]** Exists in live DB and `packages/db/src/index.ts` DDL, completely missing from `packages/db/src/schema.ts`. No per-migration history table.

#### 2. `users`
- **Purpose & Owner:** Core user identity, preferences, notification flags, UPI/payment rail settings. Owned by `auth-svc`; read across all 4 services.
- **Columns & Units:** `id(text! PK)`, `email(text! UK)`, `name(text!)`, `password_hash(text)`, `google_sub(text UK)`, `apple_sub(text UK)`, `avatar(text)`, `lang(text! def='en')`, `currency(text! def='INR')`, `upi_id(text)`, `payment_rail(text def='upi' in schema / null def in PG)`, `payment_qr_key(text)`, `monthly_allowance_minor(int8 minor units)`, `push_token(text)`, `notify_group(bool!)`, `notify_expense(bool!)`, `notify_payment(bool!)`, `created_at(int8! epoch ms)`.
- **Writers / Readers:** `auth-svc` (signup, login, profile), `notify-svc` (notification filters, clearing expired `push_token`), `ledger-svc` & `trip-svc` (read names/UPI/QR).
- **Keys / Constraints / Missing Indexes:** PK `users_pkey`, UNIQUE `users_email_key`, `users_google_sub_key`, `users_apple_sub_key` (`idx_scan=0`). Notice `payment_qr_key` has no FK to `receipt_blobs(key)` and default drift (`payment_rail` default `'upi'` in Drizzle vs. `NULL` default in live PG).
- **Volume & Data:** `7` exact rows (`1` dead), `80 KB`. Oldest `1796134036793`, newest `1796281542465`. `1` `SEEDED_DEMO` (`Demo Explorer`, `d***@hisab.app`), `6` `REAL_OR_PRODUCTION` Google OAuth users.
- **Lifecycle:** Persistent; soft-anonymized (`deleted.<id>` prefix) if account deleted.
- **Problems & Severity:** **[Medium]** `ON DELETE NO ACTION` on all child FKs; `payment_qr_key` unreferenced by FK; column default drift on `payment_rail`.

#### 3. `sessions`
- **Purpose & Owner:** HTTP cookie sessions (`hisab_session` SHA-256 hash as `id`). Owned by `auth-svc`, purged by `notify-svc`, validated by gateway/services.
- **Columns & Units:** `id(text! PK 64-char SHA-256 hex)`, `user_id(text! FK->users.id)`, `expires_at(int8! epoch ms)`, `created_at(int8! epoch ms)`.
- **Writers / Readers:** `auth-svc` writes/deletes; `notify-svc` prunes `expires_at < now`.
- **Keys / Constraints / Missing Indexes:** PK `sessions_pkey`, `sessions_user_idx` (`scan=0`), `sessions_expires_idx` (`scan=0`, **missing from `schema.ts`**).
- **Volume & Data:** `19` live rows (`0` expired, `17` dead tuples — **47.2% bloat**), `64 KB`. Window: `1796134044337`..`1796301843270`.
- **Lifecycle:** 60-day TTL (`SESSION_MS`), pruned in `notify-svc` `/cron/tick`.
- **Problems & Severity:** **[Medium]** `sessions_expires_idx` missing in Drizzle `schema.ts`; high dead-tuple ratio (`17` dead vs `19` live) from frequent session churn without aggressive autovacuum.

#### 4. `email_otps`
- **Purpose & Owner:** Ephemeral 6-digit login OTP state (`auth-svc`). Pruned by `notify-svc`.
- **Columns & Units:** `email(text! PK)`, `code_hash(text!)`, `expires_at(int8! epoch ms)`, `attempts(int4! def=0)`, `sent_at(int8! epoch ms)`.
- **Keys / Constraints / Missing Indexes:** PK `email_otps_pkey`, `email_otps_expires_idx` (**missing from `schema.ts`**).
- **Volume & Data:** `0` rows, `24 KB`.
- **Lifecycle:** 10-minute TTL (`CODE_TTL_MS`), deleted upon verification or `/cron/tick`.
- **Problems & Severity:** **[Low]** `email_otps_expires_idx` drift vs. `schema.ts`; no `CHECK (attempts >= 0)`.

#### 5. `user_contacts`
- **Purpose & Owner:** Private friend address book (`ledger-svc` creates/edits/deletes; `auth-svc` touches during account cleanup).
- **Columns & Units:** `id(text! PK)`, `user_id(text! FK->users.id)`, `name(text!)`, `email(text)`, `phone(text)`, `created_at(int8!)`, `pinned(bool!)`, `muted(bool!)`, `note(text)`, `last_nudged_at(int8)`, `nudge_count(int4!)`, `deleted_at(int8)`.
- **Keys / Constraints / Missing Indexes:** PK, `user_contacts_user_idx`.
- **Volume & Data:** `0` rows, `24 KB`.
- **Lifecycle:** Soft-deleted (`deleted_at`).
- **Problems & Severity:** **[Low]** Duplicates friend metadata (`pinned`, `muted`, `note`, `last_nudged_at`, `nudge_count`) also stored in `friend_links`!

#### 6. `trips`
- **Purpose & Owner:** Groups (`trip`, `home`, `couple`, `other`), currency, budget, invite link token. Owned by `trip-svc`.
- **Columns & Units:** `id(text! PK)`, `name(text!)`, `type(text! def='trip')`, `destination(text)`, `currency(text! def='INR')`, `budget_minor(int8 minor units)`, `simplify(bool! def=true)`, `invite_token(text! UK)`, `start_date(text ISO YYYY-MM-DD)`, `end_date(text ISO)`, `created_by(text! FK->users.id)`, `created_at(int8! epoch ms)`, `deleted_at(int8)`, `presets(jsonb! def='[]')`.
- **Keys / Constraints / Missing Indexes:** PK, UNIQUE `trips_invite_token_key`, `trips_created_by_idx` & `trips_deleted_idx` (**both missing from `schema.ts`**).
- **Volume & Data:** `5` rows (`1` dead), `80 KB`. Window: `1795874838267`..`1796285678257`. Breakdown: `2` `SEEDED_DEMO` (`Goa Weekend Escape`, `Flat 402 Monthly`), `1` real (`Nikhil Bhaiya Wedding`), `1` soft-deleted (`PPj-POEAOeu-xTOTifrMOw`), `1` empty duplicate `"Pratyush Prakash, Priya Prakash"` (`D48ye39CCMWncEjzqxZ8Zw`, 0 expenses).
- **Lifecycle:** Soft-deleted (`deleted_at`); soft-delete does NOT cascade `deleted_at` to `expenses`/`settlements` automatically at DB level.
- **Problems & Severity:** **[Low]** `trips_created_by_idx` and `trips_deleted_idx` missing in `schema.ts`; mixed demo & real rows.

#### 7. `trip_members`
- **Purpose & Owner:** Seats in a group (`user_id = NULL` = unclaimed placeholder seat; claimed on signup/OAuth via email match). Owned by `trip-svc`.
- **Columns & Units:** `id(text! PK)`, `trip_id(text! FK->trips.id)`, `user_id(text FK->users.id)`, `name(text!)`, `email(text)`, `created_at(int8!)`, `rent_weight(int4! def=100)`, `deposit_minor(int8! def=0)`, `stay_days(int4)`.
- **Keys / Constraints / Missing Indexes:** PK, `trip_members_trip_idx`, partial unique `trip_members_user_uq (trip_id, user_id) WHERE user_id IS NOT NULL`, partial `trip_members_email_idx (email) WHERE user_id IS NULL`, plus `trip_members_user_idx` (**missing from `schema.ts`**).
- **Volume & Data:** `10` rows (`0` dead), `96 KB`. `6` claimed (`user_id IS NOT NULL`), `4` unclaimed placeholder demo seats (`Aarav`, `Meera`, `Kabir`, `Rohan`).
- **Lifecycle:** Hard rows; no `deleted_at`.
- **Problems & Severity:** **[Low]** Flat-specific columns (`rent_weight`, `deposit_minor`, `stay_days`) live directly on all group types; `trip_members_user_idx` drift in `schema.ts`.

#### 8. `itinerary_items`
- **Purpose & Owner:** Day-by-day trip schedule/locations (`trip-svc`).
- **Columns & Units:** `id(text! PK)`, `trip_id(text! FK->trips.id)`, `day_number(int4!)`, `sort_order(int4! def=0)`, `type(text! def='explore')`, `title(text!)`, `place_id`, `address`, `lat(float8)`, `lng(float8)`, `phone`, `price_estimate(text)`, `rating(float4)`, `notes`, `start_time`, `created_by(text! FK->users.id)`, `created_at(int8!)`.
- **Keys / Constraints / Missing Indexes:** PK, `itinerary_trip_idx`. **Unindexed FK:** `created_by`.
- **Volume & Data:** `3` rows (`0` dead), `48 KB`, all from `1795961238267` (`SEEDED_DEMO` `Goa Weekend Escape`).
- **Problems & Severity:** **[Low]** All live rows are seeded demo data; `created_by` FK unindexed.

#### 9. `expenses`
- **Purpose & Owner:** Group expense headers (`ledger-svc` writes; `trip-svc`/`notify-svc` read).
- **Columns & Units:** `id(text! PK)`, `trip_id(text! FK->trips.id)`, `description(text!)`, `category(text! def='general')`, `currency(text!)`, `amount(int8! minor units)`, `date(text! ISO)`, `split_mode(text! def='equal')`, `split_inputs(jsonb)`, `receipt_key(text)`, `created_by(text! FK->users.id)`, `created_at(int8!)`, `updated_at(int8!)`, `deleted_at(int8)`, `from_kitty(bool! def=false)`, `hidden_from_member(text)`, `pin_tag(text)`.
- **Keys / Constraints / Missing Indexes:** PK, `expenses_trip_idx`, plus `expenses_deleted_idx` & `expenses_receipt_idx` (**missing from `schema.ts`**). **Unindexed FK:** `created_by`. No FK on `receipt_key -> receipt_blobs(key)` or `hidden_from_member -> trip_members(id)`.
- **Volume & Data:** `7` rows (`3` dead), `80 KB`. Window: `1795961238267`..`1796189985133`. `4` demo (`3` Goa + `1` Flat 402 active), `1` soft-deleted test (`Neon Verification Coffee` ₹250), `2` real (`MetroFuel Junction` ₹5,738, `Taxi` ₹3,500).
- **Problems & Severity:** **[Medium]** Missing FK on `receipt_key`; `CHECK (amount > 0)` absent; 2 live indexes missing from `schema.ts`.

#### 10. `expense_shares`
- **Purpose & Owner:** Normalized per-member split lines (`paid` and `owed` minor units). `ledger-svc` writes; `trip-svc` aggregates balances.
- **Columns & Units:** `expense_id(text! FK->expenses.id)`, `member_id(text! FK->trip_members.id)`, `paid(int8! minor def=0)`, `owed(int8! minor def=0)`.
- **Keys / Constraints / Missing Indexes:** Composite PK `(expense_id, member_id)`, `expense_shares_member_idx` (`scan=0`).
- **Volume & Data:** `19` rows (`3` dead), `48 KB`. `SUM(paid) === SUM(owed) === expense.amount` verified on all `7` expenses.
- **Problems & Severity:** **[Low]** `CHECK (paid >= 0 AND owed >= 0)` absent at DB level (enforced only in TS).

#### 11. `expense_comments`
- **Purpose & Owner:** Discussion comments on a group expense (`ledger-svc`).
- **Columns & Units:** `id(text! PK)`, `expense_id(text! FK->expenses.id)`, `author_user_id(text! FK->users.id)`, `author_name(text! snapshot)`, `body(text!)`, `created_at(int8!)`.
- **Keys / Constraints / Missing Indexes:** PK, `expense_comments_exp_idx`. **Unindexed FK:** `author_user_id`.
- **Volume & Data:** `0` rows, `24 KB`.
- **Problems & Severity:** **[Low]** Unused in prod; unindexed FK `author_user_id`.

#### 12. `settlements`
- **Purpose & Owner:** Group debt repayments between two `trip_members` (`ledger-svc`).
- **Columns & Units:** `id(text! PK)`, `trip_id(text! FK->trips.id)`, `currency(text!)`, `from_member(text! FK->trip_members.id)`, `to_member(text! FK->trip_members.id)`, `amount(int8! minor)`, `date(text!)`, `method(text! def='upi')`, `note(text)`, `created_by(text! FK->users.id)`, `created_at(int8!)`, `deleted_at(int8)`.
- **Keys / Constraints / Missing Indexes:** PK, `settlements_trip_idx`, plus `settlements_from_idx`, `settlements_to_idx`, `settlements_deleted_idx` (**all 3 missing from `schema.ts`**). **Unindexed FK:** `created_by`.
- **Volume & Data:** `1` row (`0` dead), `96 KB` (`200000` paise = ₹2,000 in `SEEDED_DEMO` `Goa Weekend Escape` at `1796112438267`).
- **Problems & Severity:** **[Low]** No `CHECK (from_member <> to_member AND amount > 0)`; 3 index definitions missing in `schema.ts`.

#### 13. `activity`
- **Purpose & Owner:** Group timeline event stream (`trip-svc`, `ledger-svc`, `notify-svc`).
- **Columns & Units:** `id(text! PK)`, `trip_id(text! FK->trips.id)`, `actor_id(text! FK->users.id)`, `type(text!)`, `data(jsonb!)`, `created_at(int8!)`.
- **Keys / Constraints / Missing Indexes:** PK, `activity_trip_idx (trip_id, created_at)`. **Unindexed FK:** `actor_id`.
- **Volume & Data:** `15` rows (`0` dead), `48 KB`. Window: `1795874838267`..`1796286070641`. Mix of demo, verification (`expense_deleted`), and real events (`5` `expense_added`, `4` `group_created`, `2` `expense_updated`, `1` `group_deleted`, `1` `payment_added`, `1` `member_joined`, `1` `expense_deleted`).
- **Problems & Severity:** **[Low]** Separate `friend_activity` & `loan_events` tables fragment event history into 3 unrelated tables.

#### 14. `recurring_bills`
- **Purpose & Owner:** Scheduled flat/group recurring bills materialized by `notify-svc` `/cron/tick`.
- **Columns & Units:** `id(text! PK)`, `trip_id(text! FK->trips.id)`, `title(text!)`, `category(text! def='utilities')`, `currency(text!)`, `amount(int8 minor)`, `is_variable(bool!)`, `cadence(text! def='monthly')`, `day_of_period(int4! def=1)`, `paid_by_member(text!)`, `member_ids(jsonb!)`, `next_due_date(text!)`, `last_posted_date(text)`, `paused(bool!)`, `created_by(text! FK->users.id)`, `created_at(int8!)`.
- **Keys / Constraints / Missing Indexes:** PK, `recurring_bills_trip_idx`. **Unindexed FK:** `created_by`. No FK on `paid_by_member`.
- **Volume & Data:** `0` rows, `24 KB`.
- **Problems & Severity:** **[Low]** Stores `member_ids` as untyped JSONB instead of normalized join table; `paid_by_member` lacks FK.

#### 15. `turn_trackers`
- **Purpose & Owner:** Flat chore/spending rotation (`trip-svc` / `ledger-svc`).
- **Columns & Units:** `id(text! PK)`, `trip_id(text! FK->trips.id)`, `title(text!)`, `member_ids(jsonb!)`, `current_index(int4!)`, `last_done_at(int8)`, `last_done_by(text)`, `created_by(text! FK->users.id)`, `created_at(int8!)`, `deleted_at(int8)`.
- **Keys / Constraints / Missing Indexes:** PK, `turn_trackers_trip_idx`. **Unindexed FK:** `created_by`.
- **Volume & Data:** `0` rows, `24 KB`.
- **Problems & Severity:** **[Low]** `member_ids` JSONB & `last_done_by` lack FKs.

#### 16. `kitty_contributions`
- **Purpose & Owner:** Group pooled kitty deposits/refunds (`trip-svc` / `ledger-svc`).
- **Columns & Units:** `id(text! PK)`, `trip_id(text! FK->trips.id)`, `member_id(text! FK->trip_members.id)`, `holder_member_id(text! FK->trip_members.id)`, `currency(text!)`, `amount(int8! minor)`, `kind(text! def='deposit')`, `note(text)`, `date(text!)`, `created_by(text! FK->users.id)`, `created_at(int8!)`, `deleted_at(int8)`.
- **Keys / Constraints / Missing Indexes:** PK, `kitty_trip_idx`. **Unindexed FKs:** `created_by`, `holder_member_id`, `member_id`.
- **Volume & Data:** `0` rows, `24 KB`.
- **Problems & Severity:** **[Low]** Duplicate concept with `collections` (`is_spend` pot); 3 unindexed FKs.

#### 17. `dish_claim_sessions`
- **Purpose & Owner:** Receipt-item claiming sessions for itemized splits (`ledger-svc`).
- **Columns & Units:** `id(text! PK)`, `trip_id(text! FK->trips.id)`, `owner_id(text! FK->users.id)`, `merchant(text!)`, `date(text!)`, `currency(text!)`, `receipt_key(text)`, `items(jsonb!)`, `tax_minor(int8!)`, `tip_minor(int8!)`, `discount_minor(int8!)`, `selections(jsonb!)`, `locked(bool!)`, `applied_expense_id(text)`, `token_hash(text)`, `created_at(int8!)`.
- **Keys / Constraints / Missing Indexes:** PK, `dish_claim_trip_idx`. **Unindexed FK:** `owner_id`. No FKs on `receipt_key`, `applied_expense_id`, or `token_hash -> public_links`.
- **Volume & Data:** `0` rows, `24 KB`.
- **Problems & Severity:** **[Medium]** Same `token_hash` dual-storage anti-pattern as `collections`; large mutable JSONB (`items`, `selections`).

#### 18. `loans`
- **Purpose & Owner:** Person-to-person Udhaar / Chai / Quick Tab ledger (`ledger-svc`; reminded by `notify-svc`).
- **Columns & Units:** `id(text! PK)`, `lender_user_id(text FK->users.id)`, `borrower_user_id(text FK->users.id)`, `lender_name(text!)`, `borrower_name(text!)`, `lender_email(text)`, `borrower_email(text)`, `created_by(text! FK->users.id)`, `currency(text!)`, `principal(int8! minor)`, `forgiven_minor(int8! minor def=0)`, `note(text)`, `date(text!)`, `due_date(text)`, `confirmed_by_counterparty(bool!)`, `status(text! def='pending_confirm')`, `confirm_token_hash(text)`, `created_at(int8!)`, `updated_at(int8!)`, `deleted_at(int8)`, `tag(text)`, `delete_requested_by(text)`, `delete_requested_at(int8)`.
- **Keys / Constraints / Missing Indexes:** PK, `loans_lender_idx`, `loans_borrower_idx`, `loans_lender_email_idx`, `loans_borrower_email_idx` (all 4 `idx_scan=0`). **Unindexed FK:** `created_by`.
- **Volume & Data:** `4` rows (`4` dead — **50% bloat**), `96 KB`. Window: `1796186417869`..`1796301911311`. `2` active Quick Tab IOUs (`4000` ₹40 chai, `2000` ₹20 auto), `2` soft-deleted ₹2,500 Train loans (`0vKs4X...`, `1IrbuL...`).
- **Problems & Severity:** **[High]** Soft-deleting `loans` left `public_links` active (`revoked_at IS NULL`) on both deleted loans AND left `2` pending `loan_repayments` (`₹5,000`) dangling! Also `confirm_token_hash` duplicates `public_links` token linkage.

#### 19. `loan_repayments`
- **Purpose & Owner:** Repayments / pending payment claims against a `loans` row (`ledger-svc`).
- **Columns & Units:** `id(text! PK)`, `loan_id(text! FK->loans.id)`, `amount(int8! minor)`, `date(text!)`, `method(text! def='upi')`, `note(text)`, `entered_by(text! FK->users.id)`, `status(text! def='confirmed')`, `created_at(int8!)`, `resolved_at(int8)`.
- **Keys / Constraints / Missing Indexes:** PK, `loan_repayments_loan_idx`. **Unindexed FK:** `entered_by`.
- **Volume & Data:** `2` rows (`0` dead), `48 KB`, at `1796207096245` & `1796207105286` (two duplicate `250000` paise = ₹2,500 `pending` submissions totaling `500000` on soft-deleted loan `1IrbuLXMutu0VSFsQGZbzw`!).
- **Problems & Severity:** **[High]** **Confirmed data anomaly:** `2` orphaned `pending` repayments (`repaid_pending = 500000` = 2× principal `250000`) remain active on a soft-deleted loan (`deleted_at = 1796207132332`).

#### 20. `loan_events`
- **Purpose & Owner:** Audit log of loan/repayment/Quick Tab mutations (`ledger-svc`).
- **Columns & Units:** `id(text! PK)`, `loan_id(text! FK->loans.id)`, `actor_id(text! FK->users.id)`, `type(text!)`, `data(jsonb!)`, `created_at(int8!)`.
- **Keys / Constraints / Missing Indexes:** PK, `loan_events_loan_idx`. **Unindexed FK:** `actor_id`.
- **Volume & Data:** `10` rows (`0` dead), `48 KB`. Window: `1796186417869`..`1796301911311`.
- **Problems & Severity:** **[Low]** Duplicates event logging pattern across `activity` and `friend_activity`.

#### 21. `quick_tabs`
- **Purpose & Owner:** Quick Tab batch IOU header (`direction`, `category`, `total_minor`, `idempotency_key`) (`ledger-svc`).
- **Columns & Units:** `id(text! PK)`, `owner_id(text! FK->users.id)`, `direction(text!)`, `category(text! def='chai')`, `currency(text! def='INR')`, `note(text)`, `total_minor(int8! minor)`, `source(text! def='sheet')`, `idempotency_key(text!)`, `created_at(int8!)`, `updated_at(int8!)`, `deleted_at(int8)`.
- **Keys / Constraints / Missing Indexes:** PK, `quick_tabs_owner_created_idx`, UNIQUE `quick_tabs_owner_idem_uq (owner_id, idempotency_key)`.
- **Volume & Data:** `1` row (`0` dead), `64 KB`, created `1796301911311` (`total_minor = 2000` = ₹20 auto, real).
- **Problems & Severity:** **[Low]** Has its own dedicated `(owner_id, idempotency_key)` constraint AND also writes a duplicate row into `idempotency_keys` (`quick_tab_v2`), creating redundant idempotency persistence.

#### 22. `quick_tab_entries`
- **Purpose & Owner:** Per-friend lines inside a `quick_tabs` record, 1-to-1 mirrored to `loans` (`ledger-svc`).
- **Columns & Units:** `id(text! PK)`, `quick_tab_id(text! FK->quick_tabs.id)`, `owner_id(text! FK->users.id)`, `friend_id(text!)`, `counterparty_user_id(text)`, `contact_id(text)`, `friend_name_snapshot(text!)`, `amount_minor(int8! minor)`, `ledger_entry_id(text! FK->loans.id)`, `dispute_status(text! def='none')`, `dispute_reason(text)`, `disputed_at(int8)`, `deleted_at(int8)`, `created_at(int8!)`.
- **Keys / Constraints / Missing Indexes:** PK, `quick_tab_entries_friend_idx`, `quick_tab_entries_tab_idx`, `quick_tab_entries_ledger_idx`. **Unindexed FK:** `owner_id`. `counterparty_user_id` & `contact_id` lack FKs.
- **Volume & Data:** `1` row (`0` dead), `80 KB`, `amount_minor = 2000` matching `loans.id = 'sPbEx22Z6qByhnamLkQKWg'`.
- **Problems & Severity:** **[Low]** Tight dual-write coupling with `loans`; `owner_id` FK unindexed.

#### 23. `friend_links`
- **Purpose & Owner:** Per-owner per-friend preferences (`pinned`, `muted`, `note`, auto-remind cadence) (`ledger-svc`).
- **Columns & Units:** `id(text! PK)`, `owner_id(text! FK->users.id)`, `friend_key(text!)`, `pinned(bool!)`, `muted(bool!)`, `note(text)`, `last_nudged_at(int8)`, `nudge_count(int4!)`, `baari_dismissed_until(int8)`, `auto_remind_every_days(int4)`, `auto_remind_max(int4! def=3)`, `auto_remind_sent(int4! def=0)`, `next_remind_at(int8)`, `created_at(int8!)`, `updated_at(int8!)`, `deleted_at(int8)`.
- **Keys / Constraints / Missing Indexes:** PK, UNIQUE `friend_links_owner_key_uq`, `friend_links_owner_pin_idx`.
- **Volume & Data:** `0` rows, `32 KB`.
- **Problems & Severity:** **[Low]** `friend_key` embeds raw PII emails (`e:p***@gmail.com`) or free-text names (`n:kabir`).

#### 24. `friend_activity`
- **Purpose & Owner:** Friend-scoped activity feed (`ledger-svc`).
- **Columns & Units:** `id(text! PK)`, `owner_id(text! FK->users.id)`, `friend_key(text!)`, `type(text!)`, `ref_type(text)`, `ref_id(text)`, `trip_id(text)`, `currency(text)`, `amount_minor(int8 minor)`, `summary(text!)`, `meta(jsonb)`, `created_at(int8!)`, `deleted_at(int8)`.
- **Keys / Constraints / Missing Indexes:** PK, `friend_activity_owner_friend_idx`.
- **Volume & Data:** `0` rows, `24 KB`.
- **Problems & Severity:** **[Low]** Unused in prod; polymorphic `ref_type`/`ref_id` with no integrity checks.

#### 25. `pay_claims`
- **Purpose & Owner:** Guest/friend payment claims submitted on `/pay/:token` (`ledger-svc`).
- **Columns & Units:** `id(text! PK)`, `token_hash(text FK->public_links.token_hash)`, `from_user_id(text)`, `from_name(text!)`, `to_user_id(text! FK->users.id)`, `friend_key(text!)`, `currency(text!)`, `amount(int8! minor)`, `method(text! def='upi')`, `reference(text)`, `status(text! def='pending')`, `settlement_ids(jsonb)`, `note(text)`, `created_at(int8!)`, `resolved_at(int8)`, `resolved_by(text)`, `claim_type(text! def='pay')`.
- **Keys / Constraints / Missing Indexes:** PK, `pay_claims_to_user_idx`, `pay_claims_token_idx`.
- **Volume & Data:** `0` rows, `32 KB`.
- **Problems & Severity:** **[Medium]** Overlaps conceptually with `collection_contributions` (`status='pending'`) and `loan_repayments` (`status='pending'`); `from_user_id` & `resolved_by` lack FKs.

#### 26. `nudge_logs`
- **Purpose & Owner:** History & cooldown tracking for manual/cron nudges (`ledger-svc` + `notify-svc`).
- **Columns & Units:** `id(text! PK)`, `from_user_id(text! FK->users.id)`, `friend_key(text!)`, `scenario`, `tone`, `lang`, `channel`, `currency`, `amount(int8 minor)`, `remind_after(int8)`, `created_at(int8!)`.
- **Keys / Constraints / Missing Indexes:** PK, `nudge_logs_user_friend_idx`.
- **Volume & Data:** `1` row (`0` dead), `48 KB`, at `1796186581099`.
- **Lifecycle:** 14-day retention pruned by `notify-svc` `/cron/tick`.
- **Problems & Severity:** **[Low]** Overloaded for cron dedup (`friend_key = 'cron_due:<loan_id>'` in `notify-svc/src/app.ts`).

#### 27. `collections`
- **Purpose & Owner:** Money pots (gifts, events, shared collections) (`ledger-svc`).
- **Columns & Units:** `id(text! PK)`, `trip_id(text FK->trips.id)`, `owner_id(text! FK->users.id)`, `title(text!)`, `mode(text! def='per_head')`, `currency(text!)`, `target_amount(int8 minor)`, `per_head_amount(int8 minor)`, `deadline(text)`, `status(text! def='open')`, `token_hash(text)`, `created_at(int8!)`, `closed_at(int8)`, `start_date(text)`, `description(text)`, `occasion(text! def='other')`, `emoji(text! def='🎯')`, `surprise(bool! def=false)`, `reopen_until(int8)`, `deleted_at(int8)`.
- **Keys / Constraints / Missing Indexes:** PK, `collections_owner_idx`, `collections_trip_idx` (**missing from `schema.ts`**).
- **Volume & Data:** `1` live row (`Jijaji Birthday`, `per_head_amount = 50000` paise), **`24` dead tuples (96% bloat)**, `104 KB`.
- **Problems & Severity:** **[High]** `24` dead tuples on `1` row (heavy update churn from prior share-link `token_hash` overwrites); `token_hash` duplicates `public_links`; `collections_trip_idx` missing in `schema.ts`.

#### 28. `collection_members`
- **Purpose & Owner:** Co-organiser/treasurer access for a collection (`ledger-svc`).
- **Columns & Units:** `id(text! PK)`, `collection_id(text! FK->collections.id)`, `user_id(text! FK->users.id)`, `role(text! def='treasurer')`, `created_at(int8!)`.
- **Keys / Constraints / Missing Indexes:** PK, `col_members_col_idx`. **Unindexed FK:** `user_id`. No unique constraint on `(collection_id, user_id)`.
- **Volume & Data:** `0` rows, `24 KB`.
- **Problems & Severity:** **[Medium]** Organiser is NOT stored here (lives on `collections.owner_id`), while treasurers live here without `(collection_id, user_id)` `UNIQUE`.

#### 29. `collection_invitees`
- **Purpose & Owner:** Invited contributor roster + reminder counters (`ledger-svc`).
- **Columns & Units:** `id(text! PK)`, `collection_id(text! FK->collections.id)`, `name(text!)`, `phone(text)`, `email(text)`, `user_id(text)`, `status(text! def='invited')`, `pledge_date(text)`, `last_reminded_at(int8)`, `reminder_count(int4! def=0)`, `created_at(int8!)`.
- **Keys / Constraints / Missing Indexes:** PK, `col_invitees_col_idx`. `user_id` has no FK.
- **Volume & Data:** `0` rows, `24 KB`.
- **Problems & Severity:** **[Medium]** Out of sync with `collection_contributions` (`1` confirmed contribution exists while `collection_invitees` is empty); duplicates contact info.

#### 30. `collection_contributions`
- **Purpose & Owner:** Overloaded ledger for guest/member payments IN (`is_spend=false`), pot expenses OUT (`is_spend=true`), surplus refunds, and carryovers (`ledger-svc`).
- **Columns & Units:** `id(text! PK)`, `collection_id(text! FK->collections.id)`, `contributor_user_id(text)`, `contributor_name(text!)`, `amount(int8! minor)`, `method(text! def='upi')`, `reference(text)`, `note(text)`, `is_spend(bool! def=false)`, `status(text! def='confirmed')`, `created_at(int8!)`, `resolved_at(int8)`, `receipt_key(text)`, `invitee_id(text)`, `deleted_at(int8)`.
- **Keys / Constraints / Missing Indexes:** PK, `collection_contribs_col_idx`, `col_contrib_user_idx` (**missing from `schema.ts`**). `contributor_user_id`, `invitee_id`, `receipt_key` all lack FKs.
- **Volume & Data:** `1` live row (`Prabhat Kumar Singh`, `50000` paise = ₹500, `cash`, `confirmed`), `1` dead tuple, `64 KB`.
- **Problems & Severity:** **[High]** Overloads 4 distinct financial concepts into one table; weak FKs; `col_contrib_user_idx` drift in `schema.ts`.

#### 31. `public_links`
- **Purpose & Owner:** Central share-token registry for `collection`, `loan`, `pay`, and `claim` links (`ledger-svc` creates/revokes; `auth-svc` & `notify-svc` read/prune).
- **Columns & Units:** `token_hash(text! PK SHA-256)`, `kind(text!)`, `owner_id(text! FK->users.id)`, `target_type(text!)`, `target_id(text!)`, `meta(jsonb)`, `expires_at(int8!)`, `revoked_at(int8)`, `created_at(int8!)`, `last_accessed_at(int8)`.
- **Keys / Constraints / Missing Indexes:** PK, `public_links_owner_idx`, `public_links_target_idx`.
- **Volume & Data:** `168` rows (`9` dead), `336 KB` (**2nd largest table; 61% of all live DB rows**). Window: `1796186417869`..`1796289736994`. `159` rows belong to `Jijaji Birthday` (`1` active, `158` revoked).
- **Problems & Severity:** **[Critical]** `158` revoked spam rows from pre-fix share-button rotations never cleaned up (`cron/tick` only deletes 90d post-`expires_at`); `target_id` exposes raw email PII (`e:p***@gmail.com`); `2` soft-deleted loans still have unrevoked active links (`revoked_at IS NULL`); `meta.sealedToken` uses `DATABASE_URL`-derived key if `RECEIPT_SIGNING_SECRET`/`AUTH_SECRET` missing.

#### 32. `receipt_blobs`
- **Purpose & Owner:** Fallback storage for receipt & QR images when `BLOB_READ_WRITE_TOKEN` is unset (`ledger-svc` writes/serves; `auth-svc` reads during cleanup).
- **Columns & Units:** `key(text! PK)`, `content_type(text!)`, `bytes_b64(text! base64 ~1.33× bytes)`, `size_bytes(int4!)`, `uploaded_by(text! FK->users.id)`, `created_at(int8!)`, `deleted_at(int8)`.
- **Keys / Constraints / Missing Indexes:** PK, `receipt_blobs_deleted_idx` (`scan=0`). **Unindexed FK:** `uploaded_by`. No `sha256` column.
- **Volume & Data:** `3` rows (`1` dead), **`368 KB` (#1 largest table in DB)**. Window: `1796187361641`..`1796238906188`.
- **Problems & Severity:** **[Critical]** Stores image binaries in Postgres (`bytes_b64`, 278,868 base64 chars across 3 rows); **2 of 3 uploads are permanently orphaned** (`0` FK references anywhere, `deleted_at = NULL`); duplicate 75,304 B image uploaded twice; `purgeDeletedReceipts()` is never called.

#### 33. `idempotency_keys`
- **Purpose & Owner:** Replay cache for mutating POST endpoints (`ledger-svc` writes; `notify-svc` prunes >30d).
- **Columns & Units:** `key(text! PK composite-formatted string)`, `user_id(text! no FK)`, `scope(text!)`, `status_code(int4!)`, `response(jsonb!)`, `created_at(int8!)`.
- **Keys / Constraints / Missing Indexes:** PK `key`, `idempotency_created_idx` (`scan=0`).
- **Volume & Data:** `9` rows (`0` dead), `48 KB`, `2,528 B` JSON payload. Window: `1796186418333`..`1796301912798`.
- **Problems & Severity:** **[Medium]** `key` alone as PK instead of `(user_id, scope, key)`; `1` row uses `"pub:<token_hash>"` inside `user_id` (`public_collection_pay`).

#### 34. `email_outbox`
- **Purpose & Owner:** Queued activity notification emails (`notify-svc`).
- **Columns & Units:** `id(text! PK)`, `user_id(text! FK->users.id)`, `activity_id(text! FK->activity.id)`, `created_at(int8!)`, `sent_at(int8)`.
- **Keys / Constraints / Missing Indexes:** PK, partial `email_outbox_pending_idx (user_id) WHERE sent_at IS NULL`, `email_outbox_activity_idx` (**missing from `schema.ts`**).
- **Volume & Data:** `3` rows (`0` dead), `64 KB`, all `sent_at = NULL` (`1796189985737`..`1796194868059`, for user `4TmRyUPzrx4pHUgQlYWPDQ`).
- **Problems & Severity:** **[Medium]** All `3` rows are undelivered (`email_daily` = `0`); missing `attempts`, `last_error`, `next_retry_at`; `notifyUsersDirect()` doesn't write to outbox; `email_outbox_activity_idx` drift in `schema.ts`.

#### 35. `email_daily`
- **Purpose & Owner:** Daily global email cap (`80/day`) counter (`notify-svc`).
- **Columns & Units:** `day(text! PK YYYY-MM-DD)`, `count(int4! def=0)`.
- **Keys / Constraints / Missing Indexes:** PK `email_daily_pkey`.
- **Volume & Data:** `0` rows (`16 KB`).
- **Problems & Severity:** **[Low]** `0` rows confirms Resend `sendEmail()` has never succeeded on this DB (either `RESEND_API_KEY` not set for cron/digest or failed with error).

---

## 4. Findings Register

| ID | Severity | Status | Evidence File & Query | Masked Result | Impact | Recommendation |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **F-01** | **CRITICAL** | `CONFIRMED` | `06_phase6_receipts.sql` STMT 1 & 2; `receiptVault.ts` | 3 inline base64 rows (`368 KB`); 2 orphans (`58,538B` + dup `75,304B`, `0` refs, `deleted_at=null`); `purgeDeletedReceipts` uncalled | DB size grows ~1.33× per image; orphaned pre-uploads leak storage forever | Enable Vercel Blob (`BLOB_READ_WRITE_TOKEN`), add `sha256` dedup + orphan sweep in `/cron/tick`, attach FKs/link on upload confirm |
| **F-02** | **HIGH** | `CONFIRMED` | `07_phase7_collections.sql` STMT 3 | `159` `public_links` for `Klar3FE8...` (`158` revoked); `target_id = 'e:p***@gmail.com'` | Table bloat (61% of DB rows), noisy "Manage links" UI for historical rows, raw PII email in `target_id` | Prune `revoked_at < now - 7d` in `/cron/tick`; hash or normalize email in `target_id` / `friend_key` |
| **F-03** | **HIGH** | `CONFIRMED` | `04_phase4_integrity.sql` STMT 4; `02_phase2...sql` STMT 11–12 | `repayments_on_deleted_loans = 2` (`500000` paise vs `250000`); `2` deleted loans keep `public_links.revoked_at IS NULL`; `idempotency_keys` has `user_id = 'pub:...'` | Ghost pending claims & still-open public confirm links on deleted loans | Cascade soft-delete/revoke to `loan_repayments` & `public_links` inside loan delete tx; composite PK `(user_id, scope, key)` on `idempotency_keys` |
| **F-04** | **HIGH** | `CONFIRMED` | `07_phase7_collections.sql` STMT 1–4; `finalFeatures.ts` | `collections.token_hash` + `public_links`; `collection_members=0`, `invitees=0`, `contribs=1`; `is_spend` overloads 4 workflows | Dual-source link sync bugs, overloaded pot rows (`Refund:` / `Carryover`), invitee drift | Drop `collections.token_hash`, separate `collection_expenses` from contributions, unify owner+treasurers in `collection_members` |
| **F-05** | **HIGH** | `CONFIRMED` | `01_phase1_inventory.sql`; Node drift script (`schema.ts` vs `index.ts` vs DB) | `_hisab_schema_meta` & `13` live indexes absent from `schema.ts`; manual `PG_SCHEMA_VERSION = 2` DDL string | Running `drizzle-kit push` would drop 13 production indexes; error-prone schema changes | Sync `schema.ts` with all 13 indexes + `_hisab_schema_meta`, adopt Drizzle migrations (`drizzle-kit migrate`) |
| **F-06** | **MEDIUM** | `CONFIRMED` | `01_phase1_inventory.sql` STMT 2; `02_phase2...sql` STMT 4 | `0` `CHECK` constraints; `71` FKs `ON DELETE NO ACTION`; `17` unindexed FKs | Invalid negative amounts/bad statuses possible at SQL layer; user delete fails or slows | Add `CHECK` constraints for money/epochs/enums, add indexes on 17 FKs, deliberate `ON DELETE` rules |
| **F-07** | **MEDIUM** | `CONFIRMED` | `02_phase2...sql` STMT 6; `08_phase8...sql` STMT 5; `notify-svc/src/app.ts` | `3/3` `email_outbox` rows `sent_at IS NULL` (`email_daily` = 0); `notifyUsersDirect` skips outbox | Silent email delivery drops with zero observability or retry state | Add `attempts`, `next_attempt_at`, `last_error`, `kind`; unify `notifyUsersDirect` & activity digest through outbox |
| **F-08** | **MEDIUM** | `CONFIRMED` | `service scan` (`task-5659`); `receiptVault.ts`; `publicLinkHelpers.ts` | Every service reads/writes across `public`; signing/sealing falls back to `DATABASE_URL` | No tenant/service boundary; rotating `DATABASE_URL` invalidates sealed tokens & signed URLs | Enforce explicit `RECEIPT_SIGNING_SECRET` / `SHARE_TOKEN_SECRET`; split DB roles or schemas per domain long-term |
| **F-09** | **MEDIUM** | `CONFIRMED` | `01_phase1_inventory.sql` STMT 1; `05_phase5_fake_demo.sql` STMT 1–3 | `collections` **96%** dead (`1`/`24`), `loans` **50%** (`4`/`4`), `sessions` **47.2%** (`19`/`17`); `demo@hisab.app` in prod | Live console mixes demo/test rows with user rows; autovacuum lags small churny tables | Tune autovacuum `scale_factor` for hot tables; tag or isolate demo/E2E data in staging/sandbox |
| **F-10** | **LOW** | `CONFIRMED` | `currencies.ts`; `01_phase1_inventory.sql` STMT 5 | `PKR: 0` in `CURRENCY_DIGITS`; mixed `amount` vs `amount_minor` vs `total_minor` vs `principal` | Confusing raw SQL queries and wrong fractional precision if `PKR` expenses are logged | Fix `PKR: 2`; adopt `*_minor` naming standard on new columns/views |

---

## 5. Specialized Audit Reports

### 5.1 Real vs. Fake / Demo / Test Data Report (Phase 5)

| Entity | Total | `SEEDED_DEMO` | `TEST / SOFT_DELETED` | `REAL_OR_PRODUCTION` | Notes (`05_phase5_fake_demo.sql`) |
| :--- | ---: | ---: | ---: | ---: | :--- |
| **`users`** | **7** | **1** (`d***@hisab.app`) | **0** | **6** (`p***@gmail.com` ×2, `c***@gmail.com`, `s***@gmail.com`, `r***@gmail.com`, `e***@gmail.com`) | All 6 real users signed in via Google OAuth (`has_google=true`, `password=false`) |
| **`trips`** | **5** | **2** (`Goa Weekend Escape`, `Flat 402 Monthly`) | **1** (`PPj-POEA...` soft-deleted, 0 exp) | **2** (`Nikhil Bhaiya Wedding` [2 exp], `D48ye39C...` empty duplicate group) | `D48ye39C...` `"Pratyush Prakash, Priya Prakash"` has 1 member & 0 expenses (probable failed/test tap) |
| **`trip_members`** | **10** | **6** (`2` Demo Explorer + `4` placeholder seats: Aarav, Meera, Kabir, Rohan) | **1** (`_pnjvml...` in deleted trip) | **3** (`Pratyush Prakash`, `chanda singh`, plus 1 on `D48ye39C...`) | 4 unclaimed demo seats (`user_id IS NULL`) |
| **`expenses`** | **7** | **4** (`Beach Villa` ₹16k, `Artjuna` ₹3.6k, `Scooter` ₹2.4k, `Fiber Wi-Fi` ₹3.2k) | **1** (`Neon Verification Coffee` ₹250, soft-deleted) | **2** (`MetroFuel Junction` ₹5,738, `Taxi` ₹3,500) | Demo + verification test + real expenses coexist in `expenses` |
| **`settlements`** | **1** | **1** (`Goa` ₹2,000) | **0** | **0** | Zero real group settlements yet |
| **`itinerary_items`** | **3** | **3** (`Goa`) | **0** | **0** | 100% seeded demo rows |
| **`loans`** | **4** | **0** | **2** (deleted ₹2,500 Train loans) | **2** (₹40 `chai`, ₹20 `auto`) | Real Quick Tab/Udhaar activity vs. 2 soft-deleted ₹2,500 trials |
| **`collections` / `contribs`** | **1 / 1** | **0 / 0** | **0 / 0** | **1 / 1** (`Jijaji Birthday`, Prabhat ₹500) | 100% real user data |
| **`quick_tabs` / `entries`** | **1 / 1** | **0 / 0** | **0 / 0** | **1 / 1** (`Auto` ₹20) | 100% real user data |

### 5.2 Receipt & Bill Image Storage Map (Phase 6)

- **Why there appeared to be "no track record" of bill images:**
  1. **Where images live:** `receiptVault.ts` checks `process.env.BLOB_READ_WRITE_TOKEN`. Because it is **unset** in production, every uploaded image is stored as **base64 text (`bytes_b64`, 1.33× size inflation)** inside Postgres table **`receipt_blobs`** — making `receipt_blobs` the **single largest table in Neon (`368 KB` for just 3 rows)**.
  2. **Upload-before-submit creates permanent orphans:** `POST /ledger/receipts/upload` writes a row to `receipt_blobs` immediately and returns `{ key: "receipts/<id>" }`. If the user abandons the expense form or uploads twice, `receipt_blobs` retains an unreferenced row with `deleted_at = NULL` forever:
     - `receipts/LSon32qeisTUm0ROMrl7_A` (`75,304 B`, `image/webp`, `100,408` b64 chars, `exp_refs = 1`) -> **Linked** to `MetroFuel Junction` (`YjehjAPn2p67Yq_TGHYh3w`).
     - `receipts/t3H7SPbojalKu61t6IsHBw` (`75,304 B`, `image/webp`, `100,408` b64 chars, **`0` refs everywhere**, `deleted_at = null`) -> **ORPHANED DUPLICATE** of the exact same 75,304-byte bill uploaded 43 minutes earlier!
     - `receipts/913tswHS7IroVnYPwmlogQ` (`58,538 B`, `image/webp`, `78,052` b64 chars, **`0` refs everywhere**, `deleted_at = null`) -> **ORPHANED UPLOAD** (`1796238906188`).
  3. **No foreign key & dead purge function:** `expenses.receipt_key`, `collection_contributions.receipt_key`, `dish_claim_sessions.receipt_key`, and `users.payment_qr_key` are plain `TEXT` strings with **no FK** to `receipt_blobs(key)` and **no `sha256` dedup**. Furthermore, `purgeDeletedReceipts()` exists in `receiptVault.ts` but is **never imported or invoked** by `notify-svc` `/cron/tick`.

### 5.3 Collections & Public Links Redundancy Report (Phase 7)

1. **`collections.token_hash` duplicates `public_links`:** `collections` keeps `token_hash` as a nullable column alongside `public_links (token_hash PK, target_type='collection', target_id=collections.id)`. Both must be manually kept in sync during create, rotate (`share-link`), `delete`, `restore`, `reopen`, and `carry_over`. Before `ensureCanonicalPublicLink`, repeated opens spawned **`159` `public_links` rows for 1 collection** (`158` revoked, `1` active, `51` carrying `sealedToken`, only `1` ever accessed). Same dual-storage flaw exists on `dish_claim_sessions.token_hash` and `loans.confirm_token_hash`.
2. **Four overlapping models for people in a Collection:**
   - Organiser lives on `collections.owner_id` (NOT in `collection_members`).
   - Co-organisers live in `collection_members` (`0` rows; no `UNIQUE(collection_id, user_id)`).
   - Invitees/pledges live in `collection_invitees` (`0` rows; repeats `name`, `phone`, `email`, `user_id` without FK).
   - Payers live in `collection_contributions` (`contributor_user_id` without FK, `contributor_name`, `invitee_id` without FK). Because Prabhat (`6wdRyw9Z...`) paid before auto-invitee insertion was added (or via confirmed entry), `collection_contributions` has `1` row while `collection_invitees` has `0`.
3. **Single table overloaded for 4 ledger mechanics (`collection_contributions`):** Uses `is_spend` + synthetic `contributor_name` prefixes (`"Refund: ..."`, `"Carryover transfer"`, `"Opening carryover"`) to mix incoming member contributions, outgoing pot purchases, refund distributions, and inter-collection transfers in one table.
4. **Cross-feature overlap with Groups (`trips` + `kitty_contributions`):** A collection can optionally link to `trips` (`collections.trip_id`) or spawn a trip (`POST /collections/:id/create-group`), yet `trips` already has `kitty_contributions` + `expenses (from_kitty=true)` serving pooled funds separately.

---

## 6. Naming & Convention Problems (+ Proposed Standard — Not Applied)

| Problem Area | Current State in `neondb` | Proposed Standard (Future Target) |
| :--- | :--- | :--- |
| **Money columns** | Mixes `amount`, `amount_minor`, `budget_minor`, `principal`, `forgiven_minor`, `target_amount`, `per_head_amount`, `deposit_minor`, `tax_minor`, `total_minor` | Always suffix integer minor-unit columns with `_minor` (`amount_minor`, `principal_minor`, `target_minor`, `per_head_minor`) + `CHECK (... > 0 / >= 0)` |
| **Timestamps vs. dates** | Epoch ms stored in `BIGINT` (`created_at`, `deleted_at`) alongside `TEXT` `'YYYY-MM-DD'` (`date`, `deadline`, `due_date`, `next_due_date`) | Keep `TIMESTAMPTZ` for instants on new tables (or keep `BIGINT` ms consistently if JS-first) and `DATE` type for calendar dates instead of unvalidated `TEXT` |
| **Status / enum strings** | Unconstrained `TEXT` (`status`, `method`, `role`, `kind`, `type`, `dispute_status`) with 0 `CHECK`s or Postgres `ENUM`s | Enforce `CHECK (status IN (...))` on all state columns |
| **Polymorphic PII targets** | `friend_key` / `public_links.target_id` stores raw `e:<email>` or `n:<name>` | Reference `user_id` / `contact_id` UUID/NanoIDs or store hashed email keys; never expose raw email in `target_id` |
| **Currency precision bug** | `CURRENCY_DIGITS.PKR = 0` in `packages/core/src/currencies.ts` (ISO 4217 = 2) | Audit `CURRENCY_DIGITS` against ISO 4217 before allowing multi-currency production entries |

---

## 7. Target-State Proposal & Phased Cleanup Plan *(NOT Applied — Awaiting Approval)*

### Target Architecture Principles
1. **Single Source of Schema Truth:** `packages/db/src/schema.ts` + versioned Drizzle SQL migrations (`drizzle/`), removing manual runtime `CREATE TABLE IF NOT EXISTS` DDL from request cold paths.
2. **External Object Storage for Media:** Mandatory Vercel Blob / S3/R2 in production (`BLOB_READ_WRITE_TOKEN`), `receipt_blobs` downgraded to metadata/index table (`key`, `sha256`, `object_url`, `status`: `staged|attached|deleted`) or optional tiny dev fallback.
3. **Relational Integrity:** `CHECK` constraints on money/states, explicit `ON DELETE` behaviors, FKs backed by indexes, and single source of truth for `public_links` (remove redundant `token_hash` columns).

### Phased Execution Plan

| Phase | Action (Requires Explicit Approval + Neon Backup/Branch First) | Risk | Rollback Strategy | Verification Query / Check |
| :---: | :--- | :--- | :--- | :--- |
| **P0** | Take Neon branch snapshot + enable `BLOB_READ_WRITE_TOKEN` & explicit `RECEIPT_SIGNING_SECRET` (rotate/re-seal or migrate `sealedToken` if needed) | Low | Revert env vars; keep `receipt_blobs` readable during dual-read window | Upload 1 receipt -> verify `object_url` / non-inline storage; verify existing signed links |
| **P1** | **Code + Data Hygiene Sweep:** Wire `purgeDeletedReceipts()` + orphan sweep (`>24h` unreferenced `receipt_blobs`) into `/cron/tick`; prune `revoked_at < now - 7d` in `public_links`; fix loan soft-delete to cancel pending `loan_repayments` & revoke `public_links` | Low | Soft-delete reversal window; export `158` revoked `public_links` JSON before delete if needed | `04_phase4_integrity.sql` STMT 6 (`expired_or_revoked` drops cleanly); `06_phase6_receipts.sql` (`0` orphans) |
| **P2** | **Schema Sync & Missing Indexes (`CONCURRENTLY`):** Sync `_hisab_schema_meta` + all 13 live indexes into `packages/db/src/schema.ts`; create indexes on the 17 unindexed FKs; add `attempts`/`last_error`/`next_attempt_at` to `email_outbox` and diagnose the 3 stuck Resend emails | Low | `DROP INDEX CONCURRENTLY ...` | Drizzle `drizzle-kit check` / drift check outputs `[]` diffs; `02_phase2` STMT 4 returns `0` unindexed FKs |
| **P3** | **Integrity & Idempotency Hardening:** Add `CHECK` constraints (`NOT VALID` -> `VALIDATE CONSTRAINT`) on positive money & enum states; change `idempotency_keys` PK to `(user_id, scope, key)`; normalize `public_links.target_id` away from raw PII emails | Medium | `ALTER TABLE ... DROP CONSTRAINT` | Constraint validation passes `0` violations; idempotency replay tests pass |
| **P4** | **Collections Cleanup & Bloat Maintenance:** Deprecate `collections.token_hash` & `dish_claim_sessions.token_hash` in favor of `public_links`; backfill `collections.owner_id` into `collection_members` (`organiser`); tune `autovacuum_vacuum_scale_factor` on `collections`, `sessions`, `loans`, `public_links`; run `VACUUM ANALYZE` | Medium | Keep deprecated columns nullable read-only for 1 release before `DROP COLUMN` | `07_phase7_collections.sql` verifies 1 active link per resource; dead tuples < 5% |

---

## 8. Open Questions for the User

1. **Test / Duplicate / Empty Data Disposition:**
   - Should we purge/archive the **2 orphaned `receipt_blobs`** (`receipts/t3H7SPbojalKu61t6IsHBw` duplicate and `receipts/913tswHS7IroVnYPwmlogQ`), the **`158` revoked `public_links`** on `Jijaji Birthday`, the **2 soft-deleted ₹2,500 Train loans** (which carry `2` stuck pending ₹2,500 repayments & unrevoked links), and the **2 empty `"Pratyush Prakash, Priya Prakash"` test trips** (`PPj-POEA...`, `D48ye39C...`), or keep `Demo Explorer` (`demo@hisab.app`) only?
2. **External Object Storage & Email Config:**
   - Do you want to provision **Vercel Blob** (`BLOB_READ_WRITE_TOKEN`) or Cloudflare R2 for bill images so Postgres never stores base64 images, and should we check why Resend failed on the **3 unsent `email_outbox`** rows (`RESEND_API_KEY` / verified domain `EMAIL_FROM`)?
3. **Production Secret Rotation:**
   - Are `RECEIPT_SIGNING_SECRET` / `AUTH_SECRET` currently set on Render (`hisab-planning.onrender.com`), or is `receiptVault` / `publicLinkHelpers` relying on `DATABASE_URL` fallback? (Setting an explicit secret will invalidate any old `sealedToken`s sealed with `DATABASE_URL` unless re-sealed during maintenance.)
4. **Multi-Currency Usage (`PKR`):**
   - Do any users use `PKR`? (`CURRENCY_DIGITS.PKR` is currently `0` in `packages/core/src/currencies.ts` instead of `2`.)

---

## Appendix: Verified Read-Only Audit Scripts

All SQL scripts reside in `scripts/audit/` and contain strictly `SELECT` statements executed inside `BEGIN READ ONLY` + `SET LOCAL statement_timeout = '15s'`:
- `scripts/audit/00_phase0_scope.sql` (4/4 PASS)
- `scripts/audit/01_phase1_inventory.sql` (8/8 PASS)
- `scripts/audit/02_phase2_exact_counts_and_drift.sql` (12/12 PASS)
- `scripts/audit/03_phase3_money_units.sql` (4/4 PASS)
- `scripts/audit/04_phase4_integrity.sql` (9/9 PASS)
- `scripts/audit/05_phase5_fake_demo.sql` (4/4 PASS)
- `scripts/audit/06_phase6_receipts.sql` (2/2 PASS)
- `scripts/audit/07_phase7_collections.sql` (4/4 PASS)
- `scripts/audit/08_phase8_security_perf.sql` (5/5 PASS)
