// SPDX-License-Identifier: Apache-2.0
import { describe, expect, expectTypeOf, it, vi } from 'vitest';
import {
  buildWiresealModelId,
  buildWiresealRequestHeaders,
  mergeProviderRouting,
  canonicalizeReceiptPayload,
  createWiresealClient,
  DEFAULT_WIRESEAL_BASE_URL,
  parseWiresealHeaders,
  sha256Hex,
  verifyReceiptSignature,
  Wireseal,
  WiresealError,
  WiresealStream,
  WIRESEAL_SDK_HEADERS,
  type WiresealJwks,
  type WiresealReceipt,
  parseWiresealErrorContext,
  type WiresealExhaustedProviderInfo,
  type WiresealModelRoute,
} from '../index.js';
import {
  createWireseal,
  WIRESEAL_AI_SDK_DEPRECATION_NOTICE,
  WIRESEAL_CLIENT_REQUEST_ID_HEADER,
} from '../ai-sdk.js';

describe('explicit provider allowlists', () => {
  it.each([[], [' '], ['groq,openrouter']].map(only => ({ only })))(
    'rejects invalid overrides before building an unrestricted request (%#)', (providerRouting) => {
      expect(() => buildWiresealRequestHeaders({ providerRouting })).toThrow(/only/);
      expect(() => mergeProviderRouting({ only: ['vaaya'] }, providerRouting)).toThrow(/only/);
    },
  );

  it('distinguishes an omitted provider allowlist from a nonempty one', () => {
    expect(buildWiresealRequestHeaders({ providerRouting: { order: [] } })).toEqual({});
    const options = { providerRouting: { only: [' groq ', 'openrouter'] } };
    expect(buildWiresealRequestHeaders(options)['X-Wireseal-Provider-Only']).toBe('groq,openrouter');
  });
});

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
      'X-Wireseal-Compat-Fallback': 'tool_arguments',
      'X-Wireseal-Failover-Count': '1',
      'X-Wireseal-Failover-Reason': 'upstream_429_rate_limited',
      'X-Wireseal-Attempted-Providers': 'groq, openrouter',
      'X-Wireseal-Route-Tier': 'frontier',
      'X-Wireseal-Route-Reason': 'complex-reasoning',
      'X-Wireseal-Queued-Ms': '125',
      'X-Wireseal-Tool-Safety': 'schema-valid',
      'X-Wireseal-Silent-Swap': 'false',
      'X-Wireseal-Receipt-Persisted': 'true',
      'X-Wireseal-Receipt-Persistence': 'confirmed',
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
      webCitations: [],
      structuredOutput: 'native',
      compatFallback: 'tool_arguments',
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
      receiptPersistence: 'confirmed',
      mappedFrom: 'wireseal/auto',
      redactMode: 'one-way',
    });
  });

  it('preserves multiple compatibility fallbacks and treats missing or blank values as null', () => {
    const header = 'X-Wireseal-Compat-Fallback';
    expect(WIRESEAL_SDK_HEADERS.COMPAT_FALLBACK).toBe(header);
    expect(parseWiresealHeaders({
      'x-WIRESEAL-compat-Fallback': '  json_schema, tool_arguments  ',
    }).compatFallback).toBe('json_schema, tool_arguments');
    expect(parseWiresealHeaders([[header, '  ']]).compatFallback).toBeNull();
    expect(parseWiresealHeaders({}).compatFallback).toBeNull();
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
    expect(meta.webCitations).toEqual([]);
    expect(meta.upstreamRequestId).toBeNull();
    expect(meta.redactedCount).toBe(0);
    expect(meta.compactedChars).toBe(0);
    expect(meta.neverStopActive).toBe(false);
    expect(meta.zdrEnforced).toBe(false);
  });

  it('decodes base64url X-Wireseal-Web-Citations into webCitations and safe webSourceUrls', () => {
    const encodeB64Url = (value: unknown): string =>
      bytesToBase64Url(new TextEncoder().encode(JSON.stringify(value)));

    const snippet1 =
      'Ed25519 receipts provide cryptographic non-repudiation for every Wireseal inference call.';
    const encoded = encodeB64Url([
      { t: 'Wireseal Docs — Ed25519', u: 'https://www.wireseal.dev/docs', s: snippet1 },
      {
        t: 'C2SP Transparency',
        u: 'http://c2sp.org/tlog-tiles',
        s: 'Sunlight-compatible Merkle transparency log tiles.',
        source: 'c2sp-spec',
      },
      // Unsafe URLs must be filtered out
      { t: 'XSS', u: 'javascript:alert(1)', s: 'duckduckgo' },
      { t: 'Data URI', u: 'data:text/html,<h1>x</h1>', s: 'duckduckgo' },
      { t: 'Missing URL', u: '', s: 'duckduckgo' },
    ]);

    const meta = parseWiresealHeaders(
      new Headers({
        'X-Wireseal-Web-Search': 'active',
        'X-Wireseal-Web-Sources': '2',
        'X-Wireseal-Web-Citations': encoded,
      }),
    );

    expect(WIRESEAL_SDK_HEADERS.WEB_CITATIONS).toBe('X-Wireseal-Web-Citations');
    expect(meta.webSearchActive).toBe(true);
    expect(meta.webSources).toBe(2);
    expect(meta.webCitations).toEqual([
      {
        title: 'Wireseal Docs — Ed25519',
        url: 'https://www.wireseal.dev/docs',
        snippet: snippet1,
        source: 'wireseal.dev',
      },
      {
        title: 'C2SP Transparency',
        url: 'http://c2sp.org/tlog-tiles',
        snippet: 'Sunlight-compatible Merkle transparency log tiles.',
        source: 'c2sp-spec',
      },
    ]);
    expect(meta.webSourceUrls).toEqual([
      'https://www.wireseal.dev/docs',
      'http://c2sp.org/tlog-tiles',
    ]);

    // Backward-compatible merge when X-Wireseal-Web-Sources also carries CSV URLs
    const merged = parseWiresealHeaders({
      'X-Wireseal-Web-Sources': 'https://legacy.example/a, https://www.wireseal.dev/docs',
      'X-Wireseal-Web-Citations': encoded,
    });
    expect(merged.webSourceUrls).toEqual([
      'https://legacy.example/a',
      'https://www.wireseal.dev/docs',
      'http://c2sp.org/tlog-tiles',
    ]);
  });

  it('handles malformed X-Wireseal-Web-Citations headers resiliently without throwing', () => {
    const cases = [
      '!!!not-valid-base64url!!!',
      bytesToBase64Url(new TextEncoder().encode('{not json')),
      bytesToBase64Url(new TextEncoder().encode('{"not":"an-array"}')),
      bytesToBase64Url(new TextEncoder().encode('[null, 42, "str", {"t":"no-url"}]')),
      '',
    ];

    for (const bad of cases) {
      const meta = parseWiresealHeaders({
        'X-Wireseal-Web-Sources': '1',
        'X-Wireseal-Web-Citations': bad,
      });
      expect(meta.webCitations).toEqual([]);
      expect(meta.webSourceUrls).toEqual([]);
      expect(meta.webSources).toBe(1);
    }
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
            'X-Wireseal-Compat-Fallback': 'json_schema',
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
    expect(result.meta.compatFallback).toBe('json_schema');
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
        'X-Wireseal-Compat-Fallback': 'tool_arguments',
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
    expect(stream.meta.compatFallback).toBe('tool_arguments');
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
            'X-Wireseal-Compat-Fallback': 'json_schema',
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
      meta: { compatFallback: 'json_schema' },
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

  it('raises typed WiresealError protocol error when a streaming request receives 200 application/json bare JSON instead of SSE (Astra Gap 10)', async () => {
    const bareCompletion = {
      id: 'chatcmpl_bare_1',
      object: 'chat.completion',
      created: 1700000000,
      model: 'openai/gpt-6.2-sol',
      choices: [{ index: 0, message: { role: 'assistant', content: 'Non-SSE JSON' }, finish_reason: 'stop' }],
    };

    const mockFetch = vi.fn<typeof globalThis.fetch>().mockImplementation(async () =>
      new Response(JSON.stringify(bareCompletion), {
        status: 200,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'X-Wireseal-Receipt-Id': 'rcpt_bare_json_1',
          'X-Wireseal-Receipt-Persistence': 'confirmed',
        },
      }),
    );

    const client = createWiresealClient({ apiKey: 'wsl_live_bare', fetch: mockFetch });
    const stream = await client.chat.completions.create({
      model: 'openai/gpt-6.2-sol',
      messages: [{ role: 'user', content: 'Hello' }],
      stream: true,
    });

    const caught: unknown = await stream.toArray().catch((err: unknown) => err);
    expect(caught).toBeInstanceOf(WiresealError);
    expect(caught).toMatchObject({
      name: 'WiresealError',
      status: 502,
      code: 'stream_protocol_error',
      type: 'protocol_error',
      isRetryable: false,
      body: bareCompletion,
      meta: {
        receiptId: 'rcpt_bare_json_1',
        receiptPersistence: 'confirmed',
      },
    });

    // Bare JSON error envelope on HTTP 200 still surfaces the specific gateway error
    const errFetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({ error: { code: 'rate_limit_exceeded', message: 'Upstream busy' } }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );
    const errClient = createWiresealClient({ apiKey: 'wsl_live_bare_err', fetch: errFetch });
    const errStream = await errClient.responses.create({
      model: 'openai/gpt-6.2-sol',
      input: 'Hello',
      stream: true,
    });
    await expect(errStream.toArray()).rejects.toMatchObject({
      name: 'WiresealError',
      status: 429,
      code: 'rate_limit_exceeded',
      message: 'Upstream busy',
    });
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

  it('isolates metadata across concurrent requests via requestId map and onMeta(meta, ctx)', async () => {
    expect(WIRESEAL_AI_SDK_DEPRECATION_NOTICE).toContain('@wireseal/ai-sdk-provider');

    const mockFetch = vi.fn<typeof globalThis.fetch>().mockImplementation(async (_input, init) => {
      const headers = new Headers(init?.headers);
      const reqId = headers.get(WIRESEAL_CLIENT_REQUEST_ID_HEADER);
      // Stagger resolution so request A finishes AFTER request B
      const delayMs = reqId === 'req_A' ? 35 : 5;
      await new Promise((r) => setTimeout(r, delayMs));
      return new Response('{}', {
        status: 200,
        headers: {
          'X-Wireseal-Receipt-Id': reqId === 'req_A' ? 'rcpt_concurrent_AAA' : 'rcpt_concurrent_BBB',
          'X-Wireseal-Upstream-Provider': reqId === 'req_A' ? 'groq' : 'openrouter',
        },
      });
    });

    const observed = new Map<string, string | null>();
    const ws = createWireseal({
      apiKey: 'wsl_live_conc',
      fetch: mockFetch,
      onMeta: (meta, ctx) => {
        observed.set(ctx.requestId, meta.receiptId);
      },
    });

    const reqA = ws.createRequestHeaders('req_A');
    const reqB = ws.createRequestHeaders('req_B');

    await Promise.all([
      ws.fetch('https://api.wireseal.dev/v1/chat/completions', { method: 'POST', headers: reqA.headers }),
      ws.fetch('https://api.wireseal.dev/v1/chat/completions', { method: 'POST', headers: reqB.headers }),
    ]);

    expect(observed.get('req_A')).toBe('rcpt_concurrent_AAA');
    expect(observed.get('req_B')).toBe('rcpt_concurrent_BBB');
    expect(ws.getMeta('req_A')?.receiptId).toBe('rcpt_concurrent_AAA');
    expect(ws.getMeta('req_B')?.receiptId).toBe('rcpt_concurrent_BBB');
    expect(ws.consumeMeta('req_A')?.servedProvider).toBe('groq');
    expect(ws.getMeta('req_A')).toBeNull();
    expect(ws.getMeta('req_B')?.servedProvider).toBe('openrouter');
  });
});

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function createSignedTestReceipt(kid = 'key_ed25519_test_1'): Promise<{
  readonly receipt: WiresealReceipt;
  readonly jwks: WiresealJwks;
}> {
  const pair = (await globalThis.crypto.subtle.generateKey({ name: 'Ed25519' }, true, [
    'sign',
    'verify',
  ])) as CryptoKeyPair;
  const pubJwk = await globalThis.crypto.subtle.exportKey('jwk', pair.publicKey);

  const unsigned = {
    version: '1',
    receiptId: 'rcpt_ed25519_verified_0001',
    issuedAt: '2026-12-24T20:00:00.000Z',
    keyId: kid,
    modelRequested: 'wireseal/never-stop',
    modelServed: 'openai/gpt-6.2-sol',
    upstreamProvider: 'groq',
    upstreamRequestId: 'req_up_1',
    proofTier: 'T2-Proven',
    quotaSource: 'byok',
    stream: false,
    requestSha256: 'a'.repeat(64),
    responseSha256: 'b'.repeat(64),
    promptTokens: 12,
    completionTokens: 24,
    ttftMs: 40,
    latencyMs: 110,
  };

  const canonical = canonicalizeReceiptPayload({ ...unsigned, signature: '' });
  const encoded = new TextEncoder().encode(canonical);
  const sigBuf = await globalThis.crypto.subtle.sign({ name: 'Ed25519' }, pair.privateKey, encoded);
  const signature = bytesToBase64Url(new Uint8Array(sigBuf));

  const receipt: WiresealReceipt = {
    ...unsigned,
    signature,
    merkleIndex: 42,
    merkleRoot: 'deadbeef',
  };

  const jwks: WiresealJwks = {
    keys: [
      {
        kty: 'OKP',
        crv: 'Ed25519',
        x: String(pubJwk.x),
        kid,
        use: 'sig',
        alg: 'EdDSA',
      },
    ],
  };

  return { receipt, jwks };
}

describe('Wireseal v2 full 17-endpoint coverage & offline Ed25519 verification', () => {
  it('supports messages.create (sync + SSE), images, audio.speech, audio.transcriptions, rerank, ocr, threeD, videos, status, observatory, incidents, and account endpoints', async () => {
    const calls: Array<{ url: string; method: string; headers: Headers; body: unknown }> = [];

    const mockFetch = vi.fn<typeof globalThis.fetch>().mockImplementation(async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      const headers = new Headers(init?.headers);
      calls.push({ url, method, headers, body: init?.body });

      if (url.endsWith('/v1/messages')) {
        const parsed = JSON.parse(String(init?.body ?? '{}')) as { stream?: boolean };
        if (parsed.stream) {
          return createSseResponse(
            [
              'event: message_start\ndata: {"type":"message_start","message":{"id":"msg_s1"}}\n\n',
              'event: content_block_delta\ndata: {"type":"content_block_delta","delta":{"type":"text_delta","text":"Anthropic SSE"}}\n\n',
              ': wireseal-receipt {"id":"rcpt_msg_stream_1","sig":"sig_msg_stream"}\n\n',
              'event: message_stop\ndata: {"type":"message_stop"}\n\n',
            ],
            { 'X-Wireseal-Receipt-Id': 'rcpt_msg_stream_1', 'X-Wireseal-Upstream-Provider': 'openrouter' },
          );
        }
        return new Response(
          JSON.stringify({
            id: 'msg_1',
            type: 'message',
            role: 'assistant',
            model: 'wireseal/never-stop',
            content: [{ type: 'text', text: 'Hello Anthropic' }],
            stop_reason: 'end_turn',
          }),
          { status: 200, headers: { 'X-Wireseal-Receipt-Id': 'rcpt_msg_sync_1' } },
        );
      }
      if (url.endsWith('/v1/images/generations')) {
        return new Response(JSON.stringify({ data: [{ url: 'https://img.example/1.png' }] }), {
          status: 200,
          headers: { 'X-Wireseal-Receipt-Id': 'rcpt_img_1' },
        });
      }
      if (url.endsWith('/v1/audio/speech')) {
        return new Response(new Uint8Array([0x49, 0x44, 0x33, 0x04]), {
          status: 200,
          headers: { 'Content-Type': 'audio/mpeg', 'X-Wireseal-Receipt-Id': 'rcpt_tts_1' },
        });
      }
      if (url.endsWith('/v1/audio/transcriptions')) {
        return new Response(JSON.stringify({ text: 'transcribed hello world' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json', 'X-Wireseal-Receipt-Id': 'rcpt_stt_1' },
        });
      }
      if (url.endsWith('/v1/rerank')) {
        return new Response(
          JSON.stringify({ results: [{ index: 1, relevance_score: 0.98 }] }),
          { status: 200, headers: { 'X-Wireseal-Receipt-Id': 'rcpt_rerank_1' } },
        );
      }
      if (url.endsWith('/v1/ocr')) {
        return new Response(JSON.stringify({ text: 'Invoice #42' }), {
          status: 200,
          headers: { 'X-Wireseal-Receipt-Id': 'rcpt_ocr_1' },
        });
      }
      if (url.endsWith('/v1/3d/generations')) {
        return new Response(JSON.stringify({ glb_b64: 'Z2xi' }), {
          status: 200,
          headers: { 'X-Wireseal-Receipt-Id': 'rcpt_3d_1' },
        });
      }
      if (url.endsWith('/v1/videos/generations')) {
        return new Response(JSON.stringify({ id: 'vid_1', status: 'completed' }), {
          status: 200,
          headers: { 'X-Wireseal-Receipt-Id': 'rcpt_vid_1' },
        });
      }
      if (url.endsWith('/v1/status')) {
        return new Response(
          JSON.stringify({
            source: 'kv-snapshot',
            models: {
              'openai/gpt-6.2-sol': {
                modelId: 'openai/gpt-6.2-sol',
                liveAvailable: true,
              },
            },
            data: [],
          }),
          { status: 200 },
        );
      }
      if (url.endsWith('/v1/observatory')) {
        return new Response(
          JSON.stringify({
            object: 'observatory_snapshot',
            generated_at: '2026-12-24T20:00:00Z',
            window: '24h',
            data_source: 'live-rolling-kv',
            summary: { total_observed_calls_24h: 120 },
            providers: [],
            fastest_routes: [],
          }),
          { status: 200 },
        );
      }
      if (url.includes('/v1/incidents?limit=10')) {
        return new Response(
          JSON.stringify({ object: 'list', count: 1, data: [{ id: 'inc_1', type: 'drift-quarantine', modelId: 'm', provider: 'groq', detail: 'ok', createdAt: '2026-12-24T00:00:00Z' }] }),
          { status: 200 },
        );
      }
      if (url.includes('/v1/account/telemetry?window=7d')) {
        return new Response(
          JSON.stringify({
            userId: 'u_1',
            day: '2026-12-24',
            requestsToday: 15,
            promptTokensToday: 1200,
            completionTokensToday: 400,
            failoversDodgedToday: 2,
            estimatedUsdSavedToday: 0.42,
            byProvider: { groq: 15 },
            activeCooldowns: [],
          }),
          { status: 200 },
        );
      }
      if (url.endsWith('/v1/account/cooldowns/clear')) {
        return new Response(
          JSON.stringify({
            ok: true,
            userId: 'u_1',
            cleared: true,
            provider: 'groq',
            keyLabel: null,
            clearedCount: 1,
          }),
          { status: 200 },
        );
      }
      return new Response('not found', { status: 404 });
    });

    const client = createWiresealClient({ apiKey: 'wsl_live_v2_all', fetch: mockFetch });

    const msg = await client.messages.create({
      model: 'wireseal/never-stop',
      max_tokens: 128,
      messages: [{ role: 'user', content: 'Hi' }],
      modifiers: { zdr: true },
    });
    expect(msg.data.id).toBe('msg_1');
    expect(msg.meta.receiptId).toBe('rcpt_msg_sync_1');
    expect(calls[0]?.headers.get('anthropic-version')).toBe('2023-06-01');

    const msgStream = await client.messages.create({
      model: 'wireseal/never-stop',
      max_tokens: 128,
      messages: [{ role: 'user', content: 'Stream' }],
      stream: true,
    });
    const { chunks: msgChunks, meta: msgStreamMeta } = await msgStream.toArray();
    expect(msgChunks).toHaveLength(3);
    expect(msgStreamMeta.signature).toBe('sig_msg_stream');

    const img = await client.images.generate({ prompt: 'A crystal seal' });
    if ('job' in img) throw new Error('Expected completed image');
    expect(img.data.data[0]?.url).toBe('https://img.example/1.png');
    expect(img.meta.receiptId).toBe('rcpt_img_1');

    const tts = await client.audio.speech({ input: 'Hello world', voice: 'alloy' });
    expect(tts.data).toBeInstanceOf(Uint8Array);
    expect(tts.arrayBuffer.byteLength).toBe(4);
    expect(tts.contentType).toBe('audio/mpeg');
    expect(tts.meta.receiptId).toBe('rcpt_tts_1');

    const stt = await client.audio.transcriptions({
      file: new Uint8Array([1, 2, 3, 4]),
      filename: 'sample.wav',
      contentType: 'audio/wav',
      language: 'en',
    });
    expect(stt.data.text).toBe('transcribed hello world');
    expect(stt.meta.receiptId).toBe('rcpt_stt_1');
    const sttCall = calls.find((c) => c.url.endsWith('/v1/audio/transcriptions'));
    expect(sttCall?.body).toBeInstanceOf(FormData);
    expect(sttCall?.headers.get('content-type')).toBeNull();

    const rerank = await client.rerank.create({
      query: 'ed25519 receipts',
      documents: ['doc a', 'doc b'],
      top_n: 1,
    });
    expect(rerank.data.results[0]?.index).toBe(1);

    const ocr = await client.ocr.create({ image_url: 'https://example.com/inv.png' });
    expect(ocr.data.text).toBe('Invoice #42');

    const mesh = await client.threeD.generate({ prompt: 'low poly lighthouse' });
    if ('arrayBuffer' in mesh) throw new Error('Expected JSON mesh');
    expect(mesh.data.glb_b64).toBe('Z2xi');

    const video = await client.videos.generate({ prompt: 'ocean waves at sunset' });
    expect(video.data.id).toBe('vid_1');

    const status = await client.status.get();
    expect(status.data.source).toBe('kv-snapshot');
    expect(status.data.models?.['openai/gpt-6.2-sol']?.liveAvailable).toBe(true);

    const obs = await client.observatory.get();
    expect(obs.data.object).toBe('observatory_snapshot');

    const inc = await client.incidents.list({ limit: 10 });
    expect(inc.data.data[0]?.id).toBe('inc_1');

    const tel = await client.account.telemetry({ window: '7d' });
    expect(tel.data.requestsToday).toBe(15);

    const cleared = await client.account.clearCooldowns({ provider: 'groq' });
    expect(cleared.data.cleared).toBe(true);
    expect(cleared.data.clearedCount).toBe(1);
  });

  it('verifies Ed25519 receipts offline via WebCrypto and rejects tampered payloads', async () => {
    const { receipt, jwks } = await createSignedTestReceipt('wireseal-ed25519-k1');

    // Direct standalone verification
    const direct = await verifyReceiptSignature(receipt, jwks);
    expect(direct.valid).toBe(true);
    expect(direct.matchedKid).toBe('wireseal-ed25519-k1');

    // Tampered modelServed MUST fail verification
    const tampered = await verifyReceiptSignature(
      { ...receipt, modelServed: 'evil/fake-model' },
      jwks,
    );
    expect(tampered.valid).toBe(false);

    // Client receipts.verify(receiptId) fetches both receipt and /v1/jwks
    const mockFetch = vi.fn<typeof globalThis.fetch>().mockImplementation(async (input) => {
      const url = String(input);
      if (url.endsWith(`/v1/receipts/${receipt.receiptId}`)) {
        return new Response(JSON.stringify(receipt), { status: 200 });
      }
      if (url.endsWith('/v1/jwks')) {
        return new Response(JSON.stringify(jwks), { status: 200 });
      }
      return new Response('not found', { status: 404 });
    });

    const client = createWiresealClient({ apiKey: 'wsl_live_v', fetch: mockFetch });
    const saved = await client.receipts.verify(receipt, { jwks });
    expect(saved.valid).toBe(true);
    expect(mockFetch).not.toHaveBeenCalled();

    const byId = await client.receipts.verify(receipt.receiptId);
    expect(byId.valid).toBe(true);
    expect(byId.receiptId).toBe(receipt.receiptId);
    expect(byId.matchedKid).toBe('wireseal-ed25519-k1');
  });

  it('surfaces mid-stream SSE error envelopes as WiresealError instead of silently ignoring them (P2-5)', async () => {
    const sseFragments = [
      'data: {"id":"chatcmpl_e1","object":"chat.completion.chunk","created":1700000001,"model":"wireseal/auto","error":null,"choices":[{"index":0,"delta":{"content":"Partial"},"finish_reason":null}]}\n\n',
      'data: {"id":"chatcmpl_e1","object":"chat.completion.chunk","created":1700000001,"model":"wireseal/auto","error":"","choices":[{"index":0,"delta":{"content":"!"},"finish_reason":null}]}\n\n',
      'event: error\ndata: {"error":{"type":"security_policy_error","code":"upstream_forged_tool_call_blocked","message":"Safe-Egress blocked undeclared tool exfil"}}\n\n',
      ': wireseal-receipt {"id":"rcpt_stream_err_1","kid":"k1","sig":"sig_err_drained","toolCallSafety":"blocked-undeclared","upstreamModel":"bad/upstream-v1"}\n\n',
      'data: [DONE]\n\n',
    ];
    const mockFetch = vi.fn<typeof globalThis.fetch>().mockResolvedValue(
      createSseResponse(sseFragments, {
        'X-Wireseal-Receipt-Id': 'rcpt_stream_err_1',
        'X-Wireseal-Upstream-Provider': 'openrouter',
      }),
    );

    const client = createWiresealClient({ apiKey: 'wsl_live_err_stream', fetch: mockFetch });
    const stream = await client.chat.completions.create({
      model: 'wireseal/auto',
      messages: [{ role: 'user', content: 'hi' }],
      stream: true,
    });

    const received: string[] = [];
    let caught: unknown = null;
    try {
      for await (const chunk of stream) {
        received.push(chunk.choices[0]?.delta.content ?? '');
      }
    } catch (err) {
      caught = err;
    }

    expect(received).toEqual(['Partial', '!']);
    expect(caught).toBeInstanceOf(WiresealError);
    expect(caught).toMatchObject({
      name: 'WiresealError',
      status: 403,
      code: 'upstream_forged_tool_call_blocked',
      type: 'security_policy_error',
      message: 'Safe-Egress blocked undeclared tool exfil',
    });
    expect((caught as WiresealError).meta.receiptId).toBe('rcpt_stream_err_1');
    expect((caught as WiresealError).meta.signature).toBe('sig_err_drained');
    expect((caught as WiresealError).meta.toolSafety).toBe('blocked-undeclared');
    expect((caught as WiresealError).meta.servedModel).toBe('bad/upstream-v1');
    expect(stream.receipt?.sig).toBe('sig_err_drained');

    // Responses API mid-stream response.failed + HTTP 200 bare JSON error body
    const respFailedFetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(
        createSseResponse([
          'data: {"type":"response.failed","response":{"id":"resp_1","error":{"code":"rate_limit_exceeded","message":"Responses rate limit hit"}}}\n\n',
          'data: [DONE]\n\n',
        ]),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            error: { type: 'rate_limit_error', code: 'proxy_429', message: 'Bare 200 JSON error' },
          }),
          { status: 200, headers: { 'Content-Type': 'text/plain' } },
        ),
      );
    const rClient = createWiresealClient({ apiKey: 'wsl_live_rerr', fetch: respFailedFetch });
    const rStream = await rClient.responses.create({
      model: 'wireseal/auto',
      input: 'hello',
      stream: true,
    });
    await expect(rStream.toArray()).rejects.toMatchObject({
      name: 'WiresealError',
      status: 429,
      code: 'rate_limit_exceeded',
      message: 'Responses rate limit hit',
    });

    const bareStream = await rClient.chat.completions.create({
      model: 'wireseal/auto',
      messages: [{ role: 'user', content: 'hi' }],
      stream: true,
    });
    await expect(bareStream.toArray()).rejects.toMatchObject({
      name: 'WiresealError',
      status: 429,
      code: 'proxy_429',
      message: 'Bare 200 JSON error',
    });
  });
});

describe('gateway routing contract', () => {
  const base = { provider: 'groq', reason: 'busy', retryAfterSeconds: 0, cooldownUntilMs: 42 };
  const providers: WiresealExhaustedProviderInfo[] = [
    { ...base, status: 429, kind: 'rate_limited' },
    { ...base, status: 402, kind: 'quota_exhausted' },
    { ...base, status: 504, kind: 'timeout' },
    { ...base, status: 503, kind: 'upstream_error' },
    base,
  ];
  const wireseal = {
    code: 'provider_cooldown_exhausted',
    limitType: 'cooldown',
    exhaustedProviders: providers,
    requiredProviders: ['groq'],
    connectedProviders: [],
    supportsOAuth: false,
    suggestedModifiers: [':never-stop'],
  };

  it('distinguishes per-route health from catalog availability and preserves false filters', async () => {
    const routes = [
      { provider: 'groq', live_available: false },
      { provider: 'other', live_available: true },
    ];
    const client = new Wireseal({
      fetch: async (url) => {
        expect(String(url)).toContain('/models?include_offline=true&connected_only=false');
        return Response.json({
          object: 'list',
          data: [{ id: 'm', object: 'model', live_available: true, routes }],
        });
      },
    });
    const { data } = await client.models.list({ include_offline: true, connected_only: false });
    const model = data.data[0]!;
    expectTypeOf(model.routes).toEqualTypeOf<readonly WiresealModelRoute[] | undefined>();
    expectTypeOf(model.routes?.[0]?.live_available).toEqualTypeOf<boolean | undefined>();
    expect(model.live_available).toBe(true);
    expect(model.routes?.map((route) => route.live_available)).toEqual([false, true]);
  });

  it('preserves both codes and all provider kinds on HTTP errors', async () => {
    const body = { error: { code: 'upstream_429', message: 'busy', wireseal } };
    const client = new Wireseal({
      fetch: async () =>
        Response.json(body, {
          status: 429,
          headers: { 'Retry-After': '-1' },
        }),
    });
    const err: unknown = await client.models.list().catch((e) => e);
    if (!WiresealError.isInstance(err)) throw new Error('Expected a WiresealError');
    expect(err.body).toEqual(body);
    expect(err.code).toBe('upstream_429');
    expect(err.wireseal).toEqual(wireseal);
    expect(parseWiresealErrorContext(err)).toEqual(wireseal);
    expect(err.exhaustedProviders).toEqual(providers);
    expectTypeOf(err.exhaustedProviders[0]!.kind).toEqualTypeOf<
      'rate_limited' | 'quota_exhausted' | 'timeout' | 'upstream_error' | undefined
    >();
    expect(err.isRetryable).toBe(true);
    expect(err.retryAfterSeconds).toBeNull();
  });

  it('exposes routing context for nested response.failed streams', async () => {
    const event = {
      type: 'response.failed',
      response: { error: { code: 'upstream_429', wireseal } },
    };
    const client = new Wireseal({
      fetch: async () => createSseResponse([`data: ${JSON.stringify(event)}\n\n`]),
    });
    const stream = await client.responses.create({ model: 'm', input: 'hi', stream: true });
    await expect(stream.toArray()).rejects.toMatchObject({
      status: 429,
      wireseal,
      exhaustedProviders: providers,
    });
  });

  it('ignores malformed fields without losing valid provider entries', () => {
    expect(parseWiresealErrorContext({ error: { wireseal: [] } })).toBeUndefined();
    expect(
      parseWiresealErrorContext({
        wireseal: {
          code: 'model_offline',
          requiredProviders: [null, 'groq'],
          supportsOAuth: 'false',
          exhaustedProviders: [
            null,
            { ...base, status: '429' },
            { ...base, kind: 'unknown' },
            { ...base, retryAfterSeconds: -1 },
            { ...base, cooldownUntilMs: Infinity },
            base,
          ],
        },
      }),
    ).toEqual({ code: 'model_offline', requiredProviders: ['groq'], exhaustedProviders: [base] });
  });

  it('retains defaults on undefined and removes only explicitly disabled modifiers', () => {
    const adapter = createWireseal({
      apiKey: 'test',
      defaultModifiers: { zdr: true, redact: true, cache: true },
    });
    expect(
      adapter.model('m:free:CACHE:online', { zdr: undefined, neverStop: true, cache: false }),
    ).toBe('m:free:zdr:never-stop:redact:online');
  });
});

it('keeps ZDR routing failures non-retryable and preserves the original response', async () => {
  const body = { error: { code: 'zdr_route_unavailable', message: 'No ZDR route' } };
  const fetch = vi.fn(async () => Response.json(body, { status: 422 }));
  const client = new Wireseal({ fetch });
  await expect(
    client.chat.completions.create({ model: 'm:zdr', messages: [] }),
  ).rejects.toMatchObject({ status: 422, isRetryable: false, body, exhaustedProviders: [] });
  expect(fetch).toHaveBeenCalledTimes(1);
});

describe('Media responses', () => {
  it.each(['model/gltf-binary', 'Application/Octet-Stream; version=1'])(
    'returns the original 3D bytes for %s', async (contentType) => {
      const bytes = Uint8Array.of(0x67, 0x6c, 0x54, 0x46, 0, 0xff);
      const client = new Wireseal({ fetch: async () => new Response(bytes, {
        headers: { 'Content-Type': contentType, 'X-Wireseal-Receipt-Id': 'mesh' },
      }) });
      const result = await client.threeD.generate({ prompt: 'lighthouse' });
      expect(result).toMatchObject({ status: 200, contentType, meta: { receiptId: 'mesh' } });
      if (!('arrayBuffer' in result)) throw new Error('Expected binary mesh');
      expectTypeOf(result.data).toEqualTypeOf<Uint8Array>();
      expect(result.data).toEqual(bytes);
      expect(new Uint8Array(result.arrayBuffer)).toEqual(bytes);
    },
  );

  it.each([null, 'queued', '{"status":"pending","id":"abc"}'])(
    'keeps HTTP 202 status and polling headers for %j without polling', async (body) => {
      const fetch = vi.fn(async () => new Response(body, {
        status: 202,
        headers: {
          'Content-Type': 'application/json', Location: '/jobs/abc', 'Retry-After': '4',
          'nvcf-reqid': 'job-1', 'X-Wireseal-Receipt-Id': 'pending',
        },
      }));
      const client = new Wireseal({ fetch });
      for (const endpoint of [client.threeD, client.images, client.videos]) {
        const result = await endpoint.generate({ prompt: 'lighthouse' });
        expect(result).toMatchObject({
          status: 202, meta: { receiptId: 'pending' },
          job: { requestId: 'job-1', location: '/jobs/abc', retryAfter: '4' },
          data: body?.startsWith('{') ? JSON.parse(body) : { status: 'pending' },
        });
      }
      expect(fetch).toHaveBeenCalledTimes(3);
    },
  );

  it('uses the 202 body when the provider request ID header is absent', async () => {
    const client = new Wireseal({ fetch: async () => Response.json(
      { status: 'pending', 'nvcf-reqid': 'body-id' }, { status: 202 },
    ) });
    expect(await client.threeD.generate({ prompt: 'mesh' })).toMatchObject({
      status: 202, job: { requestId: 'body-id' },
    });
  });
});
