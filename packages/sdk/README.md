# @wireseal/sdk

Official zero-dependency TypeScript / JavaScript SDK for the [Wireseal AI Gateway](https://wireseal.dev) across all 17 gateway endpoints with built-in offline Ed25519 receipt verification.

- **Zero runtime dependencies** — built on native `fetch`, `FormData`, and WebCrypto (`crypto.subtle`).
- **Node >= 20 & Edge ready** — runs cleanly on Node.js, Cloudflare Workers, Vercel Edge, Deno, Bun, and modern browsers.
- **Dual ESM + CJS** with full TypeScript declarations.
- **All 17 gateway endpoints** — OpenAI chat, Responses API, Anthropic Messages, calibrated decisions, embeddings, images, TTS, Whisper STT, rerank, OCR, 3D, video, models, receipts, status, observatory, incidents, and account telemetry/cooldowns.
- **Offline Ed25519 verification** — `client.receipts.verify(receiptOrId, opts?)` verifies signed receipts against `/v1/jwks` using WebCrypto.
- **All 8 composable modifiers** (`:zdr`, `:fast`, `:fallback`, `:never-stop`, `:redact`, `:compact`, `:online`, `:cache`) and granular `provider` routing.
- **Apache-2.0 licensed**.

> **Vercel AI SDK users:** Prefer [`@wireseal/ai-sdk-provider`](../ai-sdk-provider/README.md) for native AI SDK v2 (`ProviderV2` / `LanguageModelV2`) support with concurrency-safe `providerMetadata.wireseal`.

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
  model: buildWiresealModelId('wireseal/never-stop', { zdr: true }),
  messages: [{ role: 'user', content: 'Summarize Wireseal receipts in one sentence.' }],
});

console.log(data.choices[0]?.message.content);
console.log(meta.receiptId, meta.servedProvider, meta.signature);

// Offline WebCrypto Ed25519 receipt verification
if (meta.receiptId) {
  const verification = await client.receipts.verify(meta.receiptId);
  console.log('Signature valid:', verification.valid, 'kid:', verification.matchedKid);
}
```

`meta.compatFallback` contains the trimmed `X-Wireseal-Compat-Fallback` header, such as `json_schema, tool_arguments`. It is `null` when the header is absent or blank. Streams and `WiresealError` expose the same field on `meta`.

## Endpoints

- `client.chat.completions.create(params)` — OpenAI chat completions, sync & SSE (`POST /v1/chat/completions`)
- `client.responses.create(params)` — OpenAI Responses API, sync & SSE (`POST /v1/responses`)
- `client.messages.create(params)` — Anthropic Messages API, sync & SSE (`POST /v1/messages`)
- `client.decisions.create(params)` — Calibrated structured decision API (`POST /v1/decisions`)
- `client.embeddings.create(params)` — Text & multimodal embeddings (`POST /v1/embeddings`)
- `client.images.generate(params)` — Image generation (`POST /v1/images/generations`)
- `client.audio.speech(params)` — Text-to-speech binary audio (`POST /v1/audio/speech`)
- `client.audio.transcriptions(params)` — Speech-to-text multipart transcription (`POST /v1/audio/transcriptions`)
- `client.rerank.create(params)` — Document reranking (`POST /v1/rerank`)
- `client.ocr.create(params)` — Document & image OCR (`POST /v1/ocr`)
- `client.threeD.generate(params)` — Text/image-to-3D generation (`POST /v1/3d/generations`)
- `client.videos.generate(params)` — Video generation (`POST /v1/videos/generations`)
- `client.models.list(params?)` — Live model catalog & connected pools (`GET /v1/models`)
- `client.receipts.get(receiptId)` / `client.receipts.verify(receiptOrId, opts?)` — Fetch & verify Ed25519 receipts (`GET /v1/receipts/:id`, `GET /v1/jwks`)
- `client.status.get()` — Live model status snapshot (`GET /v1/status`)
- `client.observatory.get()` — Live provider observatory telemetry (`GET /v1/observatory`)
- `client.incidents.list(params?)` — Drift & quarantine incidents (`GET /v1/incidents`)
- `client.account.telemetry(params?)` / `client.account.clearCooldowns(params)` — Usage telemetry & provider cooldown management (`GET /v1/account/telemetry`, `POST /v1/account/cooldowns/clear`)

## Route availability and errors

`client.models.list({ include_offline: true, connected_only: false })` includes offline models and routes outside the connected provider set. Inspect `result.data.data` for model entries. A model can be live while one of its `routes` has `live_available: false`. Missing availability means unknown.

`WiresealError.isInstance(err)` narrows caught HTTP and stream errors. Read `err.code` for the API error, `err.wireseal?.code` for the routing decision, and `err.retryAfterSeconds` for the response delay. `parseWiresealErrorContext(err)` also accepts decoded error bodies.

Each entry in `err.exhaustedProviders` includes the provider, reason, retry delay and cooldown expiry. The gateway may include an HTTP `status` and a `kind` of `rate_limited`, `quota_exhausted`, `timeout` or `upstream_error`. Older responses can omit both.

## License

Apache-2.0 — see [LICENSE](./LICENSE) and [NOTICE](./NOTICE).
