-- Phase 4: Integrity & Invariants Audit (READ ONLY, zero raw PII)

-- 4A. Expense shares sum invariant: paid_sum = amount AND owed_sum = amount
SELECT
  e.id AS expense_id,
  e.description,
  e.amount,
  COALESCE(SUM(es.paid), 0) AS paid_sum,
  COALESCE(SUM(es.owed), 0) AS owed_sum,
  (e.amount - COALESCE(SUM(es.paid), 0)) AS paid_diff,
  (e.amount - COALESCE(SUM(es.owed), 0)) AS owed_diff
FROM expenses e
LEFT JOIN expense_shares es ON es.expense_id = e.id
GROUP BY e.id, e.description, e.amount
HAVING COALESCE(SUM(es.paid), 0) <> e.amount
    OR COALESCE(SUM(es.owed), 0) <> e.amount;

-- 4B. Per-trip, per-currency net balance invariant (active rows sum(paid - owed) MUST = 0)
SELECT
  t.id AS trip_id,
  t.name AS trip_name,
  e.currency,
  COUNT(DISTINCT e.id) AS active_expenses,
  COALESCE(SUM(es.paid - es.owed), 0) AS net_sum_minor
FROM trips t
JOIN expenses e ON e.trip_id = t.id AND e.deleted_at IS NULL
JOIN expense_shares es ON es.expense_id = e.id
GROUP BY t.id, t.name, e.currency
ORDER BY t.name, e.currency;

-- 4C. Settlement validity & cross-currency check
SELECT
  s.id AS settlement_id,
  t.name AS trip_name,
  s.currency AS settlement_currency,
  t.currency AS trip_currency,
  s.amount,
  s.from_member,
  s.to_member,
  (fm.id IS NULL OR fm.trip_id <> s.trip_id) AS bad_from_member,
  (tm.id IS NULL OR tm.trip_id <> s.trip_id) AS bad_to_member,
  s.deleted_at
FROM settlements s
JOIN trips t ON t.id = s.trip_id
LEFT JOIN trip_members fm ON fm.id = s.from_member
LEFT JOIN trip_members tm ON tm.id = s.to_member;

-- 4D. Loans, loan_repayments & quick_tabs consistency
SELECT
  l.id AS loan_id,
  l.status,
  l.confirmed_by_counterparty,
  l.tag,
  l.currency,
  l.principal,
  l.forgiven_minor,
  COALESCE(SUM(CASE WHEN lr.status = 'confirmed' THEN lr.amount ELSE 0 END), 0) AS repaid_confirmed,
  COALESCE(SUM(CASE WHEN lr.status = 'pending' THEN lr.amount ELSE 0 END), 0) AS repaid_pending,
  l.deleted_at,
  l.created_at,
  l.updated_at
FROM loans l
LEFT JOIN loan_repayments lr ON lr.loan_id = l.id
GROUP BY l.id;

SELECT
  qt.id AS quick_tab_id,
  qt.direction,
  qt.category,
  qt.currency,
  qt.total_minor,
  COALESCE(SUM(CASE WHEN qte.deleted_at IS NULL THEN qte.amount_minor ELSE 0 END), 0) AS entries_sum_minor,
  qt.deleted_at AS tab_deleted_at,
  COUNT(qte.id) AS entry_count
FROM quick_tabs qt
LEFT JOIN quick_tab_entries qte ON qte.quick_tab_id = qt.id
GROUP BY qt.id;

-- 4E. Orphaned soft references (columns without DB FK constraints)
SELECT 'collections_orphan_trip' AS check_name, COUNT(*) AS cnt
FROM collections c LEFT JOIN trips t ON t.id = c.trip_id WHERE c.trip_id IS NOT NULL AND t.id IS NULL
UNION ALL
SELECT 'collection_contribs_orphan_user', COUNT(*)
FROM collection_contributions cc LEFT JOIN users u ON u.id = cc.contributor_user_id WHERE cc.contributor_user_id IS NOT NULL AND u.id IS NULL
UNION ALL
SELECT 'collection_contribs_orphan_invitee', COUNT(*)
FROM collection_contributions cc LEFT JOIN collection_invitees ci ON ci.id = cc.invitee_id WHERE cc.invitee_id IS NOT NULL AND ci.id IS NULL
UNION ALL
SELECT 'expenses_orphan_receipt', COUNT(*)
FROM expenses e LEFT JOIN receipt_blobs rb ON rb.key = e.receipt_key WHERE e.receipt_key IS NOT NULL AND rb.key IS NULL
UNION ALL
SELECT 'users_orphan_payment_qr', COUNT(*)
FROM users u LEFT JOIN receipt_blobs rb ON rb.key = u.payment_qr_key WHERE u.payment_qr_key IS NOT NULL AND rb.key IS NULL
UNION ALL
SELECT 'collection_contribs_orphan_receipt', COUNT(*)
FROM collection_contributions cc LEFT JOIN receipt_blobs rb ON rb.key = cc.receipt_key WHERE cc.receipt_key IS NOT NULL AND rb.key IS NULL
UNION ALL
SELECT 'public_links_missing_collection', COUNT(*)
FROM public_links pl LEFT JOIN collections c ON c.id = pl.target_id WHERE pl.target_type = 'collection' AND c.id IS NULL
UNION ALL
SELECT 'public_links_missing_loan', COUNT(*)
FROM public_links pl LEFT JOIN loans l ON l.id = pl.target_id WHERE pl.target_type = 'loan' AND l.id IS NULL
UNION ALL
SELECT 'email_outbox_pending', COUNT(*) FROM email_outbox WHERE sent_at IS NULL
UNION ALL
SELECT 'sessions_expired', COUNT(*) FROM sessions WHERE expires_at < (EXTRACT(EPOCH FROM now()) * 1000)::bigint
UNION ALL
SELECT 'public_links_expired_or_revoked', COUNT(*) FROM public_links WHERE revoked_at IS NOT NULL OR expires_at < (EXTRACT(EPOCH FROM now()) * 1000)::bigint
UNION ALL
SELECT 'public_links_active_unrevoked', COUNT(*) FROM public_links WHERE revoked_at IS NULL AND expires_at >= (EXTRACT(EPOCH FROM now()) * 1000)::bigint;

-- 4F. Timestamps sanity (created_at > updated_at, timestamps compared to now())
SELECT 'expenses_created_gt_updated' AS check_name, COUNT(*) AS cnt FROM expenses WHERE created_at > updated_at
UNION ALL SELECT 'loans_created_gt_updated', COUNT(*) FROM loans WHERE created_at > updated_at
UNION ALL SELECT 'quick_tabs_created_gt_updated', COUNT(*) FROM quick_tabs WHERE created_at > updated_at
UNION ALL SELECT 'friend_links_created_gt_updated', COUNT(*) FROM friend_links WHERE created_at > updated_at;

-- 4G. Unclaimed seats vs linked users & duplicate member identities
SELECT
  COUNT(*) AS total_trip_members,
  COUNT(*) FILTER (WHERE user_id IS NULL) AS unclaimed_seats,
  COUNT(*) FILTER (WHERE user_id IS NOT NULL) AS claimed_members,
  COUNT(*) FILTER (WHERE email IS NOT NULL) AS members_with_email
FROM trip_members;

-- 4H. Activity vs Expenses/Settlements alignment
SELECT
  a.trip_id,
  a.type,
  COUNT(*) AS cnt
FROM activity a
GROUP BY a.trip_id, a.type
ORDER BY a.trip_id, a.type;
