-- Category Monthly Budgets & Structured FX Settlement / Repayment Metadata (Migration 0007)
ALTER TABLE users
  ADD COLUMN IF NOT EXISTS category_budgets JSONB NOT NULL DEFAULT '{}'::jsonb;

ALTER TABLE settlements
  ADD COLUMN IF NOT EXISTS paid_currency TEXT,
  ADD COLUMN IF NOT EXISTS paid_amount BIGINT,
  ADD COLUMN IF NOT EXISTS fx_rate DOUBLE PRECISION;

ALTER TABLE loan_repayments
  ADD COLUMN IF NOT EXISTS paid_currency TEXT,
  ADD COLUMN IF NOT EXISTS paid_amount BIGINT,
  ADD COLUMN IF NOT EXISTS fx_rate DOUBLE PRECISION;
