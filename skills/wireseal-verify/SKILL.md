---
name: wireseal-verify
description: Verify Wireseal Ed25519 receipts, inspect model identity and check RFC 6962 Merkle transparency proofs using the CLI or SDKs.
metadata:
  version: "5.5.0"
  homepage: "https://wireseal.dev/verify"
---

# Wireseal Verify — Offline Ed25519 & C2SP Merkle Transparency Auditing

Use this skill when auditing AI inference authenticity, verifying Ed25519 receipt headers (`X-Wireseal-Receipt-Id`, `X-Wireseal-Signature`), or validating RFC 6962 C2SP Merkle transparency logs.

## Public Verification Endpoints (Zero-Auth)
- **Public Ed25519 JWKS:** `GET https://api.wireseal.dev/.well-known/wireseal-jwks.json`
- Read **publication status** with `GET https://api.wireseal.dev/v1/transparency/publication`. Queue and storage times are observations. Verify individual inclusion separately.
- **C2SP Merkle Checkpoint:** `GET https://api.wireseal.dev/v1/transparency/checkpoint`
- **Signed Receipt Lookup:** `GET https://api.wireseal.dev/v1/receipts/<receipt_id>`
- **Browser Offline Verifier:** `https://wireseal.dev/verify`

Set `X-Wireseal-Persist-Receipt: true` on inference to request later lookup. A missing receipt may be unsampled or expired. Fetching a receipt, public keys or log data requires a network connection. Verify locally with saved inputs using the browser verifier.
Compare the requested and served model and inspect any authorized failover before reporting a mismatch.

## CLI Commands (`wireseal-verify`)
```bash
npx wireseal-verify receipt "$RECEIPT_ID" --api https://api.wireseal.dev
npx wireseal-verify log-verify --api https://api.wireseal.dev
```

For SDK verification use `await client.receipts.verify(receiptId)` in TypeScript or `await client.verify_receipt(receipt_id)` with AsyncWireseal in Python. The anonymous MCP tool is `wireseal_verify_receipt`.
