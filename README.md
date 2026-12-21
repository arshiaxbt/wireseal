# Wireseal

**Cryptographically Verified Free AI API Gateway** (`wireseal.dev` / `api.wireseal.dev/v1`).

[![License: AGPL-3.0](https://img.shields.io/badge/Server-AGPL--3.0--only-blue.svg)](LICENSE)
[![License: Apache-2.0](https://img.shields.io/badge/SDK%20%26%20CLI-Apache--2.0-green.svg)](LICENSE-APACHE-2.0)
[![Zero Operator AI Spend](https://img.shields.io/badge/Operator%20AI%20Spend-%240-emerald.svg)](#architecture)
[![BYOK Markup](https://img.shields.io/badge/BYOK%20Markup-0%25%20Forever-emerald.svg)](#no-core-gutting-pledge)

Wireseal is a serverless, dual-protocol (**OpenAI `/v1/chat/completions` + Anthropic `/v1/messages`**) AI API gateway built to end silent model downgrades, stealth quantization, and opaque free-tier routing:

- **Ed25519 Cryptographic Receipts:** Every response is sealed with a canonical Ed25519 receipt binding the requested model, actual served model, upstream provider, token counts, latency, and SHA-256 request/response hashes — verifiable completely offline via `/.well-known/wireseal-jwks.json`.
- **RFC 6962 / C2SP `tlog-tiles` Merkle Transparency Log:** Receipt hashes are compacted into an append-only Merkle tree with signed checkpoints, enabling independent split-view detection and cryptographic inclusion/consistency proofs.
- **Anti-StealC Tool-Call Firewall & ZDR Guard:** Inspects agent tool calls for covert exfiltration patterns, blocks SSRF egress, and enforces Zero-Data-Retention (`X-Wireseal-ZDR-Only: true`) routing for private repositories.
- **33 Live-Verified Free Models Across 12 Zero-Card Providers:** Curated routing across OpenRouter, Pollinations BYOP, NVIDIA NIM, Google AI Studio, Groq, Kilo Gateway, SambaNova, Cloudflare Workers AI (User-BYOK), Requesty, Z.ai International, Cohere Trial, and opt-in ModelScope — with **`0%` BYOK markup forever** and **`$0` operator AI spend**.

---

## 30-Second Quickstart (Zero Signup Required)

Verify the live Wireseal Merkle transparency log, inspect any signed receipt, or audit an upstream provider for silent model swaps — with zero runtime npm dependencies:

```bash
# 1. Verify the live C2SP Merkle transparency log & detect split-view equivocation
npx wireseal-verify log-verify

# 2. Cryptographically verify an Ed25519 receipt offline against published JWKS
npx wireseal-verify receipt rcpt_01J... --api-url https://api.wireseal.dev

# 3. Differential authenticity audit (detect silent model swaps against a BYOK reference)
npx wireseal-verify diff --model openai/gpt-oss-120b --provider groq --byok-key "$GROQ_API_KEY"

# 4. Auto-configure Claude Code, OpenCode, Cursor, Cline, or .env in one command
npx wireseal init --client claude-code

# 5. Start the local MCP verification bridge for AI coding agents
npx wireseal mcp
```

---

## Architecture

```mermaid
flowchart LR
    Client["Client / IDE / Agent\n(Claude Code, OpenCode, Cursor, SDK)"] -->|"OpenAI /v1/chat/completions\nAnthropic /v1/messages"| Gateway["Wireseal Gateway\n(Cloudflare Worker + Hono)\n• Anti-StealC Firewall\n• SQLite DO Rate Limiter\n• AES-256-GCM BYOK Vault\n• Ed25519 Receipt Signer"]
    Gateway -->|"Zero-Card User BYOK / PKCE\n(0% Markup, $0 Operator Spend)"| Upstreams["12 Zero-Card Providers\n(33 Live-Verified Free Models)"]
    Gateway -->|"Receipt Hashes & Metadata"| Store["D1 / Neon Postgres\nReceipt & Merkle Tile Store"]
    Verifier["Wireseal Verifier\n(Cloudflare Worker)\n• 15m C2SP Merkle Compaction\n• Passive Trust Score Telemetry"] <-->|"RPC & Compaction"| Store
    Gateway <-->|"Service Binding"| Verifier
    Web["Wireseal Portal\n(Next.js 16 + Better Auth)\n• Live Status & Receipts\n• BYOK Vault & API Keys"] <--> Store
    CLI["wireseal-verify CLI\n(Standalone Apache-2.0)"] -->|"Offline Ed25519 + RFC 6962\nJWKS & tlog-tiles Check"| Gateway
```

---

## Honest Hybrid Open-Core Licensing

Wireseal separates client verification libraries from server infrastructure so downstream developers can freely embed verification anywhere while keeping the hosted gateway transparent and community-owned:

| Path | Package | License | Purpose |
| --- | --- | --- | --- |
| `packages/shared` | `@wireseal/shared` | **Apache-2.0** | Model catalog, Ed25519 receipts, C2SP Merkle proofs, Trust Score |
| `packages/verify-cli` | `wireseal-verify` | **Apache-2.0** | Zero-dependency standalone verification, `init`, `diff`, and `mcp` CLI |
| `packages/db` | `@wireseal/db` | **AGPL-3.0-only** | Drizzle ORM schemas for Neon Postgres & Cloudflare D1 |
| `apps/gateway` | `@wireseal/gateway` | **AGPL-3.0-only** | Cloudflare Worker OpenAI/Anthropic proxy, DO limiter, receipt signer |
| `apps/verifier` | `@wireseal/verifier` | **AGPL-3.0-only** | C2SP Merkle compactor, authenticity probes, Trust Score publisher |
| `apps/web` | `@wireseal/web` | **AGPL-3.0-only** | Next.js 16 developer portal, BYOK vault UI, Better Auth |

- **No-Core-Gutting Pledge:** All V3.4+ core gateway, receipt signing, C2SP Merkle logging, BYOK vault (`0%` markup), Anti-StealC firewall, and web portal features remain FOSS forever. See [CONTRIBUTING.md](CONTRIBUTING.md#no-core-gutting-pledge).
- **Trademarks:** Open-source licenses do not grant trademark rights. Forks and third-party hosted deployments must rename and remove official Wireseal branding per [TRADEMARK.md](TRADEMARK.md).
- **Contributions:** Contributors retain copyright under our Harmony-1.0 license-grant CLA ([CLA.md](CLA.md)).
- **Security:** Report vulnerabilities privately via [SECURITY.md](SECURITY.md) (`security@wireseal.dev` or GitHub Security Advisories, 48h triage SLA).

---

## Local Development & Zero-Card Self-Hosting

### Prerequisites

- Node.js `>= 20` (Node 22 recommended)
- pnpm `12.x`

### Run Locally

```bash
git clone https://github.com/wireseal/wireseal.git
cd wireseal
pnpm install
cp .env.example .env.local

# Run OSS boundary checks, typechecks, unit tests, and full build
pnpm run check:oss
pnpm typecheck
pnpm test
pnpm build

# Start all apps in dev mode
pnpm dev
```

### Zero-Card Cloudflare + Neon Self-Hosting

All core infrastructure runs on Zero-Card / Zero-KYC free tiers:

1. **Cloudflare Workers Free:** Provision D1 (`wireseal-receipts`), KV (`GATEWAY_KV`), SQLite Durable Objects (`QuotaCoordinatorDO`), Hyperdrive (`NEON_HD`), Analytics Engine, and Turnstile.
2. **Neon Serverless Postgres Free:** Create `main` (and optional `staging`) branches and set `DATABASE_URL` / `DATABASE_URL_UNPOOLED`.
3. **Configure Local Staging Overrides Safely:** Copy `apps/{gateway,verifier,web}/wrangler.jsonc` to gitignored `wrangler.staging.local.jsonc` files and fill in your real Cloudflare D1, KV, Hyperdrive, and Turnstile IDs without ever modifying tracked placeholders:
   ```bash
   cp apps/gateway/wrangler.jsonc apps/gateway/wrangler.staging.local.jsonc
   cp apps/verifier/wrangler.jsonc apps/verifier/wrangler.staging.local.jsonc
   cp apps/web/wrangler.jsonc apps/web/wrangler.staging.local.jsonc
   ```
   `pnpm deploy:staging` automatically uses `wrangler.staging.local.jsonc` when present.
4. **Set Cryptographic Secrets:** Generate an Ed25519 key pair (`WIRESEAL_ED25519_PRIVATE_KEY`) and 256-bit BYOK master key (`WIRESEAL_BYOK_MASTER_KEY`), plus `WIRESEAL_INTERNAL_SECRET`, `INTERNAL_VERIFIER_SECRET`, and `BETTER_AUTH_SECRET` via `wrangler secret put`.
5. **Deploy:**
   ```bash
   pnpm deploy:staging
   # or
   pnpm deploy:prod
   ```

An optional static-token MCP configuration template is available in [docs/mcp-config.example.json](docs/mcp-config.example.json).
