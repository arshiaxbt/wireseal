# Wireseal Composable Modifiers, Routing & Virtual Aliases

All 8 routing modifiers can be appended to any canonical model slug or virtual alias in **any order** (for example: `wireseal/never-stop:redact:compact:cache` or `openai/gpt-6.2-sol:zdr:fast`).

## Composable Modifiers

| Modifier | Header Equivalent | Behavior |
| :--- | :--- | :--- |
| `:zdr` | `X-Wireseal-Zdr-Only: true` | **Zero Data Retention (ZDR).** Restricts routing and fallback to routes classified as ZDR by the gateway. Returns `HTTP 422` if no ZDR route is connected or if combined with `:online`. |
| `:fast` | `X-Wireseal-Sort: latency` | Prioritizes lowest live observed p50 TTFT / highest throughput healthy routes. |
| `:fallback` | `X-Wireseal-Allow-Fallback: true` | Enables cross-provider fallback within the requested model's verified upstream routes on `402`/`429`/`5xx`. |
| `:never-stop` | `X-Wireseal-Never-Stop: true` | Allows a peer model on a different provider when the requested model exhausts its quota (`402` or `429`). |
| `:redact` | `X-Wireseal-Redact: true` | Masks recognized secrets and email addresses in supported text in RAM. By default the gateway restores placeholders in replies. Set `X-Wireseal-Redact-Mode: one-way` to keep them masked. Redaction does not request ZDR. |
| `:compact` | `X-Wireseal-Compact: true` | Deterministically collapses repetitive stack frames, oversized inline base64/hex blobs, extra blank lines, and long older tool outputs (>4,000 chars) while preserving system prompts and recent turns (`X-Wireseal-Compacted-Chars`). |
| `:online` | `X-Wireseal-Online: true` | Grounds any LLM with zero-key live web search snippets and dated citations (`X-Wireseal-Web-Search: active`). Fails closed (`HTTP 422`) when `:zdr` is active. |
| `:cache` | `X-Wireseal-Cache: true` | Requests exact-match response caching where eligible. Check `X-Wireseal-Cache` for `HIT`, `MISS` or `BYPASS` when emitted. |

## Private code and sensitive prompts

For a private repository, use `wireseal/never-stop:zdr:redact` to combine failover, the ZDR routing restriction and text masking. Each is independent. A request using only `:redact` can still use a non-ZDR route. A request using only `:zdr` can still send unmasked text. Keep secrets out of metadata and attachments and check the provider's account-level retention settings. A signed `zdrEnforced` field records the gateway's routing decision.

## Response cache

- **Opt out** with `X-Wireseal-Cache: no-store`. This overrides `:cache` and key defaults. `false` and `0` also disable response caching.
- **Explicit opt-in** comes from `:cache`, `X-Wireseal-Cache: true` (or `1`), or a cache-enabled key on non-streaming requests. It can apply even with nonzero temperature. `X-Wireseal-Cache: auto` applies only to non-streaming requests at temperature zero (or deterministic non-chat endpoints when temperature is omitted).
- **Strict bypass (`X-Wireseal-Cache: BYPASS`)** always applies whenever:
  1. **Streaming is enabled (`stream: true`)** — streaming requests always bypass the response cache across Chat Completions, Messages, and Responses.
  2. **Redaction is active (`:redact` or `X-Wireseal-Redact: true`)** — active `:redact` always bypasses the response cache, even when zero secrets or PII tokens were matched.
  3. **Zero Data Retention (`:zdr` / `zdrOnly`)** or **live web search (`:online`)** is active.
  4. **`X-Wireseal-Cache: no-store`** is sent, or the request originates from playground or live-proof traffic.

The response cache, upstream prompt caching and [receipt persistence](CRYPTOGRAPHY.md#receipt-delivery) are separate. A response cache hit can still receive a fresh receipt.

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
