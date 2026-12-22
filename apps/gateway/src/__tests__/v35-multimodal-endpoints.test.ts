// SPDX-License-Identifier: AGPL-3.0-only
import {
  MEDIA_MODELS,
  MEDIA_SEMANTIC_ALIASES,
  WIRESEAL_HEADERS,
} from '@wireseal/shared';
import { beforeEach, describe, expect, it } from 'vitest';
import { createGatewayApp } from '../index.js';
import { resetAuthCachesForTests } from '../lib/auth.js';
import { resetCatalogSyncCacheForTests } from '../lib/catalog-sync.js';
import { resetFallbackQuotaLimiterForTests } from '../lib/quota-do.js';
import { resetSigningKeyCacheForTests } from '../lib/signing.js';
import {
  createBaseTestEnv,
  createTestSigningEnv,
  MockKVNamespace,
  seedApiKeyInKv,
} from './helpers.js';

describe('Wireseal V3.5 — Strictly-2026 Multimodal Gateway Endpoints (Image, Audio, 3D, Video, Embeddings, Rerank, OCR)', () => {
  beforeEach(() => {
    resetAuthCachesForTests();
    resetCatalogSyncCacheForTests();
    resetFallbackQuotaLimiterForTests();
    resetSigningKeyCacheForTests();
  });

  it('serves /v1/models?include_media=true & ?modality=image with all 35 media models and 7 media aliases without altering default LLM list', async () => {
    const kv = new MockKVNamespace();
    const { privateKeyPkcs8Base64, keyId } = await createTestSigningEnv();
    const app = createGatewayApp({
      fetchImpl: async () =>
        new Response(JSON.stringify({ data: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
    });
    const env = createBaseTestEnv({
      GATEWAY_KV: kv,
      WIRESEAL_ED25519_PRIVATE_KEY: privateKeyPkcs8Base64,
      WIRESEAL_ED25519_KEY_ID: keyId,
    });

    const defaultRes = await app.request('http://api.wireseal.dev/v1/models', {}, env);
    expect(defaultRes.status).toBe(200);
    const defaultBody = (await defaultRes.json()) as { data: Array<{ id: string; is_media?: boolean }> };
    expect(defaultBody.data.some((m) => m.is_media)).toBe(false);

    const mediaRes = await app.request(
      'http://api.wireseal.dev/v1/models?include_media=true',
      {},
      env,
    );
    expect(mediaRes.status).toBe(200);
    const mediaBody = (await mediaRes.json()) as {
      data: Array<{ id: string; is_media?: boolean; is_alias?: boolean }>;
    };
    const mediaNonAliases = mediaBody.data.filter((m) => m.is_media && !m.is_alias);
    const mediaAliases = mediaBody.data.filter((m) => m.is_media && m.is_alias);
    expect(mediaNonAliases).toHaveLength(MEDIA_MODELS.length);
    expect(mediaAliases).toHaveLength(MEDIA_SEMANTIC_ALIASES.length);

    const imgOnlyRes = await app.request(
      'http://api.wireseal.dev/v1/models?modality=image',
      {},
      env,
    );
    expect(imgOnlyRes.status).toBe(200);
    const imgOnlyBody = (await imgOnlyRes.json()) as {
      data: Array<{ id: string; modality?: string; is_alias?: boolean }>;
    };
    expect(imgOnlyBody.data.filter((m) => !m.is_alias)).toHaveLength(7);
    expect(imgOnlyBody.data.some((m) => m.id === 'wireseal/image')).toBe(true);
  });

  it('routes POST /v1/images/generations across Pollinations, NVIDIA FLUX.3 Klein, and Cloudflare Workers AI with HTTP 402 auto-failover & Ed25519 signatures', async () => {
    const kv = new MockKVNamespace();
    const rawKey = 'wsl_live_media_img_key';
    await seedApiKeyInKv(kv, rawKey, { userId: 'user_media_img' });
    const { privateKeyPkcs8Base64, keyId } = await createTestSigningEnv();

    const cfAcc = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';
    const seenUrls: string[] = [];

    const app = createGatewayApp({
      resolveUserCredentials: async () => [
        { provider: 'pollinations-byop', keyLabel: 'primary', apiKey: 'sk_poll_empty', quotaSource: 'oauth-pollinations' },
        { provider: 'cloudflare-workers-ai', keyLabel: 'primary', apiKey: `${cfAcc}:cf_img_tok_999`, quotaSource: 'byok' },
        { provider: 'nvidia-nim', keyLabel: 'primary', apiKey: 'nvapi-flux3-key-123', quotaSource: 'byok' },
      ],
      fetchImpl: async (input) => {
        const url = String(input);
        seenUrls.push(url);
        if (url === 'https://gen.pollinations.ai/v1/images/generations') {
          return new Response(JSON.stringify({ error: { message: 'Pollen balance exhausted' } }), {
            status: 402,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (url.includes('/ai/run/@cf/black-forest-labs/flux-2-klein-4b')) {
          return new Response(JSON.stringify({ result: { image: 'iVBORw0KGgoCF==' } }), {
            status: 200,
            headers: { 'Content-Type': 'application/json', 'cf-ray': 'ray-img-1' },
          });
        }
        if (url === 'https://ai.api.nvidia.com/v1/genai/black-forest-labs/flux-3-image-klein') {
          return new Response(JSON.stringify({ artifacts: [{ base64: 'iVBORw0KGgoNIM==' }] }), {
            status: 200,
            headers: { 'Content-Type': 'application/json', 'nvcf-reqid': 'nim-img-1' },
          });
        }
        return new Response('Not found', { status: 404 });
      },
    });
    const env = createBaseTestEnv({
      GATEWAY_KV: kv,
      WIRESEAL_ED25519_PRIVATE_KEY: privateKeyPkcs8Base64,
      WIRESEAL_ED25519_KEY_ID: keyId,
    });

    // 1. Pollinations 402 -> seamless failover to Cloudflare Workers AI on flux.2-klein-4b!
    const failoverRes = await app.request(
      'http://api.wireseal.dev/v1/images/generations',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${rawKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: 'black-forest-labs/flux.2-klein-4b',
          prompt: 'minimal obsidian watch',
          size: '1024x1024',
        }),
      },
      env,
    );
    expect(failoverRes.status).toBe(200);
    expect(failoverRes.headers.get(WIRESEAL_HEADERS.UPSTREAM_PROVIDER)).toBe('cloudflare-workers-ai');
    expect(failoverRes.headers.get(WIRESEAL_HEADERS.FAILOVER_COUNT)).toBe('1');
    expect(failoverRes.headers.get(WIRESEAL_HEADERS.SIGNATURE)).toBeTruthy();
    const failoverJson = (await failoverRes.json()) as { data: Array<{ b64_json: string }> };
    expect(failoverJson.data[0]?.b64_json).toBe('iVBORw0KGgoCF==');

    // 2. NVIDIA FLUX.3 Image Klein normalized to OpenAI { data: [{ b64_json }] }!
    const flux3Res = await app.request(
      'http://api.wireseal.dev/v1/images/generations',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${rawKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: 'black-forest-labs/flux-3-image-klein',
          prompt: 'emerald prism on dark glass',
        }),
      },
      env,
    );
    expect(flux3Res.status).toBe(200);
    expect(flux3Res.headers.get(WIRESEAL_HEADERS.UPSTREAM_PROVIDER)).toBe('nvidia-nim');
    expect(flux3Res.headers.get(WIRESEAL_HEADERS.SIGNATURE)).toBeTruthy();
    const flux3Json = (await flux3Res.json()) as { data: Array<{ b64_json: string }> };
    expect(flux3Json.data[0]?.b64_json).toBe('iVBORw0KGgoNIM==');
    expect(seenUrls).toContain('https://ai.api.nvidia.com/v1/genai/black-forest-labs/flux-3-image-klein');
  });

  it('routes TTS (/v1/audio/speech) across Cartesia Sonic 3.6, ElevenLabs v3, Inworld TTS-2 & Gemini 3.8 TTS, plus STT (/v1/audio/transcriptions) across Pollinations & AssemblyAI', async () => {
    const kv = new MockKVNamespace();
    const rawKey = 'wsl_live_media_audio_key';
    await seedApiKeyInKv(kv, rawKey, { userId: 'user_media_audio' });
    const { privateKeyPkcs8Base64, keyId } = await createTestSigningEnv();

    const capturedHeaders: Record<string, string | null> = {};

    const app = createGatewayApp({
      resolveUserCredentials: async () => [
        { provider: 'cartesia', keyLabel: 'primary', apiKey: 'sk_car_test_12345', quotaSource: 'byok' },
        { provider: 'elevenlabs', keyLabel: 'primary', apiKey: 'sk_el_test_12345', quotaSource: 'byok' },
        { provider: 'inworld', keyLabel: 'primary', apiKey: 'aW53b3JsZF9rZXk=', quotaSource: 'byok' },
        { provider: 'google-ai-studio', keyLabel: 'primary', apiKey: 'AIzaTestAudioKey123', quotaSource: 'byok' },
        { provider: 'assemblyai', keyLabel: 'primary', apiKey: 'aai_test_key_12345', quotaSource: 'byok' },
      ],
      fetchImpl: async (input, init) => {
        const url = String(input);
        const h = new Headers(init?.headers);
        if (url === 'https://api.cartesia.ai/tts/bytes') {
          capturedHeaders.cartesiaVersion = h.get('Cartesia-Version');
          return new Response(new Uint8Array([82, 73, 70, 70]), {
            status: 200,
            headers: { 'Content-Type': 'audio/wav' },
          });
        }
        if (url.startsWith('https://api.elevenlabs.io/v1/text-to-speech/')) {
          capturedHeaders.elevenKey = h.get('xi-api-key');
          return new Response(new Uint8Array([73, 68, 51]), {
            status: 200,
            headers: { 'Content-Type': 'audio/mpeg' },
          });
        }
        if (url === 'https://api.inworld.ai/tts/v1/voice') {
          capturedHeaders.inworldAuth = h.get('Authorization');
          return new Response(JSON.stringify({ audioContent: btoa('MP3DATA') }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (url.includes('gemini-3.8-flash-tts:generateContent')) {
          capturedHeaders.googleKey = h.get('x-goog-api-key');
          return new Response(
            JSON.stringify({
              candidates: [
                {
                  content: {
                    parts: [{ inlineData: { mimeType: 'audio/L16;codec=pcm;rate=24000', data: btoa('PCM0') } }],
                  },
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (url === 'https://api.assemblyai.com/v2/upload') {
          return new Response(JSON.stringify({ upload_url: 'https://cdn.assemblyai.com/upload/123' }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (url === 'https://api.assemblyai.com/v2/transcript') {
          return new Response(
            JSON.stringify({ id: 'tr_123', status: 'completed', text: 'Hello from Universal 3 Pro' }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return new Response('Not found', { status: 404 });
      },
    });
    const env = createBaseTestEnv({
      GATEWAY_KV: kv,
      WIRESEAL_ED25519_PRIVATE_KEY: privateKeyPkcs8Base64,
      WIRESEAL_ED25519_KEY_ID: keyId,
    });

    // Cartesia Sonic 3.6
    const carRes = await app.request(
      'http://api.wireseal.dev/v1/audio/speech',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${rawKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: 'cartesia/sonic-3.6', input: 'Fast agent reply' }),
      },
      env,
    );
    expect(carRes.status).toBe(200);
    expect(capturedHeaders.cartesiaVersion).toBe('2026-08-14');
    expect(carRes.headers.get(WIRESEAL_HEADERS.SIGNATURE)).toBeTruthy();

    // ElevenLabs v3
    const elRes = await app.request(
      'http://api.wireseal.dev/v1/audio/speech',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${rawKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: 'elevenlabs/eleven-v3', input: 'Hello world' }),
      },
      env,
    );
    expect(elRes.status).toBe(200);
    expect(capturedHeaders.elevenKey).toBe('sk_el_test_12345');

    // Inworld TTS-2 (Basic auth + base64 decode)
    const inwRes = await app.request(
      'http://api.wireseal.dev/v1/audio/speech',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${rawKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: 'inworld/tts-2', input: 'Game character speech' }),
      },
      env,
    );
    expect(inwRes.status).toBe(200);
    expect(capturedHeaders.inworldAuth).toBe('Basic aW53b3JsZF9rZXk=');
    expect(await inwRes.text()).toBe('MP3DATA');

    // Google Gemini 3.8 Flash TTS (wraps PCM into RIFF WAV!)
    const gemRes = await app.request(
      'http://api.wireseal.dev/v1/audio/speech',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${rawKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: 'google/gemini-3.8-flash-tts', input: 'Gemini TTS test' }),
      },
      env,
    );
    expect(gemRes.status).toBe(200);
    expect(capturedHeaders.googleKey).toBe('AIzaTestAudioKey123');
    const wavBytes = new Uint8Array(await gemRes.arrayBuffer());
    expect(String.fromCharCode(...wavBytes.slice(0, 4))).toBe('RIFF');

    // AssemblyAI Universal-3 Pro STT
    const fd = new FormData();
    fd.append('file', new Blob([new Uint8Array([1, 2, 3, 4])], { type: 'audio/mpeg' }), 'clip.mp3');
    fd.append('model', 'assemblyai/universal-3-pro');
    const sttRes = await app.request(
      'http://api.wireseal.dev/v1/audio/transcriptions',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${rawKey}` },
        body: fd,
      },
      env,
    );
    expect(sttRes.status).toBe(200);
    const sttJson = (await sttRes.json()) as { text: string; id: string };
    expect(sttJson.text).toBe('Hello from Universal 3 Pro');
    expect(sttRes.headers.get(WIRESEAL_HEADERS.SIGNATURE)).toBeTruthy();
  });

  it('routes /v1/embeddings, /v1/rerank, /v1/ocr, /v1/3d/generations, and /v1/videos/generations with Ed25519 receipts', async () => {
    const kv = new MockKVNamespace();
    const rawKey = 'wsl_live_media_rag3d_key';
    await seedApiKeyInKv(kv, rawKey, { userId: 'user_media_rag3d' });
    const { privateKeyPkcs8Base64, keyId } = await createTestSigningEnv();

    const app = createGatewayApp({
      resolveUserCredentials: async () => [
        { provider: 'jina', keyLabel: 'primary', apiKey: 'jina_test_12345', quotaSource: 'byok' },
        { provider: 'nvidia-nim', keyLabel: 'primary', apiKey: 'nvapi-rag-12345', quotaSource: 'byok' },
        { provider: 'tripo3d', keyLabel: 'primary', apiKey: 'tsk_tripo_12345', quotaSource: 'byok' },
        { provider: 'pollinations-byop', keyLabel: 'primary', apiKey: 'sk_poll_3d_ok', quotaSource: 'oauth-pollinations' },
      ],
      fetchImpl: async (input) => {
        const url = String(input);
        if (url === 'https://api.jina.ai/v1/embeddings') {
          return new Response(
            JSON.stringify({ object: 'list', data: [{ object: 'embedding', index: 0, embedding: [0.1, 0.2] }] }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (url === 'https://ai.api.nvidia.com/v1/retrieval/nvidia/nemotron-3.5-rerank-8b/reranking') {
          return new Response(JSON.stringify({ rankings: [{ index: 1, logit: 0.98 }, { index: 0, logit: 0.12 }] }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (url === 'https://ai.api.nvidia.com/v1/cv/nvidia/nemotron-ocr-v2') {
          return new Response(JSON.stringify({ data: [{ text: 'Invoice #2026' }] }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (url === 'https://openapi.tripo3d.ai/v3/generation/text-to-model') {
          return new Response(JSON.stringify({ task_id: 'tripo_task_99', status: 'queued' }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (url.startsWith('https://gen.pollinations.ai/3d/')) {
          return new Response(new Uint8Array([0x67, 0x6c, 0x54, 0x46]), {
            status: 200,
            headers: { 'Content-Type': 'model/gltf-binary' },
          });
        }
        if (url === 'https://ai.api.nvidia.com/v1/genai/nvidia/cosmos') {
          return new Response(JSON.stringify({ status: 'ok', video_url: 'https://example.invalid/cosmos.mp4' }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return new Response('Not found', { status: 404 });
      },
    });
    const env = createBaseTestEnv({
      GATEWAY_KV: kv,
      WIRESEAL_ED25519_PRIVATE_KEY: privateKeyPkcs8Base64,
      WIRESEAL_ED25519_KEY_ID: keyId,
    });

    // 1. Embeddings (Jina v5.1 Omni)
    const embRes = await app.request(
      'http://api.wireseal.dev/v1/embeddings',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${rawKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: 'jina-ai/jina-embeddings-v5.1-omni-small', input: 'wireseal' }),
      },
      env,
    );
    expect(embRes.status).toBe(200);
    expect(embRes.headers.get(WIRESEAL_HEADERS.UPSTREAM_PROVIDER)).toBe('jina');

    // 2. Rerank (NVIDIA Nemotron 3.5 Rerank 8B -> normalized results array)
    const rerankRes = await app.request(
      'http://api.wireseal.dev/v1/rerank',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${rawKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: 'nvidia/nemotron-3.5-rerank-8b',
          query: 'cryptographic receipts',
          documents: ['cats', 'Ed25519 signed receipts'],
        }),
      },
      env,
    );
    expect(rerankRes.status).toBe(200);
    const rerankJson = (await rerankRes.json()) as {
      results: Array<{ index: number; relevance_score: number; document: string }>;
    };
    expect(rerankJson.results[0]).toEqual({
      index: 1,
      relevance_score: 0.98,
      document: 'Ed25519 signed receipts',
    });

    // 3. OCR (NVIDIA Nemotron OCR v2)
    const ocrRes = await app.request(
      'http://api.wireseal.dev/v1/ocr',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${rawKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: 'nvidia/nemotron-ocr-v2',
          image_url: 'data:image/png;base64,AAAA',
        }),
      },
      env,
    );
    expect(ocrRes.status).toBe(200);
    expect(ocrRes.headers.get(WIRESEAL_HEADERS.SIGNATURE)).toBeTruthy();

    // 4. 3D via Tripo3D v3 & Pollinations Sand3D
    const tripoRes = await app.request(
      'http://api.wireseal.dev/v1/3d/generations',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${rawKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: 'tripo3d/tripo-v3.5', prompt: 'cyberpunk drone' }),
      },
      env,
    );
    expect(tripoRes.status).toBe(200);
    expect(tripoRes.headers.get(WIRESEAL_HEADERS.UPSTREAM_PROVIDER)).toBe('tripo3d');

    const sandRes = await app.request(
      'http://api.wireseal.dev/v1/3d/generations',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${rawKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: 'wireseal/3d', prompt: 'emerald prism' }),
      },
      env,
    );
    expect(sandRes.status).toBe(200);
    expect(sandRes.headers.get('content-type')).toBe('model/gltf-binary');

    // 5. Video via NVIDIA Cosmos 3
    const vidRes = await app.request(
      'http://api.wireseal.dev/v1/videos/generations',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${rawKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: 'nvidia/cosmos-3', prompt: 'robotic arm assembling prism' }),
      },
      env,
    );
    expect(vidRes.status).toBe(200);
    expect(vidRes.headers.get(WIRESEAL_HEADERS.UPSTREAM_PROVIDER)).toBe('nvidia-nim');
    expect(vidRes.headers.get(WIRESEAL_HEADERS.SIGNATURE)).toBeTruthy();
  });
});
