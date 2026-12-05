-- Hisab Clean-Slate Upgraded PostgreSQL Schema (Migration 0001)
-- Compatible with PostgreSQL 16/17/18 (Neon) and PGlite (testing).

-- ---------------------------------------------------------------------------
-- 1. Identity & Security
-- ---------------------------------------------------------------------------
CREATE TABLE users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  password_hash TEXT,
  google_sub TEXT UNIQUE,
  apple_sub TEXT UNIQUE,
  avatar TEXT,
  lang TEXT NOT NULL DEFAULT 'en' CHECK (lang IN ('en', 'hi')),
  currency TEXT NOT NULL DEFAULT 'INR' CHECK (char_length(currency) = 3),
  upi_id TEXT,
  payment_rail TEXT DEFAULT 'upi' CHECK (payment_rail IS NULL OR payment_rail IN ('upi', 'bank', 'other')),
  payment_qr_key TEXT,
  monthly_allowance_minor BIGINT CHECK (monthly_allowance_minor IS NULL OR monthly_allowance_minor >= 0),
  push_token TEXT,
  notify_group BOOLEAN NOT NULL DEFAULT true,
  notify_expense BOOLEAN NOT NULL DEFAULT true,
  notify_payment BOOLEAN NOT NULL DEFAULT true,
  created_at BIGINT NOT NULL CHECK (created_at > 0)
);

CREATE TABLE sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at BIGINT NOT NULL,
  created_at BIGINT NOT NULL,
  CHECK (expires_at > created_at)
);
CREATE INDEX sessions_user_idx ON sessions(user_id);
CREATE INDEX sessions_expires_idx ON sessions(expires_at);

CREATE TABLE email_otps (
  email TEXT PRIMARY KEY,
  code_hash TEXT NOT NULL,
  expires_at BIGINT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  sent_at BIGINT NOT NULL,
  CHECK (expires_at >= sent_at)
);
CREATE INDEX email_otps_expires_idx ON email_otps(expires_at);

-- ---------------------------------------------------------------------------
-- 2. Receipt & QR Media Storage
-- ---------------------------------------------------------------------------
CREATE TABLE receipt_blobs (
  key TEXT PRIMARY KEY,
  content_type TEXT NOT NULL CHECK (content_type IN ('image/jpeg', 'image/png', 'image/webp')),
  storage_provider TEXT NOT NULL DEFAULT 'postgres' CHECK (storage_provider IN ('postgres', 'vercel_blob', 'r2')),
  object_url TEXT,
  bytes_b64 TEXT,
  sha256 TEXT,
  size_bytes INTEGER NOT NULL CHECK (size_bytes > 0 AND size_bytes <= 10485760),
  uploaded_by TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at BIGINT NOT NULL CHECK (created_at > 0),
  deleted_at BIGINT
);
CREATE INDEX receipt_blobs_deleted_idx ON receipt_blobs(deleted_at);
CREATE INDEX receipt_blobs_uploader_idx ON receipt_blobs(uploaded_by, created_at DESC);
CREATE INDEX receipt_blobs_dedup_idx ON receipt_blobs(uploaded_by, sha256) WHERE deleted_at IS NULL AND sha256 IS NOT NULL;

ALTER TABLE users
  ADD CONSTRAINT users_payment_qr_key_fkey
  FOREIGN KEY (payment_qr_key) REFERENCES receipt_blobs(key) ON DELETE SET NULL;
CREATE INDEX users_payment_qr_idx ON users(payment_qr_key) WHERE payment_qr_key IS NOT NULL;

-- ---------------------------------------------------------------------------
-- 3. Groups, Members, Itinerary, Expenses & Settlements
-- ---------------------------------------------------------------------------
CREATE TABLE trips (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  type TEXT NOT NULL DEFAULT 'trip' CHECK (type IN ('trip', 'home', 'couple', 'other')),
  destination TEXT,
  currency TEXT NOT NULL DEFAULT 'INR' CHECK (char_length(currency) = 3),
  budget_minor BIGINT CHECK (budget_minor IS NULL OR budget_minor > 0),
  simplify BOOLEAN NOT NULL DEFAULT true,
  presets JSONB NOT NULL DEFAULT '[]'::jsonb,
  invite_token TEXT NOT NULL UNIQUE,
  start_date TEXT,
  end_date TEXT,
  created_by TEXT NOT NULL REFERENCES users(id),
  created_at BIGINT NOT NULL CHECK (created_at > 0),
  deleted_at BIGINT,
  CHECK (start_date IS NULL OR end_date IS NULL OR end_date >= start_date)
);
CREATE INDEX trips_created_by_idx ON trips(created_by);
CREATE INDEX trips_deleted_idx ON trips(deleted_at);

CREATE TABLE trip_members (
  id TEXT PRIMARY KEY,
  trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
  user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  name TEXT NOT NULL,
  email TEXT,
  rent_weight INTEGER NOT NULL DEFAULT 100 CHECK (rent_weight > 0),
  deposit_minor BIGINT NOT NULL DEFAULT 0 CHECK (deposit_minor >= 0),
  stay_days INTEGER CHECK (stay_days IS NULL OR stay_days >= 0),
  created_at BIGINT NOT NULL CHECK (created_at > 0)
);
CREATE UNIQUE INDEX trip_members_user_uq ON trip_members(trip_id, user_id) WHERE user_id IS NOT NULL;
CREATE INDEX trip_members_trip_idx ON trip_members(trip_id);
CREATE INDEX trip_members_user_idx ON trip_members(user_id);
CREATE INDEX trip_members_email_idx ON trip_members(email) WHERE user_id IS NULL;

CREATE TABLE itinerary_items (
  id TEXT PRIMARY KEY,
  trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
  day_number INTEGER NOT NULL CHECK (day_number > 0),
  sort_order INTEGER NOT NULL DEFAULT 0 CHECK (sort_order >= 0),
  type TEXT NOT NULL DEFAULT 'explore' CHECK (type IN ('stay', 'food', 'explore', 'transit')),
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
  created_at BIGINT NOT NULL CHECK (created_at > 0)
);
CREATE INDEX itinerary_trip_idx ON itinerary_items(trip_id, day_number, sort_order);
CREATE INDEX itinerary_created_by_idx ON itinerary_items(created_by);

CREATE TABLE expenses (
  id TEXT PRIMARY KEY,
  trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
  description TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'general' CHECK (category IN ('general', 'food', 'groceries', 'travel', 'stay', 'rent', 'utilities', 'shopping', 'entertainment', 'fuel')),
  currency TEXT NOT NULL CHECK (char_length(currency) = 3),
  amount BIGINT NOT NULL CHECK (amount > 0),
  date TEXT NOT NULL,
  split_mode TEXT NOT NULL DEFAULT 'equal' CHECK (split_mode IN ('equal', 'exact', 'percent', 'shares')),
  split_inputs JSONB,
  receipt_key TEXT REFERENCES receipt_blobs(key) ON DELETE SET NULL,
  from_kitty BOOLEAN NOT NULL DEFAULT false,
  hidden_from_member TEXT REFERENCES trip_members(id) ON DELETE SET NULL,
  pin_tag TEXT CHECK (pin_tag IS NULL OR pin_tag IN ('warranty', 'ticket', 'rent')),
  created_by TEXT NOT NULL REFERENCES users(id),
  created_at BIGINT NOT NULL CHECK (created_at > 0),
  updated_at BIGINT NOT NULL,
  deleted_at BIGINT,
  CHECK (updated_at >= created_at)
);
CREATE INDEX expenses_trip_idx ON expenses(trip_id);
CREATE INDEX expenses_deleted_idx ON expenses(trip_id, deleted_at);
CREATE INDEX expenses_receipt_idx ON expenses(receipt_key) WHERE receipt_key IS NOT NULL;
CREATE INDEX expenses_hidden_member_idx ON expenses(hidden_from_member) WHERE hidden_from_member IS NOT NULL;
CREATE INDEX expenses_created_by_idx ON expenses(created_by);

CREATE TABLE expense_shares (
  expense_id TEXT NOT NULL REFERENCES expenses(id) ON DELETE CASCADE,
  member_id TEXT NOT NULL REFERENCES trip_members(id) ON DELETE CASCADE,
  paid BIGINT NOT NULL DEFAULT 0 CHECK (paid >= 0),
  owed BIGINT NOT NULL DEFAULT 0 CHECK (owed >= 0),
  PRIMARY KEY (expense_id, member_id)
);
CREATE INDEX expense_shares_member_idx ON expense_shares(member_id);

CREATE TABLE expense_comments (
  id TEXT PRIMARY KEY,
  expense_id TEXT NOT NULL REFERENCES expenses(id) ON DELETE CASCADE,
  author_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  author_name TEXT NOT NULL,
  body TEXT NOT NULL,
  created_at BIGINT NOT NULL CHECK (created_at > 0)
);
CREATE INDEX expense_comments_exp_idx ON expense_comments(expense_id, created_at);
CREATE INDEX expense_comments_author_idx ON expense_comments(author_user_id);

CREATE TABLE settlements (
  id TEXT PRIMARY KEY,
  trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
  currency TEXT NOT NULL CHECK (char_length(currency) = 3),
  from_member TEXT NOT NULL REFERENCES trip_members(id) ON DELETE RESTRICT,
  to_member TEXT NOT NULL REFERENCES trip_members(id) ON DELETE RESTRICT,
  amount BIGINT NOT NULL CHECK (amount > 0),
  date TEXT NOT NULL,
  method TEXT NOT NULL DEFAULT 'upi' CHECK (method IN ('cash', 'upi', 'bank', 'other')),
  note TEXT,
  created_by TEXT NOT NULL REFERENCES users(id),
  created_at BIGINT NOT NULL CHECK (created_at > 0),
  deleted_at BIGINT,
  CHECK (from_member <> to_member)
);
CREATE INDEX settlements_trip_idx ON settlements(trip_id);
CREATE INDEX settlements_from_idx ON settlements(from_member);
CREATE INDEX settlements_to_idx ON settlements(to_member);
CREATE INDEX settlements_deleted_idx ON settlements(trip_id, deleted_at);
CREATE INDEX settlements_created_by_idx ON settlements(created_by);

CREATE TABLE activity (
  id TEXT PRIMARY KEY,
  trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
  actor_id TEXT NOT NULL REFERENCES users(id),
  type TEXT NOT NULL,
  data JSONB NOT NULL,
  created_at BIGINT NOT NULL CHECK (created_at > 0)
);
CREATE INDEX activity_trip_idx ON activity(trip_id, created_at);
CREATE INDEX activity_actor_idx ON activity(actor_id);

CREATE TABLE recurring_bills (
  id TEXT PRIMARY KEY,
  trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'utilities',
  currency TEXT NOT NULL CHECK (char_length(currency) = 3),
  amount BIGINT CHECK (amount IS NULL OR amount > 0),
  is_variable BOOLEAN NOT NULL DEFAULT false,
  cadence TEXT NOT NULL DEFAULT 'monthly' CHECK (cadence IN ('weekly', 'monthly')),
  day_of_period INTEGER NOT NULL DEFAULT 1 CHECK (day_of_period BETWEEN 1 AND 31),
  paid_by_member TEXT NOT NULL REFERENCES trip_members(id) ON DELETE RESTRICT,
  member_ids JSONB NOT NULL,
  next_due_date TEXT NOT NULL,
  last_posted_date TEXT,
  paused BOOLEAN NOT NULL DEFAULT false,
  created_by TEXT NOT NULL REFERENCES users(id),
  created_at BIGINT NOT NULL CHECK (created_at > 0)
);
CREATE INDEX recurring_bills_trip_idx ON recurring_bills(trip_id, next_due_date);
CREATE INDEX recurring_bills_created_by_idx ON recurring_bills(created_by);
CREATE INDEX recurring_bills_paid_by_idx ON recurring_bills(paid_by_member);

CREATE TABLE turn_trackers (
  id TEXT PRIMARY KEY,
  trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  member_ids JSONB NOT NULL,
  current_index INTEGER NOT NULL DEFAULT 0 CHECK (current_index >= 0),
  last_done_at BIGINT,
  last_done_by TEXT REFERENCES trip_members(id) ON DELETE SET NULL,
  created_by TEXT NOT NULL REFERENCES users(id),
  created_at BIGINT NOT NULL CHECK (created_at > 0),
  deleted_at BIGINT
);
CREATE INDEX turn_trackers_trip_idx ON turn_trackers(trip_id);
CREATE INDEX turn_trackers_last_done_idx ON turn_trackers(last_done_by) WHERE last_done_by IS NOT NULL;
CREATE INDEX turn_trackers_created_by_idx ON turn_trackers(created_by);

CREATE TABLE kitty_contributions (
  id TEXT PRIMARY KEY,
  trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
  member_id TEXT NOT NULL REFERENCES trip_members(id) ON DELETE RESTRICT,
  holder_member_id TEXT NOT NULL REFERENCES trip_members(id) ON DELETE RESTRICT,
  currency TEXT NOT NULL CHECK (char_length(currency) = 3),
  amount BIGINT NOT NULL CHECK (amount > 0),
  kind TEXT NOT NULL DEFAULT 'deposit' CHECK (kind IN ('deposit', 'refund')),
  note TEXT,
  date TEXT NOT NULL,
  created_by TEXT NOT NULL REFERENCES users(id),
  created_at BIGINT NOT NULL CHECK (created_at > 0),
  deleted_at BIGINT
);
CREATE INDEX kitty_trip_idx ON kitty_contributions(trip_id, created_at);
CREATE INDEX kitty_member_idx ON kitty_contributions(member_id);
CREATE INDEX kitty_holder_idx ON kitty_contributions(holder_member_id);
CREATE INDEX kitty_created_by_idx ON kitty_contributions(created_by);

CREATE TABLE dish_claim_sessions (
  id TEXT PRIMARY KEY,
  trip_id TEXT NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
  owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  merchant TEXT NOT NULL,
  date TEXT NOT NULL,
  currency TEXT NOT NULL CHECK (char_length(currency) = 3),
  receipt_key TEXT REFERENCES receipt_blobs(key) ON DELETE SET NULL,
  items JSONB NOT NULL,
  tax_minor BIGINT NOT NULL DEFAULT 0 CHECK (tax_minor >= 0),
  tip_minor BIGINT NOT NULL DEFAULT 0 CHECK (tip_minor >= 0),
  discount_minor BIGINT NOT NULL DEFAULT 0 CHECK (discount_minor >= 0),
  selections JSONB NOT NULL DEFAULT '[]'::jsonb,
  locked BOOLEAN NOT NULL DEFAULT false,
  applied_expense_id TEXT REFERENCES expenses(id) ON DELETE SET NULL,
  created_at BIGINT NOT NULL CHECK (created_at > 0)
);
CREATE INDEX dish_claim_trip_idx ON dish_claim_sessions(trip_id, created_at);
CREATE INDEX dish_claim_owner_idx ON dish_claim_sessions(owner_id);
CREATE INDEX dish_claim_receipt_idx ON dish_claim_sessions(receipt_key) WHERE receipt_key IS NOT NULL;
CREATE INDEX dish_claim_applied_exp_idx ON dish_claim_sessions(applied_expense_id) WHERE applied_expense_id IS NOT NULL;

-- ---------------------------------------------------------------------------
-- 4. Notifications, Idempotency & Public Share Registry
-- ---------------------------------------------------------------------------
CREATE TABLE email_outbox (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  activity_id TEXT REFERENCES activity(id) ON DELETE CASCADE,
  kind TEXT NOT NULL DEFAULT 'activity_digest' CHECK (kind IN ('activity_digest', 'direct_notice')),
  recipient_email TEXT,
  subject TEXT,
  payload JSONB,
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  next_attempt_at BIGINT NOT NULL DEFAULT 0,
  last_error TEXT,
  created_at BIGINT NOT NULL CHECK (created_at > 0),
  sent_at BIGINT
);
CREATE INDEX email_outbox_pending_idx ON email_outbox(next_attempt_at, user_id) WHERE sent_at IS NULL AND attempts < 5;
CREATE INDEX email_outbox_activity_idx ON email_outbox(activity_id) WHERE activity_id IS NOT NULL;
CREATE INDEX email_outbox_user_idx ON email_outbox(user_id);

CREATE TABLE email_daily (
  day TEXT PRIMARY KEY,
  count INTEGER NOT NULL DEFAULT 0 CHECK (count >= 0)
);

CREATE TABLE idempotency_keys (
  user_id TEXT NOT NULL,
  scope TEXT NOT NULL,
  idempotency_key TEXT NOT NULL,
  status_code INTEGER NOT NULL,
  response JSONB NOT NULL,
  created_at BIGINT NOT NULL CHECK (created_at > 0),
  expires_at BIGINT NOT NULL,
  PRIMARY KEY (user_id, scope, idempotency_key),
  CHECK (expires_at > created_at)
);
CREATE INDEX idempotency_expires_idx ON idempotency_keys(expires_at);

CREATE TABLE public_links (
  token_hash TEXT PRIMARY KEY,
  kind TEXT NOT NULL CHECK (kind IN ('collection', 'loan', 'pay', 'claim')),
  owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  target_type TEXT NOT NULL,
  target_id TEXT NOT NULL,
  meta JSONB,
  expires_at BIGINT NOT NULL,
  revoked_at BIGINT,
  created_at BIGINT NOT NULL CHECK (created_at > 0),
  last_accessed_at BIGINT
);
CREATE UNIQUE INDEX public_links_target_active_uq ON public_links(owner_id, kind, target_type, target_id) WHERE revoked_at IS NULL AND kind IN ('collection', 'loan', 'claim');
CREATE INDEX public_links_owner_idx ON public_links(owner_id, created_at);
CREATE INDEX public_links_target_idx ON public_links(target_type, target_id);
CREATE INDEX public_links_revoked_idx ON public_links(revoked_at) WHERE revoked_at IS NOT NULL;

-- ---------------------------------------------------------------------------
-- 5. Friends, Loans (Udhaar), Quick Tabs & Pay Claims
-- ---------------------------------------------------------------------------
CREATE TABLE pay_claims (
  id TEXT PRIMARY KEY,
  token_hash TEXT REFERENCES public_links(token_hash) ON DELETE SET NULL,
  from_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  from_name TEXT NOT NULL,
  to_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  friend_key TEXT NOT NULL,
  currency TEXT NOT NULL CHECK (char_length(currency) = 3),
  amount BIGINT NOT NULL CHECK (amount > 0),
  method TEXT NOT NULL DEFAULT 'upi' CHECK (method IN ('cash', 'upi', 'bank', 'other')),
  claim_type TEXT NOT NULL DEFAULT 'pay' CHECK (claim_type IN ('pay', 'chillar_maaf')),
  reference TEXT,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'confirmed', 'rejected')),
  settlement_ids JSONB,
  note TEXT,
  created_at BIGINT NOT NULL CHECK (created_at > 0),
  resolved_at BIGINT,
  resolved_by TEXT REFERENCES users(id) ON DELETE SET NULL
);
CREATE INDEX pay_claims_to_user_idx ON pay_claims(to_user_id, status);
CREATE INDEX pay_claims_token_idx ON pay_claims(token_hash) WHERE token_hash IS NOT NULL;
CREATE INDEX pay_claims_from_user_idx ON pay_claims(from_user_id) WHERE from_user_id IS NOT NULL;
CREATE INDEX pay_claims_resolved_by_idx ON pay_claims(resolved_by) WHERE resolved_by IS NOT NULL;

CREATE TABLE loans (
  id TEXT PRIMARY KEY,
  lender_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  borrower_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  lender_name TEXT NOT NULL,
  borrower_name TEXT NOT NULL,
  lender_email TEXT,
  borrower_email TEXT,
  created_by TEXT NOT NULL REFERENCES users(id),
  currency TEXT NOT NULL CHECK (char_length(currency) = 3),
  principal BIGINT NOT NULL CHECK (principal > 0),
  forgiven_minor BIGINT NOT NULL DEFAULT 0 CHECK (forgiven_minor >= 0),
  tag TEXT,
  note TEXT,
  date TEXT NOT NULL,
  due_date TEXT,
  confirmed_by_counterparty BOOLEAN NOT NULL DEFAULT false,
  status TEXT NOT NULL DEFAULT 'pending_confirm' CHECK (status IN ('pending_confirm', 'active', 'rejected', 'settled', 'forgiven', 'deleted')),
  delete_requested_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  delete_requested_at BIGINT,
  created_at BIGINT NOT NULL CHECK (created_at > 0),
  updated_at BIGINT NOT NULL,
  deleted_at BIGINT,
  CHECK (updated_at >= created_at)
);
CREATE INDEX loans_lender_idx ON loans(lender_user_id);
CREATE INDEX loans_borrower_idx ON loans(borrower_user_id);
CREATE INDEX loans_lender_email_idx ON loans(lender_email);
CREATE INDEX loans_borrower_email_idx ON loans(borrower_email);
CREATE INDEX loans_created_by_idx ON loans(created_by);
CREATE INDEX loans_delete_req_idx ON loans(delete_requested_by) WHERE delete_requested_by IS NOT NULL;
CREATE INDEX loans_active_idx ON loans(deleted_at) WHERE deleted_at IS NULL;

CREATE TABLE loan_repayments (
  id TEXT PRIMARY KEY,
  loan_id TEXT NOT NULL REFERENCES loans(id) ON DELETE CASCADE,
  amount BIGINT NOT NULL CHECK (amount > 0),
  date TEXT NOT NULL,
  method TEXT NOT NULL DEFAULT 'upi' CHECK (method IN ('cash', 'upi', 'bank', 'other')),
  note TEXT,
  entered_by TEXT NOT NULL REFERENCES users(id),
  status TEXT NOT NULL DEFAULT 'confirmed' CHECK (status IN ('pending', 'confirmed', 'rejected', 'cancelled')),
  created_at BIGINT NOT NULL CHECK (created_at > 0),
  resolved_at BIGINT
);
CREATE INDEX loan_repayments_loan_idx ON loan_repayments(loan_id, created_at);
CREATE INDEX loan_repayments_entered_by_idx ON loan_repayments(entered_by);

CREATE TABLE loan_events (
  id TEXT PRIMARY KEY,
  loan_id TEXT NOT NULL REFERENCES loans(id) ON DELETE CASCADE,
  actor_id TEXT NOT NULL REFERENCES users(id),
  type TEXT NOT NULL,
  data JSONB NOT NULL,
  created_at BIGINT NOT NULL CHECK (created_at > 0)
);
CREATE INDEX loan_events_loan_idx ON loan_events(loan_id, created_at);
CREATE INDEX loan_events_actor_idx ON loan_events(actor_id);

CREATE TABLE nudge_logs (
  id TEXT PRIMARY KEY,
  from_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  friend_key TEXT NOT NULL,
  scenario TEXT NOT NULL,
  tone TEXT NOT NULL,
  lang TEXT NOT NULL,
  channel TEXT NOT NULL,
  currency TEXT,
  amount BIGINT CHECK (amount IS NULL OR amount > 0),
  remind_after BIGINT,
  created_at BIGINT NOT NULL CHECK (created_at > 0)
);
CREATE INDEX nudge_logs_user_friend_idx ON nudge_logs(from_user_id, friend_key, created_at);

CREATE TABLE user_contacts (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  email TEXT,
  phone TEXT,
  pinned BOOLEAN NOT NULL DEFAULT false,
  muted BOOLEAN NOT NULL DEFAULT false,
  note TEXT,
  last_nudged_at BIGINT,
  nudge_count INTEGER NOT NULL DEFAULT 0 CHECK (nudge_count >= 0),
  deleted_at BIGINT,
  created_at BIGINT NOT NULL CHECK (created_at > 0)
);
CREATE INDEX user_contacts_user_idx ON user_contacts(user_id);

CREATE TABLE friend_links (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  friend_key TEXT NOT NULL,
  pinned BOOLEAN NOT NULL DEFAULT false,
  muted BOOLEAN NOT NULL DEFAULT false,
  note TEXT,
  last_nudged_at BIGINT,
  nudge_count INTEGER NOT NULL DEFAULT 0 CHECK (nudge_count >= 0),
  baari_dismissed_until BIGINT,
  auto_remind_every_days INTEGER CHECK (auto_remind_every_days IS NULL OR auto_remind_every_days > 0),
  auto_remind_max INTEGER NOT NULL DEFAULT 3 CHECK (auto_remind_max > 0),
  auto_remind_sent INTEGER NOT NULL DEFAULT 0 CHECK (auto_remind_sent >= 0),
  next_remind_at BIGINT,
  created_at BIGINT NOT NULL CHECK (created_at > 0),
  updated_at BIGINT NOT NULL,
  deleted_at BIGINT,
  CHECK (updated_at >= created_at)
);
CREATE UNIQUE INDEX friend_links_owner_key_uq ON friend_links(owner_id, friend_key);
CREATE INDEX friend_links_owner_pin_idx ON friend_links(owner_id, pinned);

CREATE TABLE friend_activity (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  friend_key TEXT NOT NULL,
  type TEXT NOT NULL,
  ref_type TEXT,
  ref_id TEXT,
  trip_id TEXT REFERENCES trips(id) ON DELETE SET NULL,
  currency TEXT,
  amount_minor BIGINT,
  summary TEXT NOT NULL,
  meta JSONB,
  created_at BIGINT NOT NULL CHECK (created_at > 0),
  deleted_at BIGINT
);
CREATE INDEX friend_activity_owner_friend_idx ON friend_activity(owner_id, friend_key, created_at);
CREATE INDEX friend_activity_trip_idx ON friend_activity(trip_id) WHERE trip_id IS NOT NULL;

CREATE TABLE quick_tabs (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  direction TEXT NOT NULL CHECK (direction IN ('i_paid', 'they_paid')),
  category TEXT NOT NULL DEFAULT 'chai' CHECK (category IN ('chai', 'food', 'auto', 'snacks', 'other')),
  currency TEXT NOT NULL DEFAULT 'INR' CHECK (char_length(currency) = 3),
  note TEXT,
  total_minor BIGINT NOT NULL CHECK (total_minor > 0),
  source TEXT NOT NULL DEFAULT 'sheet' CHECK (source IN ('sheet', 'friend_detail', 'repeat', 'people', 'legacy')),
  idempotency_key TEXT NOT NULL,
  created_at BIGINT NOT NULL CHECK (created_at > 0),
  updated_at BIGINT NOT NULL,
  deleted_at BIGINT,
  CHECK (updated_at >= created_at)
);
CREATE INDEX quick_tabs_owner_created_idx ON quick_tabs(owner_id, created_at DESC);
CREATE UNIQUE INDEX quick_tabs_owner_idem_uq ON quick_tabs(owner_id, idempotency_key);

CREATE TABLE quick_tab_entries (
  id TEXT PRIMARY KEY,
  quick_tab_id TEXT NOT NULL REFERENCES quick_tabs(id) ON DELETE CASCADE,
  owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  friend_id TEXT NOT NULL,
  counterparty_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  contact_id TEXT REFERENCES user_contacts(id) ON DELETE SET NULL,
  friend_name_snapshot TEXT NOT NULL,
  amount_minor BIGINT NOT NULL CHECK (amount_minor > 0),
  ledger_entry_id TEXT NOT NULL REFERENCES loans(id) ON DELETE CASCADE,
  dispute_status TEXT NOT NULL DEFAULT 'none' CHECK (dispute_status IN ('none', 'disputed', 'resolved')),
  dispute_reason TEXT,
  disputed_at BIGINT,
  deleted_at BIGINT,
  created_at BIGINT NOT NULL CHECK (created_at > 0)
);
CREATE INDEX quick_tab_entries_friend_idx ON quick_tab_entries(friend_id, created_at DESC);
CREATE INDEX quick_tab_entries_tab_idx ON quick_tab_entries(quick_tab_id);
CREATE INDEX quick_tab_entries_ledger_idx ON quick_tab_entries(ledger_entry_id);
CREATE INDEX quick_tab_entries_owner_idx ON quick_tab_entries(owner_id);
CREATE INDEX quick_tab_entries_counterparty_idx ON quick_tab_entries(counterparty_user_id) WHERE counterparty_user_id IS NOT NULL;
CREATE INDEX quick_tab_entries_contact_idx ON quick_tab_entries(contact_id) WHERE contact_id IS NOT NULL;

-- ---------------------------------------------------------------------------
-- 6. Collections (Unified Money Pots)
-- ---------------------------------------------------------------------------
CREATE TABLE collections (
  id TEXT PRIMARY KEY,
  trip_id TEXT REFERENCES trips(id) ON DELETE SET NULL,
  owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  description TEXT,
  occasion TEXT NOT NULL DEFAULT 'other',
  emoji TEXT NOT NULL DEFAULT '🎯',
  surprise BOOLEAN NOT NULL DEFAULT false,
  mode TEXT NOT NULL DEFAULT 'per_head' CHECK (mode IN ('open', 'per_head', 'target')),
  currency TEXT NOT NULL CHECK (char_length(currency) = 3),
  target_amount BIGINT CHECK (target_amount IS NULL OR target_amount > 0),
  per_head_amount BIGINT CHECK (per_head_amount IS NULL OR per_head_amount > 0),
  start_date TEXT,
  deadline TEXT,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
  created_at BIGINT NOT NULL CHECK (created_at > 0),
  closed_at BIGINT,
  reopen_until BIGINT,
  deleted_at BIGINT,
  CHECK (start_date IS NULL OR deadline IS NULL OR deadline >= start_date)
);
CREATE INDEX collections_owner_idx ON collections(owner_id, created_at);
CREATE INDEX collections_trip_idx ON collections(trip_id);

CREATE TABLE collection_members (
  id TEXT PRIMARY KEY,
  collection_id TEXT NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL DEFAULT 'treasurer' CHECK (role IN ('organiser', 'treasurer')),
  created_at BIGINT NOT NULL CHECK (created_at > 0)
);
CREATE UNIQUE INDEX col_members_col_user_uq ON collection_members(collection_id, user_id);
CREATE INDEX col_members_col_idx ON collection_members(collection_id, user_id);
CREATE INDEX col_members_user_idx ON collection_members(user_id);

CREATE TABLE collection_invitees (
  id TEXT PRIMARY KEY,
  collection_id TEXT NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  phone TEXT,
  email TEXT,
  user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'invited' CHECK (status IN ('invited', 'pledged', 'paid')),
  pledge_date TEXT,
  last_reminded_at BIGINT,
  reminder_count INTEGER NOT NULL DEFAULT 0 CHECK (reminder_count >= 0),
  created_at BIGINT NOT NULL CHECK (created_at > 0)
);
CREATE INDEX col_invitees_col_idx ON collection_invitees(collection_id, created_at);
CREATE INDEX col_invitees_user_idx ON collection_invitees(user_id);

CREATE TABLE collection_contributions (
  id TEXT PRIMARY KEY,
  collection_id TEXT NOT NULL REFERENCES collections(id) ON DELETE CASCADE,
  contributor_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  contributor_name TEXT NOT NULL,
  amount BIGINT NOT NULL CHECK (amount > 0),
  method TEXT NOT NULL DEFAULT 'upi' CHECK (method IN ('cash', 'upi', 'bank', 'other')),
  reference TEXT,
  note TEXT,
  receipt_key TEXT REFERENCES receipt_blobs(key) ON DELETE SET NULL,
  invitee_id TEXT REFERENCES collection_invitees(id) ON DELETE SET NULL,
  entry_kind TEXT NOT NULL DEFAULT 'contribution' CHECK (entry_kind IN ('contribution', 'spend', 'refund', 'carryover')),
  is_spend BOOLEAN NOT NULL DEFAULT false,
  status TEXT NOT NULL DEFAULT 'confirmed' CHECK (status IN ('confirmed', 'pending', 'rejected')),
  created_at BIGINT NOT NULL CHECK (created_at > 0),
  resolved_at BIGINT,
  deleted_at BIGINT
);
CREATE INDEX collection_contribs_col_idx ON collection_contributions(collection_id, created_at);
CREATE INDEX col_contrib_user_idx ON collection_contributions(contributor_user_id);
CREATE INDEX col_contrib_receipt_idx ON collection_contributions(receipt_key) WHERE receipt_key IS NOT NULL;
CREATE INDEX col_contrib_invitee_idx ON collection_contributions(invitee_id) WHERE invitee_id IS NOT NULL;
