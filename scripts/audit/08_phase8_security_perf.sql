-- Phase 8 & Phase 2 Metadata: Min/Max Timestamps, Security & Retention (READ ONLY, masked PII)

-- 8A. Oldest / newest created_at & null counts across tables
SELECT tbl, min_ts, max_ts FROM (
  SELECT 'users' AS tbl, MIN(created_at) AS min_ts, MAX(created_at) AS max_ts FROM users
  UNION ALL SELECT 'sessions', MIN(created_at), MAX(created_at) FROM sessions
  UNION ALL SELECT 'trips', MIN(created_at), MAX(created_at) FROM trips
  UNION ALL SELECT 'trip_members', MIN(created_at), MAX(created_at) FROM trip_members
  UNION ALL SELECT 'expenses', MIN(created_at), MAX(created_at) FROM expenses
  UNION ALL SELECT 'settlements', MIN(created_at), MAX(created_at) FROM settlements
  UNION ALL SELECT 'activity', MIN(created_at), MAX(created_at) FROM activity
  UNION ALL SELECT 'itinerary_items', MIN(created_at), MAX(created_at) FROM itinerary_items
  UNION ALL SELECT 'email_outbox', MIN(created_at), MAX(created_at) FROM email_outbox
  UNION ALL SELECT 'idempotency_keys', MIN(created_at), MAX(created_at) FROM idempotency_keys
  UNION ALL SELECT 'public_links', MIN(created_at), MAX(created_at) FROM public_links
  UNION ALL SELECT 'receipt_blobs', MIN(created_at), MAX(created_at) FROM receipt_blobs
  UNION ALL SELECT 'loans', MIN(created_at), MAX(created_at) FROM loans
  UNION ALL SELECT 'loan_repayments', MIN(created_at), MAX(created_at) FROM loan_repayments
  UNION ALL SELECT 'loan_events', MIN(created_at), MAX(created_at) FROM loan_events
  UNION ALL SELECT 'nudge_logs', MIN(created_at), MAX(created_at) FROM nudge_logs
  UNION ALL SELECT 'collections', MIN(created_at), MAX(created_at) FROM collections
  UNION ALL SELECT 'collection_contributions', MIN(created_at), MAX(created_at) FROM collection_contributions
  UNION ALL SELECT 'quick_tabs', MIN(created_at), MAX(created_at) FROM quick_tabs
  UNION ALL SELECT 'quick_tab_entries', MIN(created_at), MAX(created_at) FROM quick_tab_entries
) t ORDER BY tbl;

-- 8B. Sessions & OTP retention shape (no token hashes printed)
SELECT
  COUNT(*) AS total_sessions,
  COUNT(*) FILTER (WHERE expires_at >= (EXTRACT(EPOCH FROM now()) * 1000)::bigint) AS active_sessions,
  COUNT(*) FILTER (WHERE expires_at < (EXTRACT(EPOCH FROM now()) * 1000)::bigint) AS expired_sessions,
  AVG(length(id))::numeric(6,1) AS avg_session_hash_len
FROM sessions;

-- 8C. Idempotency keys scope & age distribution
SELECT scope, status_code, COUNT(*) AS cnt, MIN(created_at) AS min_ts, MAX(created_at) AS max_ts
FROM idempotency_keys
GROUP BY scope, status_code
ORDER BY cnt DESC, scope;

-- 8D. Public links meta key shapes (no token values printed)
SELECT
  kind,
  COUNT(*) AS total,
  COUNT(*) FILTER (WHERE meta IS NULL) AS null_meta,
  COUNT(*) FILTER (WHERE meta ? 'friendName') AS has_friend_name,
  COUNT(*) FILTER (WHERE meta ? 'sealedToken') AS has_sealed_token,
  MAX(expires_at - created_at) AS max_ttl_ms
FROM public_links
GROUP BY kind;

-- 8E. Email outbox summary (no user emails printed)
SELECT
  COUNT(*) AS total_outbox,
  COUNT(*) FILTER (WHERE sent_at IS NULL) AS unsent_count,
  COUNT(*) FILTER (WHERE sent_at IS NOT NULL) AS sent_count,
  MIN(created_at) AS oldest_at,
  MAX(created_at) AS newest_at
FROM email_outbox;
