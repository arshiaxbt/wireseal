// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SQL } from 'drizzle-orm';
import { createTestNeon } from './neon-test-db';

const {
  kvStore,
  mockKv,
  mockEnv,
  mockSessionUser,
  mockGetSession,
  mockDbExecute,
  mockDbBatch,
  mockVerifierFetch,
  mockGatewayFetch,
} = vi.hoisted(() => {
  const kvStore = new Map<string, string>();
  const mockKv = {
    get: vi.fn(async (key: string) => kvStore.get(key) ?? null),
    put: vi.fn(async (key: string, value: string) => {
      kvStore.set(key, value);
    }),
    delete: vi.fn(async (key: string) => {
      kvStore.delete(key);
    }),
  };
  const mockVerifierFetch = vi.fn(
    async (_input: RequestInfo | URL) =>
      new Response(JSON.stringify({ ok: true, summary: { receiptsCompacted: 4, treeSize: 360 } }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
  );
  const mockGatewayFetch = vi.fn(
    async (_input: RequestInfo | URL) =>
      new Response(
        JSON.stringify({
          ok: true,
          treeSize: 356,
          origin: 'wireseal.dev/transparency/v1',
          providers: [
            {
              provider: 'groq',
              observedCalls24h: 42,
              successRatePct: 97.5,
              rateLimit429Pct: 2.5,
              p50TtftMs: 180,
            },
          ],
        }),
        {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        },
      ),
  );
  const mockEnv: Record<string, unknown> = {
    GATEWAY_KV: mockKv,
    VERIFIER: { fetch: mockVerifierFetch },
    GATEWAY: { fetch: mockGatewayFetch },
    DATABASE_URL: 'postgres://user:pass@localhost/wireseal',
    INTERNAL_VERIFIER_SECRET: 'internal-secret-test',
  };
  const mockSessionUser: {
    current: {
      id: string;
      email: string;
      name: string;
      emailVerified: boolean;
    } | null;
  } = { current: null };
  const mockGetSession = vi.fn(async (_input: unknown) =>
    mockSessionUser.current ? { user: mockSessionUser.current } : null,
  );
  const mockDbExecute = vi.fn(async (_query: unknown) => ({
    rows: [] as Array<Record<string, unknown>>,
  }));
  const mockDbBatch = vi.fn(async (stmts: readonly unknown[]) =>
    stmts.map((_, i) => (i === 1 ? [{ id: 'usr_bad' }] : { rows: [] as Array<Record<string, unknown>> })),
  );
  return {
    kvStore,
    mockKv,
    mockEnv,
    mockSessionUser,
    mockGetSession,
    mockDbExecute,
    mockDbBatch,
    mockVerifierFetch,
    mockGatewayFetch,
  };
});

vi.mock('@/lib/runtime-env', () => ({
  getCloudflareEnv: async () => mockEnv,
  getGatewayServiceBinding: async () => mockEnv.GATEWAY,
  readRuntimeEnvVar: async (name: string) => {
    const val = mockEnv[name];
    return typeof val === 'string' && val.trim().length > 0 ? val.trim() : undefined;
  },
}));

vi.mock('@/lib/auth', () => ({
  getAuth: async () => ({
    api: {
      getSession: mockGetSession,
    },
    handler: async () => new Response('ok', { status: 200 }),
  }),
  resolveBaseUrl: async () => 'https://wireseal.dev',
  isSyntheticOAuthEmail: (email: string | null | undefined) => {
    if (!email) return true;
    const lower = email.trim().toLowerCase();
    return (
      !lower ||
      lower.endsWith('@oauth.wireseal.dev') ||
      lower.endsWith('@oauth.wireseal.invalid') ||
      lower.endsWith('.placeholder.invalid') ||
      lower.endsWith('@placeholder.invalid')
    );
  },
}));

vi.mock('@wireseal/db', async original => ({
  ...await original<typeof import('@wireseal/db')>(),
  apikey: { id: 'apikey.id', userId: 'apikey.user_id', revokedAt: 'apikey.revoked_at', enabled: 'apikey.enabled', expiresAt: 'apikey.expires_at', createdAt: 'apikey.created_at', key: 'apikey.key', name: 'apikey.name', start: 'apikey.start', rateLimitMax: 'apikey.rate_limit_max', metadata: 'apikey.metadata', updatedAt: 'apikey.updated_at' },
  user: { id: 'user.id' },
  createNeonHttpDb: () => ({
    execute: mockDbExecute,
    batch: mockDbBatch,
    select: () => ({
      from: () => ({
        where: () => ({
          for: () => ({ _lock: true }),
          limit: async () => [],
        }),
      }),
    }),
  }),
}));

import { resetAdminMutationRateLimitForTests } from '@/lib/admin-auth';
import {
  resetAdminControlsCacheForTests,
  readAdminRuntimeControls,
  readAdminPausedUsers,
  KV_ADMIN_CONTROLS_KEY,
  KV_ADMIN_AUDIT_KEY,
  KV_ADMIN_PAUSED_USERS_KEY,
  KV_PROVIDER_MANUAL_PAUSES_KEY,
} from '@/lib/admin-controls';
import { isDisposableEmailDomain } from '@/lib/email-guard';
import {
  GET as getUsers,
  POST as postUsers,
  DELETE as deleteUsers,
} from '@/app/api/admin/users/route';
import {
  GET as getProviders,
  POST as postProviders,
  DELETE as deleteProviders,
} from '@/app/api/admin/providers/route';
import {
  GET as getControls,
  DELETE as deleteControls,
  POST as postControls,
} from '@/app/api/admin/controls/route';
import {
  GET as getOverview,
  POST as postOverview,
} from '@/app/api/admin/overview/route';
import { GET as getAuthRoute } from '@/app/api/auth/[...all]/route';
import { KV_CATALOG_LIVE_KEY, KV_PROVIDER_OUTAGES_KEY } from '@/lib/wireseal-data';

describe('Wireseal Owner Admin Panel security & audit remediation', () => {
  beforeEach(() => {
    kvStore.clear();
    resetAdminControlsCacheForTests();
    resetAdminMutationRateLimitForTests();
    delete mockEnv.ADMIN_USER_IDS;
    delete mockEnv.ADMIN_EMAILS;
    mockSessionUser.current = null;
    mockGetSession.mockClear();
    mockDbExecute.mockReset();
    mockDbExecute.mockResolvedValue({ rows: [] });
    mockDbBatch.mockReset();
    mockDbBatch.mockImplementation(async (stmts: readonly unknown[]) =>
      stmts.map((_, i) => (i === 1 ? [{ id: 'usr_bad' }] : { rows: [] })),
    );
    mockKv.get.mockReset();
    mockKv.get.mockImplementation(async (key: string) => kvStore.get(key) ?? null);
    mockKv.put.mockReset();
    mockKv.put.mockImplementation(async (key: string, value: string) => {
      kvStore.set(key, value);
    });
    mockKv.delete.mockReset();
    mockKv.delete.mockImplementation(async (key: string) => {
      kvStore.delete(key);
    });
    mockVerifierFetch.mockReset();
    mockVerifierFetch.mockImplementation(
      async () =>
        new Response(JSON.stringify({ ok: true, summary: { receiptsCompacted: 4, treeSize: 360 } }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
    );
    mockGatewayFetch.mockClear();
  });

  it('L1: returns stealth 404 BEFORE CSRF 403/415 for unauthorized mutation callers', async () => {
    const res = await postControls(
      new Request('https://wireseal.dev/api/admin/controls', {
        method: 'POST',
        headers: {
          Origin: 'https://evil.example',
          Cookie: 'better-auth.session_token=fake',
          'Content-Type': 'text/plain',
        },
        body: '{}',
      }),
    );
    expect(res.status).toBe(404);
    expect(res.headers.get('cache-control')).toContain('no-store');
    expect(res.headers.get('x-robots-tag')).toBe('noindex, nofollow');
  });

  it('authorizes by ADMIN_USER_IDS with disableCookieCache and rejects cross-origin admin POST with 403', async () => {
    mockEnv.ADMIN_USER_IDS = 'usr_owner_id';
    mockSessionUser.current = {
      id: 'usr_owner_id',
      email: '12345@oauth.wireseal.dev',
      name: 'Owner',
      emailVerified: false,
    };

    const getRes = await getProviders(new Request('https://wireseal.dev/api/admin/providers'));
    expect(getRes.status).toBe(200);
    expect(mockGetSession).toHaveBeenCalledWith(
      expect.objectContaining({ query: { disableCookieCache: true } }),
    );

    const csrfRes = await postControls(
      new Request('https://wireseal.dev/api/admin/controls', {
        method: 'POST',
        headers: {
          Origin: 'https://evil.example',
          Cookie: 'better-auth.session_token=abc',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ action: 'update_controls', magicLinkDisabled: true }),
      }),
    );
    expect(csrfRes.status).toBe(403);
    expect(kvStore.has(KV_ADMIN_CONTROLS_KEY)).toBe(false);
  });

  it('M6: refuses GET ?q= on /api/admin/users and accepts literal search via POST action:list', async () => {
    mockEnv.ADMIN_EMAILS = 'owner@wireseal.dev';
    mockSessionUser.current = {
      id: 'usr_owner',
      email: 'owner@wireseal.dev',
      name: 'Owner',
      emailVerified: true,
    };

    const badGet = await getUsers(new Request('https://wireseal.dev/api/admin/users?q=alice@gmail.com'));
    expect(badGet.status).toBe(400);

    mockDbExecute.mockResolvedValueOnce({
      rows: [
        {
          id: 'usr_alice',
          name: 'ann_lee',
          email: 'ann_lee@gmail.com',
          email_verified: true,
          created_at: '2026-12-27T01:00:00.000Z',
          is_disposable: false,
          auth_providers: ['github'],
          connected_providers: ['groq'],
          active_keys: 1,
          disabled_keys: 1,
          admin_paused_keys: 1,
          total_requests: 12,
          last_request_at: null,
          total_filtered: 1,
          // Ensure extra fields never leak:
          encrypted_key: 'SECRET_ENC',
          key: 'SECRET_HASH',
        },
      ],
    });

    const postRes = await postUsers(
      new Request('https://wireseal.dev/api/admin/users', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'list', q: 'ann_lee', filter: 'paused', limit: 50, offset: 0 }),
      }),
    );
    expect(postRes.status).toBe(200);
    const text = await postRes.text();
    expect(text).not.toContain('SECRET_');
    const json = JSON.parse(text) as {
      totalMatched: number;
      hasMore: boolean;
      users: Array<{ adminPausedKeys: number }>;
    };
    expect(json.totalMatched).toBe(1);
    expect(json.hasMore).toBe(false);
    expect(json.users[0]?.adminPausedKeys).toBe(1);
  });

  it('H1/H2/M1/M8: disables keys atomically in batch, writes admin:paused-users:v1, fences changed keys, and records PII-free audit', async () => {
    mockEnv.ADMIN_USER_IDS = 'usr_owner';
    mockSessionUser.current = {
      id: 'usr_owner',
      email: 'owner@wireseal.dev',
      name: 'Owner',
      emailVerified: true,
    };

    mockDbBatch.mockResolvedValueOnce([
      { rows: [] }, // readCommitted
      [{ id: 'usr_bad' }], // lockUser
      { rows: [{ id: 'k1', key_hash: 'test-hash' }] }, // updateKeys (active eligible only)
      { rows: [{ id: 's1' }, { id: 's2' }] }, // deleteSessions
    ]);

    const res = await postUsers(
      new Request('https://wireseal.dev/api/admin/users', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'disable_keys', userId: 'usr_bad' }),
      }),
    );
    expect(res.status).toBe(200);
    expect(mockDbBatch).toHaveBeenCalledTimes(1);
    expect(kvStore.get('apikey:revoked:sha256:test-hash')).toMatch(/^revoked:/);
    expect(mockKv.delete).toHaveBeenCalledWith('apikey:sha256:test-hash');
    expect(await res.text()).not.toContain('test-hash');
    expect(kvStore.get(KV_ADMIN_AUDIT_KEY)).not.toContain('test-hash');

    const pausedRaw = kvStore.get(KV_ADMIN_PAUSED_USERS_KEY);
    expect(pausedRaw).toBeDefined();
    const pausedJson = JSON.parse(pausedRaw!) as {
      version: number;
      users: Record<string, { pausedAtMs: number }>;
    };
    expect(pausedJson.version).toBe(1);
    expect(pausedJson.users.usr_bad?.pausedAtMs).toBeGreaterThan(0);

    const pausedSet = await readAdminPausedUsers();
    expect(pausedSet.has('usr_bad')).toBe(true);

    const auditRaw = kvStore.get(KV_ADMIN_AUDIT_KEY)!;
    expect(auditRaw).not.toContain('owner@wireseal.dev');
    expect(auditRaw).toContain('"targetType":"user"');
    expect(auditRaw).toContain('"targetId":"usr_bad"');
  });

  it('H1: persists pausedKeyIds on capped enable_keys and keeps portal session allowed when only pausedKeyIds is set', async () => {
    mockEnv.ADMIN_USER_IDS = 'usr_owner';
    mockSessionUser.current = {
      id: 'usr_owner',
      email: 'owner@wireseal.dev',
      name: 'Owner',
      emailVerified: true,
    };

    kvStore.set(
      KV_ADMIN_PAUSED_USERS_KEY,
      JSON.stringify({
        version: 1,
        updatedAtMs: Date.now() - 1000,
        users: {
          usr_capped: { pausedAtMs: Date.now() - 1000 },
        },
      }),
    );

    // 1. Capped restore restores k1, leaves k2 remaining admin-paused
    mockDbBatch.mockResolvedValueOnce([
      { rows: [] }, // readCommitted
      [{ id: 'usr_capped' }], // lockUser
      { rows: [{ id: 'k1', key_hash: 'test-hash' }] }, // restored
      { rows: [{ id: 'k2' }] }, // remaining admin-paused
    ]);

    const partialRes = await postUsers(
      new Request('https://wireseal.dev/api/admin/users', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'enable_keys', userId: 'usr_capped' }),
      }),
    );
    expect(partialRes.status).toBe(200);
    expect(kvStore.get('apikey:revoked:sha256:test-hash')).toMatch(/^active:/);
    const partialJson = (await partialRes.json()) as {
      affectedKeys: number;
      remainingPausedKeyCount: number;
    };
    expect(partialJson.affectedKeys).toBe(1);
    expect(partialJson.remainingPausedKeyCount).toBe(1);

    const saved = JSON.parse(kvStore.get(KV_ADMIN_PAUSED_USERS_KEY)!) as {
      version: number;
      users: Record<string, { pausedAtMs?: number; pausedKeyIds?: string[] }>;
    };
    expect(saved.users.usr_capped).toEqual({ pausedKeyIds: ['k2'] });

    // Portal session check treats ONLY full pausedAtMs entries as paused
    expect((await readAdminPausedUsers()).has('usr_capped')).toBe(false);

    // 2. Subsequent full restore clears entry completely
    mockDbBatch.mockResolvedValueOnce([
      { rows: [] },
      [{ id: 'usr_capped' }],
      { rows: [{ id: 'k2' }] },
      { rows: [] },
    ]);

    const fullRes = await postUsers(
      new Request('https://wireseal.dev/api/admin/users', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'enable_keys', userId: 'usr_capped' }),
      }),
    );
    expect(fullRes.status).toBe(200);
    expect(kvStore.has(KV_ADMIN_PAUSED_USERS_KEY)).toBe(false);
  });

  it('H1: aborts disable_keys with 503 BEFORE DB write if reading admin:paused-users:v1 fails', async () => {
    mockEnv.ADMIN_USER_IDS = 'usr_owner';
    mockSessionUser.current = {
      id: 'usr_owner',
      email: 'owner@wireseal.dev',
      name: 'Owner',
      emailVerified: true,
    };
    mockKv.get.mockRejectedValueOnce(new Error('KV down'));

    const res = await postUsers(
      new Request('https://wireseal.dev/api/admin/users', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'disable_keys', userId: 'usr_bad' }),
      }),
    );
    expect(res.status).toBe(503);
    expect(mockDbBatch).not.toHaveBeenCalled();
  });

  it('H3/M10: rejects control mutation on KV read error (503), enforces version conflict (409), and supports atomic add/remove domain', async () => {
    mockEnv.ADMIN_EMAILS = 'owner@wireseal.dev';
    mockSessionUser.current = {
      id: 'usr_owner',
      email: 'owner@wireseal.dev',
      name: 'Owner',
      emailVerified: true,
    };

    // 1. Simulated KV read failure must return 503 without overwriting controls
    mockKv.get.mockRejectedValueOnce(new Error('KV read failure'));
    const failRes = await postControls(
      new Request('https://wireseal.dev/api/admin/controls', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'update_controls', maxActiveKeysPerUserOverride: 5 }),
      }),
    );
    expect(failRes.status).toBe(503);
    expect(mockKv.put).not.toHaveBeenCalled();

    // 2. Atomic add_domain creates v1
    const addRes = await postControls(
      new Request('https://wireseal.dev/api/admin/controls', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'add_domain', domain: 'SpamWave.XYZ', expectedVersion: 0 }),
      }),
    );
    expect(addRes.status).toBe(200);
    const controls = await readAdminRuntimeControls();
    expect(controls.version).toBe(1);
    expect(controls.extraBlockedEmailDomains).toEqual(['spamwave.xyz']);
    expect(isDisposableEmailDomain('bot@sub.spamwave.xyz', controls.extraBlockedEmailDomains)).toBe(true);

    // 3. Stale expectedVersion returns 409 conflict
    const conflictRes = await postControls(
      new Request('https://wireseal.dev/api/admin/controls', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'add_domain', domain: 'other.xyz', expectedVersion: 0 }),
      }),
    );
    expect(conflictRes.status).toBe(409);

    // 4. Atomic remove_domain bumps to v2
    const rmRes = await postControls(
      new Request('https://wireseal.dev/api/admin/controls', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'remove_domain', domain: 'spamwave.xyz', expectedVersion: 1 }),
      }),
    );
    expect(rmRes.status).toBe(200);
    expect((await readAdminRuntimeControls()).extraBlockedEmailDomains).toEqual([]);
  });

  it('H4/L6: isolates manual pauses in provider:manual-pause:v1 and falls back on expired telemetry window', async () => {
    mockEnv.ADMIN_EMAILS = 'owner@wireseal.dev';
    mockSessionUser.current = {
      id: 'usr_owner',
      email: 'owner@wireseal.dev',
      name: 'Owner',
      emailVerified: true,
    };

    // Seed automatic outage AND expired 25h-old telemetry window
    const nowMs = Date.now();
    kvStore.set(
      KV_PROVIDER_OUTAGES_KEY,
      JSON.stringify({
        version: 1,
        updatedAtMs: nowMs,
        providers: {
          nvidia: { reason: 'auto_503', detectedAtMs: nowMs - 10_000, expiresAtMs: nowMs + 600_000 },
        },
      }),
    );
    kvStore.set(
      'observatory:telemetry:v1',
      JSON.stringify({
        version: 1,
        windowStartMs: nowMs - 25 * 60 * 60 * 1000,
        updatedAt: new Date(nowMs).toISOString(),
        providers: { groq: { calls24h: 9999, successes24h: 9999 } },
      }),
    );

    const setRes = await postProviders(
      new Request('https://wireseal.dev/api/admin/providers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'set_outage',
          provider: 'groq',
          durationMinutes: 60,
          reason: 'manual_maint',
        }),
      }),
    );
    expect(setRes.status).toBe(200);
    expect(kvStore.has(KV_PROVIDER_MANUAL_PAUSES_KEY)).toBe(true);
    // Automatic provider:outage:v1 MUST remain untouched
    expect(kvStore.get(KV_PROVIDER_OUTAGES_KEY)).toContain('nvidia');
    expect(kvStore.get(KV_PROVIDER_OUTAGES_KEY)).not.toContain('groq');

    const getRes = await getProviders(new Request('https://wireseal.dev/api/admin/providers'));
    const body = (await getRes.json()) as {
      providers: Array<{ id: string; calls24h: number; manualPause: unknown; autoOutage: unknown }>;
    };
    const groq = body.providers.find((p) => p.id === 'groq');
    const nvidia = body.providers.find((p) => p.id === 'nvidia');
    expect(groq?.manualPause).not.toBeNull();
    expect(groq?.calls24h).toBe(42); // Fell back to live /v1/observatory instead of expired 9999
    expect(nvidia?.autoOutage).not.toBeNull();

    // Clear manual pause removes ONLY provider:manual-pause:v1
    const clearRes = await postProviders(
      new Request('https://wireseal.dev/api/admin/providers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'clear_outage', provider: 'groq' }),
      }),
    );
    expect(clearRes.status).toBe(200);
    expect(kvStore.has(KV_PROVIDER_MANUAL_PAUSES_KEY)).toBe(false);
    expect(kvStore.get(KV_PROVIDER_OUTAGES_KEY)).toContain('nvidia');

    kvStore.set(KV_CATALOG_LIVE_KEY, '{"providers":{}}');
    const cacheRes = await postProviders(
      new Request('https://wireseal.dev/api/admin/providers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'clear_catalog_cache' }),
      }),
    );
    expect(cacheRes.status).toBe(200);
    expect(kvStore.has(KV_CATALOG_LIVE_KEY)).toBe(false);
  });

  it('M3: blocks GET /api/auth/magic-link/verify when magicLinkDisabled is true', async () => {
    kvStore.set(
      KV_ADMIN_CONTROLS_KEY,
      JSON.stringify({
        version: 1,
        magicLinkDisabled: true,
        extraBlockedEmailDomains: [],
        maxActiveKeysPerUserOverride: null,
        updatedAt: '2026-12-27T09:00:00.000Z',
        updatedByUserId: 'usr_owner',
      }),
    );

    const res = await getAuthRoute(
      new Request('https://wireseal.dev/api/auth/magic-link/verify?token=abc'),
    );
    expect(res.status).toBe(503);
    const json = (await res.json()) as { code?: string };
    expect(json.code).toBe('magic_link_disabled');
  });

  it('L3: sends verifier compactor request with redirect:manual and rejects 3xx responses', async () => {
    mockEnv.ADMIN_USER_IDS = 'usr_owner';
    mockSessionUser.current = {
      id: 'usr_owner',
      email: 'owner@wireseal.dev',
      name: 'Owner',
      emailVerified: true,
    };

    mockVerifierFetch.mockResolvedValueOnce(
      new Response(null, { status: 302, headers: { Location: 'https://evil.example' } }),
    );

    const res = await postControls(
      new Request('https://wireseal.dev/api/admin/controls', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'trigger_compactor' }),
      }),
    );
    expect(res.status).toBe(502);
    const reqArg = mockVerifierFetch.mock.calls[0]![0] as Request;
    expect(reqArg.redirect).toBe('manual');
    expect(reqArg.headers.get('X-Wireseal-Internal-Secret')).toBe('internal-secret-test');
  });

  it('M5 & L9: excludes /admin in ClarityTracker and enables data-clarity-mask + WAI-ARIA tabs', () => {
    const claritySrc = readFileSync(
      resolve(import.meta.dirname, '../../components/clarity-tracker.tsx'),
      'utf8',
    );
    expect(claritySrc).toContain("pathname === '/admin'");
    expect(claritySrc).toContain("pathname.startsWith('/admin/')");

    const consoleSrc = readFileSync(
      resolve(import.meta.dirname, '../../components/admin-console.tsx'),
      'utf8',
    );
    expect(consoleSrc).toContain('data-clarity-mask="true"');
    expect(consoleSrc).toContain('role="tabpanel"');
    expect(consoleSrc).toContain('aria-controls=');
    expect(consoleSrc).toContain('aria-labelledby=');
  });

  it('uses the same domain filter for accounts and accounts with stored pools', async () => {
    mockEnv.ADMIN_USER_IDS = 'usr_owner';
    mockSessionUser.current = {
      id: 'usr_owner',
      email: 'owner@wireseal.dev',
      name: 'Owner',
      emailVerified: true,
    };
    mockDbExecute
      .mockResolvedValueOnce({ rows: [{ domain: 'gmail.com', total: 1, last_24h: 1, last_7d: 1 }] })
      .mockResolvedValueOnce({ rows: [{ method: 'github', user_count: 1 }] })
      .mockResolvedValueOnce({ rows: [{ active_keys: 1, disabled_keys: 0, total_requests: 5, users_with_keys: 1 }] })
      .mockResolvedValueOnce({ rows: [{ provider: 'groq', pool_count: 2 }] })
      .mockResolvedValueOnce({ rows: [{ users_with_pools: 2, total_pools: 3, oauth_pool_users: 1 }] })
      .mockResolvedValueOnce({
        rows: [
          { domain: 'gmail.com', pool_users: 1 },
          { domain: 'mailinator.com', pool_users: 1 },
        ],
      });

    const res = await getOverview(new Request('https://wireseal.dev/api/admin/overview'));
    expect(res.status).toBe(200);
    const json = (await res.json()) as {
      stats: { realUsers: number; usersWithPools: number; usersWithPoolsReal: number };
    };
    expect(json.stats.realUsers).toBe(1);
    expect(json.stats.usersWithPools).toBe(2);
    expect(json.stats.usersWithPoolsReal).toBe(1);
    const ui = readFileSync(resolve(import.meta.dirname, '../../components/admin-console.tsx'), 'utf8');
    expect(ui.includes('% activation')).toBe(false);
    expect(ui.includes('stats.oauthPoolUsers')).toBe(true);
  });

  it('bounds dashboard telemetry even if a service binding ignores its abort signal', async () => {
    mockEnv.ADMIN_USER_IDS = 'admin-fixture';
    mockSessionUser.current = {
      id: 'admin-fixture', email: 'fixture@example.test', name: 'Test', emailVerified: true,
    };
    vi.useFakeTimers();
    const cancel = vi.fn();
    const original = mockEnv.GATEWAY;
    const binding = vi.fn(async () => new Response(new ReadableStream({ cancel })));
    mockEnv.GATEWAY = { fetch: binding };
    try {
      const job = getOverview(new Request('https://wireseal.dev/api/admin/overview'));
      // Admin session verification includes an asynchronous digest outside the fake clock.
      await vi.waitFor(() => expect(binding).toHaveBeenCalledTimes(3));
      await vi.advanceTimersByTimeAsync(4_001);
      const result = await Promise.race([job, Promise.resolve(null)]);
      expect(result?.status).toBe(200);
      expect((await result!.json()).infra).toMatchObject({ gatewayOk: false, merkleOk: false });
      expect(cancel).toHaveBeenCalledTimes(3);
    } finally {
      vi.useRealTimers();
      mockEnv.GATEWAY = original;
    }
  });

  it('counts OAuth pool owners once without treating a stored pool as a login method', async () => {
    mockEnv.ADMIN_USER_IDS = 'admin-fixture';
    mockSessionUser.current = {
      id: 'admin-fixture', email: 'fixture@example.test', name: 'Test', emailVerified: true,
    };
    const { pg, db } = await createTestNeon();
    try {
      await pg.exec(`
        INSERT INTO public."user" (id, name, email)
        SELECT i::text, 'fixture', i || '@example.test' FROM generate_series(1, 5) i;
        INSERT INTO user_provider_credentials
          (id, user_id, provider, credential_type, ciphertext, iv, auth_tag)
        VALUES
          ('a', '1', 'openrouter', 'oauth-openrouter', '', '', ''),
          ('b', '1', 'kilo-gateway', 'oauth-kilo', '', '', ''),
          ('c', '2', 'kado', 'oauth_kado', '', '', ''),
          ('d', '3', 'bazaarlink', 'oauth', '', '', ''),
          ('e', '4', 'groq', 'byok', '', '', ''),
          ('f', '5', 'blockrun', 'zero-signup-cloud', '', '', '');
      `);
      mockDbExecute.mockImplementation(async statement => {
        const { rows } = await db.execute(statement as SQL);
        return { rows };
      });
      const res = await getOverview(new Request('https://wireseal.dev/api/admin/overview'));
      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.stats).toMatchObject({ usersWithPools: 5, totalConnectedPools: 6, oauthPoolUsers: 3 });
      expect(data.authBreakdown).toEqual([{ method: 'magic-link', count: 5 }]);
    } finally {
      await pg.close();
    }
  }, 30_000);

  it('stealth-hides unsupported HTTP methods behind 404 for unauthenticated callers and 405+no-store for admins', async () => {
    const unauthCalls = [
      getControls(new Request('https://wireseal.dev/api/admin/controls', { method: 'GET' })),
      deleteControls(new Request('https://wireseal.dev/api/admin/controls', { method: 'DELETE' })),
      postOverview(new Request('https://wireseal.dev/api/admin/overview', { method: 'POST' })),
      deleteUsers(new Request('https://wireseal.dev/api/admin/users', { method: 'DELETE' })),
      deleteProviders(new Request('https://wireseal.dev/api/admin/providers', { method: 'DELETE' })),
    ];

    for (const p of unauthCalls) {
      const res = await p;
      expect(res.status).toBe(404);
      expect(res.headers.get('x-robots-tag')).toBe('noindex, nofollow');
      expect(res.headers.get('cache-control')).toBe('private, no-store, max-age=0');
    }

    mockEnv.ADMIN_USER_IDS = 'usr_owner';
    mockSessionUser.current = {
      id: 'usr_owner',
      email: 'owner@wireseal.dev',
      name: 'Owner',
      emailVerified: true,
    };

    const admin405 = await getControls(
      new Request('https://wireseal.dev/api/admin/controls', { method: 'GET' }),
    );
    expect(admin405.status).toBe(405);
    expect(admin405.headers.get('x-robots-tag')).toBe('noindex, nofollow');
    expect(admin405.headers.get('cache-control')).toBe('private, no-store, max-age=0');
  });

  it('records outcome/status on ok and failed audit events and rate-limits authenticated admin mutations cleanly', async () => {
    mockEnv.ADMIN_USER_IDS = 'usr_owner';
    mockSessionUser.current = {
      id: 'usr_owner',
      email: 'owner@wireseal.dev',
      name: 'Owner',
      emailVerified: true,
    };

    mockVerifierFetch.mockResolvedValueOnce(
      new Response(JSON.stringify({ ok: false, error: 'boom' }), {
        status: 500,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    const failedCompactor = await postControls(
      new Request('https://wireseal.dev/api/admin/controls', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'trigger_compactor' }),
      }),
    );
    expect(failedCompactor.status).toBe(502);
    const auditEntries = JSON.parse(kvStore.get(KV_ADMIN_AUDIT_KEY)!) as Array<{
      action: string;
      outcome?: string;
      status?: number;
    }>;
    expect(auditEntries[0]?.action).toBe('ops.trigger_compactor');
    expect(auditEntries[0]?.outcome).toBe('error');
    expect(auditEntries[0]?.status).toBe(502);

    // Exhaust remaining 59 mutations in the 60/min window -> 61st returns 429 with ADMIN_NO_STORE_HEADERS
    for (let i = 0; i < 59; i++) {
      const okRes = await postControls(
        new Request('https://wireseal.dev/api/admin/controls', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'add_domain', domain: `spam${i}.xyz` }),
        }),
      );
      expect(okRes.status).toBe(200);
    }

    const limitedRes = await postControls(
      new Request('https://wireseal.dev/api/admin/controls', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'add_domain', domain: 'spam-over.xyz' }),
      }),
    );
    expect(limitedRes.status).toBe(429);
    expect(limitedRes.headers.get('retry-after')).toBeTruthy();
    expect(limitedRes.headers.get('x-robots-tag')).toBe('noindex, nofollow');
    expect(limitedRes.headers.get('cache-control')).toBe('private, no-store, max-age=0');

    // Unauthenticated callers STILL receive stealth 404 even while admin actor is rate-limited
    mockSessionUser.current = null;
    const stealthRes = await postControls(
      new Request('https://wireseal.dev/api/admin/controls', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'add_domain', domain: 'probe.xyz' }),
      }),
    );
    expect(stealthRes.status).toBe(404);

    // Verify honest dual retention copy + explicit Next/edge headers
    const consoleSrc = readFileSync(
      resolve(import.meta.dirname, '../../components/admin-console.tsx'),
      'utf8',
    );
    expect(consoleSrc).toContain('Last 100 events / up to 30 days');
    const nextCfg = readFileSync(resolve(import.meta.dirname, '../../../next.config.ts'), 'utf8');
    expect(nextCfg).toContain("source: '/admin'");
    expect(nextCfg).toContain("source: '/api/admin/:path*'");
    expect(nextCfg).toContain("value: 'noindex, nofollow'");
    expect(nextCfg).toContain("value: 'private, no-store, max-age=0'");
  });
});
