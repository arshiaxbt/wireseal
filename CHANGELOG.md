# Changelog

All notable changes to Wireseal are documented in this file.

## [v7.6.0] - 2026-12-25

### Added
- **Local-Only AI Chat Workspace (`/chat`):** Full multi-thread streaming chat UI backed exclusively by browser IndexedDB (zero server-side message storage), with collapsible `<think>` reasoning traces, clickable `:online` web citations, Vision/OCR attachments, `/imagine` image generation (`b64_json` offline storage), inline Ed25519 receipt verification, 4-locale UI (EN/FA/ZH/ES), and `/playground -> /chat` redirect.
- **Interactive Terminal Chat REPL (`wireseal chat`):** Zero-dependency streaming terminal chat in `wireseal-verify` and `@wireseal/cli` (`v4.1.0`) supporting `/model`, `/zdr`, `/online`, `/redact`, `/verify` (with `Ctrl+C` cancellation), `/clear`, `/exit`, and piped stdin.
- **Native Vercel AI SDK Embeddings & Images (`@wireseal/ai-sdk-provider` `v1.1.0`):** Added `WiresealEmbeddingModel` (with base64 Float32 decoding) and `WiresealImageModel` (with SSRF-hardened image URL fallback), strict `@ai-sdk/provider@2.0.5` assignability, and `APICallError` retry markers.
- **Gateway Protocol Superpowers:** Frame-1 SSE failover (`peekFirstSseEvent` with TTFB timeout & client abort propagation), structured `X-Wireseal-Web-Citations` header (exposed across Gateway, Web, TS SDK `v2.1.0`, AI SDK provider, Python SDK `v2.1.0`, and CLI), streaming `:cache` synthetic SSE replay with routing-posture isolation and Zero-Silent-Swap enforcement, real `RateLimit-*` headers from `QuotaCoordinatorDO`, normalized NVIDIA NIM `/v1/ocr`, and OpenRouter `/v1/rerank`.
- **Late-2026 Zero-Card Catalog Updates:** Repaired 8 stale upstream slugs (`vaaya`, `gonka`, `runcrate`, `llmtr`), reconciled 4 OpenRouter decision routes to ZDR, added `nvidia/nemotron-3.5-rerank-8b:free`, `stealth/glyph-cluster`, `qwen/qwen3.7-flash:free`, and 5 missing waterfall failover routes (96 verified zero-card models).

### Security & Reliability
- **Supply-Chain & CI Hardening:** Resolved all 18 Dependabot alerts (`undici >= 6.29.2`, `@fastify/busboy >= 3.2.2`, `pnpm audit`: 0 vulnerabilities), SHA-pinned every GitHub Action and Docker base image (`node:22-alpine@sha256:...`), and scoped `packages: write` to job level in `docker.yml`.
- **Red-Team & Cross-Model Audit Remediation:** Hardened `:redact` with 128-bit CSPRNG nonces, JSON tool/arg scrubbing, media/STT prompt redaction, and search-query nonce stripping; hardened Anti-StealC SSE inspection (strict multi-`data:` parsing, immediate `[DONE]` halt, doubled-prefix tool-name parity); unified canonical 8-hextet IPv6 SSRF protection; enforced `BETTER_AUTH_URL` and canonical origins across all OAuth start/callback/CIMD/MCP endpoints; added Merkle compactor roll-forward recovery and `QuotaCoordinatorDO` 35-day retention + legacy counter hydration.
- **Performance, RTL & Accessibility:** Eliminated `/keys` cold-load latency (`11.6s -> <300ms` via zero-cookie fast-path on `GET /api/auth/get-session` and static directory layout), fixed Persian cursive `.font-mono` rendering and RTL icon/table alignment, and resolved mobile `/connect` Axe `scrollable-region-focusable` violations.

## [v7.5.0] - 2026-12-24

### Added
- **Live Telemetry Observatory & Dynamic Routing (`/observatory`):** Public free-AI speed, uptime, p50 TTFT, and 429 reliability leaderboard powered by live gateway telemetry (`USAGE_AE` + rolling KV observations), replacing static provider rank when live samples exist.
- **Opt-In User-BYOK TrustScore Probes (`/verify`):** 1-click challenge verification using the caller's own connected free pool (zero operator spend), publishing live TrustScores and drift metrics.
- **Per-Key Daily Budgets & In-Place Management (`/api/keys`):** Per-key `RPD` and `TPD` daily budgets enforced in `QuotaCoordinatorDO`, plus `PATCH /api/keys` to edit metadata/scopes, pause/resume keys, or rotate secrets in place.
- **1-Click Cooldown Reset:** Interactive cooldown clearing in `PoolResetHud` (`POST /api/account/cooldowns/clear`) and CLI (`wireseal cooldowns clear`).
- **Broadcast Observability & Smart Alerts:** Opt-in zero-latency `ctx.waitUntil()` non-PII trace & alert export to OTLP, Langfuse, Helicone, PostHog, Sentry, Discord, and signed webhooks.
- **Full V5.0 Modifier & Protocol Parity:** `:redact` across `/v1/decisions`, `/v1/embeddings`, `/v1/rerank`, and `/v1/ocr`; 4 new MCP tools (`wireseal_decide`, `wireseal_ocr`, `wireseal_embed`, `wireseal_image`) plus `:online`/`:cache`/`provider` routing in `wireseal_delegate_subtask`; strict `json_schema` auto-repair on `/v1/messages`.
- **`.env` Bulk Vault Importer & Expanded Live Balances:** Auto-detect 15+ providers from pasted/dropped `.env` files, clearer multi-key pooling slots, and live balance/quota checks across OpenRouter, Kilo, BazaarLink, OrcaRouter, ElevenLabs, Cartesia, AI Horde, and Cloudflare Workers AI.
- **WebMCP & `skills.sh` Agent Readiness:** Client-side `modelContext` tool registration on `wireseal.dev` and standardized `skills/wireseal-gateway/SKILL.md`.
- **SDK v2 & Native Vercel AI SDK Provider:** Expanded `@wireseal/sdk` (`v2.0.0`) and Python `wireseal` (`v2.0.0`, with `AsyncWireseal` and `py.typed`) to all 17 endpoints + offline `verifyReceipt()`, published `@wireseal/shared` and `@wireseal/ai-sdk-provider` (eliminating shared-closure race conditions), and expanded `wireseal-verify` / `@wireseal/cli` + `/connect` to Codex CLI, Windsurf, Zed, Continue, Aider, Roo Code, and Open WebUI.
- **5 New Programmatic SEO Clusters:** Extended `/compare/*`, `/guides/*`, dedicated multimodal hubs (`/free-tts-api`, `/free-stt-whisper-api`, `/free-ocr-api`, `/free-image-api`, `/free-embeddings-rerank-api`), model-family hubs (`/free/*`), and error-rescue guides.
- **CI/CD & Supply-Chain Hardening:** Python SDK tests and Playwright/axe E2E smoke suite in CI, OIDC Trusted Publishing release workflow (`--provenance`), OpenSSF Scorecard, 6-hour live synthetic canary, expanded internal free-model scanner across all zero-card providers, and server-side Sentry capture in `apps/web`.

## [v7.4.0] - 2026-12-24

- Comprehensive security, edge performance, bundle size (`551 KB` landing chunk), SEO (`97/100` WhyWontAI), and UI clarity pass across Gateway, Verifier, and Web Portal.
- Live 1-Click OAuth for Cloudflare Workers AI and Kado alongside OpenRouter, Kilo Gateway CIMD, BazaarLink, and OrcaRouter.

## [v5.0.0] - 2026-12-23

- Initial public open-source release: hybrid AGPL-3.0 + Apache-2.0 monorepo, Ed25519 receipts, RFC 6962 C2SP `tlog-tiles` Merkle log, Anti-StealC firewall, 8 composable V5.0 modifiers, Scoped Virtual Keys, 30d Usage Analytics, `@wireseal/sdk`, Python `wireseal`, and `wireseal-verify` CLI.
