<div align="center">

<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="docs/assets/wireseal-logo-static.png">
  <source srcset="docs/assets/wireseal-logo-animated.gif" type="image/gif">
  <img alt="Wireseal Stepped Harness Seal emblem" src="docs/assets/wireseal-logo-static.png" width="52">
</picture>

<h1>Wireseal</h1>

<p>
  <strong>Free AI APIs. Cryptographically sealed.</strong><br />
  Open-source OpenAI, Anthropic, Responses, MCP, Decision, and multimodal gateway across 41 truly $0.00 recurring zero-card providers (94 verified 2026 models) — with 1-Click OAuth, Ed25519 receipts, C2SP Merkle logs, reversible <code>:redact</code> secret shield, <code>:compact</code>, <code>:cache</code>, <code>:online</code> web search, Scoped Virtual Keys, 7d/30d Usage Analytics, zero-dependency TypeScript &amp; Python SDKs, and 0% BYOK markup.
</p>

<p>
  <a href="LICENSE"><img alt="Server License: AGPL-3.0-only" src="https://img.shields.io/badge/Server-AGPL--3.0--only-18181B?style=flat-square"></a>
  <a href="LICENSE-APACHE-2.0"><img alt="SDK & CLI License: Apache-2.0" src="https://img.shields.io/badge/SDK%20%26%20CLI-Apache--2.0-10B981?style=flat-square"></a>
  <a href="#why-wireseal"><img alt="BYOK Markup: 0% Forever" src="https://img.shields.io/badge/BYOK%20Markup-0%25%20Forever-059669?style=flat-square"></a>
</p>

<p>
  <a href="https://wireseal.dev">Portal</a> ·
  <a href="https://wireseal.dev/verify">Verifier</a> ·
  <a href="https://wireseal.dev/openapi.json">OpenAPI 3.1</a> ·
  <a href="https://wireseal.dev/llms.txt">llms.txt</a> ·
  <a href="https://x.com/Wireseal">@Wireseal</a>
</p>

<p>
  <a href="#quickstart">Quickstart</a> ·
  <a href="#why-wireseal">Why Wireseal</a> ·
  <a href="#capabilities">Capabilities</a> ·
  <a href="#architecture">Architecture</a> ·
  <a href="#self-hosting">Self-Host</a> ·
  <a href="#licensing--security">Licensing</a>
</p>

</div>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/hero-dark.png">
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/hero-light.png">
  <img alt="Wireseal — Cryptographically Verified Free AI API Gateway" src="docs/assets/hero-dark.png" width="100%">
</picture>

> [!NOTE]
> **Status (`v5.0.0`):** Actively maintained and live at [wireseal.dev](https://wireseal.dev) (`https://api.wireseal.dev/v1`). 100% truly `$0.00` recurring free tiers across **41 zero-card providers** (`94` verified 2026 models) — now with reversible `:redact` secret shield, `:compact` context compactor, `:cache` `$0` edge cache, `:online` live web search grounding, session-sticky prompt caching, strict `json_schema` auto-repair, granular `provider` routing, Scoped Virtual Keys, 7d/30d Usage Analytics Dashboard, and official zero-dependency TypeScript (`@wireseal/sdk`) & Python (`wireseal`) SDKs.

---

## Quickstart

Issue a free `wsl_live_` key (optionally scoped with expiry, custom RPM, model allowlist, and auto-`:redact`/`:compact`/`:cache`) in 1 click at [wireseal.dev/keys](https://wireseal.dev/keys) via **1-Click OAuth** (**OpenRouter Free**, **Kilo Gateway**, **BazaarLink**, **OrcaRouter**), zero-signup remote cloud pools (**AI Horde**, **BlockRun**), or any of 35+ free recurring BYOK pools, then connect via our official SDKs, cURL, or CLI:

### Official TypeScript SDK (`@wireseal/sdk`) & Vercel AI SDK (`@wireseal/sdk/ai-sdk`)

```bash
npm install @wireseal/sdk
```

```ts
import { createWiresealClient, buildWiresealModelId } from '@wireseal/sdk';

const client = createWiresealClient({
  apiKey: process.env.WIRESEAL_API_KEY!,
  defaultModifiers: { neverStop: true, redact: true, compact: true, cache: true },
  defaultProviderRouting: { order: ['groq', 'google-ai-studio'], sort: 'latency' },
  sessionId: 'agent_session_01',
});

const { data, meta } = await client.chat.completions.create({
  model: buildWiresealModelId('openai/gpt-6.2-sol', { online: true }),
  messages: [{ role: 'user', content: 'Summarize Wireseal V5.0 receipts in one sentence.' }],
});

console.log(data.choices[0]?.message.content);
console.log(meta.receiptId, meta.servedProvider, meta.redactedCount, meta.cacheStatus);
```

Drop into Vercel AI SDK (`@ai-sdk/openai-compatible`) in 3 lines:

```ts
import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import { generateText } from 'ai';
import { createWireseal } from '@wireseal/sdk/ai-sdk';

const ws = createWireseal({
  apiKey: process.env.WIRESEAL_API_KEY!,
  defaultModifiers: { neverStop: true, redact: true, compact: true, cache: true },
  defaultProviderRouting: { order: ['groq', 'google-ai-studio'], sort: 'latency' },
});
const wireseal = createOpenAICompatible({ name: 'wireseal', ...ws });
const { text } = await generateText({ model: wireseal('wireseal/auto'), prompt: 'Audit this diff.' });
console.log(text, ws.lastMeta?.receiptId);
```

### Official Python SDK (`wireseal`)

```bash
pip install wireseal
# Optional OpenAI drop-in helper: pip install "wireseal[openai]"
```

```python
import os
from wireseal import Wireseal, create_openai_client

client = Wireseal(api_key=os.environ["WIRESEAL_API_KEY"], session_id="py_agent_01")
res = client.chat_completions(
    model="wireseal/never-stop",
    messages=[{"role": "user", "content": "Check today's RFC 6962 log status."}],
    redact=True,
    online=True,
    cache=True,
    provider_routing={"order": ["groq", "google-ai-studio"], "sort": "latency"},
)
print(res.data["choices"][0]["message"]["content"])
print(res.meta.receipt_id, res.meta.served_provider, res.meta.redacted_count)

# Or drop into openai.OpenAI with all Wireseal headers pre-configured:
oai = create_openai_client(api_key=os.environ["WIRESEAL_API_KEY"], redact=True, online=True, cache=True)
```

### cURL, Coding IDEs & Offline CLI Verifier

```bash
# 1. OpenAI-compatible request with composable V5.0 modifiers + granular provider routing
curl https://api.wireseal.dev/v1/chat/completions \
  -H "Authorization: Bearer $WIRESEAL_API_KEY" \
  -H "X-Wireseal-Session-Id: repo_session_42" \
  -H "Content-Type: application/json" \
  -d '{
    "model": "wireseal/never-stop:redact:compact:cache",
    "provider": { "order": ["groq", "google-ai-studio"], "sort": "latency", "allow_fallbacks": true },
    "messages": [{"role": "user", "content": "Write a minimal RFC 6962 leaf hash in TypeScript."}]
  }'

# 2. Auto-configure Claude Code (/v1/messages), Cursor, Cline, OpenCode, or .env (--never-stop on by default)
npx --package=wireseal-verify wireseal init --client claude-code

# 3. Start the local stdio MCP bridge for coding agents
npx --package=wireseal-verify wireseal mcp
```

### MCP Server Directory & Inspector (Glama)

Connect directly via Streamable HTTP (`https://api.wireseal.dev/mcp` · OAuth 2.1 PKCE + Bearer) or browse tools, inspect the quality score, and test the server online with [MCP Inspector](https://glama.ai/mcp/inspector) via our [Glama MCP Server Listing](https://glama.ai/mcp/servers/arshiaxbt/wireseal) and [Glama Connector](https://glama.ai/mcp/connectors/dev.wireseal/gateway):

<a href="https://glama.ai/mcp/servers/arshiaxbt/wireseal">
  <img width="380" height="200" src="https://glama.ai/mcp/servers/arshiaxbt/wireseal/badge" alt="Wireseal MCP server" />
</a>

Verify receipts offline, inspect the C2SP Merkle log for split-view equivocation, or audit an upstream provider for silent swaps — **no signup and zero runtime npm dependencies** (`Node >= 20`):

```bash
# Verify the append-only C2SP Merkle transparency log & detect split-view tampering
npx wireseal-verify log-verify --api https://api.wireseal.dev

# Verify any persisted Ed25519 receipt offline against published JWKS
npx wireseal-verify receipt rcpt_01JWG8K4Q9ABCDEF --api https://api.wireseal.dev

# Blind A/B differential audit (--byok stays strictly local; never sent to Wireseal)
npx wireseal-verify diff qwen/qwen3.8-27b --provider groq --byok "$GROQ_API_KEY" --api https://api.wireseal.dev
```

<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="docs/assets/terminal-verify-dark-static.png">
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/terminal-verify-dark.gif" type="image/gif">
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/terminal-verify-light.gif" type="image/gif">
  <img alt="Terminal verification of a Wireseal Ed25519 receipt, C2SP Merkle proof, and Anti-StealC check" src="docs/assets/terminal-verify-dark-static.png" width="100%">
</picture>

---

## Why Wireseal

Most free AI proxies and multi-model routers are opaque black boxes: silent model downgrades, stealth quantization, and unverified Zero-Data-Retention claims are impossible to prove, while commercial gateways charge markup on your own BYOK keys.

| Capability | **Wireseal V5.0** | OpenRouter | LiteLLM | One-API |
| :--- | :---: | :---: | :---: | :---: |
| Never-Stop Mode (`wireseal/never-stop`, `:never-stop`) + chains (`402`/`429`) | **Yes** (built-in) | Partial | Manual | Manual |
| Reversible RAM-only Secret & PII Shield (`:redact`, JSON + SSE) | **Yes** (built-in) | No | Plugin | No |
| `$0` Edge Exact Cache (`:cache`) + Context Compactor (`:compact`) | **Yes** (built-in) | No | Redis / EE | No |
| Universal Zero-Key Live Web Search Grounding (`:online`, 46 LLMs) | **Yes** (built-in) | Paid (`$4/1K`) | Plugin | No |
| Per-response Ed25519 receipts + RFC 6962 C2SP Merkle log (`tlog-tiles`) | **Yes** (15m compactor) | No | No | No |
| Strict `json_schema` routing + auto-repair & granular `provider` routing | **Yes** (built-in) | Partial | Partial | No |
| Scoped Virtual Keys (expiry, RPM, model allowlist, auto-modifiers) + 30d UI | **Yes** (built-in) | Partial | Yes | Partial |
| Zero-dependency TS (`@wireseal/sdk`), Vercel AI SDK, Python & CLI | **Yes** (`Apache-2.0`) | TS only | Python | No |
| Anti-StealC tool-call firewall + fail-closed `:zdr` | **Yes** (built-in) | No | Plugin / EE | No |
| Multi-key BYOK vault rotation (`AES-256-GCM`) & BYOK markup | **100 slots · `0%` forever** | `5%` overage | `0%` (VPS) | `0%` (VPS) |
| Edge runtime on Cloudflare Free + Neon Free | **Yes** (`$0/mo`, ~`48K req/d`) | SaaS only | VPS / Docker | VPS / Docker |

> [!IMPORTANT]
> **Zero Operator AI Spend — What Wireseal Does Not Do:** Wireseal is not a credit reseller and never pools operator-funded API keys. Every request runs strictly against your own free-tier OAuth PKCE sessions or AES-256-GCM BYOK credentials. If you want a single prepaid billing balance for paid proprietary models, use OpenRouter or direct provider billing instead.

---

## Capabilities

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/preview-dark.png">
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/preview-light.png">
  <img alt="Wireseal Portal — Live-verified free AI model catalog with cryptographic signature inspector and failover pools" src="docs/assets/preview-dark.png" width="100%">
</picture>

- **Reversible Secret & PII Redaction Shield (`:redact`):** Zero-storage in-RAM scrubber (`:redact` or `X-Wireseal-Redact: true`) that detects API keys (`sk-`, `wsl_live_`, `ghp_`, `AIza`, `nvapi-`, `gsk_`, `xox*`, `AKIA`), JWTs, PEM private keys, DB connection URLs, emails, and bearer tokens before upstream egress, replaces them with `__WSL_SECRET_n__`, and restores originals seamlessly across both JSON and SSE streaming replies (or keeps them redacted via `X-Wireseal-Redact-Mode: one-way`). Safely run real codebases on non-ZDR free frontier models like CoArena's free GPT-6!
- **Smart Prompt Context Compactor (`:compact`) & `$0` Edge Exact Cache (`:cache`):** Stretch daily free quotas by `2x–4x`. `:compact` heuristically collapses repetitive stack-trace frames, blank lines, oversized inline base64/hex blobs, and long older tool outputs (>4,000 chars) while preserving system prompts, indentation, and recent turns (`X-Wireseal-Compacted-Chars`). `:cache` (`X-Wireseal-Cache: true|auto`) serves repeated deterministic completions, embeddings, rerank, OCR, and decisions directly from Cloudflare Edge Cache with `$0` upstream quota (`X-Wireseal-Cache: HIT`) — strictly bypassing `:zdr`, `:online`, streaming, and redacted prompts while still signing valid Ed25519 receipts.
- **Live Web Search Grounding (`:online`):** Append `:online` (or `X-Wireseal-Online: true`) to ground any of the 46 LLMs with live zero-key web search snippets & dated source citations (`X-Wireseal-Web-Search: active`, `X-Wireseal-Web-Sources`), plus native `x-kado-web-search: on` on Kado. Fails closed (`HTTP 422 zdr_online_conflict`) when `:zdr` is active.
- **Session-Sticky Prompt Caching, Strict `json_schema` Auto-Repair & Granular `provider` Routing:** Pin multi-turn sessions (`X-Wireseal-Session-Id`) to a warm healthy provider for 10 minutes and surface upstream cache hits via `X-Wireseal-Cache-Read-Tokens`. Route `response_format: { type: "json_schema" }` preferentially to 12 native providers with automatic schema validation + 1-pass repair (`X-Wireseal-Structured-Output: native|validated|repaired`). Control exact routing per request with `provider: { order, ignore, only, sort: "latency" | "throughput" | "zdr", allow_fallbacks }` (or `X-Wireseal-Provider-*` / `X-Wireseal-Sort`).
- **Scoped Virtual Keys & 7d / 30d Usage Analytics Dashboard (`/keys`):** Mint scoped `wsl_live_` keys with expiry (`1d` / `7d` / `30d` / `90d` / up to `365d` -> `401 api_key_expired`), custom RPM (`1..120`), model scope presets (`all`, `zdr`, `fast`, `flagship`, `custom` allowlist up to 50 slugs -> `403 model_not_allowed_for_key`), and per-key auto-`:redact`/`:compact`/`:cache` toggles. Track 7-day and 30-day requests, tokens, prompt-cache savings, edge cache hits, failovers dodged, per-key & per-model breakdowns, and zero-PII recent activity logs with 1-click receipt verification.
- **Official Zero-Dependency SDKs (`@wireseal/sdk`, `@wireseal/sdk/ai-sdk`, Python `wireseal`):** Apache-2.0, zero runtime dependencies, typed `WiresealResponseMeta` header + SSE trailer parsing, composable modifier builders, and Vercel AI SDK / `openai.OpenAI` helpers.
- **Never-Stop Mode (`wireseal/never-stop` & `:never-stop`), Inline Chains & Saved Combos:** Use `wireseal/never-stop` for an 8-model cross-provider flagship cascade or append `:never-stop` to any model for a deterministic 4-model distinct-provider `402`/`429` peer chain, pass inline comma-separated chains, or save up to `10` reusable `wireseal/combo/<slug>` chains (`8` steps each) — while bare pinned model IDs preserve strict **Zero-Silent-Fallback** (`429`/`503`).
- **Per-Response Ed25519 Receipts, C2SP Merkle Log & Anti-StealC Firewall:** Every reply emits a canonical Ed25519 signature binding requested/served model, upstream provider, token counts, latency, and SHA-256 digests (`X-Wireseal-Receipt-Persisted` indicates D1 persistence: `1%` default sampling, `100%` of incidents, or `100%` when sending `X-Wireseal-Persist-Receipt: true`). Persisted receipts are processed by the RFC 6962 `tlog-tiles` Merkle compactor on a 15-minute cadence (up to `500` persisted receipts per batch) and are verifiable offline via `npx wireseal-verify` or [wireseal.dev/verify](https://wireseal.dev/verify). Validates agent tool calls against declared JSON schemas, blocks SSRF egress, and enforces fail-closed `:zdr` (`HTTP 422`).
- **Universal OpenAI, Anthropic, Responses, MCP, Decision & 8 Multimodal Endpoints:** One `wsl_live_` key routes **94 live-verified strictly-2026 truly `$0.00` recurring free models** (`46` LLMs + `48` Multimodal & Decision, including **14 Calibrated Decision models**) across 13 unified endpoints with 1-Click OAuth and up to `100` AES-256-GCM BYOK vault slots (`0%` markup forever).

<details>
<summary><strong>Supported truly $0.00 recurring zero-card providers, virtual routes &amp; composable modifiers (41 providers)</strong></summary>

<br />

| Group | Providers | Auth &amp; Privacy Highlights |
| :--- | :--- | :--- |
| **1-Click OAuth (Zero Key Paste)** | **OpenRouter Free**, **Kilo Gateway** *(OAuth 2.1 CIMD + Auto-Refresh)*, **BazaarLink**, **OrcaRouter**, **Cloudflare Workers AI** *(OAuth ready + Auto-AccountID)*, **Kado** *(OAuth ready, Ad-Funded `1K RPD`)* | Connect with 1 click; `$0` recurring hard-stop tiers |
| **Zero-Signup Remote Cloud** | **AI Horde** *(remote volunteer GPUs)*, **BlockRun** *(HF0 / NVIDIA Inception)* | 1-click enable without external signup; non-ZDR (auto-blocked by `:zdr`) |
| **ZDR &amp; Core Free BYOK** | **Google AI Studio**, **NVIDIA NIM**, **Groq**, **Requesty**, **Cohere Trial**, **Vaaya** *(+ Kokoro TTS &amp; Whisper STT)*, **CLōD** *(+ daily Image &amp; Video)*, **Nous Portal**, **Munito** *(YC EU ZDR `1M TPD`)*, **TokenRouter** *(PaleBlueDot ZDR)*, **Merkium** *(EU ZDR `30 RPM`)*, **Synap402** *(US ZDR)*, **Moondream** *(HIPAA ZDR `$5/mo`)* | Recurring daily/monthly hard stops; zero credit card |
| **Opt-In Non-ZDR &amp; Data-for-Inference** | **CoArena** *(YC — 4 Free GPT-6 models)*, **DL.new** *(`10M tok/wk`)*, **Kitani** *(Bittensor `200 RPD`)*, **TokenHarbor** *(`60 RPM`)*, **Zro** *(MoonMath)*, **Waterfall** *(`16` free models)*, **LLMTR** *(`14` free models)*, **Gonka Broker** *(`1.2M/mo`)*, **Runcrate** *(weekly)*, **Routeway** *(`200 RPD`)*, **OpenTyphoon** *(`200 RPM`)*, **Plugsky**, **Malibu** *(`1M TPD`)*, **FreeInference** *(Harvard `1M` ctx)* | Explicit compliance disclosure; pair with `:redact` for safe real-code prompts; fail-closed `HTTP 422` when `:zdr` is active |
| **Opt-In Regional Pools** | **AMD Token Factory** *(ROCm ZDR)*, **ModelScope** *(`2,000 RPD`)* | Regional compliance disclosure required |
| **Recurring Audio Media** | **ElevenLabs** *(`10K cr/mo`)*, **Cartesia** *(`20K cr/mo`)*, **Inworld AI** *(`70 min/mo`)*, **Fish Audio** *(`8K cr/mo` `s3-pro-free`)* | Monthly recurring TTS/STT; zero credit card |

**Virtual routes:** `wireseal/never-stop`, `wireseal/auto`, `wireseal/auto-code`, `wireseal/flagship`, `wireseal/subagent`, `wireseal/reasoning`, `wireseal/coding`, `wireseal/vision`, `wireseal/fast`, `wireseal/decision`, `wireseal/image`, `wireseal/tts`, `wireseal/stt`, `wireseal/embed`, `wireseal/rerank`, `wireseal/3d`, `wireseal/ocr`, `wireseal/combo/<slug>`.

**All 8 composable V5.0 modifiers (any order):** `:zdr`, `:fast`, `:fallback`, `:never-stop`, `:redact`, `:compact`, `:online`, `:cache` — plus request-body `provider: { order, ignore, only, sort, allow_fallbacks }` and `X-Wireseal-Session-Id`. See the complete live reference at [wireseal.dev/llms-full.txt](https://wireseal.dev/llms-full.txt).

</details>

---

## Architecture

```mermaid
flowchart LR
    Client["Client / Agent<br/>@wireseal/sdk · Python · Claude Code · Cursor"] -->|"OpenAI / Anthropic / MCP"| Gateway["Wireseal V5.0 Gateway<br/>Hono Worker · :redact · :compact · :cache · :online<br/>Scoped Keys · DO 30d Analytics · Anti-StealC · Ed25519"]
    Gateway -->|"User BYOK / PKCE<br/>0% Markup · Sticky Cache"| Upstreams["41 Zero-Card $0 Providers · 94 Models<br/>LLMs · GPT-6 · Decision · Image · Audio · 3D · RAG"]
    Gateway -->|"Receipts + Telemetry"| Store["D1 + Neon Postgres<br/>C2SP tlog-tiles"]
    Verifier["Wireseal Verifier<br/>15m Merkle Compactor"] <-->|"RPC"| Store
    Gateway <-->|"Service Binding"| Verifier
    Web["Next.js 16 Portal<br/>wireseal.dev · Scoped Keys · 30d Analytics"] <--> Store
    CLI["wireseal-verify CLI<br/>Apache-2.0 · 0 Deps"] -->|"Offline JWKS + Merkle"| Gateway
```

---

## Self-Hosting

The cost-hardened `v5.0.0` stack runs on **Cloudflare Workers Free + [Neon Serverless Postgres](https://neon.com) Free (`$0/mo` up to ~`48K req/day`)**.

### Recommended Database: [Neon Serverless Postgres](https://neon.com)

Wireseal's auth, scoped virtual API keys, encrypted BYOK vault, routing combos, and telemetry schema ([`packages/db/src/schema.ts`](packages/db/src/schema.ts)) are built directly for **[Neon Serverless Postgres](https://neon.com)** via `@neondatabase/serverless`, Drizzle ORM, and Cloudflare Hyperdrive:

1. Create a free project at [neon.com](https://neon.com) with a `main` branch (and an isolated `staging` branch using Neon database branching).
2. Copy your pooled `DATABASE_URL` and direct `DATABASE_URL_UNPOOLED` connection strings into `.env.local` (see [`.env.example`](.env.example)).
3. Push the Drizzle schema with `pnpm --filter @wireseal/db db:push`.

**Prerequisites:** `Node >= 20`, `pnpm 12.x`.

```bash
git clone https://github.com/arshiaxbt/wireseal.git
cd wireseal
pnpm install
cp .env.example .env.local

# Verify OSS boundaries, TypeScript types, test suites, and production builds
pnpm run check:oss && pnpm typecheck && pnpm test && pnpm build

# Start local development
pnpm dev
```

<details>
<summary><strong>Cloudflare Workers + Neon Postgres deployment steps</strong></summary>

<br />

1. **Provision Cloudflare Free resources & initialize D1 schema:** Create D1 (`wireseal-receipts`), KV (`GATEWAY_KV`), SQLite Durable Object (`QuotaCoordinatorDO`), Hyperdrive (`NEON_HD`), Analytics Engine dataset, and Turnstile widget, then initialize the D1 receipt & Merkle schema:
   ```bash
   npx wrangler d1 execute wireseal-receipts --remote --file=packages/db/src/d1-receipt-schema.sql
   ```
2. **Provision Neon Postgres Free:** Create `main` (and optional `staging`) branches and set `DATABASE_URL` / `DATABASE_URL_UNPOOLED`.
3. **Create gitignored local environment configs** (keeps tracked `wrangler.jsonc` clean of account or resource IDs — copy to `wrangler.staging.local.jsonc` for staging or `wrangler.production.local.jsonc` for production):
   ```bash
   cp apps/gateway/wrangler.jsonc apps/gateway/wrangler.staging.local.jsonc
   cp apps/verifier/wrangler.jsonc apps/verifier/wrangler.staging.local.jsonc
   cp apps/web/wrangler.jsonc apps/web/wrangler.staging.local.jsonc
   # For production, copy the same templates to *.production.local.jsonc
   ```
   `pnpm deploy:staging` picks up `*.staging.local.jsonc` and `pnpm deploy:prod` picks up `*.production.local.jsonc`.
4. **Set Worker secrets (`wrangler secret put`):** `WIRESEAL_ED25519_PRIVATE_KEY`, `WIRESEAL_BYOK_MASTER_KEY`, `WIRESEAL_INTERNAL_SECRET`, `INTERNAL_VERIFIER_SECRET`, `BETTER_AUTH_SECRET`, `TURNSTILE_SECRET_KEY`, and `RESEND_API_KEY`.
5. **Deploy:** `pnpm deploy:staging` or `pnpm deploy:prod`.
6. **Connect MCP clients directly** to `https://api.wireseal.dev/mcp` (Streamable HTTP JSON-RPC 2.0 with `Authorization: Bearer wsl_live_...`) or run `npx --package=wireseal-verify wireseal mcp` for local stdio agents.

</details>

<details>
<summary><strong>Monorepo layout</strong></summary>

<br />

```text
wireseal/
├── apps/
│   ├── gateway/        # Hono Worker: OpenAI/Anthropic/Responses/MCP/Multimodal proxy, :redact/:compact/:cache/:online, DO 30d analytics, Ed25519 signer
│   ├── verifier/       # Worker: 15m C2SP Merkle compactor & authenticity telemetry publisher
│   └── web/            # Next.js 16 (OpenNext Cloudflare): catalog, /verify, /keys (Scoped Keys + 30d Usage Dashboard), /status, /playground, /connect
├── packages/
│   ├── shared/         # Apache-2.0: model catalogs, 8 V5.0 modifiers, Ed25519 receipts, RFC 6962 Merkle, AES-256-GCM, Trust Score
│   ├── sdk/            # Apache-2.0: zero-dependency TypeScript/JS SDK (`@wireseal/sdk`) & Vercel AI SDK helper (`@wireseal/sdk/ai-sdk`)
│   ├── python-sdk/     # Apache-2.0: zero-dependency Python 3.10+ SDK (`wireseal`) & optional `create_openai_client()` helper
│   ├── verify-cli/     # Apache-2.0: standalone zero-dep `wireseal` & `wireseal-verify` CLI
│   └── db/             # AGPL-3.0: Drizzle Neon Postgres, scoped API key metadata helpers, D1 receipt store & R2 NDJSON shards
├── docs/assets/        # Adaptive dark/light banners, animated Stepped Harness Seal (L5) logo, demos & social card
└── scripts/            # SPDX linter, OSS boundary guard & deterministic asset renderer
```

</details>

---

## Licensing & Security

Wireseal uses a Day-1 **Hybrid Open-Core** split so teams can embed the SDKs, verifier, and cryptographic primitives anywhere under Apache-2.0 without copyleft obligations, while the hosted gateway and portal remain transparent AGPL-3.0:

| Path | Package | License | Role |
| :--- | :--- | :--- | :--- |
| `packages/shared` | `@wireseal/shared` | [Apache-2.0](packages/shared/LICENSE) | Model catalogs, Ed25519 receipts, C2SP Merkle proofs, Trust Score |
| `packages/sdk` | `@wireseal/sdk` | [Apache-2.0](packages/sdk/LICENSE) | Zero-dependency TypeScript/JS SDK & Vercel AI SDK (`./ai-sdk`) |
| `packages/python-sdk` | `wireseal` | [Apache-2.0](packages/python-sdk/LICENSE) | Zero-dependency Python 3.10+ SDK & `create_openai_client()` helper |
| `packages/verify-cli` | `wireseal-verify` | [Apache-2.0](packages/verify-cli/LICENSE) | Zero-dependency standalone verifier, `init`, `diff`, and `mcp` CLI |
| `packages/db` | `@wireseal/db` | [AGPL-3.0-only](packages/db/LICENSE) | Drizzle schemas for Neon Postgres, Cloudflare D1 & R2 shards |
| `apps/gateway` | `@wireseal/gateway` | [AGPL-3.0-only](apps/gateway/LICENSE) | Cloudflare Worker OpenAI/Anthropic/MCP/Multimodal proxy, DO limiter, signer |
| `apps/verifier` | `@wireseal/verifier` | [AGPL-3.0-only](apps/verifier/LICENSE) | C2SP Merkle compactor, authenticity probes, Trust Score publisher |
| `apps/web` | `@wireseal/web` | [AGPL-3.0-only](apps/web/LICENSE) | Next.js 16 developer portal, Scoped Keys, 30d Usage Dashboard (`EN/FA/ZH/ES`) |

- **No-Core-Gutting Pledge:** All core gateway, Ed25519 signing, C2SP Merkle logging, `0%`-markup BYOK vault, `:redact`/`:compact`/`:cache`/`:online`, Anti-StealC firewall, and portal features remain open source forever ([CONTRIBUTING.md](CONTRIBUTING.md#no-core-gutting-pledge)).
- **Trademarks:** Forks and third-party hosted deployments must rename and remove official Wireseal branding per [TRADEMARK.md](TRADEMARK.md).
- **Contributions & Security:** Contributors retain copyright under Harmony-1.0 ([CLA.md](CLA.md)). Report vulnerabilities privately via [SECURITY.md](SECURITY.md) (48h triage SLA), or follow updates on [@Wireseal](https://x.com/Wireseal).
