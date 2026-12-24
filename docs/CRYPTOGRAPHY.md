# Wireseal Cryptography & Transparency Specification

Every Wireseal inference response emits a canonical **Ed25519 receipt** signed by the gateway's published keypair, and persisted receipts are aggregated into an append-only **RFC 6962 C2SP `tlog-tiles` Merkle transparency log**.

## 1. Per-Response Ed25519 Receipts

- **JSON responses** return signature and routing headers (`X-Wireseal-Receipt-Id`, `X-Wireseal-Signature`, `X-Wireseal-Model-Requested`, `X-Wireseal-Model-Served`, `X-Wireseal-Upstream-Provider`, `X-Wireseal-Proof-Tier`, `X-Wireseal-Zdr-Enforced`, `X-Wireseal-Tool-Safety`, `X-Wireseal-Receipt-Persisted`).
- **SSE streams** emit a terminal comment trailer `: wireseal-receipt {...}` after the final data frame so streaming clients can verify integrity without buffering the whole response on the gateway.
- **Canonical payload fields:** requested model, served model, upstream provider, input/output/cache token counts, latency, prompt/response SHA-256 digests, modifier flags (`zdr`, `redact`, `compact`, `online`, `cache`), and Anti-StealC firewall status.
- **Persistence policy:** `1%` deterministic sampling by default (`X-Wireseal-Receipt-Persisted: true`), `100%` for silent-swap or tool-hijack incidents, and `100%` whenever a caller sends `X-Wireseal-Persist-Receipt: true`.

## 2. Public Keys (JWKS)

Published over HTTPS with immutable key IDs:

- `https://api.wireseal.dev/.well-known/wireseal-jwks.json`
- `https://api.wireseal.dev/v1/jwks`

## 3. RFC 6962 C2SP `tlog-tiles` Merkle Log

- **Compaction cadence:** `apps/verifier` runs a 15-minute cron compactor (plus gateway piggyback compaction) that hashes persisted receipts into RFC 6962 leaves (`0x00 || leaf_bytes`) and internal nodes (`0x01 || left || right`), up to `500` receipts per batch.
- **Endpoints:**
  - `GET /v1/transparency/checkpoint` (C2SP signed note text, or `?format=json`)
  - `GET /v1/transparency/tile/*` (`tlog-tiles` hash tiles)
  - `GET /v1/receipts/:id` (signed receipt + inclusion proof once merklized)

## 4. Offline Verification (No Signup Required)

```bash
# Verify the C2SP checkpoint signature & detect split-view equivocation
npx wireseal-verify log-verify --api https://api.wireseal.dev

# Verify a persisted receipt offline against published JWKS + Merkle proof
npx wireseal-verify receipt rcpt_01JWG8K4Q9ABCDEF --api https://api.wireseal.dev

# Run a blind local A/B diff audit (--byok never leaves your machine)
npx wireseal-verify diff qwen/qwen3.8-27b --provider groq --byok "$GROQ_API_KEY" --api https://api.wireseal.dev
```

## 5. Anti-StealC Tool-Call Firewall & Vault Encryption

- **Anti-StealC:** Validates both streaming and non-streaming `tool_calls` (and legacy `function_call`) against the caller's declared JSON schema tool names. Undeclared tool injections are hard-blocked and recorded as public incidents.
- **BYOK & OAuth Vault:** User credentials are encrypted at rest with **AES-256-GCM** envelope encryption using `WIRESEAL_BYOK_MASTER_KEY`. Wireseal API keys (`wsl_live_...`) are stored strictly as **SHA-256 digests** — plaintext keys are never persisted.
