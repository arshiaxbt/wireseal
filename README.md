<div align="center">

<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="docs/assets/wireseal-logo-static.png">
  <source srcset="docs/assets/wireseal-logo-animated.gif" type="image/gif">
  <img alt="Wireseal Stepped Harness Seal emblem" src="docs/assets/wireseal-logo-static.png" width="52">
</picture>

<h1>Wireseal</h1>

<p>
  <strong>Free AI APIs. Cryptographically sealed.</strong><br />
  Open-source OpenAI, Anthropic, Responses, MCP, Decision, and multimodal gateway across 41 truly $0.00 recurring zero-card providers (94 verified 2026 models) — with 1-Click OAuth (OpenRouter, Kilo Gateway, BazaarLink, OrcaRouter), Ed25519 receipts, C2SP Merkle logs, Anti-StealC tool firewall, inline auto-switch chains, and 0% BYOK markup.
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
> **Status (`v4.1`):** Actively maintained and live at [wireseal.dev](https://wireseal.dev) (`https://api.wireseal.dev/v1`). 100% truly `$0.00` recurring free tiers across **41 zero-card providers** (`94` verified 2026 models) — with 1-Click OAuth PKCE/CIMD, zero credit cards, zero finite starter-credit traps, `0%` BYOK markup, and `0` operator inference spend.

---

## Quickstart

Issue a free `wsl_live_` key in 1 click at [wireseal.dev/keys](https://wireseal.dev/keys) via **1-Click OAuth** (**OpenRouter Free**, **Kilo Gateway**, **BazaarLink**, **OrcaRouter**), zero-signup remote cloud pools (**AI Horde**, **BlockRun**), or any of 35+ free recurring BYOK pools (including ZDR & opt-in Data-for-Inference providers like **CoArena** with 4 free GPT-6 models), then route with **Never-Stop Mode** (`wireseal/never-stop` or `<model>:never-stop`) or wire up Claude Code directly:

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
| Multi-key BYOK vault rotation (`AES-256-GCM`) | **Up to 100 slots** | Limited | Manual | Manual |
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
- **Universal OpenAI, Anthropic, Responses, MCP, Decision & 8 Multimodal Endpoints:** One `wsl_live_` key routes **94 live-verified strictly-2026 truly `$0.00` recurring free models** (`46` LLMs — including 4 free GPT-6 models via opt-in CoArena — + `48` Multimodal & Decision, including **14 Calibrated Decision models**) across OpenAI Chat Completions (`/v1/chat/completions`), OpenAI Responses (`/v1/responses`), Anthropic Messages (`/v1/messages` for Claude Code), Streamable HTTP MCP (`/mcp`), Calibrated Decisions (`/v1/decisions`), Image (`/v1/images/generations`), Audio TTS/STT (`/v1/audio/speech`, `/v1/audio/transcriptions`), Embeddings (`/v1/embeddings`), Rerank (`/v1/rerank`), OCR (`/v1/ocr`), 3D (`/v1/3d/generations`), and Video (`/v1/videos/generations`).
- **1-Click OAuth & Multi-Key BYOK Vault Rotation (`0%` Markup Forever):** Connect in 1 click via OAuth PKCE/CIMD (**OpenRouter**, **Kilo Gateway** with atomic rotating refresh, **BazaarLink**, **OrcaRouter**, plus env-ready **Cloudflare** & **Kado**), enable zero-signup remote cloud pools (**AI Horde**, **BlockRun**), or store up to `100` AES-256-GCM encrypted credentials across `41` truly `$0.00` recurring zero-card providers with round-robin cooldown rotation, decrypting only in Worker RAM per request — or bypass vault storage completely via the stateless `X-Provider-Key` header.

<details>
<summary><strong>Supported truly $0.00 recurring zero-card providers &amp; virtual routes (41 providers)</strong></summary>

<br />

| Group | Providers | Auth &amp; Privacy Highlights |
| :--- | :--- | :--- |
| **1-Click OAuth (Zero Key Paste)** | **OpenRouter Free**, **Kilo Gateway** *(OAuth 2.1 CIMD + Auto-Refresh)*, **BazaarLink**, **OrcaRouter**, **Cloudflare Workers AI** *(OAuth ready + Auto-AccountID)*, **Kado** *(OAuth ready, Ad-Funded `1K RPD`)* | Connect with 1 click; `$0` recurring hard-stop tiers |
| **Zero-Signup Remote Cloud** | **AI Horde** *(remote volunteer GPUs)*, **BlockRun** *(HF0 / NVIDIA Inception)* | 1-click enable without external signup; non-ZDR (auto-blocked by `:zdr`) |
| **ZDR &amp; Core Free BYOK** | **Google AI Studio**, **NVIDIA NIM**, **Groq**, **Requesty**, **Cohere Trial**, **Vaaya** *(+ Kokoro TTS &amp; Whisper STT)*, **CLōD** *(+ daily Image &amp; Video)*, **Nous Portal**, **Munito** *(YC EU ZDR `1M TPD`)*, **TokenRouter** *(PaleBlueDot ZDR)*, **Merkium** *(EU ZDR `30 RPM`)*, **Synap402** *(US ZDR)*, **Moondream** *(HIPAA ZDR `$5/mo`)* | Recurring daily/monthly hard stops; zero credit card |
| **Opt-In Non-ZDR &amp; Data-for-Inference** | **CoArena** *(YC — 4 Free GPT-6 models)*, **DL.new** *(`10M tok/wk`)*, **Kitani** *(Bittensor `200 RPD`)*, **TokenHarbor** *(`60 RPM`)*, **Zro** *(MoonMath)*, **Waterfall** *(`16` free models)*, **LLMTR** *(`14` free models)*, **Gonka Broker** *(`1.2M/mo`)*, **Runcrate** *(weekly)*, **Routeway** *(`200 RPD`)*, **OpenTyphoon** *(`200 RPM`)*, **Plugsky**, **Malibu** *(`1M TPD`)*, **FreeInference** *(Harvard `1M` ctx)* | Explicit compliance disclosure; fail-closed `HTTP 422` when `:zdr` is active |
| **Opt-In Regional Pools** | **AMD Token Factory** *(ROCm ZDR)*, **ModelScope** *(`2,000 RPD`)* | Regional compliance disclosure required |
| **Recurring Audio Media** | **ElevenLabs** *(`10K cr/mo`)*, **Cartesia** *(`20K cr/mo`)*, **Inworld AI** *(`70 min/mo`)*, **Fish Audio** *(`8K cr/mo` `s3-pro-free`)* | Monthly recurring TTS/STT; zero credit card |

**Virtual routes & modifiers:** `wireseal/never-stop`, `wireseal/auto`, `wireseal/auto-code`, `wireseal/flagship`, `wireseal/subagent`, `wireseal/reasoning`, `wireseal/coding`, `wireseal/vision`, `wireseal/fast`, `wireseal/decision`, `wireseal/image`, `wireseal/tts`, `wireseal/stt`, `wireseal/embed`, `wireseal/rerank`, `wireseal/3d`, `wireseal/ocr`, `wireseal/combo/<slug>`, plus `:never-stop`, `:zdr`, `:fast`, and `:fallback` (and request header `X-Wireseal-Never-Stop: true` / response header `X-Wireseal-Never-Stop-Active: true`). See the live catalog at [wireseal.dev/llms-full.txt](https://wireseal.dev/llms-full.txt).

</details>

---

## Architecture

```mermaid
flowchart LR
    Client["Client / Agent<br/>Claude Code · Cursor · SDK"] -->|"OpenAI / Anthropic / MCP"| Gateway["Wireseal Gateway<br/>Hono Worker · DO Limiter<br/>Anti-StealC · Ed25519"]
    Gateway -->|"User BYOK / PKCE<br/>0% Markup"| Upstreams["41 Zero-Card $0 Providers · 94 Models<br/>LLMs · GPT-6 · Decision · Image · Audio · 3D · RAG"]
    Gateway -->|"Receipts + Telemetry"| Store["D1 + Neon Postgres<br/>C2SP tlog-tiles"]
    Verifier["Wireseal Verifier<br/>15m Merkle Compactor"] <-->|"RPC"| Store
    Gateway <-->|"Service Binding"| Verifier
    Web["Next.js 16 Portal<br/>wireseal.dev"] <--> Store
    CLI["wireseal-verify CLI<br/>Apache-2.0 · 0 Deps"] -->|"Offline JWKS + Merkle"| Gateway
```

---

## Self-Hosting

The cost-hardened `v4.1` stack runs on **Cloudflare Workers Free + Neon Postgres Free (`$0/mo` up to ~`48K req/day`)**.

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
