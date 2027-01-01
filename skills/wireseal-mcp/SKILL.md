---
name: wireseal-mcp
description: Connect coding agents, IDEs, and MCP hosts to Wireseal Streamable HTTP Product MCP (/mcp), Zero-Auth Docs MCP (/docs/mcp), OAuth 2.1 PKCE/CIMD flows, MCP resources, and the zero-spend sandbox (/v1/sandbox).
metadata:
  version: "8.0.0"
  homepage: "https://wireseal.dev/connect"
---

# Wireseal MCP & Sandbox — Agent Host Integration

Use this skill when connecting Claude Desktop, Claude Code, Grok Build, Windsurf, VS Code, ChatGPT, or custom autonomous agents to Wireseal's Streamable HTTP MCP servers and zero-spend testing sandbox.

## MCP Servers (Streamable HTTP, Protocol `2025-03-26`, negotiates up to `2026-07-28` + SEP-1865 MCP Apps)
- **Product Gateway MCP:** `https://api.wireseal.dev/mcp` (OAuth 2.1 + S256 PKCE / CIMD / DCR or `Authorization: Bearer wsl_live_...`)
- **Zero-Auth Docs MCP:** `https://api.wireseal.dev/docs/mcp`
- **Interactive MCP Apps (`text/html;profile=mcp-app`):** `ui://wireseal/model-picker`, `ui://wireseal/receipt-verifier`, `ui://wireseal/live-observatory`
- **Server Cards:** `https://wireseal.dev/.well-known/mcp/server-card.json` · `https://api.wireseal.dev/docs/mcp/server-card`
- **Zero-Spend Sandbox:** `https://api.wireseal.dev/v1/sandbox` (no API key required; optional `Bearer wsl_test_sandbox`)

## Discover and authenticate

Start with `initialize`, then send `notifications/initialized` and `tools/list`. Use [auth.md](https://wireseal.dev/auth.md) for authorization code exchange with S256 PKCE. Request only the necessary scopes (`mcp:read`, `mcp:inference`).
Sign in with GitHub, Google, or Email (magic links). X can be linked as a secondary method inside /account. The limits are 10 active keys per account, up to 5 new keys per hour. BYOK options include llm-kiwi and z-ai (regional opt-in for z-ai).
- Anonymous tools include `wireseal_list_live_models`, `wireseal_verify_receipt`, `wireseal_get_live_observatory`, `wireseal_can_run`.
- Authenticated tools include `wireseal_check_pool_health`, `wireseal_list_recent_receipts`, `wireseal_delegate_subtask`, `wireseal_score_decision`, `wireseal_extract_ocr`, `wireseal_create_embeddings`, `wireseal_generate_image`, `wireseal_transcribe_audio`, `wireseal_web_search`.

Use `search_docs`, `get_docs_page` or `get_endpoint` on the separate documentation server. Read catalog, checkpoint and sandbox instructions via `resources/list` and `resources/read` on the product server.
104 models (54 LLMs and 50 media and decision models) across 48 providers, with 36 guides. Check routes[].live_available for each provider on GET /v1/models. Model availability alone does not establish access to a route. Preview your eligible chat routes and exclusions with authenticated GET /v1/route/explain?model=wireseal/never-stop:fast or POST /v1/route/explain. With :fast, a slow first response can trigger a second eligible request. Both attempts may consume upstream quota. When present, error.wireseal.exhaustedProviders[] contains WiresealExhaustedProviderInfo entries. Optional status is the upstream HTTP status and kind is one of rate_limited, quota_exhausted, timeout, upstream_error.

Use `POST /v1/route/explain` with your chat body to preview `eligibleCandidates`, `skippedCandidates` and any `hedgeDelayMs` without running inference. With `:fast` pre-first-byte hedging, the first valid JSON response or usable SSE event wins. On inference, `X-Wireseal-Hedged: true` confirms a second attempt started and `X-Wireseal-Hedge-Delay-Ms` reports how long the gateway waited to launch it.

Test the sandbox without a secret:
```bash
curl -sS https://api.wireseal.dev/v1/sandbox/chat/completions \
  -H 'Content-Type: application/json' \
  -d '{"model":"wireseal/sandbox-echo","messages":[{"role":"user","content":"Hello"}]}'
```
