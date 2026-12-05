-- Phase 5: Real vs Fake / Demo / Test Data Classification (READ ONLY, masked PII)

-- 5A. Users classified cleanly (email masked)
SELECT
  u.id,
  u.name,
  regexp_replace(u.email, '(^.).*(@.*$)', '\1***\2') AS masked_email,
  (u.google_sub IS NOT NULL) AS has_google,
  (u.password_hash IS NOT NULL) AS has_password,
  (u.upi_id IS NOT NULL) AS has_upi,
  u.currency,
  u.created_at,
  CASE
    WHEN u.email = 'demo@hisab.app' THEN 'SEEDED_DEMO'
    WHEN u.email ILIKE '%@test.%' OR u.email ILIKE 'verify%' OR u.email ILIKE 'neon%' OR u.name ILIKE '%test%' OR u.name ILIKE '%verify%' THEN 'PROBABLE_TEST'
    ELSE 'REAL_OR_PRODUCTION'
  END AS classification
FROM users u
ORDER BY u.created_at;

-- 5B. Trips classified by creator & content
SELECT
  t.id,
  t.name,
  t.type,
  t.destination,
  t.currency,
  t.budget_minor,
  regexp_replace(u.email, '(^.).*(@.*$)', '\1***\2') AS creator_masked_email,
  t.created_at,
  t.deleted_at,
  (SELECT COUNT(*) FROM trip_members tm WHERE tm.trip_id = t.id) AS member_cnt,
  (SELECT COUNT(*) FROM expenses e WHERE e.trip_id = t.id AND e.deleted_at IS NULL) AS active_exp_cnt,
  CASE
    WHEN u.email = 'demo@hisab.app' THEN 'SEEDED_DEMO'
    WHEN t.name ILIKE '%test%' OR t.name ILIKE '%verify%' OR t.deleted_at IS NOT NULL THEN 'TEST_OR_DELETED'
    ELSE 'REAL_OR_PRODUCTION'
  END AS classification
FROM trips t
JOIN users u ON u.id = t.created_by
ORDER BY t.created_at;

-- 5C. Loans classification
SELECT
  l.id,
  l.lender_name,
  l.borrower_name,
  l.currency,
  l.principal,
  l.note,
  l.tag,
  l.status,
  l.deleted_at,
  regexp_replace(u.email, '(^.).*(@.*$)', '\1***\2') AS creator_masked_email,
  CASE
    WHEN u.email = 'demo@hisab.app' THEN 'SEEDED_DEMO'
    WHEN l.deleted_at IS NOT NULL THEN 'SOFT_DELETED_TEST_OR_UNDO'
    ELSE 'REAL_OR_PRODUCTION'
  END AS classification
FROM loans l
JOIN users u ON u.id = l.created_by
ORDER BY l.created_at;

-- 5D. Exact row counts across ALL 35 live tables (UNION ALL, zero XML nulls)
SELECT '_hisab_schema_meta' AS table_name, COUNT(*) AS exact_rows FROM _hisab_schema_meta
UNION ALL SELECT 'activity', COUNT(*) FROM activity
UNION ALL SELECT 'collection_contributions', COUNT(*) FROM collection_contributions
UNION ALL SELECT 'collection_invitees', COUNT(*) FROM collection_invitees
UNION ALL SELECT 'collection_members', COUNT(*) FROM collection_members
UNION ALL SELECT 'collections', COUNT(*) FROM collections
UNION ALL SELECT 'dish_claim_sessions', COUNT(*) FROM dish_claim_sessions
UNION ALL SELECT 'email_daily', COUNT(*) FROM email_daily
UNION ALL SELECT 'email_otps', COUNT(*) FROM email_otps
UNION ALL SELECT 'email_outbox', COUNT(*) FROM email_outbox
UNION ALL SELECT 'expense_comments', COUNT(*) FROM expense_comments
UNION ALL SELECT 'expense_shares', COUNT(*) FROM expense_shares
UNION ALL SELECT 'expenses', COUNT(*) FROM expenses
UNION ALL SELECT 'friend_activity', COUNT(*) FROM friend_activity
UNION ALL SELECT 'friend_links', COUNT(*) FROM friend_links
UNION ALL SELECT 'idempotency_keys', COUNT(*) FROM idempotency_keys
UNION ALL SELECT 'itinerary_items', COUNT(*) FROM itinerary_items
UNION ALL SELECT 'kitty_contributions', COUNT(*) FROM kitty_contributions
UNION ALL SELECT 'loan_events', COUNT(*) FROM loan_events
UNION ALL SELECT 'loan_repayments', COUNT(*) FROM loan_repayments
UNION ALL SELECT 'loans', COUNT(*) FROM loans
UNION ALL SELECT 'nudge_logs', COUNT(*) FROM nudge_logs
UNION ALL SELECT 'pay_claims', COUNT(*) FROM pay_claims
UNION ALL SELECT 'public_links', COUNT(*) FROM public_links
UNION ALL SELECT 'quick_tab_entries', COUNT(*) FROM quick_tab_entries
UNION ALL SELECT 'quick_tabs', COUNT(*) FROM quick_tabs
UNION ALL SELECT 'receipt_blobs', COUNT(*) FROM receipt_blobs
UNION ALL SELECT 'recurring_bills', COUNT(*) FROM recurring_bills
UNION ALL SELECT 'sessions', COUNT(*) FROM sessions
UNION ALL SELECT 'settlements', COUNT(*) FROM settlements
UNION ALL SELECT 'trip_members', COUNT(*) FROM trip_members
UNION ALL SELECT 'trips', COUNT(*) FROM trips
UNION ALL SELECT 'turn_trackers', COUNT(*) FROM turn_trackers
UNION ALL SELECT 'user_contacts', COUNT(*) FROM user_contacts
UNION ALL SELECT 'users', COUNT(*) FROM users
ORDER BY exact_rows DESC, table_name;
