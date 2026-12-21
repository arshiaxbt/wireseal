<div align="center">

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/assets/hero-dark.png">
  <source media="(prefers-color-scheme: light)" srcset="docs/assets/hero-light.png">
  <img alt="Wireseal — Cryptographically Verified Free AI API Gateway with Ed25519 receipts, C2SP Merkle anti-swap proofs, and Anti-StealC firewall" src="docs/assets/hero-dark.png" width="100%">
</picture>

<br />

<picture>
  <source media="(prefers-reduced-motion: reduce)" srcset="docs/assets/wireseal-logo-static.png">
  <source srcset="docs/assets/wireseal-logo-animated.gif" type="image/gif">
  <img alt="Wireseal L6 Threaded Conduit Gate emblem" src="docs/assets/wireseal-logo-static.png" width="56" height="56">
</picture>

### Free AI APIs. Cryptographically proven.

Open-source, dual-protocol (**OpenAI `/v1/chat/completions`** + **Anthropic `/v1/messages`** + **MCP**) AI gateway that seals every response with **Ed25519 receipts**, commits digests to an **RFC 6962 / C2SP Merkle transparency log**, and routes your own **1-click OAuth / BYOK** keys across **12 zero-card providers** at **`0%` markup forever**.

<p>
  <a href="LICENSE"><img alt="Server License: AGPL-3.0-only" src="https://img.shields.io/badge/Server-AGPL--3.0--only-0F172A?style=flat-square&logo=gnu&logoColor=white"></a>
  <a href="LICENSE-APACHE-2.0"><img alt="SDK & CLI License: Apache-2.0" src="https://img.shields.io/badge/SDK%20%26%20CLI-Apache--2.0-10B981?style=flat-square&logo=apache&logoColor=white"></a>
  <a href="#why-wireseal"><img alt="BYOK Markup: 0% Forever" src="https://img.shields.io/badge/BYOK%20Markup-0%25%20Forever-059669?style=flat-square"></a>
  <a href="#architecture"><img alt="Operator AI Spend: $0" src="https://img.shields.io/badge/Operator%20AI%20Spend-%240-0F172A?style=flat-square"></a>
</p>

<p>
  <a href="#30-second-quickstart"><strong>Quickstart</strong></a> ·
  <a href="#why-wireseal"><strong>Why Wireseal</strong></a> ·
  <a href="#core-capabilities"><strong>Capabilities</strong></a> ·
  <a href="#architecture"><strong>Architecture</strong></a> ·
  <a href="#licensing"><strong>Licensing</strong></a> ·
  <a href="#self-hosting--local-development"><strong>Self-Host</strong></a>
</p>

> **Project Status (`v3.5`):** Actively maintained. Gateway, Verifier, Next.js 16 Portal, and zero-dependency `wireseal-verify` CLI pass `231` automated tests and run live on Cloudflare Workers + Neon Postgres staging (`production` custom domain & public npm release pending).

</div>

<br />

<div align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/preview-dark.png">
    <source media="(prefers-color-scheme: light)" srcset="docs/assets/preview-light.png">
    <img alt="Wireseal Portal — Curated 33 verified free models catalog with live signature waveform and cryptographic receipt proof inspector" src="docs/assets/preview-dark.png" width="100%">
  </picture>
</div>

---

## Why Wireseal?

Free AI proxies and multi-model aggregators have a trust problem: opaque routing makes silent model downgrades, stealth quantization, and unverified Zero-Data-Retention (ZDR) claims impossible for callers to catch — while commercial routers tax your own BYOK keys.

| Capability | **Wireseal** | OpenRouter | LiteLLM | One-API / New-API |
| :--- | :---: | :---: | :---: | :---: |
| **Per-response Ed25519 cryptographic receipts** | **Yes** (header + SSE trailer) | No | No | No |
| **Public RFC 6962 / C2SP Merkle transparency log** | **Yes** (`tlog-tiles`) | No | No | No |
| **Offline independent verifier CLI (`0` runtime deps)** | **Yes** (`Apache-2.0`) | No | No | No |
| **Anti-StealC tool-call schema firewall** | **Yes** (built-in) | No | Plugin / EE | No |
| **BYOK markup / overage fee** | **`0%` forever** | `5%` overage | `0%` (self-host) | `0%` (self-host) |
| **Zero-card free pooling + `402`/`429` failover** | **12 providers / 33 models** | Single hub | Manual config | Manual config |
| **Runs on Cloudflare Free + Neon Free (`$0/mo`)** | **Yes** (up to ~`48K req/d`) | SaaS only | Needs VPS/Docker | Needs VPS/Docker |

> **What Wireseal deliberately does *not* do:** Wireseal is **not** a paid credit reseller and **never** pools operator-funded AI keys (`$0` operator AI spend). You connect your own free-tier OAuth PKCE or BYOK keys in an AES-256-GCM encrypted vault, and all upstream free-tier rate limits and terms belong strictly to your connected accounts.

---

## 30-Second Quickstart

Verify receipts, check the C2SP Merkle log for split-view tampering, or audit an upstream endpoint for silent model swaps — **no signup required** and **zero runtime npm dependencies**:

```bash
# 1. Verify the live C2SP Merkle transparency log & detect split-view equivocation
npx wireseal-verify log-verify

# 2. Cryptographically verify any Ed25519 receipt offline against published JWKS
npx wireseal-verify receipt rcpt_01JWG8K4Q9 --api https://api.wireseal.dev

# 3. Blind differential audit (detect silent model swaps; --byok stays strictly local)
npx wireseal-verify diff openai/gpt-oss-120b --provider groq --byok "$GROQ_API_KEY"

# 4. Auto-configure Claude Code, OpenCode, Cursor, Cline, or .env in one command
npx wireseal init --client claude-code

# 5. Start the local stdio MCP verification bridge for AI coding agents
npx wireseal mcp
```

<div align="center">
  <picture>
    <source media="(prefers-color-scheme: dark) and (prefers-reduced-motion: reduce)" srcset="docs/assets/terminal-verify-dark-static.png">
    <source media="(prefers-color-scheme: light) and (prefers-reduced-motion: reduce)" srcset="docs/assets/terminal-verify-light-static.png">
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/terminal-verify-dark.gif" type="image/gif">
    <source media="(prefers-color-scheme: light)" srcset="docs/assets/terminal-verify-light.gif" type="image/gif">
    <img alt="Terminal demo of npx wireseal-verify receipt verifying Ed25519 signature, exact model route, ZDR header, C2SP Merkle proof, and Anti-StealC firewall" src="docs/assets/terminal-verify-dark-static.png" width="920" height="368">
  </picture>
</div>

---

## Core Capabilities

<table>
  <tr>
    <td width="50%" valign="top">
      <h3>Ed25519 Cryptographic Receipts</h3>
      Every response (sync header or SSE trailer) is sealed with a canonical Ed25519 signature binding requested model, served model, upstream provider, token counts, latency, and SHA-256 request/response digests — verifiable offline via <code>/.well-known/wireseal-jwks.json</code> with zero plaintext prompt storage.
    </td>
    <td width="50%" valign="top">
      <h3>C2SP Merkle Transparency Log</h3>
      Receipt digests compact into an append-only RFC 6962 <code>tlog-tiles</code> Merkle tree with signed checkpoints, enabling independent inclusion proofs and split-view equivocation checks via <code>wireseal-verify log-verify</code>.
    </td>
  </tr>
  <tr>
    <td width="50%" valign="top">
      <h3>Anti-StealC Firewall &amp; ZDR Guard</h3>
      Validates emitted agent tool calls against declared schemas to block undeclared or injected tool invocations, guards against SSRF egress, and enforces <code>X-Wireseal-Zdr-Only: true</code> routing for private repositories.
    </td>
    <td width="50%" valign="top">
      <h3>12 Zero-Card Providers · 402/429 Failover</h3>
      Unified routing across 33 live-verified free models with multi-key rotation, proactive rate-limit steering, automatic <code>HTTP 402/429</code> failover cooldowns, custom routing combos (<code>wireseal/combo/*</code>), and native OpenAI, Anthropic, Responses &amp; MCP parity.
    </td>
  </tr>
</table>

<details>
<summary><strong>View all 12 supported zero-card providers &amp; routing primitives</strong></summary>

<br />

| Provider | Auth Mode | Highlights |
| :--- | :--- | :--- |
| **OpenRouter** | 1-Click OAuth PKCE or BYOK | Broad curated `:free` flagship & coding catalog |
| **Pollinations BYOP** | 1-Click OAuth BYOP or BYOK | Zero-card free frontier models + HTTP `402` auto-failover |
| **NVIDIA NIM** | Free Developer Key (BYOK) | High-speed open-weight frontier models (Nemotron, DeepSeek, Qwen) |
| **Google AI Studio** | Free API Key (BYOK) | Gemini & Gemma 1M-context multimodal models |
| **Groq** | Free API Key (BYOK) | Ultra-low-latency LPU inference (`gpt-oss-120b`, Llama, Qwen) |
| **Kilo Gateway** | Free API Key (BYOK) | Curated zero-cost coding & reasoning endpoints |
| **SambaNova** | Free API Key (BYOK) | Fast RDU inference for open-weight models |
| **Cloudflare Workers AI** | User-Owned BYOK (`accountId:token`) | Strictly user-scoped SSRF-guarded BYOK (zero operator `[ai]` bindings) |
| **Requesty** | Free API Key (BYOK) | Multi-model zero-cost fallback pool |
| **Z.ai International** | Free API Key (BYOK) | GLM flagship & flash models with `1302`/`1305` → `429` failover mapping |
| **Cohere Trial** | Free Trial Key (BYOK) | Command-A multilingual & tool-use fallback |
| **ModelScope** *(opt-in)* | Free Token (BYOK) | Opt-in regional access for newly released DeepSeek / Qwen checkpoints |

**Built-in virtual routes & modifiers:** `wireseal/auto`, `wireseal/auto-code`, `wireseal/fast`, `wireseal/combo/<slug>`, plus `:zdr`, `:fast`, and `:fallback` slug modifiers.

</details>

---

## Architecture

```mermaid
flowchart LR
    Client["Client / IDE / Agent\n(Claude Code, OpenCode, Cursor, SDK)"] -->|"OpenAI /v1/chat/completions\nAnthropic /v1/messages\nStreamable HTTP /mcp"| Gateway["Wireseal Gateway\n(Cloudflare Worker + Hono)\n• Anti-StealC Firewall\n• RAM-Batched SQLite DO Limiter\n• AES-256-GCM BYOK Vault\n• Ed25519 Receipt Signer"]
    Gateway -->|"Zero-Card User BYOK / PKCE\n(0% Markup, $0 Operator Spend)"| Upstreams["12 Zero-Card Providers\n(33 Live-Verified Free Models)"]
    Gateway -->|"Incidents + 1% Sample + Opt-In"| Store["Cloudflare D1 + Neon Postgres\nReceipt & C2SP tlog-tiles Store"]
    Verifier["Wireseal Verifier\n(Cloudflare Worker)\n• 15m C2SP Merkle Compaction\n• Passive Trust Score Telemetry"] <-->|"RPC & Compaction"| Store
    Gateway <-->|"Service Binding"| Verifier
    Web["Wireseal Portal\n(Next.js 16 + Better Auth)\n• Catalog, /verify & /status\n• BYOK Vault & API Keys"] <--> Store
    CLI["wireseal-verify CLI\n(Apache-2.0 · 0 Runtime Deps)"] -->|"Offline Ed25519 + RFC 6962\nJWKS & tlog-tiles Check"| Gateway
```

---

## Licensing

Wireseal uses an explicit, Day-1 **Hybrid Open-Core** split so developers and enterprises can embed the verifier & cryptographic SDK anywhere with zero copyleft risk, while the hosted gateway and web portal remain transparent OSI-approved copyleft:

| Path | Package | License | Role |
| :--- | :--- | :--- | :--- |
| `packages/shared` | `@wireseal/shared` | [**Apache-2.0**](packages/shared/LICENSE) | Model catalog, Ed25519 receipts, C2SP Merkle proofs, Trust Score |
| `packages/verify-cli` | `wireseal-verify` | [**Apache-2.0**](packages/verify-cli/LICENSE) | Zero-dependency standalone verifier, `init`, `diff`, and `mcp` CLI |
| `packages/db` | `@wireseal/db` | [**AGPL-3.0-only**](packages/db/LICENSE) | Drizzle ORM schemas for Neon Postgres, Cloudflare D1 & R2 shards |
| `apps/gateway` | `@wireseal/gateway` | [**AGPL-3.0-only**](apps/gateway/LICENSE) | Cloudflare Worker OpenAI/Anthropic/MCP proxy, DO limiter, signer |
| `apps/verifier` | `@wireseal/verifier` | [**AGPL-3.0-only**](apps/verifier/LICENSE) | C2SP Merkle compactor, authenticity probes, Trust Score publisher |
| `apps/web` | `@wireseal/web` | [**AGPL-3.0-only**](apps/web/LICENSE) | Next.js 16 developer portal, BYOK vault UI, Better Auth (`EN/FA/ZH/ES`) |

- **No-Core-Gutting Pledge:** All core gateway, Ed25519 receipt signing, C2SP Merkle logging, `0%`-markup BYOK vault, Anti-StealC firewall, and portal features remain open source forever ([CONTRIBUTING.md](CONTRIBUTING.md#no-core-gutting-pledge)).
- **Trademarks:** Forks and third-party hosted deployments must rename and remove official Wireseal branding per [TRADEMARK.md](TRADEMARK.md).
- **Contributions & Security:** Contributors retain copyright under our Harmony-1.0 CLA ([CLA.md](CLA.md)). Report security vulnerabilities privately via [SECURITY.md](SECURITY.md) (48h triage SLA).

---

## Self-Hosting & Local Development

Wireseal's V3.5 cost-hardened architecture runs entirely on **Cloudflare Free + Neon Free (`$0/mo` up to ~`48K req/day`)**.

```bash
git clone https://github.com/wireseal/wireseal.git
cd wireseal
pnpm install
cp .env.example .env.local

# Verify OSS license boundaries, types, all 231 tests, and production builds
pnpm run check:oss && pnpm typecheck && pnpm test && pnpm build

# Run the full monorepo locally (Node >= 20, pnpm 12.x)
pnpm dev
```

<details>
<summary><strong>Zero-Card Cloudflare Workers + Neon Postgres deployment steps</strong></summary>

<br />

1. **Provision Cloudflare Free resources:** Create a D1 database (`wireseal-receipts`), KV namespace (`GATEWAY_KV`), SQLite Durable Object (`QuotaCoordinatorDO`), Hyperdrive config (`NEON_HD`), Analytics Engine dataset, and Turnstile widget.
2. **Provision Neon Serverless Postgres Free:** Create `main` (and optional `staging`) branches and set `DATABASE_URL` / `DATABASE_URL_UNPOOLED`.
3. **Create gitignored local environment configs** (keeps tracked `wrangler.jsonc` clean of account IDs):
   ```bash
   cp apps/gateway/wrangler.jsonc apps/gateway/wrangler.staging.local.jsonc
   cp apps/verifier/wrangler.jsonc apps/verifier/wrangler.staging.local.jsonc
   cp apps/web/wrangler.jsonc apps/web/wrangler.staging.local.jsonc
   ```
   `pnpm deploy:staging` automatically detects and deploys `wrangler.staging.local.jsonc` when present.
4. **Set Worker secrets via `wrangler secret put`:** `WIRESEAL_ED25519_PRIVATE_KEY`, `WIRESEAL_BYOK_MASTER_KEY`, `WIRESEAL_INTERNAL_SECRET`, `INTERNAL_VERIFIER_SECRET`, `BETTER_AUTH_SECRET`, `TURNSTILE_SECRET_KEY`, and `RESEND_API_KEY`.
5. **Deploy:**
   ```bash
   pnpm deploy:staging
   # or for production:
   pnpm deploy:prod
   ```
6. Optional static-token MCP client template: [docs/mcp-config.example.json](docs/mcp-config.example.json).

</details>

<details>
<summary><strong>Monorepo layout & verification scripts</strong></summary>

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
├── docs/assets/        # Adaptive dark/light banners, animated L6 logo stack, terminal demos & OG card
└── scripts/            # SPDX linter, OSS boundary guard & deterministic asset renderer
```

</details>
