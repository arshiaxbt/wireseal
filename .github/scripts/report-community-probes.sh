#!/usr/bin/env bash
# SPDX-License-Identifier: AGPL-3.0-only
set -euo pipefail

# Count each configured probe path once. Failed attempts also count as executed.
executed=0 skipped=0 failed=0
for outcome in "$GATEWAY_OUTCOME" "$GROQ_OUTCOME"; do
  case "$outcome" in
    success) executed=$((executed + 1)) ;;
    failure) executed=$((executed + 1)); failed=$((failed + 1)) ;;
    *) skipped=$((skipped + 1)) ;;
  esac
done
{
  echo '### Community probe coverage'
  echo "Gateway CLI: $GATEWAY_OUTCOME · Groq live proof: $GROQ_OUTCOME"
  echo
  echo "executed=$executed skipped=$skipped failed=$failed"
} | tee -a "$GITHUB_STEP_SUMMARY"
printf 'executed=%d\nskipped=%d\nfailed=%d\n' "$executed" "$skipped" "$failed" >> "$GITHUB_OUTPUT"

if [[ "$HAS_GROQ" == true && "$HAS_VERIFIER" != true ]]; then
  echo "::error::Groq BYOK requires both WIRESEAL_VERIFIER_URL and WIRESEAL_INTERNAL_SECRET."
  exit 1
fi
if (( failed > 0 )); then
  echo "::error::Community probe failure. See the per-probe outcomes in the job summary."
  exit 1
fi
if (( executed == 0 )); then
  message="No community probes ran. Configure WIRESEAL_CANARY_API_KEY or BYOK_GROQ_API_KEY with verifier access."
  if [[ "$GITHUB_EVENT_NAME" == workflow_dispatch || "$HAS_CANARY" == true || "$HAS_GROQ" == true ]]; then
    echo "::error::$message"
    exit 1
  fi
  echo "::warning::$message"
fi
