# @wireseal/sdk

Official zero-dependency TypeScript / JavaScript SDK for the [Wireseal AI Gateway](https://wireseal.dev) across all 17 gateway endpoints with built-in offline Ed25519 receipt verification.

- **Zero runtime dependencies** — built on native `fetch`, `FormData`, and WebCrypto (`crypto.subtle`).
- **Node >= 20 & Edge ready** — runs cleanly on Node.js, Cloudflare Workers, Vercel Edge, Deno, Bun, and modern browsers.
- **Dual ESM + CJS** with full TypeScript declarations.
- **All 17 gateway endpoints** — OpenAI chat, Responses API, Anthropic Messages, calibrated decisions, embeddings, images, TTS, Whisper STT, rerank, OCR, 3D, video, models, receipts, status, observatory, incidents, and account telemetry/cooldowns.
- **Ed25519 verification** runs locally in WebCrypto. Supplying the signed receipt and trusted public keys lets you skip both network requests.
- **All 8 composable modifiers** (`:zdr`, `:fast`, `:fallback`, `:never-stop`, `:redact`, `:compact`, `:online`, `:cache`) and granular `provider` routing.
- **Apache-2.0 licensed**.

> **Vercel AI SDK users:** Prefer [`@wireseal/ai-sdk-provider`](../ai-sdk-provider/README.md) for native AI SDK v6 (`ProviderV3` / `LanguageModelV3`, provider 2.x) support with concurrency-safe `providerMetadata.wireseal`.

## Install

```bash
npm install @wireseal/sdk
# or
pnpm add @wireseal/sdk
```

## Quickstart

```ts
import { createWiresealClient, buildWiresealModelId, WiresealError } from '@wireseal/sdk';

const client = createWiresealClient({
  apiKey: process.env.WIRESEAL_API_KEY!,
  defaultModifiers: { redact: true },
  defaultProviderRouting: { sort: 'latency', allow_fallbacks: true },
  sessionId: 'sess_demo_01',
});

const { data, meta } = await client.chat.completions.create({
  model: buildWiresealModelId('wireseal/never-stop', { zdr: true }),
  messages: [{ role: 'user', content: 'Summarize Wireseal receipts in one sentence.' }],
  headers: { 'X-Wireseal-Persist-Receipt': 'true' },
});

console.log(data.choices[0]?.message.content);
console.log(meta.receiptId, meta.servedProvider, meta.signature);

if (meta.receiptId) {
  try {
    const verified = await client.receipts.verify(meta.receiptId);
    console.log(verified.valid, verified.matchedKid, verified.reason);
  } catch (error) {
    if (!(error instanceof WiresealError) || error.status !== 404) throw error;
    console.warn('Receipt unavailable. Retry this ID later.', meta.receiptId);
  }
}
```

By default, the gateway samples 1% of ordinary receipts for storage. The persistence header requests storage for this call. A lookup can still return 404 while the write is pending, if it failed or after expiry. Retry the lookup with bounded backoff and keep the original ID. Verification by ID fetches the receipt and, unless supplied, the public key set (JWKS).

## Verify saved material without a lookup

Keep the full signed JSON from `verified.receipt`, `(await client.receipts.get(id)).data` or a receipt export, along with a trusted JWKS. The response headers give you the ID and signature to match against that JSON. Headers and the SSE summary alone omit signed fields.

```ts
import {
  verifyReceiptSignature,
  type WiresealReceipt,
  type WiresealJwks,
  type WiresealResponseMeta,
} from '@wireseal/sdk';

async function verifySaved(meta: WiresealResponseMeta, receipt: WiresealReceipt, jwks: WiresealJwks) {
  if (meta.receiptId !== receipt.receiptId || meta.signature !== receipt.signature) {
    throw new Error('Receipt does not match the response headers');
  }
  return verifyReceiptSignature(receipt, jwks);
}
```

Passing the object to `client.receipts.verify(receipt, { jwks })` also works offline. Signature verification and Merkle inclusion are separate checks.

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

## Media generation

Check `'job' in result` first for image, video and 3D generation. HTTP 202 returns the job body in `result.data` and polling hints in `result.job` (`requestId`, `location`, raw `retryAfter`). The SDK never polls automatically. For a completed 3D generation, `'arrayBuffer' in result` identifies GLB or octet-stream output. Read `result.data` as a `Uint8Array` or use `result.arrayBuffer`. Other completed 3D responses keep their JSON shape.

## Route availability and errors

Use `provider: { only: ["groq"] }` to restrict routing. Omit `only` to leave it unrestricted. An explicitly empty list raises `TypeError` before dispatch. A separate `X-Wireseal-Provider-Only` header and a JSON allowlist must both permit a route. Set `allow_fallbacks` to `false` to try one route, including with `:never-stop`.

`client.models.list({ include_offline: true, connected_only: false })` includes offline models and routes outside the connected provider set. Inspect `result.data.data` for model entries. A model can be live while one of its `routes` has `live_available: false`. Missing availability means unknown.

`WiresealError.isInstance(err)` narrows caught HTTP and stream errors. Read `err.code` for the API error, `err.wireseal?.code` for the routing decision, and `err.retryAfterSeconds` for the response delay. `parseWiresealErrorContext(err)` also accepts decoded error bodies.

Each entry in `err.exhaustedProviders` includes the provider, reason, retry delay and cooldown expiry. The gateway may include an HTTP `status` and a `kind` of `rate_limited`, `quota_exhausted`, `timeout` or `upstream_error`. Older responses can omit both.

## License

Apache-2.0 — see [LICENSE](./LICENSE) and [NOTICE](./NOTICE).
