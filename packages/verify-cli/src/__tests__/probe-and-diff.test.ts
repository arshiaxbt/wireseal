import { describe, expect, it } from 'vitest';
import {
  buildJwks,
  exportPublicJwk,
  generateEd25519KeyPair,
  generateReceiptId,
  HEADER_WIRESEAL_MODEL_REQUESTED,
  HEADER_WIRESEAL_MODEL_SERVED,
  HEADER_WIRESEAL_PERSIST_RECEIPT,
  HEADER_WIRESEAL_PROOF_TIER,
  HEADER_WIRESEAL_RECEIPT_ID,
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

  it('supports all 9 canonical --provider options with verified endpoints, model ID mapping, and logprobs suppression', async () => {
    const gw = await createMockGatewayServer();
    const officialCalls: Array<{ url: string; model: string; hasLogprobs: boolean }> = [];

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

      if (
        url === 'https://integrate.api.nvidia.com/v1/chat/completions' ||
        url === 'https://gen.pollinations.ai/v1/chat/completions' ||
        url === 'https://ai-gateway.kilo.ai/api/v1/chat/completions' ||
        url === 'https://api.cohere.com/compatibility/v1/chat/completions' ||
        url === 'https://api.z.ai/api/paas/v4/chat/completions' ||
        url === 'https://api.sambanova.ai/v1/chat/completions'
      ) {
        const parsed = JSON.parse(body) as { model: string; logprobs?: unknown };
        officialCalls.push({ url, model: parsed.model, hasLogprobs: parsed.logprobs !== undefined });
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

    const cases: Array<[string, string, string]> = [
      ['moonshotai/kimi-k3.1-pro', 'nvidia-nim', 'nvapi-local-test-nim-key'],
      ['openai/gpt-6.2-astra', 'pollinations-byop', 'sk_local_pollinations_key'],
      ['subquadratic/subq-savant-1.4', 'kilo-gateway', 'kilo_pat_local_key'],
      ['cohere/command-a-plus-05-2026', 'cohere', 'cohere-local-trial-key'],
      ['z-ai/glm-4.7-flash', 'z-ai', 'zai-local-key'],
      ['z-ai/glm-5.3:free', 'sambanova', 'samba-local-key'],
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

    expect(officialCalls).toEqual([
      {
        url: 'https://integrate.api.nvidia.com/v1/chat/completions',
        model: 'moonshotai/kimi-k3.1-pro',
        hasLogprobs: false,
      },
      {
        url: 'https://gen.pollinations.ai/v1/chat/completions',
        model: 'openai/gpt-6.2-astra',
        hasLogprobs: false,
      },
      {
        url: 'https://ai-gateway.kilo.ai/api/v1/chat/completions',
        model: 'subquadratic/subq-savant-1.4',
        hasLogprobs: false,
      },
      {
        url: 'https://api.cohere.com/compatibility/v1/chat/completions',
        model: 'command-a-plus-05-2026',
        hasLogprobs: false,
      },
      {
        url: 'https://api.z.ai/api/paas/v4/chat/completions',
        model: 'glm-4.7-flash',
        hasLogprobs: false,
      },
      {
        url: 'https://api.sambanova.ai/v1/chat/completions',
        model: 'GLM-5.3',
        hasLogprobs: false,
      },
    ]);

    // Reject removed opencode-zen provider cleanly
    const badCap = captureCli();
    const badCode = await runCli(
      [
        'diff',
        'z-ai/glm-5.3:free',
        '--byok',
        'oc_key',
        '--provider',
        'opencode-zen',
        '--api',
        'https://api.wireseal.dev',
      ],
      { ...badCap.io, fetchFn: mockFetch, env: { NO_COLOR: '1' } },
    );
    expect(badCode).toBe(1);
    expect(badCap.err.join('\n')).toMatch(/invalid or missing --provider/i);
  });
});
