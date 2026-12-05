-- Phase 6: Receipt & Bill Image Storage Map (READ ONLY, no binary payloads printed)

-- 6A. All receipt_blobs metadata & storage mechanism check
SELECT
  rb.key,
  rb.content_type,
  rb.storage_provider,
  rb.object_url,
  rb.size_bytes,
  rb.sha256,
  length(rb.bytes_b64) AS stored_payload_chars,
  rb.uploaded_by,
  rb.created_at,
  rb.deleted_at,
  (SELECT COUNT(*) FROM expenses e WHERE e.receipt_key = rb.key) AS expense_refs,
  (SELECT COUNT(*) FROM collection_contributions cc WHERE cc.receipt_key = rb.key) AS collection_refs,
  (SELECT COUNT(*) FROM users u WHERE u.payment_qr_key = rb.key) AS user_qr_refs,
  (SELECT COUNT(*) FROM dish_claim_sessions dc WHERE dc.receipt_key = rb.key) AS dish_claim_refs
FROM receipt_blobs rb
ORDER BY rb.created_at DESC;

-- 6B. Any expenses/contributions/users/dish_claims pointing to a receipt_key / payment_qr_key
SELECT 'expenses' AS src_table, e.id, e.receipt_key AS img_key, (rb.key IS NOT NULL) AS exists_in_receipt_blobs, rb.deleted_at AS blob_deleted_at
FROM expenses e LEFT JOIN receipt_blobs rb ON rb.key = e.receipt_key WHERE e.receipt_key IS NOT NULL
UNION ALL
SELECT 'collection_contributions', cc.id, cc.receipt_key, (rb.key IS NOT NULL), rb.deleted_at
FROM collection_contributions cc LEFT JOIN receipt_blobs rb ON rb.key = cc.receipt_key WHERE cc.receipt_key IS NOT NULL
UNION ALL
SELECT 'users_qr', u.id, u.payment_qr_key, (rb.key IS NOT NULL), rb.deleted_at
FROM users u LEFT JOIN receipt_blobs rb ON rb.key = u.payment_qr_key WHERE u.payment_qr_key IS NOT NULL
UNION ALL
SELECT 'dish_claim_sessions', dc.id, dc.receipt_key, (rb.key IS NOT NULL), rb.deleted_at
FROM dish_claim_sessions dc LEFT JOIN receipt_blobs rb ON rb.key = dc.receipt_key WHERE dc.receipt_key IS NOT NULL;
