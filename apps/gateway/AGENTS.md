<!-- SPDX-License-Identifier: AGPL-3.0-only -->
# apps/gateway — Agent Guidelines

Edge inference gateway (Hono on Cloudflare Workers + standalone Node/Docker runtime in `src/standalone.ts`).

## Key Modules
- `src/lib/auth.ts`: API key auth, AES-256-GCM BYOK/OAuth vault decryption, `encryptedCredsIsolateCache` (15s RAM TTL + 6h KV `creds:v1:<userId>`), OAuth token refresh.
- `src/lib/router.ts`: Route planner, `:never-stop` / `:zdr` / `:redact` / `:compact` / `:online` / `:cache` execution, error classification.
- `src/lib/quota-do.ts`: Per-user Durable Object rate limits and per-key `429`/`402` cooldowns.
- `src/lib/live-telemetry.ts`: 24h rolling Observatory telemetry (`observatory:telemetry:v1`) with cross-isolate 15-minute write gate.
- `src/lib/catalog-sync.ts`: Consolidated `catalog:live:v2` live model sync and `models:health:v1` reader.
- `src/routes/status.ts`: `/v1/status`, `/v1/observatory`, `/v1/account/cooldowns/clear`.

## Critical Invariants
1. **KV Write Discipline:** Keep `OBSERVATORY_FLUSH_INTERVAL_MS` & failure flush debounced to `900_000ms` (15 min) with cross-isolate `existing.updatedAt` check, and skip KV puts for empty `[]` user credentials/combos/observability arrays.
2. **Instant Credential Eviction:** `POST /v1/account/cooldowns/clear` MUST call `invalidateEncryptedCredsIsolateCache(targetUserId)` so newly connected OAuth/BYOK keys route immediately without waiting for isolate RAM TTL.
3. **Honest Error Classification:** When a user has a personally connected BYOK/OAuth credential (`quotaSource !== 'zero-signup-cloud'`) whose route is offline/pruned, return `HTTP 503 model_offline` naming the connected provider — NEVER return misleading `401 user_credential_required` asking them to reconnect a provider they already connected.
4. **Partial Zero-Signup Pruning:** If a user only has default-on `zero-signup-cloud` pools and those are pruned on a multi-route model, keep returning `401 user_credential_required` so they know they can connect OpenRouter/BYOK.
5. **Standalone Container / Railway:** `src/standalone.ts` binds `HOST` (default `0.0.0.0`, Docker `::`) and respects injected `PORT` (Railway injects `PORT=8080`, default `8787`). Protect `/v1/*` with `WIRESEAL_SELFHOST_API_KEY` when set.

## Verification
```bash
pnpm --filter @wireseal/gateway typecheck && pnpm --filter @wireseal/gateway test
```
