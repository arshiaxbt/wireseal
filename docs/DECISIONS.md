<!-- SPDX-License-Identifier: AGPL-3.0-only -->
# Wireseal Architecture & Product Decision Record (ADR)

Concise log of settled decisions and rejected approaches so fresh agent sessions and external reviewers never re-introduce resolved bugs or re-propose rejected ideas.

## Architecture & Reliability
- **Zero-Operator-AI-Spend (Non-Negotiable):** Wireseal never funds or pools operator API keys. All inference uses user-owned free BYOK/OAuth keys (`0%` markup) or explicitly zero-signup third-party free pools. Reject any proposal that adds operator-funded free credits or BYOK percentage fees.
- **No Global Passive Pruning of Personal BYOK/OAuth Routes (`2026-12-26`):** Passive Gateway `429`/`402`/`503` errors are per-user or transient; pruning globally caused one user's ineligible GitHub account on OrcaRouter or personal 50 RPD limit on OpenRouter to lock out all users permanently. Personal BYOK/OAuth passive errors cap at `degraded` (30m decay); only global structural errors (`silent_swap`, `paid_flip`, `upstream_410`, 3x `upstream_404`) prune with bounded half-open TTL recovery.
- **Instant Isolate Credential Cache Eviction (`2026-12-26`):** `POST /v1/account/cooldowns/clear` immediately calls `invalidateEncryptedCredsIsolateCache(userId)` and isolate RAM TTL is 15s (KV TTL 6h), preventing 2-minute post-OAuth "provider not connected" errors.
- **Cloudflare Workers Paid CPU Caps (`2026-12-26`):** Workers run on Cloudflare Workers Paid with explicit CPU caps (`web: 1000ms`, `gateway: 500ms`, `verifier: 1000ms`) and 15-minute KV write debouncing (`<= 96` observatory puts/day worldwide).
- **Cloudflare Workers `redirect: 'manual'`:** Never use `redirect: 'error'` (throws `TypeError` in Workers runtime).
- **No Cross-Request Promises in Next.js Workers (`2026-12-26`):** Removed module-level in-flight Promise caching across requests in `apps/web` (`WIRESEAL-1`/`WIRESEAL-2` Sentry fixes) and enabled `no_handle_cross_request_promise_resolution`.
- **Anti-Bot Magic Link Protection (`2026-12-26`):** `apps/web/src/lib/email-guard.ts` blocks 200+ disposable email domains and caps non-major domains to 3 new signups/24h before outbound email is triggered, paired with Cloudflare edge rate limiting (`8 req/10s`).
- **Hybrid Transactional Email (`2026-12-27`):** `apps/web/src/lib/email-delivery.ts` uses Loops Open Source (`LOOPS_API_KEY` + template IDs via `redirect: 'manual'`) as primary transport for magic-link & account email-linking with automatic Resend fallback (`RESEND_API_KEY`), keeping Resend Free for `support@wireseal.dev` Gmail Send-As.
- **12-Language Subfolder i18n (`2026-12-27`):** English stays unprefixed (`/`, `/models`, ...) while 11 locales (`fa`, `zh`, `es`, `ja`, `ko`, `de`, `fr`, `pt`, `ru`, `ar`, `tr`) live under `/<locale>` across 14 core routes with 13-way bidirectional `hreflang`, zero IP/`Accept-Language` auto-redirects, RTL (`dir="rtl"`) on Persian & Arabic, and zero-SSR `STATIC-ASSET` edge serving.
- **Evergreen Visual Assets (`2026-12-27`):** GitHub hero banners and social preview cards avoid volatile model/provider counts, marketing years, or `"forever"` pricing claims; `pnpm refresh:assets` regenerates banners and live dark/light portal screenshots in one command.
- **Railway Self-Host Port `8080` (`2026-12-26`):** When a Railway template omits a custom `PORT` variable, Railway injects `PORT=8080` regardless of Dockerfile `ENV PORT=8787`. Therefore Railway service domain `targetPort` and partner templates MUST target `8080` (otherwise external traffic returns `502`).

## Product, UI & Licensing
- **Open-Core Split:** `apps/*` and `packages/db` are `AGPL-3.0-only` (enabling optional commercial dual-licensing for proprietary embedding); `packages/shared`, SDKs, and CLIs are `Apache-2.0`. Verified by `pnpm check:oss`.
- **Clean, Uncluttered UI:** Rejected per-model provider requirement pills (`needs Google AI`, `free cloud`), duplicate Trending sections, and hardcoded model/provider counts or years in static prose.
- **Navigation Placement:** Docs stays in the footer alongside Privacy/Terms; Observatory stays hidden from primary navigation until real traffic grows; Arena was intentionally removed until replaced by a dedicated workbench.
- **Rejected Scope Creep:** Do NOT build a standalone template starter repository, IDE extension, or paid ad/popup banners. Do NOT post on X/Twitter (organic distribution focuses on GitHub, Show HN, DevHunt, Reddit, V2EX/Linux.do, Discord `#showcase`, and OSS directories).
- **Model Scanner GitHub Issues (`2026-12-26`):** `.github/workflows/free-model-scanner.yml` logs routine daily candidate discoveries to `$GITHUB_STEP_SUMMARY` and only opens/updates a GitHub Issue on actionable alerts (`paidFlips`, `retired`, `zdrMismatches`, or `schemaIssues`).
