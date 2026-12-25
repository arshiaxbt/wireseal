<!-- SPDX-License-Identifier: AGPL-3.0-only -->
# AGENTS.md — Wireseal Monorepo Guide

Wireseal (`https://wireseal.dev` · `https://api.wireseal.dev`) is an open-source, Zero-Operator-AI-Spend AI API gateway unifying recurring `$0.00` zero-credit-card providers behind OpenAI, Anthropic (`/v1/messages`), Responses (`/v1/responses`), Calibrated Decisions (`/v1/decisions`), Multimodal endpoints, and Streamable HTTP MCP (`/mcp`) with 0% BYOK markup, Ed25519 cryptographic receipts, and an RFC 6962 C2SP Merkle transparency log.

## Repository Architecture

| Path | License | Purpose |
| :--- | :--- | :--- |
| `apps/gateway` | `AGPL-3.0-only` | Hono + Cloudflare Workers edge inference gateway, Never-Stop failover, `:zdr` / `:redact` / `:compact` / `:online` / `:cache` modifiers, MCP servers (`/mcp`, `/docs/mcp`), and Ed25519 receipt emission. |
| `apps/verifier` | `AGPL-3.0-only` | Cloudflare Workers + D1 receipt signer, live drift verifier, and 15-minute RFC 6962 C2SP `tlog-tiles` Merkle compactor. |
| `apps/web` | `AGPL-3.0-only` | Next.js (`@opennextjs/cloudflare`) developer portal, Scoped Virtual Keys & AES-256-GCM BYOK vault, browser Chat workspace, offline receipt verifier, and agent discovery endpoints. |
| `packages/db` | `AGPL-3.0-only` | Drizzle ORM schemas and Neon Postgres / Cloudflare D1 adapters. |
| `packages/shared` | `Apache-2.0` | Shared zero-card provider & model catalog, Zod schemas, cryptographic primitives (AES-256-GCM, Ed25519, SHA-256, Merkle proofs), and receipt headers. |
| `packages/sdk` | `Apache-2.0` | Zero-dependency TypeScript/JavaScript SDK (`@wireseal/sdk`). |
| `packages/ai-sdk-provider` | `Apache-2.0` | Official Vercel AI SDK provider (`@wireseal/ai-sdk-provider`). |
| `packages/cli` | `Apache-2.0` | Interactive setup & developer CLI (`@wireseal/cli`). |
| `packages/verify-cli` | `Apache-2.0` | Standalone offline Ed25519 & C2SP Merkle transparency verifier + local stdio MCP bridge (`wireseal-verify`). |
| `packages/python-sdk` | `Apache-2.0` | Official Python 3.10+ sync/async client (`wireseal` on PyPI). |

## Open-Core Licensing & SPDX Boundaries

- **Strict Copyleft Isolation:** `Apache-2.0` packages (`packages/shared`, `packages/sdk`, `packages/ai-sdk-provider`, `packages/cli`, `packages/verify-cli`, `packages/python-sdk`) must **never** import from `AGPL-3.0-only` workspaces (`apps/*` or `packages/db`).
- **Mandatory SPDX Headers:** Every `.ts` / `.tsx` source file under `apps/*/src` and `packages/*/src` must include `// SPDX-License-Identifier: AGPL-3.0-only` or `// SPDX-License-Identifier: Apache-2.0` within its first 5 lines.
- **Boundary Verification:** Run `pnpm check:oss` before committing to verify license parity, SPDX headers, zero copyleft contamination, and zero standalone CLI `workspace:*` runtime dependencies.

## Build, Test & Typecheck Commands

```bash
pnpm install                                  # Install workspace dependencies
pnpm check:oss                                # Verify SPDX headers & AGPL/Apache boundaries
pnpm typecheck                                # Turbo typecheck across all workspaces
pnpm test                                     # Run Vitest suites across all workspaces
pnpm --filter @wireseal/web typecheck         # Typecheck web portal only
pnpm --filter @wireseal/web test              # Run web portal Vitest suite
pnpm --filter @wireseal/gateway test          # Run gateway Vitest suite
pnpm build                                    # Full monorepo production build
```

## Critical Runtime & Security Invariants

1. **Cloudflare Workers `fetch()` Redirect Mode:** Never pass `redirect: 'error'` to `fetch()` in Cloudflare Workers or Next.js edge routes (the Workers runtime throws `TypeError` on `redirect: 'error'`). Always use `redirect: 'manual'` and inspect `response.status >= 300 && response.status < 400` when blocking SSRF redirects.
2. **Host Header Cache-Poisoning Prevention:** Always derive canonical origin metadata from configured runtime env vars or the trusted `Host` header — never trust client-supplied `X-Forwarded-Host`.
3. **Zero-Operator-AI-Spend & Fail-Closed `:zdr`:** Never pool operator-funded keys or silently downgrade `:zdr` requests to non-ZDR providers (`:zdr` must fail closed with `HTTP 422` when no ZDR route is available).
4. **Dynamic Catalog Counts:** Derive model and provider counts dynamically from `@wireseal/shared` (`ALL_MODELS`, `MEDIA_MODELS`, `PROVIDER_LIST`) rather than hardcoding volatile numbers in prose or metadata.

## Live Discovery & Agent Endpoints

- **Web Portal & Docs:** `https://wireseal.dev` · `https://wireseal.dev/developers` · `https://wireseal.dev/guides`
- **Gateway Base URLs:** `https://api.wireseal.dev/v1` (OpenAI) · `https://api.wireseal.dev/v1/messages` (Anthropic) · `https://api.wireseal.dev/mcp` (Product MCP) · `https://api.wireseal.dev/docs/mcp` (Zero-Auth Docs MCP)
- **Discovery Manifests:** `/.well-known/ard.json` · `/.well-known/api-catalog` · `/.well-known/mcp/server-card.json` · `/.well-known/agent-card.json` · `/openapi.json` · `/auth.md` · `/llms.txt` · `/ask`
- **Source Repository:** https://github.com/arshiaxbt/wireseal
