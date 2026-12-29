-- SPDX-License-Identifier: AGPL-3.0-only
-- Older installs have encrypted endpoints only. Do not derive a hint from the ciphertext.
ALTER TABLE "user_observability_configs" ADD COLUMN IF NOT EXISTS "endpoint_hint" text;
UPDATE "user_observability_configs" SET "endpoint_hint" = '[redacted]' WHERE "endpoint_hint" IS NULL;
ALTER TABLE "user_observability_configs" ALTER COLUMN "endpoint_hint" SET NOT NULL;

CREATE INDEX IF NOT EXISTS "idx_user_observability_configs_user_id"
  ON "user_observability_configs" ("user_id");

-- Recognize equivalent keys created by schema push, regardless of constraint name.
DO $$
DECLARE
  fk_name text;
BEGIN
  SELECT c.conname INTO fk_name
  FROM pg_constraint c
  WHERE c.contype = 'f' AND c.confdeltype = 'c'
    AND c.conrelid = 'user_observability_configs'::regclass
    AND c.confrelid = '"user"'::regclass
    AND c.conkey = ARRAY[(SELECT attnum FROM pg_attribute WHERE attrelid = c.conrelid AND attname = 'user_id')]
    AND c.confkey = ARRAY[(SELECT attnum FROM pg_attribute WHERE attrelid = c.confrelid AND attname = 'id')];

  IF fk_name IS NULL THEN
    ALTER TABLE "user_observability_configs"
      ADD CONSTRAINT "user_observability_configs_user_id_user_id_fk"
      FOREIGN KEY ("user_id") REFERENCES "user" ("id") ON DELETE CASCADE NOT VALID;
    fk_name := 'user_observability_configs_user_id_user_id_fk';
  END IF;

  -- Enforce new writes immediately, preserving any orphaned legacy configs for reconciliation.
  IF NOT EXISTS (
    SELECT 1 FROM "user_observability_configs" c
    WHERE NOT EXISTS (SELECT 1 FROM "user" u WHERE u.id = c.user_id)
  ) THEN
    EXECUTE format('ALTER TABLE user_observability_configs VALIDATE CONSTRAINT %I', fk_name);
  END IF;
END $$;
