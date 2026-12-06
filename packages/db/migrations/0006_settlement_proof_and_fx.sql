-- Settlement & Repayment Screenshot Proofs + UTR References (Migration 0006)
ALTER TABLE settlements
  ADD COLUMN IF NOT EXISTS reference TEXT,
  ADD COLUMN IF NOT EXISTS proof_key TEXT REFERENCES receipt_blobs(key) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS settlements_proof_idx
  ON settlements(proof_key)
  WHERE proof_key IS NOT NULL;

ALTER TABLE loan_repayments
  ADD COLUMN IF NOT EXISTS reference TEXT,
  ADD COLUMN IF NOT EXISTS proof_key TEXT REFERENCES receipt_blobs(key) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS loan_repayments_proof_idx
  ON loan_repayments(proof_key)
  WHERE proof_key IS NOT NULL;
