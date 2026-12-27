#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-only
# Safely pushes local Loops transactional email secrets from .env.loops.local
# to Cloudflare Workers (apps/web) without printing secret values.
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
LOOPS_FILE="${ROOT_DIR}/.env.loops.local"
CF_ENV_FILE="${ROOT_DIR}/.env.local"

if [ ! -f "${LOOPS_FILE}" ]; then
  echo "ERROR: ${LOOPS_FILE} not found." >&2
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
source "${LOOPS_FILE}"
set +a

push_secret() {
  local cfg="$1"
  local env_name="$2"
  local secret_name="$3"
  local secret_val="$4"

  if [ -z "${secret_val}" ] || [ ! -f "${ROOT_DIR}/apps/web/${cfg}" ]; then
    return 0
  fi

  echo "Syncing ${secret_name} -> apps/web (${env_name})..."
  (
    cd "${ROOT_DIR}/apps/web"
    printf '%s' "${secret_val}" | pnpm exec wrangler secret put "${secret_name}" -c "${cfg}" --env "${env_name}" >/dev/null
  )
}

SYNCED=0
for var_name in LOOPS_API_KEY LOOPS_MAGIC_LINK_TEMPLATE_ID LOOPS_LINK_EMAIL_TEMPLATE_ID; do
  val="${!var_name:-}"
  if [ -n "${val}" ]; then
    push_secret "wrangler.production.local.jsonc" "production" "${var_name}" "${val}"
    push_secret "wrangler.staging.local.jsonc" "staging" "${var_name}" "${val}"
    SYNCED=$((SYNCED + 1))
  else
    echo "Skipping ${var_name} (empty in .env.loops.local)"
  fi
done

if [ "${SYNCED}" -eq 0 ]; then
  echo "No non-empty Loops secrets found in .env.loops.local. Fill them in and re-run."
  exit 1
fi

echo "Done! Synced ${SYNCED} Loops secret(s) to wireseal-web without printing any values."
