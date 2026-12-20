# Wireseal

**Verified Curated Free AI API Gateway** (`wireseal.dev` / `api.wireseal.dev/v1`).

A 100% serverless, cloud-only, **Zero-KYC / Zero-Card / Zero-Phone** gateway providing dual-protocol OpenAI (`/v1/chat/completions`) and Anthropic (`/v1/messages`) compatibility for a curated **Elite 8** model roster, backed by Ed25519 cryptographic receipts, C2SP `tlog-tiles` Merkle transparency logs, and continuous authenticity probes.

## Monorepo Structure

```text
/root/freeapi/
├── .agents/skills/       # Project-scoped Antigravity skills
├── docs/                 # Zero-KYC MCP config template
├── packages/
│   ├── shared/           # @wireseal/shared: catalog, Trust Score, Ed25519 & C2SP Merkle, ReceiptStore
│   ├── db/               # @wireseal/db: Drizzle ORM (Neon Postgres) + Cloudflare D1 schema
│   └── verify-cli/       # wireseal-verify: independent offline verification CLI
└── apps/
    ├── gateway/          # Cloudflare Worker (Hono): OpenAI + Anthropic proxy, SQLite DO limiter
    ├── verifier/         # Cloudflare Worker (Cron + RPC): authenticity probes & Merkle writer
    └── web/              # Next.js 16 developer portal + Better Auth
```

## Zero-KYC Cloud Setup

1. Copy `.env.example` to `.env` (or configure secrets in Cloudflare Workers / Neon / Vercel).
2. All core cloud services operate without a credit card, phone verification, or KYC:
   - **Cloudflare Workers Free:** Workers, D1 (`RECEIPT_STORE_DRIVER=d1`), KV, SQLite Durable Objects, Hyperdrive, Analytics Engine, Turnstile, Workers AI (card-free slugs).
   - **Neon Serverless Postgres Free:** `main` and `staging` branches.
   - **Sentry Free:** Gateway error & probe anomaly tracing (`Sentry-Bearer`).
   - **Auth:** GitHub OAuth App + Resend Free Email Magic Link.
3. Optional static-token MCP configuration template is available in [docs/mcp-config.example.json](docs/mcp-config.example.json).

## Scripts

```bash
pnpm install
pnpm typecheck
pnpm test
pnpm build
pnpm deploy:staging
pnpm deploy:prod
```
