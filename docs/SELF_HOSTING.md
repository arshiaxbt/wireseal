# Self-Hosting Wireseal

Self-host the Wireseal AI Gateway in **one command with Docker / Node / Bun**, or deploy the full 3-Worker stack at **`$0/mo` up to ~`48,000 req/day`** on **Cloudflare Workers Free + [Neon Serverless Postgres](https://neon.com) Free**.

---

## Option 1 — 1-Command Docker (Recommended for VPS / Local Teams)

The Node 22 Alpine image runs as the non-root `node` user. Choose one of the following options. Keep the generated gateway key in a secret manager and reuse it across restarts.

```bash
export WIRESEAL_SELFHOST_API_KEY="$(openssl rand -hex 32)"

# Option A — prebuilt GHCR image (amd64 or arm64)
docker run -d --name wireseal -p 127.0.0.1:8787:8787 \
  -e WIRESEAL_SELFHOST_API_KEY ghcr.io/arshiaxbt/wireseal:latest

# Option B — build from a checkout with the same exported key
git clone https://github.com/arshiaxbt/wireseal.git
cd wireseal
docker compose up -d --build

# Once the server starts
curl -fsS http://127.0.0.1:8787/health
curl -fsS http://127.0.0.1:8787/ready
curl -fsS -H "x-api-key: $WIRESEAL_SELFHOST_API_KEY" http://127.0.0.1:8787/v1/jwks
```

### Access and networking

- Set `WIRESEAL_SELFHOST_API_KEY` for a single-user gateway without KV or Postgres. A nonempty value must contain at least 16 characters after trimming. Send it as `Authorization: Bearer <key>` or `x-api-key: <key>` on every `/v1/*` request and on `/api/models`. This includes the model list and receipts. Other routes, including `/.well-known/wireseal-jwks.json` and both probes, are outside this gate.
- If the key is empty or unset, normal gateway auth applies. Public discovery routes remain public and inference still requires authentication. For stateless BYOK inference, also send your own upstream credential in `X-Provider-Key`.
- Compose publishes on `127.0.0.1:8787` by default. Change the host port with `WIRESEAL_PORT`. Set `WIRESEAL_BIND_ADDRESS` only if you intend to publish on another interface. Use a TLS reverse proxy for remote access.
- The image binds `HOST=::` for IPv6 and IPv4. On Railway, keep this bind for Private Networking. Match the service domain target port to the injected `PORT` (normally **8080**). Local Docker defaults to **8787**. When overriding `PORT` with `docker run`, update the container side of `-p` too.
- Use `/health` for liveness and `/ready` for readiness. Readiness returns 503 when the signer is unavailable or shutdown is underway. It makes no upstream requests. On SIGTERM or SIGINT the Node server stops listening and allows up to eight seconds for active requests and background work to finish.

By default, the gateway signs with an ephemeral Ed25519 key and stores receipts in memory. Restarting loses both.

### Pinning a Persistent Ed25519 Signing Key + Postgres Vault

Generate an Ed25519 PKCS#8 private key (base64) and a 32-byte BYOK encryption key:

```bash
# 1. Persistent Ed25519 receipt signing key (base64 PKCS#8)
node -e 'const { generateKeyPairSync } = require("node:crypto"); const { privateKey } = generateKeyPairSync("ed25519"); console.log(privateKey.export({ type: "pkcs8", format: "der" }).toString("base64"));'

# 2. AES-256-GCM BYOK vault master key (32 random bytes base64)
openssl rand -base64 32
```

Set `WIRESEAL_ED25519_PRIVATE_KEY` to keep the signing identity across restarts. Standalone defaults to `ENVIRONMENT=production`. For a Postgres vault, set `WIRESEAL_BYOK_MASTER_KEY` and a Neon `DATABASE_URL`, then push the Drizzle schema. The gateway uses Neon HTTP for `DATABASE_URL`. The optional Compose `postgres` profile provides a local database for development, without wiring it to the gateway. Set `POSTGRES_PASSWORD` before initializing that profile.

```bash
pnpm --filter @wireseal/db db:push
```

### Native Node 22+ or Bun (No Docker)

```bash
pnpm install --frozen-lockfile
pnpm --filter @wireseal/shared build && pnpm --filter @wireseal/db build
pnpm --filter @wireseal/gateway run build:standalone

# Native defaults are HOST=0.0.0.0 and PORT=8787. Bind locally for development.
export WIRESEAL_SELFHOST_API_KEY="$(openssl rand -hex 32)"
HOST=127.0.0.1 PORT=8787 node apps/gateway/dist-standalone/server.mjs

# Or run with Bun (uses native Bun.serve automatically)
HOST=127.0.0.1 PORT=8787 bun run apps/gateway/dist-standalone/server.mjs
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
- Transactional auth email (Loops primary + Resend automatic fallback): `LOOPS_API_KEY`, `LOOPS_MAGIC_LINK_TEMPLATE_ID`, `LOOPS_LINK_EMAIL_TEMPLATE_ID`, and/or `RESEND_API_KEY` (sync Loops secrets via `./scripts/sync-loops-secrets.sh`)
- Optional social login OAuth secrets (`GITHUB_CLIENT_ID`/`GITHUB_CLIENT_SECRET`, `GOOGLE_CLIENT_ID`/`GOOGLE_CLIENT_SECRET`, `TWITTER_CLIENT_ID`/`TWITTER_CLIENT_SECRET`), 1-Click provider OAuth secrets (Cloudflare, Kado), and optional `SENTRY_DSN`

### 3. Deploy

```bash
pnpm deploy:staging
# or
pnpm deploy:prod
```

For production Cloudflare zone security settings, keep **Bot Fight Mode = OFF**, **AI Crawl Control = Allow**, **Cache Bypass** enabled on `api.*` / `/mcp`, and **Browser Integrity Check = OFF** on `api.*` and machine-readable SEO/discovery endpoints so Python (`urllib`), CLI, and MCP clients are never challenged with `HTTP 403`.
