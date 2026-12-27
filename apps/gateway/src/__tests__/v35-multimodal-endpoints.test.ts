// SPDX-License-Identifier: AGPL-3.0-only
import {
  DECISION_MODELS,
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

  it('serves /v1/models?include_media=true & ?modality=image with all 45 V4.0 media models and 8 media aliases without altering default LLM list', async () => {
    const kv = new MockKVNamespace();
    const { privateKeyPkcs8Base64, keyId } = await createTestSigningEnv();
    const app = createGatewayApp({
      fetchImpl: async () => new Response('Not Found', { status: 404 }),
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
    expect(imgOnlyBody.data.filter((m) => !m.is_alias)).toHaveLength(4);
    expect(imgOnlyBody.data.some((m) => m.id === 'wireseal/image')).toBe(true);

    const decisionRes = await app.request(
      'http://api.wireseal.dev/v1/models?modality=decision',
      {},
      env,
    );
    expect(decisionRes.status).toBe(200);
    const decisionBody = (await decisionRes.json()) as {
      data: Array<{ id: string; modality?: string; tab_group?: string; is_alias?: boolean }>;
    };
    expect(decisionBody.data.filter((m) => !m.is_alias)).toHaveLength(DECISION_MODELS.length);
    expect(decisionBody.data.some((m) => m.id === 'wireseal/decision')).toBe(true);
    expect(decisionBody.data.some((m) => m.id === 'google/gemini-decision-2')).toBe(true);
    expect(decisionBody.data.some((m) => m.id === 'cloudflare/clef-2')).toBe(true);
    expect(decisionBody.data.some((m) => m.id === 'cloudflare/clairic')).toBe(true);
    expect(decisionBody.data.some((m) => m.id === 'cloudflare/clairic-flash')).toBe(true);

    const decisionTabRes = await app.request(
      'http://api.wireseal.dev/v1/models?tab_group=decision',
      {},
      env,
    );
    expect(decisionTabRes.status).toBe(200);
    const decisionTabBody = (await decisionTabRes.json()) as {
      data: Array<{ id: string; tab_group?: string; is_alias?: boolean }>;
    };
    expect(decisionTabBody.data.filter((m) => !m.is_alias)).toHaveLength(14);
    expect(decisionTabBody.data.some((m) => m.id === 'wireseal/decision')).toBe(true);
  });

  it('routes POST /v1/images/generations across NVIDIA FLUX.3 Klein and Cloudflare Workers AI (flux-2-dev, flux-2-klein-9b, flux-2-klein-4b) with HTTP 402 auto-failover & Ed25519 signatures', async () => {
    const kv = new MockKVNamespace();
    const rawKey = 'wsl_live_media_img_key';
    await seedApiKeyInKv(kv, rawKey, { userId: 'user_media_img' });
    const { privateKeyPkcs8Base64, keyId } = await createTestSigningEnv();

    const cfAcc = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';
    const seenUrls: string[] = [];
    let nimShould402 = false;
    let nowMs = Date.now();

    const app = createGatewayApp({
      now: () => nowMs,
      resolveUserCredentials: async () => [
        { provider: 'cloudflare-workers-ai', keyLabel: 'primary', apiKey: `${cfAcc}:cf_img_tok_999`, quotaSource: 'byok' },
        { provider: 'nvidia-nim', keyLabel: 'primary', apiKey: 'nvapi-flux3-key-123', quotaSource: 'byok' },
      ],
      fetchImpl: async (input) => {
        const url = String(input);
        seenUrls.push(url);
        if (url.includes('/ai/run/@cf/black-forest-labs/flux-2-dev')) {
          return new Response(JSON.stringify({ result: { image: 'iVBORw0KGgoCFDEV==' } }), {
            status: 200,
            headers: { 'Content-Type': 'application/json', 'cf-ray': 'ray-img-dev' },
          });
        }
        if (url.includes('/ai/run/@cf/black-forest-labs/flux-2-klein-4b')) {
          return new Response(JSON.stringify({ result: { image: 'iVBORw0KGgoCF==' } }), {
            status: 200,
            headers: { 'Content-Type': 'application/json', 'cf-ray': 'ray-img-1' },
          });
        }
        if (url === 'https://ai.api.nvidia.com/v1/genai/black-forest-labs/flux-3-image-klein') {
          if (nimShould402) {
            return new Response(JSON.stringify({ error: { message: 'NVIDIA credits exhausted' } }), {
              status: 402,
              headers: { 'Content-Type': 'application/json' },
            });
          }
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

    // 1a. Cloudflare Workers AI flux-2-dev & flux.2-klein-4b
    const cfDevRes = await app.request(
      'http://api.wireseal.dev/v1/images/generations',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${rawKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: 'black-forest-labs/flux-2-dev',
          prompt: 'architectural glass pavilion',
          size: '1024x1024',
        }),
      },
      env,
    );
    expect(cfDevRes.status).toBe(200);
    expect(cfDevRes.headers.get(WIRESEAL_HEADERS.UPSTREAM_PROVIDER)).toBe('cloudflare-workers-ai');
    expect(cfDevRes.headers.get(WIRESEAL_HEADERS.SIGNATURE)).toBeTruthy();
    expect(((await cfDevRes.json()) as { data: Array<{ b64_json: string }> }).data[0]?.b64_json).toBe('iVBORw0KGgoCFDEV==');

    const cfFirstRes = await app.request(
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
    expect(cfFirstRes.status).toBe(200);
    expect(cfFirstRes.headers.get(WIRESEAL_HEADERS.UPSTREAM_PROVIDER)).toBe('cloudflare-workers-ai');
    expect(cfFirstRes.headers.get(WIRESEAL_HEADERS.FAILOVER_COUNT)).toBe('0');
    expect(cfFirstRes.headers.get(WIRESEAL_HEADERS.SIGNATURE)).toBeTruthy();
    const cfFirstJson = (await cfFirstRes.json()) as { data: Array<{ b64_json: string }> };
    expect(cfFirstJson.data[0]?.b64_json).toBe('iVBORw0KGgoCF==');

    // 1b. wireseal/image alias: NVIDIA NIM FLUX.3 Klein HTTP 402 -> seamless failover to Cloudflare FLUX.2 Dev!
    nimShould402 = true;
    const failoverRes = await app.request(
      'http://api.wireseal.dev/v1/images/generations',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${rawKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: 'wireseal/image',
          prompt: 'minimal obsidian watch',
          size: '1024x1024',
        }),
      },
      env,
    );
    expect(failoverRes.status).toBe(200);
    expect(failoverRes.headers.get(WIRESEAL_HEADERS.UPSTREAM_PROVIDER)).toBe('cloudflare-workers-ai');
    expect(failoverRes.headers.get(WIRESEAL_HEADERS.MODEL_SERVED)).toBe('black-forest-labs/flux-2-dev');
    expect(failoverRes.headers.get(WIRESEAL_HEADERS.FAILOVER_COUNT)).toBe('1');
    expect(failoverRes.headers.get(WIRESEAL_HEADERS.SIGNATURE)).toBeTruthy();
    const failoverJson = (await failoverRes.json()) as { data: Array<{ b64_json: string }> };
    expect(failoverJson.data[0]?.b64_json).toBe('iVBORw0KGgoCFDEV==');

    // 2. Direct NVIDIA FLUX.3 Image Klein normalized to OpenAI { data: [{ b64_json }] }!
    nimShould402 = false;
    nowMs += 901_000; // Let the balance cooldown expire before testing the same key.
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

  it('routes TTS (/v1/audio/speech) across Cartesia, ElevenLabs, Inworld, Gemini 3.8, Cloudflare Aura-2 & Groq Orpheus, plus STT (/v1/audio/transcriptions) across Google, ElevenLabs, Cartesia, Cloudflare Nova-3 & Groq Whisper', async () => {
    const kv = new MockKVNamespace();
    const rawKey = 'wsl_live_media_audio_key';
    await seedApiKeyInKv(kv, rawKey, { userId: 'user_media_audio' });
    const { privateKeyPkcs8Base64, keyId } = await createTestSigningEnv();

    const cfAcc = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';
    const capturedHeaders: Record<string, string | null> = {};
    const seenAudioUrls: string[] = [];

    const app = createGatewayApp({
      resolveUserCredentials: async () => [
        { provider: 'cartesia', keyLabel: 'primary', apiKey: 'sk_car_test_12345', quotaSource: 'byok' },
        { provider: 'elevenlabs', keyLabel: 'primary', apiKey: 'sk_el_test_12345', quotaSource: 'byok' },
        { provider: 'inworld', keyLabel: 'primary', apiKey: 'aW53b3JsZF9rZXk=', quotaSource: 'byok' },
        { provider: 'google-ai-studio', keyLabel: 'primary', apiKey: 'AIzaTestAudioKey123', quotaSource: 'byok' },
        { provider: 'cloudflare-workers-ai', keyLabel: 'primary', apiKey: `${cfAcc}:cf_audio_tok_123`, quotaSource: 'byok' },
        { provider: 'groq', keyLabel: 'primary', apiKey: 'gsk_groq_audio_12345', quotaSource: 'byok' },
      ],
      fetchImpl: async (input, init) => {
        const url = String(input);
        seenAudioUrls.push(url);
        const h = new Headers(init?.headers);
        if (url === 'https://api.cartesia.ai/tts/bytes') {
          capturedHeaders.cartesiaVersion = h.get('Cartesia-Version');
          capturedHeaders.cartesiaAuth = h.get('Authorization');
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
        if (url === `https://api.cloudflare.com/client/v4/accounts/${cfAcc}/ai/run/@cf/deepgram/aura-2-en`) {
          return new Response(new Uint8Array([73, 68, 51, 0x03]), {
            status: 200,
            headers: { 'Content-Type': 'audio/mpeg' },
          });
        }
        if (url === 'https://api.groq.com/openai/v1/audio/speech') {
          capturedHeaders.groqTtsAuth = h.get('Authorization');
          return new Response(new Uint8Array([82, 73, 70, 70]), {
            status: 200,
            headers: { 'Content-Type': 'audio/wav' },
          });
        }
        if (url.includes('gemini-transcribe-1:generateContent')) {
          const parsed = JSON.parse(String(init?.body)) as {
            contents?: Array<{ parts?: Array<{ inlineData?: { mimeType: string; data: string } }> }>;
          };
          expect(parsed.contents?.[0]?.parts?.some((p) => Boolean(p.inlineData?.data))).toBe(true);
          return new Response(
            JSON.stringify({
              candidates: [{ content: { parts: [{ text: 'Hello from Gemini Transcribe 1' }] } }],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (url === 'https://api.elevenlabs.io/v1/speech-to-text') {
          capturedHeaders.elevenSttKey = h.get('xi-api-key');
          return new Response(JSON.stringify({ text: 'Hello from Scribe v3', language_code: 'en' }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (url === 'https://api.cartesia.ai/stt') {
          capturedHeaders.cartesiaSttVersion = h.get('Cartesia-Version');
          return new Response(JSON.stringify({ text: 'Hello from Cartesia Ink 2', language: 'en' }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (url === `https://api.cloudflare.com/client/v4/accounts/${cfAcc}/ai/run/@cf/deepgram/nova-3`) {
          return new Response(
            JSON.stringify({
              result: {
                results: {
                  channels: [{ alternatives: [{ transcript: 'Hello from Cloudflare Nova 3' }] }],
                },
              },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (url === 'https://api.groq.com/openai/v1/audio/transcriptions') {
          capturedHeaders.groqSttAuth = h.get('Authorization');
          return new Response(JSON.stringify({ text: 'Hello from Groq Whisper Turbo' }), {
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
    expect(capturedHeaders.cartesiaAuth).toBe('Bearer sk_car_test_12345');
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

    // Cloudflare Workers AI Deepgram Aura-2 TTS
    const auraRes = await app.request(
      'http://api.wireseal.dev/v1/audio/speech',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${rawKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: 'deepgram/aura-2-en', input: 'Edge TTS voice' }),
      },
      env,
    );
    expect(auraRes.status).toBe(200);
    expect(auraRes.headers.get(WIRESEAL_HEADERS.UPSTREAM_PROVIDER)).toBe('cloudflare-workers-ai');
    expect(auraRes.headers.get(WIRESEAL_HEADERS.SIGNATURE)).toBeTruthy();

    // Groq CanopyLabs Orpheus TTS
    const groqTtsRes = await app.request(
      'http://api.wireseal.dev/v1/audio/speech',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${rawKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: 'canopylabs/orpheus-v1-english', input: 'Groq TTS test' }),
      },
      env,
    );
    expect(groqTtsRes.status).toBe(200);
    expect(groqTtsRes.headers.get(WIRESEAL_HEADERS.UPSTREAM_PROVIDER)).toBe('groq');
    expect(capturedHeaders.groqTtsAuth).toBe('Bearer gsk_groq_audio_12345');

    // STT across all 5 V4.0 STT providers!
    const sttCases: ReadonlyArray<{ model: string; expectedProvider: string; expectedText: string }> = [
      { model: 'google/gemini-transcribe-1', expectedProvider: 'google-ai-studio', expectedText: 'Hello from Gemini Transcribe 1' },
      { model: 'elevenlabs/scribe-v3', expectedProvider: 'elevenlabs', expectedText: 'Hello from Scribe v3' },
      { model: 'cartesia/ink-2', expectedProvider: 'cartesia', expectedText: 'Hello from Cartesia Ink 2' },
      { model: 'deepgram/nova-3', expectedProvider: 'cloudflare-workers-ai', expectedText: 'Hello from Cloudflare Nova 3' },
      { model: 'openai/whisper-large-v3-turbo', expectedProvider: 'groq', expectedText: 'Hello from Groq Whisper Turbo' },
    ];
    for (const tc of sttCases) {
      const fd = new FormData();
      fd.append('file', new Blob([new Uint8Array([1, 2, 3, 4])], { type: 'audio/mpeg' }), 'clip.mp3');
      fd.append('model', tc.model);
      const sttRes = await app.request(
        'http://api.wireseal.dev/v1/audio/transcriptions',
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${rawKey}` },
          body: fd,
        },
        env,
      );
      expect(sttRes.status, tc.model).toBe(200);
      expect(sttRes.headers.get(WIRESEAL_HEADERS.UPSTREAM_PROVIDER), tc.model).toBe(tc.expectedProvider);
      expect(sttRes.headers.get(WIRESEAL_HEADERS.SIGNATURE), tc.model).toBeTruthy();
      const sttJson = (await sttRes.json()) as { text: string };
      expect(sttJson.text, tc.model).toBe(tc.expectedText);
    }
    expect(capturedHeaders.elevenSttKey).toBe('sk_el_test_12345');
    expect(capturedHeaders.cartesiaSttVersion).toBe('2026-08-14');
    expect(capturedHeaders.groqSttAuth).toBe('Bearer gsk_groq_audio_12345');
    expect(seenAudioUrls.some((u) => u.includes('gemini-transcribe-1:generateContent'))).toBe(true);
  });

  it('routes /v1/embeddings (Cohere, Vaaya, Google Gemini Embedding 2 single/batch), /v1/rerank (Cohere, NIM, Cloudflare), /v1/ocr (NIM, Cloudflare Moondream), /v1/3d/generations (NVIDIA Trellis), and /v1/videos/generations with Ed25519 receipts', async () => {
    const kv = new MockKVNamespace();
    const rawKey = 'wsl_live_media_rag3d_key';
    await seedApiKeyInKv(kv, rawKey, { userId: 'user_media_rag3d' });
    const { privateKeyPkcs8Base64, keyId } = await createTestSigningEnv();
    const cfAcc = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';

    const app = createGatewayApp({
      resolveUserCredentials: async () => [
        { provider: 'cohere', keyLabel: 'primary', apiKey: 'cohere_media_key_12345', quotaSource: 'byok' },
        { provider: 'vaaya', keyLabel: 'primary', apiKey: 'vaaya_sk_embed_12345', quotaSource: 'byok' },
        { provider: 'google-ai-studio', keyLabel: 'primary', apiKey: 'AIzaGeminiEmbed12345', quotaSource: 'byok' },
        { provider: 'nvidia-nim', keyLabel: 'primary', apiKey: 'nvapi-rag-12345', quotaSource: 'byok' },
        { provider: 'cloudflare-workers-ai', keyLabel: 'primary', apiKey: `${cfAcc}:cf_rag_tok_12345`, quotaSource: 'byok' },
      ],
      fetchImpl: async (input, init) => {
        const url = String(input);
        if (url === 'https://api.cohere.com/v2/embed') {
          return new Response(
            JSON.stringify({ embeddings: { float: [[0.11, 0.22], [0.33, 0.44]] } }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (url === 'https://vaaya.ai/api/llm/v1/embeddings') {
          return new Response(
            JSON.stringify({ object: 'list', data: [{ object: 'embedding', index: 0, embedding: [0.55, 0.66] }] }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (url === 'https://generativelanguage.googleapis.com/v1beta/models/gemini-embedding-2:embedContent') {
          return new Response(
            JSON.stringify({ embedding: { values: [0.7, 0.8, 0.9] } }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (url === 'https://generativelanguage.googleapis.com/v1beta/models/gemini-embedding-2:batchEmbedContents') {
          return new Response(
            JSON.stringify({ embeddings: [{ values: [0.1, 0.2] }, { values: [0.3, 0.4] }] }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (url === 'https://api.cohere.com/v2/rerank') {
          return new Response(
            JSON.stringify({
              results: [
                { index: 1, relevance_score: 0.99 },
                { index: 0, relevance_score: 0.15 },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (url === 'https://ai.api.nvidia.com/v1/retrieval/nvidia/nemotron-3.5-rerank-8b/reranking') {
          return new Response(JSON.stringify({ rankings: [{ index: 1, logit: 0.98 }, { index: 0, logit: 0.12 }] }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (url === `https://api.cloudflare.com/client/v4/accounts/${cfAcc}/ai/run/@cf/baai/bge-reranker-base-v2`) {
          return new Response(
            JSON.stringify({ result: { response: [{ id: 1, score: 0.95 }, { id: 0, score: 0.21 }] } }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (url === 'https://ai.api.nvidia.com/v1/cv/nvidia/nemotron-ocr-v2') {
          return new Response(JSON.stringify({ data: [{ text: 'Invoice #2026' }] }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (url === `https://api.cloudflare.com/client/v4/accounts/${cfAcc}/ai/run/@cf/moondream/moondream3.1-9B-A2B`) {
          return new Response(JSON.stringify({ result: { description: 'Receipt #2026-CF' } }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (url === 'https://ai.api.nvidia.com/v1/genai/microsoft/trellis') {
          const parsed = JSON.parse(String(init?.body ?? '{}')) as { prompt?: string };
          expect(parsed.prompt).toBeTruthy();
          return new Response(JSON.stringify({ status: 'completed', assets: [{ format: 'glb', data: 'Z2xURg==' }] }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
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

    // 1a. Embeddings (Cohere v5.0 Pro -> OpenAI normalized list)
    const cohereEmbRes = await app.request(
      'http://api.wireseal.dev/v1/embeddings',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${rawKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: 'cohere/embed-v5.0-pro', input: ['wireseal', 'gateway'] }),
      },
      env,
    );
    expect(cohereEmbRes.status).toBe(200);
    expect(cohereEmbRes.headers.get(WIRESEAL_HEADERS.UPSTREAM_PROVIDER)).toBe('cohere');
    const cohereEmbJson = (await cohereEmbRes.json()) as { data: Array<{ embedding: number[] }> };
    expect(cohereEmbJson.data).toHaveLength(2);
    expect(cohereEmbJson.data[0]?.embedding).toEqual([0.11, 0.22]);

    // 1b. Embeddings (Vaaya Qwen3 Embedding 8B)
    const vaayaEmbRes = await app.request(
      'http://api.wireseal.dev/v1/embeddings',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${rawKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: 'qwen/qwen3-embedding-8b:free', input: 'vaaya semantic search' }),
      },
      env,
    );
    expect(vaayaEmbRes.status).toBe(200);
    expect(vaayaEmbRes.headers.get(WIRESEAL_HEADERS.UPSTREAM_PROVIDER)).toBe('vaaya');

    // 1c. Embeddings (Google Gemini Embedding 2 — single & batch!)
    const gemSingleEmb = await app.request(
      'http://api.wireseal.dev/v1/embeddings',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${rawKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: 'google/gemini-embedding-2', input: 'single text' }),
      },
      env,
    );
    expect(gemSingleEmb.status).toBe(200);
    expect(gemSingleEmb.headers.get(WIRESEAL_HEADERS.UPSTREAM_PROVIDER)).toBe('google-ai-studio');
    expect(((await gemSingleEmb.json()) as { data: Array<{ embedding: number[] }> }).data[0]?.embedding).toEqual([0.7, 0.8, 0.9]);

    const gemBatchEmb = await app.request(
      'http://api.wireseal.dev/v1/embeddings',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${rawKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: 'google/gemini-embedding-2', input: ['doc A', 'doc B'] }),
      },
      env,
    );
    expect(gemBatchEmb.status).toBe(200);
    expect(((await gemBatchEmb.json()) as { data: Array<{ embedding: number[] }> }).data).toHaveLength(2);

    // 2a. Rerank (Cohere v5.0 Pro + NVIDIA Nemotron + Cloudflare BGE Reranker v2)
    const cohereRerankRes = await app.request(
      'http://api.wireseal.dev/v1/rerank',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${rawKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: 'cohere/rerank-v5.0-pro',
          query: 'zero-card receipts',
          documents: ['cats', 'Ed25519 receipts'],
        }),
      },
      env,
    );
    expect(cohereRerankRes.status).toBe(200);
    expect(cohereRerankRes.headers.get(WIRESEAL_HEADERS.UPSTREAM_PROVIDER)).toBe('cohere');
    const cohereRerankJson = (await cohereRerankRes.json()) as {
      results: Array<{ index: number; relevance_score: number }>;
    };
    expect(cohereRerankJson.results[0]).toMatchObject({ index: 1, relevance_score: 0.99 });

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

    const cfRerankRes = await app.request(
      'http://api.wireseal.dev/v1/rerank',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${rawKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: 'baai/bge-reranker-base-v2',
          query: 'edge reranker',
          documents: ['noise', 'edge reranker'],
        }),
      },
      env,
    );
    expect(cfRerankRes.status).toBe(200);
    expect(cfRerankRes.headers.get(WIRESEAL_HEADERS.UPSTREAM_PROVIDER)).toBe('cloudflare-workers-ai');

    // 3. OCR (NVIDIA Nemotron OCR v2 & Cloudflare Moondream 3.1)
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

    const cfOcrRes = await app.request(
      'http://api.wireseal.dev/v1/ocr',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${rawKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: 'moondream/moondream3.1-9b-a2b',
          image_url: 'data:image/png;base64,AAAA',
        }),
      },
      env,
    );
    expect(cfOcrRes.status).toBe(200);
    expect(cfOcrRes.headers.get(WIRESEAL_HEADERS.UPSTREAM_PROVIDER)).toBe('cloudflare-workers-ai');

    // 4. 3D via NVIDIA NIM Microsoft TRELLIS (`microsoft/trellis` & `wireseal/3d`)
    const trellisRes = await app.request(
      'http://api.wireseal.dev/v1/3d/generations',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${rawKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: 'microsoft/trellis', prompt: 'cyberpunk drone' }),
      },
      env,
    );
    expect(trellisRes.status).toBe(200);
    expect(trellisRes.headers.get(WIRESEAL_HEADERS.UPSTREAM_PROVIDER)).toBe('nvidia-nim');
    expect(trellisRes.headers.get(WIRESEAL_HEADERS.SIGNATURE)).toBeTruthy();

    const alias3dRes = await app.request(
      'http://api.wireseal.dev/v1/3d/generations',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${rawKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: 'wireseal/3d', prompt: 'emerald prism' }),
      },
      env,
    );
    expect(alias3dRes.status).toBe(200);
    expect(alias3dRes.headers.get(WIRESEAL_HEADERS.MODEL_SERVED)).toBe('microsoft/trellis');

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

  it('routes POST /v1/decisions across Google AI Studio, OpenRouter, Cloudflare Workers AI (clef-2, clairic, clairic-flash), and NVIDIA NIM with translation, 402/429 failover, ZDR gating, and Ed25519 receipts', async () => {
    const kv = new MockKVNamespace();
    const rawKey = 'wsl_live_decisions_key';
    await seedApiKeyInKv(kv, rawKey, { userId: 'user_decisions' });
    const { privateKeyPkcs8Base64, keyId } = await createTestSigningEnv();

    const cfAcc = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';
    const capturedCalls: Array<{
      url: string;
      headers: Record<string, string | null>;
      body: Record<string, unknown>;
    }> = [];
    let openRouterShouldRateLimit = false;

    const app = createGatewayApp({
      resolveUserCredentials: async () => [
        { provider: 'google-ai-studio', keyLabel: 'primary', apiKey: 'AIzaDecisionFreeKey123', quotaSource: 'byok' },
        { provider: 'openrouter', keyLabel: 'primary', apiKey: 'sk-or-v1-dec-free-123', quotaSource: 'oauth-openrouter' },
        { provider: 'cloudflare-workers-ai', keyLabel: 'primary', apiKey: `${cfAcc}:cf_clef_tok_12345`, quotaSource: 'byok' },
        { provider: 'nvidia-nim', keyLabel: 'primary', apiKey: 'nvapi-dec-12345', quotaSource: 'byok' },
      ],
      fetchImpl: async (input, init) => {
        const url = String(input);
        const h = new Headers(init?.headers);
        const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
        capturedCalls.push({
          url,
          headers: {
            authorization: h.get('authorization'),
            xGoogApiKey: h.get('x-goog-api-key'),
          },
          body,
        });

        if (url === 'https://generativelanguage.googleapis.com/v1beta/decisions') {
          return new Response(
            JSON.stringify({
              answers: { is_damaged: { type: 'noul', noul: 0.99, confidence: 0.99 } },
              usage: { total_input_tokens: 42, total_output_tokens: 0, total_tokens: 42 },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json', 'x-goog-request-id': 'goog-dec-1' } },
          );
        }

        if (url === 'https://openrouter.ai/api/v1/decisions') {
          if (openRouterShouldRateLimit) {
            return new Response(JSON.stringify({ error: { message: 'Rate limit exceeded' } }), {
              status: 429,
              headers: { 'Content-Type': 'application/json', 'retry-after': '30' },
            });
          }
          return new Response(
            JSON.stringify({
              id: 'gen-dec-or-1',
              model: body.model,
              provider: 'Perplexity',
              answers: { urgent: { type: 'noul', noul: 0.94, confidence: 0.94 } },
              usage: { input_tokens: 35, output_tokens: 0, cost: 0 },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json', 'x-request-id': 'or-dec-1' } },
          );
        }

        if (
          url === `https://api.cloudflare.com/client/v4/accounts/${cfAcc}/ai/run/@cf/cloudflare/clef-2` ||
          url === `https://api.cloudflare.com/client/v4/accounts/${cfAcc}/ai/run/@cf/cloudflare/clairic`
        ) {
          return new Response(
            JSON.stringify({
              success: true,
              result: {
                answers: { team: { type: 'choice', choice: 'billing', probabilities: { billing: 0.98, tech: 0.02 }, confidence: 0.98 } },
                usage: { input_tokens: 28, output_tokens: 0 },
              },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json', 'cf-ray': 'cf-dec-1' } },
          );
        }

        if (url === 'https://integrate.api.nvidia.com/v1/decisions') {
          return new Response(
            JSON.stringify({
              model: body.model,
              answers: { urgent: { type: 'noul', noul: 0.91, confidence: 0.91 } },
              usage: { input_tokens: 31, output_tokens: 0 },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json', 'nvcf-reqid': 'nim-dec-1' } },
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

    // 1. Google Gemini Decision 2: translates `state` -> `input` + `true`/`false` -> `true_description`/`false_description` + header-only x-goog-api-key!
    const googleRes = await app.request(
      'http://api.wireseal.dev/v1/decisions',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${rawKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: 'google/gemini-decision-2',
          state: 'The ceramic mug arrived cracked.',
          questions: {
            is_damaged: {
              type: 'noul',
              instructions: 'Did the item arrive damaged?',
              criteria: { true: 'Broken or cracked.', false: 'Intact.' },
            },
          },
        }),
      },
      env,
    );
    expect(googleRes.status).toBe(200);
    expect(googleRes.headers.get(WIRESEAL_HEADERS.UPSTREAM_PROVIDER)).toBe('google-ai-studio');
    expect(googleRes.headers.get(WIRESEAL_HEADERS.SIGNATURE)).toBeTruthy();
    const googleJson = (await googleRes.json()) as {
      model: string;
      answers: { is_damaged: { noul: number } };
    };
    expect(googleJson.model).toBe('google/gemini-decision-2');
    expect(googleJson.answers.is_damaged.noul).toBe(0.99);
    const googleCall = capturedCalls[0]!;
    expect(googleCall.url).toBe('https://generativelanguage.googleapis.com/v1beta/decisions');
    expect(googleCall.url).not.toContain('key=');
    expect(googleCall.headers.xGoogApiKey).toBe('AIzaDecisionFreeKey123');
    expect(googleCall.body.input).toBe('The ceramic mug arrived cracked.');
    expect(googleCall.body.state).toBeUndefined();
    expect((googleCall.body.questions as Record<string, { criteria: Record<string, string> }>).is_damaged?.criteria).toEqual({
      true_description: 'Broken or cracked.',
      false_description: 'Intact.',
    });

    // 2. Cloudflare Clef 2: unwraps `{ result: { answers } }` and enforces ZDR!
    const cfRes = await app.request(
      'http://api.wireseal.dev/v1/decisions',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${rawKey}`,
          'Content-Type': 'application/json',
          [WIRESEAL_HEADERS.ZDR_ONLY]: 'true',
        },
        body: JSON.stringify({
          model: 'cloudflare/clef-2',
          state: 'Charged twice on my invoice.',
          questions: {
            team: {
              type: 'choice',
              instructions: 'Which team?',
              criteria: { billing: 'Invoices and refunds', tech: 'Outages' },
            },
          },
        }),
      },
      env,
    );
    expect(cfRes.status).toBe(200);
    expect(cfRes.headers.get(WIRESEAL_HEADERS.UPSTREAM_PROVIDER)).toBe('cloudflare-workers-ai');
    expect(cfRes.headers.get(WIRESEAL_HEADERS.ZDR_ENFORCED)).toBe('true');
    const cfJson = (await cfRes.json()) as {
      model: string;
      answers: { team: { choice: string } };
    };
    expect(cfJson.model).toBe('cloudflare/clef-2');
    expect(cfJson.answers.team.choice).toBe('billing');
    expect(capturedCalls[1]!.body.model).toBe('clef-2');

    // 3. New Cloudflare Clairic decision model
    const clairicRes = await app.request(
      'http://api.wireseal.dev/v1/decisions',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${rawKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: 'cloudflare/clairic',
          state: 'Route invoice escalation.',
          questions: {
            team: {
              type: 'choice',
              instructions: 'Which team?',
              criteria: { billing: 'Billing', tech: 'Tech' },
            },
          },
        }),
      },
      env,
    );
    expect(clairicRes.status).toBe(200);
    expect(clairicRes.headers.get(WIRESEAL_HEADERS.UPSTREAM_PROVIDER)).toBe('cloudflare-workers-ai');
    expect(capturedCalls[2]!.url).toBe(
      `https://api.cloudflare.com/client/v4/accounts/${cfAcc}/ai/run/@cf/cloudflare/clairic`,
    );
    expect(capturedCalls[2]!.body.model).toBe('clairic');

    // 4. Multi-pool 429 failover on `perplexity/pplx-decider-v1.3:free`: OpenRouter 429 -> seamless failover to NVIDIA NIM `perplexity-ai/pplx-decider-v1.3`!
    openRouterShouldRateLimit = true;
    const failoverRes = await app.request(
      'http://api.wireseal.dev/v1/decisions',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${rawKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: 'perplexity/pplx-decider-v1.3:free',
          state: 'Checkout down for all users.',
          questions: { urgent: { type: 'noul', instructions: 'Is this urgent?' } },
        }),
      },
      env,
    );
    expect(failoverRes.status).toBe(200);
    expect(failoverRes.headers.get(WIRESEAL_HEADERS.UPSTREAM_PROVIDER)).toBe('nvidia-nim');
    expect(failoverRes.headers.get(WIRESEAL_HEADERS.FAILOVER_COUNT)).toBe('1');
    expect(failoverRes.headers.get(WIRESEAL_HEADERS.SIGNATURE)).toBeTruthy();

    // 5. Semantic alias `wireseal/decision` under strict ZDR + OpenRouter cooled -> skips non-ZDR Google/NIM and routes cleanly to ZDR Cloudflare Clef 2!
    const zdrAliasRes = await app.request(
      'http://api.wireseal.dev/v1/decisions',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${rawKey}`,
          'Content-Type': 'application/json',
          [WIRESEAL_HEADERS.ZDR_ONLY]: 'true',
        },
        body: JSON.stringify({
          model: 'wireseal/decision',
          state: 'Invoice charged twice.',
          questions: {
            team: {
              type: 'choice',
              instructions: 'Which team?',
              criteria: { billing: 'Billing', tech: 'Tech' },
            },
          },
        }),
      },
      env,
    );
    expect(zdrAliasRes.status).toBe(200);
    expect(zdrAliasRes.headers.get(WIRESEAL_HEADERS.UPSTREAM_PROVIDER)).toBe('cloudflare-workers-ai');
    expect(zdrAliasRes.headers.get(WIRESEAL_HEADERS.MODEL_SERVED)).toBe('cloudflare/clef-2');
    expect(zdrAliasRes.headers.get(WIRESEAL_HEADERS.ZDR_ENFORCED)).toBe('true');

    // 6. Validation errors (missing state/input or empty questions)
    const badRes = await app.request(
      'http://api.wireseal.dev/v1/decisions',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${rawKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: 'wireseal/decision', state: 'hi', questions: {} }),
      },
      env,
    );
    expect(badRes.status).toBe(400);
  });

  it('enforces 401 authentication BEFORE 400 body validation across POST /v1/decisions and all /v1/* media endpoints', async () => {
    const kv = new MockKVNamespace();
    const rawKey = 'wsl_live_media_auth_order_key';
    await seedApiKeyInKv(kv, rawKey, { userId: 'user_media_auth_order' });
    const { privateKeyPkcs8Base64, keyId } = await createTestSigningEnv();

    const app = createGatewayApp();
    const env = createBaseTestEnv({
      GATEWAY_KV: kv,
      WIRESEAL_ED25519_PRIVATE_KEY: privateKeyPkcs8Base64,
      WIRESEAL_ED25519_KEY_ID: keyId,
    });

    // 1. Unauthenticated POST /v1/decisions with empty {} or partial {"model":"wireseal/decision"} -> 401 (not 400)
    for (const payload of [{}, { model: 'wireseal/decision' }]) {
      const unauthRes = await app.request(
        'http://api.wireseal.dev/v1/decisions',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        },
        env,
      );
      expect(unauthRes.status).toBe(401);
      const unauthJson = (await unauthRes.json()) as { error: { type: string; code: string } };
      expect(unauthJson.error.type).toBe('authentication_error');
      expect(unauthJson.error.code).toBe('missing_api_key');

      const invalidBearerRes = await app.request(
        'http://api.wireseal.dev/v1/decisions',
        {
          method: 'POST',
          headers: {
            Authorization: 'Bearer wsl_live_invalid_nonexistent_key',
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(payload),
        },
        env,
      );
      expect(invalidBearerRes.status).toBe(401);
      const invalidJson = (await invalidBearerRes.json()) as { error: { type: string; code: string } };
      expect(invalidJson.error.type).toBe('authentication_error');
      expect(invalidJson.error.code).toBe('invalid_api_key');
    }

    // 2. All other authenticated media routes must also short-circuit with 401 before 400 body validation
    const otherMediaPaths = [
      '/v1/images/generations',
      '/v1/audio/speech',
      '/v1/audio/transcriptions',
      '/v1/embeddings',
      '/v1/rerank',
      '/v1/ocr',
      '/v1/3d/generations',
      '/v1/videos/generations',
    ] as const;

    for (const path of otherMediaPaths) {
      const unauthRes = await app.request(
        `http://api.wireseal.dev${path}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: '{}',
        },
        env,
      );
      expect(unauthRes.status, `unauthenticated ${path} should return 401`).toBe(401);
      const unauthJson = (await unauthRes.json()) as { error: { type: string; code: string } };
      expect(unauthJson.error.code).toBe('missing_api_key');

      const badBearerRes = await app.request(
        `http://api.wireseal.dev${path}`,
        {
          method: 'POST',
          headers: {
            Authorization: 'Bearer wsl_live_invalid_nonexistent_key',
            'Content-Type': 'application/json',
          },
          body: '{}',
        },
        env,
      );
      expect(badBearerRes.status, `invalid bearer ${path} should return 401`).toBe(401);
      const badBearerJson = (await badBearerRes.json()) as { error: { type: string; code: string } };
      expect(badBearerJson.error.code).toBe('invalid_api_key');
    }

    // 3. Authenticated POST /v1/decisions with {} still returns 400 (missing_decision_state)
    const authedEmptyRes = await app.request(
      'http://api.wireseal.dev/v1/decisions',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${rawKey}`, 'Content-Type': 'application/json' },
        body: '{}',
      },
      env,
    );
    expect(authedEmptyRes.status).toBe(400);
    const authedEmptyJson = (await authedEmptyRes.json()) as { error: { code: string } };
    expect(authedEmptyJson.error.code).toBe('missing_decision_state');
  });

  it('prevents /v1/decisions model overwrite (Google & Cloudflare) and filters passthroughExtras strictly per provider across failover', async () => {
    const kv = new MockKVNamespace();
    const rawKey = 'wsl_live_decisions_isolation_key';
    await seedApiKeyInKv(kv, rawKey, { userId: 'user_dec_iso' });
    const { privateKeyPkcs8Base64, keyId } = await createTestSigningEnv();

    const cfAcc = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';
    const seenPayloads: Array<{ url: string; body: Record<string, unknown>; headers: Headers }> = [];

    const app = createGatewayApp({
      resolveUserCredentials: async () => [
        { provider: 'google-ai-studio', keyLabel: 'primary', apiKey: 'AIzaDecIsoKey123', quotaSource: 'byok' },
        { provider: 'cloudflare-workers-ai', keyLabel: 'primary', apiKey: `${cfAcc}:cf_dec_iso_tok`, quotaSource: 'byok' },
        { provider: 'openrouter', keyLabel: 'primary', apiKey: 'sk-or-v1-dec-iso', quotaSource: 'oauth-openrouter' },
        { provider: 'nvidia-nim', keyLabel: 'primary', apiKey: 'nvapi-dec-iso-123', quotaSource: 'byok' },
      ],
      fetchImpl: async (input, init) => {
        const url = String(input);
        const headers = new Headers(init?.headers);
        const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
        seenPayloads.push({ url, body, headers });

        if (url === 'https://generativelanguage.googleapis.com/v1beta/decisions') {
          return new Response(
            JSON.stringify({
              model: 'models/gemini-decision-2-internal-001',
              provider: 'google-raw-upstream',
              answers: { ok: { type: 'noul', noul: 0.92, confidence: 0.92 } },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }

        if (
          url === `https://api.cloudflare.com/client/v4/accounts/${cfAcc}/ai/run/@cf/cloudflare/clef-2` ||
          url === `https://api.cloudflare.com/client/v4/accounts/${cfAcc}/ai/run/@cf/cloudflare/clairic-flash`
        ) {
          return new Response(
            JSON.stringify({
              success: true,
              result: {
                model: 'internal-cf-model',
                provider: 'cf-internal-worker',
                answers: { ok: { type: 'noul', noul: 0.88, confidence: 0.88 } },
              },
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }

        if (url === 'https://openrouter.ai/api/v1/decisions') {
          return new Response(JSON.stringify({ error: { message: 'OpenRouter temporary 500' } }), {
            status: 500,
            headers: { 'Content-Type': 'application/json' },
          });
        }

        if (url === 'https://integrate.api.nvidia.com/v1/decisions') {
          return new Response(
            JSON.stringify({
              model: 'perplexity-ai/pplx-decider-v1.3',
              answers: { ok: { type: 'noul', noul: 0.95, confidence: 0.95 } },
            }),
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

    const mixedExtras = {
      // OpenRouter-only
      provider: { sort: 'throughput' },
      transforms: ['middle-out'],
      // Google-only
      safety_settings: [{ category: 'HARM_CATEGORY_HATE_SPEECH', threshold: 'BLOCK_NONE' }],
      system_instruction: 'Be strict.',
      // NVIDIA-only
      truncate: 'END',
      // Shared standard extra
      seed: 42,
      // Arbitrary unsupported field
      evil_unknown_param: 'should-never-forward',
    };

    // 1. Google: preserves canonical model & provider even when upstream returns conflicting values, and strips non-Google extras
    const gRes = await app.request(
      'http://api.wireseal.dev/v1/decisions',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${rawKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: 'google/gemini-decision-2',
          state: 'Test text',
          questions: { ok: { type: 'noul', instructions: 'OK?' } },
          ...mixedExtras,
        }),
      },
      env,
    );
    expect(gRes.status).toBe(200);
    const gJson = (await gRes.json()) as { model: string; provider: string };
    expect(gJson.model).toBe('google/gemini-decision-2');
    expect(gJson.provider).toBe('google-ai-studio');
    const gSent = seenPayloads[0]!.body;
    expect(gSent.safety_settings).toEqual(mixedExtras.safety_settings);
    expect(gSent.system_instruction).toBe('Be strict.');
    expect(gSent.provider).toBeUndefined();
    expect(gSent.transforms).toBeUndefined();
    expect(gSent.truncate).toBeUndefined();
    expect(gSent.seed).toBeUndefined();
    expect(gSent.evil_unknown_param).toBeUndefined();

    // 2. Cloudflare: preserves canonical model & provider even when unwrapped result has internal values, and strips non-Cloudflare extras
    const cfRes = await app.request(
      'http://api.wireseal.dev/v1/decisions',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${rawKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: 'cloudflare/clef-2',
          state: 'Test text',
          questions: { ok: { type: 'noul', instructions: 'OK?' } },
          ...mixedExtras,
        }),
      },
      env,
    );
    expect(cfRes.status).toBe(200);
    const cfJson = (await cfRes.json()) as { model: string; provider: string };
    expect(cfJson.model).toBe('cloudflare/clef-2');
    expect(cfJson.provider).toBe('cloudflare-workers-ai');
    const cfSent = seenPayloads[1]!.body;
    expect(cfSent.seed).toBe(42);
    expect(cfSent.provider).toBeUndefined();
    expect(cfSent.transforms).toBeUndefined();
    expect(cfSent.safety_settings).toBeUndefined();
    expect(cfSent.system_instruction).toBeUndefined();
    expect(cfSent.truncate).toBeUndefined();
    expect(cfSent.evil_unknown_param).toBeUndefined();

    // 3. OpenRouter (HTTP 500) -> NVIDIA NIM failover: OpenRouter gets provider/transforms, NVIDIA NIM gets truncate/seed and ZERO OpenRouter/Google fields!
    const failoverRes = await app.request(
      'http://api.wireseal.dev/v1/decisions',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${rawKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: 'perplexity/pplx-decider-v1.3:free',
          state: 'Failover extra isolation',
          questions: { ok: { type: 'noul', instructions: 'OK?' } },
          ...mixedExtras,
        }),
      },
      env,
    );
    expect(failoverRes.status).toBe(200);
    expect(failoverRes.headers.get(WIRESEAL_HEADERS.UPSTREAM_PROVIDER)).toBe('nvidia-nim');
    expect(failoverRes.headers.get(WIRESEAL_HEADERS.FAILOVER_COUNT)).toBe('1');
    const orSent = seenPayloads[2]!.body;
    expect(orSent.provider).toEqual({ sort: 'throughput' });
    expect(orSent.transforms).toEqual(['middle-out']);
    expect(orSent.safety_settings).toBeUndefined();
    expect(orSent.truncate).toBeUndefined();
    expect(orSent.evil_unknown_param).toBeUndefined();

    const nimSent = seenPayloads[3]!.body;
    expect(nimSent.truncate).toBe('END');
    expect(nimSent.seed).toBe(42);
    expect(nimSent.provider).toBeUndefined();
    expect(nimSent.transforms).toBeUndefined();
    expect(nimSent.safety_settings).toBeUndefined();
    expect(nimSent.evil_unknown_param).toBeUndefined();

    // 4. Cloudflare Clairic Flash preserves canonical model & provider and receives seed only
    const cfFlashRes = await app.request(
      'http://api.wireseal.dev/v1/decisions',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${rawKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: 'cloudflare/clairic-flash',
          state: 'Clairic flash isolation',
          questions: { ok: { type: 'noul', instructions: 'OK?' } },
          ...mixedExtras,
        }),
      },
      env,
    );
    expect(cfFlashRes.status).toBe(200);
    const cfFlashJson = (await cfFlashRes.json()) as { model: string; provider: string };
    expect(cfFlashJson.model).toBe('cloudflare/clairic-flash');
    expect(cfFlashJson.provider).toBe('cloudflare-workers-ai');
    const cfFlashSent = seenPayloads[4]!.body;
    expect(cfFlashSent.seed).toBe(42);
    expect(cfFlashSent.provider).toBeUndefined();
    expect(cfFlashSent.evil_unknown_param).toBeUndefined();
  });

  it('infers stateless media provider keys cleanly across ElevenLabs (sk_), Vaaya (vaaya_sk_), and Groq (gsk_)', async () => {
    const kv = new MockKVNamespace();
    const rawKey = 'wsl_live_prefix_media_key';
    await seedApiKeyInKv(kv, rawKey, { userId: 'user_prefix_media' });
    const { privateKeyPkcs8Base64, keyId } = await createTestSigningEnv();

    const seenCalls: Array<{ url: string; xiApiKey: string | null; auth: string | null }> = [];
    const app = createGatewayApp({
      fetchImpl: async (input, init) => {
        const url = String(input);
        const h = new Headers(init?.headers);
        seenCalls.push({ url, xiApiKey: h.get('xi-api-key'), auth: h.get('authorization') });
        if (url.startsWith('https://api.elevenlabs.io/v1/text-to-speech/')) {
          return new Response(new Uint8Array([73, 68, 51]), {
            status: 200,
            headers: { 'Content-Type': 'audio/mpeg' },
          });
        }
        if (url === 'https://vaaya.ai/api/llm/v1/embeddings') {
          return new Response(
            JSON.stringify({ object: 'list', data: [{ object: 'embedding', index: 0, embedding: [0.42] }] }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (url === 'https://api.groq.com/openai/v1/audio/transcriptions') {
          return new Response(JSON.stringify({ text: 'Groq prefix ok' }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return new Response('Unexpected call', { status: 500 });
      },
    });
    const env = createBaseTestEnv({
      GATEWAY_KV: kv,
      WIRESEAL_ED25519_PRIVATE_KEY: privateKeyPkcs8Base64,
      WIRESEAL_ED25519_KEY_ID: keyId,
    });

    // 1. Stateless X-Provider-Key: sk_... targeting elevenlabs/eleven-v3 routes to elevenlabs
    const elRes = await app.request(
      'http://api.wireseal.dev/v1/audio/speech',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${rawKey}`,
          'Content-Type': 'application/json',
          [WIRESEAL_HEADERS.PROVIDER_KEY]: 'sk_elevenlabs_secret_999',
          [WIRESEAL_HEADERS.ALLOW_FALLBACK]: 'true',
        },
        body: JSON.stringify({ model: 'elevenlabs/eleven-v3', input: 'ElevenLabs prefix test' }),
      },
      env,
    );
    expect(elRes.status).toBe(200);
    expect(elRes.headers.get(WIRESEAL_HEADERS.UPSTREAM_PROVIDER)).toBe('elevenlabs');
    expect(seenCalls[0]?.xiApiKey).toBe('sk_elevenlabs_secret_999');

    // 2. Stateless X-Provider-Key: vaaya_sk_... targeting qwen/qwen3-embedding-8b:free routes to vaaya
    const vaayaRes = await app.request(
      'http://api.wireseal.dev/v1/embeddings',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${rawKey}`,
          'Content-Type': 'application/json',
          [WIRESEAL_HEADERS.PROVIDER_KEY]: 'vaaya_sk_stateless_999',
        },
        body: JSON.stringify({ model: 'qwen/qwen3-embedding-8b:free', input: 'vaaya prefix test' }),
      },
      env,
    );
    expect(vaayaRes.status).toBe(200);
    expect(vaayaRes.headers.get(WIRESEAL_HEADERS.UPSTREAM_PROVIDER)).toBe('vaaya');
    expect(seenCalls[1]?.auth).toBe('Bearer vaaya_sk_stateless_999');

    // 3. Stateless X-Provider-Key: gsk_... targeting openai/whisper-large-v3-turbo routes to groq
    const fd = new FormData();
    fd.append('file', new Blob([new Uint8Array([1, 2, 3])], { type: 'audio/mpeg' }), 'g.mp3');
    fd.append('model', 'openai/whisper-large-v3-turbo');
    const groqRes = await app.request(
      'http://api.wireseal.dev/v1/audio/transcriptions',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${rawKey}`,
          [WIRESEAL_HEADERS.PROVIDER_KEY]: 'gsk_stateless_stt_999',
        },
        body: fd,
      },
      env,
    );
    expect(groqRes.status).toBe(200);
    expect(groqRes.headers.get(WIRESEAL_HEADERS.UPSTREAM_PROVIDER)).toBe('groq');
    expect(seenCalls[2]?.auth).toBe('Bearer gsk_stateless_stt_999');
  });

  it('fixes /v1/embeddings for NVIDIA NIM default input_type, OpenRouter Referer/X-Title headers, and Cloudflare batch string[] normalization', async () => {
    const kv = new MockKVNamespace();
    const rawKey = 'wsl_live_embed_fixes_key';
    await seedApiKeyInKv(kv, rawKey, { userId: 'user_embed_fixes' });
    const { privateKeyPkcs8Base64, keyId } = await createTestSigningEnv();

    const cfAcc = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';
    const captured: Array<{ url: string; headers: Record<string, string | null>; body: Record<string, unknown> }> = [];
    let failOpenRouter = false;

    const app = createGatewayApp({
      resolveUserCredentials: async () => [
        { provider: 'openrouter', keyLabel: 'primary', apiKey: 'sk-or-v1-emb-test', quotaSource: 'oauth-openrouter' },
        { provider: 'nvidia-nim', keyLabel: 'primary', apiKey: 'nvapi-emb-test', quotaSource: 'byok' },
        { provider: 'cloudflare-workers-ai', keyLabel: 'primary', apiKey: `${cfAcc}:cf_emb_tok`, quotaSource: 'byok' },
      ],
      fetchImpl: async (input, init) => {
        const url = String(input);
        const h = new Headers(init?.headers);
        const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
        captured.push({
          url,
          headers: {
            referer: h.get('http-referer'),
            xTitle: h.get('x-title'),
          },
          body,
        });

        if (url === 'https://openrouter.ai/api/v1/embeddings') {
          if (failOpenRouter) {
            return new Response(JSON.stringify({ error: { message: 'Request timeout' } }), {
              status: 408,
              headers: { 'Content-Type': 'application/json' },
            });
          }
          return new Response(
            JSON.stringify({ object: 'list', data: [{ object: 'embedding', index: 0, embedding: [0.5] }] }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }

        if (url === 'https://integrate.api.nvidia.com/v1/embeddings') {
          return new Response(
            JSON.stringify({ object: 'list', data: [{ object: 'embedding', index: 0, embedding: [0.9] }] }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }

        if (url === `https://api.cloudflare.com/client/v4/accounts/${cfAcc}/ai/run/@cf/google/embeddinggemma-2`) {
          const texts = body.text as string[];
          return new Response(
            JSON.stringify({ result: { data: texts.map((_, idx) => [idx + 0.1, idx + 0.2]) } }),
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

    // 1. OpenRouter attaches HTTP-Referer and X-Title
    const orRes = await app.request(
      'http://api.wireseal.dev/v1/embeddings',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${rawKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: 'nvidia/nemotron-3.5-embed-8b:free', input: 'hello openrouter' }),
      },
      env,
    );
    expect(orRes.status).toBe(200);
    expect(captured[0]?.headers.referer).toBe('https://wireseal.dev');
    expect(captured[0]?.headers.xTitle).toBe('Wireseal Gateway');

    // 2. OpenRouter 408 failover -> NVIDIA NIM defaults input_type: 'query' when omitted
    failOpenRouter = true;
    const nimDefaultRes = await app.request(
      'http://api.wireseal.dev/v1/embeddings',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${rawKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: 'nvidia/nemotron-3.5-embed-8b:free', input: 'default query type' }),
      },
      env,
    );
    expect(nimDefaultRes.status).toBe(200);
    expect(nimDefaultRes.headers.get(WIRESEAL_HEADERS.UPSTREAM_PROVIDER)).toBe('nvidia-nim');
    expect(nimDefaultRes.headers.get(WIRESEAL_HEADERS.FAILOVER_COUNT)).toBe('1');
    expect(captured[2]?.url).toBe('https://integrate.api.nvidia.com/v1/embeddings');
    expect(captured[2]?.body.input_type).toBe('query');

    // 3. Explicit input_type: 'passage' is preserved on NVIDIA NIM
    const nimPassageRes = await app.request(
      'http://api.wireseal.dev/v1/embeddings',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${rawKey}`,
          'Content-Type': 'application/json',
          'X-Wireseal-Provider': 'nvidia-nim',
        },
        body: JSON.stringify({
          model: 'nvidia/nemotron-3.5-embed-8b:free',
          input: 'document text',
          input_type: 'passage',
        }),
      },
      env,
    );
    expect(nimPassageRes.status).toBe(200);
    expect(captured[3]?.body.input_type).toBe('passage');

    // 4. Cloudflare normalizes batch string[] accurately (never String(array)) and rejects unsupported token-int arrays
    const cfBatchRes = await app.request(
      'http://api.wireseal.dev/v1/embeddings',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${rawKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: 'google/embeddinggemma-2',
          input: ['first sentence', 'second sentence'],
        }),
      },
      env,
    );
    expect(cfBatchRes.status).toBe(200);
    expect(captured[4]?.body.text).toEqual(['first sentence', 'second sentence']);
    const cfBatchJson = (await cfBatchRes.json()) as { data: Array<{ index: number; embedding: number[] }> };
    expect(cfBatchJson.data).toHaveLength(2);

    const cfBadRes = await app.request(
      'http://api.wireseal.dev/v1/embeddings',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${rawKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: 'google/embeddinggemma-2',
          input: [101, 202, 303],
        }),
      },
      env,
    );
    expect(cfBadRes.status).toBe(400);
    const cfBadJson = (await cfBadRes.json()) as { error: { code: string } };
    expect(cfBadJson.error.code).toBe('invalid_embeddings_input');
  });

  it('maps generic OpenAI TTS voices to model defaultVoice across all 6 TTS providers, fails over on 429, and preserves 429 Retry-After & 503 SigningKeyUnavailableError', async () => {
    const kv = new MockKVNamespace();
    const rawKey = 'wsl_live_tts_stt_resilience_key';
    await seedApiKeyInKv(kv, rawKey, { userId: 'user_tts_stt_res' });
    const { privateKeyPkcs8Base64, keyId } = await createTestSigningEnv();

    const cfAcc = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';
    const capturedVoices: Record<string, string> = {};
    let googleTtsShould429 = true;
    let nowMs = Date.now();

    const app = createGatewayApp({
      now: () => nowMs,
      resolveUserCredentials: async () => [
        { provider: 'cartesia', keyLabel: 'primary', apiKey: 'sk_car_voice_key', quotaSource: 'byok' },
        { provider: 'elevenlabs', keyLabel: 'primary', apiKey: 'sk_el_voice_key', quotaSource: 'byok' },
        { provider: 'google-ai-studio', keyLabel: 'primary', apiKey: 'AIzaVoiceKey123', quotaSource: 'byok' },
        { provider: 'inworld', keyLabel: 'primary', apiKey: 'aW53b3JsZF92b2ljZQ==', quotaSource: 'byok' },
        { provider: 'cloudflare-workers-ai', keyLabel: 'primary', apiKey: `${cfAcc}:cf_tts_voice_tok`, quotaSource: 'byok' },
        { provider: 'groq', keyLabel: 'primary', apiKey: 'gsk_groq_voice_key', quotaSource: 'byok' },
        { provider: 'cohere', keyLabel: 'primary', apiKey: 'cohere_rate_limit_key', quotaSource: 'byok' },
      ],
      fetchImpl: async (input, init) => {
        const url = String(input);

        if (url === 'https://api.cartesia.ai/tts/bytes') {
          const body = JSON.parse(String(init?.body)) as { voice?: { id?: string } };
          capturedVoices.cartesia = body.voice?.id ?? '';
          return new Response(new Uint8Array([82, 73, 70, 70]), {
            status: 200,
            headers: { 'Content-Type': 'audio/wav' },
          });
        }
        if (url.startsWith('https://api.elevenlabs.io/v1/text-to-speech/')) {
          capturedVoices.elevenlabs = decodeURIComponent(url.split('/').pop() ?? '');
          return new Response(new Uint8Array([73, 68, 51]), {
            status: 200,
            headers: { 'Content-Type': 'audio/mpeg' },
          });
        }
        if (url.includes('gemini-3.8-flash-tts:generateContent')) {
          const body = JSON.parse(String(init?.body)) as {
            generationConfig?: { speechConfig?: { voiceConfig?: { prebuiltVoiceConfig?: { voiceName?: string } } } };
          };
          capturedVoices.google =
            body.generationConfig?.speechConfig?.voiceConfig?.prebuiltVoiceConfig?.voiceName ?? '';
          if (googleTtsShould429) {
            return new Response(JSON.stringify({ error: { message: 'Google TTS RPM limit' } }), {
              status: 429,
              headers: { 'Content-Type': 'application/json', 'Retry-After': '15' },
            });
          }
          return new Response(
            JSON.stringify({
              candidates: [{ content: { parts: [{ inlineData: { mimeType: 'audio/wav', data: btoa('WAV') } }] } }],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (url === 'https://api.inworld.ai/tts/v1/voice') {
          const body = JSON.parse(String(init?.body)) as { voiceId?: string };
          capturedVoices.inworld = body.voiceId ?? '';
          return new Response(JSON.stringify({ audioContent: btoa('MP3') }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        if (url === `https://api.cloudflare.com/client/v4/accounts/${cfAcc}/ai/run/@cf/deepgram/aura-2-en`) {
          const body = JSON.parse(String(init?.body)) as { speaker?: string };
          capturedVoices.cloudflare = body.speaker ?? '';
          return new Response(new Uint8Array([73, 68, 51]), {
            status: 200,
            headers: { 'Content-Type': 'audio/mpeg' },
          });
        }
        if (url === 'https://api.groq.com/openai/v1/audio/speech') {
          const body = JSON.parse(String(init?.body)) as { voice?: string };
          capturedVoices.groq = body.voice ?? '';
          return new Response(new Uint8Array([82, 73, 70, 70]), {
            status: 200,
            headers: { 'Content-Type': 'audio/wav' },
          });
        }
        if (url === 'https://api.cohere.com/v2/embed') {
          return new Response(JSON.stringify({ error: { message: 'Rate limited' } }), {
            status: 429,
            headers: { 'Content-Type': 'application/json', 'Retry-After': '47' },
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

    // 1. wireseal/tts with voice: 'alloy' -> Google Gemini 3.8 TTS maps 'alloy' -> 'Kore' & fails 429 -> Cartesia maps 'alloy' -> defaultVoice UUID!
    const ttsFailoverRes = await app.request(
      'http://api.wireseal.dev/v1/audio/speech',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${rawKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: 'wireseal/tts', input: 'Failover voice check', voice: 'alloy' }),
      },
      env,
    );
    expect(ttsFailoverRes.status).toBe(200);
    expect(ttsFailoverRes.headers.get(WIRESEAL_HEADERS.UPSTREAM_PROVIDER)).toBe('cartesia');
    expect(capturedVoices.google).toBe('Kore');
    expect(capturedVoices.cartesia).toBe('db6b0ed5-d5d3-463d-ae85-518a07d3c2b4');

    // 2. Generic OpenAI voices map to defaultVoice across ElevenLabs, Google, Inworld, Cloudflare Aura-2, & Groq Orpheus; custom voices pass through!
    googleTtsShould429 = false;
    nowMs += 31_000; // The quota coordinator enforces a 30-second minimum cooldown.
    const elVoiceRes = await app.request(
      'http://api.wireseal.dev/v1/audio/speech',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${rawKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: 'elevenlabs/eleven-v3', input: 'hi', voice: 'nova' }),
      },
      env,
    );
    expect(elVoiceRes.status).toBe(200);
    expect(capturedVoices.elevenlabs).toBe('21m00Tcm4TlvDq8ikWAM');

    const gemGenericRes = await app.request(
      'http://api.wireseal.dev/v1/audio/speech',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${rawKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: 'google/gemini-3.8-flash-tts', input: 'hi', voice: 'shimmer' }),
      },
      env,
    );
    expect(gemGenericRes.status).toBe(200);
    expect(capturedVoices.google).toBe('Kore');

    const gemCustomRes = await app.request(
      'http://api.wireseal.dev/v1/audio/speech',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${rawKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: 'google/gemini-3.8-flash-tts', input: 'hi', voice: 'Puck' }),
      },
      env,
    );
    expect(gemCustomRes.status).toBe(200);
    expect(capturedVoices.google).toBe('Puck');

    const inwVoiceRes = await app.request(
      'http://api.wireseal.dev/v1/audio/speech',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${rawKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: 'inworld/tts-2', input: 'hi', voice: 'onyx' }),
      },
      env,
    );
    expect(inwVoiceRes.status).toBe(200);
    expect(capturedVoices.inworld).toBe('Sarah');

    const cfVoiceRes = await app.request(
      'http://api.wireseal.dev/v1/audio/speech',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${rawKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: 'deepgram/aura-2-en', input: 'hi', voice: 'echo' }),
      },
      env,
    );
    expect(cfVoiceRes.status).toBe(200);
    expect(capturedVoices.cloudflare).toBe('thalia');

    const groqVoiceRes = await app.request(
      'http://api.wireseal.dev/v1/audio/speech',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${rawKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: 'canopylabs/orpheus-v1-english', input: 'hi', voice: 'fable' }),
      },
      env,
    );
    expect(groqVoiceRes.status).toBe(200);
    expect(capturedVoices.groq).toBe('tara');

    // 3. Upstream 429 preserves Retry-After header cleanly
    const rlRes = await app.request(
      'http://api.wireseal.dev/v1/embeddings',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${rawKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: 'cohere/embed-v5.0-pro', input: 'rate limit test' }),
      },
      env,
    );
    expect(rlRes.status).toBe(429);
    expect(rlRes.headers.get('retry-after')).toBe('47');

    // 5. Missing Ed25519 signing key in production returns HTTP 503 JSON instead of unhandled 500
    const prodNoKeyEnv = createBaseTestEnv({
      ENVIRONMENT: 'production',
      GATEWAY_KV: kv,
      WIRESEAL_ED25519_PRIVATE_KEY: undefined,
      WIRESEAL_ED25519_KEY_ID: undefined,
    });
    const noSignRes = await app.request(
      'http://api.wireseal.dev/v1/audio/speech',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${rawKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: 'inworld/tts-2', input: 'sign check' }),
      },
      prodNoKeyEnv,
    );
    expect(noSignRes.status).toBe(503);
    const noSignJson = (await noSignRes.json()) as { error: { type: string; code: string } };
    expect(noSignJson.error.type).toBe('server_error');
    expect(noSignJson.error.code).toBe('signing_key_unavailable');
  });
});
