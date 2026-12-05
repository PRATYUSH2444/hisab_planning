-- Phase 3: Money & Unit Audit (READ ONLY, zero raw PII)

-- 3A. Trace "Prabhat Kumar" ₹500 = 50000 across collections, collection_contributions, and public_links
SELECT
  cc.id AS contribution_id,
  cc.collection_id,
  c.title AS collection_title,
  c.mode AS collection_mode,
  c.currency AS collection_currency,
  c.per_head_amount AS collection_per_head_minor,
  c.target_amount AS collection_target_minor,
  cc.contributor_user_id,
  cc.contributor_name,
  cc.amount AS contribution_amount_minor,
  cc.method,
  cc.is_spend,
  cc.status,
  cc.receipt_key,
  cc.invitee_id,
  cc.created_at,
  cc.resolved_at,
  cc.deleted_at
FROM collection_contributions cc
JOIN collections c ON c.id = cc.collection_id
WHERE cc.contributor_name ILIKE '%prabhat%'
   OR cc.amount = 50000;

-- 3B. Expenses & Shares exact minor-unit values (explaining 1600000, 360000, 240000, 573800, 400000, etc.)
SELECT
  e.id AS expense_id,
  t.name AS trip_name,
  e.description,
  e.currency,
  e.amount AS expense_amount_minor,
  e.split_mode,
  e.from_kitty,
  e.date,
  e.deleted_at,
  COUNT(es.member_id) AS share_rows,
  COALESCE(SUM(es.paid), 0) AS sum_paid_minor,
  COALESCE(SUM(es.owed), 0) AS sum_owed_minor
FROM expenses e
JOIN trips t ON t.id = e.trip_id
LEFT JOIN expense_shares es ON es.expense_id = e.id
GROUP BY e.id, t.name, e.description, e.currency, e.amount, e.split_mode, e.from_kitty, e.date, e.deleted_at
ORDER BY e.created_at;

-- 3C. Currency code audit & minor-unit checks across every table with currency
SELECT tbl, currency, cnt, min_amt, max_amt
FROM (
  SELECT 'trips' AS tbl, currency, COUNT(*) AS cnt, MIN(budget_minor) AS min_amt, MAX(budget_minor) AS max_amt FROM trips GROUP BY currency
  UNION ALL
  SELECT 'expenses', currency, COUNT(*), MIN(amount), MAX(amount) FROM expenses GROUP BY currency
  UNION ALL
  SELECT 'settlements', currency, COUNT(*), MIN(amount), MAX(amount) FROM settlements GROUP BY currency
  UNION ALL
  SELECT 'loans', currency, COUNT(*), MIN(principal), MAX(principal) FROM loans GROUP BY currency
  UNION ALL
  SELECT 'collections', currency, COUNT(*), MIN(COALESCE(per_head_amount, target_amount, 0)), MAX(COALESCE(per_head_amount, target_amount, 0)) FROM collections GROUP BY currency
  UNION ALL
  SELECT 'pay_claims', currency, COUNT(*), MIN(amount), MAX(amount) FROM pay_claims GROUP BY currency
  UNION ALL
  SELECT 'quick_tabs', currency, COUNT(*), MIN(total_minor), MAX(total_minor) FROM quick_tabs GROUP BY currency
  UNION ALL
  SELECT 'recurring_bills', currency, COUNT(*), MIN(amount), MAX(amount) FROM recurring_bills GROUP BY currency
  UNION ALL
  SELECT 'kitty_contributions', currency, COUNT(*), MIN(amount), MAX(amount) FROM kitty_contributions GROUP BY currency
  UNION ALL
  SELECT 'dish_claim_sessions', currency, COUNT(*), MIN(tax_minor + tip_minor), MAX(tax_minor + tip_minor) FROM dish_claim_sessions GROUP BY currency
) s
ORDER BY tbl, currency;

-- 3D. Check impossible / outlier money values (<= 0 or > 1e10 minor) across money tables
SELECT 'expenses_non_pos' AS check_name, COUNT(*) AS bad_count FROM expenses WHERE amount <= 0 OR amount > 100000000000
UNION ALL SELECT 'expense_shares_neg', COUNT(*) FROM expense_shares WHERE paid < 0 OR owed < 0
UNION ALL SELECT 'settlements_non_pos', COUNT(*) FROM settlements WHERE amount <= 0 OR amount > 100000000000
UNION ALL SELECT 'loans_non_pos', COUNT(*) FROM loans WHERE principal <= 0 OR forgiven_minor < 0 OR forgiven_minor > principal
UNION ALL SELECT 'loan_repayments_non_pos', COUNT(*) FROM loan_repayments WHERE amount <= 0
UNION ALL SELECT 'collection_contribs_non_pos', COUNT(*) FROM collection_contributions WHERE amount <= 0
UNION ALL SELECT 'collections_non_pos_amounts', COUNT(*) FROM collections WHERE (target_amount IS NOT NULL AND target_amount <= 0) OR (per_head_amount IS NOT NULL AND per_head_amount <= 0)
UNION ALL SELECT 'quick_tabs_non_pos', COUNT(*) FROM quick_tabs WHERE total_minor <= 0
UNION ALL SELECT 'quick_tab_entries_non_pos', COUNT(*) FROM quick_tab_entries WHERE amount_minor <= 0;
