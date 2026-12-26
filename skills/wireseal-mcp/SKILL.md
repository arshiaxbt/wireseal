---
name: wireseal-mcp
description: Connect coding agents, IDEs, and MCP hosts to Wireseal Streamable HTTP Product MCP (/mcp), Zero-Auth Docs MCP (/docs/mcp), OAuth 2.1 PKCE/CIMD flows, MCP resources, and the zero-spend sandbox (/v1/sandbox).
metadata:
  version: "5.1.0"
  homepage: "https://wireseal.dev/connect"
---

# Wireseal MCP & Sandbox — Agent Host Integration

Use this skill when connecting Claude Desktop, Claude Code, Cursor, Windsurf, VS Code, ChatGPT, or custom autonomous agents to Wireseal's Streamable HTTP MCP servers and zero-spend testing sandbox.

## MCP Servers (Streamable HTTP, Protocol `2025-03-26`)
- **Product Gateway MCP:** `https://api.wireseal.dev/mcp` (OAuth 2.1 + S256 PKCE / CIMD / DCR or `Authorization: Bearer wsl_live_...`)
- **Zero-Auth Docs MCP:** `https://api.wireseal.dev/docs/mcp`
- **Server Cards:** `https://wireseal.dev/.well-known/mcp/server-card.json` · `https://api.wireseal.dev/docs/mcp/server-card`
- **Zero-Spend Sandbox:** `https://api.wireseal.dev/v1/sandbox` (no API key required; optional `Bearer wsl_test_sandbox`)

## Discover and authenticate

Start with `initialize`, then send `notifications/initialized` and `tools/list`. Use [auth.md](https://wireseal.dev/auth.md) for authorization code exchange with S256 PKCE. Request only the necessary scopes (`mcp:read`, `mcp:inference`).
Sign in with GitHub, Google, or X OAuth. Email magic links are also available. The limits are 10 active keys per account, up to 5 new keys per hour. BYOK options include llm-kiwi and z-ai (regional opt-in for z-ai).
- Anonymous tools include `wireseal_list_live_models`, `wireseal_verify_receipt`.
- Authenticated tools include `wireseal_check_pool_health`, `wireseal_list_recent_receipts`, `wireseal_delegate_subtask`, `wireseal_score_decision`, `wireseal_extract_ocr`, `wireseal_create_embeddings`, `wireseal_generate_image`, `wireseal_transcribe_audio`.

Use `search_docs`, `get_docs_page` or `get_endpoint` on the separate documentation server. Read catalog, checkpoint and sandbox instructions via `resources/list` and `resources/read` on the product server.
101 models (53 LLMs and 48 media and decision models) across 45 providers, with 18 guides. Check routes[].live_available for each provider on GET /v1/models. Model availability alone does not establish access to a route. When present, error.wireseal.exhaustedProviders[] contains WiresealExhaustedProviderInfo entries. Optional status is the upstream HTTP status and kind is one of rate_limited, quota_exhausted, timeout, upstream_error.

Test the sandbox without a secret:
```bash
curl -sS https://api.wireseal.dev/v1/sandbox/chat/completions \
  -H 'Content-Type: application/json' \
  -d '{"model":"wireseal/sandbox-echo","messages":[{"role":"user","content":"Hello"}]}'
```
