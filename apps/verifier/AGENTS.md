<!-- SPDX-License-Identifier: AGPL-3.0-only -->
# apps/verifier — Agent Guidelines

Cloudflare Workers + D1 receipt signer, 15-minute RFC 6962 C2SP `tlog-tiles` Merkle compactor, and continuous zero-signup health prober.

## Key Modules
- `src/probes/health-state.ts`: `models:health:v1` route hysteresis state machine & passive Gateway telemetry reconciler.
- `src/probes/runner.ts`: Bounded (`<= 8` probes/tick) zero-signup E2E active prober (`blockrun`, `kilo-gateway`, `aihorde` capped to 1 poll/tick).
- `src/cron/compactor.ts` & `src/merkle-publisher.ts`: 15-minute C2SP Merkle tree compaction (KV writes must stay non-fatal so D1 compaction never stalls).

## Critical Invariants
1. **NEVER Globally Prune Personal BYOK/OAuth Routes on Account/Transient Errors:**
   - Personal BYOK/OAuth providers (`!ZERO_SIGNUP_CLOUD_PROVIDER_SET.has(provider)` — e.g., `orcarouter`, `openrouter`, `google-ai-studio`, `groq`, `cerebras`, `nvidia-nim`, `kado`, `bazaarlink`, `modelscope`) MUST NEVER transition to `state: 'pruned'` from passive `upstream_429`, `upstream_402*`, `upstream_503`, `upstream_5xx`, or `timeout`.
   - Cap those at `state: 'degraded'` with automatic recovery after `PASSIVE_DEGRADED_DECAY_MS` (30 min). Per-user 429/402 isolation belongs in `QuotaCoordinatorDO`, not global health pruning.
2. **Half-Open Auto-Recovery:** Because Verifier never actively probes BYOK/OAuth routes (Zero-Operator-AI-Spend), any passive BYOK structural prune (`silent_swap`, `paid_flip`, `upstream_410`, 3x `upstream_404`) MUST auto-decay back to `degraded` after its bounded TTL (`30m` / `2h`) so no route can lock out permanently.
3. **Active Zero-Signup Probing:** Shared keyless zero-signup pools (`blockrun`, `kilo-gateway`, `aihorde`) may still prune immediately on `402`/`503`/`silent_swap` or 2 active failures because Verifier actively re-probes and recovers them every 15 minutes.
4. **Non-Fatal KV Writes:** Wrap optional KV status/health puts in non-fatal error handling so Merkle compaction in D1 is never blocked by KV errors.

## Verification
```bash
pnpm --filter @wireseal/verifier typecheck && pnpm --filter @wireseal/verifier test
```
