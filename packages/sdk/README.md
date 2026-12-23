# @wireseal/sdk

Official zero-dependency TypeScript / JavaScript SDK and Vercel AI SDK helper for the [Wireseal AI Gateway](https://wireseal.dev).

- **Zero runtime dependencies** — built on native `fetch` and WebCrypto.
- **Node >= 20 & Edge ready** — runs cleanly on Node.js, Cloudflare Workers, Vercel Edge, Deno, Bun, and modern browsers.
- **Dual ESM + CJS** with full TypeScript declarations (`.` and `./ai-sdk`).
- **Cryptographic receipt metadata** — typed `parseWiresealHeaders()` plus SSE `: wireseal-receipt` trailer extraction on streams.
- **All 8 composable routing modifiers** (`:zdr`, `:fast`, `:fallback`, `:never-stop`, `:redact`, `:compact`, `:online`, `:cache`) and granular `provider` routing.
- **Apache-2.0 licensed**.

## Install

```bash
npm install @wireseal/sdk
# or
pnpm add @wireseal/sdk
```

## Quickstart

```ts
import { createWiresealClient, buildWiresealModelId } from '@wireseal/sdk';

const client = createWiresealClient({
  apiKey: process.env.WIRESEAL_API_KEY!,
  defaultModifiers: { redact: true, cache: true },
  defaultProviderRouting: { sort: 'latency', allow_fallbacks: true },
  sessionId: 'sess_demo_01',
});

const { data, meta } = await client.chat.completions.create({
  model: buildWiresealModelId('openai/gpt-6.2-sol', { zdr: true, neverStop: true }),
  messages: [{ role: 'user', content: 'Summarize Wireseal receipts in one sentence.' }],
});

console.log(data.choices[0]?.message.content);
console.log(meta.receiptId, meta.servedProvider, meta.signature);
```

## Streaming with Final Receipt Metadata

```ts
const stream = await client.chat.completions.create({
  model: 'wireseal/auto:redact:never-stop',
  messages: [{ role: 'user', content: 'Write a haiku about cryptographic proofs.' }],
  stream: true,
});

for await (const chunk of stream) {
  process.stdout.write(chunk.choices[0]?.delta?.content ?? '');
}

// Includes signature captured from the `: wireseal-receipt` SSE trailer
console.log('\nReceipt:', stream.meta.receiptId, stream.meta.signature);
```

## Endpoints

- `client.chat.completions.create(params)` — OpenAI-compatible sync & streaming chat completions (`POST /v1/chat/completions`)
- `client.responses.create(params)` — OpenAI Responses API sync & streaming (`POST /v1/responses`)
- `client.decisions.create(params)` — Calibrated structured decision API (`POST /v1/decisions`)
- `client.embeddings.create(params)` — Text & multimodal embeddings (`POST /v1/embeddings`)
- `client.models.list(params?)` — Live model catalog & connected providers (`GET /v1/models`)
- `client.receipts.get(receiptId)` — Retrieve signed Ed25519 receipt by ID (`GET /v1/receipts/:id`)

## Vercel AI SDK (`@wireseal/sdk/ai-sdk`)

Drop-in configuration + custom `fetch` wrapper for `@ai-sdk/openai-compatible` that automatically injects Wireseal headers (`X-Wireseal-Redact`, `X-Wireseal-Compact`, `X-Wireseal-Online`, `X-Wireseal-Cache`, `X-Wireseal-Never-Stop`, `X-Wireseal-Session-Id`, `X-Wireseal-Provider-*`) and captures `lastMeta`:

```ts
import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
import { generateText } from 'ai';
import { createWireseal } from '@wireseal/sdk/ai-sdk';

const wiresealConfig = createWireseal({
  apiKey: process.env.WIRESEAL_API_KEY!,
  defaultModifiers: { redact: true, compact: true, cache: true, neverStop: true },
  defaultProviderRouting: {
    order: ['groq', 'google-ai-studio'],
    sort: 'latency',
    allow_fallbacks: true,
  },
  sessionId: 'agent_run_42',
});

const wireseal = createOpenAICompatible({
  name: 'wireseal',
  ...wiresealConfig,
});

const result = await generateText({
  model: wireseal('wireseal/auto'),
  prompt: 'Explain zero-data-retention routing.',
});

console.log(result.text);
console.log(wiresealConfig.lastMeta);
```

## License

Apache-2.0 — see [LICENSE](./LICENSE) and [NOTICE](./NOTICE).
