---
name: wireseal-verify
description: Cryptographically verify Wireseal Ed25519 receipts, C2SP RFC 6962 Merkle transparency checkpoints and inclusion proofs, silent model swaps, and blind A/B provider diffs offline using wireseal-verify CLI or SDKs.
metadata:
  version: "5.1.0"
  homepage: "https://wireseal.dev/verify"
---

# Wireseal Verify — Offline Ed25519 & C2SP Merkle Transparency Auditing

Use this skill when auditing AI inference authenticity, verifying Ed25519 receipt headers (`X-Wireseal-Receipt-Id`, `X-Wireseal-Signature`), validating RFC 6962 C2SP Merkle transparency logs, or running blind A/B differential probes against upstream providers.

## Public Verification Endpoints (Zero-Auth)
- **Public Ed25519 JWKS:** `GET https://api.wireseal.dev/.well-known/wireseal-jwks.json`
- **C2SP Merkle Checkpoint:** `GET https://api.wireseal.dev/v1/transparency/checkpoint` (text note or `?format=json`)
- **Signed Receipt Lookup:** `GET https://api.wireseal.dev/v1/receipts/<receipt_id>` (persisted when `X-Wireseal-Persist-Receipt: true` is sent, on 100% of incidents, or 1% default sampling)
- **Drift & Tool-Hijack Incidents:** `GET https://api.wireseal.dev/v1/incidents`
- **Browser Offline Verifier:** `https://wireseal.dev/verify`

## CLI Verification Commands (`wireseal-verify` — Apache-2.0, Zero Dependencies)
```bash
# Verify a single receipt offline against public Ed25519 JWKS & Merkle tiles
npx wireseal-verify receipt rcpt_01JXYZ... --api https://api.wireseal.dev

# Audit the C2SP RFC 6962 Merkle transparency checkpoint & detect equivocation
npx wireseal-verify log-verify --api https://api.wireseal.dev

# Run a blind authenticity probe from your own IP
npx wireseal-verify probe prime-intellect/intellect-4:free --api https://api.wireseal.dev

# Run a blind A/B differential audit against a local official provider key (--byok never leaves your machine)
npx wireseal-verify diff qwen/qwen3.8-27b --provider groq --byok "$GROQ_API_KEY" --api https://api.wireseal.dev
```

## Programmatic Verification
- **TypeScript (`@wireseal/sdk`):** `await client.receipts.verify(receiptId)`
- **Python (`wireseal`):** `await client.verify_receipt(receipt_id)`
- **MCP (`https://api.wireseal.dev/mcp`):** call `wireseal_verify_receipt` (zero-auth) or `wireseal_list_recent_receipts` (authenticated).
