<div align="center">

<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="docs/assets/wireseal-logo-static.png">
  <source srcset="docs/assets/wireseal-logo-animated.gif" type="image/gif">
  <img alt="Wireseal Stepped Harness Seal emblem" src="docs/assets/wireseal-logo-static.png" width="52">
</picture>

<h1>Wireseal</h1>

<p>
  <strong>Free AI APIs. Cryptographically sealed.</strong><br />
  Open-source OpenAI, Anthropic, Responses, MCP, Decision, and multimodal gateway across 19 truly $0.00 recurring zero-card providers (83 verified 2026 models) — with Ed25519 receipts, C2SP Merkle logs, Anti-StealC tool firewall, inline auto-switch chains, Zero-Key Local Mode (Chrome AI / Ollama / LM Studio), and 0% BYOK markup.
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
> **Status (`v4.0`):** Actively maintained and live at [wireseal.dev](https://wireseal.dev) (`https://api.wireseal.dev/v1`). 100% truly `$0.00` recurring free tiers — zero credit cards, zero finite starter-credit traps, `0%` BYOK markup, and `0` operator inference spend.

---

## Quickstart

Issue a free `wsl_live_` key in 1 click at [wireseal.dev/keys](https://wireseal.dev/keys) (OpenRouter Free OAuth PKCE — works at `$0` budget — or any of 18 free recurring BYOK providers, or test instantly with zero keys in [wireseal.dev/playground](https://wireseal.dev/playground) via Chrome Built-in AI / local Ollama / LM Studio), then route with **Never-Stop Mode** (`wireseal/never-stop` or `<model>:never-stop`) or wire up Claude Code directly:

```bash
# 1. OpenAI-compatible request with Never-Stop Mode (automatic 402/429 cross-provider failover)
curl https://api.wireseal.dev/v1/chat/completions \
  -H "Authorization: Bearer $WIRESEAL_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "model": "wireseal/never-stop",
    "messages": [{"role": "user", "content": "Write a minimal RFC 6962 leaf hash in TypeScript."}]
  }'

# 2. Auto-configure Claude Code (/v1/messages), Cursor, Cline, OpenCode, or .env (--never-stop on by default)
npx --package=wireseal-verify wireseal init --client claude-code

# 3. Start the local stdio MCP bridge for coding agents
npx --package=wireseal-verify wireseal mcp
```

Verify receipts offline, inspect the C2SP Merkle log for split-view equivocation, or audit an upstream provider for silent swaps — **no signup and zero runtime npm dependencies** (`Node >= 20`):

```bash
# Verify the append-only C2SP Merkle transparency log & detect split-view tampering
npx wireseal-verify log-verify --api https://api.wireseal.dev

# Verify any Ed25519 receipt offline against published JWKS
npx wireseal-verify receipt rcpt_01JWG8K4Q9 --api https://api.wireseal.dev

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

Most free AI proxies and multi-model routers are opaque black boxes: silent model downgrades, stealth quantization, and unverified Zero-Data-Retention claims are impossible to prove, while commercial gateways take a cut on your own BYOK keys.

| Capability | **Wireseal** | OpenRouter | LiteLLM | One-API |
| :--- | :---: | :---: | :---: | :---: |
| Never-Stop Mode (`wireseal/never-stop`, `:never-stop`) + chains (`402`/`429`) | **Yes** (built-in) | Partial | Manual | Manual |
| Per-response Ed25519 cryptographic receipts | **Yes** (header + SSE) | No | No | No |
| RFC 6962 / C2SP Merkle log (`tlog-tiles`) | **Yes** (15m compactor) | No | No | No |
| Offline verifier CLI (`0` runtime deps) | **Yes** (`Apache-2.0`) | No | No | No |
| Anti-StealC tool-call firewall + fail-closed `:zdr` | **Yes** (built-in) | No | Plugin / EE | No |
| Multi-key BYOK vault rotation (`AES-256-GCM`) | **Up to 60 slots** | Limited | Manual | Manual |
| BYOK markup / overage fee | **`0%` forever** | `5%` overage | `0%` (self-host) | `0%` (self-host) |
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

- **Never-Stop Mode (`wireseal/never-stop` & `:never-stop`):** Use `model: "wireseal/never-stop"` for an 8-model cross-provider flagship cascade (with trivial-turn offloading off single-pool quotas), or append `:never-stop` to any model (e.g. `google/gemini-helium:never-stop`) or pass `X-Wireseal-Never-Stop: true` to expand automatically into a deterministic 4-model distinct-provider peer chain on `HTTP 402`/`429` (combinable with fail-closed `:zdr`). Every Never-Stop response emits `X-Wireseal-Never-Stop-Active: true` and signs `neverStopActive: true` inside its Ed25519 receipt, while bare pinned model IDs preserve strict **Zero-Silent-Fallback** (`429`/`503`).
- **Inline Auto-Switch Model Chains & Custom Combos:** Pass comma-separated fallback chains directly in `model` (e.g. `google/gemini-helium,z-ai/glm-5.3:free,thinkingmachines/inkling-2-small`) or save up to `10` reusable `wireseal/combo/<slug>` chains (`8` steps each) in [wireseal.dev/keys](https://wireseal.dev/keys). On `HTTP 402` or `429`, Wireseal applies a temporary cooldown and fails over transparently — while single-model requests enforce strict **Zero-Silent-Fallback** (`429`/`503`) unless `:never-stop` or `:fallback` is explicitly enabled.
- **Per-Response Ed25519 Receipts & C2SP Merkle Log:** Every reply emits a canonical Ed25519 signature (`X-Wireseal-Signature` on sync responses, signed receipt metadata on streams) binding requested model, served model, upstream provider, token counts, latency, and SHA-256 request/response digests. Persisted digests compact every 15 minutes into an RFC 6962 `tlog-tiles` Merkle log, verifiable offline via `npx wireseal-verify` or [wireseal.dev/verify](https://wireseal.dev/verify) with zero prompt storage.
- **Anti-StealC Tool-Call Firewall & Fail-Closed `:zdr`:** Validates emitted agent tool calls against caller-declared JSON schemas to block undeclared or prompt-injected invocations, blocks SSRF egress, and enforces fail-closed Zero-Data-Retention (`HTTP 422`) whenever `:zdr` or `X-Wireseal-Zdr-Only: true` is active.
- **Universal OpenAI, Anthropic, Responses, MCP, Decision & 8 Multimodal Endpoints:** One `wsl_live_` key routes **83 live-verified strictly-2026 truly `$0.00` recurring free models** (`38` LLMs + `45` Multimodal & Decision, including **14 Calibrated Decision models**) across OpenAI Chat Completions (`/v1/chat/completions`), OpenAI Responses (`/v1/responses`), Anthropic Messages (`/v1/messages` for Claude Code), Streamable HTTP MCP (`/mcp`), Calibrated Decisions (`/v1/decisions`), Image (`/v1/images/generations`), Audio TTS/STT (`/v1/audio/speech`, `/v1/audio/transcriptions`), Embeddings (`/v1/embeddings`), Rerank (`/v1/rerank`), OCR (`/v1/ocr`), 3D (`/v1/3d/generations`), and Video (`/v1/videos/generations`).
- **Zero-Key Local Playground (`$0.00` Forever):** Run models directly in the browser via Chrome Built-in AI (`window.LanguageModel`) or connect straight from your browser to local **Ollama** (`127.0.0.1:11434/v1`) or **LM Studio** (`127.0.0.1:1234/v1`) with zero API keys and zero server proxying.
- **Multi-Key BYOK Vault Rotation (`0%` Markup Forever):** Store up to `60` AES-256-GCM encrypted credentials across `19` truly `$0.00` recurring zero-card providers with round-robin cooldown rotation, decrypting only in Worker RAM per request — or bypass vault storage completely via the stateless `X-Provider-Key` header.

<details>
<summary><strong>Supported truly $0.00 recurring zero-card providers &amp; virtual routes (19 providers)</strong></summary>

<br />

| Provider | Auth Mode | Free-Tier Highlights (Recurring Hard Stop) |
| :--- | :--- | :--- |
| **OpenRouter Free** | 1-Click OAuth PKCE / BYOK | Curated `:free` flagship, embeddings & decisions (`20 RPM / 50–1,000 RPD`, works at `$0` budget, ZDR) |
| **Google AI Studio** | Free API Key (BYOK) | Gemini Helium/4/3.8/3.6/3.5, Gemma 4, TTS, `gemini-transcribe-1`, `gemini-embedding-2` & Decisions (Midnight PT) |
| **NVIDIA NIM** | Free Developer Key (BYOK) | `Inkling-2`, `Kimi K3.1 Pro`, `Laguna XS 2.1`, Nemotron 3/3.5, FLUX.3 Klein, `TRELLIS` 3D, Cosmos & OCR |
| **Groq** | Free API Key (BYOK) | Ultra-low-latency LPU inference (`qwen3.8-27b`), `whisper-large-v3-turbo` STT & `Orpheus` TTS (ZDR) |
| **Cloudflare Workers AI** | User BYOK (`accountId:token`) | `10,000 Neurons/day` ZDR hard stop: `FLUX.2 [dev]`/Klein, Deepgram `Nova-3`/`Aura-2`, `Moondream 3.1`, `Clef` & `Clairic` Decisions |
| **Kilo Gateway** | Free API Key (BYOK) | Curated `$0.00` coding & reasoning endpoints (`isFree: true`, ZDR) |
| **Requesty** | Free API Key (BYOK) | EU-hosted `$0` fallback pool (`20 RPM / 200 RPD`, resets `00:00 UTC`) |
| **Cohere Trial** | Free Trial Key (BYOK) | `Command A+`, `North Mini Code 1.0`, `Embed v5.0` & `Rerank v5.0` (`1,000 req/mo` recurring, non-commercial) |
| **Vaaya** | Free API Key (BYOK) | `DeepSeek V4.1 Flash`, `Gemma 4 26B` & `Qwen3 Embedding 8B` (`30 RPM / 200K TPD` + `1M` embed, ZDR, `18:30 UTC`) |
| **Clod** | Free API Key (BYOK) | `Gemma 4 31B` daily pool (`50 RPD / 200K TPD`, ZDR, email-only, `00:00 UTC`) |
| **FreeInference** *(opt-in)* | Free API Key (BYOK) | Harvard SEAS MadSys Lab 1M-context daily pool (`Qwen4 35B`, `DeepSeek V4.1 Flash`, `GLM-5.3 Flash`; academic logging disclosure) |
| **OrcaRouter** | Free API Key (BYOK) | `DeepSeek V4.1 Flash 1214` & `GLM-5.3 Flash` (`10 RPM / 50 RPD`, `00:00 UTC`) |
| **BazaarLink** | Free API Key (BYOK) | `DeepSeek V4.1 Flash`, `Nemotron 3.5 Lightning` & `Beam` (`10 RPM / 60 units/day`, `00:00 UTC`) |
| **Nous Portal** | Free API Key (BYOK) | `Solar Mini 4.5` fast pool (`~50 RPM / 500K TPM`, Rolling 24h, ZDR opt-out) |
| **AMD Token Factory** *(opt-in)* | Free API Key (BYOK) | AMD ROCm daily points (`Hy4-Flash`, `DeepSeek V4.1 Flash 1214`, `Qwen4 35B`, `GLM-5.3 Flash`, `Gemma 4 31B`, ZDR, `00:00 CST`) |
| **ModelScope** *(opt-in)* | Free Token (BYOK) | `2,000 req/day` (`500/model/day`) for `DeepSeek V4 Pro`, `Qwen3.5 397B`, `MiniMax M3` & `Kimi K3.1 Pro` |
| **ElevenLabs** | Free API Key (BYOK) | `eleven_v3` TTS & `Scribe v3` STT (`10K credits/mo` recurring, non-commercial) |
| **Cartesia** | Free API Key (BYOK) | `Sonic 3.6` TTS & `Ink 2` STT (`20K credits/mo` recurring, non-commercial) |
| **Inworld AI** | Free Basic Key (BYOK) | `Inworld TTS-2` real-time conversational speech (`70 min/mo` TTS recurring) |

**Virtual routes & modifiers:** `wireseal/never-stop`, `wireseal/auto`, `wireseal/auto-code`, `wireseal/flagship`, `wireseal/subagent`, `wireseal/reasoning`, `wireseal/coding`, `wireseal/vision`, `wireseal/fast`, `wireseal/decision`, `wireseal/image`, `wireseal/tts`, `wireseal/stt`, `wireseal/embed`, `wireseal/rerank`, `wireseal/3d`, `wireseal/ocr`, `wireseal/combo/<slug>`, plus `:never-stop`, `:zdr`, `:fast`, and `:fallback` (and request header `X-Wireseal-Never-Stop: true` / response header `X-Wireseal-Never-Stop-Active: true`). See the live catalog at [wireseal.dev/llms-full.txt](https://wireseal.dev/llms-full.txt).

</details>

---

## Architecture

```mermaid
flowchart LR
    Client["Client / Agent<br/>Claude Code · Cursor · SDK"] -->|"OpenAI / Anthropic / MCP"| Gateway["Wireseal Gateway<br/>Hono Worker · DO Limiter<br/>Anti-StealC · Ed25519"]
    Gateway -->|"User BYOK / PKCE<br/>0% Markup"| Upstreams["19 Zero-Card $0 Providers · 83 Models<br/>LLMs · Decision · Image · Audio · 3D · RAG"]
    Gateway -->|"Receipts + Telemetry"| Store["D1 + Neon Postgres<br/>C2SP tlog-tiles"]
    Verifier["Wireseal Verifier<br/>15m Merkle Compactor"] <-->|"RPC"| Store
    Gateway <-->|"Service Binding"| Verifier
    Web["Next.js 16 Portal<br/>wireseal.dev"] <--> Store
    CLI["wireseal-verify CLI<br/>Apache-2.0 · 0 Deps"] -->|"Offline JWKS + Merkle"| Gateway
```

---

## Self-Hosting

The cost-hardened `v4.0` stack runs on **Cloudflare Workers Free + Neon Postgres Free (`$0/mo` up to ~`48K req/day`)**.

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

1. **Provision Cloudflare Free resources:** Create D1 (`wireseal-receipts`), KV (`GATEWAY_KV`), SQLite Durable Object (`QuotaCoordinatorDO`), Hyperdrive (`NEON_HD`), Analytics Engine dataset, and Turnstile widget.
2. **Provision Neon Postgres Free:** Create `main` (and optional `staging`) branches and set `DATABASE_URL` / `DATABASE_URL_UNPOOLED`.
3. **Create gitignored local environment configs** (keeps tracked `wrangler.jsonc` clean of account or resource IDs):
   ```bash
   cp apps/gateway/wrangler.jsonc apps/gateway/wrangler.staging.local.jsonc
   cp apps/verifier/wrangler.jsonc apps/verifier/wrangler.staging.local.jsonc
   cp apps/web/wrangler.jsonc apps/web/wrangler.staging.local.jsonc
   ```
   `pnpm deploy:staging` and `pnpm deploy:prod` automatically pick up local `.local.jsonc` configs when present.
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
│   ├── gateway/        # Hono Worker: OpenAI/Anthropic/Responses/MCP/Multimodal proxy, DO limiter, Ed25519 signer
│   ├── verifier/       # Worker: 15m C2SP Merkle compactor & authenticity telemetry publisher
│   └── web/            # Next.js 16 (OpenNext Cloudflare): catalog, /verify, /keys, /status, /playground, /connect
├── packages/
│   ├── shared/         # Apache-2.0: model catalogs, Ed25519 receipts, RFC 6962 Merkle, AES-256-GCM, Trust Score
│   ├── verify-cli/     # Apache-2.0: standalone zero-dep `wireseal` & `wireseal-verify` CLI
│   └── db/             # AGPL-3.0: Drizzle Neon Postgres, D1 receipt store & R2 NDJSON shard archive
├── docs/assets/        # Adaptive dark/light banners, animated Stepped Harness Seal (L5) logo, demos & social card
└── scripts/            # SPDX linter, OSS boundary guard & deterministic asset renderer
```

</details>

---

## Licensing & Security

Wireseal uses a Day-1 **Hybrid Open-Core** split so teams can embed the verifier and cryptographic SDK anywhere under Apache-2.0 without copyleft obligations, while the hosted gateway and portal remain transparent AGPL-3.0:

| Path | Package | License | Role |
| :--- | :--- | :--- | :--- |
| `packages/shared` | `@wireseal/shared` | [Apache-2.0](packages/shared/LICENSE) | Model catalogs, Ed25519 receipts, C2SP Merkle proofs, Trust Score |
| `packages/verify-cli` | `wireseal-verify` | [Apache-2.0](packages/verify-cli/LICENSE) | Zero-dependency standalone verifier, `init`, `diff`, and `mcp` CLI |
| `packages/db` | `@wireseal/db` | [AGPL-3.0-only](packages/db/LICENSE) | Drizzle schemas for Neon Postgres, Cloudflare D1 & R2 shards |
| `apps/gateway` | `@wireseal/gateway` | [AGPL-3.0-only](apps/gateway/LICENSE) | Cloudflare Worker OpenAI/Anthropic/MCP/Multimodal proxy, DO limiter, signer |
| `apps/verifier` | `@wireseal/verifier` | [AGPL-3.0-only](apps/verifier/LICENSE) | C2SP Merkle compactor, authenticity probes, Trust Score publisher |
| `apps/web` | `@wireseal/web` | [AGPL-3.0-only](apps/web/LICENSE) | Next.js 16 developer portal, BYOK vault UI, Better Auth (`EN/FA/ZH/ES`) |

- **No-Core-Gutting Pledge:** All core gateway, Ed25519 signing, C2SP Merkle logging, `0%`-markup BYOK vault, Anti-StealC firewall, and portal features remain open source forever ([CONTRIBUTING.md](CONTRIBUTING.md#no-core-gutting-pledge)).
- **Trademarks:** Forks and third-party hosted deployments must rename and remove official Wireseal branding per [TRADEMARK.md](TRADEMARK.md).
- **Contributions & Security:** Contributors retain copyright under Harmony-1.0 ([CLA.md](CLA.md)). Report vulnerabilities privately via [SECURITY.md](SECURITY.md) (48h triage SLA), or follow updates on [@Wireseal](https://x.com/Wireseal).
