# @wireseal/ai-sdk-provider

Zero-dependency native Vercel AI SDK v2 (`ProviderV2` / `LanguageModelV2`) provider for the [Wireseal AI Gateway](https://wireseal.dev).

- **Native AI SDK v2 (`specificationVersion: 'v2'`)** — works directly with `generateText`, `streamText`, and `generateObject` from `ai`.
- **Zero mandatory runtime dependencies** — pure Fetch + Web Streams, Node >= 20 and Edge ready.
- **Concurrency-safe `providerMetadata.wireseal`** — zero shared mutable state between overlapping calls; every `doGenerate` result and every `doStream` terminal `finish` chunk carries its own isolated `receiptId`, `modelServed`, `servedProvider`, `redactedCount`, `cacheStatus`, `zdrEnforced`, `failoverCount`, and Ed25519 `signature`.
- **SSE `: wireseal-receipt` trailer extraction** — streams tokens immediately and attaches the signed Ed25519 receipt trailer to the final `finish` chunk.
- **Apache-2.0 licensed**.

## Install

```bash
npm install @wireseal/ai-sdk-provider ai
```

## Quickstart

```ts
import { generateText, streamText } from 'ai';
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
//   cacheStatus: 'MISS',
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
```

## Routing and errors

`await wireseal.models.list({ include_offline: true, connected_only: false })` returns the catalog. Check `data[i].routes?.[j]?.live_available` for the health of a specific route. Missing health means unknown.

Set `defaultModifiers` on the provider, `modifiers` on the model, or `providerOptions.wireseal.modifiers` on a call. A call override takes precedence. The flags `zdr`, `neverStop`, `redact`, `online` and `cache` map to `:zdr`, `:never-stop`, `:redact`, `:online` and `:cache`. An explicit `false` removes the corresponding suffix.

Use `WiresealProviderError.isInstance(err)` for HTTP failures and stream error parts. The error retains the AI SDK fields and exposes `code`, `type`, `retryAfterSeconds`, `wireseal` and `exhaustedProviders`. Each provider can report its own `status` and `kind` (`rate_limited`, `quota_exhausted`, `timeout` or `upstream_error`). Use `parseWiresealErrorContext(err)` to read routing details from an error or decoded body.

## License

Apache-2.0 — see [LICENSE](./LICENSE) and [NOTICE](./NOTICE).
