---
name: wireseal-gateway
description: Configure, query, and cryptographically verify zero-card $0.00 recurring AI inference through the Wireseal open-source OpenAI, Anthropic, Responses, and MCP gateway with 0% BYOK markup and Ed25519 receipts. Use when setting up free AI models, connecting coding agents, or verifying Wireseal receipts.
metadata:
  version: "8.0.0"
  homepage: "https://wireseal.dev"
---

# Wireseal Gateway — Agent Setup, SDKs & Cryptographic Verification

Use this skill when configuring an IDE, coding agent, SDK, or script to route through **Wireseal** (`https://api.wireseal.dev`) for verified zero-card free AI inference with 0% BYOK markup and Ed25519 cryptographic receipts.

## Choose a route

104 models (54 LLMs and 50 media and decision models) across 48 providers, with 36 guides. [Browse the guides](https://wireseal.dev/guides) or read [auth.md](https://wireseal.dev/auth.md).
Sign in with GitHub, Google, or Email (magic links). X can be linked as a secondary method inside /account. The limits are 10 active keys per account, up to 5 new keys per hour. BYOK options include llm-kiwi and z-ai (regional opt-in for z-ai). Create a key at https://wireseal.dev/keys and store it in `WIRESEAL_API_KEY`. Keep secrets out of prompts and source control.

Check routes[].live_available for each provider on GET /v1/models. Model availability alone does not establish access to a route. Preview your eligible chat routes and exclusions with authenticated GET /v1/route/explain?model=wireseal/never-stop:fast or POST /v1/route/explain. With :fast, a slow first response can trigger a second eligible request. Both attempts may consume upstream quota. Add `include_media=true` for media and decisions. Authenticated requests default to usable models. Pass `include_unconnected=true` to see other live routes and `include_offline=true&connected_only=false` to inspect offline routes. Check `x_accessible` and `routes[].live_available` before dispatch.
When present, error.wireseal.exhaustedProviders[] contains WiresealExhaustedProviderInfo entries. Optional status is the upstream HTTP status and kind is one of rate_limited, quota_exhausted, timeout, upstream_error. Respect `Retry-After` and per-provider cooldowns. On `503 model_offline`, check status before reconnecting a credential.

## Public Endpoints
- **OpenAI Base URL:** `https://api.wireseal.dev/v1` (`/chat/completions`, `/responses`, `/embeddings`, `/images/generations`, `/audio/speech`, `/audio/transcriptions`, `/rerank`, `/ocr`, `/3d/generations`, `/videos/generations`, `/decisions`)
- **Anthropic Messages API (Claude Code):** `https://api.wireseal.dev` (`POST /v1/messages`)
- **Streamable HTTP MCP Server:** `https://api.wireseal.dev/mcp` (OAuth 2.1 PKCE + Bearer `wsl_live_...`)
- **Public Model Catalog (zero-auth):** `GET https://api.wireseal.dev/v1/models?include_media=true`
- **Live Provider Observatory:** `GET https://api.wireseal.dev/v1/observatory` · `https://wireseal.dev/observatory`
- **Live Status & Incidents:** `GET https://api.wireseal.dev/v1/status` · `GET https://api.wireseal.dev/v1/incidents`
- **Public Ed25519 JWKS:** `GET https://api.wireseal.dev/v1/jwks` · `GET https://api.wireseal.dev/.well-known/wireseal-jwks.json`
- Read **publication status** with `GET https://api.wireseal.dev/v1/transparency/publication`. Queue and storage times are observations. Verify individual inclusion separately.
- **RFC 6962 C2SP Merkle Checkpoint:** `GET https://api.wireseal.dev/v1/transparency/checkpoint`
- **Developer Portal & OpenAPI 3.1:** `https://wireseal.dev/developers` · `https://wireseal.dev/openapi.json`
- **Pricing & Limits:** `https://wireseal.dev/pricing.md`

- **Sandbox without credentials** — `https://api.wireseal.dev/v1/sandbox`

## CLI (`@wireseal/cli` / `wireseal-verify`)
```bash
# Authenticate and store key in ~/.wireseal/config.json (0600)
npx @wireseal/cli login

# Auto-configure Claude Code, Grok Build, Cline, OpenCode, Codex, Windsurf, Zed, Continue, Aider, Roo Code, Open WebUI, or .env
npx @wireseal/cli init

# Explore catalog, launch coding agents, run prompts, inspect usage, manage combos & cooldowns
npx @wireseal/cli run -- claude
npx @wireseal/cli models --zdr
npx @wireseal/cli chat "Summarize this diff" --model wireseal/never-stop --zdr --redact
npx @wireseal/cli usage --window 7d
npx @wireseal/cli combos
npx @wireseal/cli cooldowns clear --provider groq
npx @wireseal/cli doctor
npx @wireseal/cli receipt "$RECEIPT_ID"
npx @wireseal/cli log-verify
npx @wireseal/cli mcp
```

## Official SDKs (Zero Mandatory Runtime Dependencies)

### TypeScript / JavaScript (`@wireseal/sdk`)
Covers all gateway endpoints plus offline WebCrypto Ed25519 receipt verification (`client.receipts.verify(receiptOrId)`):
```ts
import { createWiresealClient } from '@wireseal/sdk';

const client = createWiresealClient({ apiKey: process.env.WIRESEAL_API_KEY! });
const { data, meta } = await client.chat.completions.create({
  model: 'wireseal/never-stop',
  messages: [{ role: 'user', content: 'Explain Ed25519 receipts.' }],
  modifiers: { zdr: true, redact: true },
  headers: { 'X-Wireseal-Persist-Receipt': 'true' },
});
if (meta.receiptId) {
  const check = await client.receipts.verify(meta.receiptId);
  console.log(check.valid);
}
```

### Vercel AI SDK (`@wireseal/ai-sdk-provider`)
Native `ProviderV3` / `LanguageModelV3` (Vercel AI SDK v6) with concurrency-safe per-call `providerMetadata.wireseal` (including SSE `: wireseal-receipt` trailer extraction on `streamText`):
```ts
import { generateText } from 'ai';
import { wireseal } from '@wireseal/ai-sdk-provider';

const { text, providerMetadata } = await generateText({
  model: wireseal('wireseal/never-stop', { modifiers: { zdr: true, redact: true } }),
  prompt: 'Verify routing integrity.',
});
console.log(providerMetadata?.wireseal.receiptId, providerMetadata?.wireseal.signature);
```

### Python (`wireseal` v2)
Typed (`py.typed`) sync `Wireseal` and async `AsyncWireseal` across all gateway endpoints plus `verify_receipt()` (zero-dep stdlib HTTP by default; install the optional `cryptography` extra via `pip install "wireseal[crypto]"` for Ed25519 signature verification, or `pip install "wireseal[async]"` for `httpx`):
```python
import os
from wireseal import AsyncWireseal

async def example():
    async with AsyncWireseal(api_key=os.environ["WIRESEAL_API_KEY"]) as client:
        res = await client.chat_completions(
            model="wireseal/never-stop",
            messages=[{"role": "user", "content": "Hello"}],
            zdr=True,
            extra_headers={"X-Wireseal-Persist-Receipt": "true"},
        )
        if res.meta.receipt_id:
            verified = await client.verify_receipt(res.meta.receipt_id)
```

## MCP Server Tools
Use Streamable HTTP at `https://api.wireseal.dev/mcp` or the local stdio bridge `npx @wireseal/cli mcp`. For read-only documentation use `https://api.wireseal.dev/docs/mcp`.
- Anonymous tools include `wireseal_list_live_models`, `wireseal_verify_receipt`, `wireseal_get_live_observatory`, `wireseal_can_run`.
- Authenticated tools include `wireseal_check_pool_health`, `wireseal_list_recent_receipts`, `wireseal_delegate_subtask`, `wireseal_score_decision`, `wireseal_extract_ocr`, `wireseal_create_embeddings`, `wireseal_generate_image`, `wireseal_transcribe_audio`, `wireseal_web_search`.

## Composable Modifiers (Append in Any Order)
- `:never-stop` — automatic cross-provider HTTP 402/429 peer failover
- `:zdr` — fail-closed (`HTTP 422`) Zero Data Retention routing
- `:redact` — reversible RAM-only secret & PII scrubbing before upstream egress
- `:compact` — deterministic prompt compaction
- `:cache` — `$0` edge exact-match response caching (always bypasses on streaming, `:zdr`, `:online`, and active `:redact`)
- `:online` — zero-key live web search grounding with dated citations
- `:fast` — prioritize low time to first token and allow a second eligible attempt if the first stalls
- `:fallback` — enable cross-provider fallback chain

Use `POST /v1/route/explain` with your chat body to preview `eligibleCandidates`, `skippedCandidates` and any `hedgeDelayMs` without running inference. With `:fast` pre-first-byte hedging, the first valid JSON response or usable SSE event wins. On inference, `X-Wireseal-Hedged: true` confirms a second attempt started and `X-Wireseal-Hedge-Delay-Ms` reports how long the gateway waited to launch it.

## Offline Cryptographic Verification
Signed inference responses include `X-Wireseal-Receipt-Id`, `X-Wireseal-Model-Served`, `X-Wireseal-Upstream-Provider`, and `X-Wireseal-Signature` (or the `: wireseal-receipt {...}` SSE trailer on streams). Include `X-Wireseal-Persist-Receipt: true` to request persistence for later lookup via `GET https://api.wireseal.dev/v1/receipts/<receipt_id>`, `npx @wireseal/cli receipt <id>`, `client.receipts.verify(<id>)`, or `https://wireseal.dev/verify`.

## Pricing & Constraints
- Wireseal charges $0.00 with 0% BYOK markup. Upstream quotas still apply.
- Bare pinned model IDs enforce strict Zero-Silent-Fallback (honest HTTP 429/503 instead of silent downgrades unless `:never-stop` / `:fallback` / chains are requested).
- Do not bypass user consent or hardcode API keys in committed source files.
