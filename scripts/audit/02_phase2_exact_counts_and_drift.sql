-- Phase 2 & 8: Exact Row Counts, Unindexed FKs, Orphans, Unclaimed Seats, Collections/PublicLinks Drift, Idempotency & Outbox Health (READ ONLY)

-- 2A. Exact row counts & timestamp bounds across ALL 35 live tables
SELECT '_hisab_schema_meta' AS table_name, COUNT(*) AS exact_rows, MIN(updated_at) AS min_ts, MAX(updated_at) AS max_ts FROM _hisab_schema_meta
UNION ALL SELECT 'activity', COUNT(*), MIN(created_at), MAX(created_at) FROM activity
UNION ALL SELECT 'collection_contributions', COUNT(*), MIN(created_at), MAX(created_at) FROM collection_contributions
UNION ALL SELECT 'collection_invitees', COUNT(*), MIN(created_at), MAX(created_at) FROM collection_invitees
UNION ALL SELECT 'collection_members', COUNT(*), MIN(created_at), MAX(created_at) FROM collection_members
UNION ALL SELECT 'collections', COUNT(*), MIN(created_at), MAX(created_at) FROM collections
UNION ALL SELECT 'dish_claim_sessions', COUNT(*), MIN(created_at), MAX(created_at) FROM dish_claim_sessions
UNION ALL SELECT 'email_daily', COUNT(*), NULL::bigint, NULL::bigint FROM email_daily
UNION ALL SELECT 'email_otps', COUNT(*), MIN(sent_at), MAX(sent_at) FROM email_otps
UNION ALL SELECT 'email_outbox', COUNT(*), MIN(created_at), MAX(created_at) FROM email_outbox
UNION ALL SELECT 'expense_comments', COUNT(*), MIN(created_at), MAX(created_at) FROM expense_comments
UNION ALL SELECT 'expense_shares', COUNT(*), NULL::bigint, NULL::bigint FROM expense_shares
UNION ALL SELECT 'expenses', COUNT(*), MIN(created_at), MAX(created_at) FROM expenses
UNION ALL SELECT 'friend_activity', COUNT(*), MIN(created_at), MAX(created_at) FROM friend_activity
UNION ALL SELECT 'friend_links', COUNT(*), MIN(created_at), MAX(created_at) FROM friend_links
UNION ALL SELECT 'idempotency_keys', COUNT(*), MIN(created_at), MAX(created_at) FROM idempotency_keys
UNION ALL SELECT 'itinerary_items', COUNT(*), MIN(created_at), MAX(created_at) FROM itinerary_items
UNION ALL SELECT 'kitty_contributions', COUNT(*), MIN(created_at), MAX(created_at) FROM kitty_contributions
UNION ALL SELECT 'loan_events', COUNT(*), MIN(created_at), MAX(created_at) FROM loan_events
UNION ALL SELECT 'loan_repayments', COUNT(*), MIN(created_at), MAX(created_at) FROM loan_repayments
UNION ALL SELECT 'loans', COUNT(*), MIN(created_at), MAX(created_at) FROM loans
UNION ALL SELECT 'nudge_logs', COUNT(*), MIN(created_at), MAX(created_at) FROM nudge_logs
UNION ALL SELECT 'pay_claims', COUNT(*), MIN(created_at), MAX(created_at) FROM pay_claims
UNION ALL SELECT 'public_links', COUNT(*), MIN(created_at), MAX(created_at) FROM public_links
UNION ALL SELECT 'quick_tab_entries', COUNT(*), MIN(created_at), MAX(created_at) FROM quick_tab_entries
UNION ALL SELECT 'quick_tabs', COUNT(*), MIN(created_at), MAX(created_at) FROM quick_tabs
UNION ALL SELECT 'receipt_blobs', COUNT(*), MIN(created_at), MAX(created_at) FROM receipt_blobs
UNION ALL SELECT 'recurring_bills', COUNT(*), MIN(created_at), MAX(created_at) FROM recurring_bills
UNION ALL SELECT 'sessions', COUNT(*), MIN(created_at), MAX(created_at) FROM sessions
UNION ALL SELECT 'settlements', COUNT(*), MIN(created_at), MAX(created_at) FROM settlements
UNION ALL SELECT 'trip_members', COUNT(*), MIN(created_at), MAX(created_at) FROM trip_members
UNION ALL SELECT 'trips', COUNT(*), MIN(created_at), MAX(created_at) FROM trips
UNION ALL SELECT 'turn_trackers', COUNT(*), MIN(created_at), MAX(created_at) FROM turn_trackers
UNION ALL SELECT 'user_contacts', COUNT(*), MIN(created_at), MAX(created_at) FROM user_contacts
UNION ALL SELECT 'users', COUNT(*), MIN(created_at), MAX(created_at) FROM users
ORDER BY table_name;

-- 2B. Unclaimed / non-user trip_members & soft-deleted orphan exposure
SELECT
  COUNT(*) AS total_trip_members,
  COUNT(*) FILTER (WHERE user_id IS NOT NULL) AS claimed_members,
  COUNT(*) FILTER (WHERE user_id IS NULL) AS unclaimed_members
FROM trip_members;

SELECT
  tm.id, tm.trip_id, tm.name,
  CASE WHEN tm.email IS NULL THEN NULL ELSE regexp_replace(tm.email, '(^.).*(@.*$)', '\1***\2') END AS masked_email,
  (tm.user_id IS NOT NULL) AS is_claimed,
  EXISTS (SELECT 1 FROM users u WHERE LOWER(u.email) = LOWER(tm.email)) AS registered_user_matches_email
FROM trip_members tm
ORDER BY tm.created_at;

-- 2C. Unindexed Foreign Key columns (PostgreSQL catalog check)
SELECT
  conrelid::regclass::text AS table_name,
  conname AS fk_name,
  a.attname AS fk_column,
  confrelid::regclass::text AS referenced_table,
  CASE confdeltype WHEN 'a' THEN 'NO ACTION' WHEN 'c' THEN 'CASCADE' WHEN 'n' THEN 'SET NULL' WHEN 'r' THEN 'RESTRICT' ELSE confdeltype::text END AS on_delete
FROM pg_constraint c
JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY(c.conkey)
WHERE c.contype = 'f'
  AND NOT EXISTS (
    SELECT 1
    FROM pg_index i
    WHERE i.indrelid = c.conrelid
      AND i.indisvalid
      AND a.attnum = i.indkey[0]
  )
ORDER BY table_name, fk_column;

-- 2D. idempotency_keys, email_outbox, activity, quick_tabs, quick_tab_entries, itinerary_items, nudge_logs
SELECT
  scope,
  COUNT(*) AS cnt,
  SUM(pg_column_size(response)) AS response_bytes,
  MIN(created_at) AS oldest_ts,
  MAX(created_at) AS newest_ts
FROM idempotency_keys
GROUP BY scope
ORDER BY cnt DESC;

SELECT
  eo.id,
  eo.user_id,
  eo.activity_id,
  a.type AS activity_type,
  eo.created_at,
  eo.sent_at
FROM email_outbox eo
LEFT JOIN activity a ON a.id = eo.activity_id
ORDER BY eo.created_at;

SELECT type, COUNT(*) AS cnt, MIN(created_at) AS oldest, MAX(created_at) AS newest
FROM activity
GROUP BY type
ORDER BY cnt DESC;

SELECT id, loan_id, actor_id, type, created_at
FROM loan_events
ORDER BY created_at;

SELECT id, owner_id, direction, category, currency, total_minor, source, created_at, deleted_at
FROM quick_tabs;

SELECT id, quick_tab_id, owner_id, friend_id, counterparty_user_id, friend_name_snapshot, amount_minor, ledger_entry_id, dispute_status, created_at, deleted_at
FROM quick_tab_entries;

-- 2E. Soft-delete cascade holes: child rows pointing to soft-deleted parents
SELECT 'expenses_in_deleted_trips' AS check_name, COUNT(*) AS cnt
FROM expenses e JOIN trips t ON t.id = e.trip_id
WHERE t.deleted_at IS NOT NULL AND e.deleted_at IS NULL
UNION ALL
SELECT 'settlements_in_deleted_trips', COUNT(*)
FROM settlements s JOIN trips t ON t.id = s.trip_id
WHERE t.deleted_at IS NOT NULL AND s.deleted_at IS NULL
UNION ALL
SELECT 'repayments_on_deleted_loans', COUNT(*)
FROM loan_repayments lr JOIN loans l ON l.id = lr.loan_id
WHERE l.deleted_at IS NOT NULL
UNION ALL
SELECT 'contribs_in_deleted_collections', COUNT(*)
FROM collection_contributions cc JOIN collections c ON c.id = cc.collection_id
WHERE c.deleted_at IS NOT NULL AND cc.deleted_at IS NULL
UNION ALL
SELECT 'quick_tab_entries_for_deleted_loans', COUNT(*)
FROM quick_tab_entries qte JOIN loans l ON l.id = qte.ledger_entry_id
WHERE l.deleted_at IS NOT NULL AND qte.deleted_at IS NULL;

-- 2F. Optional / polymorphic columns without FK constraints pointing to users or targets
SELECT 'pay_claims_bad_from_user' AS check_name, COUNT(*) AS cnt
FROM pay_claims pc WHERE pc.from_user_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM users u WHERE u.id = pc.from_user_id)
UNION ALL
SELECT 'collection_contribs_bad_user', COUNT(*)
FROM collection_contributions cc WHERE cc.contributor_user_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM users u WHERE u.id = cc.contributor_user_id)
UNION ALL
SELECT 'collection_contribs_bad_invitee', COUNT(*)
FROM collection_contributions cc WHERE cc.invitee_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM collection_invitees ci WHERE ci.id = cc.invitee_id)
UNION ALL
SELECT 'collection_invitees_bad_user', COUNT(*)
FROM collection_invitees ci WHERE ci.user_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM users u WHERE u.id = ci.user_id)
UNION ALL
SELECT 'quick_tab_entries_bad_counterparty', COUNT(*)
FROM quick_tab_entries qte WHERE qte.counterparty_user_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM users u WHERE u.id = qte.counterparty_user_id)
UNION ALL
SELECT 'idempotency_keys_bad_user', COUNT(*)
FROM idempotency_keys ik WHERE ik.user_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM users u WHERE u.id = ik.user_id);
