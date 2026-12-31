// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ALL_MODELS,
  MEDIA_MODELS,
  PROVIDER_METADATA,
  SEARCH_TOOL_PROVIDER_IDS,
  WIRESEAL_HEADERS,
} from '@wireseal/shared';
import { createGatewayApp } from '../index.js';
import { resetLiveTelemetryForTests } from '../lib/live-telemetry.js';
import {
  createBaseTestEnv,
  createTestSigningEnv,
  MockKVNamespace,
  seedApiKeyInKv,
} from './helpers.js';

const CF_KEY = '00000000000000000000000000000001:cf-test-token';
const OCR_KEY = 'ocr-test-0001';
const OA_KEY = 'oa-test-0001';
const TVLY_KEY = 'tvly-test-0001';

describe('Commit 2 — Cloudflare Workers AI Tier 1 additions + OCR.space, OpenAlex & Tavily BYOK', () => {
  afterEach(() => {
    resetLiveTelemetryForTests();
  });
  it('enforces closed { prompt, steps } schema on black-forest-labs/flux-1-schnell and rejects unsupported params with HTTP 400', async () => {
    const kv = new MockKVNamespace();
    const rawKey = 'wsl_live_0000_0000_0000_0010';
    await seedApiKeyInKv(kv, rawKey, { userId: 'user_schnell_test' });
    const { privateKeyPkcs8Base64, keyId } = await createTestSigningEnv();
    const seenBodies: Record<string, unknown>[] = [];

    const app = createGatewayApp({
      now: () => 1_767_000_000_000,
      resolveUserCredentials: async () => [
        { provider: 'cloudflare-workers-ai', keyLabel: 'primary', apiKey: CF_KEY, quotaSource: 'byok' },
      ],
      fetchImpl: async (_input, init) => {
        seenBodies.push(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>);
        return Response.json({ result: { image: 'iVBORw0KGgo=' } });
      },
    });
    const env = createBaseTestEnv({
      GATEWAY_KV: kv,
      WIRESEAL_ED25519_PRIVATE_KEY: privateKeyPkcs8Base64,
      WIRESEAL_ED25519_KEY_ID: keyId,
    });

    // Valid closed schema call with default steps = 4
    const okRes = await app.request(
      'https://api.wireseal.dev/v1/images/generations',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${rawKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: 'black-forest-labs/flux-1-schnell:zdr',
          prompt: 'minimalist alpine cabin at sunrise',
        }),
      },
      env,
    );
    expect(okRes.status).toBe(200);
    expect(okRes.headers.get(WIRESEAL_HEADERS.ZDR_ENFORCED)).toBe('true');
    expect(seenBodies).toEqual([{ prompt: 'minimalist alpine cabin at sunrise', steps: 4 }]);

    // Reject unsupported parameters with HTTP 400 before dispatching upstream
    const invalidPayloads = [
      { model: 'black-forest-labs/flux-1-schnell', prompt: 'ok', size: '1024x1024' },
      { model: 'black-forest-labs/flux-1-schnell', prompt: 'ok', width: 512 },
      { model: 'black-forest-labs/flux-1-schnell', prompt: 'ok', height: 512 },
      { model: 'black-forest-labs/flux-1-schnell', prompt: 'ok', seed: 42 },
      { model: 'black-forest-labs/flux-1-schnell', prompt: 'ok', n: 2 },
      { model: 'black-forest-labs/flux-1-schnell', prompt: 'ok', steps: 9 },
      { model: 'black-forest-labs/flux-1-schnell', prompt: 'a'.repeat(2049), steps: 4 },
    ];
    for (const payload of invalidPayloads) {
      const badRes = await app.request(
        'https://api.wireseal.dev/v1/images/generations',
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${rawKey}`, 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        },
        env,
      );
      expect(badRes.status).toBe(400);
    }
    // Upstream was only invoked for the single valid call
    expect(seenBodies).toHaveLength(1);
  });

  it('enforces 32-item batch cap on qwen/qwen3-embedding-0.6b and routes all 5 new CF Workers AI ZDR LLMs', async () => {
    const kv = new MockKVNamespace();
    const rawKey = 'wsl_live_0000_0000_0000_0011';
    await seedApiKeyInKv(kv, rawKey, { userId: 'user_cf_tier1' });
    const { privateKeyPkcs8Base64, keyId } = await createTestSigningEnv();
    const calledUrls: string[] = [];
    const calledModels: string[] = [];

    const app = createGatewayApp({
      now: () => 1_767_000_000_000,
      resolveUserCredentials: async () => [
        { provider: 'cloudflare-workers-ai', keyLabel: 'primary', apiKey: CF_KEY, quotaSource: 'byok' },
      ],
      fetchImpl: async (input, init) => {
        const url = String(input);
        calledUrls.push(url);
        const parsedBody = JSON.parse(String(init?.body ?? '{}')) as {
          text?: string[];
          model?: string;
        };
        if (typeof parsedBody.model === 'string') {
          calledModels.push(parsedBody.model);
        }
        if (url.includes('qwen3-embedding-0.6b')) {
          const count = Array.isArray(parsedBody.text) ? parsedBody.text.length : 1;
          return Response.json({
            result: { data: Array.from({ length: count }, () => [0.1, 0.2]) },
          });
        }
        return Response.json({
          id: 'cf_chat_1',
          object: 'chat.completion',
          created: 1_767_000_000,
          model: parsedBody.model ?? 'cf-model',
          choices: [{ index: 0, message: { role: 'assistant', content: 'ok' }, finish_reason: 'stop' }],
          usage: { prompt_tokens: 4, completion_tokens: 2, total_tokens: 6 },
        });
      },
    });
    const env = createBaseTestEnv({
      GATEWAY_KV: kv,
      WIRESEAL_ED25519_PRIVATE_KEY: privateKeyPkcs8Base64,
      WIRESEAL_ED25519_KEY_ID: keyId,
    });

    // 32 items passes on :zdr
    const okEmbed = await app.request(
      'https://api.wireseal.dev/v1/embeddings',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${rawKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: 'qwen/qwen3-embedding-0.6b:zdr',
          input: Array.from({ length: 32 }, (_, idx) => `item ${idx}`),
        }),
      },
      env,
    );
    expect(okEmbed.status).toBe(200);
    expect(okEmbed.headers.get(WIRESEAL_HEADERS.ZDR_ENFORCED)).toBe('true');

    // 33 items fails closed with HTTP 400 embedding_batch_limit_exceeded
    const tooManyEmbed = await app.request(
      'https://api.wireseal.dev/v1/embeddings',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${rawKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: 'qwen/qwen3-embedding-0.6b:zdr',
          input: Array.from({ length: 33 }, (_, idx) => `item ${idx}`),
        }),
      },
      env,
    );
    expect(tooManyEmbed.status).toBe(400);
    expect(await tooManyEmbed.json()).toMatchObject({
      error: { code: 'embedding_batch_limit_exceeded' },
    });

    // All 5 Cloudflare Workers AI LLM additions resolve under :zdr
    for (const [modelId, cfSlug] of [
      ['openai/gpt-oss-120b', '@cf/openai/gpt-oss-120b'],
      ['openai/gpt-oss-20b', '@cf/openai/gpt-oss-20b'],
      ['z-ai/glm-4.7-flash', '@cf/zai-org/glm-4.7-flash'],
      ['mistralai/mistral-small-3.1-24b-instruct', '@cf/mistralai/mistral-small-3.1-24b-instruct'],
      ['meta-llama/llama-4-scout-17b-16e-instruct', '@cf/meta/llama-4-scout-17b-16e-instruct'],
    ] as const) {
      const res = await app.request(
        'https://api.wireseal.dev/v1/chat/completions',
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${rawKey}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model: `${modelId}:zdr`,
            messages: [{ role: 'user', content: 'ping' }],
          }),
        },
        env,
      );
      expect(res.status, modelId).toBe(200);
      expect(res.headers.get(WIRESEAL_HEADERS.ZDR_ENFORCED), modelId).toBe('true');
      expect(
        calledModels.includes(cfSlug) || calledUrls.some((u) => u.includes(cfSlug)),
        cfSlug,
      ).toBe(true);
    }

    // Verify Llama 4 Scout carries EU/MAU license disclosure
    const scout = ALL_MODELS.find((m) => m.id === 'meta-llama/llama-4-scout-17b-16e-instruct')!;
    expect(scout.license).toMatch(/EU/i);
    expect(scout.description).toMatch(/Meta Llama 4 Community License/i);
    expect(MEDIA_MODELS.some((m) => m.id === 'qwen/qwen3-embedding-0.6b')).toBe(true);
  });

  it('routes ocr-space/engine-2 with apikey header (never query param), enforces isCreateSearchablePdf=false, SSRF guard, and fails closed 422 on :zdr', async () => {
    const kv = new MockKVNamespace();
    const rawKey = 'wsl_live_0000_0000_0000_0012';
    await seedApiKeyInKv(kv, rawKey, { userId: 'user_ocr_space' });
    const { privateKeyPkcs8Base64, keyId } = await createTestSigningEnv();

    let capturedUrl = '';
    let capturedApiKeyHeader: string | null = null;
    let capturedEngine: unknown = null;
    let capturedPdfFlag: unknown = null;
    let capturedBase64: unknown = null;

    const userOutboundFetch = vi.fn<typeof globalThis.fetch>(async () => {
      return new Response(new Uint8Array([137, 80, 78, 71]), {
        status: 200,
        headers: { 'Content-Type': 'image/png' },
      });
    });

    const app = createGatewayApp({
      now: () => 1_767_000_000_000,
      userOutboundFetchImpl: userOutboundFetch,
      resolveUserCredentials: async () => [
        { provider: 'ocr-space', keyLabel: 'primary', apiKey: OCR_KEY, quotaSource: 'byok' },
      ],
      fetchImpl: async (input, init) => {
        capturedUrl = String(input);
        const headers = new Headers(init?.headers);
        capturedApiKeyHeader = headers.get('apikey');
        const form = init?.body as FormData;
        capturedEngine = form.get('OCREngine');
        capturedPdfFlag = form.get('isCreateSearchablePdf');
        capturedBase64 = form.get('base64Image');
        return Response.json({
          OCRExitCode: 1,
          IsErroredOnProcessing: false,
          ParsedResults: [{ ParsedText: 'Invoice Total: $42.00' }],
        });
      },
    });
    const env = createBaseTestEnv({
      GATEWAY_KV: kv,
      WIRESEAL_ED25519_PRIVATE_KEY: privateKeyPkcs8Base64,
      WIRESEAL_ED25519_KEY_ID: keyId,
    });

    const okRes = await app.request(
      'https://api.wireseal.dev/v1/ocr',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${rawKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: 'ocr-space/engine-2',
          image_url: 'https://wireseal.dev/samples/invoice-sample.png',
        }),
      },
      env,
    );
    expect(okRes.status).toBe(200);
    expect(await okRes.json()).toMatchObject({
      model: 'ocr-space/engine-2',
      text: 'Invoice Total: $42.00',
    });
    expect(capturedUrl).toBe('https://api.ocr.space/parse/image');
    expect(capturedUrl).not.toContain('apikey');
    expect(capturedApiKeyHeader).toBe(OCR_KEY);
    expect(capturedEngine).toBe('2');
    expect(capturedPdfFlag).toBe('false');
    expect(String(capturedBase64)).toMatch(/^data:image\/png;base64,/);
    expect(userOutboundFetch).toHaveBeenCalledTimes(1);

    // Rejects unsupported OCREngine=3 with HTTP 400
    const badEngine = await app.request(
      'https://api.wireseal.dev/v1/ocr',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${rawKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: 'ocr-space/engine-2',
          image_url: 'data:image/png;base64,iVBORw0KGgo=',
          engine: '3',
        }),
      },
      env,
    );
    expect(badEngine.status).toBe(400);

    // Blocks private SSRF URLs with HTTP 400 unsafe_media_url
    const ssrfRes = await app.request(
      'https://api.wireseal.dev/v1/ocr',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${rawKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: 'ocr-space/engine-2',
          image_url: 'http://169.254.169.254/latest/meta-data/',
        }),
      },
      env,
    );
    expect(ssrfRes.status).toBe(400);

    // Fails closed with HTTP 422 on :zdr
    const zdrRes = await app.request(
      'https://api.wireseal.dev/v1/ocr',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${rawKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: 'ocr-space/engine-2:zdr',
          image_url: 'data:image/png;base64,iVBORw0KGgo=',
        }),
      },
      env,
    );
    expect(zdrRes.status).toBe(422);
  });

  it('wires OpenAlex and Tavily BYOK into :online grounding and MCP wireseal_web_search with strict fail-closed :zdr HTTP 422', async () => {
    expect(SEARCH_TOOL_PROVIDER_IDS).toEqual(['openalex', 'tavily']);
    expect(PROVIDER_METADATA.openalex.privacyPolicy).toBe('upstream-logs-no-train');
    expect(PROVIDER_METADATA.tavily.privacyPolicy).toBe('upstream-trains');

    const kv = new MockKVNamespace();
    const rawKey = 'wsl_live_0000_0000_0000_0013';
    await seedApiKeyInKv(kv, rawKey, { userId: 'user_search_byok' });
    const { privateKeyPkcs8Base64, keyId } = await createTestSigningEnv();

    const seenRequests: Array<{ url: string; auth: string | null; body?: string }> = [];
    const app = createGatewayApp({
      now: () => 1_767_000_000_000,
      resolveUserCredentials: async () => [
        { provider: 'openalex', keyLabel: 'primary', apiKey: OA_KEY, quotaSource: 'byok' },
        { provider: 'tavily', keyLabel: 'primary', apiKey: TVLY_KEY, quotaSource: 'byok' },
        { provider: 'cloudflare-workers-ai', keyLabel: 'primary', apiKey: CF_KEY, quotaSource: 'byok' },
      ],
      fetchImpl: async (input, init) => {
        const url = String(input);
        const headers = new Headers(init?.headers);
        seenRequests.push({
          url,
          auth: headers.get('authorization'),
          body: typeof init?.body === 'string' ? init.body : undefined,
        });
        if (url.startsWith('https://api.openalex.org/works')) {
          return Response.json(
            {
              results: [
                {
                  id: 'https://openalex.org/W1',
                  display_name: 'Merkle Receipts for AI Gateways',
                  publication_year: 2026,
                  cited_by_count: 14,
                  primary_location: { landing_page_url: 'https://arxiv.org/abs/2601.00001' },
                },
              ],
            },
            { headers: { 'X-RateLimit-Remaining-USD': '0.99' } },
          );
        }
        if (url === 'https://api.tavily.com/search') {
          return Response.json({
            results: [
              {
                title: 'Wireseal Open-Source AI Gateway',
                url: 'https://wireseal.dev/guides',
                content: 'Zero-card recurring free AI models with Ed25519 receipts.',
              },
            ],
          });
        }
        if (url.includes('duckduckgo') || url.includes('wikipedia')) {
          return new Response('', { status: 200 });
        }
        return Response.json({
          id: 'cf_online_1',
          object: 'chat.completion',
          created: 1_767_000_000,
          model: '@cf/openai/gpt-oss-120b',
          choices: [{ index: 0, message: { role: 'assistant', content: 'grounded' }, finish_reason: 'stop' }],
          usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
        });
      },
    });
    const env = createBaseTestEnv({
      GATEWAY_KV: kv,
      WIRESEAL_ED25519_PRIVATE_KEY: privateKeyPkcs8Base64,
      WIRESEAL_ED25519_KEY_ID: keyId,
    });

    // 1. MCP wireseal_web_search via OpenAlex uses Bearer header (never ?api_key=) & returns X-RateLimit-Remaining-USD
    const oaRes = await app.request(
      'https://api.wireseal.dev/mcp',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${rawKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 'ws-oa',
          method: 'tools/call',
          params: {
            name: 'wireseal_web_search',
            arguments: { provider: 'openalex', query: 'Merkle receipts', max_results: 3 },
          },
        }),
      },
      env,
    );
    expect(oaRes.status).toBe(200);
    const oaJson = (await oaRes.json()) as { result: { structuredContent: Record<string, unknown> } };
    expect(oaJson.result.structuredContent).toMatchObject({
      provider: 'openalex',
      rate_limit_remaining_usd: '0.99',
      zdr_enforced: false,
    });
    const oaReq = seenRequests.find((r) => r.url.startsWith('https://api.openalex.org/works'))!;
    expect(oaReq.url).not.toContain('api_key');
    expect(oaReq.auth).toBe(`Bearer ${OA_KEY}`);

    // 2. MCP wireseal_web_search via Tavily uses Bearer header & search_depth: 'basic' default
    const tvRes = await app.request(
      'https://api.wireseal.dev/mcp',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${rawKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 'ws-tv',
          method: 'tools/call',
          params: {
            name: 'wireseal_web_search',
            arguments: { provider: 'tavily', query: 'wireseal gateway' },
          },
        }),
      },
      env,
    );
    expect(tvRes.status).toBe(200);
    const tvReq = seenRequests.find((r) => r.url === 'https://api.tavily.com/search')!;
    expect(tvReq.auth).toBe(`Bearer ${TVLY_KEY}`);
    expect(JSON.parse(tvReq.body!)).toMatchObject({
      query: 'wireseal gateway',
      search_depth: 'basic',
      max_results: 5,
    });

    // 3. MCP wireseal_web_search strictly fails closed with HTTP 422 when zdr_only: true
    seenRequests.length = 0;
    const zdrSearchRes = await app.request(
      'https://api.wireseal.dev/mcp',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${rawKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 'ws-zdr',
          method: 'tools/call',
          params: {
            name: 'wireseal_web_search',
            arguments: { provider: 'tavily', query: 'secret query', zdr_only: true },
          },
        }),
      },
      env,
    );
    const zdrSearchJson = (await zdrSearchRes.json()) as {
      result: { isError: boolean; structuredContent: { status: number; code: string } };
    };
    expect(zdrSearchJson.result.isError).toBe(true);
    expect(zdrSearchJson.result.structuredContent).toMatchObject({
      status: 422,
      code: 'zdr_unavailable',
    });
    expect(seenRequests).toHaveLength(0);

    // 4. :online on /v1/chat/completions uses BYOK Tavily/OpenAlex when NOT :zdr, and NEVER uses them on :zdr
    const onlineChatRes = await app.request(
      'https://api.wireseal.dev/v1/chat/completions',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${rawKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: 'openai/gpt-oss-120b:online',
          messages: [{ role: 'user', content: 'Explain Wireseal Merkle receipts' }],
        }),
      },
      env,
    );
    expect(onlineChatRes.status).toBe(200);
    expect(seenRequests.some((r) => r.url === 'https://api.tavily.com/search')).toBe(true);
    expect(seenRequests.some((r) => r.url.startsWith('https://api.openalex.org/works'))).toBe(true);

    // With :zdr + explicit allow-online header, Tavily and OpenAlex MUST STILL NOT be called
    seenRequests.length = 0;
    const zdrOnlineRes = await app.request(
      'https://api.wireseal.dev/v1/chat/completions',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${rawKey}`,
          'Content-Type': 'application/json',
          'X-Wireseal-Allow-Online-With-Zdr': 'true',
        },
        body: JSON.stringify({
          model: 'openai/gpt-oss-120b:zdr:online',
          messages: [{ role: 'user', content: 'Explain Wireseal Merkle receipts' }],
        }),
      },
      env,
    );
    expect(zdrOnlineRes.status).toBe(200);
    expect(seenRequests.some((r) => r.url === 'https://api.tavily.com/search')).toBe(false);
    expect(seenRequests.some((r) => r.url.startsWith('https://api.openalex.org/works'))).toBe(false);
  });

  it('routes GPT-OSS 120B/20B across Groq and Vaaya pools while failing closed 422 on :zdr without Workers AI, and routes Munito /systemone EU ZDR decisions', async () => {
    const kv = new MockKVNamespace();
    const rawKey = 'wsl_live_0000_0000_0000_0014';
    await seedApiKeyInKv(kv, rawKey, { userId: 'user_gpt_oss_munito' });
    const { privateKeyPkcs8Base64, keyId } = await createTestSigningEnv();

    const calls: Array<{ url: string; body: Record<string, unknown> }> = [];
    const fetchMock = vi.fn<typeof globalThis.fetch>(async (input, init) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {};
      calls.push({ url, body });

      if (url === 'https://api.munito.ai/inference/systemone') {
        return new Response(
          JSON.stringify({
            model: 'perplexity-ai/pplx-decider-v1.3',
            answers: { retry: { type: 'noul', noul: 0.94 } },
            usage: { input_tokens: 42, output_tokens: 0 },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json', 'x-request-id': 'munito-dec-1' } },
        );
      }

      return new Response(
        JSON.stringify({
          id: 'chatcmpl_multi',
          object: 'chat.completion',
          created: 1_767_000_000,
          model: String(body.model ?? 'openai/gpt-oss-120b'),
          choices: [{ index: 0, message: { role: 'assistant', content: 'ok' }, finish_reason: 'stop' }],
          usage: { prompt_tokens: 10, completion_tokens: 4, total_tokens: 14 },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    });

    const app = createGatewayApp({
      now: () => 1_767_000_000_000,
      fetchImpl: fetchMock,
      resolveUserCredentials: async () => [
        { provider: 'groq', keyLabel: 'primary', apiKey: 'groq_test_0001', quotaSource: 'byok' },
        { provider: 'vaaya', keyLabel: 'primary', apiKey: 'vaaya_test_0001', quotaSource: 'byok' },
        { provider: 'munito', keyLabel: 'primary', apiKey: 'munito_test_0001', quotaSource: 'byok' },
      ],
    });
    const env = createBaseTestEnv({
      GATEWAY_KV: kv,
      WIRESEAL_ED25519_PRIVATE_KEY: privateKeyPkcs8Base64,
      WIRESEAL_ED25519_KEY_ID: keyId,
    });

    // 1. GPT-OSS 120B routes to Groq and Vaaya on standard requests
    const groq120 = await app.request(
      'https://api.wireseal.dev/v1/chat/completions',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${rawKey}`,
          'Content-Type': 'application/json',
          'X-Wireseal-Provider': 'groq',
        },
        body: JSON.stringify({
          model: 'openai/gpt-oss-120b',
          messages: [{ role: 'user', content: 'ping groq' }],
        }),
      },
      env,
    );
    expect(groq120.status).toBe(200);
    expect(groq120.headers.get(WIRESEAL_HEADERS.UPSTREAM_PROVIDER)).toBe('groq');
    expect(calls.at(-1)?.url).toBe('https://api.groq.com/openai/v1/chat/completions');
    expect(calls.at(-1)?.body.model).toBe('openai/gpt-oss-120b');

    const vaaya20 = await app.request(
      'https://api.wireseal.dev/v1/chat/completions',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${rawKey}`,
          'Content-Type': 'application/json',
          'X-Wireseal-Provider': 'vaaya',
        },
        body: JSON.stringify({
          model: 'openai/gpt-oss-20b',
          messages: [{ role: 'user', content: 'ping vaaya' }],
        }),
      },
      env,
    );
    expect(vaaya20.status).toBe(200);
    expect(vaaya20.headers.get(WIRESEAL_HEADERS.UPSTREAM_PROVIDER)).toBe('vaaya');
    expect(calls.at(-1)?.url).toBe('https://vaaya.ai/api/llm/v1/chat/completions');
    expect(calls.at(-1)?.body.model).toBe('openai/gpt-oss-20b:free');

    // 2. Without Cloudflare Workers AI connected, :zdr on GPT-OSS MUST fail closed (HTTP 422)
    const gptOssZdrFail = await app.request(
      'https://api.wireseal.dev/v1/chat/completions',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${rawKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: 'openai/gpt-oss-120b:zdr',
          messages: [{ role: 'user', content: 'strict zdr' }],
        }),
      },
      env,
    );
    expect(gptOssZdrFail.status).toBe(422);

    // 3. Perplexity Decider V1.3 :zdr routes strictly to Munito /systemone (normalizes predicate->noul, strips store/background/overflow)
    const munitoDecision = await app.request(
      'https://api.wireseal.dev/v1/decisions',
      {
        method: 'POST',
        headers: { Authorization: `Bearer ${rawKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: 'perplexity/pplx-decider-v1.3:free:zdr',
          state: 'Payment failed.',
          store: true,
          background: true,
          overflow: true,
          questions: {
            retry: { type: 'predicate', instructions: 'Did payment fail?' },
          },
        }),
      },
      env,
    );
    expect(munitoDecision.status).toBe(200);
    expect(munitoDecision.headers.get(WIRESEAL_HEADERS.UPSTREAM_PROVIDER)).toBe('munito');
    expect(munitoDecision.headers.get(WIRESEAL_HEADERS.ZDR_ENFORCED)).toBe('true');
    const decCall = calls.at(-1)!;
    expect(decCall.url).toBe('https://api.munito.ai/inference/systemone');
    expect(decCall.body.model).toBe('perplexity-ai/pplx-decider-v1.3');
    expect((decCall.body.questions as Record<string, { type: string }>).retry?.type).toBe('noul');
    expect(decCall.body).not.toHaveProperty('store');
    expect(decCall.body).not.toHaveProperty('background');
    expect(decCall.body).not.toHaveProperty('overflow');
  });
});
