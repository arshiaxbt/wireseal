-- Wireseal V3.0 Migration: Multi-Key Provider Vault & Credential Expiry Tracking
-- Idempotent PostgreSQL migration safe for Cloud Neon Serverless Postgres re-runs.
-- Note: Per-key `zdrOnly` is persisted inside Better Auth's existing `apikey.metadata` JSON column
-- to maintain 100% zero-migration-risk compatibility with `@better-auth/api-key`.

ALTER TABLE "user_provider_credentials"
  ADD COLUMN IF NOT EXISTS "key_label" text NOT NULL DEFAULT 'primary';

ALTER TABLE "user_provider_credentials"
  ADD COLUMN IF NOT EXISTS "expires_at" timestamp with time zone;

DROP INDEX IF EXISTS "idx_user_provider_creds_user_provider";

CREATE UNIQUE INDEX IF NOT EXISTS "idx_user_provider_creds_user_provider_label"
  ON "user_provider_credentials" ("user_id", "provider", "key_label");

CREATE INDEX IF NOT EXISTS "idx_user_provider_creds_user_provider"
  ON "user_provider_credentials" ("user_id", "provider");

CREATE INDEX IF NOT EXISTS "idx_user_provider_creds_expires_at"
  ON "user_provider_credentials" ("expires_at")
  WHERE "expires_at" IS NOT NULL;
