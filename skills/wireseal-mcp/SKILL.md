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
- **Zero-Auth Docs MCP:** `https://api.wireseal.dev/docs/mcp` (read-only search, topic guides, endpoint specs, and `wireseal://docs/*` resources)
- **Server Cards:** `https://wireseal.dev/.well-known/mcp/server-card.json` · `https://api.wireseal.dev/mcp/server-card` · `https://api.wireseal.dev/docs/mcp/server-card`
- **OAuth 2.1 Discovery:** `https://wireseal.dev/.well-known/oauth-authorization-server` · `https://api.wireseal.dev/.well-known/oauth-protected-resource` · `https://wireseal.dev/auth.md`
- **Local Stdio Bridge:** `npx @wireseal/cli mcp`

## Product MCP Tools (`wireseal_<verb>_<noun>`)
- Zero-auth: `wireseal_list_live_models`, `wireseal_verify_receipt`
- Authenticated: `wireseal_check_pool_health`, `wireseal_list_recent_receipts`, `wireseal_delegate_subtask`, `wireseal_score_decision`, `wireseal_extract_ocr`, `wireseal_create_embeddings`, `wireseal_generate_image`, `wireseal_transcribe_audio`
- MCP Resources (`resources/list` + `resources/read`): `wireseal://catalog/models`, `wireseal://transparency/checkpoint`, `wireseal://sandbox/guide`

## Zero-Spend Deterministic Sandbox (`/v1/sandbox`)
Exercise OpenAI, Anthropic, and Responses contracts, SSE `: wireseal-receipt` trailers, `:redact` PII scrubbing, and real Ed25519 signatures without credentials or production quota usage:
```bash
curl -sS https://api.wireseal.dev/v1/sandbox/chat/completions \
  -H "Authorization: Bearer wsl_test_sandbox" \
  -H "Content-Type: application/json" \
  -d '{"model":"wireseal/sandbox-echo:zdr:redact","messages":[{"role":"user","content":"Verify Wireseal sandbox"}]}'
```
