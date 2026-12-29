# @wireseal/ai-sdk-provider

Zero-dependency native Vercel AI SDK v6 (`ProviderV3` / `LanguageModelV3` / `EmbeddingModelV3` / `ImageModelV3`) provider for the [Wireseal AI Gateway](https://wireseal.dev).

- **Native AI SDK v6 (`specificationVersion: 'v3'`)** — works directly with `generateText`, `streamText`, `embed`, `embedMany`, `generateImage`, and `ToolLoopAgent` from `ai@^6.0.0` (compatible with `@ai-sdk/provider@^3.0.0`).
- **File inputs** — chat accepts user images as URLs, bytes or base64. PDF and other non-image files, and files in assistant messages, are omitted with an `unsupported` warning in the `warnings` array returned by `doGenerate` or the `stream-start` part of `doStream`.
- **Zero mandatory runtime dependencies** — pure Fetch + Web Streams, Node >= 20 and Edge ready.
- **Concurrency-safe `providerMetadata.wireseal`** — zero shared mutable state between overlapping calls; every `doGenerate` / `doEmbed` result and every `doStream` terminal `finish` chunk carries its own isolated `receiptId`, `modelServed`, `servedProvider`, `redactedCount`, `cacheStatus`, `zdrEnforced`, `failoverCount`, and Ed25519 `signature`.
- **SSE `: wireseal-receipt` trailer extraction** — streams tokens immediately and attaches the signed Ed25519 receipt trailer to the final `finish` chunk alongside V3 structured `usage` (`inputTokens` / `outputTokens`) and `finishReason` (`{ unified, raw }`).
- **Apache-2.0 licensed**.

## Install

`@wireseal/ai-sdk-provider` 2.x implements `ProviderV3` (`LanguageModelV3`, `EmbeddingModelV3`, `ImageModelV3`) for Vercel AI SDK v6 (`ai@^6.0.0`, `@ai-sdk/provider@^3.0.0`). If you are still on AI SDK v5, use `@wireseal/ai-sdk-provider@1` until upgrading both packages together.

```bash
npm install @wireseal/ai-sdk-provider@2 ai@6
```

## Quickstart

```ts
import { generateText, streamText, embed } from 'ai';
import { createWiresealProvider, wireseal } from '@wireseal/ai-sdk-provider';

// 1. Default instance (reads WIRESEAL_API_KEY from env)
const { text, providerMetadata } = await generateText({
  model: wireseal('wireseal/never-stop', { modifiers: { zdr: true, redact: true } }),
  prompt: 'Explain zero-data-retention routing in one sentence.',
});

console.log(text);
console.log(providerMetadata?.wireseal);
// {
//   receiptId: 'rcpt_...',
//   modelServed: '...',
//   servedProvider: '...',
//   redactedCount: 0,
//   cacheStatus: 'BYPASS',
//   zdrEnforced: true,
//   failoverCount: 0,
//   signature: '...'
// }

// 2. Custom provider instance with streaming
const custom = createWiresealProvider({
  apiKey: process.env.WIRESEAL_API_KEY!,
  defaultModifiers: { neverStop: true, cache: true },
  defaultProviderRouting: { sort: 'latency', allow_fallbacks: true },
});

const result = streamText({
  model: custom('wireseal/auto-code'),
  prompt: 'Write a TypeScript binary search helper.',
});

for await (const delta of result.textStream) {
  process.stdout.write(delta);
}
console.log('\nStream receipt:', (await result.providerMetadata)?.wireseal);

// 3. Embeddings (ProviderV3 embeddingModel)
const { embedding } = await embed({
  model: custom.embeddingModel('wireseal/embed'),
  value: 'Ed25519 receipt transparency log',
});
console.log('Dimensions:', embedding.length);
```

## Routing and errors

Use `provider: { only: ["groq"] }` to restrict routing. Omit `only` to leave it unrestricted. An explicitly empty list raises `TypeError` before dispatch. A separate `X-Wireseal-Provider-Only` header and a JSON allowlist must both permit a route. Set `allow_fallbacks` to `false` to try one route, including with `:never-stop`.

`await wireseal.models.list({ include_offline: true, connected_only: false })` returns the catalog. Check `data[i].routes?.[j]?.live_available` for the health of a specific route. Missing health means unknown.

Set `defaultModifiers` on the provider, `modifiers` on the model, or `providerOptions.wireseal.modifiers` on a call. A call override takes precedence. The flags `zdr`, `fast`, `fallback`, `neverStop`, `redact`, `compact`, `online`, and `cache` map to `:zdr`, `:fast`, `:fallback`, `:never-stop`, `:redact`, `:compact`, `:online`, and `:cache` (with `fast` also setting `X-Wireseal-Sort: latency` when no explicit sort is configured, and `fallback` setting `X-Wireseal-Allow-Fallback: true`). An explicit `false` removes the corresponding suffix.

Use `WiresealProviderError.isInstance(err)` for HTTP failures and stream error parts. The error retains the AI SDK fields and exposes `code`, `type`, `retryAfterSeconds`, `wireseal` and `exhaustedProviders`. Each provider can report its own `status` and `kind` (`rate_limited`, `quota_exhausted`, `timeout` or `upstream_error`). Use `parseWiresealErrorContext(err)` to read routing details from an error or decoded body.

## License

Apache-2.0 — see [LICENSE](./LICENSE) and [NOTICE](./NOTICE).
