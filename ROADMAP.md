# Wireseal Public Roadmap

Wireseal stays 100% open source under a Hybrid Open-Core model (`AGPL-3.0-only` for server/portal, `Apache-2.0` for SDKs/CLI/verifier) with **0% BYOK markup** and **Zero-Operator-AI-Spend**.

## Shipped (2026 Q4 — v5.3)

- Unified OpenAI (`/v1/chat/completions`, `/v1/responses`), Anthropic (`/v1/messages`), Streamable HTTP MCP (`/mcp`, `/docs/mcp`), Calibrated Decisions (`/v1/decisions`), and Multimodal edge gateway.
- 6 live 1-Click OAuth zero-card providers + default-on zero-signup pools + AES-256-GCM multi-key BYOK vault (up to 100 slots).
- 8 composable v5.3 routing modifiers (`:zdr`, `:fast`, `:fallback`, `:never-stop`, `:redact`, `:compact`, `:online`, `:cache`).
- Per-response Ed25519 cryptographic receipts, 15-minute RFC 6962 C2SP `tlog-tiles` Merkle log, shareable receipt permalinks (`/verify/[receiptId]`) with two-stage seal & clickable Merkle path explorer, dynamic `1200×630` SVG receipt cards (`/api/og/receipt/[id]`), and Anti-StealC tool-call firewall.
- Interactive `SEP-1865` MCP Apps (`ui://wireseal/model-picker`, `ui://wireseal/receipt-verifier`, `ui://wireseal/live-observatory`) and `wireseal_can_run` preflight capability & fail-closed `:zdr` negotiation across `/mcp` and zero-auth `/docs/mcp`.
- The Kyoto Test (`/kyoto`): deterministic offline byte-by-byte UTF-8 SSE tool-call & post-keepalive HTTP `429` replay lab with a downloadable `Apache-2.0` JSON fixture.
- Live Telemetry Observatory (`/observatory`), dynamic latency routing, opt-in user-BYOK TrustScore probes, per-key RPD/TPD budgets, 1-click cooldown reset, `.env` bulk importer, and Broadcast Observability (OTLP/Langfuse/Helicone/PostHog/Sentry/Webhooks).
- Official zero-dependency TypeScript (`@wireseal/sdk`), native Vercel AI SDK v6 `ProviderV3` (`@wireseal/ai-sdk-provider@2.0.0`), Python (`wireseal` + `AsyncWireseal`), CLI (`@wireseal/cli` / `wireseal-verify` with `wireseal run -- <claude|codex|opencode>`, 20+ `init` presets, `doctor` & `completion`), WebMCP, and `skills.sh` support.
- Local-only `/chat` browser workspace (replacing `/playground`) backed exclusively by IndexedDB with `<think>` reasoning traces, `:online` citations, Vision/OCR attachments, `/imagine` image generation, `Fold the Chain`, `Hold Alt` local estimated prompt preview (`See what leaves`), and inline Ed25519 verification.
- 1-Click Self-Hosting with hardened non-root `Dockerfile` / `docker-compose.yml` (`ghcr.io/arshiaxbt/wireseal:latest`), Railway dual-stack support, and Cloudflare Workers + Neon Postgres deployment guides.
- 12-locale subfolder internationalization (`en`, `fa`, `zh`, `es`, `ja`, `ko`, `de`, `fr`, `pt`, `ru`, `ar`, `tr`, including FA/AR RTL) across all 14 core portal routes, interactive drawers, modals, chat workspace, and navigation.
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
