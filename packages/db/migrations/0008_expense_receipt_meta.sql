-- Store optional structured receipt metadata alongside scanned/parsed expenses (Migration 0008)
ALTER TABLE expenses
  ADD COLUMN IF NOT EXISTS receipt_meta JSONB;
