// SPDX-License-Identifier: Apache-2.0
import { describe, expect, it, vi } from 'vitest';
import {
  buildWiresealModelId,
  createWiresealClient,
  DEFAULT_WIRESEAL_BASE_URL,
  parseWiresealHeaders,
  sha256Hex,
  Wireseal,
  WiresealError,
  WiresealStream,
  WIRESEAL_SDK_HEADERS,
} from '../index.js';
import { createWireseal } from '../ai-sdk.js';

function createSseResponse(chunks: readonly string[], headers: Record<string, string> = {}): Response {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(encoder.encode(chunk));
      }
      controller.close();
    },
  });
  return new Response(stream, {
    status: 200,
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      ...headers,
    },
  });
}

describe('buildWiresealModelId', () => {
  it('appends all 8 composable modifiers in canonical order', () => {
    const slug = buildWiresealModelId('openai/gpt-6.2-sol', {
      cache: true,
      online: true,
      compact: true,
      redact: true,
      neverStop: true,
      fallback: true,
      fast: true,
      zdr: true,
    });
    expect(slug).toBe(
      'openai/gpt-6.2-sol:zdr:fast:fallback:never-stop:redact:compact:online:cache',
    );
  });

  it('always preserves upstream :free suffixes', () => {
    expect(
      buildWiresealModelId('z-ai/glm-5.3:free', {
        zdr: true,
        compact: true,
        cache: true,
      }),
    ).toBe('z-ai/glm-5.3:free:zdr:compact:cache');
  });

  it('deduplicates existing trailing modifiers and supports explicit false removal', () => {
    expect(
      buildWiresealModelId('google/gemini-helium:ZDR:Online', {
        zdr: true,
        online: false,
        redact: true,
      }),
    ).toBe('google/gemini-helium:zdr:redact');
  });

  it('returns trimmed model unchanged when no modifiers are provided', () => {
    expect(buildWiresealModelId('  wireseal/auto  ')).toBe('wireseal/auto');
    expect(buildWiresealModelId('   ')).toBe('');
  });
});

describe('parseWiresealHeaders', () => {
  it('parses all V5.0 response headers from a Fetch Headers instance', () => {
    const headers = new Headers({
      'X-Wireseal-Receipt-Id': 'rcpt_abc123def4567890',
      'X-Wireseal-Signature': 'ed25519_sig_xyz',
      'X-Wireseal-Model-Requested': 'openai/gpt-6.2-sol:zdr:redact:online:cache',
      'X-Wireseal-Model-Served': 'openai/gpt-6.2-sol',
      'X-Wireseal-Upstream-Provider': 'openrouter',
      'X-Wireseal-Upstream-Request-Id': 'req_987',
      'X-Wireseal-Proof-Tier': 'T2-Proven',
      'X-Wireseal-Quota-Source': 'byok',
      'X-Wireseal-Never-Stop-Active': 'true',
      'X-Wireseal-Zdr-Enforced': 'true',
      'X-Wireseal-Cache': 'HIT',
      'X-Wireseal-Cache-Read-Tokens': '2048',
      'X-Wireseal-Redacted-Count': '4',
      'X-Wireseal-Redact-Mode': 'one-way',
      'X-Wireseal-Compacted-Chars': '3200',
      'X-Wireseal-Compacted-Ratio': '0.45',
      'X-Wireseal-Web-Search': 'active',
      'X-Wireseal-Web-Sources': '3',
      'X-Wireseal-Structured-Output': 'native',
      'X-Wireseal-Failover-Count': '1',
      'X-Wireseal-Failover-Reason': 'upstream_429_rate_limited',
      'X-Wireseal-Attempted-Providers': 'groq, openrouter',
      'X-Wireseal-Route-Tier': 'frontier',
      'X-Wireseal-Route-Reason': 'complex-reasoning',
      'X-Wireseal-Queued-Ms': '125',
      'X-Wireseal-Tool-Safety': 'schema-valid',
      'X-Wireseal-Silent-Swap': 'false',
      'X-Wireseal-Receipt-Persisted': 'true',
      'X-Wireseal-Mapped-From': 'wireseal/auto',
    });

    const meta = parseWiresealHeaders(headers);
    expect(meta).toEqual({
      receiptId: 'rcpt_abc123def4567890',
      signature: 'ed25519_sig_xyz',
      servedModel: 'openai/gpt-6.2-sol',
      servedProvider: 'openrouter',
      neverStopActive: true,
      zdrEnforced: true,
      cacheStatus: 'HIT',
      cacheReadTokens: 2048,
      redactedCount: 4,
      compactedChars: 3200,
      compactedRatio: 0.45,
      webSearchActive: true,
      webSources: 3,
      webSourceUrls: [],
      structuredOutput: 'native',
      requestedModel: 'openai/gpt-6.2-sol:zdr:redact:online:cache',
      upstreamRequestId: 'req_987',
      proofTier: 'T2-Proven',
      quotaSource: 'byok',
      failoverCount: 1,
      failoverReason: 'upstream_429_rate_limited',
      attemptedProviders: ['groq', 'openrouter'],
      routeTier: 'frontier',
      routeReason: 'complex-reasoning',
      queuedMs: 125,
      toolSafety: 'schema-valid',
      silentSwap: false,
      receiptPersisted: true,
      mappedFrom: 'wireseal/auto',
      redactMode: 'one-way',
    });
  });

  it('supports plain objects, CSV web sources, percentage ratios, and empty headers', () => {
    const meta = parseWiresealHeaders({
      'x-wireseal-compacted-ratio': '35%',
      'x-wireseal-web-search': 'true',
      'x-wireseal-web-sources': 'https://a.test, https://b.test',
      'x-wireseal-upstream-request-id': 'none',
    });
    expect(meta.compactedRatio).toBeCloseTo(0.35);
    expect(meta.webSearchActive).toBe(true);
    expect(meta.webSources).toBe(2);
    expect(meta.webSourceUrls).toEqual(['https://a.test', 'https://b.test']);
    expect(meta.upstreamRequestId).toBeNull();
    expect(meta.redactedCount).toBe(0);
    expect(meta.compactedChars).toBe(0);
    expect(meta.neverStopActive).toBe(false);
    expect(meta.zdrEnforced).toBe(false);
  });
});

describe('Wireseal client', () => {
  it('sends sync chat completion with merged modifiers, provider routing, and headers', async () => {
    const mockFetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          id: 'chatcmpl_1',
          object: 'chat.completion',
          created: 1700000000,
          model: 'openai/gpt-6.2-sol',
          choices: [
            {
              index: 0,
              message: { role: 'assistant', content: 'Verified response' },
              finish_reason: 'stop',
            },
          ],
        }),
        {
          status: 200,
          headers: {
            'Content-Type': 'application/json',
            'X-Wireseal-Receipt-Id': 'rcpt_sync123456789012',
            'X-Wireseal-Signature': 'sig_sync_abc',
            'X-Wireseal-Model-Served': 'openai/gpt-6.2-sol',
            'X-Wireseal-Upstream-Provider': 'groq',
            'X-Wireseal-Zdr-Enforced': 'true',
            'X-Wireseal-Redacted-Count': '2',
            'X-Wireseal-Cache': 'hit',
            'X-Wireseal-Cache-Read-Tokens': '512',
          },
        },
      ),
    );

    const client = createWiresealClient({
      apiKey: 'wsl_live_test_key',
      defaultModifiers: { redact: true, cache: true },
      defaultProviderRouting: {
        order: ['groq', 'google-ai-studio'],
        ignore: ['aihorde'],
        sort: 'latency',
        allow_fallbacks: true,
      },
      sessionId: 'sess_42',
      fetch: mockFetch,
    });

    expect(client).toBeInstanceOf(Wireseal);
    expect(client.baseUrl).toBe(DEFAULT_WIRESEAL_BASE_URL);

    const result = await client.chat.completions.create({
      model: 'openai/gpt-6.2-sol',
      messages: [{ role: 'user', content: 'Hello' }],
      modifiers: { zdr: true, online: true },
      provider: { only: ['groq', 'openrouter'], sort: 'zdr' },
      temperature: 0.2,
    });

    expect(mockFetch).toHaveBeenCalledTimes(1);
    const [url, init] = mockFetch.mock.calls[0]!;
    expect(url).toBe('https://api.wireseal.dev/v1/chat/completions');
    expect(init?.method).toBe('POST');

    const sentHeaders = new Headers(init?.headers);
    expect(sentHeaders.get('Authorization')).toBe('Bearer wsl_live_test_key');
    expect(sentHeaders.get(WIRESEAL_SDK_HEADERS.SESSION_ID)).toBe('sess_42');
    expect(sentHeaders.get(WIRESEAL_SDK_HEADERS.ZDR_ONLY)).toBe('true');
    expect(sentHeaders.get(WIRESEAL_SDK_HEADERS.REDACT)).toBe('true');
    expect(sentHeaders.get(WIRESEAL_SDK_HEADERS.ONLINE)).toBe('true');
    expect(sentHeaders.get(WIRESEAL_SDK_HEADERS.CACHE)).toBe('true');
    expect(sentHeaders.get(WIRESEAL_SDK_HEADERS.PROVIDER_ORDER)).toBe('groq,google-ai-studio');
    expect(sentHeaders.get(WIRESEAL_SDK_HEADERS.PROVIDER_IGNORE)).toBe('aihorde');
    expect(sentHeaders.get(WIRESEAL_SDK_HEADERS.PROVIDER_ONLY)).toBe('groq,openrouter');
    expect(sentHeaders.get(WIRESEAL_SDK_HEADERS.SORT)).toBe('zdr');
    expect(sentHeaders.get(WIRESEAL_SDK_HEADERS.ALLOW_FALLBACK)).toBe('true');

    const sentBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
    expect(sentBody.model).toBe('openai/gpt-6.2-sol:zdr:redact:online:cache');
    expect(sentBody.temperature).toBe(0.2);
    expect(sentBody.provider).toEqual({
      order: ['groq', 'google-ai-studio'],
      ignore: ['aihorde'],
      only: ['groq', 'openrouter'],
      sort: 'zdr',
      allow_fallbacks: true,
    });
    expect(sentBody).not.toHaveProperty('modifiers');
    expect(sentBody).not.toHaveProperty('sessionId');

    expect(result.status).toBe(200);
    expect(result.data.choices[0]?.message.content).toBe('Verified response');
    expect(result.meta.receiptId).toBe('rcpt_sync123456789012');
    expect(result.meta.signature).toBe('sig_sync_abc');
    expect(result.meta.servedProvider).toBe('groq');
    expect(result.meta.zdrEnforced).toBe(true);
    expect(result.meta.redactedCount).toBe(2);
    expect(result.meta.cacheStatus).toBe('hit');
    expect(result.meta.cacheReadTokens).toBe(512);
  });

  it('streams SSE chunks across arbitrary chunk splits and captures wireseal-receipt trailer', async () => {
    const sseFragments = [
      'data: {"id":"chatcmpl_s1","object":"chat.completion.chunk","created":1700000001,"model":"wireseal/auto","choices":[{"index":0,"delta":{"content":"Hel"},"finish_reason":null}]}\r\n\r\n',
      'data: {"id":"chatcmpl_s1","object":"chat.completion.chunk","created":1700000001,"model":"wireseal/auto","choices":[{"index":0,"delta":{"content":"lo!"},"fini',
      'sh_reason":"stop"}]}\n\n: wireseal-receipt {"id":"rcpt_stream1234567890","kid":"k1","sig":"sig_stream_final","sha256":"abcd","toolCallSafety":"no-tools"}\n\ndata: [DONE]\n\n',
    ];

    const mockFetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(
      createSseResponse(sseFragments, {
        'X-Wireseal-Receipt-Id': 'rcpt_stream1234567890',
        'X-Wireseal-Model-Served': 'deepseek/deepseek-v3',
        'X-Wireseal-Upstream-Provider': 'openrouter',
        'X-Wireseal-Never-Stop-Active': 'true',
      }),
    );

    const client = createWiresealClient({ apiKey: 'wsl_live_stream', fetch: mockFetch });
    const stream = await client.chat.completions.create({
      model: 'wireseal/auto',
      messages: [{ role: 'user', content: 'Say hello' }],
      modifiers: { neverStop: true },
      stream: true,
    });

    expect(stream).toBeInstanceOf(WiresealStream);
    expect(stream.meta.receiptId).toBe('rcpt_stream1234567890');
    expect(stream.meta.signature).toBeNull();
    expect(stream.meta.neverStopActive).toBe(true);

    let text = '';
    const chunks = [];
    for await (const chunk of stream) {
      chunks.push(chunk);
      text += chunk.choices[0]?.delta.content ?? '';
    }

    expect(chunks).toHaveLength(2);
    expect(text).toBe('Hello!');
    expect(stream.meta.signature).toBe('sig_stream_final');
    expect(stream.receiptTrailer?.sig).toBe('sig_stream_final');
    expect(stream.meta.toolSafety).toBe('no-tools');

    const finalMeta = await stream.finalMeta;
    expect(finalMeta.signature).toBe('sig_stream_final');
    expect(finalMeta.servedModel).toBe('deepseek/deepseek-v3');
  });

  it('supports responses.create, decisions.create, embeddings.create, models.list, and receipts.get', async () => {
    const mockFetch = vi.fn<typeof globalThis.fetch>().mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith('/responses')) {
        return new Response(
          JSON.stringify({ id: 'resp_1', object: 'response', model: 'openai/gpt-6.2-sol', output_text: 'ok' }),
          { status: 200, headers: { 'X-Wireseal-Receipt-Id': 'rcpt_resp123456789012' } },
        );
      }
      if (url.endsWith('/decisions')) {
        return new Response(
          JSON.stringify({ model: 'wireseal/decision', answers: { approve: true } }),
          { status: 200, headers: { 'X-Wireseal-Receipt-Id': 'rcpt_dec1234567890123', 'X-Wireseal-Structured-Output': 'native' } },
        );
      }
      if (url.endsWith('/embeddings')) {
        return new Response(
          JSON.stringify({ object: 'list', model: 'wireseal/embed', data: [{ object: 'embedding', index: 0, embedding: [0.1, 0.2] }] }),
          { status: 200, headers: { 'X-Wireseal-Receipt-Id': 'rcpt_emb1234567890123' } },
        );
      }
      if (url.includes('/models?modality=decision')) {
        return new Response(
          JSON.stringify({ object: 'list', data: [{ id: 'wireseal/decision', object: 'model' }] }),
          { status: 200 },
        );
      }
      if (url.endsWith('/receipts/rcpt_abc1234567890123')) {
        return new Response(
          JSON.stringify({ version: '1', receiptId: 'rcpt_abc1234567890123', signature: 'sig_1' }),
          { status: 200 },
        );
      }
      return new Response('not found', { status: 404 });
    });

    const client = createWiresealClient({
      apiKey: 'wsl_live_all',
      baseUrl: 'https://api.wireseal.dev/v1/',
      fetch: mockFetch,
    });

    const resp = await client.responses.create({
      model: 'openai/gpt-6.2-sol',
      input: 'Ping',
      modifiers: { compact: true },
    });
    expect(resp.data.output_text).toBe('ok');
    expect(resp.meta.receiptId).toBe('rcpt_resp123456789012');

    const dec = await client.decisions.create({
      model: 'wireseal/decision',
      input: 'Invoice total is $42 and receipt matches.',
      questions: { approve: { type: 'boolean', description: 'Should approve?' } },
    });
    expect(dec.data.answers).toEqual({ approve: true });
    expect(dec.meta.structuredOutput).toBe('native');

    const emb = await client.embeddings.create({
      model: 'wireseal/embed',
      input: 'Wireseal cryptographic receipts',
    });
    expect(emb.data.data[0]?.embedding).toEqual([0.1, 0.2]);

    const models = await client.models.list({ modality: 'decision' });
    expect(models.data.data[0]?.id).toBe('wireseal/decision');

    const rcpt = await client.receipts.get('rcpt_abc1234567890123');
    expect(rcpt.data.signature).toBe('sig_1');
  });

  it('throws typed WiresealError on HTTP errors with retryAfterSeconds and metadata', async () => {
    const mockFetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          error: {
            message: 'Rate limit exceeded',
            type: 'rate_limit_error',
            code: 'rate_limited',
          },
        }),
        {
          status: 429,
          headers: {
            'Content-Type': 'application/json',
            'Retry-After': '15',
            'X-Wireseal-Failover-Count': '2',
          },
        },
      ),
    );

    const client = createWiresealClient({ apiKey: 'wsl_live_err', fetch: mockFetch });
    await expect(
      client.chat.completions.create({
        model: 'wireseal/auto',
        messages: [{ role: 'user', content: 'hi' }],
      }),
    ).rejects.toMatchObject({
      name: 'WiresealError',
      status: 429,
      code: 'rate_limited',
      type: 'rate_limit_error',
      retryAfterSeconds: 15,
      message: 'Rate limit exceeded',
    });

    try {
      await client.chat.completions.create({
        model: 'wireseal/auto',
        messages: [{ role: 'user', content: 'hi' }],
      });
    } catch (err) {
      expect(err).toBeInstanceOf(WiresealError);
      expect((err as WiresealError).meta.failoverCount).toBe(2);
    }
  });

  it('computes WebCrypto sha256Hex cleanly for strings and Uint8Array', async () => {
    // NIST FIPS 180-4 SHA-256 test vector for "abc"
    const abcDigest = await sha256Hex('abc');
    expect(abcDigest).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');

    const bytesDigest = await sha256Hex(new TextEncoder().encode('abc'));
    expect(bytesDigest).toBe(abcDigest);
  });

  it('supports streaming responses.create, stream.toArray(), and rejects empty receiptId', async () => {
    const sseFragments = [
      'data: {"type":"response.output_text.delta","delta":"ok"}\n\n',
      ': wireseal-receipt {"id":"rcpt_respstream12345","sig":"sig_resp_stream"}\n\n',
      'data: [DONE]\n\n',
    ];
    const mockFetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(
      createSseResponse(sseFragments, {
        'X-Wireseal-Receipt-Id': 'rcpt_respstream12345',
      }),
    );
    const client = createWiresealClient({ apiKey: 'wsl_live_resp', fetch: mockFetch });
    const stream = await client.responses.create({
      model: 'openai/gpt-6.2-sol',
      input: 'hello',
      stream: true,
    });
    const { chunks, meta } = await stream.toArray();
    expect(chunks).toHaveLength(1);
    expect(chunks[0]?.delta).toBe('ok');
    expect(meta.signature).toBe('sig_resp_stream');

    await expect(client.receipts.get('   ')).rejects.toThrow('receiptId must be a non-empty string');
  });
});

describe('Vercel AI SDK wrapper (@wireseal/sdk/ai-sdk)', () => {
  it('injects all Wireseal headers, supports spread config, and captures lastMeta', async () => {
    const mockFetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(
      new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: {
          'X-Wireseal-Receipt-Id': 'rcpt_aisdk12345678901',
          'X-Wireseal-Signature': 'sig_aisdk',
          'X-Wireseal-Model-Served': 'google/gemini-helium',
          'X-Wireseal-Upstream-Provider': 'google-ai-studio',
          'X-Wireseal-Never-Stop-Active': 'true',
          'X-Wireseal-Redacted-Count': '3',
          'X-Wireseal-Compacted-Chars': '1500',
          'X-Wireseal-Compacted-Ratio': '0.5',
          'X-Wireseal-Web-Search': 'active',
          'X-Wireseal-Web-Sources': '2',
          'X-Wireseal-Cache': 'HIT',
        },
      }),
    );

    const onMeta = vi.fn();
    const ws = createWireseal({
      apiKey: 'wsl_live_aisdk',
      baseURL: 'https://api.wireseal.dev/v1/',
      defaultModifiers: {
        zdr: true,
        redact: true,
        compact: true,
        online: true,
        cache: true,
        neverStop: true,
      },
      defaultProviderRouting: {
        order: ['google-ai-studio', 'groq'],
        ignore: ['aihorde'],
        only: ['google-ai-studio', 'groq'],
        sort: 'throughput',
        allow_fallbacks: false,
      },
      sessionId: 'ai_sdk_session_99',
      fetch: mockFetch,
      onMeta,
    });

    // Drop-in spread into createOpenAICompatible({ name: 'wireseal', ...ws })
    const openAiCompatibleOpts = { name: 'wireseal', ...ws };
    expect(Object.keys(openAiCompatibleOpts).sort()).toEqual([
      'apiKey',
      'baseURL',
      'fetch',
      'headers',
      'name',
    ]);
    expect(openAiCompatibleOpts.baseURL).toBe('https://api.wireseal.dev/v1');
    expect(openAiCompatibleOpts.apiKey).toBe('wsl_live_aisdk');
    expect(ws.lastMeta).toBeNull();

    // Invoke wrapped fetch with a per-call override on one header
    await openAiCompatibleOpts.fetch('https://api.wireseal.dev/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Wireseal-Redact': 'false',
      },
      body: JSON.stringify({ model: ws.model('wireseal/auto'), messages: [] }),
    });

    expect(mockFetch).toHaveBeenCalledTimes(1);
    const [, init] = mockFetch.mock.calls[0]!;
    const reqHeaders = new Headers(init?.headers);

    expect(reqHeaders.get('Authorization')).toBe('Bearer wsl_live_aisdk');
    // Explicit per-call header preserved
    expect(reqHeaders.get('X-Wireseal-Redact')).toBe('false');
    // Defaults injected automatically
    expect(reqHeaders.get('X-Wireseal-Compact')).toBe('true');
    expect(reqHeaders.get('X-Wireseal-Online')).toBe('true');
    expect(reqHeaders.get('X-Wireseal-Cache')).toBe('true');
    expect(reqHeaders.get('X-Wireseal-Never-Stop')).toBe('true');
    expect(reqHeaders.get('X-Wireseal-Zdr-Only')).toBe('true');
    expect(reqHeaders.get('X-Wireseal-Session-Id')).toBe('ai_sdk_session_99');
    expect(reqHeaders.get('X-Wireseal-Provider-Order')).toBe('google-ai-studio,groq');
    expect(reqHeaders.get('X-Wireseal-Provider-Ignore')).toBe('aihorde');
    expect(reqHeaders.get('X-Wireseal-Provider-Only')).toBe('google-ai-studio,groq');
    expect(reqHeaders.get('X-Wireseal-Sort')).toBe('throughput');
    expect(reqHeaders.get('X-Wireseal-Allow-Fallback')).toBe('false');

    expect(ws.lastMeta).not.toBeNull();
    expect(ws.lastMeta?.receiptId).toBe('rcpt_aisdk12345678901');
    expect(ws.lastMeta?.servedProvider).toBe('google-ai-studio');
    expect(ws.lastMeta?.redactedCount).toBe(3);
    expect(ws.lastMeta?.compactedChars).toBe(1500);
    expect(ws.lastMeta?.compactedRatio).toBe(0.5);
    expect(ws.lastMeta?.webSearchActive).toBe(true);
    expect(ws.lastMeta?.webSources).toBe(2);
    expect(ws.getLastMeta()?.cacheStatus).toBe('HIT');
    expect(onMeta).toHaveBeenCalledTimes(1);

    ws.resetLastMeta();
    expect(ws.lastMeta).toBeNull();
  });

  it('preserves headers from a Request input object and falls back to fast->latency sort', async () => {
    const mockFetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(
      new Response('{}', {
        status: 200,
        headers: { 'X-Wireseal-Receipt-Id': 'rcpt_reqobj123456789' },
      }),
    );
    const ws = createWireseal({
      apiKey: 'wsl_live_reqobj',
      defaultModifiers: { fast: true, fallback: true },
      fetch: mockFetch,
    });

    const req = new Request('https://api.wireseal.dev/v1/chat/completions', {
      method: 'POST',
      headers: { 'X-Custom-Trace': 'trace_1' },
    });
    await ws.fetch(req);

    const [, init] = mockFetch.mock.calls[0]!;
    const reqHeaders = new Headers(init?.headers);
    expect(reqHeaders.get('X-Custom-Trace')).toBe('trace_1');
    expect(reqHeaders.get('X-Wireseal-Sort')).toBe('latency');
    expect(reqHeaders.get('X-Wireseal-Allow-Fallback')).toBe('true');
    expect(ws.lastMeta?.receiptId).toBe('rcpt_reqobj123456789');
  });
});
