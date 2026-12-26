# Wireseal Public Roadmap

Wireseal stays 100% open source under a Hybrid Open-Core model (`AGPL-3.0-only` for server/portal, `Apache-2.0` for SDKs/CLI/verifier) with **0% BYOK markup forever** and **Zero-Operator-AI-Spend**.

## Shipped (2026 Q4)

- Unified OpenAI (`/v1/chat/completions`, `/v1/responses`), Anthropic (`/v1/messages`), Streamable HTTP MCP (`/mcp`), Calibrated Decisions (`/v1/decisions`), and Multimodal edge gateway.
- 6 live 1-Click OAuth zero-card providers + AES-256-GCM multi-key BYOK vault (up to 100 slots).
- 8 composable V5.0 routing modifiers (`:zdr`, `:fast`, `:fallback`, `:never-stop`, `:redact`, `:compact`, `:online`, `:cache`).
- Per-response Ed25519 cryptographic receipts, 15-minute RFC 6962 C2SP `tlog-tiles` Merkle log, and Anti-StealC tool-call firewall.
- Live Telemetry Observatory (`/observatory`), dynamic latency routing, opt-in user-BYOK TrustScore probes, per-key RPD/TPD budgets, 1-click cooldown reset, `.env` bulk importer, and Broadcast Observability (OTLP/Langfuse/Helicone/PostHog/Sentry/Webhooks).
- Official zero-dependency TypeScript (`@wireseal/sdk`), native Vercel AI SDK (`@wireseal/ai-sdk-provider`), Python (`wireseal` + `AsyncWireseal`), CLI (`@wireseal/cli` / `wireseal-verify` with `doctor` & `completion`), WebMCP, and `skills.sh` support.
- Local-only `/chat` browser workspace (replacing `/playground`) backed exclusively by IndexedDB with `<think>` reasoning traces, `:online` citations, Vision/OCR attachments, `/imagine` image generation, and inline Ed25519 verification.
- 1-Click Self-Hosting with hardened non-root `Dockerfile` / `docker-compose.yml` (`ghcr.io/arshiaxbt/wireseal:latest`), Railway dual-stack support, and Deploy-to-Cloudflare Workers Free + Neon Postgres template.
- 4-locale EN / FA / ZH / ES localization across interactive drawers, modals, chat workspace, and navigation.
- Verified PR review GitHub Action ([`arshiaxbt/wireseal-action`](https://github.com/arshiaxbt/wireseal-action)) with `:redact`, fail-closed `:zdr`, and Ed25519 receipt footers.

## Next Up (2027 Q1)

- **Ecosystem Integrations:** Official listings in `models.dev` (OpenCode, Cline, Goose), `LiteLLM`, `Vercel AI SDK`, `Open WebUI`, `LibreChat`, and `Continue`.
- **Interactive Multimodal & Decision Studio:** Expand `/chat` with dedicated interactive controls for Audio TTS/STT, Embeddings, Rerank, and `/v1/decisions`.
- **External C2SP Transparency Witness:** Independent GitHub Actions + Sigstore Rekor cosigning witness for cold-start split-view protection.

## Exploring (2027 Q2+)

- Overnight free-quota async Batch API (`/v1/batches`) via Cloudflare Queues / Workflows.
- Per-user semantic edge caching (`:cache=semantic`) via Cloudflare Vectorize.
- Team workspaces & shared BYOK pools for organizations.

Have a zero-card provider nomination or feature request? Open a thread in [GitHub Discussions](https://github.com/arshiaxbt/wireseal/discussions).
