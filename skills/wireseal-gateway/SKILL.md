---
name: wireseal-gateway
description: Configure, query, and cryptographically verify free AI inference through the Wireseal open-source OpenAI, Anthropic, Responses, and MCP gateway (94 verified 2026 models across 41 zero-card $0.00 recurring providers with 0% BYOK markup).
metadata:
  version: "5.0.0"
  homepage: "https://wireseal.dev"
---

# Wireseal Gateway — Agent Setup & Verification Skill

Use this skill when configuring an IDE, coding agent, SDK, or script to route through **Wireseal** (`https://api.wireseal.dev`) for truly `$0.00` recurring zero-card free AI models with 0% BYOK markup and Ed25519 cryptographic receipts.

## Public Endpoints
- **OpenAI Base URL:** `https://api.wireseal.dev/v1`
- **Anthropic Messages API (Claude Code):** `https://api.wireseal.dev` (`POST /v1/messages`)
- **Streamable HTTP MCP Server:** `https://api.wireseal.dev/mcp` (OAuth 2.1 PKCE + Bearer `wsl_live_...`)
- **Public Model Catalog (zero-auth):** `GET https://api.wireseal.dev/v1/models?include_media=true`
- **Public Ed25519 JWKS:** `GET https://api.wireseal.dev/.well-known/wireseal-jwks.json`
- **RFC 6962 C2SP Merkle Checkpoint:** `GET https://api.wireseal.dev/v1/transparency/checkpoint`
- **Developer Portal & OpenAPI 3.1:** `https://wireseal.dev/developers` · `https://wireseal.dev/openapi.json`
- **Pricing & Limits:** `https://wireseal.dev/pricing.md`

## Quickstart

### 1. Claude Code (Anthropic Messages API)
```bash
export ANTHROPIC_BASE_URL="https://api.wireseal.dev"
export ANTHROPIC_AUTH_TOKEN="wsl_live_YOUR_KEY"
export ANTHROPIC_MODEL="wireseal/never-stop"
```

### 2. OpenAI SDK, Cursor, Cline, OpenCode & Aider
```bash
export OPENAI_BASE_URL="https://api.wireseal.dev/v1"
export OPENAI_API_KEY="wsl_live_YOUR_KEY"
```

### 3. Composable Modifiers (Append in Any Order)
- `:never-stop` — automatic cross-provider HTTP 402/429 peer failover
- `:zdr` — fail-closed (`HTTP 422`) Zero Data Retention routing
- `:redact` — reversible RAM-only secret & PII scrubbing before upstream egress
- `:compact` — deterministic lossless-semantics prompt compaction
- `:cache` — `$0` edge exact-match response caching
- `:online` — zero-key live web search grounding with dated citations
- `:fast` — lowest time-to-first-token route selection

### 4. Verify Cryptographic Receipts
Inspect `X-Wireseal-Receipt-Id`, `X-Wireseal-Model-Served`, `X-Wireseal-Upstream-Provider`, and `X-Wireseal-Signature` (or the signed `: wireseal-receipt` SSE trailer), and verify offline at `https://wireseal.dev/verify` or via `GET https://api.wireseal.dev/v1/receipts/<receipt_id>`.
