-- Wireseal v7.5.0: Per-user Broadcast Observability & Smart Alerting targets
CREATE TABLE IF NOT EXISTS "user_observability_configs" (
  "id" text PRIMARY KEY NOT NULL,
  "user_id" text NOT NULL,
  "name" text NOT NULL,
  "target_type" text NOT NULL,
  "enabled" boolean DEFAULT true NOT NULL,
  "endpoint_ciphertext" text NOT NULL,
  "endpoint_iv" text NOT NULL,
  "endpoint_auth_tag" text NOT NULL,
  "secret_ciphertext" text,
  "secret_iv" text,
  "secret_auth_tag" text,
  "events_json" text DEFAULT '["trace","silent_swap","tool_blocked","quota_exhausted"]' NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE INDEX IF NOT EXISTS "idx_user_observability_configs_user"
  ON "user_observability_configs" ("user_id", "enabled");
