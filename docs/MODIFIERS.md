# Wireseal Composable Modifiers, Routing & Virtual Aliases

All 8 routing modifiers can be appended to any canonical model slug or virtual alias in **any order** (for example: `wireseal/never-stop:redact:compact:cache` or `openai/gpt-6.2-sol:zdr:fast`).

## Composable Modifiers

| Modifier | Header Equivalent | Behavior |
| :--- | :--- | :--- |
| `:zdr` | `X-Wireseal-Zdr-Only: true` | **Fail-closed Zero-Data-Retention.** Restricts routing strictly to ZDR-verified upstreams. Returns `HTTP 422` if no ZDR route is connected or if combined with `:online`. |
| `:fast` | `X-Wireseal-Sort: latency` | Prioritizes lowest live observed p50 TTFT / highest throughput healthy routes. |
| `:fallback` | `X-Wireseal-Allow-Fallback: true` | Enables cross-provider fallback within the requested model's verified upstream routes on `402`/`429`/`5xx`. |
| `:never-stop` | `X-Wireseal-Never-Stop: true` | Deterministic 4-model distinct-provider peer cascade on `402`/`429` exhaustion. Bare pinned models without `:never-stop` enforce strict Zero-Silent-Fallback. |
| `:redact` | `X-Wireseal-Redact: true` | **In-RAM Reversible Secret & PII Shield.** Scrubs API keys (`sk-`, `wsl_live_`, `ghp_`, `AIza`, `nvapi-`, `gsk_`, `xox*`, `AKIA`), JWTs, PEM keys, DB URLs, bearer tokens, and emails before upstream egress, then restores them across JSON and SSE replies (`X-Wireseal-Redact-Mode: one-way` keeps output scrubbed). Supported across chat, responses, messages, decisions, embeddings, rerank, and OCR. |
| `:compact` | `X-Wireseal-Compact: true` | Deterministically collapses repetitive stack frames, oversized inline base64/hex blobs, extra blank lines, and long older tool outputs (>4,000 chars) while preserving system prompts and recent turns (`X-Wireseal-Compacted-Chars`). |
| `:online` | `X-Wireseal-Online: true` | Grounds any LLM with zero-key live web search snippets and dated citations (`X-Wireseal-Web-Search: active`). Fails closed (`HTTP 422`) when `:zdr` is active. |
| `:cache` | `X-Wireseal-Cache: true` | Serves repeated deterministic non-streaming requests from Cloudflare Edge Cache at `$0` upstream quota (`X-Wireseal-Cache: HIT`) while signing fresh Ed25519 receipts. Automatically bypasses `:zdr`, `:online`, streaming, and redacted prompts. |

## Granular `provider` Routing Preferences

Pass a `provider` object in the request body (or `X-Wireseal-Provider-*` headers):

```json
{
  "model": "deepseek/deepseek-v4.1-flash-1214",
  "provider": {
    "order": ["groq", "google-ai-studio", "openrouter"],
    "ignore": ["aihorde"],
    "sort": "latency",
    "allow_fallbacks": true
  }
}
```

## Virtual Aliases & Saved Combos

- **LLM Aliases:** `wireseal/never-stop`, `wireseal/auto`, `wireseal/auto-code`, `wireseal/flagship`, `wireseal/subagent`, `wireseal/reasoning`, `wireseal/coding`, `wireseal/vision`, `wireseal/fast`
- **Media & Decision Aliases:** `wireseal/decision`, `wireseal/image`, `wireseal/tts`, `wireseal/stt`, `wireseal/embed`, `wireseal/rerank`, `wireseal/3d`, `wireseal/ocr`
- **Custom Combos:** Save up to `10` reusable failover chains (`8` steps each) at `/keys` and call `wireseal/combo/<slug>`, or pass inline comma-separated chains (`model-a,model-b`).
- **Session-Sticky Prompt Caching:** Send `X-Wireseal-Session-Id: <id>` to pin multi-turn sessions to a warm provider for 10 minutes (`X-Wireseal-Cache-Read-Tokens`).
