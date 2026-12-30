// SPDX-License-Identifier: AGPL-3.0-only
import { createRequire } from 'node:module';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { decryptSecret, encryptSecret, sha256Hex } from '@wireseal/shared';
import { createGatewayApp } from '../index.js';
import {
  authenticateRequest, incrementApiKeyUsageAsync, getInvalidApiKeyIsolateCacheSizeForTests,
  invalidateEncryptedCredsIsolateCache, resetAuthCachesForTests, resolveAllUserProviderCredentials,
} from '../lib/auth.js';
import { planRouteExecution } from '../lib/router.js';
import { QuotaCoordinatorDO } from '../lib/quota-do.js';
import { createBaseTestEnv, createSqliteDoState, MockKVNamespace } from './helpers.js';
import type { GatewayBindings } from '../env.js';

// Use the monorepo's existing web test dependency, with the same Postgres
// primitives that the gateway submits through Neon and Hyperdrive.
interface TestPostgres {
  exec(query: string): Promise<unknown>;
  query<T>(query: string, values?: unknown[]): Promise<{ rows: T[] }>;
  close(): Promise<void>;
}
const { PGlite } = createRequire(new URL('../../../web/package.json', import.meta.url))('@electric-sql/pglite') as {
  PGlite: new () => TestPostgres;
};
const { openDb } = vi.hoisted(() => ({ openDb: vi.fn() }));
vi.mock('@wireseal/db', async (original) => ({
  ...await original<typeof import('@wireseal/db')>(), createNeonHttpDb: openDb, createHyperdriveDb: openDb,
}));

const pg = new PGlite();
const sql = vi.fn(async (strings: TemplateStringsArray, ...params: unknown[]) => {
  const query = strings.reduce((text, part, i) => text + (i ? `$${i}` : '') + part, '');
  return (await pg.query(query, params)).rows;
});
const userId = 'user';
const rawKey = 'wsl_live_audit5_gateway_auth_tests';
const provider = 'kado';
const master = Buffer.alloc(32, 54).toString('base64');
const principal = { userId, apiKeyId: 'key', isPlayground: false, isLiveProof: false, zdrOnly: false };
let kv: MockKVNamespace;
let env: GatewayBindings;
let hash: string;
const findFirst = vi.fn(async () => (await pg.query('SELECT id, user_id AS "userId", enabled FROM apikey')).rows[0]);
const findMany = vi.fn(async () => (await pg.query(`SELECT id, provider, key_label AS "keyLabel",
  credential_type AS "credentialType", ciphertext, iv, auth_tag AS "authTag",
  expires_at AS "expiresAt", created_at AS "createdAt" FROM user_provider_credentials`)).rows);
const db = { $client: sql, query: { apikey: { findFirst }, userProviderCredentials: { findMany } } };

function gate() {
  let open!: () => void;
  const wait = new Promise<void>((resolve) => { open = resolve; });
  return { wait, open };
}

beforeAll(async () => {
  hash = await sha256Hex(rawKey);
  await pg.exec(`
    CREATE TABLE verification (
      id text PRIMARY KEY, identifier text NOT NULL, value text NOT NULL, expires_at timestamptz NOT NULL,
      created_at timestamptz DEFAULT now(), updated_at timestamptz DEFAULT now()
    );
    CREATE INDEX idx_verification_identifier ON verification(identifier);
    CREATE TABLE user_provider_credentials (
      id text PRIMARY KEY, user_id text, provider text, key_label text, credential_type text,
      ciphertext text, iv text, auth_tag text, expires_at timestamptz, created_at timestamptz DEFAULT now(),
      updated_at timestamptz DEFAULT now(), UNIQUE (user_id, provider, key_label)
    );
    CREATE TABLE apikey (
      id text PRIMARY KEY, user_id text, enabled boolean, request_count int DEFAULT 0,
      last_request timestamptz, updated_at timestamptz DEFAULT now()
    );
  `);
}, 30_000);
beforeEach(async () => {
  await pg.exec(`TRUNCATE verification, user_provider_credentials, apikey;
    INSERT INTO apikey (id, user_id, enabled) VALUES ('key', 'user', true)`);
  resetAuthCachesForTests();
  kv = new MockKVNamespace();
  env = createBaseTestEnv({
    DATABASE_URL: 'postgres://unit.invalid/unused', GATEWAY_KV: kv,
    WIRESEAL_BYOK_MASTER_KEY: master,
  });
  openDb.mockReturnValue(db);
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});
afterAll(async () => { await pg.close(); });

async function authenticate(tasks: Promise<unknown>[] = []) {
  const req = new Request('https://api.wireseal.dev/v1/models', { headers: { Authorization: `Bearer ${rawKey}` } });
  return authenticateRequest({
    env, req: { raw: req, path: '/v1/models' }, get: () => ({ now: Date.now }), set: () => {},
    executionCtx: { waitUntil: (task: Promise<unknown>) => tasks.push(task) },
  } as never);
}

describe('Playground verification deadlines', () => {
  function verify(fetchImpl: typeof fetch, signal?: AbortSignal) {
    const raw = new Request('https://unit.invalid/', {
      signal, headers: { 'cf-turnstile-response': 'fixture' },
    });
    return authenticateRequest({
      env: { ...env, TURNSTILE_SECRET_KEY: 'test' }, req: { raw, path: '/v1/models' },
      get: () => ({ now: Date.now, fetchImpl }), set: () => {},
    } as never);
  }

  it.each(['headers', 'body', 'client'])('stops stalled verification at %s', async mode => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const cancel = vi.fn(() => new Promise<void>(() => {}));
    const client = new AbortController();
    const fetchImpl = vi.fn<typeof fetch>(async () => mode === 'headers'
      ? new Promise<Response>(() => {})
      : new Response(new ReadableStream({ cancel })));
    const pending = verify(fetchImpl, client.signal).catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(1);
    if (mode === 'client') client.abort();
    await vi.advanceTimersByTimeAsync(mode === 'client' ? 1 : 4999);
    const outcome = await Promise.race([pending, Promise.resolve('waiting')]);
    expect(outcome).toMatchObject(mode === 'client' ? { name: 'ClientAbortedError' } : { ok: false, status: 401 });
    expect(fetchImpl.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
    expect(cancel).toHaveBeenCalledTimes(mode === 'headers' ? 0 : 1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each([302, 503])('releases non-success replies (%d)', async status => {
    const cancel = vi.fn();
    const result = await verify(async () => new Response(new ReadableStream({ cancel }), { status }));
    expect(result).toMatchObject({ ok: false, status: 401 });
    expect(cancel).toHaveBeenCalledOnce();
  });

  it('accepts only a bounded success reply', async () => {
    expect((await verify(async () => Response.json({ success: true }))).ok).toBe(true);
    expect((await verify(async () => Response.json({ success: true, extra: ' '.repeat(65_536) }))).ok).toBe(false);
  });
});

describe('API key validation', () => {
  it('#2 fences a delayed positive write during and after revocation, including on fresh isolates', async () => {
    const cacheKey = `apikey:sha256:${hash}`;
    const fence = `apikey:revoked:sha256:${hash}`;
    const started = gate();
    const delayed = gate();
    const put = kv.put.bind(kv);
    vi.spyOn(kv, 'put').mockImplementation(async (key, value) => {
      if (key === cacheKey) {
        started.open();
        await delayed.wait;
      }
      await put(key, value);
    });
    const tasks: Promise<unknown>[] = [];
    expect((await authenticate(tasks)).ok).toBe(true);
    await started.wait;
    kv.seed(fence, 'revoked:100:one');
    await kv.delete(cacheKey);
    await pg.exec('UPDATE apikey SET enabled = false');
    expect(await authenticate()).toMatchObject({ ok: false, status: 401 });
    delayed.open();
    await Promise.all(tasks);
    expect(await kv.get(cacheKey)).toBeNull();
    kv.seed(cacheKey, { id: 'key', userId, enabled: true });
    resetAuthCachesForTests();
    expect(await authenticate()).toMatchObject({ ok: false, code: 'invalid_api_key' });
    expect(await kv.get(cacheKey)).toBeNull();
    await kv.delete(fence);
    kv.seed(cacheKey, { id: 'key', userId, enabled: true });
    expect((await authenticate()).ok).toBe(false);
  });

  it('#2 rejects a superseded generation after a re-enable and checks again before publication', async () => {
    kv.seed(`apikey:revoked:sha256:${hash}`, 'active:200:new');
    kv.seed(`apikey:sha256:${hash}`, { id: 'stale', userId, enabled: true, generation: 'active:100:old' });
    const tasks: Promise<unknown>[] = [];
    expect(await authenticate(tasks)).toMatchObject({ principal: { apiKeyId: 'key' } });
    await Promise.all(tasks);
    expect(await kv.get(`apikey:sha256:${hash}`, 'json')).toMatchObject({ generation: 'active:200:new' });
    resetAuthCachesForTests();
    await kv.delete(`apikey:sha256:${hash}`);
    findFirst.mockImplementationOnce(async () => {
      kv.seed(`apikey:revoked:sha256:${hash}`, 'revoked:201:gone');
      return { id: 'key', userId, enabled: true };
    });
    expect((await authenticate()).ok).toBe(false);
    expect(await kv.get(`apikey:sha256:${hash}`)).toBeNull();
  });

  it('#29 falls back to healthy Postgres when KV fails and never caches infrastructure failures', async () => {
    vi.spyOn(kv, 'get').mockRejectedValue(new Error('offline'));
    const app = createGatewayApp();
    const headers = { Authorization: `Bearer ${rawKey}` };
    for (const path of ['/v1/account/telemetry', '/mcp']) {
      findFirst.mockRejectedValueOnce(new Error('Postgres unavailable'));
      const response = await app.request(`https://api.wireseal.dev${path}`, {
        method: path === '/mcp' ? 'POST' : 'GET', headers,
      }, env);
      expect(response.status).toBe(503);
      expect(await response.json()).toMatchObject({ error: { code: 'auth_backend_unavailable' } });
    }
    openDb.mockImplementationOnce(() => { throw new Error('connection failed'); });
    expect(await authenticate()).toMatchObject({ status: 503, code: 'auth_backend_unavailable' });
    expect(getInvalidApiKeyIsolateCacheSizeForTests()).toBe(0);
    expect(await authenticate()).toMatchObject({ ok: true, principal: { apiKeyId: 'key' } });
    expect(findFirst).toHaveBeenCalledTimes(3);
    env = { ...env, DATABASE_URL: undefined };
    expect(await authenticate()).toMatchObject({ status: 503 });
  });
});

async function saveSlot(
  accessToken: string, expiresAtMs: number | null, label = 'primary', embeddedProvider = provider,
) {
  const secret = expiresAtMs === null ? accessToken : JSON.stringify({
    __wiresealOAuth: 1, provider: embeddedProvider, accessToken, refreshToken: `refresh-${label}`, expiresAtMs,
  });
  const base = `${userId}:${provider}`;
  const encrypted = await encryptSecret(secret, master, label === 'primary' ? base : `${base}:${label}`);
  await pg.query(`INSERT INTO user_provider_credentials
      (id,user_id,provider,key_label,credential_type,ciphertext,iv,auth_tag)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8)
    ON CONFLICT (id) DO UPDATE SET credential_type=excluded.credential_type,
      ciphertext=excluded.ciphertext, iv=excluded.iv, auth_tag=excluded.auth_tag`, [
    `cred-${label}`, userId, provider, label, expiresAtMs === null ? 'byok' : 'oauth-kado',
    encrypted.ciphertext, encrypted.iv, encrypted.authTag,
  ]);
  return encrypted;
}

const rotated = () => Response.json({ access_token: 'rotated', refresh_token: 'next', expires_in: 3600 });
async function resolve(fetchImpl: typeof fetch, onBackgroundWrite?: (p: Promise<unknown>) => void) {
  const result = await resolveAllUserProviderCredentials({
    env, principal, fetchImpl, candidateProviders: new Set([provider]), onBackgroundWrite,
  });
  return result.get(provider) ?? [];
}

describe('Gateway vault', () => {
  it.each([
    ['wireseal/auto', ['openrouter']],
    ['z-ai/glm-5.3:free', ['openrouter']],
    ['wireseal/auto', []],
  ] as const)('skips refresh of an excluded vault slot for %s (%#)', async (requestedModel, only) => {
    await saveSlot('old', Date.now() - 1000);
    const refresh = vi.fn(async () => rotated());
    const code = await planRouteExecution({
      env, principal, requestedModel, allowFallback: false, providerPrefs: { only },
      fetchImpl: refresh,
    }).then(() => null, (error) => error.code);
    expect(['provider_routing_no_match', 'user_credential_required']).toContain(code);
    expect(refresh.mock.calls.length).toBe(0);
    expect(sql.mock.calls.length).toBe(0);
  });

  it('still renews an eligible slot selected by an allowlist', async () => {
    await saveSlot('old', Date.now() - 1000);
    const refresh = vi.fn(async () => rotated());
    const plan = await planRouteExecution({
      env, principal, requestedModel: 'wireseal/auto', allowFallback: false,
      providerPrefs: { only: [provider] }, fetchImpl: refresh,
    });
    expect(plan.candidates[0]?.route.provider).toBe(provider);
    expect(refresh.mock.calls.length).toBe(1);
  });

  it('does not renew an unrelated provider to describe an unconnected pinned model', async () => {
    await saveSlot('old', Date.now() - 1000);
    const refresh = vi.fn(async () => rotated());
    const code = await planRouteExecution({
      env, principal, requestedModel: 'z-ai/glm-5.3:free', allowFallback: false, fetchImpl: refresh,
    }).then(() => null, (error) => error.code);
    expect(code).toBe('user_credential_required');
    expect(refresh.mock.calls.length).toBe(0);
  });

  it.each(['headers', 'body'])('releases the vault lease after stalled OAuth %s', async phase => {
    await saveSlot('old', Date.now() - 1000);
    const started = gate();
    const cancel = vi.fn(() => new Promise<void>(() => {}));
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const fetchImpl = vi.fn<typeof fetch>(async () => {
      started.open();
      return phase === 'headers'
        ? new Promise<Response>(() => {})
        : new Response(new ReadableStream({ cancel }));
    });
    const pending = resolve(fetchImpl);
    await started.wait;
    await vi.advanceTimersByTimeAsync(10_000);
    const stopped = fetchImpl.mock.calls[0]?.[1]?.signal?.aborted;
    vi.useRealTimers();
    expect(stopped).toBe(true);
    expect(cancel).toHaveBeenCalledTimes(phase === 'body' ? 1 : 0);
    expect(await pending).toHaveLength(0);
    const leases = await pg.query("SELECT id FROM verification WHERE id LIKE 'oauth-refresh-lease:%'");
    expect(leases.rows).toHaveLength(0);
  });

  it.each([['oversize', 3600], ['invalid expiry', Number.MAX_VALUE], ['expired', 0], ['negative expiry', -1]] as const)(
    'does not rotate an OAuth slot on %s', async (mode, expires) => {
      await saveSlot('old', Date.now() - 1000);
      const result = await resolve(async () => Response.json({
        access_token: 'fixture', expires_in: expires,
        extra: mode === 'oversize' ? ' '.repeat(262_144) : '',
      }));
      expect(result.length).toBe(0);
    },
  );

  it.each(['replace', 'delete', 'change-type'])('#3 never returns a stale rotation after a concurrent %s', async (action) => {
    await saveSlot('old', Date.now() + 30_000);
    const started = gate();
    const finish = gate();
    const pending = resolve(async () => {
      started.open();
      await finish.wait;
      return rotated();
    });
    await started.wait;
    if (action === 'replace') await saveSlot('reconnected', null);
    if (action === 'delete') await pg.exec('DELETE FROM user_provider_credentials');
    if (action === 'change-type') await pg.exec("UPDATE user_provider_credentials SET credential_type='byok'");
    finish.open();
    const credentials = await pending;
    if (action === 'replace') {
      expect(credentials).toMatchObject([{ apiKey: 'reconnected', quotaSource: 'byok' }]);
      const row = (await pg.query<{ ciphertext: string; iv: string; authTag: string }>(
        'SELECT ciphertext, iv, auth_tag AS "authTag" FROM user_provider_credentials')).rows[0]!;
      expect(await decryptSecret({ ...row, algorithm: 'AES-256-GCM' }, master, 'user:kado')).toBe('reconnected');
    } else {
      expect(credentials).toEqual([]);
    }
    expect(findMany).toHaveBeenCalledTimes(2);
    expect(openDb).toHaveBeenCalledTimes(1);
  });

  it.each([-1000, 3600_000])('#4 rejects cross-provider envelopes before use or refresh (%i)', async (offset) => {
    await saveSlot('wrong', Date.now() + offset, 'primary', 'kilo-gateway');
    const refresh = vi.fn(async () => rotated());
    expect(await resolve(refresh)).toEqual([]);
    expect(refresh).not.toHaveBeenCalled();
    expect(sql).not.toHaveBeenCalled();
  });

  it('#21 waits for a portal lease and reloads the winning IV without consuming the token twice', async () => {
    await saveSlot('old', Date.now() - 1000);
    await pg.exec(`INSERT INTO verification (id,identifier,value,expires_at)
      VALUES ('oauth-refresh-lease:cred-primary','oauth-refresh-lease:cred-primary','portal',now()+interval '15 seconds')`);
    const refresh = vi.fn(async () => rotated());
    const pending = resolve(refresh);
    await vi.waitFor(() => expect(sql.mock.calls.length).toBeGreaterThanOrEqual(2));
    await saveSlot('portal', Date.now() + 3600_000);
    await pg.exec('DELETE FROM verification');
    expect(await pending).toMatchObject([{ apiKey: 'portal' }]);
    expect(refresh).not.toHaveBeenCalled();
  });

  it('#21 recovers a newer credential from Postgres after upstream rejection', async () => {
    await saveSlot('old', Date.now() - 1000);
    const result = await resolve(async () => {
      await saveSlot('portal', Date.now() + 3600_000);
      return new Response(null, { status: 400 });
    });
    expect(result).toMatchObject([{ apiKey: 'portal' }]);
    expect(findMany).toHaveBeenCalledTimes(2);
  });

  it.each([0, 1500])('#22 evaluates expiry after a failed refresh with %i ms elapsed', async (elapsed) => {
    const start = Date.now();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(start);
    await saveSlot('nearly-expired', start + 1000);
    const result = await resolve(async () => {
      vi.setSystemTime(start + elapsed);
      return new Response(null, { status: 503 });
    });
    if (elapsed) expect(result).toEqual([]);
    else expect(result).toMatchObject([{ apiKey: 'nearly-expired', expiresAt: new Date(start + 1000).toISOString() }]);
  });

  it('#28 fences delayed KV writes and reloads stale KV and RAM snapshots after rotation', async () => {
    await saveSlot('old', Date.now() - 1000);
    const key = `creds:v1:${userId}`;
    const generation = `creds:gen:v1:${userId}`;
    const tasks: Promise<unknown>[] = [];
    const started = gate();
    const finish = gate();
    let stale = '';
    const put = kv.put.bind(kv);
    const writes = vi.spyOn(kv, 'put').mockImplementation(async (name, value) => {
      if (name === key && !stale) {
        stale = value;
        started.open();
        await finish.wait;
      }
      await put(name, value);
    });
    const credentials = await resolve(async () => { await started.wait; return rotated(); }, (task) => tasks.push(task));
    expect(credentials).toMatchObject([{ apiKey: 'rotated' }]);
    expect(writes).toHaveBeenCalledWith(generation, expect.any(String), { expirationTtl: 86_400 });
    finish.open();
    await Promise.all(tasks);
    expect(await kv.get(key)).toBeNull();
    expect(JSON.parse(stale).rows[0].id).toBe('cred-primary');
    expect(stale).not.toContain('refresh-primary');
    kv.seed(key, stale);
    resetAuthCachesForTests();
    const refresh = vi.fn(async () => rotated());
    expect(await resolve(refresh)).toMatchObject([{ apiKey: 'rotated' }]);
    await saveSlot('newer', null);
    kv.seed(generation, 'newer-generation');
    expect(await resolve(refresh)).toMatchObject([{ apiKey: 'newer' }]);
    expect(refresh).not.toHaveBeenCalled();
    expect(findMany).toHaveBeenCalledTimes(3);
  });

  it('#28 bypasses a stale replica that returns an old snapshot and a marker miss', async () => {
    await saveSlot('old', null);
    const key = `creds:v1:${userId}`;
    const generation = `creds:gen:v1:${userId}`;
    const refresh = vi.fn();
    expect(await resolve(refresh)).toMatchObject([{ apiKey: 'old' }]);
    const old = await kv.get(key);
    await saveSlot('new', null);
    kv.seed(generation, '100');
    expect(await resolve(refresh)).toMatchObject([{ apiKey: 'new' }]);
    invalidateEncryptedCredsIsolateCache(userId);
    await kv.delete(generation);
    kv.seed(key, old!);
    expect(await resolve(refresh)).toMatchObject([{ apiKey: 'new' }]);
    expect(findMany).toHaveBeenCalledTimes(3);
  });

  it('#28 reads positive credentials directly when the standalone gateway has no KV', async () => {
    env = { ...env, GATEWAY_KV: undefined };
    await saveSlot('before', null);
    expect(await resolve(vi.fn())).toMatchObject([{ apiKey: 'before' }]);
    await saveSlot('after', null);
    expect(await resolve(vi.fn())).toMatchObject([{ apiKey: 'after' }]);
    expect(findMany).toHaveBeenCalledTimes(2);
  });

  it('#30 skips five expired slots when there is a usable credential', async () => {
    for (let i = 0; i < 5; i++) await saveSlot('expired', Date.now() - 1000, `slot-${i}`);
    await saveSlot('usable', Date.now() + 3600_000, 'last');
    const refresh = vi.fn(async () => rotated());
    expect(await resolve(refresh)).toMatchObject([{ apiKey: 'usable' }]);
    expect(openDb).toHaveBeenCalledTimes(1);
    expect(findMany).toHaveBeenCalledTimes(1);
    expect(sql).not.toHaveBeenCalled();
    expect(refresh).not.toHaveBeenCalled();
  });

  it('#30 only renews a usable token in its renewal window when other slots have expired', async () => {
    for (let i = 0; i < 5; i++) await saveSlot('expired', Date.now() - 1000, `slot-${i}`);
    await saveSlot('usable', Date.now() + 30_000, 'last');
    const refresh = vi.fn(async (_url: unknown, init?: RequestInit) => {
      expect(String(init?.body)).toContain('refresh-last');
      return rotated();
    });
    expect(await resolve(refresh)).toMatchObject([{ apiKey: 'rotated', keyLabel: 'last' }]);
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(openDb).toHaveBeenCalledTimes(1);
    expect(findMany).toHaveBeenCalledTimes(1);
  });

  it('#30 bounds refresh concurrency, batches updates and reconciles failures with a single query', async () => {
    for (let i = 0; i < 5; i++) await saveSlot('expired', Date.now() - 1000, `slot-${i}`);
    let active = 0;
    let peak = 0;
    const result = await resolve(async (_url, init) => {
      expect(init?.redirect).toBe('manual');
      peak = Math.max(peak, ++active);
      await Promise.resolve();
      active--;
      return String(init?.body).includes('slot-4') ? new Response(null, { status: 400 }) : rotated();
    });
    expect(peak).toBe(2);
    expect(result).toHaveLength(4);
    expect(openDb).toHaveBeenCalledTimes(1);
    expect(findMany).toHaveBeenCalledTimes(2);
    expect(sql.mock.calls.filter(([parts]) => parts.join('').includes('UPDATE user_provider_credentials'))).toHaveLength(3);
  });
});

describe('Durable usage accounting', () => {
  const count = async () => (await pg.query<{ requests: number; last: Date }>(
    'SELECT request_count AS requests, last_request AS last FROM apikey')).rows[0]!;
  const record = (nowMs: number) => incrementApiKeyUsageAsync({ env, apiKeyId: 'key', userId, nowMs });

  it.each(['pending failure', 'already set'])('retains the first usable flush alarm across RAM and SQLite usage (%s)', async mode => {
    const { state, sqlite } = createSqliteDoState();
    const scheduling = gate();
    const setAlarm = vi.fn(async () => {});
    Object.assign(state.storage, { setAlarm });
    const coordinator = new QuotaCoordinatorDO(state, env);
    env.QUOTA_DO = {
      idFromName: name => name,
      get: () => ({ fetch: (url, init) => coordinator.fetch(new Request(url, init)) }),
    };
    const acquire = () => coordinator.acquire({
      userId, modelId: 'model', quotaSource: 'zero-signup-cloud', estimatedTokens: 10, nowMs: 2000,
    });
    try {
      if (mode === 'pending failure') {
        setAlarm.mockImplementationOnce(async () => { await scheduling.wait; throw new Error('alarm rejected'); });
        await acquire();
        const recording = record(2000);
        await new Promise(resolve => setTimeout(resolve, 0));
        scheduling.open();
        await recording;
        expect(setAlarm).toHaveBeenCalledTimes(2);
      } else {
        await record(2000);
        await acquire();
        expect(setAlarm).toHaveBeenCalledTimes(1);
      }
      expect((await count()).requests).toBe(0);
      await new QuotaCoordinatorDO(state, env).alarm();
      expect((await count()).requests).toBe(1);
    } finally {
      sqlite.close();
    }
  });

  it('#31 persists independent requests without waiting for more traffic on a standalone gateway', async () => {
    await record(1000);
    resetAuthCachesForTests();
    await record(3000);
    await record(2000);
    resetAuthCachesForTests();
    expect(await count()).toEqual({ requests: 3, last: new Date(3000) });
  });

  it('#31 survives isolate retirement, a lost SQL acknowledgement and a concurrent increment during alarm delivery', async () => {
    const { state, sqlite } = createSqliteDoState();
    const setAlarm = vi.fn(async () => {});
    Object.assign(state.storage, { setAlarm });
    let coordinator = new QuotaCoordinatorDO(state, env);
    env.QUOTA_DO = {
      idFromName: (name) => name,
      get: () => ({ fetch: async (url, init) => coordinator.fetch(new Request(url, init)) }),
    };
    try {
      await record(2000);
      resetAuthCachesForTests();
      await record(1000);
      expect(setAlarm).toHaveBeenCalledTimes(1);
      expect((await count()).requests).toBe(0);
      coordinator = new QuotaCoordinatorDO(state, env);
      const original = sql.getMockImplementation()!;
      sql.mockImplementationOnce(async (...args) => {
        await original(...args);
        await record(3000);
        throw new Error('lost acknowledgement');
      });
      await expect(coordinator.alarm()).rejects.toThrow('lost acknowledgement');
      expect(await count()).toEqual({ requests: 2, last: new Date(2000) });
      coordinator = new QuotaCoordinatorDO(state, env);
      await coordinator.alarm();
      expect(await count()).toEqual({ requests: 3, last: new Date(3000) });
      expect(sqlite.prepare('SELECT * FROM pending_api_key_usage').all()).toHaveLength(0);
      await coordinator.alarm();
      expect((await count()).requests).toBe(3);
    } finally {
      sqlite.close();
    }
  });
});
