// SPDX-License-Identifier: Apache-2.0
import { describe, expect, it } from 'vitest';
import {
  buildJwks,
  exportPublicJwk,
  generateEd25519KeyPair,
  generateReceiptId,
  HEADER_WIRESEAL_FAILOVER_COUNT,
  HEADER_WIRESEAL_MODEL_REQUESTED,
  HEADER_WIRESEAL_MODEL_SERVED,
  HEADER_WIRESEAL_PERSIST_RECEIPT,
  HEADER_WIRESEAL_PROOF_TIER,
  HEADER_WIRESEAL_RECEIPT_ID,
  HEADER_WIRESEAL_SILENT_SWAP,
  HEADER_WIRESEAL_UPSTREAM_PROVIDER,
  sha256Hex,
  signReceipt,
  type WiresealReceipt,
} from '@wireseal/shared';
import { runCli } from '../cli.js';
import type { FetchLike } from '../lib/http.js';

function captureCli() {
  const out: string[] = [];
  const err: string[] = [];
  return {
    out,
    err,
    io: {
      stdout: (text: string) => out.push(text),
      stderr: (text: string) => err.push(text),
    },
  };
}

async function createMockGatewayServer(options?: {
  readonly modelServedOverride?: string;
  readonly rejectLogprobs?: boolean;
  readonly replayDifferentRequestHash?: boolean;
  readonly failoverCount?: number;
  readonly silentSwapDetected?: boolean;
}) {
  const keyPair = await generateEd25519KeyPair(true);
  const kid = 'wireseal-gw-key-1';
  const jwks = buildJwks([await exportPublicJwk(keyPair.publicKey, kid)]);
  const receipts = new Map<string, WiresealReceipt>();

  async function handleGatewayChat(
    reqBodyText: string,
    reqHeaders: Record<string, string>,
  ): Promise<Response> {
    const reqJson = JSON.parse(reqBodyText) as {
      model: string;
      tools?: unknown[];
      logprobs?: boolean;
    };

    if (reqJson.logprobs && options?.rejectLogprobs) {
      return new Response(JSON.stringify({ error: { message: 'logprobs unsupported' } }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    const receiptId = generateReceiptId();
    const modelServed = options?.modelServedOverride ?? reqJson.model;

    let responsePayload: Record<string, unknown>;
    if (reqJson.tools) {
      responsePayload = {
        id: 'chatcmpl-tool-1',
        model: modelServed,
        choices: [
          {
            finish_reason: 'tool_calls',
            message: {
              role: 'assistant',
              content: null,
              tool_calls: [
                {
                  id: 'call_1',
                  type: 'function',
                  function: {
                    name: 'get_current_weather',
                    arguments: JSON.stringify({ city: 'Zurich', unit: 'celsius' }),
                  },
                },
              ],
            },
          },
        ],
      };
    } else if (reqJson.logprobs) {
      responsePayload = {
        id: 'chatcmpl-lp-1',
        model: modelServed,
        choices: [
          {
            finish_reason: 'length',
            message: { role: 'assistant', content: 'Au' },
            logprobs: {
              content: [
                {
                  token: 'Au',
                  logprob: -0.042,
                  top_logprobs: [
                    { token: 'Au', logprob: -0.042 },
                    { token: 'Gold', logprob: -3.12 },
                  ],
                },
              ],
            },
          },
        ],
      };
    } else {
      responsePayload = {
        id: 'chatcmpl-beh-1',
        model: modelServed,
        choices: [
          {
            finish_reason: 'stop',
            message: {
              role: 'assistant',
              content: 'The next number is 42 because each step increases by consecutive even numbers.',
            },
          },
        ],
      };
    }

    const responseText = JSON.stringify(responsePayload);
    const receipt = await signReceipt(
      {
        version: '1',
        receiptId,
        issuedAt: new Date().toISOString(),
        keyId: kid,
        modelRequested: reqJson.model,
        modelServed,
        upstreamProvider: 'openai',
        upstreamRequestId: 'up-req-999',
        proofTier: 'T1-Audited',
        quotaSource: 'sandbox',
        stream: false,
        requestSha256: options?.replayDifferentRequestHash
          ? await sha256Hex('{"model":"replayed-previous-request"}')
          : await sha256Hex(reqBodyText),
        responseSha256: await sha256Hex(responseText),
        promptTokens: 20,
        completionTokens: 10,
        ttftMs: 40,
        latencyMs: 90,
        ...(options?.failoverCount !== undefined ? { failoverCount: options.failoverCount } : {}),
        ...(options?.silentSwapDetected !== undefined
          ? { silentSwapDetected: options.silentSwapDetected }
          : {}),
      },
      keyPair.privateKey,
    );

    if (reqHeaders[HEADER_WIRESEAL_PERSIST_RECEIPT.toLowerCase()] === 'true') {
      receipts.set(receiptId, receipt);
    }

    return new Response(responseText, {
      status: 200,
      headers: {
        'Content-Type': 'application/json',
        [HEADER_WIRESEAL_RECEIPT_ID]: receiptId,
        [HEADER_WIRESEAL_MODEL_REQUESTED]: reqJson.model,
        [HEADER_WIRESEAL_MODEL_SERVED]: modelServed,
        [HEADER_WIRESEAL_UPSTREAM_PROVIDER]: 'openai',
        [HEADER_WIRESEAL_PROOF_TIER]: 'T1-Audited',
        ...(options?.failoverCount !== undefined
          ? { [HEADER_WIRESEAL_FAILOVER_COUNT]: String(options.failoverCount) }
          : {}),
        ...(options?.silentSwapDetected !== undefined
          ? { [HEADER_WIRESEAL_SILENT_SWAP]: String(options.silentSwapDetected) }
          : {}),
      },
    });
  }

  return { jwks, receipts, handleGatewayChat };
}

function normalizeHeaders(headers?: HeadersInit): Record<string, string> {
  const out: Record<string, string> = {};
  if (!headers) return out;
  const h = new Headers(headers);
  h.forEach((v, k) => {
    out[k.toLowerCase()] = v;
  });
  return out;
}

describe('wireseal-verify probe', () => {
  it('runs blind behavioral, tool-call, and logprob probes without special probe headers and verifies receipts (exit 0)', async () => {
    const gw = await createMockGatewayServer();
    const seenHeaders: Record<string, string>[] = [];

    const mockFetch: FetchLike = async (input, init) => {
      const url = String(input);
      const headers = normalizeHeaders(init?.headers);

      if (url.endsWith('/.well-known/wireseal-jwks.json')) {
        return new Response(JSON.stringify(gw.jwks), { status: 200 });
      }
      if (url.includes('/v1/receipts/')) {
        const id = url.split('/v1/receipts/')[1]!;
        const found = gw.receipts.get(id);
        return found
          ? new Response(JSON.stringify(found), { status: 200 })
          : new Response('Not found', { status: 404 });
      }
      if (url.endsWith('/v1/chat/completions')) {
        seenHeaders.push(headers);
        return gw.handleGatewayChat(String(init?.body ?? ''), headers);
      }
      return new Response('Not found', { status: 404 });
    };

    const { out, io } = captureCli();
    const code = await runCli(
      [
        'probe',
        'prime-intellect/intellect-4:free',
        '--api',
        'https://api.wireseal.dev',
        '--api-key',
        'wsl_live_test_123',
        '--json',
      ],
      { ...io, fetchFn: mockFetch, env: { NO_COLOR: '1' } },
    );

    expect(code).toBe(0);
    expect(seenHeaders.length).toBe(3);

    // Ensure standard headers only — NO special probe markers (anti-Dieselgate)
    for (const h of seenHeaders) {
      expect(h['authorization']).toBe('Bearer wsl_live_test_123');
      expect(h[HEADER_WIRESEAL_PERSIST_RECEIPT.toLowerCase()]).toBe('true');
      for (const key of Object.keys(h)) {
        expect(key).not.toMatch(/probe|verify-bot|audit-marker/);
      }
    }

    const parsed = JSON.parse(out.join('\n')) as {
      ok: boolean;
      receiptVerified: boolean;
      silentFallbackDetected: boolean;
      probes: Array<{ kind: string; status: string; receiptSignatureValid: boolean }>;
    };
    expect(parsed.ok).toBe(true);
    expect(parsed.receiptVerified).toBe(true);
    expect(parsed.silentFallbackDetected).toBe(false);
    expect(parsed.probes.every((p) => p.status === 'pass' && p.receiptSignatureValid)).toBe(true);
  });

  it('gracefully skips unsupported logprobs (e.g. Groq HTTP 400) while still passing', async () => {
    const gw = await createMockGatewayServer({ rejectLogprobs: true });
    const mockFetch: FetchLike = async (input, init) => {
      const url = String(input);
      const headers = normalizeHeaders(init?.headers);
      if (url.endsWith('/.well-known/wireseal-jwks.json')) {
        return new Response(JSON.stringify(gw.jwks), { status: 200 });
      }
      if (url.includes('/v1/receipts/')) {
        const id = url.split('/v1/receipts/')[1]!;
        return new Response(JSON.stringify(gw.receipts.get(id)), { status: 200 });
      }
      if (url.endsWith('/v1/chat/completions')) {
        return gw.handleGatewayChat(String(init?.body ?? ''), headers);
      }
      return new Response('Not found', { status: 404 });
    };

    const { out, io } = captureCli();
    const code = await runCli(
      ['probe', 'z-ai/glm-5.3:free', '--api', 'https://api.wireseal.dev', '--json'],
      { ...io, fetchFn: mockFetch, env: { NO_COLOR: '1' } },
    );

    expect(code).toBe(0);
    const parsed = JSON.parse(out.join('\n')) as {
      ok: boolean;
      probes: Array<{ kind: string; status: string }>;
    };
    expect(parsed.ok).toBe(true);
    expect(parsed.probes.find((p) => p.kind === 'logprob')?.status).toBe('unsupported');
  });

  it('fails (exit 1) when silent fallback is detected', async () => {
    const gw = await createMockGatewayServer({ modelServedOverride: 'cheap/tiny-model-1b' });
    const mockFetch: FetchLike = async (input, init) => {
      const url = String(input);
      const headers = normalizeHeaders(init?.headers);
      if (url.endsWith('/.well-known/wireseal-jwks.json')) {
        return new Response(JSON.stringify(gw.jwks), { status: 200 });
      }
      if (url.includes('/v1/receipts/')) {
        const id = url.split('/v1/receipts/')[1]!;
        return new Response(JSON.stringify(gw.receipts.get(id)), { status: 200 });
      }
      if (url.endsWith('/v1/chat/completions')) {
        return gw.handleGatewayChat(String(init?.body ?? ''), headers);
      }
      return new Response('Not found', { status: 404 });
    };

    const { out, io } = captureCli();
    const code = await runCli(
      ['probe', 'z-ai/glm-5.3:free', '--api', 'https://api.wireseal.dev', '--json'],
      { ...io, fetchFn: mockFetch, env: { NO_COLOR: '1' } },
    );

    expect(code).toBe(1);
    const parsed = JSON.parse(out.join('\n')) as {
      ok: boolean;
      silentFallbackDetected: boolean;
    };
    expect(parsed.ok).toBe(false);
    expect(parsed.silentFallbackDetected).toBe(true);
  });

  it('fails (exit 1) when receipt requestSha256 does not match the local request (receipt replay defense)', async () => {
    const gw = await createMockGatewayServer({ replayDifferentRequestHash: true });
    const mockFetch: FetchLike = async (input, init) => {
      const url = String(input);
      const headers = normalizeHeaders(init?.headers);
      if (url.endsWith('/.well-known/wireseal-jwks.json')) {
        return new Response(JSON.stringify(gw.jwks), { status: 200 });
      }
      if (url.includes('/v1/receipts/')) {
        const id = url.split('/v1/receipts/')[1]!;
        return new Response(JSON.stringify(gw.receipts.get(id)), { status: 200 });
      }
      if (url.endsWith('/v1/chat/completions')) {
        return gw.handleGatewayChat(String(init?.body ?? ''), headers);
      }
      return new Response('Not found', { status: 404 });
    };

    const { out, io } = captureCli();
    const code = await runCli(
      ['probe', 'z-ai/glm-5.3:free', '--api', 'https://api.wireseal.dev', '--json'],
      { ...io, fetchFn: mockFetch, env: { NO_COLOR: '1' } },
    );

    expect(code).toBe(1);
    const parsed = JSON.parse(out.join('\n')) as {
      ok: boolean;
      receiptVerified: boolean;
      errors: string[];
    };
    expect(parsed.ok).toBe(false);
    expect(parsed.receiptVerified).toBe(false);
    expect(parsed.errors.some((e) => e.toLowerCase().includes('replay'))).toBe(true);
  });

  it('passes (exit 0) for semantic aliases like wireseal/coding resolved to z-ai/glm-5.3:free', async () => {
    const gw = await createMockGatewayServer({ modelServedOverride: 'z-ai/glm-5.3:free' });
    const mockFetch: FetchLike = async (input, init) => {
      const url = String(input);
      const headers = normalizeHeaders(init?.headers);
      if (url.endsWith('/.well-known/wireseal-jwks.json')) {
        return new Response(JSON.stringify(gw.jwks), { status: 200 });
      }
      if (url.includes('/v1/receipts/')) {
        const id = url.split('/v1/receipts/')[1]!;
        return new Response(JSON.stringify(gw.receipts.get(id)), { status: 200 });
      }
      if (url.endsWith('/v1/chat/completions')) {
        return gw.handleGatewayChat(String(init?.body ?? ''), headers);
      }
      return new Response('Not found', { status: 404 });
    };

    const { out, io } = captureCli();
    const code = await runCli(
      ['probe', 'wireseal/coding', '--api', 'https://api.wireseal.dev', '--json'],
      { ...io, fetchFn: mockFetch, env: { NO_COLOR: '1' } },
    );

    expect(code).toBe(0);
    const parsed = JSON.parse(out.join('\n')) as {
      ok: boolean;
      silentFallbackDetected: boolean;
      receiptVerified: boolean;
    };
    expect(parsed.ok).toBe(true);
    expect(parsed.silentFallbackDetected).toBe(false);
    expect(parsed.receiptVerified).toBe(true);
  });

  it('passes (exit 0) for OmniRoute dynamic alias targets & explicit failover, and fails on silentSwapDetected', async () => {
    // 1. wireseal/coding dynamically served deepseek/deepseek-v4.1-flash-1214
    const gwOmni = await createMockGatewayServer({
      modelServedOverride: 'deepseek/deepseek-v4.1-flash-1214',
    });
    const makeFetch = (gw: Awaited<ReturnType<typeof createMockGatewayServer>>): FetchLike => async (
      input,
      init,
    ) => {
      const url = String(input);
      const headers = normalizeHeaders(init?.headers);
      if (url.endsWith('/.well-known/wireseal-jwks.json')) {
        return new Response(JSON.stringify(gw.jwks), { status: 200 });
      }
      if (url.includes('/v1/receipts/')) {
        const id = url.split('/v1/receipts/')[1]!;
        return new Response(JSON.stringify(gw.receipts.get(id)), { status: 200 });
      }
      if (url.endsWith('/v1/chat/completions')) {
        return gw.handleGatewayChat(String(init?.body ?? ''), headers);
      }
      return new Response('Not found', { status: 404 });
    };

    const omniCap = captureCli();
    expect(
      await runCli(
        ['probe', 'wireseal/coding', '--api', 'https://api.wireseal.dev', '--json'],
        { ...omniCap.io, fetchFn: makeFetch(gwOmni), env: { NO_COLOR: '1' } },
      ),
    ).toBe(0);

    // 2. Pinned model with explicit failoverCount: 1 to known catalog model passes
    const gwFailover = await createMockGatewayServer({
      modelServedOverride: 'prime-intellect/intellect-4:free',
      failoverCount: 1,
    });
    const failoverCap = captureCli();
    expect(
      await runCli(
        ['probe', 'z-ai/glm-5.3:free', '--api', 'https://api.wireseal.dev', '--json'],
        { ...failoverCap.io, fetchFn: makeFetch(gwFailover), env: { NO_COLOR: '1' } },
      ),
    ).toBe(0);

    // A malformed count cannot authorize a pinned model change.
    const malformed = captureCli();
    const fetchFailover = makeFetch(gwFailover);
    const exit = await runCli(['probe', 'z-ai/glm-5.3:free', '--json'], {
      ...malformed.io,
      fetchFn: async (input, init) => {
        const response = await fetchFailover(input, init);
        if (String(input).endsWith('/chat/completions')) {
          response.headers.set(HEADER_WIRESEAL_FAILOVER_COUNT, '1junk');
        }
        return response;
      },
    });
    expect(exit).toBe(1);
    expect(JSON.parse(malformed.out.join('')).silentFallbackDetected).toBe(true);

    // 3. Upstream silent swap always fails even on semantic alias
    const gwSwap = await createMockGatewayServer({
      modelServedOverride: 'google/gemini-helium',
      silentSwapDetected: true,
    });
    const swapCap = captureCli();
    expect(
      await runCli(
        ['probe', 'wireseal/auto', '--api', 'https://api.wireseal.dev', '--json'],
        { ...swapCap.io, fetchFn: makeFetch(gwSwap), env: { NO_COLOR: '1' } },
      ),
    ).toBe(1);
    const swapParsed = JSON.parse(swapCap.out.join('\n')) as { silentFallbackDetected: boolean };
    expect(swapParsed.silentFallbackDetected).toBe(true);
  });
});

describe('wireseal-verify diff (blind BYOK differential audit)', () => {
  it('NEVER transmits official BYOK key to Wireseal URL and verifies receipts + logprob/tool consistency', async () => {
    const SECRET_BYOK_KEY = 'sk-official-super-secret-byok-987654321';
    const WIRESEAL_API_KEY = 'wsl_live_user_key_abc';
    const gw = await createMockGatewayServer();

    const wiresealRequests: Array<{ url: string; headers: Record<string, string>; body: string }> = [];
    const officialRequests: Array<{ url: string; headers: Record<string, string>; body: string }> = [];

    const mockFetch: FetchLike = async (input, init) => {
      const url = String(input);
      const headers = normalizeHeaders(init?.headers);
      const body = String(init?.body ?? '');

      if (url.startsWith('https://api.wireseal.dev')) {
        wiresealRequests.push({ url, headers, body });

        if (url.endsWith('/.well-known/wireseal-jwks.json')) {
          return new Response(JSON.stringify(gw.jwks), { status: 200 });
        }
        if (url.includes('/v1/receipts/')) {
          const id = url.split('/v1/receipts/')[1]!;
          return new Response(JSON.stringify(gw.receipts.get(id)), { status: 200 });
        }
        if (url.endsWith('/v1/chat/completions')) {
          return gw.handleGatewayChat(body, headers);
        }
      }

      if (url === 'https://api.openai.com/v1/chat/completions') {
        officialRequests.push({ url, headers, body });
        const reqJson = JSON.parse(body) as { tools?: unknown[]; logprobs?: boolean };
        if (reqJson.tools) {
          return new Response(
            JSON.stringify({
              choices: [
                {
                  finish_reason: 'tool_calls',
                  message: {
                    role: 'assistant',
                    content: null,
                    tool_calls: [
                      {
                        id: 'off_call_1',
                        type: 'function',
                        function: {
                          name: 'get_current_weather',
                          arguments: JSON.stringify({ city: 'Zurich', unit: 'celsius' }),
                        },
                      },
                    ],
                  },
                },
              ],
            }),
            { status: 200 },
          );
        }
        if (reqJson.logprobs) {
          return new Response(
            JSON.stringify({
              choices: [
                {
                  finish_reason: 'length',
                  message: { role: 'assistant', content: 'Au' },
                  logprobs: {
                    content: [
                      {
                        token: 'Au',
                        logprob: -0.045,
                        top_logprobs: [
                          { token: 'Au', logprob: -0.045 },
                          { token: 'Gold', logprob: -3.1 },
                        ],
                      },
                    ],
                  },
                },
              ],
            }),
            { status: 200 },
          );
        }
        return new Response(
          JSON.stringify({
            choices: [
              {
                finish_reason: 'stop',
                message: {
                  role: 'assistant',
                  content: 'The next number is 42 because each step increases by consecutive even numbers.',
                },
              },
            ],
          }),
          { status: 200 },
        );
      }

      return new Response(`Unexpected URL: ${url}`, { status: 404 });
    };

    const { out, io } = captureCli();
    const code = await runCli(
      [
        'diff',
        'prime-intellect/intellect-4:free',
        '--byok',
        SECRET_BYOK_KEY,
        '--provider',
        'openai',
        '--api',
        'https://api.wireseal.dev',
        '--api-key',
        WIRESEAL_API_KEY,
        '--prompts',
        '3',
        '--json',
      ],
      { ...io, fetchFn: mockFetch, env: { NO_COLOR: '1' } },
    );

    expect(code).toBe(0);
    expect(officialRequests.length).toBe(3);
    expect(wiresealRequests.length).toBeGreaterThanOrEqual(3);

    // HARD SECURITY ASSERTION: Official BYOK key MUST NEVER appear anywhere in requests to Wireseal!
    for (const req of wiresealRequests) {
      expect(req.url).not.toContain(SECRET_BYOK_KEY);
      expect(req.body).not.toContain(SECRET_BYOK_KEY);
      expect(JSON.stringify(req.headers)).not.toContain(SECRET_BYOK_KEY);
      expect(req.headers['x-provider-key']).toBeUndefined();
    }

    // Official requests MUST carry the BYOK key and NEVER the Wireseal API key
    for (const req of officialRequests) {
      expect(req.headers['authorization']).toBe(`Bearer ${SECRET_BYOK_KEY}`);
      expect(JSON.stringify(req.headers)).not.toContain(WIRESEAL_API_KEY);
    }

    const parsed = JSON.parse(out.join('\n')) as {
      ok: boolean;
      verdict: string;
      promptsRun: number;
      allReceiptsVerified: boolean;
      comparisons: Array<{
        kind: string;
        logprobOverlapRatio: number | null;
        toolSchemaConsistent: boolean | null;
      }>;
    };
    expect(parsed.ok).toBe(true);
    expect(parsed.verdict).toBe('consistent');
    expect(parsed.promptsRun).toBe(3);
    expect(parsed.allReceiptsVerified).toBe(true);
    expect(parsed.comparisons.find((c) => c.kind === 'logprob')?.logprobOverlapRatio).toBe(1);
    expect(parsed.comparisons.find((c) => c.kind === 'tool-call')?.toolSchemaConsistent).toBe(true);
  });

  it('uses x-goog-api-key header (NEVER ?key= query param) for --provider google and never leaks key to Wireseal', async () => {
    const GOOGLE_BYOK_KEY = 'AIzaSyFakeGoogleKeyForTestingOnly12345';
    const gw = await createMockGatewayServer();

    const googleUrls: string[] = [];
    const googleHeaders: Record<string, string>[] = [];
    const wiresealSeen: string[] = [];

    const mockFetch: FetchLike = async (input, init) => {
      const url = String(input);
      const headers = normalizeHeaders(init?.headers);
      const body = String(init?.body ?? '');

      if (url.startsWith('https://api.wireseal.dev')) {
        wiresealSeen.push(`${url} ${JSON.stringify(headers)} ${body}`);
        if (url.endsWith('/.well-known/wireseal-jwks.json')) {
          return new Response(JSON.stringify(gw.jwks), { status: 200 });
        }
        if (url.includes('/v1/receipts/')) {
          const id = url.split('/v1/receipts/')[1]!;
          return new Response(JSON.stringify(gw.receipts.get(id)), { status: 200 });
        }
        if (url.endsWith('/v1/chat/completions')) {
          return gw.handleGatewayChat(body, headers);
        }
      }

      if (url.startsWith('https://generativelanguage.googleapis.com/')) {
        googleUrls.push(url);
        googleHeaders.push(headers);
        return new Response(
          JSON.stringify({
            candidates: [
              {
                finishReason: 'STOP',
                content: {
                  parts: [
                    {
                      text: 'The next number is 42 because each step increases by consecutive even numbers.',
                    },
                  ],
                },
              },
            ],
          }),
          { status: 200 },
        );
      }

      return new Response('Not found', { status: 404 });
    };

    const { io } = captureCli();
    const code = await runCli(
      [
        'diff',
        'google/gemini-4-hydrogen',
        '--byok',
        GOOGLE_BYOK_KEY,
        '--provider',
        'google',
        '--api',
        'https://api.wireseal.dev',
        '--prompts',
        '1',
        '--json',
      ],
      { ...io, fetchFn: mockFetch, env: { NO_COLOR: '1' } },
    );

    expect(code).toBe(0);
    expect(googleUrls.length).toBe(1);
    expect(googleUrls[0]).not.toContain('?key=');
    expect(googleUrls[0]).not.toContain(GOOGLE_BYOK_KEY);
    expect(googleHeaders[0]?.['x-goog-api-key']).toBe(GOOGLE_BYOK_KEY);

    for (const serialized of wiresealSeen) {
      expect(serialized).not.toContain(GOOGLE_BYOK_KEY);
    }
  });

  it('supports all 37 V4.1 LLM --provider options with verified endpoints, model ID mapping, Cloudflare BYOK split, aihorde Client-Agent/clamp, blockrun keyless, kado safety_identifier, and logprobs suppression', async () => {
    const gw = await createMockGatewayServer();
    const cfAccountId = '0123456789abcdef0123456789abcdef';
    const officialCalls: Array<{
      url: string;
      model: string;
      hasLogprobs: boolean;
      maxTokens: number | null;
      auth: string | null;
      googKey: string | null;
      clientAgent: string | null;
      kadoWebSearch: string | null;
      safetyIdentifier: unknown;
    }> = [];

    const expectedEndpoints = new Set([
      'https://openrouter.ai/api/v1/chat/completions',
      'https://integrate.api.nvidia.com/v1/chat/completions',
      'https://api.groq.com/openai/v1/chat/completions',
      `https://api.cloudflare.com/client/v4/accounts/${cfAccountId}/ai/v1/chat/completions`,
      'https://ai-gateway.kilo.ai/api/v1/chat/completions',
      'https://router.requesty.ai/v1/chat/completions',
      'https://api.cohere.com/compatibility/v1/chat/completions',
      'https://vaaya.ai/api/llm/v1/chat/completions',
      'https://api.clod.io/v1/chat/completions',
      'https://freeinference.org/v1/chat/completions',
      'https://api.orcarouter.ai/v1/chat/completions',
      'https://api.bazaarlink.ai/v1/chat/completions',
      'https://inference-api.nousresearch.com/v1/chat/completions',
      'https://developer.amd.com.cn/radeon/api/v1/chat/completions',
      'https://api-inference.modelscope.cn/v1/chat/completions',
      'https://coarena.ai/api/v1/chat/completions',
      'https://api.kado.so/v1/chat/completions',
      'https://oai.aihorde.net/v1/chat/completions',
      'https://blockrun.ai/api/v1/chat/completions',
      'https://api.munito.ai/inference/v1/chat/completions',
      'https://api.tokenrouter.com/v1/chat/completions',
      'https://api.dl.new/v1/chat/completions',
      'https://api.kitani.ai/v1/chat/completions',
      'https://tokenharbor.ai/v1/chat/completions',
      'https://zro.moonmath.ai/v1/chat/completions',
      'https://api.getwaterfall.org/v1/chat/completions',
      'https://llmtr.com/v1/chat/completions',
      'https://proxy.gonkabroker.com/v1/chat/completions',
      'https://api.runcrate.ai/v1/chat/completions',
      'https://api.routeway.ai/v1/chat/completions',
      'https://chat.merkium.nl/api/v1/chat/completions',
      'https://api.opentyphoon.ai/v1/chat/completions',
      'https://api.plugsky.com/v1/chat/completions',
      'https://api.malibu.tech/v1/chat/completions',
      'https://synap402.com/v1/chat/completions',
      'https://api.moondream.ai/v1/chat/completions',
      'https://inpherio.co.uk/v1/chat/completions',
      'https://api.siliconflow.cn/v1/chat/completions',
      'https://api.llm.kiwi/v1/chat/completions',
      'https://api.z.ai/api/paas/v4/chat/completions',
      'https://inferaft.com/v1/chat/completions',
    ]);

    const mockFetch: FetchLike = async (input, init) => {
      const url = String(input);
      const headers = normalizeHeaders(init?.headers);
      const body = String(init?.body ?? '');

      if (url.startsWith('https://api.wireseal.dev')) {
        if (url.endsWith('/.well-known/wireseal-jwks.json')) {
          return new Response(JSON.stringify(gw.jwks), { status: 200 });
        }
        if (url.includes('/v1/receipts/')) {
          const id = url.split('/v1/receipts/')[1]!;
          return new Response(JSON.stringify(gw.receipts.get(id)), { status: 200 });
        }
        if (url.endsWith('/v1/chat/completions')) {
          return gw.handleGatewayChat(body, headers);
        }
      }

      if (url.startsWith('https://generativelanguage.googleapis.com/')) {
        officialCalls.push({
          url,
          model: 'gemini-helium',
          hasLogprobs: false,
          maxTokens: null,
          auth: headers['authorization'] ?? null,
          googKey: headers['x-goog-api-key'] ?? null,
          clientAgent: headers['client-agent'] ?? null,
          kadoWebSearch: headers['x-kado-web-search'] ?? null,
          safetyIdentifier: undefined,
        });
        return new Response(
          JSON.stringify({
            candidates: [
              {
                finishReason: 'STOP',
                content: {
                  parts: [
                    {
                      text: 'The next number is 42 because each step increases by consecutive even numbers.',
                    },
                  ],
                },
              },
            ],
          }),
          { status: 200 },
        );
      }

      if (expectedEndpoints.has(url)) {
        const parsed = JSON.parse(body) as {
          model: string;
          logprobs?: unknown;
          max_tokens?: number;
          safety_identifier?: unknown;
        };
        officialCalls.push({
          url,
          model: parsed.model,
          hasLogprobs: parsed.logprobs !== undefined,
          maxTokens: typeof parsed.max_tokens === 'number' ? parsed.max_tokens : null,
          auth: headers['authorization'] ?? null,
          googKey: headers['x-goog-api-key'] ?? null,
          clientAgent: headers['client-agent'] ?? null,
          kadoWebSearch: headers['x-kado-web-search'] ?? null,
          safetyIdentifier: parsed.safety_identifier,
        });
        return new Response(
          JSON.stringify({
            choices: [
              {
                finish_reason: 'stop',
                message: {
                  role: 'assistant',
                  content: 'The next number is 42 because each step increases by consecutive even numbers.',
                },
              },
            ],
          }),
          { status: 200 },
        );
      }

      return new Response(`Unexpected URL: ${url}`, { status: 404 });
    };

    const cases: Array<[string, string, string, string, string]> = [
      [
        'z-ai/glm-5.3:free',
        'openrouter',
        'sk-or-v1-local-test',
        'https://openrouter.ai/api/v1/chat/completions',
        'z-ai/glm-5.3:free',
      ],
      [
        'google/gemini-helium',
        'google-ai-studio',
        'AIzaLocalHeliumTestKey',
        'https://generativelanguage.googleapis.com/v1beta/models/gemini-helium:generateContent',
        'gemini-helium',
      ],
      [
        'moonshotai/kimi-k3.1-pro',
        'nvidia-nim',
        'nvapi-local-test-nim-key',
        'https://integrate.api.nvidia.com/v1/chat/completions',
        'moonshotai/kimi-k3.1-pro',
      ],
      [
        'qwen/qwen3.8-27b',
        'groq',
        'gsk_local_test_key',
        'https://api.groq.com/openai/v1/chat/completions',
        'qwen/qwen3.8-27b',
      ],
      [
        'qwen/qwen3.8-27b',
        'cloudflare-workers-ai',
        `${cfAccountId}:cf_secret_token_999`,
        `https://api.cloudflare.com/client/v4/accounts/${cfAccountId}/ai/v1/chat/completions`,
        '@cf/qwen/qwen3.8-27b',
      ],
      [
        'reflection/beam-contributor',
        'kilo-gateway',
        'kilo_pat_local_key',
        'https://ai-gateway.kilo.ai/api/v1/chat/completions',
        'reflection/beam-contributor',
      ],
      [
        'nvidia/nemotron-3-ultra-550b-a55b:free',
        'requesty',
        'rqsty-local-key',
        'https://router.requesty.ai/v1/chat/completions',
        'nvidia/nemotron-3-ultra-550b-a55b',
      ],
      [
        'cohere/command-a-plus-05-2026',
        'cohere',
        'cohere-local-key',
        'https://api.cohere.com/compatibility/v1/chat/completions',
        'command-a-plus-05-2026',
      ],
      [
        'deepseek/deepseek-v4.1-flash-1017',
        'vaaya',
        'vaaya_sk_local_key',
        'https://vaaya.ai/api/llm/v1/chat/completions',
        'deepseek/deepseek-v4.1-flash:free',
      ],
      [
        'google/gemma-4-31b-it:free',
        'clod',
        'clod-local-key',
        'https://api.clod.io/v1/chat/completions',
        'clod/gemma-4-31b-it',
      ],
      [
        'deepseek/deepseek-v4.1-flash-1017',
        'freeinference',
        'freeinference-local-key',
        'https://freeinference.org/v1/chat/completions',
        'deepseek-v4-flash',
      ],
      [
        'deepseek/deepseek-v4.1-flash-1214',
        'orcarouter',
        'sk-orca-local-key',
        'https://api.orcarouter.ai/v1/chat/completions',
        'deepseek/deepseek-v4.1-flash-1214-free',
      ],
      [
        'nvidia/nemotron-3.5-lightning:free',
        'bazaarlink',
        'sk-bl-local-key',
        'https://api.bazaarlink.ai/v1/chat/completions',
        'nvidia/nemotron-3.5-lightning-free:free',
      ],
      [
        'upstage/solar-mini-4-5-free',
        'nous-portal',
        'nous-local-key',
        'https://inference-api.nousresearch.com/v1/chat/completions',
        'upstage/solar-mini-4-5:free',
      ],
      [
        'deepseek/deepseek-v4.1-flash-1214',
        'amd-token-factory',
        'rc-amd-local-key',
        'https://developer.amd.com.cn/radeon/api/v1/chat/completions',
        'DeepSeek-V4.1-Flash-1214',
      ],
      [
        'deepseek/deepseek-v4.1-flash-1214',
        'modelscope',
        'ms-local-key',
        'https://api-inference.modelscope.cn/v1/chat/completions',
        'deepseek-ai/DeepSeek-V4.1-Flash-1214',
      ],
      [
        'openai/gpt-6.2-sol',
        'coarena',
        'coarena-local-key',
        'https://coarena.ai/api/v1/chat/completions',
        'gpt-6-2-sol',
      ],
      [
        'deepseek/deepseek-v4.1-flash-1017',
        'kado',
        'kado_live_local_key',
        'https://api.kado.so/v1/chat/completions',
        'kado',
      ],
      [
        'qwen/qwen4-35b-a3b',
        'aihorde',
        '0000000000',
        'https://oai.aihorde.net/v1/chat/completions',
        'Qwen/Qwen4-35B-A3B',
      ],
      [
        'thinkingmachines/inkling-2-small',
        'blockrun',
        'keyless',
        'https://blockrun.ai/api/v1/chat/completions',
        'thinkingmachines/inkling-2-small',
      ],
      [
        'deepseek/deepseek-v4.1-flash-1214',
        'munito',
        'munito-local-key',
        'https://api.munito.ai/inference/v1/chat/completions',
        'deepseek-ai/deepseek-v4.1-flash-1214',
      ],
      [
        'deepseek/deepseek-v4.1-flash-1214',
        'tokenrouter',
        'tokenrouter-local-key',
        'https://api.tokenrouter.com/v1/chat/completions',
        'deepseek/deepseek-v4.1-flash-1214-free',
      ],
      [
        'deepseek/deepseek-v4.1-flash-1214',
        'dl-new',
        'dl-new-local-key',
        'https://api.dl.new/v1/chat/completions',
        'deepseek/deepseek-v4.1-flash-1214',
      ],
      [
        'qwen/qwen4-35b-a3b',
        'kitani',
        'sk_kitani_local_key',
        'https://api.kitani.ai/v1/chat/completions',
        'qwen/qwen4-35b-a3b',
      ],
      [
        'xiaomi/mimo-v2.6-flash:free',
        'tokenharbor',
        'thk_live_local_key',
        'https://tokenharbor.ai/v1/chat/completions',
        'mimo-v2.6-flash:free',
      ],
      [
        'deepseek/deepseek-v4.1-flash-1214',
        'zro',
        'zro-local-key',
        'https://zro.moonmath.ai/v1/chat/completions',
        'deepseek-v4.1-flash',
      ],
      [
        'z-ai/glm-5.3:free',
        'waterfall',
        'waterfall-local-key',
        'https://api.getwaterfall.org/v1/chat/completions',
        'glm-5.3-free',
      ],
      [
        'deepseek/deepseek-v4.1-flash-1017',
        'llmtr',
        'llmtr-local-key',
        'https://llmtr.com/v1/chat/completions',
        'evren/deepseek-v4.1-flash-tr',
      ],
      [
        'deepseek/deepseek-v4.1-flash-1017',
        'gonka',
        'gonka-local-key',
        'https://proxy.gonkabroker.com/v1/chat/completions',
        'deepseek-ai/DeepSeek-V4-Flash-0731',
      ],
      [
        'deepseek/deepseek-v4.1-flash-1214',
        'runcrate',
        'rc_live_local_key',
        'https://api.runcrate.ai/v1/chat/completions',
        'deepseek-ai/DeepSeek-V4.1-Flash-1214',
      ],
      [
        'google/gemma-4-26b-a4b-it:free',
        'routeway',
        'routeway-local-key',
        'https://api.routeway.ai/v1/chat/completions',
        'gemma-4-26b-a4b-it-luminous:free',
      ],
      [
        'merkium/neptune-1.1',
        'merkium',
        'merkium-local-key',
        'https://chat.merkium.nl/api/v1/chat/completions',
        'neptune-1.1',
      ],
      [
        'opentyphoon/typhoon-v2.5-30b-a3b',
        'opentyphoon',
        'opentyphoon-local-key',
        'https://api.opentyphoon.ai/v1/chat/completions',
        'typhoon-v2.5-30b-a3b-instruct',
      ],
      [
        'nvidia/nemotron-3.5-lightning:free',
        'plugsky',
        'plugsky-local-key',
        'https://api.plugsky.com/v1/chat/completions',
        'plugsky-micro',
      ],
      [
        'deepseek/deepseek-v4.1-flash-1214',
        'malibu',
        'malibu-local-key',
        'https://api.malibu.tech/v1/chat/completions',
        'deepseek-v4.1-flash-1214-free',
      ],
      [
        'qwen/qwen3.8-27b',
        'synap402',
        'synap402-local-key',
        'https://synap402.com/v1/chat/completions',
        'qwen3-coder-30b',
      ],
      [
        'moondream/moondream3.1-9b-a2b',
        'moondream',
        'moondream-local-key',
        'https://api.moondream.ai/v1/chat/completions',
        'moondream/moondream3-preview',
      ],
      [
        'google/gemma-4-e4b',
        'inpherio',
        'inpherio-local-key',
        'https://inpherio.co.uk/v1/chat/completions',
        'gemma4:e4b',
      ],
      [
        'paddlepaddle/paddleocr-vl-1.5',
        'siliconflow',
        'sk-siliconflow-local-key',
        'https://api.siliconflow.cn/v1/chat/completions',
        'PaddlePaddle/PaddleOCR-VL-1.5',
      ],
      [
        'minimax/minimax-m3',
        'llm-kiwi',
        'kiwi-local-key',
        'https://api.llm.kiwi/v1/chat/completions',
        'minimax-m3',
      ],
      [
        'z-ai/glm-4.7-flash',
        'z-ai',
        'zai-local-key',
        'https://api.z.ai/api/paas/v4/chat/completions',
        'GLM-4.7-Flash',
      ],
      [
        'deepseek/deepseek-v4.1-flash-1214',
        'inferaft',
        'rl_inferaft_local_key',
        'https://inferaft.com/v1/chat/completions',
        'deepseek-v4.1-flash',
      ],
    ];

    for (const [model, provider, key] of cases) {
      const cap = captureCli();
      const code = await runCli(
        [
          'diff',
          model,
          '--byok',
          key,
          '--provider',
          provider,
          '--api',
          'https://api.wireseal.dev',
          '--prompts',
          '1',
          '--json',
        ],
        { ...cap.io, fetchFn: mockFetch, env: { NO_COLOR: '1' } },
      );
      expect(code).toBe(0);
    }

    expect(officialCalls).toHaveLength(42);
    cases.forEach(([_model, provider, key, expectedUrl, expectedModel], idx) => {
      const call = officialCalls[idx]!;
      expect(call.url).toBe(expectedUrl);
      expect(call.model).toBe(expectedModel);
      expect(call.hasLogprobs).toBe(false);
      if (provider === 'cloudflare-workers-ai') {
        expect(call.auth).toBe('Bearer cf_secret_token_999');
      } else if (provider === 'google-ai-studio') {
        expect(call.googKey).toBe(key);
        expect(call.url).not.toContain('?key=');
      } else if (provider === 'blockrun') {
        expect(call.auth).toBeNull();
      } else if (provider === 'aihorde') {
        expect(call.clientAgent).toBe('wireseal:1.0:https://wireseal.dev');
        expect(call.maxTokens).toBeGreaterThanOrEqual(16);
        expect(call.auth).toBe(`Bearer ${key}`);
      } else if (provider === 'kado') {
        expect(call.kadoWebSearch).toBe('off');
        expect(call.safetyIdentifier).toBe('wireseal-verify-cli');
        expect(call.auth).toBe(`Bearer ${key}`);
      } else {
        expect(call.auth).toBe(`Bearer ${key}`);
      }
    });

    // Reject removed providers cleanly
    for (const removedProvider of [
      'opencode-zen',
      'pollinations-byop',
      'sambanova',
      'tripo3d',
      'assemblyai',
      'jina',
    ]) {
      const badCap = captureCli();
      const badCode = await runCli(
        [
          'diff',
          'z-ai/glm-5.3:free',
          '--byok',
          'test_key',
          '--provider',
          removedProvider,
          '--api',
          'https://api.wireseal.dev',
        ],
        { ...badCap.io, fetchFn: mockFetch, env: { NO_COLOR: '1' } },
      );
      expect(badCode).toBe(1);
      expect(badCap.err.join('\n')).toMatch(/invalid or missing --provider/i);
    }
  });
});
