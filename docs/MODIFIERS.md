# Wireseal Composable Modifiers, Routing & Virtual Aliases

All 8 routing modifiers can be appended to any canonical model slug or virtual alias in **any order** (for example: `wireseal/never-stop:redact:compact:cache` or `qwen/qwen3.8-27b:zdr:fast`).

## Composable Modifiers

| Modifier | Header Equivalent | Behavior |
| :--- | :--- | :--- |
| `:zdr` | `X-Wireseal-Zdr-Only: true` | **Zero Data Retention (ZDR).** Restricts routing and fallback to routes classified as ZDR by the gateway. Returns `HTTP 422` if no ZDR route is connected or if combined with `:online`. |
| `:fast` | `X-Wireseal-Sort: latency` for ordering only | Prioritizes fast routes. The modifier also enables pre-first-byte hedging for chat inference. |
| `:fallback` | `X-Wireseal-Allow-Fallback: true` | Allows fallback to a different model. Without model failover, the gateway can still rotate credentials and providers serving the same pinned model. |
| `:never-stop` | `X-Wireseal-Never-Stop: true` | Allows eligible peer models when a route is unavailable, rate-limited or fails before a usable response. |
| `:redact` | `X-Wireseal-Redact: true` | Masks recognized secrets and email addresses in supported text in RAM. By default the gateway restores placeholders in replies. Set `X-Wireseal-Redact-Mode: one-way` to keep them masked. Redaction does not request ZDR. |
| `:compact` | `X-Wireseal-Compact: true` | Deterministically collapses repetitive stack frames, oversized inline base64/hex blobs, extra blank lines, and long older tool outputs (>4,000 chars) while preserving system prompts and recent turns (`X-Wireseal-Compacted-Chars`). |
| `:online` | `X-Wireseal-Online: true` | Grounds any LLM with zero-key live web search snippets and dated citations (`X-Wireseal-Web-Search: active`). Fails closed (`HTTP 422`) when `:zdr` is active. |
| `:cache` | `X-Wireseal-Cache: true` | Requests exact-match response caching where eligible. Check `X-Wireseal-Cache` for `HIT`, `MISS` or `BYPASS` when emitted. |

## Preview a route and control latency

Use the same authentication and provider headers as chat. Both methods inspect your current pools, health and cooldowns without generating tokens, acquiring an inference lease or refreshing OAuth tokens.

```sh
curl 'https://api.wireseal.dev/v1/route/explain?model=wireseal/never-stop:fast' \
  -H "Authorization: Bearer $WIRESEAL_API_KEY"

curl https://api.wireseal.dev/v1/route/explain \
  -H "Authorization: Bearer $WIRESEAL_API_KEY" -H 'Content-Type: application/json' \
  -d '{"model":"deepseek/deepseek-v4.1:zdr:fast","provider":{"order":["munito","tokenrouter"]}}'
```

The response lists `eligibleCandidates` in dispatch order and `skippedCandidates` with reason codes. Include optional chat messages in a POST to preview prompt-aware routing. The shorthand `deepseek/deepseek-v4.1` pins the Flash 1214 checkpoint. A pinned request stays on its model unless you allow a fallback.

With `:fast`, a second eligible upstream can start if the first has yet to return valid JSON or a usable SSE event. The delay uses observed p95 time to first token or route latency, clamped to 1,200–4,500 ms with a 2,200 ms default. Both attempts may consume upstream quota. The gateway aborts the loser and signs the winning route. Look for `X-Wireseal-Hedged: true` and `X-Wireseal-Hedge-Delay-Ms`. Setting `provider.allow_fallbacks` to `false` limits dispatch to one candidate. All attempts honor `:zdr`.

### Optional gateway flags

Set `FEATUREFLIP_SERVER_KEY` as a gateway secret to enable Featureflip. With the key unset the SDK does no network I/O. The defaults are an empty JSON array for `gateway-provider-kill-switches` and `true` for both `gateway-never-stop-fast-enabled` and `gateway-route-explain-enabled`. List provider IDs to exclude them, including cached replies. Disabling hedging keeps latency ordering. Disabling explain returns HTTP 503.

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
