#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-only
# Safely and idempotently builds & publishes @wireseal/shared, @wireseal/sdk,
# @wireseal/ai-sdk-provider, wireseal-verify, and @wireseal/cli to npm, and
# wireseal to PyPI using gitignored .env.publish.local (NEVER prints tokens).
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ENV_FILE="${ROOT_DIR}/.env.publish.local"
PY_VENV="${PY_VENV:-/root/.venvs/wireseal-publish/bin}"
PYTHON_BIN="${PY_VENV}/python"
TWINE_BIN="${PY_VENV}/twine"
if [[ ! -x "${PYTHON_BIN}" ]]; then PYTHON_BIN="$(command -v python3)"; fi
if [[ ! -x "${TWINE_BIN}" ]]; then TWINE_BIN="$(command -v twine || true)"; fi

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

publish_npm_package() {
  local pkg_dir="$1"
  local pkg_name
  local pkg_version
  pkg_name="$(node -e "console.log(require('${pkg_dir}/package.json').name)")"
  pkg_version="$(node -e "console.log(require('${pkg_dir}/package.json').version)")"

  if NPM_CONFIG_USERCONFIG="${TMP_NPMRC}" npm view "${pkg_name}@${pkg_version}" version >/dev/null 2>&1; then
    echo "=== Skipping ${pkg_name}@${pkg_version} (already published on npm) ==="
    return 0
  fi

  echo "=== Publishing ${pkg_name}@${pkg_version} to npm ==="
  (
    cd "${pkg_dir}" && \
      npm_config_userconfig="${TMP_NPMRC}" \
      NPM_CONFIG_USERCONFIG="${TMP_NPMRC}" \
      pnpm publish --access public --no-git-checks
  )
}

if [[ -n "${NPM_TOKEN:-}" ]]; then
  echo "=== Building npm packages (@wireseal/shared, @wireseal/sdk, @wireseal/ai-sdk-provider, wireseal-verify, @wireseal/cli) ==="
  pnpm --dir "${ROOT_DIR}" --filter @wireseal/shared build
  pnpm --dir "${ROOT_DIR}" --filter @wireseal/sdk build
  pnpm --dir "${ROOT_DIR}" --filter @wireseal/ai-sdk-provider build
  pnpm --dir "${ROOT_DIR}" --filter wireseal-verify build
  pnpm --dir "${ROOT_DIR}" --filter @wireseal/cli build

  TMP_NPMRC="$(mktemp)"
  chmod 600 "${TMP_NPMRC}"
  trap 'rm -f "${TMP_NPMRC:-}"' EXIT
  printf "//registry.npmjs.org/:_authToken=%s\n" "${NPM_TOKEN}" > "${TMP_NPMRC}"

  publish_npm_package "${ROOT_DIR}/packages/shared"
  publish_npm_package "${ROOT_DIR}/packages/sdk"
  publish_npm_package "${ROOT_DIR}/packages/ai-sdk-provider"
  publish_npm_package "${ROOT_DIR}/packages/verify-cli"
  publish_npm_package "${ROOT_DIR}/packages/cli"

  rm -f "${TMP_NPMRC}"
fi

if [[ -n "${PYPI_API_TOKEN:-}" ]]; then
  echo "=== Building & publishing wireseal to PyPI ==="
  rm -rf "${ROOT_DIR}/packages/python-sdk/dist" "${ROOT_DIR}/packages/python-sdk/build"
  (cd "${ROOT_DIR}/packages/python-sdk" && "${PYTHON_BIN}" -m build)
  (
    cd "${ROOT_DIR}/packages/python-sdk" && \
      TWINE_USERNAME="__token__" \
      TWINE_PASSWORD="${PYPI_API_TOKEN}" \
      "${TWINE_BIN}" upload --skip-existing --non-interactive dist/*
  )
fi

echo "=== Publish complete ==="
