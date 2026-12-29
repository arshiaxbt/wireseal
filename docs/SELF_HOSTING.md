# Self-Hosting Wireseal

Self-host the Wireseal AI Gateway in **one command with Docker / Node / Bun**, or deploy the full 3-Worker stack (`gateway`, `verifier`, `web`) on **Cloudflare Workers + [Neon Serverless Postgres](https://neon.com)**.

> **Cost Framing (`0%` BYOK Markup vs. Infrastructure Hosting):**
> - **AI Token Spend (`$0.00`):** Wireseal enforces **Zero-Operator-AI-Spend** and **`0%` BYOK markup** — you never fund operator upstream AI pools, and all inference uses caller-owned 1-Click OAuth / BYOK credentials or third-party zero-signup pools.
> - **Hosting Infrastructure:** Cloud/VPS hosting costs depend on your workload and plan. Low-volume personal deployments can start on **Cloudflare Workers Free + Neon Free** (within daily request, 10ms CPU-time, KV-write, D1, and Neon compute-hour limits). Sustained production deployments, Cloudflare **Hyperdrive** (`NEON_HD`), or extended Worker CPU caps (`limits.cpu_ms`: `500ms` on Gateway, `1000ms` on Verifier and Web) require **Cloudflare Workers Paid** (`$5/mo` base) plus your chosen Neon or container host tier.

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

The standalone gateway signs replies with an ephemeral Ed25519 key by default. It keeps selected receipts in memory. Restarting discards those records and the ephemeral key. Pinning the key preserves the signing identity across restarts. It does not preserve the records.

The default sample rate for ordinary receipts is 1%. Set `RECEIPT_PERSIST_SAMPLE_RATE` between `0` and `1` to change it. For a specific call, send `X-Wireseal-Persist-Receipt: true` and check for `confirmed` in `X-Wireseal-Receipt-Persistence` or the final SSE receipt event. A signed reply marked `skipped` has no stored copy to look up. Save the [full receipt and trusted public keys](CRYPTOGRAPHY.md) before restarting if you need to verify it later.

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

## Option 2 — 1-Click Deploy to Cloudflare Workers

Deploy each Worker directly to your Cloudflare account via Cloudflare's monorepo deploy flow (provisions D1, KV, and Durable Objects from each app's `wrangler.jsonc`; configure per-Worker secrets below after initial provisioning):

| Service | 1-Click Deploy | Role |
| :--- | :--- | :--- |
| **Gateway (`apps/gateway`)** | [![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/arshiaxbt/wireseal/tree/main/apps/gateway) | OpenAI / Anthropic / Responses / MCP / Observatory / Ed25519 receipts |
| **Verifier (`apps/verifier`)** | [![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/arshiaxbt/wireseal/tree/main/apps/verifier) | 15-min C2SP Merkle compactor, JWKS & on-demand BYOK probes |
| **Web Portal (`apps/web`)** | [![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/arshiaxbt/wireseal/tree/main/apps/web) | Next.js portal, `/keys`, `/observatory`, `/verify`, `/connect`, OAuth callbacks |

---

## Option 3 — Manual CLI Deployment (Cloudflare Workers + Neon)

### Prerequisites
- `Node >= 20` (CI uses Node 22) & `pnpm 12.x`
- [Cloudflare](https://dash.cloudflare.com) account (Workers, D1, KV, SQLite Durable Objects; Workers Paid required if enabling Hyperdrive or `limits.cpu_ms > 10`)
- [Neon Serverless Postgres](https://neon.com) project

### 1. Provision Neon Postgres, Cloudflare D1, KV & Optional Hyperdrive

1. **Neon Serverless Postgres** — create a project at [neon.com](https://neon.com), copy the pooled (`DATABASE_URL`) and direct (`DATABASE_URL_UNPOOLED`) connection strings into `.env.local`, and push the Drizzle schema:
   ```bash
   pnpm --filter @wireseal/db db:push
   ```
2. **Cloudflare D1 (`RECEIPTS_D1`)** — create the shared D1 database for Ed25519 receipts and RFC 6962 C2SP Merkle tiles and apply the schema:
   ```bash
   npx wrangler d1 create wireseal-receipts-production
   npx wrangler d1 execute wireseal-receipts-production --remote --file=packages/db/src/d1-receipt-schema.sql
   ```
3. **Cloudflare KV (`GATEWAY_KV`)** — create the shared KV namespace used across `gateway`, `verifier`, and `web` for credential-metadata cache fencing, model health snapshots, and debounced Observatory telemetry:
   ```bash
   npx wrangler kv namespace create GATEWAY_KV
   ```
4. **SQLite Durable Objects (`QUOTA_DO`) & Analytics Engine (`USAGE_AE`)** — `QuotaCoordinatorDO` is provisioned automatically on `apps/gateway` via the `migrations` block in `apps/gateway/wrangler.jsonc`; `USAGE_AE` (`wireseal_usage_production`) initializes automatically on first write when Workers Analytics Engine is enabled on your Cloudflare account.
5. **Optional Cloudflare Hyperdrive (`NEON_HD`, Workers Paid)** — create a Hyperdrive config pointing at `DATABASE_URL_UNPOOLED`, or omit the `hyperdrive` block in your `*.local.jsonc` files and set `DATABASE_URL` via `wrangler secret put` so Workers connect over Neon's serverless HTTP driver:
   ```bash
   npx wrangler hyperdrive create wireseal-neon --connection-string="$DATABASE_URL_UNPOOLED"
   ```

### 2. Configure Local Wrangler Overrides

Copy the tracked templates to gitignored `*.local.jsonc` files and replace the placeholder D1, KV, Hyperdrive, and domain values with your own IDs (keeping account/resource UUIDs out of git):

```bash
cp apps/gateway/wrangler.jsonc apps/gateway/wrangler.production.local.jsonc
cp apps/verifier/wrangler.jsonc apps/verifier/wrangler.production.local.jsonc
cp apps/web/wrangler.jsonc apps/web/wrangler.production.local.jsonc
```

### 3. Per-Worker Secret & Environment Matrix

> **Critical Signing-Key Isolation:** **NEVER configure `WIRESEAL_ED25519_PRIVATE_KEY` on `apps/web`.** Only `apps/gateway` (receipt signing) and `apps/verifier` (C2SP Merkle checkpoint signing) hold the Ed25519 private signing key. `apps/web` verifies receipts strictly through public JWKS (`/.well-known/wireseal-jwks.json`).

Provision runtime secrets in each app directory with `npx wrangler secret put <SECRET_NAME> -c wrangler.production.local.jsonc --env production`:

| Secret / Variable | `apps/gateway` | `apps/verifier` | `apps/web` | Purpose |
| :--- | :---: | :---: | :---: | :--- |
| `WIRESEAL_ED25519_PRIVATE_KEY` | **Secret (Required)** | **Secret (Required)** | **NEVER** | Base64 PKCS#8 Ed25519 signing key for receipts & C2SP checkpoints |
| `WIRESEAL_ED25519_KEY_ID` | `vars` (`wrangler`) | `vars` (`wrangler`) | — | Active Ed25519 JWK `kid` (must match across `gateway` & `verifier`) |
| `WIRESEAL_ED25519_PREVIOUS_PUBLIC_KEYS_JSON` | Optional Secret/`vars` | Optional Secret/`vars` | — | JSON array of retiring Ed25519 public keys during key rotation |
| `WIRESEAL_BYOK_MASTER_KEY` | **Secret (Required)** | — | **Secret (Required)** | 32-byte base64 AES-256-GCM master key for the user BYOK vault |
| `DATABASE_URL` | **Secret** *(if no `NEON_HD`)* | Optional Secret | **Secret (Required)** | Neon Postgres connection string for Better Auth, keys & vault |
| `INTERNAL_VERIFIER_SECRET` | **Secret (Required)** | **Secret (Required)** | **Secret (Required)** | Timing-safe shared secret for internal Gateway/Web <-> Verifier RPC |
| `WIRESEAL_INTERNAL_SECRET` | **Secret (Required)** | — | **Secret (Required)** | Shared secret for internal Web -> Gateway cooldown & quota RPC |
| `BETTER_AUTH_SECRET` | — | — | **Secret (`>=32` chars)** | Better Auth session & CSRF signing secret |
| `BETTER_AUTH_URL` | — | — | `vars` (`wrangler`) | Canonical HTTPS origin of the web portal (e.g. `https://wireseal.dev`) |
| `TURNSTILE_SECRET_KEY` | Optional Secret | — | **Secret (Required)** | Server-side Cloudflare Turnstile siteverify secret |
| `LOOPS_API_KEY` + `LOOPS_*_TEMPLATE_ID` | — | — | Optional Secret | Primary transactional email transport (`LOOPS_MAGIC_LINK_TEMPLATE_ID`, `LOOPS_LINK_EMAIL_TEMPLATE_ID`) |
| `RESEND_API_KEY` / `RESEND_FROM_EMAIL` | — | — | Optional Secret/`vars` | Transactional email transport (or automatic fallback when Loops is set) |
| `GITHUB_*` / `GOOGLE_*` / `TWITTER_*` | — | — | Optional Secrets | Social sign-in OAuth (`*_CLIENT_ID` & `*_CLIENT_SECRET`) |
| `CLOUDFLARE_OAUTH_*` / `KADO_OAUTH_*` | Optional `*_CLIENT_SECRET` | — | Optional ID + Secret | 1-Click provider OAuth connect (`web`) and token refresh (`gateway`) |
| `SENTRY_DSN` | Optional Secret | Optional Secret | Optional Secret | Error telemetry DSN (zero PII) |

#### Build-Time `NEXT_PUBLIC_*` Variables vs. Runtime Worker Secrets

Next.js (`@opennextjs/cloudflare`) inlines `NEXT_PUBLIC_*` variables into static and client JavaScript bundles **at build time** when `pnpm --filter @wireseal/web run cf:build` executes:
- **Build-time public config (`apps/web`):** `NEXT_PUBLIC_SITE_NAME`, `NEXT_PUBLIC_APP_URL`, `NEXT_PUBLIC_API_BASE_URL`, `NEXT_PUBLIC_TURNSTILE_SITE_KEY`, and `NEXT_PUBLIC_GITHUB_URL` must be present in `apps/web/.env.production.local` (or exported in the shell) **before** running `cf:build` / `deploy:prod`, and mirrored in `apps/web/wrangler.production.local.jsonc` `vars` for server routes.
- **Runtime secrets:** Never prefix secrets (`BETTER_AUTH_SECRET`, `WIRESEAL_BYOK_MASTER_KEY`, `DATABASE_URL`, `TURNSTILE_SECRET_KEY`, `LOOPS_API_KEY`, `RESEND_API_KEY`, or `*_CLIENT_SECRET`) with `NEXT_PUBLIC_`. Always store them with `wrangler secret put`.

- If you operate your own transparency log, set `NEXT_PUBLIC_TLOG_ORIGIN` before building the web app. Use exactly the verifier's `TLOG_ORIGIN` and the gateway's `TLOG_ORIGIN` (or its `WIRESEAL_ORIGIN` fallback). This is the name on the signed checkpoint, such as `your-portal.example/transparency/v1`. Rebuild the portal whenever the log name changes.

### 4. Deploy Workspaces in Order

On your **first** deployment, deploy in dependency order (`verifier` -> `gateway` -> `web`) so Cloudflare Service Bindings (`VERIFIER` and `GATEWAY`) resolve to existing Workers:

```bash
# 1. Build shared workspace packages
pnpm --filter @wireseal/shared build && pnpm --filter @wireseal/db build

# 2. Deploy Verifier, then Gateway, then Web Portal
pnpm --filter @wireseal/verifier run deploy:prod
pnpm --filter @wireseal/gateway run deploy:prod

NEXT_PUBLIC_APP_URL=https://your-portal.example \
NEXT_PUBLIC_API_BASE_URL=https://api.your-portal.example \
NEXT_PUBLIC_TURNSTILE_SITE_KEY=0x4AAAAAAA... \
  pnpm --filter @wireseal/web run deploy:prod
```

Once all three Workers exist in your Cloudflare account, subsequent updates can be deployed either per workspace (`pnpm --filter @wireseal/<gateway|verifier|web> run deploy:prod`) or across the monorepo via Turbo:

```bash
pnpm deploy:staging
# or
pnpm deploy:prod
```

For production Cloudflare zone security settings, keep **Bot Fight Mode = OFF**, **AI Crawl Control = Allow**, **Cache Bypass** enabled on `api.*` / `/mcp`, and **Browser Integrity Check = OFF** on `api.*` and machine-readable SEO/discovery endpoints so Python (`urllib`), CLI, and MCP clients are never challenged with `HTTP 403`.
