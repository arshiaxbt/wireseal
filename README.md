<div align="center">

<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="docs/assets/wireseal-logo-static.png">
  <source srcset="docs/assets/wireseal-logo-animated.gif" type="image/gif">
  <img alt="Wireseal Emerald-Core Seal Prism emblem" src="docs/assets/wireseal-logo-static.png" width="52">
</picture>

<h1>Wireseal</h1>

<p>
  <strong>Free AI APIs. Cryptographically proven.</strong><br />
  Open-source OpenAI, Anthropic, and MCP gateway with Ed25519 receipts, C2SP Merkle logs, Anti-StealC tool firewall, and 0%-markup BYOK routing across 12 zero-card providers.
</p>

<p>
  <a href="LICENSE"><img alt="Server License: AGPL-3.0-only" src="https://img.shields.io/badge/Server-AGPL--3.0--only-18181B?style=flat-square"></a>
  <a href="LICENSE-APACHE-2.0"><img alt="SDK & CLI License: Apache-2.0" src="https://img.shields.io/badge/SDK%20%26%20CLI-Apache--2.0-10B981?style=flat-square"></a>
  <a href="#why-wireseal"><img alt="BYOK Markup: 0% Forever" src="https://img.shields.io/badge/BYOK%20Markup-0%25%20Forever-059669?style=flat-square"></a>
</p>

<p>
  <a href="#quickstart">Quickstart</a> ·
  <a href="#why-wireseal">Why Wireseal</a> ·
  <a href="#portal--capabilities">Capabilities</a> ·
  <a href="#architecture">Architecture</a> ·
  <a href="#licensing">Licensing</a> ·
  <a href="#self-hosting">Self-Host</a>
</p>

</div>

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/hero-dark.png">
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/hero-light.png">
  <img alt="Wireseal — Cryptographically Verified Free AI API Gateway" src="docs/assets/hero-dark.png" width="100%">
</picture>

> [!NOTE]
> **Status (`v3.5`):** Gateway, Verifier, Next.js 16 Portal, and zero-dependency `wireseal-verify` CLI pass `231` automated tests and run live on Cloudflare Workers + Neon Postgres staging (production custom domain & public npm publish pending).

---

## Quickstart

Verify receipts offline, inspect the C2SP Merkle log for split-view tampering, or audit an upstream model for silent swaps — no signup and zero runtime npm dependencies:

```bash
# 1. Verify the C2SP Merkle transparency log & detect split-view equivocation
npx wireseal-verify log-verify

# 2. Verify any Ed25519 receipt offline against published JWKS
npx wireseal-verify receipt rcpt_01JWG8K4Q9 --api https://api.wireseal.dev

# 3. Blind differential audit (--byok stays strictly local)
npx wireseal-verify diff openai/gpt-oss-120b --provider groq --byok "$GROQ_API_KEY"

# 4. Auto-configure Claude Code, OpenCode, Cursor, Cline, or .env
npx wireseal init --client claude-code

# 5. Start the local stdio MCP verification bridge for coding agents
npx wireseal mcp
```

<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="docs/assets/terminal-verify-dark-static.png">
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/terminal-verify-dark.gif" type="image/gif">
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/terminal-verify-light.gif" type="image/gif">
  <img alt="Terminal verification of a Wireseal Ed25519 receipt, C2SP Merkle proof, and Anti-StealC check" src="docs/assets/terminal-verify-dark-static.png" width="100%">
</picture>

---

## Why Wireseal

Most free AI proxies and multi-model routers are opaque black boxes: silent model downgrades, stealth quantization, and unverified Zero-Data-Retention claims are impossible to prove, while commercial gateways charge a markup on your own BYOK keys.

| Capability | **Wireseal** | OpenRouter | LiteLLM | One-API |
| :--- | :---: | :---: | :---: | :---: |
| Per-response Ed25519 receipts | **Yes** (header + SSE) | No | No | No |
| RFC 6962 / C2SP Merkle log | **Yes** (`tlog-tiles`) | No | No | No |
| Offline verifier CLI (`0` deps) | **Yes** (`Apache-2.0`) | No | No | No |
| Anti-StealC tool-call firewall | **Yes** (built-in) | No | Plugin / EE | No |
| BYOK markup / overage fee | **`0%` forever** | `5%` overage | `0%` (self-host) | `0%` (self-host) |
| Zero-card pooling + `402`/`429` failover | **18 providers / 80 models** | Single hub | Manual | Manual |
| Runs on Cloudflare + Neon Free (`$0/mo`) | **Yes** (~`48K req/d`) | SaaS only | VPS / Docker | VPS / Docker |

> [!IMPORTANT]
> **Zero Operator AI Spend:** Wireseal is not a credit reseller and never pools operator-funded keys. You connect your own free-tier OAuth PKCE or BYOK credentials inside an AES-256-GCM encrypted vault, and all upstream free-tier limits remain strictly yours.

---

## Portal & Capabilities

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/preview-dark.png">
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/preview-light.png">
  <img alt="Wireseal Portal — Curated 80 verified free 2026 models (LLMs, Image, Audio, 3D, RAG) with signature inspector" src="docs/assets/preview-dark.png" width="100%">
</picture>

- **Ed25519 Cryptographic Receipts:** Every response (sync header or SSE trailer) is sealed with a canonical Ed25519 signature binding requested model, served model, upstream provider, token counts, latency, and SHA-256 request/response digests — verifiable offline via `/.well-known/wireseal-jwks.json` with zero plaintext prompt storage.
- **C2SP Merkle Transparency Log:** Receipt digests compact every 15 minutes into an append-only RFC 6962 `tlog-tiles` Merkle tree with signed checkpoints for independent inclusion proofs and equivocation checks.
- **Anti-StealC Firewall & ZDR Guard:** Validates emitted agent tool calls against declared JSON schemas to block undeclared or injected invocations, blocks SSRF egress, and enforces `X-Wireseal-Zdr-Only: true` routing.
- **18 Zero-Card Providers & Multimodal Auto-Failover:** Unified OpenAI, Anthropic, Responses, MCP, Image (`/v1/images/generations`), Audio TTS/STT (`/v1/audio/speech`, `/v1/audio/transcriptions`), Embeddings (`/v1/embeddings`), Rerank (`/v1/rerank`), OCR (`/v1/ocr`), 3D (`/v1/3d/generations`), and Video (`/v1/videos/generations`) routing across **80 strictly-2026 live-verified free models** (`45` LLMs + `35` Image/Audio/3D/RAG) with multi-key rotation, proactive rate-limit steering, `HTTP 402/429` failover cooldowns, and custom combos (`wireseal/combo/*`).

<details>
<summary><strong>Supported zero-card providers &amp; virtual routes (18 providers)</strong></summary>

<br />

| Provider | Auth Mode | Highlights |
| :--- | :--- | :--- |
| **OpenRouter** | 1-Click OAuth PKCE / BYOK | Curated `:free` flagship & coding catalog |
| **Pollinations BYOP** | 1-Click OAuth BYOP / BYOK | Zero-card frontier models + `402` auto-failover |
| **NVIDIA NIM** | Free Developer Key (BYOK) | High-speed open-weight models (Nemotron, DeepSeek, Qwen) |
| **Google AI Studio** | Free API Key (BYOK) | Gemini & Gemma 1M-context multimodal models |
| **Groq** | Free API Key (BYOK) | Ultra-low-latency LPU inference (`Qwen3.8 27B` at `450 t/s`) |
| **Kilo Gateway** | Free API Key (BYOK) | Curated zero-cost coding & reasoning endpoints |
| **SambaNova** | Free API Key (BYOK) | Fast RDU inference for open-weight models |
| **Cloudflare Workers AI** | User BYOK (`accountId:token`) | Strictly user-scoped SSRF-guarded BYOK (zero operator `[ai]`) |
| **Requesty** | Free API Key (BYOK) | Multi-model zero-cost fallback pool |
| **Z.ai International** | Free API Key (BYOK) | GLM flagship & flash models (`1302`/`1305` → `429` failover) |
| **Cohere Trial** | Free Trial Key (BYOK) | Command-A multilingual & tool-use fallback |
| **ModelScope** *(opt-in)* | Free Token (BYOK) | Opt-in regional access for new DeepSeek / Qwen checkpoints |
| **ElevenLabs** | Free API Key (BYOK) | `eleven_v3` expressive TTS (`10K credits/mo`, non-commercial) |
| **Cartesia** | Free API Key (BYOK) | `Sonic 3.6` 45ms Voice-Agent TTS (`20K credits/mo`, zero card) |
| **Inworld AI** | Free Basic Key (BYOK) | `Inworld TTS-2` real-time character & conversational speech |
| **AssemblyAI** | Free API Key (BYOK) | `Universal-3 Pro` STT + diarization (`$50` free starter credit) |
| **Jina AI** | Free API Key (BYOK) | `v5.1 Omni` embeddings, `Reranker v3.5`, `OCR v1` (`10M` tokens ZDR) |
| **Tripo3D v3** | Free API Key (BYOK) | `Tripo v3.5` PBR `.glb` 3D mesh generation (`200 credits/mo` forever) |

**Virtual routes & modifiers:** `wireseal/auto`, `wireseal/auto-code`, `wireseal/subagent`, `wireseal/fast`, `wireseal/image`, `wireseal/tts`, `wireseal/stt`, `wireseal/embed`, `wireseal/rerank`, `wireseal/3d`, `wireseal/ocr`, `wireseal/combo/<slug>`, plus `:zdr`, `:fast`, and `:fallback`.

</details>

---

## Architecture

```mermaid
flowchart LR
    Client["Client / Agent<br/>Claude Code · Cursor · SDK"] -->|"OpenAI / Anthropic / MCP"| Gateway["Wireseal Gateway<br/>Hono Worker · DO Limiter<br/>Anti-StealC · Ed25519"]
    Gateway -->|"User BYOK / PKCE<br/>0% Markup"| Upstreams["18 Zero-Card Providers<br/>80 Verified Free 2026 Models"]
    Gateway -->|"Receipts + Telemetry"| Store["D1 + Neon Postgres<br/>C2SP tlog-tiles"]
    Verifier["Wireseal Verifier<br/>15m Merkle Compactor"] <-->|"RPC"| Store
    Gateway <-->|"Service Binding"| Verifier
    Web["Next.js 16 Portal<br/>Catalog · Keys · Verify"] <--> Store
    CLI["wireseal-verify CLI<br/>Apache-2.0 · 0 Deps"] -->|"Offline JWKS + Merkle"| Gateway
```

---

## Licensing

Wireseal uses a Day-1 **Hybrid Open-Core** split so teams can embed the verifier and cryptographic SDK anywhere under Apache-2.0 without copyleft obligations, while the hosted gateway and web portal remain transparent AGPL-3.0:

| Path | Package | License | Role |
| :--- | :--- | :--- | :--- |
| `packages/shared` | `@wireseal/shared` | [Apache-2.0](packages/shared/LICENSE) | Model catalog, Ed25519 receipts, C2SP Merkle proofs, Trust Score |
| `packages/verify-cli` | `wireseal-verify` | [Apache-2.0](packages/verify-cli/LICENSE) | Zero-dependency standalone verifier, `init`, `diff`, and `mcp` CLI |
| `packages/db` | `@wireseal/db` | [AGPL-3.0-only](packages/db/LICENSE) | Drizzle schemas for Neon Postgres, Cloudflare D1 & R2 shards |
| `apps/gateway` | `@wireseal/gateway` | [AGPL-3.0-only](apps/gateway/LICENSE) | Cloudflare Worker OpenAI/Anthropic/MCP proxy, DO limiter, signer |
| `apps/verifier` | `@wireseal/verifier` | [AGPL-3.0-only](apps/verifier/LICENSE) | C2SP Merkle compactor, authenticity probes, Trust Score publisher |
| `apps/web` | `@wireseal/web` | [AGPL-3.0-only](apps/web/LICENSE) | Next.js 16 developer portal, BYOK vault UI, Better Auth (`EN/FA/ZH/ES`) |

- **No-Core-Gutting Pledge:** All core gateway, Ed25519 signing, C2SP Merkle logging, `0%`-markup BYOK vault, Anti-StealC firewall, and portal features remain open source forever ([CONTRIBUTING.md](CONTRIBUTING.md#no-core-gutting-pledge)).
- **Trademarks:** Forks and third-party hosted deployments must rename and remove official Wireseal branding per [TRADEMARK.md](TRADEMARK.md).
- **Contributions & Security:** Contributors retain copyright under Harmony-1.0 ([CLA.md](CLA.md)). Report vulnerabilities privately via [SECURITY.md](SECURITY.md) (48h triage SLA).

---

## Roadmap & Community

- [x] Dual-protocol OpenAI + Anthropic + Responses + MCP edge gateway with 0%-markup BYOK vault
- [x] Ed25519 signed receipts, C2SP Merkle checkpoints, browser verifier & standalone `wireseal-verify` CLI
- [x] Automatic `402/429` pool failover across 14 zero-card providers & custom `wireseal/combo/*` chains
- [x] Inline catalog comparison, multi-column sorting (`Model`, `Pools`, `Context`, `Speed`), and EN/FA/ZH/ES localization
- [ ] Custom production domain & public GitHub organization release
- [ ] Additional community zero-card provider adapters & provider-health webhooks
- [ ] Public self-hosted verifier mirrors & cross-witness C2SP cosigning

Have a new zero-card free provider adapter, bug report, or verifier idea? Open an issue or pull request using the templates in [`.github/`](.github) and see [CONTRIBUTING.md](CONTRIBUTING.md).

---

## Self-Hosting

The cost-hardened V3.5 architecture runs on **Cloudflare Free + Neon Free (`$0/mo` up to ~`48K req/day`)**.

```bash
git clone https://github.com/wireseal/wireseal.git
cd wireseal
pnpm install
cp .env.example .env.local

# Verify OSS boundaries, types, all 231 tests, and production builds
pnpm run check:oss && pnpm typecheck && pnpm test && pnpm build

# Start local development (Node >= 20, pnpm 12.x)
pnpm dev
```

<details>
<summary><strong>Cloudflare Workers + Neon Postgres deployment steps</strong></summary>

<br />

1. **Provision Cloudflare Free resources:** Create D1 (`wireseal-receipts`), KV (`GATEWAY_KV`), SQLite Durable Object (`QuotaCoordinatorDO`), Hyperdrive (`NEON_HD`), Analytics Engine dataset, and Turnstile widget.
2. **Provision Neon Postgres Free:** Create `main` (and optional `staging`) branches and set `DATABASE_URL` / `DATABASE_URL_UNPOOLED`.
3. **Create gitignored local environment configs** (keeps tracked `wrangler.jsonc` clean of account IDs):
   ```bash
   cp apps/gateway/wrangler.jsonc apps/gateway/wrangler.staging.local.jsonc
   cp apps/verifier/wrangler.jsonc apps/verifier/wrangler.staging.local.jsonc
   cp apps/web/wrangler.jsonc apps/web/wrangler.staging.local.jsonc
   ```
   `pnpm deploy:staging` automatically detects and deploys `wrangler.staging.local.jsonc` when present.
4. **Set Worker secrets (`wrangler secret put`):** `WIRESEAL_ED25519_PRIVATE_KEY`, `WIRESEAL_BYOK_MASTER_KEY`, `WIRESEAL_INTERNAL_SECRET`, `INTERNAL_VERIFIER_SECRET`, `BETTER_AUTH_SECRET`, `TURNSTILE_SECRET_KEY`, and `RESEND_API_KEY`.
5. **Deploy:** `pnpm deploy:staging` or `pnpm deploy:prod`.
6. Optional static-token MCP client template: [docs/mcp-config.example.json](docs/mcp-config.example.json).

</details>

<details>
<summary><strong>Monorepo layout</strong></summary>

<br />

```text
wireseal/
├── apps/
│   ├── gateway/        # Hono Worker: OpenAI/Anthropic/Responses/MCP proxy, DO limiter, Ed25519 signer
│   ├── verifier/       # Worker: 15m C2SP Merkle compactor & passive telemetry publisher
│   └── web/            # Next.js 16 (OpenNext Cloudflare): catalog, /verify, /keys, /status, /playground
├── packages/
│   ├── shared/         # Apache-2.0: catalog, Ed25519 receipts, RFC 6962 Merkle, AES-256-GCM, Trust Score
│   ├── verify-cli/     # Apache-2.0: standalone zero-dep `wireseal` & `wireseal-verify` CLI
│   └── db/             # AGPL-3.0: Drizzle Neon Postgres, D1 receipt store & R2 NDJSON shard archive
├── docs/assets/        # Adaptive dark/light banners, animated Emerald-Core Seal Prism logo, demos & OG card
└── scripts/            # SPDX linter, OSS boundary guard & deterministic asset renderer
```

</details>
