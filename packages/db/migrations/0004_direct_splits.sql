-- Direct Splits ("No Group Required") Flag on Trips Ledger Containers (Migration 0004)
ALTER TABLE trips
  ADD COLUMN IF NOT EXISTS is_direct BOOLEAN NOT NULL DEFAULT false;

CREATE INDEX IF NOT EXISTS trips_is_direct_idx ON trips(is_direct) WHERE deleted_at IS NULL;
