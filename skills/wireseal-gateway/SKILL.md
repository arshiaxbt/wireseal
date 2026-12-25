---
name: wireseal-gateway
description: Configure, query, and cryptographically verify zero-card $0.00 recurring AI inference through the Wireseal open-source OpenAI, Anthropic, Responses, and MCP gateway with 0% BYOK markup and Ed25519 receipts.
metadata:
  version: "5.1.0"
  homepage: "https://wireseal.dev"
---

# Wireseal Gateway — Agent Setup, SDKs & Cryptographic Verification

Use this skill when configuring an IDE, coding agent, SDK, or script to route through **Wireseal** (`https://api.wireseal.dev`) for verified zero-card free AI inference with 0% BYOK markup and Ed25519 cryptographic receipts.

## Public Endpoints
- **OpenAI Base URL:** `https://api.wireseal.dev/v1` (`/chat/completions`, `/responses`, `/embeddings`, `/images/generations`, `/audio/speech`, `/audio/transcriptions`, `/rerank`, `/ocr`, `/3d/generations`, `/videos/generations`, `/decisions`)
- **Anthropic Messages API (Claude Code):** `https://api.wireseal.dev` (`POST /v1/messages`)
- **Streamable HTTP MCP Server:** `https://api.wireseal.dev/mcp` (OAuth 2.1 PKCE + Bearer `wsl_live_...`)
- **Zero-Spend Sandbox (zero-auth):** `https://api.wireseal.dev/v1/sandbox` (`/models`, `/chat/completions`, `/messages`, `/responses`; optional `Bearer wsl_test_sandbox`)
- **Public Model Catalog (zero-auth):** `GET https://api.wireseal.dev/v1/models?include_media=true`
- **Live Provider Observatory:** `GET https://api.wireseal.dev/v1/observatory` · `https://wireseal.dev/observatory`
- **Live Status & Incidents:** `GET https://api.wireseal.dev/v1/status` · `GET https://api.wireseal.dev/v1/incidents`
- **Public Ed25519 JWKS:** `GET https://api.wireseal.dev/v1/jwks` · `GET https://api.wireseal.dev/.well-known/wireseal-jwks.json`
- **RFC 6962 C2SP Merkle Checkpoint:** `GET https://api.wireseal.dev/v1/transparency/checkpoint`
- **Developer Portal & OpenAPI 3.1:** `https://wireseal.dev/developers` · `https://wireseal.dev/openapi.json`

## CLI v4 (`@wireseal/cli` / `wireseal-verify`)
```bash
# Authenticate and store key in ~/.wireseal/config.json (0600)
npx @wireseal/cli login

# Auto-configure Claude Code, Cursor, Cline, OpenCode, Codex, Windsurf, Zed, Continue, Aider, Roo Code, Open WebUI, or .env
npx @wireseal/cli init

# Explore catalog, run prompts, inspect usage, manage combos & cooldowns
npx @wireseal/cli models --zdr --modality chat
npx @wireseal/cli chat "Summarize this diff" --model wireseal/never-stop --zdr --redact
npx @wireseal/cli usage --window 7d
npx @wireseal/cli combos
npx @wireseal/cli cooldowns clear --provider groq
npx @wireseal/cli doctor
npx @wireseal/cli receipt <receipt-id>
npx @wireseal/cli log-verify
npx @wireseal/cli mcp
```

## Official v2 SDKs (Zero Mandatory Runtime Dependencies)

### TypeScript / JavaScript (`@wireseal/sdk` v2)
Covers all 17 gateway endpoints plus offline WebCrypto Ed25519 receipt verification (`client.receipts.verify(receiptOrId)`):
```ts
import { createWiresealClient } from '@wireseal/sdk';

const client = createWiresealClient({ apiKey: process.env.WIRESEAL_API_KEY! });
const { data, meta } = await client.chat.completions.create(
  {
    model: 'wireseal/never-stop',
    messages: [{ role: 'user', content: 'Explain Ed25519 receipts.' }],
    modifiers: { zdr: true, redact: true },
  },
  { headers: { 'X-Wireseal-Persist-Receipt': 'true' } },
);
if (meta.receiptId) {
  const check = await client.receipts.verify(meta.receiptId);
  console.log(check.valid);
}
```

### Vercel AI SDK v2 (`@wireseal/ai-sdk-provider`)
Native `ProviderV2` / `LanguageModelV2` with concurrency-safe per-call `providerMetadata.wireseal` (including SSE `: wireseal-receipt` trailer extraction on `streamText`):
```ts
import { generateText } from 'ai';
import { wireseal } from '@wireseal/ai-sdk-provider';

const { text, providerMetadata } = await generateText({
  model: wireseal('wireseal/never-stop', { modifiers: { zdr: true, cache: true } }),
  prompt: 'Verify routing integrity.',
});
console.log(providerMetadata?.wireseal.receiptId, providerMetadata?.wireseal.signature);
```

### Python (`wireseal` v2)
Typed (`py.typed`) sync `Wireseal` and async `AsyncWireseal` across all 17 endpoints plus `verify_receipt()` (uses `httpx` / `cryptography` when installed, zero-dep stdlib otherwise):
```python
from wireseal import AsyncWireseal

async with AsyncWireseal(api_key="wsl_live_YOUR_KEY") as client:
    res = await client.chat_completions(
        model="wireseal/never-stop",
        messages=[{"role": "user", "content": "Hello"}],
        zdr=True,
        extra_headers={"X-Wireseal-Persist-Receipt": "true"},
    )
    if res.meta.receipt_id:
        verified = await client.verify_receipt(res.meta.receipt_id)
```

## MCP Server (10 Tools + Resources)
Connect directly via Streamable HTTP (`https://api.wireseal.dev/mcp`) or stdio (`npx @wireseal/cli mcp`):
- `wireseal_list_live_models` — live catalog, availability, quantization, p50 TTFT, and tokens/sec
- `wireseal_verify_receipt` — Ed25519 JWKS + model-match + C2SP Merkle inclusion verification
- `wireseal_check_pool_health` — connected providers, active 429 cooldowns, usage totals, and custom combos
- `wireseal_list_recent_receipts` — enumerate recent 1–30d request telemetry and signed `rcpt_...` IDs
- `wireseal_delegate_subtask` — route coding/reasoning subtasks with modifiers & provider preferences
- `wireseal_score_decision` — calibrated yes/no, multiple-choice, and rubric scoring via `/v1/decisions`
- `wireseal_extract_ocr` — document, table, and image OCR via `/v1/ocr`
- `wireseal_create_embeddings` — dense vector embeddings via `/v1/embeddings`
- `wireseal_generate_image` — image generation via `/v1/images/generations`
- `wireseal_transcribe_audio` — speech-to-text transcription via `/v1/audio/transcriptions`

## Composable Modifiers (Append in Any Order)
- `:never-stop` — automatic cross-provider HTTP 402/429 peer failover
- `:zdr` — fail-closed (`HTTP 422`) Zero Data Retention routing
- `:redact` — reversible RAM-only secret & PII scrubbing before upstream egress
- `:compact` — deterministic lossless-semantics prompt compaction
- `:cache` — `$0` edge exact-match response caching
- `:online` — zero-key live web search grounding with dated citations
- `:fast` — lowest time-to-first-token route selection
- `:fallback` — enable cross-provider fallback chain

## Offline Cryptographic Verification
Every response includes `X-Wireseal-Receipt-Id`, `X-Wireseal-Model-Served`, `X-Wireseal-Upstream-Provider`, and `X-Wireseal-Signature` (or the `: wireseal-receipt {...}` SSE trailer on streams). Verify independently via `wireseal receipt <id>`, `client.receipts.verify(<id>)`, or `https://wireseal.dev/verify`.
