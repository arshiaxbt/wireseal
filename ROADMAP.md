# Wireseal Public Roadmap

Wireseal stays 100% open source under a Hybrid Open-Core model (`AGPL-3.0-only` for server/portal, `Apache-2.0` for SDKs/CLI/verifier) with **0% BYOK markup forever** and **Zero-Operator-AI-Spend**.

## Shipped (2026 Q4)

- Unified OpenAI (`/v1/chat/completions`, `/v1/responses`), Anthropic (`/v1/messages`), Streamable HTTP MCP (`/mcp`), Calibrated Decisions (`/v1/decisions`), and Multimodal edge gateway.
- 6 live 1-Click OAuth zero-card providers + AES-256-GCM multi-key BYOK vault (up to 100 slots).
- 8 composable V5.0 routing modifiers (`:zdr`, `:fast`, `:fallback`, `:never-stop`, `:redact`, `:compact`, `:online`, `:cache`).
- Per-response Ed25519 cryptographic receipts, 15-minute RFC 6962 C2SP `tlog-tiles` Merkle log, and Anti-StealC tool-call firewall.
- Live Telemetry Observatory (`/observatory`), dynamic latency routing, opt-in user-BYOK TrustScore probes, per-key RPD/TPD budgets, 1-click cooldown reset, `.env` bulk importer, and Broadcast Observability (OTLP/Langfuse/Helicone/PostHog/Sentry/Webhooks).
- Official zero-dependency TypeScript (`@wireseal/sdk`), native Vercel AI SDK (`@wireseal/ai-sdk-provider`), Python (`wireseal` + `AsyncWireseal`), CLI (`@wireseal/cli` / `wireseal-verify`), WebMCP, and `skills.sh` support.

## Next Up (2027 Q1)

- **Ecosystem Integrations:** Official listings in `models.dev` (OpenCode, Cline, Goose), `LiteLLM`, `Vercel AI SDK`, `Open WebUI`, `LibreChat`, and `Continue`.
- **Interactive Multimodal & Decision Studio:** Browser UI in `/playground` for Image, Audio TTS/STT, OCR, Embeddings, and `/v1/decisions`, plus instant Zero-Signup execution.
- **1-Click Self-Hosting:** Vendor-neutral `Dockerfile` / `docker-compose.yml` (Bun/Node + Postgres/SQLite) and Deploy-to-Cloudflare template.
- **External C2SP Transparency Witness:** Independent GitHub Actions + Sigstore Rekor cosigning witness for cold-start split-view protection.
- **Full Localization Parity:** 100% EN / FA / ZH / ES coverage across all interactive drawers, modals, and developer guides.

## Exploring (2027 Q2+)

- Overnight free-quota async Batch API (`/v1/batches`) via Cloudflare Queues / Workflows.
- Per-user semantic edge caching (`:cache=semantic`) via Cloudflare Vectorize.
- Verified PR review GitHub Action (`arshiaxbt/wireseal-action`) with Ed25519 receipt footers.
- Team workspaces & shared BYOK pools for organizations.

Have a zero-card provider nomination or feature request? Open a thread in [GitHub Discussions](https://github.com/arshiaxbt/wireseal/discussions).
