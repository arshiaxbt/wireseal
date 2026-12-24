#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-only
# Safely builds and publishes @wireseal/sdk + wireseal-verify to npm and wireseal to PyPI
# using gitignored .env.publish.local (NEVER prints tokens).
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ENV_FILE="${ROOT_DIR}/.env.publish.local"
PY_VENV="/root/.venvs/wireseal-publish/bin"

if [[ ! -f "${ENV_FILE}" ]]; then
  echo "ERROR: ${ENV_FILE} not found." >&2
  exit 1
fi

set -a
# shellcheck disable=SC1090
source "${ENV_FILE}"
set +a

if [[ -z "${NPM_TOKEN:-}" && -z "${PYPI_API_TOKEN:-}" ]]; then
  echo "ERROR: Both NPM_TOKEN and PYPI_API_TOKEN are empty in .env.publish.local." >&2
  exit 1
fi

if [[ -n "${NPM_TOKEN:-}" ]]; then
  echo "=== Building npm packages (@wireseal/shared, @wireseal/sdk, wireseal-verify) ==="
  pnpm --dir "${ROOT_DIR}" --filter @wireseal/shared build
  pnpm --dir "${ROOT_DIR}" --filter @wireseal/sdk build
  pnpm --dir "${ROOT_DIR}" --filter wireseal-verify build

  TMP_NPMRC="$(mktemp)"
  chmod 600 "${TMP_NPMRC}"
  trap 'rm -f "${TMP_NPMRC:-}"' EXIT
  printf "//registry.npmjs.org/:_authToken=%s\n" "${NPM_TOKEN}" > "${TMP_NPMRC}"

  echo "=== Publishing @wireseal/sdk to npm ==="
  (cd "${ROOT_DIR}/packages/sdk" && npm_config_userconfig="${TMP_NPMRC}" NPM_CONFIG_USERCONFIG="${TMP_NPMRC}" pnpm publish --access public --no-git-checks)

  echo "=== Publishing wireseal-verify to npm ==="
  (cd "${ROOT_DIR}/packages/verify-cli" && npm_config_userconfig="${TMP_NPMRC}" NPM_CONFIG_USERCONFIG="${TMP_NPMRC}" pnpm publish --access public --no-git-checks)

  rm -f "${TMP_NPMRC}"
fi

if [[ -n "${PYPI_API_TOKEN:-}" ]]; then
  echo "=== Building & publishing wireseal to PyPI ==="
  rm -rf "${ROOT_DIR}/packages/python-sdk/dist" "${ROOT_DIR}/packages/python-sdk/build"
  (cd "${ROOT_DIR}/packages/python-sdk" && "${PY_VENV}/python" -m build)
  (cd "${ROOT_DIR}/packages/python-sdk" && TWINE_USERNAME="__token__" TWINE_PASSWORD="${PYPI_API_TOKEN}" "${PY_VENV}/twine" upload --non-interactive dist/*)
fi

echo "=== Publish complete ==="
