// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ALL_MODELS, type WiresealModel } from '@wireseal/shared/models';
import { parseGatewayTestReply } from '@/lib/gateway-test';
import { isNonReasoningPingModel, selectCompatiblePingModel } from '@/lib/gateway-ping-model';

const { mockHeaders, mockActor, mockCreds } = vi.hoisted(() => ({
  mockHeaders: new Headers(),
  mockActor: { userId: 'demo_user_1', isDemo: true, email: 'demo@wireseal.dev' },
  mockCreds: [] as Array<{ provider: string; credentialType: string; expiresAt: string | null }>,
}));

vi.mock('next/headers', () => ({ headers: async () => mockHeaders }));
vi.mock('@/lib/csrf', () => ({ checkCookieMutationCsrf: async () => null }));
vi.mock('@/lib/pool-preferences', () => ({ readPoolPreferences: async () => [] }));
vi.mock('@/lib/runtime-env', () => ({
  getCloudflareEnv: async () => null,
  getGatewayServiceBinding: async () => null,
}));
vi.mock('@/lib/credentials-store', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/credentials-store')>();
  return {
    ...actual,
    resolveCredentialActor: async () => mockActor,
    listUserCredentials: async () => mockCreds,
    readRuntimeEnvVar: async (name: string) =>
      name === 'NEXT_PUBLIC_API_BASE_URL' ? 'https://gateway.test' : undefined,
  };
});

import { POST as postKey } from '@/app/api/keys/route';
import { WIRESEAL_HEADERS } from '@wireseal/shared/headers';
import { sha256Hex } from '@wireseal/shared/crypto/receipt';

function firstCall(fields: Record<string, unknown> = {}) {
  return postKey(new Request('https://wireseal.dev/api/keys', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'ping', firstRequest: true, apiKey: crypto.randomUUID(), ...fields }),
  }));
}

function modelFixture(
  overrides: Partial<WiresealModel> &
    Pick<WiresealModel, 'id' | 'name' | 'category' | 'description'>,
): WiresealModel {
  const base = ALL_MODELS[0]!;
  return {
    ...base,
    routes: [
      {
        provider: 'cloudflare-workers-ai',
        upstreamModelId: overrides.id,
        priority: 1,
        privacyPolicy: 'zdr',
        zeroKyc: false,
        requiresUserCredential: true,
        supportsLogprobs: false,
        probeTrack: 'track-b-behavioral',
      },
    ],
    ...overrides,
  };
}

describe('First Verified Request empty-completion regression', () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    mockCreds.length = 0;
  });

  it.each([true, false])('keeps an explicit route and modifiers on failure (first request %s)', async firstRequest => {
    mockCreds.push({ provider: 'cloudflare-workers-ai', credentialType: 'byok', expiresAt: null });
    const model = 'qwen/qwen3.8-27b:redact:zdr';
    const calls: unknown[] = [];
    vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
      const headers = new Headers(init.headers);
      calls.push({
        model: JSON.parse(String(init.body)).model,
        strict: headers.get(WIRESEAL_HEADERS.ZDR_ONLY),
        fallback: headers.get(WIRESEAL_HEADERS.ALLOW_FALLBACK) === 'true',
      });
      return Response.json({ error: { code: 'zdr_route_unavailable' } }, { status: 422 });
    });
    const response = await firstCall({ model, firstRequest });
    expect(response.status).toBe(422);
    expect(calls).toEqual([{ model, strict: 'true', fallback: false }]);
    expect(await response.json()).toMatchObject({ connected: false, code: 'zdr_route_unavailable' });
  });

  it.each([
    [429, 'user_rpm_exceeded', '12', 3, '12', undefined],
    [429, 'untrusted code', null, 8, '8', undefined],
    [429, 'untrusted code', 'tomorrow', -2, null, undefined],
    [503, 'quota_coordinator_unavailable', '1', null, '1', 'quota_coordinator_unavailable'],
    [400, 'user_credential_required', null, null, null, 'user_credential_required'],
  ] as const)('forwards only setup failure details (%s %s %s)', async (status, code, retry, seconds, expected, known) => {
    vi.stubGlobal('fetch', async () => Response.json({ error: { code, retry_after: seconds } }, {
      status, headers: retry ? { 'Retry-After': retry } : {},
    }));
    const response = await firstCall({ model: 'wireseal/auto-code' });
    expect(response.status).toBe(status);
    expect(response.headers.get('Retry-After')).toBe(expected);
    expect((await response.json()).code).toBe(known);
  });

  it.each([
    [WIRESEAL_HEADERS.TOOL_SAFETY, 'malformed-json', 'invalid_tool_arguments'],
    [WIRESEAL_HEADERS.SILENT_SWAP, 'true', 'silent_swap'],
  ])('does not retry or report a connection for a text reply with %s=%s', async (header, value, code) => {
    const gateway = vi.fn(async () => Response.json({ choices: [{ message: { content: 'Connected.' } }] }, {
      headers: { [header]: value },
    }));
    vi.stubGlobal('fetch', gateway);
    const response = await firstCall();
    expect(response.status).toBe(502);
    expect(await response.json()).toMatchObject({ connected: false, code });
    expect(gateway).toHaveBeenCalledOnce();
  });

  it.each(['failed', 'skipped'])('keeps a successful reply without advertising a %s receipt', async persistence => {
    vi.stubGlobal('fetch', async () => Response.json({ choices: [{ message: { content: 'Connected.' } }] }, {
      headers: { [WIRESEAL_HEADERS.RECEIPT_ID]: 'fixture', [WIRESEAL_HEADERS.RECEIPT_PERSISTENCE]: persistence },
    }));
    const response = await firstCall({ model: 'wireseal/auto-code' });
    expect(response.status).toBe(200);
    const result = await response.json();
    expect(result).toMatchObject({ connected: true, receiptId: null });
    expect(result).not.toHaveProperty('requestSha256');
    expect(result).not.toHaveProperty('responseSha256');
  });

  it('returns the final exchange hashes without echoing bodies or waiting for receipt storage', async () => {
    let sent = '';
    const reply = ' { "choices": [{"message":{"content":"応答"}}]}\n';
    const id = crypto.randomUUID();
    const gateway = vi.fn(async (_url: string, init?: RequestInit) => {
      sent = String(init?.body);
      return new Response(reply, { headers: {
        [WIRESEAL_HEADERS.RECEIPT_ID]: id, [WIRESEAL_HEADERS.SIGNATURE]: 'fixture',
        [WIRESEAL_HEADERS.MODEL_REQUESTED]: 'wireseal/fast',
      } });
    });
    vi.stubGlobal('fetch', gateway);
    const model = 'wireseal/auto-code:redact';
    const response = await firstCall({ model });
    const body = await response.text();
    expect(JSON.parse(body)).toMatchObject({
      connected: true, receiptId: id, modelRequested: model, signature: 'fixture',
      modelRequestedHeader: 'wireseal/fast',
      requestSha256: await sha256Hex(sent), responseSha256: await sha256Hex(reply),
    });
    expect(gateway).toHaveBeenCalledOnce();
    expect(body).not.toContain('Reply with');
    expect(body).not.toContain('応答');
  });

  it('prefers non-reasoning fast models over hybrid reasoning/thinking fast models', () => {
    const hybrid = modelFixture({
      id: 'test/hybrid-fast',
      name: 'Hybrid Thinking Fast',
      category: 'fast',
      description: 'Fast model with reasoning mode.',
    });
    const plain = modelFixture({
      id: 'test/plain-fast',
      name: 'Plain Fast',
      category: 'fast',
      description: 'Compact model for quick text extraction and tool calls.',
    });
    expect(isNonReasoningPingModel(hybrid)).toBe(false);
    expect(isNonReasoningPingModel(plain)).toBe(true);
    expect(selectCompatiblePingModel(['cloudflare-workers-ai'], true, {}, undefined, [hybrid, plain])?.id).toBe(
      'test/plain-fast',
    );
  });

  it('parses string and OpenAI-style text array content while rejecting empty/reasoning-only replies', () => {
    expect(parseGatewayTestReply({ choices: [{ message: { content: 'Connected.' } }] }).content).toBe(
      'Connected.',
    );
    expect(
      parseGatewayTestReply({
        choices: [
          {
            message: {
              content: [
                { type: 'image_url', image_url: { url: 'https://example.invalid/a.png' } },
                { type: 'text', text: 'Connected.' },
              ],
            },
          },
        ],
      }).content,
    ).toBe('Connected.');
    expect(
      parseGatewayTestReply({
        choices: [{ message: { content: '', reasoning_content: 'thinking forever' } }],
      }).content,
    ).toBeNull();
    expect(
      parseGatewayTestReply({
        choices: [{ message: { content: [{ type: 'text', text: '   ' }] } }],
      }).content,
    ).toBeNull();
  });

  it('sends max_tokens: 512 on firstRequest and transparently retries with 1024 on HTTP 200 empty content', async () => {
    const calls: Array<{ model: string; max_tokens: number; prompt: string }> = [];
    vi.stubGlobal('fetch', async (_url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as {
        model: string;
        max_tokens: number;
        messages: Array<{ content: string }>;
      };
      calls.push({
        model: body.model,
        max_tokens: body.max_tokens,
        prompt: body.messages[0]?.content ?? '',
      });
      if (calls.length === 1) {
        return new Response(
          JSON.stringify({
            choices: [{ message: { content: '', reasoning_content: 'spent budget thinking' } }],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: 'Connected.' } }],
        }),
        {
          status: 200,
          headers: {
            'Content-Type': 'application/json',
            'x-wireseal-upstream-provider': 'cloudflare',
            'x-wireseal-model-served': body.model,
            'x-wireseal-zdr-enforced': 'true',
          },
        },
      );
    });

    const res = await postKey(
      new Request('https://wireseal.dev/api/keys', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'ping',
          firstRequest: true,
          zdrOnly: false,
          apiKey: 'wsl_live_test_first_request_key_1234',
        }),
      }),
    );

    const json = (await res.json()) as { connected: boolean; upstreamProvider?: string };
    expect(res.status).toBe(200);
    expect(json.connected).toBe(true);
    expect(calls).toHaveLength(2);
    expect(calls[0]?.max_tokens).toBe(512);
    expect(calls[0]?.prompt).toBe('Reply with exactly: Connected.');
    expect(calls[1]?.max_tokens).toBe(1024);
    expect(calls[1]?.model).not.toBe(calls[0]?.model);
  });
});
