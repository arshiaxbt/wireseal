// SPDX-License-Identifier: AGPL-3.0-only
import { PgDialect } from 'drizzle-orm/pg-core';
import type { SQL } from 'drizzle-orm';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  decryptSecret,
  encryptSecret,
  generateAesGcmMasterKeyBase64,
  getModelById,
  MAX_CREDENTIALS_PER_USER,
  UPSTREAM_PROVIDER_IDS,
  type IncidentRecord,
  type WiresealModel,
  type WiresealReceipt,
} from '@wireseal/shared';
import type { CloudflareKvBinding, WiresealCloudflareEnv } from '../runtime-env';

const {
  mockCreateNeonHttpDb,
  mockGetCloudflareEnv,
  mockGetCloudflareExecutionContext,
  mockNextHeadersState,
} = vi.hoisted(() => ({
  mockCreateNeonHttpDb: vi.fn(),
  mockGetCloudflareEnv: vi.fn<() => Promise<WiresealCloudflareEnv | null>>(async () => null),
  mockGetCloudflareExecutionContext: vi.fn(async () => null),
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

vi.mock('../runtime-env', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../runtime-env')>();
  return {
    ...actual,
    getCloudflareEnv: () => mockGetCloudflareEnv(),
    getCloudflareExecutionContext: () => mockGetCloudflareExecutionContext(),
  };
});

import {
  decryptUserProviderCredentialForModel,
  getDemoCredsStore,
  getDemoKeysStore,
  parseStoredOAuthEnvelope,
  refreshStoredOAuthEnvelope,
  serializeStoredOAuthEnvelope,
  type StoredCredentialSummary,
} from '../credentials-store';
import { CLOUDFLARE_OAUTH_SCOPE, resolveCloudflareIdentity } from '../oauth-session';
import {
  KV_QUARANTINE_INCIDENTS_KEY,
  loadQuarantineIncidents,
  parseQuarantineIncidentsCache,
  resetWiresealDirectoryCacheForTests,
} from '../wireseal-data';
import { GET as cloudflareStart } from '@/app/api/oauth/cloudflare/start/route';
import { POST as postCredentials } from '@/app/api/credentials/route';
import { POST as postKeys } from '@/app/api/keys/route';
import { GET as getModels } from '@/app/api/models/route';
import { POST as postPlaygroundChat } from '@/app/api/playground/chat/route';
import { GET as getOpenApi } from '@/app/openapi.json/route';

function createMemoryKv(): CloudflareKvBinding & {
  readonly store: Map<string, { readonly value: string; readonly ttl?: number }>;
  readonly deletedKeys: string[];
  readonly getCalls: string[];
  readonly putCalls: Array<{ readonly key: string; readonly value: string; readonly ttl?: number }>;
} {
  const store = new Map<string, { readonly value: string; readonly ttl?: number }>();
  const deletedKeys: string[] = [];
  const getCalls: string[] = [];
  const putCalls: Array<{ readonly key: string; readonly value: string; readonly ttl?: number }> =
    [];
  return {
    store,
    deletedKeys,
    getCalls,
    putCalls,
    async get(key: string) {
      getCalls.push(key);
      return store.get(key)?.value ?? null;
    },
    async put(key: string, value: string, options?: { expirationTtl?: number }) {
      putCalls.push({ key, value, ttl: options?.expirationTtl });
      store.set(key, { value, ttl: options?.expirationTtl });
    },
    async delete(key: string) {
      deletedKeys.push(key);
      store.delete(key);
    },
  };
}

describe('V4.2 Web Backend Audit, Vault Longevity & TTFB Performance Fixes', () => {
  const originalEnv = { ...process.env };

  beforeEach(() => {
    process.env = { ...originalEnv };
    delete process.env.DATABASE_URL;
    delete process.env.ENVIRONMENT;
    delete process.env.VERCEL_ENV;
    delete process.env.WIRESEAL_BYOK_MASTER_KEY;
    delete process.env.CLOUDFLARE_OAUTH_CLIENT_ID;
    delete process.env.CLOUDFLARE_OAUTH_CLIENT_SECRET;
    delete process.env.KADO_OAUTH_CLIENT_ID;
    delete process.env.KADO_OAUTH_CLIENT_SECRET;
    delete process.env.TURNSTILE_SECRET_KEY;
    getDemoCredsStore().clear();
    getDemoKeysStore().clear();
    resetWiresealDirectoryCacheForTests();
    mockCreateNeonHttpDb.mockReset();
    mockGetCloudflareEnv.mockReset();
    mockGetCloudflareEnv.mockResolvedValue(null);
    mockGetCloudflareExecutionContext.mockReset();
    mockGetCloudflareExecutionContext.mockResolvedValue(null);
    mockNextHeadersState.current = new Headers({
      host: 'localhost:3000',
      'x-wireseal-demo-session': '1',
    });
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  describe('1. Cloudflare OAuth Scope (account-settings.read)', () => {
    it('uses account-settings.read and NEVER account.read across oauth-session and /start', async () => {
      expect(CLOUDFLARE_OAUTH_SCOPE).toBe(
        'ai.read ai.write account-settings.read offline_access',
      );
      expect(CLOUDFLARE_OAUTH_SCOPE).toContain('account-settings.read');
      expect(CLOUDFLARE_OAUTH_SCOPE).not.toContain('account.read');

      const identity = await resolveCloudflareIdentity(
        '0123456789abcdef0123456789abcdef',
        'Test Account',
        null,
      );
      expect(identity.scope).toBe('ai.read ai.write account-settings.read offline_access');
      expect(identity.scope).not.toContain('account.read');

      process.env.CLOUDFLARE_OAUTH_CLIENT_ID = 'cf_client_v42';
      const startRes = await cloudflareStart(
        new Request('http://localhost:3000/api/oauth/cloudflare/start', {
          headers: { host: 'localhost:3000', 'x-wireseal-demo-session': '1' },
        }),
      );
      expect(startRes.status).toBe(303);
      const authUrl = new URL(startRes.headers.get('location')!);
      const scope = authUrl.searchParams.get('scope') ?? '';
      expect(scope).toBe('ai.read ai.write account-settings.read offline_access');
      expect(scope).toContain('account-settings.read');
      expect(scope).not.toContain('account.read');
    });
  });

  describe('2. KV-First quarantine:incidents:v1 TTFB Optimization', () => {
    it('serves empty [] from GATEWAY_KV immediately without touching Neon Postgres', async () => {
      process.env.DATABASE_URL = 'postgres://user:pass@neon.example/wireseal';
      const kv = createMemoryKv();
      kv.store.set(KV_QUARANTINE_INCIDENTS_KEY, { value: '[]', ttl: 600 });

      const incidents = await loadQuarantineIncidents({ GATEWAY_KV: kv }, 50);
      expect(incidents).toEqual([]);
      expect(kv.getCalls).toEqual([KV_QUARANTINE_INCIDENTS_KEY]);
      expect(mockCreateNeonHttpDb).not.toHaveBeenCalled();
    });

    it('serves populated incidents from GATEWAY_KV without querying Neon Postgres', async () => {
      process.env.DATABASE_URL = 'postgres://user:pass@neon.example/wireseal';
      const kv = createMemoryKv();
      const sample: IncidentRecord = {
        id: 'inc_quarantine_1',
        type: 'drift-quarantine',
        modelId: 'z-ai/glm-5.3:free',
        provider: 'openrouter',
        detail: '[quarantined] drift threshold exceeded',
        createdAt: '2026-12-23T12:00:00.000Z',
      };
      kv.store.set(KV_QUARANTINE_INCIDENTS_KEY, { value: JSON.stringify([sample]), ttl: 600 });

      const incidents = await loadQuarantineIncidents({ GATEWAY_KV: kv }, 50);
      expect(incidents).toEqual([sample]);
      expect(mockCreateNeonHttpDb).not.toHaveBeenCalled();
    });

    it('queries Neon Postgres ONCE on KV miss via execute() and seeds even [] into GATEWAY_KV with 600s TTL', async () => {
      process.env.DATABASE_URL = 'postgres://user:pass@neon.example/wireseal';
      const kv = createMemoryKv();
      const execute = vi.fn(async () => []);
      const findMany = vi.fn(() => ({ execute }));
      mockCreateNeonHttpDb.mockReturnValue({
        query: {
          modelQuarantineEvents: { findMany },
        },
      });

      const first = await loadQuarantineIncidents({ GATEWAY_KV: kv }, 50);
      expect(first).toEqual([]);
      expect(findMany).toHaveBeenCalledTimes(1);
      expect(execute).toHaveBeenCalledTimes(1);
      expect(kv.putCalls).toEqual([
        {
          key: KV_QUARANTINE_INCIDENTS_KEY,
          value: '[]',
          ttl: 600,
        },
      ]);

      // Second request MUST hit KV and NEVER wake Neon Postgres again
      const second = await loadQuarantineIncidents({ GATEWAY_KV: kv }, 50);
      expect(second).toEqual([]);
      expect(findMany).toHaveBeenCalledTimes(1);
      expect(execute).toHaveBeenCalledTimes(1);
    });

    it('enforces the 400ms timeout on slow Neon cold wakes, executes once, and skips KV caching', async () => {
      process.env.DATABASE_URL = 'postgres://user:pass@neon.example/wireseal';
      const kv = createMemoryKv();
      const execute = vi.fn(
        () => new Promise<never[]>(() => {}), // intentionally unresolved cold-wake hang
      );
      const findMany = vi.fn(() => ({ execute }));
      mockCreateNeonHttpDb.mockReturnValue({
        query: {
          modelQuarantineEvents: { findMany },
        },
      });

      const startedAt = Date.now();
      const incidents = await loadQuarantineIncidents({ GATEWAY_KV: kv }, 50);
      const elapsedMs = Date.now() - startedAt;

      expect(incidents).toEqual([]);
      expect(execute).toHaveBeenCalledTimes(1);
      expect(elapsedMs).toBeGreaterThanOrEqual(350);
      expect(elapsedMs).toBeLessThan(850);
      expect(kv.putCalls).toEqual([]);
      expect(kv.store.get(KV_QUARANTINE_INCIDENTS_KEY)).toBeUndefined();
    });

    it('parses both bare arrays and { incidents: [] } payloads cleanly', () => {
      expect(parseQuarantineIncidentsCache(null)).toBeNull();
      expect(parseQuarantineIncidentsCache('not-json')).toBeNull();
      expect(parseQuarantineIncidentsCache('[]')).toEqual([]);
      expect(parseQuarantineIncidentsCache('{"incidents":[]}')).toEqual([]);
    });
  });

  describe('3. Robust parseStoredOAuthEnvelope & Automatic OAuth Token Refresh', () => {
    it('parses StoredOAuthEnvelope regardless of JSON key order or whitespace', () => {
      const reordered = JSON.stringify(
        {
          accountId: '0123456789abcdef0123456789abcdef',
          expiresAtMs: 1_900_000_000_000,
          refreshToken: 'cf_rt_reordered',
          accessToken: 'cf_tok_reordered',
          provider: 'cloudflare-workers-ai',
          __wiresealOAuth: 1,
        },
        null,
        2,
      );
      expect(reordered.startsWith('{"__wiresealOAuth":1')).toBe(false);

      const parsed = parseStoredOAuthEnvelope(reordered);
      expect(parsed).toEqual({
        __wiresealOAuth: 1,
        provider: 'cloudflare-workers-ai',
        accessToken: 'cf_tok_reordered',
        refreshToken: 'cf_rt_reordered',
        expiresAtMs: 1_900_000_000_000,
        accountId: '0123456789abcdef0123456789abcdef',
      });

      // Plain API keys and invalid payloads return null safely
      expect(parseStoredOAuthEnvelope('sk-or-v1-plain-key')).toBeNull();
      expect(parseStoredOAuthEnvelope('{"__wiresealOAuth":2,"provider":"kado"}')).toBeNull();
      expect(parseStoredOAuthEnvelope('[{"__wiresealOAuth":1}]')).toBeNull();
      expect(parseStoredOAuthEnvelope('{"__wiresealOAuth":1,"provider":"unknown"}')).toBeNull();
    });

    it('refreshes expired Kilo Gateway envelope inside decryptUserProviderCredentialForModel, persists rotated token to Neon, and purges KV', async () => {
      const masterKey = await generateAesGcmMasterKeyBase64();
      process.env.DATABASE_URL = 'postgres://user:pass@neon.example/wireseal';
      process.env.WIRESEAL_BYOK_MASTER_KEY = masterKey;

      const kv = createMemoryKv();
      mockGetCloudflareEnv.mockResolvedValue({ GATEWAY_KV: kv });

      const userId = 'usr_kilo_refresh';
      const expiredEnvelope = serializeStoredOAuthEnvelope({
        __wiresealOAuth: 1,
        provider: 'kilo-gateway',
        accessToken: 'kilo_expired_jwt_old',
        refreshToken: 'kilo_rt_old_single_use',
        expiresAtMs: Date.now() - 10_000,
        clientId: 'https://wireseal.dev/oauth/kilo-client.json',
        resource: 'https://ai-gateway.kilo.ai',
        scope: 'kilo-gateway:inference',
      });
      const encrypted = await encryptSecret(expiredEnvelope, masterKey, `${userId}:kilo-gateway`);

      let persistedSetPayload: Record<string, unknown> | null = null;
      const execute = vi.fn(async (query: SQL) => {
        const { sql, params } = new PgDialect().sqlToQuery(query);
        if (sql.trimStart().startsWith('INSERT INTO verification')) {
          return { rows: [{ id: 'oauth-refresh-lease:cred_kilo_1' }] };
        }
        persistedSetPayload = JSON.parse(String(params[0]))[0];
        return { rows: [{ id: 'cred_kilo_1', generation: '1' }] };
      });
      mockCreateNeonHttpDb.mockReturnValue({
        query: {
          userProviderCredentials: {
            findMany: vi.fn(async () => [
              {
                id: 'cred_kilo_1',
                userId,
                provider: 'kilo-gateway',
                keyLabel: 'primary',
                credentialType: 'oauth-kilo',
                ciphertext: encrypted.ciphertext,
                iv: encrypted.iv,
                authTag: encrypted.authTag,
                expiresAt: null,
                createdAt: new Date('2026-12-01T00:00:00Z'),
              },
            ]),
          },
        },
        execute,
      });

      const fetchMock = vi.fn(async (input: string | URL, init?: RequestInit) => {
        expect(String(input)).toBe('https://uts.kiloapps.io/token');
        const params = new URLSearchParams(String(init?.body));
        expect(params.get('grant_type')).toBe('refresh_token');
        expect(params.get('refresh_token')).toBe('kilo_rt_old_single_use');
        expect(params.get('client_id')).toBe('https://wireseal.dev/oauth/kilo-client.json');
        expect(params.get('resource')).toBe('https://ai-gateway.kilo.ai');
        return new Response(
          JSON.stringify({
            access_token: 'top_level_ignored',
            refresh_token: 'kilo_rt_rotated_new',
            expires_in: 1800,
            issued_tokens: [
              {
                scope: 'kilo-gateway:inference',
                access_token: 'kilo_fresh_jwt_new',
                expires_in: 3600,
              },
            ],
          }),
          { status: 200 },
        );
      });
      vi.stubGlobal('fetch', fetchMock);

      const baseModel = getModelById('z-ai/glm-5.3:free')!;
      const kiloModel: WiresealModel = {
        ...baseModel,
        routes: [
          {
            ...baseModel.routes[0]!,
            provider: 'kilo-gateway',
            upstreamModelId: 'z-ai/glm-5.3:free',
            priority: 1,
            privacyPolicy: 'upstream-logs-no-train',
          },
        ],
      };

      const cred = await decryptUserProviderCredentialForModel(
        { userId, isDemo: false },
        kiloModel,
        'kilo-gateway',
      );

      expect(cred).toEqual({
        provider: 'kilo-gateway',
        keyLabel: 'primary',
        apiKey: 'kilo_fresh_jwt_new',
        quotaSource: 'oauth-kilo',
      });
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(execute).toHaveBeenCalledTimes(2);
      expect(kv.deletedKeys).toContain(`creds:v1:${userId}`);

      // Verify rotated refresh token was encrypted & persisted into Neon DB
      expect(persistedSetPayload).not.toBeNull();
      const decryptedPersisted = await decryptSecret(
        {
          algorithm: 'AES-256-GCM',
          ciphertext: String(persistedSetPayload!.ciphertext),
          iv: String(persistedSetPayload!.iv),
          authTag: String(persistedSetPayload!.tag),
        },
        masterKey,
        `${userId}:kilo-gateway`,
      );
      const parsedPersisted = parseStoredOAuthEnvelope(decryptedPersisted);
      expect(parsedPersisted?.accessToken).toBe('kilo_fresh_jwt_new');
      expect(parsedPersisted?.refreshToken).toBe('kilo_rt_rotated_new');
    });

    it('refreshes Cloudflare Workers AI & Kado envelopes cleanly and rejects hard-expired tokens on refresh failure', async () => {
      process.env.CLOUDFLARE_OAUTH_CLIENT_SECRET = 'cf_secret_v42';
      process.env.KADO_OAUTH_CLIENT_SECRET = 'kado_secret_v42';

      const cfFetchImpl: typeof globalThis.fetch = async (input, init) => {
        expect(String(input)).toBe('https://dash.cloudflare.com/oauth2/token');
        const params = new URLSearchParams(String(init?.body));
        expect(params.get('client_secret')).toBe('cf_secret_v42');
        expect(params.get('scope')).toBe(CLOUDFLARE_OAUTH_SCOPE);
        return new Response(
          JSON.stringify({ access_token: 'cf_new_tok', expires_in: 3600 }),
          { status: 200 },
        );
      };
      const cfRefreshed = await refreshStoredOAuthEnvelope({
        envelope: {
          __wiresealOAuth: 1,
          provider: 'cloudflare-workers-ai',
          accessToken: 'cf_old_tok',
          refreshToken: 'cf_rt_keep',
          expiresAtMs: Date.now() - 5_000,
          clientId: 'cf_client_1',
          scope: CLOUDFLARE_OAUTH_SCOPE,
          accountId: '0123456789abcdef0123456789abcdef',
        },
        fetchImpl: cfFetchImpl,
      });
      expect(cfRefreshed?.accessToken).toBe('cf_new_tok');
      expect(cfRefreshed?.refreshToken).toBe('cf_rt_keep');
      expect(cfRefreshed?.accountId).toBe('0123456789abcdef0123456789abcdef');

      const kadoFetchImpl: typeof globalThis.fetch = async (input, init) => {
        expect(String(input)).toBe('https://api.kado.so/oauth/token');
        const params = new URLSearchParams(String(init?.body));
        expect(params.get('client_secret')).toBe('kado_secret_v42');
        return new Response(
          JSON.stringify({
            access_token: 'kado_new_tok',
            refresh_token: 'kado_rt_rotated',
            expires_in: 3600,
          }),
          { status: 200 },
        );
      };
      const kadoRefreshed = await refreshStoredOAuthEnvelope({
        envelope: {
          __wiresealOAuth: 1,
          provider: 'kado',
          accessToken: 'kado_old_tok',
          refreshToken: 'kado_rt_old',
          expiresAtMs: Date.now() - 5_000,
          clientId: 'kado_client_1',
          scope: 'llm:inference',
        },
        fetchImpl: kadoFetchImpl,
      });
      expect(kadoRefreshed?.accessToken).toBe('kado_new_tok');
      expect(kadoRefreshed?.refreshToken).toBe('kado_rt_rotated');

      // Hard-expired token whose refresh fails MUST return null (never send expired JWT!)
      const masterKey = await generateAesGcmMasterKeyBase64();
      process.env.DATABASE_URL = 'postgres://user:pass@neon.example/wireseal';
      process.env.WIRESEAL_BYOK_MASTER_KEY = masterKey;
      const userId = 'usr_expired_fail';
      const deadEnvelope = serializeStoredOAuthEnvelope({
        __wiresealOAuth: 1,
        provider: 'kado',
        accessToken: 'kado_dead_jwt',
        refreshToken: 'kado_revoked_rt',
        expiresAtMs: Date.now() - 120_000,
      });
      const encDead = await encryptSecret(deadEnvelope, masterKey, `${userId}:kado`);
      mockCreateNeonHttpDb.mockReturnValue({
        query: {
          userProviderCredentials: {
            findMany: vi.fn(async () => [
              {
                id: 'cred_kado_dead',
                userId,
                provider: 'kado',
                keyLabel: 'primary',
                credentialType: 'oauth-kado',
                ciphertext: encDead.ciphertext,
                iv: encDead.iv,
                authTag: encDead.authTag,
                expiresAt: null,
                createdAt: new Date('2026-12-01T00:00:00Z'),
              },
            ]),
          },
        },
        execute: vi.fn()
          .mockResolvedValueOnce({ rows: [{ id: 'oauth-refresh-lease:cred_kado_dead' }] })
          .mockResolvedValueOnce({ rows: [] }),
      });
      vi.stubGlobal('fetch', vi.fn(async () => new Response('invalid_grant', { status: 400 })));

      const baseModelForKado = getModelById('z-ai/glm-5.3:free')!;
      const kadoModel: WiresealModel = {
        ...baseModelForKado,
        routes: [
          {
            ...baseModelForKado.routes[0]!,
            provider: 'kado',
            upstreamModelId: 'glm-5.3',
            priority: 1,
            privacyPolicy: 'upstream-trains',
          },
        ],
      };
      const deadResult = await decryptUserProviderCredentialForModel(
        { userId, isDemo: false },
        kadoModel,
        'kado',
      );
      expect(deadResult).toBeNull();
    });
  });

  describe('4. Retired Credential Filtering & API Key rateLimitMax=120', () => {
    it.each([
      ['llm-kiwi', 'upstream-free-non-zdr'],
      ['z-ai', 'z-ai-regional-non-zdr'],
    ])('requires explicit consent and BYOK to save %s', async (provider, complianceGate) => {
      const save = (complianceAccepted: boolean, credentialType = 'byok') =>
        postCredentials(new Request('http://localhost:3000/api/credentials', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ provider, credentialType, apiKey: 'test_byok_key', complianceAccepted }),
        }));

      expect((await save(false)).status).toBe(400);
      expect((await save(true, 'zero-signup-cloud')).status).toBe(400);
      const accepted = await save(true);
      expect(accepted.status).toBe(200);
      expect(await accepted.json()).toMatchObject({
        credential: { provider, credentialType: 'byok', complianceGate, complianceAttestedAt: expect.any(String) },
      });
    });

    it('ignores retired legacy provider rows when counting against MAX_CREDENTIALS_PER_USER', async () => {
      const existing: StoredCredentialSummary[] = [];
      // Fill MAX_CREDENTIALS_PER_USER - 1 active slots
      const activeProviders = UPSTREAM_PROVIDER_IDS.filter((p) => p !== 'groq' && p !== 'z-ai');
      for (let i = 0; i < MAX_CREDENTIALS_PER_USER - 1; i++) {
        existing.push({
          id: `cred_active_${i}`,
          provider: activeProviders[i % activeProviders.length]!,
          keyLabel: `slot-${i}`,
          credentialType: 'byok',
          keyHint: 'sk-...1234',
          complianceGate: null,
          complianceAttestedAt: null,
          expiresAt: null,
          updatedAt: '2026-12-23T00:00:00.000Z',
        });
      }
      // Add 4 retired legacy rows (total rows > MAX_CREDENTIALS_PER_USER, active rows = MAX - 1)
      for (const retired of ['pollinations-byop', 'sambanova', 'z-ai', 'jina']) {
        existing.push({
          id: `cred_retired_${retired}`,
          provider: retired,
          keyLabel: 'primary',
          credentialType: 'byok',
          keyHint: 'legacy',
          complianceGate: null,
          complianceAttestedAt: null,
          expiresAt: null,
          updatedAt: '2026-12-01T00:00:00.000Z',
        });
      }
      getDemoCredsStore().set('demo-user-local', existing);

      // Adding the final active slot MUST succeed despite retired legacy rows!
      const saveOk = await postCredentials(
        new Request('http://localhost:3000/api/credentials', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            provider: 'groq',
            keyLabel: 'primary',
            apiKey: 'gsk_valid_slot_123456',
          }),
        }),
      );
      expect(saveOk.status).toBe(200);

      // Now active slots == MAX_CREDENTIALS_PER_USER, so adding one more MUST fail 400
      const saveOverCap = await postCredentials(
        new Request('http://localhost:3000/api/credentials', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            provider: 'groq',
            keyLabel: 'backup-2',
            apiKey: 'gsk_over_cap_123456',
          }),
        }),
      );
      expect(saveOverCap.status).toBe(400);
    });

    it('mints new API keys with rateLimitMax = 120 matching Gateway DEFAULT_BYOK_USER_RPM', async () => {
      // Verify route source + oauth-session mint path both use 120 (zero hardcoded 60 RPM)
      const keysRouteSrc = readFileSync(
        resolve(import.meta.dirname, '../../app/api/keys/route.ts'),
        'utf8',
      );
      const oauthSessionSrc = readFileSync(
        resolve(import.meta.dirname, '../oauth-session.ts'),
        'utf8',
      );
      expect(keysRouteSrc).not.toMatch(/rateLimitMax:\s*60\b/);
      expect(oauthSessionSrc).not.toMatch(/rateLimitMax:\s*60\b/);
      expect(keysRouteSrc).toContain('DEFAULT_USER_API_KEY_RPM = 120');
      expect(oauthSessionSrc).toContain('DEFAULT_USER_API_KEY_RPM = 120');

      // Exercise demo key mint cleanly
      const mintRes = await postKeys(
        new Request('http://localhost:3000/api/keys', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'create', name: 'V4.2 Key' }),
        }),
      );
      expect(mintRes.status).toBe(201);
    });
  });

  describe('5. Slim /api/models, Playground Cache-Control, Unused Dep Cleanup & 4.2.0 Sync', () => {
    it('deduplicates eliteModels, optionalByokModels, and recentReceipts on GET /api/models', async () => {
      process.env.WIRESEAL_OFFLINE_DEMO = 'true';
      const sampleReceipt: WiresealReceipt = {
        version: '1',
        receiptId: 'rcpt_dedup_test_0123456789abcdef',
        issuedAt: '2026-12-23T12:00:00.000Z',
        keyId: 'wireseal-test-ed25519',
        modelRequested: 'z-ai/glm-5.3:free',
        modelServed: 'z-ai/glm-5.3:free',
        upstreamProvider: 'openrouter',
        upstreamRequestId: 'req_dedup_1',
        proofTier: 'T1-Audited',
        quotaSource: 'oauth-openrouter',
        stream: false,
        requestSha256: 'a'.repeat(64),
        responseSha256: 'b'.repeat(64),
        promptTokens: 20,
        completionTokens: 10,
        ttftMs: 120,
        latencyMs: 180,
        upstreamOrigin: 'https://openrouter.ai',
        upstreamModelRequested: 'z-ai/glm-5.3:free',
        upstreamModelReturned: 'z-ai/glm-5.3:free',
        silentSwapDetected: false,
        toolCallSafety: 'no-tools',
        zdrEnforced: false,
        privacyPolicy: 'upstream-logs-no-train',
        failoverCount: 0,
        attemptedProviders: ['openrouter'],
        signature: 'sig_mock',
      };

      const res = await getModels(new Request('http://localhost:3000/api/models'));
      expect(res.status).toBe(200);
      const json = (await res.json()) as {
        models: Array<{ id: string; model: { id: string; routes: unknown[] }; latestReceipt: WiresealReceipt | null }>;
        eliteModels: Array<{ id: string; modelId: string; model: { id: string; routes?: unknown }; latestReceipt?: unknown }>;
        optionalByokModels: Array<{ id: string; modelId: string; model: { id: string; routes?: unknown }; latestReceipt?: unknown }>;
        eliteModelIds: string[];
        optionalByokModelIds: string[];
        recentReceipts: WiresealReceipt[];
      };

      expect(json.models.length).toBeGreaterThan(30);
      expect(json.eliteModels.length).toBe(json.eliteModelIds.length);
      expect(json.optionalByokModels.length).toBe(json.optionalByokModelIds.length);
      expect(json.eliteModels[0]?.id).toBe(json.eliteModelIds[0]);
      expect(json.eliteModels[0]?.model.id).toBe(json.eliteModelIds[0]);
      // Compact tier entries must NOT duplicate heavy routes or latestReceipt blobs
      expect(json.eliteModels[0]?.model.routes).toBeUndefined();
      expect(json.eliteModels[0]?.latestReceipt).toBeUndefined();
      expect(json.optionalByokModels[0]?.model.routes).toBeUndefined();
      expect(json.optionalByokModels[0]?.latestReceipt).toBeUndefined();

      // Inject a cached directory containing the same receipt in both models[0].latestReceipt and recentReceipts
      globalThis.__wiresealDirectoryCache = {
        fetchedAt: Date.now(),
        data: {
          ...globalThis.__wiresealDirectoryCache!.data,
          models: globalThis.__wiresealDirectoryCache!.data.models.map((entry, idx) =>
            idx === 0 ? { ...entry, latestReceipt: sampleReceipt } : entry,
          ),
          recentReceipts: [sampleReceipt],
        },
      };

      const dedupRes = await getModels(new Request('http://localhost:3000/api/models'));
      const dedupJson = (await dedupRes.json()) as { recentReceipts: WiresealReceipt[] };
      expect(dedupJson.recentReceipts).toEqual([]);
    });

    it('returns Cache-Control: no-store on POST /api/playground/chat 410 response', async () => {
      const res = await postPlaygroundChat();
      expect(res.status).toBe(410);
      expect(res.headers.get('cache-control')).toBe('no-store');
    });

    it('removes unused @better-auth/api-key and syncs 5.0.0 / verify-cli versions', async () => {
      const webPkg = JSON.parse(
        readFileSync(resolve(import.meta.dirname, '../../../package.json'), 'utf8'),
      ) as { dependencies?: Record<string, string> };
      expect(webPkg.dependencies?.['@better-auth/api-key']).toBeUndefined();

      const verifyCliPkg = JSON.parse(
        readFileSync(
          resolve(import.meta.dirname, '../../../../../packages/verify-cli/package.json'),
          'utf8',
        ),
      ) as { version: string };
      const serverJson = JSON.parse(
        readFileSync(resolve(import.meta.dirname, '../../../public/server.json'), 'utf8'),
      ) as { version: string; packages: Array<{ identifier: string; version: string }> };
      expect(serverJson.version).toBe('8.0.0');
      expect(serverJson.packages[0]?.identifier).toBe('wireseal-verify');
      expect(serverJson.packages[0]?.version).toBe(verifyCliPkg.version);

      const openapiRes = await getOpenApi();
      expect(openapiRes.status).toBe(200);
      const openapi = (await openapiRes.json()) as { info: { version: string; title: string } };
      expect(openapi.info.version).toBe('8.0.0');
    });
  });
});
