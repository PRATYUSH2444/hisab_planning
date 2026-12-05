-- Phase 7: Collections Redundancy & Structural Audit (READ ONLY, masked PII)

-- 7A. Collections rows (including soft-deleted/bloat check)
SELECT
  c.id,
  c.trip_id,
  c.owner_id,
  c.title,
  c.mode,
  c.currency,
  c.target_amount,
  c.per_head_amount,
  c.status,
  EXISTS (
    SELECT 1 FROM public_links pl
    WHERE pl.target_type = 'collection' AND pl.target_id = c.id AND pl.revoked_at IS NULL
  ) AS has_active_link,
  c.start_date,
  c.deadline,
  c.surprise,
  c.created_at,
  c.closed_at,
  c.deleted_at
FROM collections c
ORDER BY c.created_at;

-- 7B. Derived pot totals vs stored contributions
SELECT
  c.id AS collection_id,
  c.title,
  COALESCE(SUM(CASE WHEN cc.status = 'confirmed' AND cc.is_spend = false AND cc.deleted_at IS NULL THEN cc.amount ELSE 0 END), 0) AS derived_collected_minor,
  COALESCE(SUM(CASE WHEN cc.status = 'confirmed' AND cc.is_spend = true AND cc.deleted_at IS NULL THEN cc.amount ELSE 0 END), 0) AS derived_spent_minor,
  COALESCE(SUM(CASE WHEN cc.status = 'pending' AND cc.is_spend = false AND cc.deleted_at IS NULL THEN cc.amount ELSE 0 END), 0) AS derived_pending_minor,
  COUNT(cc.id) AS total_contrib_rows
FROM collections c
LEFT JOIN collection_contributions cc ON cc.collection_id = c.id
GROUP BY c.id, c.title;

-- 7C. Public links pointing at collections (detects duplicate/stale share links)
SELECT
  pl.kind,
  pl.target_type,
  pl.target_id,
  COUNT(*) AS link_count,
  COUNT(*) FILTER (WHERE pl.revoked_at IS NULL AND pl.expires_at >= (EXTRACT(EPOCH FROM now()) * 1000)::bigint) AS active_unrevoked_count,
  COUNT(*) FILTER (WHERE pl.revoked_at IS NOT NULL) AS revoked_count,
  COUNT(*) FILTER (WHERE pl.last_accessed_at IS NOT NULL) AS ever_accessed_count,
  MIN(pl.created_at) AS oldest_link_at,
  MAX(pl.created_at) AS newest_link_at,
  COUNT(*) FILTER (WHERE pl.meta IS NOT NULL AND pl.meta ? 'sealedToken') AS links_with_sealed_token
FROM public_links pl
GROUP BY pl.kind, pl.target_type, pl.target_id
ORDER BY link_count DESC, pl.kind;

-- 7D. Collection invitees vs users vs contributions overlap
SELECT
  (SELECT COUNT(*) FROM collection_invitees) AS invitees_rows,
  (SELECT COUNT(*) FROM collection_members) AS members_rows,
  (SELECT COUNT(*) FROM collection_contributions) AS contributions_rows;
