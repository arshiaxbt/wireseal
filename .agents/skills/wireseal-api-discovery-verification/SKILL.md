---
name: wireseal-api-discovery-verification
description: Discover and verify live free AI model catalogs across all 12 Wireseal zero-card providers (OpenRouter, Pollinations BYOP, NVIDIA NIM, Google AI Studio, Groq, Kilo Gateway, SambaNova, Cloudflare Workers AI User-BYOK, Requesty, Z.ai International, Cohere Trial, and opt-in ModelScope) while enforcing Zero-Operator-AI-Spend, HTTP 402/429 failover checks, honest pool-deduped quota accounting, and provider-adaptive authenticity verification.
---

# Wireseal API Discovery & Verification (V3.4 — Dec 2026 Standard)

Use this workflow whenever adding, refreshing, or auditing free AI providers and models in Wireseal.

## 1. Live Free Model Discovery Across All 12 Zero-Card Providers

Always verify model availability, exact pricing, and `paid_only`/`community` flags directly against the upstream catalog endpoint. Never rely on stale hardcoded lists, 2025 blog posts, or marketing claims.

### Publicly Probed Open Catalog Endpoints (Zero Credentials Required)
- **OpenRouter** (`GET https://openrouter.ai/api/v1/models`):
  - Filter strictly for `pricing.prompt === "0" && pricing.completion === "0"`.
  - Exclude non-text / per-song / audio / image generation models (`lyria`, per-unit pricing).
  - Record exact `id`, `context_length`, ZDR status, and whether `supported_parameters` includes `logprobs` (Track A verifiable).
- **Pollinations BYOP** (`GET https://gen.pollinations.ai/v1/models` and `/text/models`):
  - Enforce **`community === false && paid_only === false`** strictly (reject untrusted community relays and paid-only flagships like `gpt-6.3-astra` until they flip `paid_only: false`).
  - Note: Depleted free Quest Pollen returns **`HTTP 402 Payment Required`** (NOT `429`) — verify Gateway treats `402` as failover-eligible with long balance-exhausted cooldown (`15–30m`)!
- **NVIDIA NIM** (`GET https://integrate.api.nvidia.com/v1/models`):
  - Verify model IDs are live and routable; require `nim-non-commercial` compliance attestation (`upstream-trains`).
- **Kilo Gateway** (`GET https://ai-gateway.kilo.ai/api/v1/models`):
  - Filter strictly for `pricing.prompt === "0" && pricing.completion === "0"`; watch for models flipping from free to paid (e.g., `subq-savant-1.4`).
- **Requesty** (`GET https://router.requesty.ai/v1/models`):
  - Filter strictly for `$0/$0` free-tier models; inspect `data_retention` / `data_used_for_training` metadata (EU residency default; `20 RPM / 200 RPD` free).
- **SambaNova Cloud** (`GET https://api.sambanova.ai/v1/models`):
  - Verify live free-tier models (`20 RPM / 20 RPD / 200K TPD`, ZDR).
- **ModelScope (Opt-In Regional)** (`GET https://api-inference.modelscope.cn/v1/models`):
  - Verify live free OpenAI-compatible IDs (`2,000 calls/day`, `500/model/day`, zero card); strictly require `modelscope-cn-kyc` regional compliance disclosure.

### User-Key-Gated Zero-Card Providers (Verify via Docs + User Credential Test)
- **Google AI Studio** (`generativelanguage.googleapis.com/v1beta`): Verify active free-tier Gemini/Gemma IDs (`upstream-trains`, geo-gated, Midnight PT reset). Never assume paid-only models (`gemini-4-neon`/`carbon`) work on free keys.
- **Groq Free** (`api.groq.com/openai/v1`): Verify active ZDR free-tier text models and current RPM/RPD/TPM/TPD caps.
- **Cloudflare Workers AI (User's OWN BYOK Account ONLY)** (`api.cloudflare.com/client/v4/accounts/{accountId}/ai/v1`): User supplies `accountId:apiToken` (validate `^[a-f0-9]{32}$` for SSRF safety). `10,000 Neurons/day` hard-stop guaranteed, ZDR. **NEVER bind operator `[ai]`!**
- **Z.ai International** (`api.z.ai/api/paas/v4`): Permanent `$0` Flash models (`glm-4.7-flash`, `glm-4.6v-flash`), concurrency-limited — verify Gateway maps error codes `1302`/`1305` → HTTP `429` failover.
- **Cohere Trial** (`api.cohere.com/compatibility/v1`): `20 RPM / 1,000 req/mo` permanent Trial key (`Command A`), strictly require `cohere-non-commercial` attestation.

## 2. Disqualified / Dead / Risky Provider Guardrail (NEVER ADD)

Before approving any provider, reject immediately if it falls into any disqualified bucket:
- **Retired / Paywalled (Verified Dec 2026):** GitHub Models (discontinued Jul 2026), Qwen Code OAuth (shut down Apr 2026), Mistral Experiment (`402` since Nov 2026), Cerebras (credit card required), Hugging Face Router (`$0` free credits), Chutes (no free tier), Ollama Cloud (PAYG token-billed), OpenCode Zen (client-locked to OpenCode app).
- **ToS Ban Risk:** Multi-tenant proxying of consumer OAuth tokens (`Claude Code`, `GitHub Copilot`, `Gemini CLI`, `Antigravity`, `AWS Kiro`) or server-side `Puter.js` proxying.
- **Spoof / Breach / Gray-Market Risk:** `g4f`, cookie scrapers, `ElectronHub`, `VoidAI`, `NagaAI`, untiered `LLM7` `pro` relays.

## 3. Zero-Operator-AI-Spend & Honest Quota Accounting

- Every server route invoking upstream inference MUST enforce `requiresUserCredential: true`.
- Never bind Cloudflare Workers AI (`[ai]`) or fall back to operator-owned API keys.
- Document `hardStopGuaranteed` (zero surprise billing) and **pool-deduped** token/request limits honestly — never inflate monthly capacity by multiplying shared per-account caps across multiple models.

## 4. Provider-Adaptive Authenticity & Verification Checklist

1. Confirm every model's live catalog ID matches upstream pricing (`$0` or official `paid_only: false`).
2. Confirm HTTP `402` (balance exhausted) triggers failover + long cooldown (`15–30m`) rather than aborting multi-provider or `:fallback` routing.
3. Confirm Ed25519 receipt signature verifies against `/.well-known/wireseal-jwks.json` and C2SP `tlog-tiles` Merkle checkpoint.
4. Confirm raw upstream `.model` matches requested model (`detectSilentModelSwap` + `isValidReceiptModelMatch`) — zero silent model substitution on pinned requests.
5. Verify Track A (`logprobs` $D_{JS}$) vs Track B (LLMmap, needle recall, strict tool-call schema + Anti-StealC) alignment.
