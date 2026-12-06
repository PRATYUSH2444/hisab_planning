-- Payment Proof Receipt Key on Pay Claims (Migration 0005)
ALTER TABLE pay_claims
  ADD COLUMN IF NOT EXISTS proof_key TEXT REFERENCES receipt_blobs(key) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS pay_claims_proof_idx
  ON pay_claims(proof_key)
  WHERE proof_key IS NOT NULL;
