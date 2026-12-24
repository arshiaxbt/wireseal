# Self-Hosting Wireseal

Self-host the Wireseal AI Gateway in **one command with Docker / Node / Bun**, or deploy the full 3-Worker stack at **`$0/mo` up to ~`48,000 req/day`** on **Cloudflare Workers Free + [Neon Serverless Postgres](https://neon.com) Free**.

---

## Option 1 — 1-Command Docker (Recommended for VPS / Local Teams)

Runs the full OpenAI (`/v1/chat/completions`), Responses (`/v1/responses`), Anthropic (`/v1/messages`), Decisions (`/v1/decisions`), Multimodal, Observatory (`/v1/observatory`), JWKS, and Streamable HTTP MCP (`/mcp`) gateway in a minimal non-root Node 22 Alpine container (`~1.3 MB` standalone bundle, zero `node_modules` at runtime):

```bash
# Fastest: run the prebuilt multi-arch image from GHCR (amd64 + arm64)
docker run -d --name wireseal -p 8787:8787 ghcr.io/arshiaxbt/wireseal:latest

# Or build and run locally with Docker Compose
git clone https://github.com/arshiaxbt/wireseal.git
cd wireseal
docker compose up -d

# Verify immediately
curl http://localhost:8787/health
curl http://localhost:8787/.well-known/wireseal-jwks.json
```

With no database configured, the gateway immediately works in **stateless BYOK mode** (`X-Provider-Key` header) with ephemeral Ed25519 receipt signing.

### Pinning a Persistent Ed25519 Signing Key + Postgres Vault

Generate an Ed25519 PKCS#8 private key (base64) and a 32-byte BYOK encryption key:

```bash
# 1. Persistent Ed25519 receipt signing key (base64 PKCS#8)
node -e 'const { generateKeyPairSync } = require("node:crypto"); const { privateKey } = generateKeyPairSync("ed25519"); console.log(privateKey.export({ type: "pkcs8", format: "der" }).toString("base64"));'

# 2. AES-256-GCM BYOK vault master key (32 random bytes base64)
openssl rand -base64 32
```

Set `ENVIRONMENT=production`, `WIRESEAL_ED25519_PRIVATE_KEY`, `WIRESEAL_BYOK_MASTER_KEY`, and `DATABASE_URL` (Neon Postgres or local Postgres via `docker compose --profile postgres up -d`), then push the Drizzle schema:

```bash
pnpm --filter @wireseal/db db:push
```

### Native Node 22+ or Bun (No Docker)

```bash
pnpm install --frozen-lockfile
pnpm --filter @wireseal/shared build && pnpm --filter @wireseal/db build
pnpm --filter @wireseal/gateway run build:standalone

# Run with Node 22+
PORT=8787 node apps/gateway/dist-standalone/server.mjs

# Or run with Bun (uses native Bun.serve automatically)
PORT=8787 bun run apps/gateway/dist-standalone/server.mjs
```

---

## Option 2 — 1-Click Deploy to Cloudflare Workers Free (`$0/mo`)

Deploy each Worker directly to your Cloudflare account via Cloudflare's monorepo deploy flow (auto-provisions D1, KV, and Durable Objects from each app's `wrangler.jsonc`):

| Service | 1-Click Deploy | Role |
| :--- | :--- | :--- |
| **Gateway (`apps/gateway`)** | [![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/arshiaxbt/wireseal/tree/main/apps/gateway) | OpenAI / Anthropic / Responses / MCP / Observatory / Ed25519 receipts |
| **Verifier (`apps/verifier`)** | [![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/arshiaxbt/wireseal/tree/main/apps/verifier) | 15-min C2SP Merkle compactor, JWKS & on-demand BYOK probes |
| **Web Portal (`apps/web`)** | [![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/arshiaxbt/wireseal/tree/main/apps/web) | Next.js portal, `/keys`, `/observatory`, `/verify`, `/connect`, OAuth callbacks |

---

## Option 3 — Manual CLI Deployment (Cloudflare Workers + Neon)

### Prerequisites
- `Node >= 20` & `pnpm 12.x`
- Free [Cloudflare](https://dash.cloudflare.com) account (Workers, D1, KV, SQLite Durable Objects, Analytics Engine, Hyperdrive, Turnstile)
- Free [Neon Serverless Postgres](https://neon.com) project

### 1. Database Setup (Neon Serverless Postgres + D1)

1. Create a free project at [neon.com](https://neon.com).
2. Set `DATABASE_URL` (pooled) and `DATABASE_URL_UNPOOLED` (direct) in `.env.local`.
3. Push the Drizzle schema:
   ```bash
   pnpm --filter @wireseal/db db:push
   ```
4. Initialize Cloudflare D1 for Ed25519 receipts and RFC 6962 Merkle tiles:
   ```bash
   npx wrangler d1 execute wireseal-receipts --remote --file=packages/db/src/d1-receipt-schema.sql
   ```

### 2. Configure Wrangler & Secrets

Copy the tracked templates to gitignored `*.local.jsonc` files (so account/resource IDs stay out of git):

```bash
cp apps/gateway/wrangler.jsonc apps/gateway/wrangler.production.local.jsonc
cp apps/verifier/wrangler.jsonc apps/verifier/wrangler.production.local.jsonc
cp apps/web/wrangler.jsonc apps/web/wrangler.production.local.jsonc
```

Set required secrets with `wrangler secret put` on each Worker:
- `WIRESEAL_ED25519_PRIVATE_KEY`
- `WIRESEAL_BYOK_MASTER_KEY`
- `WIRESEAL_INTERNAL_SECRET` / `INTERNAL_VERIFIER_SECRET`
- `BETTER_AUTH_SECRET`
- `TURNSTILE_SECRET_KEY`
- `RESEND_API_KEY`
- Optional OAuth app secrets for 1-Click providers (Cloudflare, Kado, GitHub) and optional `SENTRY_DSN`

### 3. Deploy

```bash
pnpm deploy:staging
# or
pnpm deploy:prod
```

For production Cloudflare zone security settings, keep **Bot Fight Mode = OFF**, **AI Crawl Control = Allow**, **Cache Bypass** enabled on `api.*` / `/mcp`, and **Browser Integrity Check = OFF** on `api.*` and machine-readable SEO/discovery endpoints so Python (`urllib`), CLI, and MCP clients are never challenged with `HTTP 403`.
