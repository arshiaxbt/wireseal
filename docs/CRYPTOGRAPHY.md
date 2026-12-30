# Wireseal receipts and transparency log

A receipt records what the gateway observed. Its Ed25519 signature authenticates that record. A separate RFC 6962 Merkle inclusion proof links a persisted receipt to a signed log checkpoint. A valid signature alone cannot establish which weights a provider ran or how it handled data after the request.

## Receipt delivery

**JSON and binary responses.** Look for `X-Wireseal-Receipt-Id` and `X-Wireseal-Signature` alongside routing headers. Keep the complete signed receipt JSON if you need to verify it later. The headers alone omit signed fields.

**Streaming.** On signed gateway streams the receipt summary is an SSE comment followed by a blank line. It immediately precedes the terminal frame. A Chat Completions stream ends like this (values abbreviated).

```text
: wireseal-receipt {"id":"…","kid":"…","sig":"…","sha256":"…","persisted":true}

data: [DONE]

```

The OpenAI-compatible routes use `data: [DONE]`. Anthropic Messages uses `event: message_stop` or a terminal `event: error`. If the source closes without a terminal frame, the gateway can append the comment at EOF. SSE clients that discard comments will miss it. To reproduce the streaming response digest, hash the exact SSE bytes, including the terminal frame and original line endings, excluding the injected receipt comment and its blank line. The summary alone is insufficient for signature verification.

**Persistence.** The default sample rate for ordinary receipts is 1%. Send `X-Wireseal-Persist-Receipt: true` on inference to request storage for lookup and eventual inclusion. Live proofs and qualifying incidents request persistence independently. Storage can finish after the response. `X-Wireseal-Receipt-Persistence` reports `skipped`, `pending`, `confirmed` or `failed`. A confirmed write makes the receipt available for lookup. Check Merkle inclusion separately. Treat `X-Wireseal-Receipt-Persisted` and the stream's `persisted` flag as hints. A 404 can mean a pending write, a missing receipt or expiry. Retry with bounded backoff using the same ID.

## Signed payload

The gateway signs UTF-8 JSON with recursively sorted object keys. Preserve array order, null values and every optional field present in the receipt. Exclude only the top-level `signature`, `merkleIndex` and `merkleRoot` when reconstructing the payload.

| Group | Signed fields |
| :--- | :--- |
| Identity | `version`, `receiptId`, `issuedAt`, `keyId` |
| Routing | `modelRequested`, `modelServed`, `upstreamProvider`, `upstreamRequestId`, `proofTier`, `quotaSource`, `stream` |
| Digests and usage | `requestSha256`, `responseSha256`, `promptTokens`, `completionTokens`, `ttftMs`, `latencyMs` |
| Optional upstream and safety observations | `upstreamOrigin`, `upstreamModelRequested`, `upstreamModelReturned`, `silentSwapDetected`, `toolCallSafety`, `zdrEnforced`, `privacyPolicy` |
| Optional routing details | `failoverCount`, `attemptedProviders`, `routeTier`, `routeReason`, `comboSlug`, `failoverReason`, `neverStopActive` |

Cache hits, cache-read tokens, redaction counts and compaction statistics are response metadata. Do not add them to the signed JSON. [Redaction and ZDR](MODIFIERS.md) are independent controls.

## Network access and local verification

```bash
npx wireseal-verify log-verify --api https://api.wireseal.dev
npx wireseal-verify receipt "$RECEIPT_ID" --api https://api.wireseal.dev
```

Both commands make network requests. They perform signature and proof checks on your machine.

- `log-verify` fetches the signed C2SP checkpoint and the public key set (JWKS). It pins the first verified checkpoint in `~/.wireseal-checkpoint.json` by default. Keep that file for later checks. If the tree grows, the CLI downloads the necessary hash tiles and verifies consistency before updating the pin. It also checks for rollback and conflicting roots at the same size.
- `receipt` fetches the signed receipt by ID and the JWKS. When log coordinates are available, it can fetch the checkpoint and tiles to verify inclusion. A newly persisted receipt can await compaction. Check the inclusion result separately from the signature.
- For **offline signature verification**, save the complete signed receipt and a trusted JWKS containing its signing key. Use [TypeScript `verifyReceiptSignature`](../packages/sdk/README.md#verify-saved-material-without-a-lookup) or [Python `verify_receipt_signature`](../packages/python-sdk/README.md#verify-saved-material-without-a-lookup). Offline inclusion checks also require the corresponding signed checkpoint and proof or equivalent tiles. Consistency checks require the earlier checkpoint and consistency proof.

## Public endpoints

| Resource | Path on `https://api.wireseal.dev` |
| :--- | :--- |
| Public keys | `/.well-known/wireseal-jwks.json` or `/v1/jwks` |
| Signed receipt with log coordinates after compaction | `/v1/receipts/:id` |
| Signed C2SP checkpoint | `/v1/transparency/checkpoint` (or `?format=json`) |
| Hash tiles | `/v1/transparency/tile/*` |

The verifier normally compacts persisted receipts every 15 minutes. RFC 6962 uses a `0x00` prefix for leaf hashes and a `0x01` prefix for internal node hashes.

## Tool-call firewall and vault

The tool-call firewall checks generated tool names against the caller's declarations. The BYOK vault uses AES-256-GCM envelope encryption with `WIRESEAL_BYOK_MASTER_KEY`. Wireseal stores digests of gateway API keys.
