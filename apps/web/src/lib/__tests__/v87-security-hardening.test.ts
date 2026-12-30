// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync } from 'node:fs';
import { liveProofReceipt } from './live-proof-fixture';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { generateAesGcmMasterKeyBase64, sha256Hex, WIRESEAL_HEADERS } from '@wireseal/shared';
import type { CloudflareKvBinding, WiresealCloudflareEnv } from '../runtime-env';

const {
  mockCreateNeonHttpDb,
  mockGetAuth,
  mockGetCloudflareEnv,
  mockGetCloudflareExecutionContext,
  mockGetGatewayServiceBinding,
  mockNextHeadersState,
} = vi.hoisted(() => ({
  mockCreateNeonHttpDb: vi.fn(),
  mockGetAuth: vi.fn(),
  mockGetCloudflareEnv: vi.fn<() => Promise<WiresealCloudflareEnv | null>>(async () => null),
  mockGetCloudflareExecutionContext: vi.fn(async () => null),
  mockGetGatewayServiceBinding: vi.fn(async () => null),
  mockNextHeadersState: { current: new Headers() },
}));

vi.mock('next/headers', () => ({
  headers: async () => mockNextHeadersState.current,
}));

vi.mock('@wireseal/db', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@wireseal/db')>();
  return {
    ...actual,
    createNeonHttpDb: (...args: unknown[]) => mockCreateNeonHttpDb(...args),
  };
});

vi.mock('../auth', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../auth')>();
  return {
    ...actual,
    getAuth: (...args: unknown[]) => mockGetAuth(...args),
  };
});

vi.mock('../runtime-env', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../runtime-env')>();
  return {
    ...actual,
    getCloudflareEnv: () => mockGetCloudflareEnv(),
    getCloudflareExecutionContext: () => mockGetCloudflareExecutionContext(),
    getGatewayServiceBinding: () => mockGetGatewayServiceBinding(),
  };
});

import {
  refreshStoredOAuthEnvelope,
  resolveCredentialActor,
} from '../credentials-store';
import { checkCookieMutationCsrf } from '../csrf';
import { registerDynamicMcpClient } from '../mcp-oauth';
import {
  getWiresealDirectoryData,
  resetWiresealDirectoryCacheForTests,
} from '../wireseal-data';
import { parseMarkdownBlocks } from '@/components/chat/chat-markdown';
import { POST as postMcpRevoke } from '@/app/api/oauth/mcp/revoke/route';
import { POST as postVerifyLive } from '@/app/api/verify/live/route';
import { POST as postVerifyLiveBatch } from '@/app/api/verify/live/batch/route';
import { POST as postClearCooldowns } from '@/app/api/account/cooldowns/clear/route';
import { DELETE as deleteKeys, PATCH as patchKeys } from '@/app/api/keys/route';
import { POST as postCredentialsTest } from '@/app/api/credentials/test/route';
import { GET as getKeyTelemetry } from '@/app/api/keys/telemetry/route';

function createMockKv(): CloudflareKvBinding & {
  readonly deleted: string[];
  readonly failDelete: { value: boolean };
} {
  const deleted: string[] = [];
  const failDelete = { value: false };
  return {
    deleted,
    failDelete,
    async get() {
      return null;
    },
    async put() {},
    async delete(key: string) {
      if (failDelete.value) {
        throw new Error('kv down');
      }
      deleted.push(key);
    },
  };
}

describe('Codex Audit #3 Security & Reliability Hardening (apps/web)', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    process.env = { ...originalEnv };
    delete process.env.DATABASE_URL;
    delete process.env.ENVIRONMENT;
    delete process.env.VERCEL_ENV;
    delete process.env.WIRESEAL_BYOK_MASTER_KEY;
    delete process.env.WIRESEAL_INTERNAL_SECRET;
    delete process.env.INTERNAL_VERIFIER_SECRET;
    delete process.env.VERIFIER_INTERNAL_URL;
    delete process.env.VERIFIER_URL;
    resetWiresealDirectoryCacheForTests();
    mockCreateNeonHttpDb.mockReset();
    mockGetAuth.mockReset();
    mockGetAuth.mockResolvedValue({
      api: { getSession: vi.fn(async () => null) },
    });
    mockGetCloudflareEnv.mockReset();
    mockGetCloudflareEnv.mockResolvedValue(null);
    mockGetCloudflareExecutionContext.mockReset();
    mockGetCloudflareExecutionContext.mockResolvedValue(null);
    mockGetGatewayServiceBinding.mockReset();
    mockGetGatewayServiceBinding.mockResolvedValue(null);
    mockNextHeadersState.current = new Headers({ host: 'wireseal.dev' });
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('#2: MCP revoke writes DB first, purges both KV namespaces, returns 503 on outage, and 200 for unknown tokens', async () => {
    const token = ['wsl', 'live', 'revoke', 'hardening', 'token', '9999'].join('_');
    const hash = await sha256Hex(token);

    // Missing DATABASE_URL -> 503 (never silently returns 200)
    const noDbRes = await postMcpRevoke(
      new Request('https://wireseal.dev/api/oauth/mcp/revoke', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token }),
      }),
    );
    expect(noDbRes.status).toBe(503);

    // Healthy DB + KV -> updates DB first and deletes both apikey:sha256: and apikey:
    process.env.DATABASE_URL = 'postgres://user:pass@neon.example/wireseal';
    const kv = createMockKv();
    mockGetCloudflareEnv.mockResolvedValue({ GATEWAY_KV: kv });

    const callOrder: string[] = [];
    const returning = vi.fn(async () => {
      callOrder.push('db');
      return [{ id: 'key_rev_1' }];
    });
    const setMock = vi.fn((vals: Record<string, unknown>) => {
      expect(vals.enabled).toBe(false);
      expect(vals.revokedAt).toBeInstanceOf(Date);
      return { where: vi.fn(() => ({ returning })) };
    });
    mockCreateNeonHttpDb.mockReturnValue({ update: vi.fn(() => ({ set: setMock })) });
    const origDelete = kv.delete!.bind(kv);
    kv.delete = vi.fn(async (key: string) => {
      callOrder.push(`kv:${key}`);
      return origDelete(key);
    });

    const okRes = await postMcpRevoke(
      new Request('https://wireseal.dev/api/oauth/mcp/revoke', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token }),
      }),
    );
    expect(okRes.status).toBe(200);
    expect(callOrder[0]).toBe('db');
    expect(kv.deleted).toContain(`apikey:sha256:${hash}`);
    expect(kv.deleted).toContain(`apikey:${hash}`);

    // Unknown token (0 DB rows updated) still returns HTTP 200 per RFC 7009 §2.2
    returning.mockResolvedValueOnce([]);
    const unknownRes = await postMcpRevoke(
      new Request('https://wireseal.dev/api/oauth/mcp/revoke', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token }),
      }),
    );
    expect(unknownRes.status).toBe(200);

    // KV deletion failure -> 503 (never swallowed)
    kv.failDelete.value = true;
    const kvFailRes = await postMcpRevoke(
      new Request('https://wireseal.dev/api/oauth/mcp/revoke', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token }),
      }),
    );
    expect(kvFailRes.status).toBe(503);
  });

  it('#3: /api/verify/live rejects ambiguous keys without upstreamOverride and mismatched provider keys without calling verifier', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    process.env.INTERNAL_VERIFIER_SECRET = 'ver_secret_test';
    process.env.VERIFIER_INTERNAL_URL = 'https://verifier.internal';

    const ambiguousRes = await postVerifyLive(
      new Request('https://wireseal.dev/api/verify/live', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          [WIRESEAL_HEADERS.PROVIDER_KEY]: 'generic_unprefixed_secret_value_12345',
        },
        body: JSON.stringify({
          modelId: 'z-ai/glm-5.3:free',
          nonce: 'nonce_ambiguous_12345',
        }),
      }),
    );
    expect(ambiguousRes.status).toBe(400);
    expect((await ambiguousRes.json()).code).toBe('provider_override_required');

    const mismatchRes = await postVerifyLive(
      new Request('https://wireseal.dev/api/verify/live', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          [WIRESEAL_HEADERS.PROVIDER_KEY]: 'gsk_test_groq_key_1234567890',
        },
        body: JSON.stringify({
          modelId: 'z-ai/glm-5.3:free',
          nonce: 'nonce_mismatch_12345',
          upstreamOverride: 'openrouter',
        }),
      }),
    );
    expect(mismatchRes.status).toBe(400);
    expect((await mismatchRes.json()).code).toBe('provider_key_mismatch');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each(['rpc', 'http'])('keeps strict live proof routing and receipt claims consistent over %s', async (transport) => {
    const modelId = 'google/gemma-4-26b-a4b-it:free';
    const forwarded: string[] = [];
    let attested = true;
    const respond = (input: { modelId: string; nonce: string }) => {
      forwarded.push(input.modelId);
      return {
        ok: true as const, passed: true, nonce: input.nonce,
        receipt: {
          ...liveProofReceipt(input.modelId, 'cloudflare-workers-ai'), zdrEnforced: attested,
        },
      };
    };
    if (transport === 'rpc') {
      mockGetCloudflareEnv.mockResolvedValue({ VERIFIER: { runLiveProof: async (req) => respond(req) } });
    } else {
      process.env.INTERNAL_VERIFIER_SECRET = 'fixture';
      process.env.VERIFIER_INTERNAL_URL = 'https://verifier.internal';
      vi.stubGlobal('fetch', async (_url: string, init: RequestInit) =>
        Response.json(respond(JSON.parse(String(init.body)))));
    }
    const post = (upstreamOverride: string, zdrOnly: boolean) => postVerifyLive(
      new Request('https://wireseal.dev/api/verify/live', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          [WIRESEAL_HEADERS.PROVIDER_KEY]:
            upstreamOverride === 'cloudflare-workers-ai'
              ? 'a1b2c3d4e5f60718293a4b5c6d7e8f90:cf_fixture'
              : 'fixture',
          'cf-connecting-ip': transport === 'rpc' ? '192.0.2.1' : '192.0.2.2',
        },
        body: JSON.stringify({
          modelId: zdrOnly ? modelId : modelId + ':zdr:fast',
          nonce: 'strict-proof-fixture', upstreamOverride, zdrOnly,
        }),
      }),
    );
    expect((await post('openrouter', false)).status).toBe(422);
    expect(forwarded).toEqual([]);
    const valid = await post('cloudflare-workers-ai', false);
    expect(valid.status).toBe(200);
    expect(await valid.json()).toMatchObject({ zdrEnforced: true });
    attested = false;
    const mismatch = await post('cloudflare-workers-ai', true);
    expect(mismatch.status).toBe(422);
    expect(forwarded).toEqual([modelId + ':zdr', modelId + ':zdr']);
  });

  it('#6: resolveCredentialActor forwards disableCookieCache to Better Auth getSession', async () => {
    const getSession = vi.fn(async () => ({ user: { id: 'usr_fresh_1' } }));
    mockGetAuth.mockResolvedValue({ api: { getSession } });

    const reqHeaders = new Headers({ host: 'wireseal.dev', cookie: 'better-auth.session_token=abc' });
    const actor = await resolveCredentialActor(reqHeaders, {
      requestUrl: new URL('https://wireseal.dev/api/keys'),
      disableCookieCache: true,
    });
    expect(actor).toEqual({ userId: 'usr_fresh_1', isDemo: false });
    expect(getSession).toHaveBeenCalledWith({
      headers: reqHeaders,
      query: { disableCookieCache: true },
    });
  });

  it('#9: checkCookieMutationCsrf blocks cross-origin/missing-origin and non-JSON cookie mutations', async () => {
    const url = new URL('https://wireseal.dev/api/credentials');

    const crossOriginHeaders = new Headers({
      host: 'wireseal.dev',
      origin: 'https://evil.example',
      cookie: 'better-auth.session_token=tok',
    });
    const crossOriginRes = await checkCookieMutationCsrf(
      new Request(url, { method: 'POST', headers: { 'Content-Type': 'application/json' } }),
      crossOriginHeaders,
      url,
    );
    expect(crossOriginRes?.status).toBe(403);

    const missingOriginHeaders = new Headers({
      host: 'wireseal.dev',
      cookie: 'better-auth.session_token=tok',
    });
    const missingOriginRes = await checkCookieMutationCsrf(
      new Request(url, { method: 'POST', headers: { 'Content-Type': 'application/json' } }),
      missingOriginHeaders,
      url,
    );
    expect(missingOriginRes?.status).toBe(403);

    const nonJsonHeaders = new Headers({
      host: 'wireseal.dev',
      origin: 'https://wireseal.dev',
      cookie: 'better-auth.session_token=tok',
    });
    const nonJsonRes = await checkCookieMutationCsrf(
      new Request(url, { method: 'POST', headers: { 'Content-Type': 'text/plain' } }),
      nonJsonHeaders,
      url,
    );
    expect(nonJsonRes?.status).toBe(415);

    const okRes = await checkCookieMutationCsrf(
      new Request(url, { method: 'POST', headers: { 'Content-Type': 'application/json' } }),
      nonJsonHeaders,
      url,
    );
    expect(okRes).toBeNull();

    const noCookieNoOrigin = await checkCookieMutationCsrf(
      new Request(url, { method: 'POST', headers: { 'Content-Type': 'application/json' } }),
      new Headers({ host: 'wireseal.dev' }),
      url,
    );
    expect(noCookieNoOrigin).toBeNull();
  });

  it('#10: auth.ts configures hashed magicLink tokens and blocks prod URL logging without Resend', () => {
    const authSrc = readFileSync(resolve(import.meta.dirname, '../auth.ts'), 'utf8');
    expect(authSrc).toContain("storeToken: 'hashed'");
    expect(authSrc).toContain("throw new APIError('SERVICE_UNAVAILABLE'");
  });

  it('#15: /api/keys PATCH returns 409 on concurrent hash conflict and DELETE uses atomic RETURNING', async () => {
    process.env.DATABASE_URL = 'postgres://user:pass@neon.example/wireseal';
    mockGetAuth.mockResolvedValue({
      api: { getSession: vi.fn(async () => ({ user: { id: 'usr_race_1' } })) },
    });

    const selectChain = {
      from: vi.fn(() => selectChain),
      where: vi.fn(() => selectChain),
      limit: vi.fn(async () => [
        {
          id: 'key_race_1',
          userId: 'usr_race_1',
          name: 'Race Key',
          key: 'old_hash_123',
          start: 'wsl_live_old',
          prefix: 'wsl_live_',
          enabled: true,
          revokedAt: null,
          createdAt: new Date(),
          lastRequest: null,
          requestCount: 0,
          expiresAt: null,
          rateLimitMax: 120,
          metadata: null,
        },
      ]),
    };
    const updateReturning = vi.fn<() => Promise<Array<{ id?: string; keyHash?: string }>>>(
      async () => [],
    );
    mockCreateNeonHttpDb.mockReturnValue({
      select: vi.fn(() => selectChain),
      update: vi.fn(() => ({
        set: vi.fn(() => ({
          where: vi.fn(() => ({ returning: updateReturning })),
        })),
      })),
    });

    const conflictRes = await patchKeys(
      new Request('https://wireseal.dev/api/keys', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: 'key_race_1', action: 'rotate' }),
      }),
    );
    expect(conflictRes.status).toBe(409);

    const kv = createMockKv();
    mockGetCloudflareEnv.mockResolvedValue({ GATEWAY_KV: kv });
    updateReturning.mockResolvedValueOnce([{ keyHash: 'actual_revoked_hash_456' }]);

    const delRes = await deleteKeys(
      new Request('https://wireseal.dev/api/keys', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: 'key_race_1' }),
      }),
    );
    expect(delRes.status).toBe(200);
    expect(kv.deleted).toContain('apikey:sha256:actual_revoked_hash_456');
    expect(kv.deleted).toContain('apikey:actual_revoked_hash_456');
  });

  it('#16: credential-bearing Worker fetches use redirect: manual and reject 3xx responses', async () => {
    const cancelSpy = vi.fn(async () => {});
    const mkRedirect = () => {
      const res = new Response(null, { status: 302, headers: { Location: 'https://evil.example/' } });
      Object.defineProperty(res, 'body', { value: { cancel: cancelSpy } });
      return res;
    };

    // OAuth refresh
    const refreshFetch = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      expect(init?.redirect).toBe('manual');
      return mkRedirect();
    });
    const refreshed = await refreshStoredOAuthEnvelope({
      envelope: {
        __wiresealOAuth: 1,
        provider: 'cloudflare-workers-ai',
        accessToken: 'cf_old',
        refreshToken: 'cf_rt',
        expiresAtMs: Date.now() - 10_000,
      },
      fetchImpl: refreshFetch,
    });
    expect(refreshed).toBeNull();
    expect(cancelSpy).toHaveBeenCalled();

    // credentials/test
    mockGetAuth.mockResolvedValue({
      api: { getSession: vi.fn(async () => ({ user: { id: 'usr_redir_1' } })) },
    });
    const fetchMock = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      expect(init?.redirect).toBe('manual');
      return mkRedirect();
    });
    vi.stubGlobal('fetch', fetchMock);
    const credTestRes = await postCredentialsTest(
      new Request('https://wireseal.dev/api/credentials/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ provider: 'groq', apiKey: 'gsk_test_redirect_12345' }),
      }),
    );
    const credTestBody = (await credTestRes.json()) as { valid: boolean; error?: string };
    expect(credTestBody.valid).toBe(false);
    expect(credTestBody.error).toContain('redirect blocked');

    // keys/telemetry
    process.env.WIRESEAL_INTERNAL_SECRET = 'internal_secret_test';
    const telRes = await getKeyTelemetry(
      new Request('https://wireseal.dev/api/keys/telemetry?keyId=k_1'),
    );
    expect(telRes.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('#17 & #18: malformed JSON returns 400; batch cooldown uses 120s window and blocks concurrent duplicates', async () => {
    mockGetAuth.mockResolvedValue({
      api: { getSession: vi.fn(async () => ({ user: { id: 'usr_batch_hardening_1' } })) },
    });

    const badCooldownRes = await postClearCooldowns(
      new Request('https://wireseal.dev/api/account/cooldowns/clear', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{bad-json',
      }),
    );
    expect(badCooldownRes.status).toBe(400);

    const emptyCooldownRes = await postClearCooldowns(
      new Request('https://wireseal.dev/api/account/cooldowns/clear', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{}',
      }),
    );
    expect(emptyCooldownRes.status).toBe(400);

    const badBatchRes = await postVerifyLiveBatch(
      new Request('https://wireseal.dev/api/verify/live/batch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{bad-json',
      }),
    );
    expect(badBatchRes.status).toBe(400);

    // Concurrent valid batch requests -> slot reserved before async DB/credential load
    process.env.DATABASE_URL = 'postgres://user:pass@neon.example/wireseal';
    process.env.WIRESEAL_BYOK_MASTER_KEY = await generateAesGcmMasterKeyBase64();
    let markCredsStarted!: () => void;
    const credsStarted = new Promise<void>((resolve) => {
      markCredsStarted = resolve;
    });
    let releaseCreds!: () => void;
    const credsPromise = new Promise<never[]>((resolve) => {
      releaseCreds = () => resolve([]);
    });
    const credsSelectChain = {
      from: vi.fn(() => credsSelectChain),
      where: vi.fn(() => {
        markCredsStarted();
        return credsPromise;
      }),
    };
    mockCreateNeonHttpDb.mockReturnValue({
      select: vi.fn(() => credsSelectChain),
    });

    const firstPromise = postVerifyLiveBatch(
      new Request('https://wireseal.dev/api/verify/live/batch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ maxModels: 1 }),
      }),
    );
    try {
      await credsStarted;
      const secondRes = await postVerifyLiveBatch(
        new Request('https://wireseal.dev/api/verify/live/batch', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ maxModels: 1 }),
        }),
      );
      expect(secondRes.status).toBe(429);
      const retryAfter = Number(secondRes.headers.get('retry-after'));
      expect(retryAfter).toBeGreaterThan(100);
      expect(retryAfter).toBeLessThanOrEqual(120);
    } finally {
      releaseCreds();
    }
    const firstRes = await firstPromise;
    expect(firstRes.status).toBe(400);
  });

  it('#20: parseMarkdownBlocks terminates on embedded CR and Unicode line separators', () => {
    const blocks = parseMarkdownBlocks('- item one\r- item two\u20281. ordered\u20292. next');
    expect(blocks.length).toBeGreaterThan(0);
    expect(blocks.every((b) => (b.type === 'ul' || b.type === 'ol' ? b.items.length > 0 : true))).toBe(
      true,
    );
  });

  it('#22: failed directory refresh preserves original fetchedAt and stops serving expired snapshots', async () => {
    const oldFetchedAt = Date.now() - 15 * 60 * 1000;
    globalThis.__wiresealDirectoryCache = {
      fetchedAt: oldFetchedAt,
      data: {
        generatedAt: '2026-01-01T00:00:00.000Z',
        source: 'kv-snapshot',
        keyId: 'stale_key',
        jwks: { keys: [] },
        checkpoint: null,
        models: [],
        eliteModels: [],
        optionalByokModels: [],
        providers: [],
        aliases: [],
        incidents: [],
        recentReceipts: [],
        offlineProviders: ['groq'],
      },
    };
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('upstream down');
      }),
    );
    const refreshed = await getWiresealDirectoryData();
    expect(refreshed.offlineProviders).not.toContain('groq');
    expect(globalThis.__wiresealDirectoryCache?.fetchedAt).toBe(oldFetchedAt);
  });

  it('#25: registerMcpClient rejects oversized sealed client_id (>4096 chars)', async () => {
    process.env.WIRESEAL_BYOK_MASTER_KEY = await generateAesGcmMasterKeyBase64();
    const longRedirects = Array.from(
      { length: 8 },
      (_, idx) => `https://client-${idx}.example.com/callback/${'a'.repeat(500)}`,
    );
    const res = await registerDynamicMcpClient(
      {
        client_name: 'Oversized MCP Client',
        redirect_uris: longRedirects,
      },
      { allowDemoFallback: false },
    );
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.status).toBe(400);
      expect(res.error).toBe('invalid_client_metadata');
    }
  });
});
