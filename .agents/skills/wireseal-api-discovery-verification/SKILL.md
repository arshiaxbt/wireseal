---
name: wireseal-api-discovery-verification
description: Discover and verify live free AI model catalogs across OpenRouter, NVIDIA NIM, OpenCode Zen, Google AI Studio, and Groq while enforcing Wireseal's Zero-Operator-AI-Spend invariant and provider-adaptive authenticity checks.
---

# Wireseal API Discovery & Verification

Use this workflow whenever adding, refreshing, or auditing free AI providers and models in Wireseal.

## 1. Live Free Model Discovery

Always verify model availability and pricing directly against the upstream catalog endpoint. Never rely on stale hardcoded lists or marketing pages alone.

- **OpenRouter** (`GET https://openrouter.ai/api/v1/models`):
  - Filter strictly for `pricing.prompt === "0" && pricing.completion === "0"`.
  - Exclude non-text / per-song / audio / image generation models (e.g., `lyria` and models whose `architecture.modality` or pricing fields charge per unit outside prompt/completion tokens).
  - Record exact `id`, `context_length`, and supported parameters.
- **NVIDIA NIM** (`GET https://integrate.api.nvidia.com/v1/models`):
  - Verify model IDs are live and routable on the NIM OpenAI-compatible endpoint.
  - Note free-tier rate limits and credit rules separately from permanent zero-cost models.
- **OpenCode Zen** (`GET https://opencode.ai/zen/v1/models`):
  - Query live model list and confirm which models accept OpenAI-compatible chat/completions without paid balance.
- **Google AI Studio (Gemini free tier)**:
  - Verify active free-tier model IDs against the Gemini API `models` endpoint and current quota documentation.
  - Respect per-minute and per-day free-tier caps; never assume paid-only models work on free keys.
- **Groq (free tier)**:
  - Query `GET https://api.groq.com/openai/v1/models` with a user-supplied key and confirm active text models and rate limits.

## 2. Zero-Operator-AI-Spend Invariant

Wireseal MUST NOT spend operator funds on user inference.

- Every server route that invokes an upstream AI provider MUST enforce `requiresUserCredential: true`.
- Never bind Cloudflare Workers AI (`[ai]`) or fall back to an operator-owned API key.
- Never embed, commit, log, or expose operator API keys in Worker code, client bundles, tests, or fixtures.
- If a request lacks a valid user credential, reject it explicitly (fail closed) with a clear error rather than routing to a fallback provider.

## 3. Provider-Adaptive Authenticity Checks

When verifying responses and signing receipts, enforce evidence-based checks:

- **Ed25519 Receipts**: Sign canonicalized request/response metadata and receipt envelopes with Wireseal's Ed25519 signing key.
- **JWKS Parity**: Ensure the public key served via the JWKS endpoint matches the active Ed25519 signing key used to issue receipts.
- **C2SP `tlog-tiles` Merkle Log**: Append receipt hashes to the transparency log using C2SP `tlog-tiles` format and verify inclusion proofs against the published checkpoint.
- **Zero Silent Model Fallback**: Return the exact upstream model identifier observed in the response. If the requested model is unavailable, rate-limited, or errors, surface the error — never silently substitute a different model or provider.

## 4. Verification Checklist

1. Confirm each discovered model responds with live HTTP 200 using a user-supplied credential.
2. Confirm no server route can execute upstream inference without `requiresUserCredential: true`.
3. Confirm Ed25519 receipt signature verifies against the published JWKS.
4. Confirm the returned model ID matches the requested model ID (no silent fallback).
5. Document exact verification date, endpoint queried, and any rate-limit caveats.
