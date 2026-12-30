// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WIRESEAL_HEADERS } from '@wireseal/shared';
import type { NeonHttpDb } from '@wireseal/db';
import type { GatewayServiceBinding, WiresealCloudflareEnv } from '../runtime-env';

const {
  mockCreateNeonHttpDb,
  mockGetAuth,
  mockGetCloudflareEnv,
  mockGetGatewayServiceBinding,
  mockNextHeadersState,
} = vi.hoisted(() => ({
  mockCreateNeonHttpDb: vi.fn(),
  mockGetAuth: vi.fn(),
  mockGetCloudflareEnv: vi.fn<() => Promise<WiresealCloudflareEnv | null>>(async () => null),
  mockGetGatewayServiceBinding: vi.fn<() => Promise<GatewayServiceBinding | null>>(
    async () => null,
  ),
  mockNextHeadersState: { current: new Headers() },
}));

const mockReceiptRead = vi.hoisted(() => vi.fn(async () => null));
vi.mock('../wireseal-data', () => ({ findReceiptById: mockReceiptRead }));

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

vi.mock('../auth', () => ({
  getAuth: (...args: unknown[]) => mockGetAuth(...args),
}));

vi.mock('../runtime-env', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../runtime-env')>();
  return {
    ...actual,
    getCloudflareEnv: () => mockGetCloudflareEnv(),
    getGatewayServiceBinding: () => mockGetGatewayServiceBinding(),
  };
});

import {
  checkActiveKeyCapInNeon,
  checkApiKeyMintQuotaInNeon,
  KEY_MINT_RATE_WINDOW_SECONDS,
  MAX_ACTIVE_KEYS_PER_USER,
  MAX_KEYS_MINTED_PER_HOUR,
  resetDemoKeyMintHistoryForTests,
} from '../api-key-limits';
import { getDemoKeysStore } from '../credentials-store';
import {
  DELETE as deleteKey,
  PATCH as patchKey,
  POST as postKey,
} from '@/app/api/keys/route';

function makeMockNeonDb(options: {
  readonly recentCreatedAts: readonly Date[];
  readonly activeIds: readonly string[];
}): NeonHttpDb {
  let callIndex = 0;
  return {
    select: vi.fn(() => ({
      from: vi.fn(() => ({
        where: vi.fn(() => {
          const isRateLimitQuery = callIndex++ === 0;
          if (isRateLimitQuery) {
            return {
              orderBy: vi.fn(() => ({
                limit: vi.fn(async () =>
                  options.recentCreatedAts.map((createdAt) => ({ createdAt })),
                ),
              })),
            };
          }
          return {
            limit: vi.fn(async () => options.activeIds.map((id) => ({ id }))),
          };
        }),
      })),
    })),
  } as unknown as NeonHttpDb;
}

describe('Virtual API Key Anti-Abuse Limits', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    process.env = { ...originalEnv };
    delete process.env.DATABASE_URL;
    delete process.env.ENVIRONMENT;
    delete process.env.VERCEL_ENV;
    delete process.env.TURNSTILE_SECRET_KEY;
    getDemoKeysStore().clear();
    resetDemoKeyMintHistoryForTests();
    mockCreateNeonHttpDb.mockReset();
    mockGetAuth.mockResolvedValue({
      api: { getSession: vi.fn(async () => null) },
    });
    mockGetCloudflareEnv.mockResolvedValue(null);
    mockGetGatewayServiceBinding.mockResolvedValue(null);
    mockNextHeadersState.current = new Headers({
      host: 'localhost:3000',
      'x-wireseal-demo-session': '1',
    });
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it.each(['', '{', '{"action":"ping"', '{"scopePreset":"custom","allowedModels":[" "]}'])(
    'rejects malformed or unusable key creation without consuming a mint (%s)', async (body) => {
      const response = await postKey(new Request('http://localhost:3000/api/keys', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body,
      }));
      expect(response.status).toBe(400);
      expect(response.headers.get('cache-control')).toContain('no-store');
      expect([...getDemoKeysStore().values()].flat()).toHaveLength(0);
    },
  );

  it('refuses to update an existing key into a custom scope with no models', async () => {
    const url = 'http://localhost:3000/api/keys';
    const headers = { 'Content-Type': 'application/json' };
    const created = await postKey(new Request(url, { method: 'POST', headers, body: '{}' }));
    const { id } = await created.json();
    const result = await patchKey(new Request(url, {
      method: 'PATCH', headers, body: JSON.stringify({ id, scopePreset: 'custom', allowedModels: [] }),
    }));
    expect(result.status).toBe(400);
    expect([...getDemoKeysStore().values()].flat()[0]?.scopePreset).toBe('all');
  });

  it.each(['not JSON', '{}', 'null', '{"choices":[]}', '{"choices":[{"message":{"content":" "}}]}',
    '{"error":{"message":"bad"},"choices":[{"message":{"content":"ignored"}}]}',
    '{"type":"error","message":"stopped","choices":[{"message":{"content":"ignored"}}]}'])(
    'does not report a live key connection on an invalid HTTP 200 completion (%s)', async body => {
      const fetchFn = vi.fn(async () => new Response(body));
      vi.stubGlobal('fetch', fetchFn);
      const response = await postKey(new Request('http://localhost:3000/api/keys', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'ping', apiKey: ['wsl', 'live', 'demo', 'ping'].join('_') }),
      }));
      expect(response.status).toBe(502);
      expect(await response.json()).toMatchObject({ connected: false, code: 'invalid_gateway_completion' });
      expect(fetchFn).toHaveBeenCalledOnce();
    },
  );

  it('uses sensible limits (10 active enabled keys, 5 minted per hour)', () => {
    expect(MAX_ACTIVE_KEYS_PER_USER).toBe(10);
    expect(MAX_KEYS_MINTED_PER_HOUR).toBe(5);
    expect(KEY_MINT_RATE_WINDOW_SECONDS).toBe(3600);
  });

  it('blocks the 6th key minted in an hour with HTTP 429 and Retry-After even if earlier keys were deleted', async () => {
    const mintedIds: string[] = [];
    for (let i = 0; i < MAX_KEYS_MINTED_PER_HOUR; i++) {
      const res = await postKey(
        new Request('http://localhost:3000/api/keys', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: `Key ${i + 1}` }),
        }),
      );
      expect(res.status).toBe(201);
      const body = (await res.json()) as { id: string };
      mintedIds.push(body.id);

      // Delete immediately to simulate a create-and-revoke bot loop
      const delRes = await deleteKey(
        new Request('http://localhost:3000/api/keys', {
          method: 'DELETE',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id: body.id }),
        }),
      );
      expect(delRes.status).toBe(200);
    }
    expect(mintedIds).toHaveLength(5);

    const sixthRes = await postKey(
      new Request('http://localhost:3000/api/keys', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'Key 6 Loop' }),
      }),
    );
    expect(sixthRes.status).toBe(429);
    const retryAfter = Number(sixthRes.headers.get('retry-after'));
    expect(Number.isFinite(retryAfter) && retryAfter > 0 && retryAfter <= 3600).toBe(true);
    const errBody = (await sixthRes.json()) as {
      code: string;
      limit: number;
      windowSeconds: number;
      retryAfterSeconds: number;
    };
    expect(errBody.code).toBe('api_key_rate_limit_exceeded');
    expect(errBody.limit).toBe(5);
    expect(errBody.windowSeconds).toBe(3600);
    expect(errBody.retryAfterSeconds).toBeGreaterThan(0);
  });

  it('blocks minting and re-enabling beyond 10 active enabled keys with HTTP 400 while ignoring paused/expired keys', async () => {
    const store = getDemoKeysStore();
    const nowIso = new Date().toISOString();
    const expiredIso = new Date(Date.now() - 60_000).toISOString();
    store.set('demo-user-local', [
      ...Array.from({ length: 10 }, (_, idx) => ({
        id: `active_${idx}`,
        name: `Active ${idx}`,
        start: 'wsl_live_act',
        prefix: 'wsl_live_',
        enabled: true,
        createdAt: nowIso,
        lastRequest: null,
        requestCount: 0,
        expiresAt: null,
        rateLimitMax: 120,
        zdrOnly: false,
        scopePreset: 'all' as const,
        allowedModels: [],
        redactSecrets: false,
        compactContext: false,
        cacheEnabled: false,
      })),
      {
        id: 'paused_1',
        name: 'Paused Key',
        start: 'wsl_live_psd',
        prefix: 'wsl_live_',
        enabled: false,
        createdAt: nowIso,
        lastRequest: null,
        requestCount: 0,
        expiresAt: null,
        rateLimitMax: 120,
        zdrOnly: false,
        scopePreset: 'all' as const,
        allowedModels: [],
        redactSecrets: false,
        compactContext: false,
        cacheEnabled: false,
      },
      {
        id: 'expired_1',
        name: 'Expired Key',
        start: 'wsl_live_exp',
        prefix: 'wsl_live_',
        enabled: true,
        createdAt: nowIso,
        lastRequest: null,
        requestCount: 0,
        expiresAt: expiredIso,
        rateLimitMax: 120,
        zdrOnly: false,
        scopePreset: 'all' as const,
        allowedModels: [],
        redactSecrets: false,
        compactContext: false,
        cacheEnabled: false,
      },
    ]);

    const overCapRes = await postKey(
      new Request('http://localhost:3000/api/keys', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: 'Eleventh Active Key' }),
      }),
    );
    expect(overCapRes.status).toBe(400);
    const overCapBody = (await overCapRes.json()) as { code: string; limit: number };
    expect(overCapBody.code).toBe('max_active_keys_reached');
    expect(overCapBody.limit).toBe(10);

    const reEnableRes = await patchKey(
      new Request('http://localhost:3000/api/keys', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: 'paused_1', enabled: true }),
      }),
    );
    expect(reEnableRes.status).toBe(400);
    const reEnableBody = (await reEnableRes.json()) as { code: string; limit: number };
    expect(reEnableBody.code).toBe('max_active_keys_reached');
  });

  it('enforces Neon rate limit before active cap and calculates sliding-window Retry-After accurately', async () => {
    const now = new Date('2026-12-26T12:00:00.000Z');
    const oldestInWindow = new Date('2026-12-26T11:20:00.000Z'); // expires in 20m = 1200s
    const rateLimitedDb = makeMockNeonDb({
      recentCreatedAts: [
        new Date('2026-12-26T11:55:00.000Z'),
        new Date('2026-12-26T11:50:00.000Z'),
        new Date('2026-12-26T11:40:00.000Z'),
        new Date('2026-12-26T11:30:00.000Z'),
        oldestInWindow,
      ],
      activeIds: [],
    });
    const rl = await checkApiKeyMintQuotaInNeon(rateLimitedDb, 'usr_1', now);
    expect(rl.ok).toBe(false);
    if (!rl.ok) {
      expect(rl.status).toBe(429);
      expect(rl.code).toBe('api_key_rate_limit_exceeded');
      expect(rl.retryAfterSeconds).toBe(1200);
    }

    const cappedDb = makeMockNeonDb({
      recentCreatedAts: [new Date('2026-12-26T11:50:00.000Z')],
      activeIds: Array.from({ length: 10 }, (_, i) => `k_${i}`),
    });
    const cap = await checkApiKeyMintQuotaInNeon(cappedDb, 'usr_1', now);
    expect(cap.ok).toBe(false);
    if (!cap.ok) {
      expect(cap.status).toBe(400);
      expect(cap.code).toBe('max_active_keys_reached');
    }

    const singleCapDb = {
      select: vi.fn(() => ({
        from: vi.fn(() => ({
          where: vi.fn(() => ({
            limit: vi.fn(async () => Array.from({ length: 9 }, (_, i) => ({ id: `k_${i}` }))),
          })),
        })),
      })),
    } as unknown as NeonHttpDb;
    expect(await checkActiveKeyCapInNeon(singleCapDb, 'usr_1', now)).toEqual({ ok: true });
  });

  describe('live key test budgets', () => {
    beforeEach(() => {
      vi.useFakeTimers();
    });
    afterEach(() => {
      vi.useRealTimers();
    });
    const ping = (signal?: AbortSignal) => postKey(new Request('http://localhost:3000/api/keys', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, signal,
      body: JSON.stringify({ action: 'ping', apiKey: crypto.randomUUID() }),
    }));
    async function start(send: () => Promise<Response>, opts: { signal?: AbortSignal; binding?: boolean } = {}) {
      const dispatched = Promise.withResolvers<void>();
      const transport = () => {
        dispatched.resolve();
        return send();
      };
      if (opts.binding) mockGetGatewayServiceBinding.mockResolvedValue({ fetch: transport });
      else vi.stubGlobal('fetch', transport);
      const result = ping(opts.signal);
      await Promise.race([dispatched.promise, result]);
      return { result };
    }
    const retry = () => Response.json({ error: { code: 'missing_provider_credential' } }, { status: 400 });
    const complete = (headers?: HeadersInit) => Response.json(
      { choices: [{ message: { content: 'OK' } }] }, { headers },
    );
    const wait = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));
    const settled = async (result: Promise<Response>) => {
      await vi.advanceTimersByTimeAsync(1);
      return Promise.race([result, Promise.resolve(null)]);
    };

    it('counts earlier attempts when reporting gateway latency', async () => {
      const send = vi.fn().mockImplementationOnce(async () => { await wait(400); return retry(); })
        .mockImplementationOnce(async () => { await wait(125); return complete(); });
      const { result } = await start(send);
      await vi.advanceTimersByTimeAsync(600);
      expect(send).toHaveBeenCalledTimes(2);
      expect(await (await result).json()).toMatchObject({ connected: true, latencyMs: 525 });
    });

    it('shares one 50 second budget across attempts and cancels a late service reply', async () => {
      const cancel = vi.fn();
      const send = vi.fn().mockImplementationOnce(async () => { await wait(35_000); return retry(); })
        .mockImplementationOnce(async () => { await wait(16_000); return new Response(new ReadableStream({ cancel })); });
      const { result } = await start(send, { binding: true });
      await vi.advanceTimersByTimeAsync(50_000);
      expect(send).toHaveBeenCalledTimes(2);
      const response = await settled(result);
      expect(response?.status).toBe(504);
      await vi.advanceTimersByTimeAsync(1_000);
      expect(cancel).toHaveBeenCalledOnce();
    });

    it('returns promptly and frees the body on caller cancellation', async () => {
      const cancel = vi.fn(() => new Promise<void>(() => {}));
      const controller = new AbortController();
      const reply = new Response(new ReadableStream({ cancel }));
      const send = vi.fn(async () => reply);
      const { result } = await start(send, { signal: controller.signal });
      await vi.advanceTimersByTimeAsync(5);
      controller.abort();
      const response = await settled(result);
      expect(response?.status).toBe(499);
      expect(cancel).toHaveBeenCalledOnce();
      expect(reply.body?.locked).toBe(false);
      expect(send).toHaveBeenCalledOnce();
    });

    it('releases oversized chunked replies without waiting for EOF', async () => {
      const cancel = vi.fn();
      const { result } = await start(async () => new Response(new ReadableStream({
        start(c) { c.enqueue(new Uint8Array(512 * 1024 + 1)); },
        cancel,
      })));
      const response = await settled(result);
      expect(response?.status).toBe(502);
      expect(cancel).toHaveBeenCalledOnce();
    });

    it('keeps the successful response and verification link if receipt storage stalls', async () => {
      const lookup = Promise.withResolvers<void>();
      mockReceiptRead.mockImplementationOnce(() => {
        lookup.resolve();
        return new Promise<never>(() => {});
      });
      const receiptId = crypto.randomUUID();
      const { result } = await start(async () => complete({ [WIRESEAL_HEADERS.RECEIPT_ID]: receiptId }));
      // Real Web Crypto digests may finish after advancing a fake clock.
      await Promise.race([lookup.promise, result]);
      expect(mockReceiptRead).toHaveBeenCalledWith(receiptId, expect.any(AbortSignal));
      await vi.advanceTimersByTimeAsync(1_000);
      const response = await settled(result);
      expect(response?.status).toBe(200);
      expect(await response?.json()).toMatchObject({ connected: true, verifyUrl: `/verify?receipt=${receiptId}` });
    });

    it('does not send an abandoned request', async () => {
      const send = vi.fn(async () => complete());
      vi.stubGlobal('fetch', send);
      const response = await ping(AbortSignal.abort());
      expect(response.status).toBe(499);
      expect(send).not.toHaveBeenCalled();
    });
  });

  it('classifies key ping deadline expiry as HTTP 504 (not 502 unreachable) and uses 50s timeout', async () => {
    const keysRouteSrc = await import('node:fs').then((fs) =>
      fs.readFileSync(
        new URL('../../app/api/keys/route.ts', import.meta.url),
        'utf8',
      ),
    );
    expect(keysRouteSrc).toContain('const PING_GATEWAY_TIMEOUT_MS = 50_000;');
    expect(keysRouteSrc).not.toContain('AbortSignal.timeout(20_000)');

    const timeoutErr = new DOMException('The operation timed out.', 'TimeoutError');
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw timeoutErr;
      }),
    );

    const syntheticPingKey = ['wsl', 'live', 'demo', 'ping'].join('_');
    const timeoutRes = await postKey(
      new Request('http://localhost:3000/api/keys', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'ping', apiKey: syntheticPingKey }),
      }),
    );
    expect(timeoutRes.status).toBe(504);
    const timeoutJson = (await timeoutRes.json()) as { connected: boolean; error: string };
    expect(timeoutJson.connected).toBe(false);
    expect(timeoutJson.error).toContain('timed out after 50s');
    expect(timeoutJson.error).not.toContain('Gateway unreachable');

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('fetch failed');
      }),
    );
    const netRes = await postKey(
      new Request('http://localhost:3000/api/keys', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'ping', apiKey: syntheticPingKey }),
      }),
    );
    expect(netRes.status).toBe(502);
    const netJson = (await netRes.json()) as { connected: boolean; error: string };
    expect(netJson.error).toContain('Gateway unreachable');
    vi.unstubAllGlobals();
  });

  it('tells MCP OAuth token clients on 429 that the single-use code was consumed and to restart after Retry-After', async () => {
    const {
      exchangeMcpAuthorizationCode,
      issueMcpAuthorizationCode,
    } = await import('@/lib/mcp-oauth');
    process.env.WIRESEAL_BYOK_MASTER_KEY = Buffer.alloc(32, 7).toString('base64');

    const verifier = 'a'.repeat(64);
    const digest = await globalThis.crypto.subtle.digest(
      'SHA-256',
      new TextEncoder().encode(verifier),
    );
    const challenge = Buffer.from(digest).toString('base64url');
    const canonicalResource = 'https://api.wireseal.dev/mcp';

    const issued = await issueMcpAuthorizationCode(
      {
        actor: { userId: 'usr_rl_oauth', isDemo: true },
        request: {
          client: {
            clientId: 'https://client.example/metadata.json',
            clientName: 'Test Client',
            source: 'cimd',
            redirectUri: 'http://127.0.0.1:43210/callback',
            redirectDisplayHost: '127.0.0.1:43210',
            isDesktopScheme: false,
            isLoopback: true,
            verifiedDomain: 'client.example',
          },
          codeChallenge: challenge,
          codeChallengeMethod: 'S256',
          scope: 'mcp:read mcp:inference',
          scopes: ['mcp:read', 'mcp:inference'],
          state: 'state_123',
          resource: canonicalResource,
          canonicalResource,
        },
        zdrOnly: false,
      },
      { allowDemoFallback: true },
    );
    expect(issued.ok).toBe(true);
    if (!issued.ok) return;

    const exchangeRes = await exchangeMcpAuthorizationCode(
      {
        grant_type: 'authorization_code',
        code: issued.code,
        redirect_uri: 'http://127.0.0.1:43210/callback',
        client_id: 'https://client.example/metadata.json',
        code_verifier: verifier,
        resource: canonicalResource,
      },
      canonicalResource,
      {
        allowDemoFallback: true,
        mintApiKeyImpl: async () => ({
          ok: false,
          status: 429,
          error: 'temporarily_unavailable',
          error_description: 'API key creation rate limit reached (max 5 new keys per hour).',
          retryAfterSeconds: 420,
        }),
      },
    );

    expect(exchangeRes.ok).toBe(false);
    if (!exchangeRes.ok) {
      expect(exchangeRes.status).toBe(429);
      expect(exchangeRes.retryAfterSeconds).toBe(420);
      expect(exchangeRes.error_description).toContain('consumed');
      expect(exchangeRes.error_description).toContain('restart the authorization flow');
      expect(exchangeRes.error_description).toContain('420s');
    }

    // Confirm single-use guarantee: replaying the consumed code returns invalid_grant
    const replayRes = await exchangeMcpAuthorizationCode(
      {
        grant_type: 'authorization_code',
        code: issued.code,
        redirect_uri: 'http://127.0.0.1:43210/callback',
        client_id: 'https://client.example/metadata.json',
        code_verifier: verifier,
        resource: canonicalResource,
      },
      canonicalResource,
      { allowDemoFallback: true },
    );
    expect(replayRes.ok).toBe(false);
    if (!replayRes.ok) {
      expect(replayRes.status).toBe(400);
      expect(replayRes.error).toBe('invalid_grant');
    }
  });
});
