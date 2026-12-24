# Changelog

All notable changes to Wireseal are documented in this file.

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
