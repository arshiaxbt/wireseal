// SPDX-License-Identifier: AGPL-3.0-only
import { beforeEach, describe, expect, it, vi } from 'vitest';

const {
  kvStore,
  mockKv,
  mockEnv,
  mockSessionUser,
  mockGetSession,
  mockDbExecute,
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
      new Response(JSON.stringify({ ok: true, treeSize: 356, origin: 'wireseal.dev/transparency/v1' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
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
  const mockDbExecute = vi.fn(async (_query: unknown) => ({ rows: [] as Array<Record<string, unknown>> }));
  return {
    kvStore,
    mockKv,
    mockEnv,
    mockSessionUser,
    mockGetSession,
    mockDbExecute,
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

vi.mock('@wireseal/db', () => ({
  createNeonHttpDb: () => ({
    execute: mockDbExecute,
  }),
}));

import {
  resetAdminControlsCacheForTests,
  readAdminRuntimeControls,
  KV_ADMIN_CONTROLS_KEY,
  KV_ADMIN_AUDIT_KEY,
} from '@/lib/admin-controls';
import { isDisposableEmailDomain } from '@/lib/email-guard';
import { GET as getUsers, POST as postUsers } from '@/app/api/admin/users/route';
import { GET as getProviders, POST as postProviders } from '@/app/api/admin/providers/route';
import { POST as postControls } from '@/app/api/admin/controls/route';
import { GET as getOverview } from '@/app/api/admin/overview/route';
import { KV_CATALOG_LIVE_KEY, KV_PROVIDER_OUTAGES_KEY } from '@/lib/wireseal-data';

describe('Wireseal Owner Admin Panel security & operations', () => {
  beforeEach(() => {
    kvStore.clear();
    resetAdminControlsCacheForTests();
    delete mockEnv.ADMIN_USER_IDS;
    delete mockEnv.ADMIN_EMAILS;
    mockSessionUser.current = null;
    mockGetSession.mockClear();
    mockDbExecute.mockReset();
    mockDbExecute.mockResolvedValue({ rows: [] });
    mockKv.get.mockClear();
    mockKv.put.mockClear();
    mockKv.delete.mockClear();
    mockVerifierFetch.mockClear();
    mockGatewayFetch.mockClear();
  });

  it('fails closed with stealth 404 + no-store + noindex when allowlists are unset', async () => {
    mockSessionUser.current = {
      id: 'usr_owner',
      email: 'owner@wireseal.dev',
      name: 'Owner',
      emailVerified: true,
    };
    const res = await getOverview(new Request('https://wireseal.dev/api/admin/overview'));
    expect(res.status).toBe(404);
    expect(res.headers.get('cache-control')).toContain('no-store');
    expect(res.headers.get('x-robots-tag')).toBe('noindex, nofollow');
    expect(mockGetSession).not.toHaveBeenCalled();
  });

  it('fails closed with 404 for unauthenticated, non-admin, unverified email, and synthetic OAuth email', async () => {
    mockEnv.ADMIN_EMAILS = 'owner@wireseal.dev,x@oauth.wireseal.dev';

    // 1. Unauthenticated
    let res = await getUsers(new Request('https://wireseal.dev/api/admin/users'));
    expect(res.status).toBe(404);

    // 2. Non-admin verified user
    mockSessionUser.current = {
      id: 'usr_random',
      email: 'user@gmail.com',
      name: 'Random',
      emailVerified: true,
    };
    res = await getUsers(new Request('https://wireseal.dev/api/admin/users'));
    expect(res.status).toBe(404);

    // 3. Matching email but emailVerified === false
    mockSessionUser.current = {
      id: 'usr_unverified',
      email: 'owner@wireseal.dev',
      name: 'Spoof',
      emailVerified: false,
    };
    res = await getUsers(new Request('https://wireseal.dev/api/admin/users'));
    expect(res.status).toBe(404);

    // 4. Synthetic OAuth email must NEVER authorize via ADMIN_EMAILS
    mockSessionUser.current = {
      id: 'usr_synth',
      email: 'x@oauth.wireseal.dev',
      name: 'Synth',
      emailVerified: true,
    };
    res = await getUsers(new Request('https://wireseal.dev/api/admin/users'));
    expect(res.status).toBe(404);
  });

  it('authorizes by ADMIN_USER_IDS even with synthetic OAuth email and disables cookie cache', async () => {
    mockEnv.ADMIN_USER_IDS = 'usr_owner_id';
    mockSessionUser.current = {
      id: 'usr_owner_id',
      email: '12345@oauth.wireseal.dev',
      name: 'Owner',
      emailVerified: false,
    };

    const res = await getProviders(new Request('https://wireseal.dev/api/admin/providers'));
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toContain('no-store');
    expect(res.headers.get('x-robots-tag')).toBe('noindex, nofollow');
    expect(mockGetSession).toHaveBeenCalledWith(
      expect.objectContaining({
        query: { disableCookieCache: true },
      }),
    );
  });

  it('rejects cross-origin POST mutations with 403 CSRF protection', async () => {
    mockEnv.ADMIN_EMAILS = 'owner@wireseal.dev';
    mockSessionUser.current = {
      id: 'usr_owner',
      email: 'owner@wireseal.dev',
      name: 'Owner',
      emailVerified: true,
    };

    const res = await postControls(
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
    expect(res.status).toBe(403);
    expect(res.headers.get('x-robots-tag')).toBe('noindex, nofollow');
    expect(kvStore.has(KV_ADMIN_CONTROLS_KEY)).toBe(false);
  });

  it('prevents self-lockout on disable_keys and revoke_sessions', async () => {
    mockEnv.ADMIN_USER_IDS = 'usr_owner';
    mockSessionUser.current = {
      id: 'usr_owner',
      email: 'owner@wireseal.dev',
      name: 'Owner',
      emailVerified: true,
    };

    for (const action of ['disable_keys', 'revoke_sessions'] as const) {
      const res = await postUsers(
        new Request('https://wireseal.dev/api/admin/users', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action, userId: 'usr_owner' }),
        }),
      );
      expect(res.status).toBe(400);
    }
    expect(mockDbExecute).not.toHaveBeenCalled();
  });

  it('enforces strict Zero-Knowledge output in GET /api/admin/users', async () => {
    mockEnv.ADMIN_EMAILS = 'owner@wireseal.dev';
    mockSessionUser.current = {
      id: 'usr_owner',
      email: 'owner@wireseal.dev',
      name: 'Owner',
      emailVerified: true,
    };

    mockDbExecute.mockResolvedValueOnce({
      rows: [
        {
          id: 'usr_alice',
          name: 'Alice',
          email: 'alice@gmail.com',
          email_verified: true,
          created_at: '2026-12-27T01:00:00.000Z',
          auth_providers: ['github'],
          connected_providers: ['openrouter', 'groq'],
          active_keys: 2,
          disabled_keys: 0,
          total_requests: 42,
          last_request_at: '2026-12-27T05:00:00.000Z',
          // Even if a mock row somehow carried sensitive properties, projection drops them:
          encrypted_key: 'SECRET_ENC',
          ciphertext: 'SECRET_CIPHER',
          access_token: 'SECRET_TOKEN',
          key: 'SECRET_HASH',
        },
      ],
    });

    const res = await getUsers(new Request('https://wireseal.dev/api/admin/users?filter=real'));
    expect(res.status).toBe(200);
    const bodyText = await res.text();
    expect(bodyText).not.toContain('encrypted_key');
    expect(bodyText).not.toContain('ciphertext');
    expect(bodyText).not.toContain('access_token');
    expect(bodyText).not.toContain('SECRET_');
    const json = JSON.parse(bodyText) as { users: Array<{ email: string; connectedProviders: string[] }> };
    expect(json.users).toHaveLength(1);
    expect(json.users[0]?.connectedProviders).toEqual(['openrouter', 'groq']);
  });

  it('pauses user keys, purges KV hashes server-side without returning them, revokes sessions, and audits', async () => {
    mockEnv.ADMIN_USER_IDS = 'usr_owner';
    mockSessionUser.current = {
      id: 'usr_owner',
      email: 'owner@wireseal.dev',
      name: 'Owner',
      emailVerified: true,
    };

    kvStore.set('apikey:sha256:hash_abc123', '{}');
    kvStore.set('apikey:hash_abc123', '{}');

    mockDbExecute
      .mockResolvedValueOnce({ rows: [{ id: 'usr_bad', email: 'bot@burner.xyz' }] })
      .mockResolvedValueOnce({ rows: [{ key: 'hash_abc123' }] })
      .mockResolvedValueOnce({ rows: [{ id: 'sess_1' }, { id: 'sess_2' }] });

    const res = await postUsers(
      new Request('https://wireseal.dev/api/admin/users', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'disable_keys', userId: 'usr_bad', reason: 'abuse' }),
      }),
    );
    expect(res.status).toBe(200);
    const bodyText = await res.text();
    expect(bodyText).not.toContain('hash_abc123');
    expect(JSON.parse(bodyText)).toEqual({
      ok: true,
      action: 'disable_keys',
      userId: 'usr_bad',
      affectedKeys: 1,
      revokedSessions: 2,
    });
    expect(kvStore.has('apikey:sha256:hash_abc123')).toBe(false);
    expect(kvStore.has('apikey:hash_abc123')).toBe(false);
    expect(kvStore.get(KV_ADMIN_AUDIT_KEY)).toContain('user.disable_keys');
    expect(kvStore.get(KV_ADMIN_AUDIT_KEY)).not.toContain('hash_abc123');
  });

  it('persists dynamic controls (kill-switch, extra blocked domains, key cap) and enforces domain blocking', async () => {
    mockEnv.ADMIN_EMAILS = 'owner@wireseal.dev';
    mockSessionUser.current = {
      id: 'usr_owner',
      email: 'owner@wireseal.dev',
      name: 'Owner',
      emailVerified: true,
    };

    // Rejects major provider blocking
    const badRes = await postControls(
      new Request('https://wireseal.dev/api/admin/controls', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'update_controls',
          extraBlockedEmailDomains: ['gmail.com'],
        }),
      }),
    );
    expect(badRes.status).toBe(400);

    const okRes = await postControls(
      new Request('https://wireseal.dev/api/admin/controls', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'update_controls',
          magicLinkDisabled: true,
          extraBlockedEmailDomains: ['SpamWave.XYZ'],
          maxActiveKeysPerUserOverride: 5,
        }),
      }),
    );
    expect(okRes.status).toBe(200);
    const controls = await readAdminRuntimeControls();
    expect(controls.magicLinkDisabled).toBe(true);
    expect(controls.extraBlockedEmailDomains).toEqual(['spamwave.xyz']);
    expect(controls.maxActiveKeysPerUserOverride).toBe(5);
    expect(isDisposableEmailDomain('bot@sub.spamwave.xyz', controls.extraBlockedEmailDomains)).toBe(true);
    expect(isDisposableEmailDomain('real@gmail.com', controls.extraBlockedEmailDomains)).toBe(false);
  });

  it('writes and clears Gateway-compatible provider:outage:v1 payload and clears catalog cache', async () => {
    mockEnv.ADMIN_EMAILS = 'owner@wireseal.dev';
    mockSessionUser.current = {
      id: 'usr_owner',
      email: 'owner@wireseal.dev',
      name: 'Owner',
      emailVerified: true,
    };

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
    const rawOutage = kvStore.get(KV_PROVIDER_OUTAGES_KEY);
    expect(rawOutage).toBeDefined();
    const parsedOutage = JSON.parse(rawOutage!) as {
      version: number;
      updatedAtMs: number;
      providers: Record<string, { reason: string; detectedAtMs: number; expiresAtMs: number }>;
    };
    expect(parsedOutage.version).toBe(1);
    expect(parsedOutage.providers.groq?.reason).toBe('manual_maint');
    expect(parsedOutage.providers.groq?.expiresAtMs).toBeGreaterThan(parsedOutage.updatedAtMs);

    const clearRes = await postProviders(
      new Request('https://wireseal.dev/api/admin/providers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'clear_outage', provider: 'groq' }),
      }),
    );
    expect(clearRes.status).toBe(200);
    expect(kvStore.has(KV_PROVIDER_OUTAGES_KEY)).toBe(false);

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

  it('triggers verifier Merkle compactor via service binding with internal secret', async () => {
    mockEnv.ADMIN_USER_IDS = 'usr_owner';
    mockSessionUser.current = {
      id: 'usr_owner',
      email: 'owner@wireseal.dev',
      name: 'Owner',
      emailVerified: true,
    };

    const res = await postControls(
      new Request('https://wireseal.dev/api/admin/controls', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'trigger_compactor' }),
      }),
    );
    expect(res.status).toBe(200);
    expect(mockVerifierFetch).toHaveBeenCalledTimes(1);
    const reqArg = mockVerifierFetch.mock.calls[0]![0] as Request;
    expect(reqArg.url).toBe('https://verifier.internal/internal/compact');
    expect(reqArg.headers.get('X-Wireseal-Internal-Secret')).toBe('internal-secret-test');
    const json = (await res.json()) as { ok: boolean; summary: { receiptsCompacted: number } };
    expect(json.ok).toBe(true);
    expect(json.summary.receiptsCompacted).toBe(4);
  });
});
