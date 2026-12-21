-- Wireseal V3.2 Migration: User Routing Combos (`wireseal/combo/<slug>`)
-- Idempotent PostgreSQL migration safe for Cloud Neon Serverless Postgres re-runs.

CREATE TABLE IF NOT EXISTS "user_routing_presets" (
  "id" text PRIMARY KEY NOT NULL,
  "user_id" text NOT NULL REFERENCES "user"("id") ON DELETE CASCADE,
  "slug" text NOT NULL,
  "name" text NOT NULL,
  "steps_json" text NOT NULL,
  "zdr_only" boolean NOT NULL DEFAULT false,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  "updated_at" timestamp with time zone NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS "idx_user_routing_presets_user_slug"
  ON "user_routing_presets" ("user_id", "slug");

CREATE INDEX IF NOT EXISTS "idx_user_routing_presets_user_id"
  ON "user_routing_presets" ("user_id");
