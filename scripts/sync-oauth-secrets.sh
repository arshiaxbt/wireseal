#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-only
# Safely pushes local OAuth secrets from .env.oauth.local to Cloudflare Workers
# without ever printing secret values to stdout or chat logs.
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
OAUTH_FILE="${ROOT_DIR}/.env.oauth.local"
CF_ENV_FILE="${ROOT_DIR}/.env.local"

if [ ! -f "${OAUTH_FILE}" ]; then
  echo "ERROR: ${OAUTH_FILE} not found." >&2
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
source "${OAUTH_FILE}"
set +a

push_secret() {
  local app_dir="$1"
  local cfg="$2"
  local env_name="$3"
  local secret_name="$4"
  local secret_val="$5"

  if [ -z "${secret_val}" ]; then
    return 0
  fi

  if [ ! -f "${ROOT_DIR}/${app_dir}/${cfg}" ]; then
    return 0
  fi

  echo "Syncing ${secret_name} -> ${app_dir} (${env_name})..."
  (
    cd "${ROOT_DIR}/${app_dir}"
    printf '%s' "${secret_val}" | pnpm exec wrangler secret put "${secret_name}" -c "${cfg}" --env "${env_name}" >/dev/null
  )
}

SYNCED=0

if [ -n "${CLOUDFLARE_OAUTH_CLIENT_ID:-}" ]; then
  push_secret "apps/web" "wrangler.production.local.jsonc" "production" "CLOUDFLARE_OAUTH_CLIENT_ID" "${CLOUDFLARE_OAUTH_CLIENT_ID}"
  push_secret "apps/gateway" "wrangler.production.local.jsonc" "production" "CLOUDFLARE_OAUTH_CLIENT_ID" "${CLOUDFLARE_OAUTH_CLIENT_ID}"
  push_secret "apps/web" "wrangler.staging.local.jsonc" "staging" "CLOUDFLARE_OAUTH_CLIENT_ID" "${CLOUDFLARE_OAUTH_CLIENT_ID}"
  push_secret "apps/gateway" "wrangler.staging.local.jsonc" "staging" "CLOUDFLARE_OAUTH_CLIENT_ID" "${CLOUDFLARE_OAUTH_CLIENT_ID}"
  SYNCED=$((SYNCED + 1))
else
  echo "Skipping CLOUDFLARE_OAUTH_CLIENT_ID (empty in .env.oauth.local)"
fi

if [ -n "${CLOUDFLARE_OAUTH_CLIENT_SECRET:-}" ]; then
  push_secret "apps/web" "wrangler.production.local.jsonc" "production" "CLOUDFLARE_OAUTH_CLIENT_SECRET" "${CLOUDFLARE_OAUTH_CLIENT_SECRET}"
  push_secret "apps/gateway" "wrangler.production.local.jsonc" "production" "CLOUDFLARE_OAUTH_CLIENT_SECRET" "${CLOUDFLARE_OAUTH_CLIENT_SECRET}"
  push_secret "apps/web" "wrangler.staging.local.jsonc" "staging" "CLOUDFLARE_OAUTH_CLIENT_SECRET" "${CLOUDFLARE_OAUTH_CLIENT_SECRET}"
  push_secret "apps/gateway" "wrangler.staging.local.jsonc" "staging" "CLOUDFLARE_OAUTH_CLIENT_SECRET" "${CLOUDFLARE_OAUTH_CLIENT_SECRET}"
  SYNCED=$((SYNCED + 1))
else
  echo "Skipping CLOUDFLARE_OAUTH_CLIENT_SECRET (empty — expected for PKCE 'none' auth)"
fi

if [ -n "${KADO_OAUTH_CLIENT_ID:-}" ]; then
  push_secret "apps/web" "wrangler.production.local.jsonc" "production" "KADO_OAUTH_CLIENT_ID" "${KADO_OAUTH_CLIENT_ID}"
  push_secret "apps/web" "wrangler.staging.local.jsonc" "staging" "KADO_OAUTH_CLIENT_ID" "${KADO_OAUTH_CLIENT_ID}"
  SYNCED=$((SYNCED + 1))
else
  echo "Skipping KADO_OAUTH_CLIENT_ID (empty in .env.oauth.local)"
fi

if [ -n "${KADO_OAUTH_CLIENT_SECRET:-}" ]; then
  for stage in production staging; do
    for app in apps/web apps/gateway; do
      push_secret "${app}" "wrangler.${stage}.local.jsonc" "${stage}" "KADO_OAUTH_CLIENT_SECRET" "${KADO_OAUTH_CLIENT_SECRET}"
    done
  done
  SYNCED=$((SYNCED + 1))
else
  echo "Skipping KADO_OAUTH_CLIENT_SECRET (empty in .env.oauth.local)"
fi

if [ "${SYNCED}" -eq 0 ]; then
  echo "No non-empty OAuth secrets found in .env.oauth.local. Edit the file and re-run."
  exit 1
fi

echo "Done! Synced ${SYNCED} OAuth secret(s) to Cloudflare Workers without printing any values."
