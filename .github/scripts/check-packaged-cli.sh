#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-only
set -euo pipefail

# Run the npm tarballs in an empty home, without saved keys or project config.
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
for name in verify-cli cli; do
  dir="$work/$name"
  mkdir -p "$dir"
  archive=$(cd "packages/$name" && npm pack --ignore-scripts --silent --pack-destination "$dir")
  tar -xzf "$dir/$archive" -C "$dir"
  version=$(jq -er '.version' "$dir/package/package.json")
  if [[ "$name" == verify-cli ]]; then
    jq -e --arg version "$version" 'any(.packages[]; .identifier == "wireseal-verify" and .version == $version)' server.json >/dev/null ||
      { echo "::error::server.json and the packed wireseal-verify version differ."; exit 1; }
  fi
  (
    cd "$dir"
    export HOME="$dir"
    bin="package/$(jq -er '.bin.wireseal' package/package.json)"
    test "$(node "$bin" --version)" = "$version"
    node "$bin" init --client all --key offline-placeholder --dry-run --non-interactive --json > preview.json
    jq -e '.ok and .dryRun' preview.json >/dev/null
    for target in goose crush cherry-studio librechat openclaw pi qwen-code raycast factory-droid nanobot; do
      jq -e --arg target "$target" 'any(.files[], .instructions[]; .client == $target)' preview.json >/dev/null ||
        { echo "::error::$name tarball lacks init support for $target."; exit 1; }
    done
    env -i HOME="$dir" PATH="$PATH" node "$bin" doctor --client opencode --report \
      --url https://offline.invalid/v1 --key offline-placeholder > doctor.json
    jq -es 'length == 1 and (.[0] |
      .schema == "wireseal.doctor/v1" and .ok and .mode == "offline" and .client == "opencode" and
      .local.fixtures == "pass" and .live.inference == "not_run" and
      .verification.receipt == "not_run" and .verification.checkpoint == "not_run" and
      all(.. | strings; test("offline-placeholder|offline\\.invalid|://") | not))' doctor.json >/dev/null ||
      { echo "::error::$name expected one private, offline compatibility report."; exit 1; }
    echo "$name@$version packaged init previews and offline doctor passed."
  )
done
