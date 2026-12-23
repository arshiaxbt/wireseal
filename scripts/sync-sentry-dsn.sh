#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-only
# Safely pushes SENTRY_DSN from local gitignored .env.sentry.local to Production Workers
# without ever printing secret values.
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SENTRY_FILE="${ROOT_DIR}/.env.sentry.local"
CF_ENV_FILE="${ROOT_DIR}/.env.local"

if [ ! -f "${SENTRY_FILE}" ]; then
  echo "ERROR: ${SENTRY_FILE} not found." >&2
  exit 1
fi

if [ -f "${CF_ENV_FILE}" ]; then
  set -a
  # shellcheck disable=SC1090
  source "${CF_ENV_FILE}"
  set +a
fi

set -a
# shellcheck disable=SC1090
source "${SENTRY_FILE}"
set +a

if [ -z "${SENTRY_DSN:-}" ]; then
  echo "SENTRY_DSN is empty in .env.sentry.local. Paste your new Wireseal Sentry DSN and re-run." >&2
  exit 1
fi

for app_dir in apps/web apps/gateway apps/verifier; do
  if [ -f "${ROOT_DIR}/${app_dir}/wrangler.production.local.jsonc" ]; then
    echo "Syncing SENTRY_DSN -> ${app_dir} (production)..."
    (
      cd "${ROOT_DIR}/${app_dir}"
      printf '%s' "${SENTRY_DSN}" | pnpm exec wrangler secret put SENTRY_DSN -c wrangler.production.local.jsonc --env production >/dev/null
    )
  fi
done

echo "Done! Synced SENTRY_DSN to all 3 Production Workers without printing its value."
