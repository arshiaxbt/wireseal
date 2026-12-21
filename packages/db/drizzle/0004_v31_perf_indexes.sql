-- Wireseal V3.1 Migration: Performance Indexes
-- Idempotent PostgreSQL migration safe for Cloud Neon Serverless Postgres re-runs.

CREATE INDEX IF NOT EXISTS "idx_quarantine_created_at"
  ON "model_quarantine_events" ("created_at" DESC);
