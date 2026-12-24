# Self-Hosting Wireseal

Wireseal runs at **`$0/mo` up to ~`48,000 req/day`** on **Cloudflare Workers Free + [Neon Serverless Postgres](https://neon.com) Free**.

## Prerequisites

- `Node >= 20`
- `pnpm 12.x`
- Free [Cloudflare](https://dash.cloudflare.com) account (Workers, D1, KV, SQLite Durable Objects, Analytics Engine, Hyperdrive, Turnstile)
- Free [Neon Serverless Postgres](https://neon.com) project

## 1. Local Setup & Verification

```bash
git clone https://github.com/arshiaxbt/wireseal.git
cd wireseal
pnpm install
cp .env.example .env.local

# Verify OSS boundaries, types, tests, and builds
pnpm run check:oss && pnpm typecheck && pnpm test && pnpm build

# Run locally
pnpm dev
```

## 2. Database Setup (Neon Serverless Postgres + D1)

Wireseal's auth, scoped virtual API keys, AES-256-GCM BYOK vault, routing combos, observability exports, and probe tables ([`packages/db/src/schema.ts`](../packages/db/src/schema.ts)) target Neon Serverless Postgres via `@neondatabase/serverless`, Drizzle ORM, and Cloudflare Hyperdrive:

1. Create a free project at [neon.com](https://neon.com) (`main` branch + optional `staging` branch).
2. Set `DATABASE_URL` (pooled) and `DATABASE_URL_UNPOOLED` (direct) in `.env.local`.
3. Push the Drizzle schema:
   ```bash
   pnpm --filter @wireseal/db db:push
   ```
4. Initialize Cloudflare D1 for Ed25519 receipts and RFC 6962 Merkle tiles:
   ```bash
   npx wrangler d1 execute wireseal-receipts --remote --file=packages/db/src/d1-receipt-schema.sql
   ```

## 3. Configure Wrangler & Secrets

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

## 4. Deploy

```bash
pnpm deploy:staging
# or
pnpm deploy:prod
```

For production Cloudflare zone security settings, disable **Bot Fight Mode** and **Browser Integrity Check** on your API subdomain (`api.*`) so zero-dependency Python (`urllib`) and CLI clients are never challenged with `HTTP 403`.
