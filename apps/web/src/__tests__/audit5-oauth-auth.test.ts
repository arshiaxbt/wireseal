// SPDX-License-Identifier: AGPL-3.0-only
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { account, apikey, user, userProviderCredentials, verification } from '@wireseal/db';
import { ALL_MODELS, sha256Hex, ZERO_SIGNUP_CLOUD_PROVIDER_SET } from '@wireseal/shared';
import { createTestNeon } from '../lib/__tests__/neon-test-db';
import {
  buildAuthorizationServerMetadata, buildVerifiedOAuthRedirectUrl, computePkceS256Challenge,
  exchangeMcpAuthorizationCode, issueMcpAuthorizationCode, isValidPkceCodeChallenge,
  isValidPkceCodeVerifier, MAX_MCP_RETURN_BYTES, registerDynamicMcpClient,
  resetMcpOAuthMemoryStoresForTests, resolveMcpClient, validateMcpAuthorizeRequest,
} from '../lib/mcp-oauth';
import { completeOAuthLoginAndProvision } from '../lib/oauth-session';
import {
  decryptUserProviderCredentialForModel, deleteUserCredential, serializeStoredOAuthEnvelope,
  upsertEncryptedCredential, invalidateGatewayApiKey,
} from '../lib/credentials-store';
import { sanitizeReturnModel, verifyPkceStateCookie } from '../lib/oauth-pkce';
import { GET as start } from '../app/api/oauth/openrouter/start/route';
import { GET as callback } from '../app/api/oauth/openrouter/callback/route';
import { GET as resume } from '../app/api/oauth/mcp/authorize/route';
import { POST as token } from '../app/api/oauth/mcp/token/route';
import { POST as revoke } from '../app/api/oauth/mcp/revoke/route';
import { DELETE as removeCredential, POST as addCredential } from '../app/api/credentials/route';
import { POST as postKey, PATCH as patchKey, DELETE as deleteKey } from '../app/api/keys/route';

const { getDb, getSession, createSession, cache, put } = vi.hoisted(() => {
  const cache = new Map<string, string>();
  return {
    cache, getDb: vi.fn(), getSession: vi.fn(), createSession: vi.fn(),
    put: vi.fn(async (key: string, value: string, _options: { expirationTtl: number }) => {
      cache.set(key, value);
    }),
  };
});
vi.mock('@wireseal/db', async (original) => ({
  ...await original<typeof import('@wireseal/db')>(), createNeonHttpDb: getDb, createHyperdriveDb: getDb,
}));
vi.mock('next/headers', () => ({ headers: async () => new Headers() }));
vi.mock('@/lib/auth', () => ({
  resolveBaseUrl: async () => 'https://wireseal.dev',
  getAuth: async () => ({
    api: { getSession },
    $context: {
      generateId: () => crypto.randomUUID(), adapter: { id: 'drizzle' }, internalAdapter: { createSession },
      secret: 'unit-test-only', sessionConfig: { expiresIn: 100 },
      authCookies: {
        sessionToken: { name: 'session_token', attributes: {} },
        sessionData: { name: 'session_data', attributes: {} },
      },
    },
  }),
}));
vi.mock('@/lib/runtime-env', async (original) => ({
  ...await original<typeof import('@/lib/runtime-env')>(),
  getCloudflareEnv: async () => ({
    NEON_HD: process.env.TEST_HYPERDRIVE ? { connectionString: 'postgres://unit.invalid/hd' } : undefined,
    GATEWAY_KV: {
      get: async (key: string) => cache.get(key) ?? null,
      put, delete: async (key: string) => { cache.delete(key); },
    },
  }),
  getGatewayServiceBinding: async () => null,
  readRuntimeEnvVar: async (name: string) => process.env[name],
}));

const origin = 'https://wireseal.dev';
const resource = 'https://api.wireseal.dev/mcp';
const actor = { userId: 'owner', isDemo: false };
const verifier = 'z'.repeat(64);
const redirect = 'https://client.example/callback?application=demo';
const provider = 'kilo-gateway';
const model = ALL_MODELS.find((m) => m.routes.some((r) => r.provider === provider))!;
const master = Buffer.alloc(32, 121).toString('base64');
let store: Awaited<ReturnType<typeof createTestNeon>>;

beforeAll(async () => { store = await createTestNeon(); }, 30_000);
afterAll(async () => { await store.pg.close(); });
beforeEach(async () => {
  await store.reset();
  await store.db.insert(user).values({ id: actor.userId, email: 'owner@example.test', name: 'Owner' });
  getDb.mockReturnValue(store.db);
  getSession.mockResolvedValue({ user: { id: actor.userId } });
  createSession.mockResolvedValue({ token: 'test-session' });
  vi.stubEnv('DATABASE_URL', 'postgres://unit.invalid/unused');
  vi.stubEnv('WIRESEAL_BYOK_MASTER_KEY', master);
  vi.stubEnv('NEXT_PUBLIC_API_BASE_URL', 'https://api.wireseal.dev');
  cache.clear();
  resetMcpOAuthMemoryStoresForTests();
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

async function authorizeParams(uri = redirect) {
  const result = await registerDynamicMcpClient({ redirect_uris: [uri], scope: 'mcp:read' });
  if (!result.ok) throw new Error(result.error_description);
  return {
    response_type: 'code', client_id: result.client.client_id, redirect_uri: uri,
    code_challenge_method: 'S256', code_challenge: await computePkceS256Challenge(verifier),
    state: 'test-state', resource,
  };
}

describe('MCP authorization and single-use storage', () => {
  it.each(['postgres', 'hyperdrive', 'kv', 'memory'])('#1 claims a code exactly once with simultaneous exchanges using %s', async (backend) => {
    if (backend !== 'postgres') vi.stubEnv('DATABASE_URL', '');
    if (backend === 'hyperdrive') {
      vi.stubEnv('TEST_HYPERDRIVE', 'true');
      getDb.mockReturnValue({
        insert: store.db.insert.bind(store.db),
        execute: async (query: Parameters<typeof store.db.execute>[0]) => (await store.db.execute(query)).rows,
      });
    }
    const options = backend === 'memory' ? { kv: null } : {};
    const params = await authorizeParams();
    const validated = await validateMcpAuthorizeRequest(params, resource);
    if (!validated.ok) throw new Error(validated.error);
    const issued = await issueMcpAuthorizationCode({ actor, request: validated.request, zdrOnly: false }, options);
    if (!issued.ok) throw new Error(issued.error);
    if (backend === 'postgres' || backend === 'hyperdrive') {
      const [row] = await store.db.select().from(verification);
      expect(row?.identifier).toBe(`mcp-oauth-code:${await sha256Hex(issued.code)}`);
      expect(row?.value).not.toContain(params.client_id);
      expect([...cache.keys()].some((key) => key.startsWith('mcp_oauth_code:'))).toBe(false);
    }
    const mintApiKeyImpl = vi.fn(async () => ({ ok: true as const, keyId: 'one', plaintextKey: 'one' }));
    const outcomes = await Promise.all(Array.from({ length: 6 }, () => exchangeMcpAuthorizationCode({
      ...params, grant_type: 'authorization_code', code: issued.code, code_verifier: verifier,
    }, resource, { ...options, mintApiKeyImpl })));
    expect(mintApiKeyImpl).toHaveBeenCalledTimes(1);
    expect(outcomes.filter((r) => r.ok)).toHaveLength(1);
    expect(outcomes.filter((r) => !r.ok && r.error === 'invalid_grant')).toHaveLength(5);
    expect(await store.db.select().from(verification)).toHaveLength(0);
  });

  it('#1 rejects expired codes and never downgrades to KV on database failure', async () => {
    const params = await authorizeParams();
    const valid = await validateMcpAuthorizeRequest(params, resource);
    if (!valid.ok) throw new Error(valid.error);
    const issued = await issueMcpAuthorizationCode({ actor, request: valid.request, zdrOnly: false });
    if (!issued.ok) throw new Error(issued.error);
    const input = { ...params, code: issued.code, grant_type: 'authorization_code', code_verifier: verifier };
    const [row] = await store.db.select().from(verification);
    cache.set(`mcp_oauth_code:${issued.code.slice('mcp_code_'.length)}`, row!.value);
    getDb.mockImplementationOnce(() => { throw new Error('offline'); });
    expect(await exchangeMcpAuthorizationCode(input, resource)).toMatchObject({ status: 503 });
    await store.db.update(verification).set({ expiresAt: new Date(0) });
    expect(await exchangeMcpAuthorizationCode(input, resource)).toMatchObject({ error: 'invalid_grant' });
    expect(await store.db.select().from(apikey)).toHaveLength(0);
  });

  it.each(['sealed', 'kv', 'cimd'])('#25 restricts omitted and explicit scopes on %s clients', async (kind) => {
    if (kind === 'kv') vi.stubEnv('WIRESEAL_BYOK_MASTER_KEY', '');
    const params = await authorizeParams();
    if (kind === 'cimd') params.client_id = 'https://client.example/client.json';
    const options = { fetchImpl: async () => Response.json({
      client_id: params.client_id, redirect_uris: [redirect], scope: 'mcp:read',
    }) };
    expect(await validateMcpAuthorizeRequest(params, resource, options)).toMatchObject({
      ok: true, request: { scope: 'mcp:read', client: { scope: 'mcp:read' } },
    });
    for (const scope of ['read', 'mcp:read unknown', 'mcp:inference', '']) {
      expect(await validateMcpAuthorizeRequest({ ...params, scope }, resource, options))
        .toMatchObject({ ok: false, error: 'invalid_scope' });
    }
    expect(await registerDynamicMcpClient({ redirect_uris: [redirect], scope: 'read' }))
      .toMatchObject({ error: 'invalid_scope' });
  });

  it('#26 rejects reserved redirect queries even for existing clients and preserves app queries', async () => {
    const params = await authorizeParams();
    for (const name of ['code', 'state', 'error', 'error_description', 'error_uri', 'iss', '%63ode']) {
      const uri = `${redirect}&${name}=1`;
      expect(await registerDynamicMcpClient({ redirect_uris: [uri] })).toMatchObject({ error: 'invalid_redirect_uri' });
      expect(await resolveMcpClient(params.client_id, uri)).toMatchObject({ error: 'invalid_redirect_uri' });
    }
    expect(new URL(buildVerifiedOAuthRedirectUrl(redirect, { code: 'ok' })).search)
      .toBe('?application=demo&code=ok');
  });

  it('#27 advertises only redeemable grants and rejects unsupported token requests', async () => {
    expect(buildAuthorizationServerMetadata(origin).grant_types_supported).toEqual(['authorization_code']);
    for (const grant_type of ['refresh_token', 'urn:workos:agent-auth:grant-type:claim', 'other']) {
      const response = await token(new Request(`${origin}/api/oauth/mcp/token`, {
        method: 'POST', body: new URLSearchParams({ grant_type }),
      }));
      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({ error: 'unsupported_grant_type' });
    }
  });

  it('#38 checks the SHA-256 digest width and canonical padding bits separately from verifier length', async () => {
    expect(isValidPkceCodeChallenge(await computePkceS256Challenge(verifier))).toBe(true);
    for (const n of [42, 44, 128]) expect(isValidPkceCodeChallenge('A'.repeat(n))).toBe(false);
    for (const last of ['B', '_', '=']) expect(isValidPkceCodeChallenge('A'.repeat(42) + last)).toBe(false);
    for (const n of [42, 43, 128, 129]) expect(isValidPkceCodeVerifier('~'.repeat(n))).toBe(n === 43 || n === 128);
  });
});

async function beginFlow(path = '', query = '') {
  const url = new URL('/api/oauth/openrouter/start', origin);
  url.search = query;
  if (path) url.searchParams.set('return_to', path);
  const response = await start(new Request(url));
  expect(response.status).toBe(303);
  const state = new URL(response.headers.get('location')!).searchParams.get('state')!;
  const cookie = response.headers.get('set-cookie')!.split(';')[0]!;
  return { state, cookie, name: cookie.split('=')[0]! };
}

describe('Provider login', () => {
  it('only carries bounded, well-formed model chains', () => {
    for (const model of ['a,,b', 'a,b?', 'a,b&client=x', 'a,'.repeat(9) + 'b', 'a,' + 'b'.repeat(161)]) {
      expect(sanitizeReturnModel(model)).toBeNull();
    }
  });

  it.each([
    ['wireseal/auto:ZDR:fast', '&client=cursor', true, 'cursor'],
    ['wireseal/auto', '&zdr=1&client=unknown', true, null],
    ['wireseal/auto:fast', '', false, null],
    ['wireseal/auto-code:ZDR,wireseal/fast:redact', '&client=open-code', true, 'opencode'],
  ] as const)('carries routing intent through signed-in provider linking and back to Keys for %s%s', async (model, query, strict, client) => {
    const { state, cookie } = await beginFlow('', 'model=' + encodeURIComponent(model) + query);
    vi.stubGlobal('fetch', async () => Response.json({ key: crypto.randomUUID(), user_id: 8675 }));
    const response = await callback(new Request(`${origin}/api/oauth/openrouter/callback?state=${state}&code=ok`, {
      headers: { cookie },
    }));
    const target = new URL(response.headers.get('location')!);
    expect(target.pathname).toBe('/keys');
    expect(target.searchParams.get('auto_key')).toBe('1');
    expect(target.searchParams.get('model')).toBe(model);
    expect(target.searchParams.get('client')).toBe(client);
    const [row] = await store.db.select({ metadata: apikey.metadata }).from(apikey);
    expect(Boolean(JSON.parse(row?.metadata ?? '{}').zdrOnly)).toBe(strict);
    expect(target.searchParams.get('zdr')).toBe(strict ? '1' : null);
  });

  it('blocks anonymous provider signup unless explicitly recovering an existing legacy account', async () => {
    getSession.mockResolvedValue(null);
    const blocked = await start(new Request(`${origin}/api/oauth/openrouter/start`));
    expect(blocked.status).toBe(303);
    const blockedLoc = new URL(blocked.headers.get('location')!);
    expect(blockedLoc.pathname).toBe('/keys');
    expect(blockedLoc.searchParams.get('oauth_error')).toBe('auth_required');

    const { state, cookie } = await beginFlow('', 'mode=legacy_recovery');
    vi.stubGlobal('fetch', async () => Response.json({ key: crypto.randomUUID(), user_id: 99999 }));
    const missing = await callback(new Request(`${origin}/api/oauth/openrouter/callback?state=${state}&code=ok`, {
      headers: { cookie },
    }));
    const missingLoc = new URL(missing.headers.get('location')!);
    expect(missingLoc.searchParams.get('oauth_error')).toBe('legacy_account_not_found');
  });

  it('#23 keeps simultaneous PKCE flows independent and never clears an unrelated cookie', async () => {
    const [a, b] = await Promise.all([beginFlow(), beginFlow()]);
    expect(a.name).not.toBe(b.name);
    const cookieHeader = `${a.cookie}; ${b.cookie}`;
    const requestUrl = new URL('/api/oauth/openrouter/callback', origin);
    const verify = (receivedState: string) => verifyPkceStateCookie({
      requestUrl, cookieHeader, receivedState, provider: 'openrouter', currentUserId: actor.userId, isDemo: false,
    });
    expect((await verify(a.state)).ok).toBe(true);
    expect((await verify(b.state)).ok).toBe(true);
    const failed = await callback(new Request(`${requestUrl}?error=denied&state=${a.state}`));
    expect(failed.headers.get('set-cookie')).toContain(`${a.name}=;`);
    expect(failed.headers.get('set-cookie')).not.toContain(b.name);
    const missing = await callback(new Request(`${requestUrl}?error=denied`));
    expect(missing.headers.has('set-cookie')).toBe(false);
    const excess = await start(new Request(`${origin}/api/oauth/openrouter/start`, {
      headers: { cookie: Array.from({ length: 8 }, (_, i) => `${a.name}${i}=value`).join('; ') },
    }));
    expect(excess.status).toBe(429);
  });

  it('#24 resumes a large consent request after provider linking through a short single-use handle', async () => {
    const params = await authorizeParams(`https://client.example/${'a'.repeat(570)}`);
    const path = `/oauth/authorize?${new URLSearchParams(params)}`;
    expect(path.length).toBeGreaterThan(2048);
    const { state, cookie } = await beginFlow(path);
    expect(cookie.length).toBeLessThan(1500);
    const [row] = await store.db.select().from(verification);
    expect(row?.identifier).toMatch(/^mcp-oauth-req:/);
    vi.stubGlobal('fetch', vi.fn(async () => Response.json({ key: 'secret', user_id: 'external' })));
    const signedIn = await callback(new Request(`${origin}/api/oauth/openrouter/callback?state=${state}&code=ok`, {
      headers: { cookie },
    }));
    const target = signedIn.headers.get('location')!;
    // The consent page cannot reveal a default key. MCP mints its own on exchange.
    expect(await store.db.select({ id: apikey.id }).from(apikey)).toHaveLength(0);
    expect(target).toMatch(/^https:\/\/wireseal\.dev\/api\/oauth\/mcp\/authorize\?req=[\w-]{32}$/);
    const response = await resume(new Request(target));
    expect(response.headers.get('location')).toBe(origin + path);
    expect((await resume(new Request(target))).status).toBe(400);
    expect(getSession).toHaveBeenCalledWith(expect.objectContaining({ query: { disableCookieCache: true } }));
  });

  it('#24 rejects invalid or oversized return paths before starting provider login', async () => {
    const url = new URL('/api/oauth/openrouter/start', origin);
    url.searchParams.set('return_to', '/oauth/authorize?state=' + 'a'.repeat(MAX_MCP_RETURN_BYTES));
    expect((await start(new Request(url))).status).toBe(413);
    url.searchParams.set('return_to', '/oauth/authorize?client_id=bad');
    expect((await start(new Request(url))).status).toBe(400);
    expect(await store.db.select().from(verification)).toHaveLength(0);
  });

  it('only logs a diagnostic class when identity lookup fails', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    const result = await completeOAuthLoginAndProvision({
      requestUrl: new URL('/api/oauth/openrouter/callback', origin), requestHeaders: new Headers(),
      provider: 'openrouter', credentialType: 'oauth-openrouter', upstreamSecret: crypto.randomUUID(),
      complianceGate: null, returnModel: null, cookieUserId: null, currentActor: null,
      legacyRecovery: true,
      resolveIdentity: async () => { throw new TypeError('example identity lookup failure'); },
    });
    expect(result).toMatchObject({ ok: false, errorCode: 'session_failed' });
    expect(log).toHaveBeenCalledWith(expect.stringContaining('Failed to provision'), 'TypeError');
  });

  it('#5 rolls back the account link on vault failure and allows a later signed-in retry', async () => {
    const login = () => completeOAuthLoginAndProvision({
      requestUrl: new URL('/api/oauth/openrouter/callback', origin), requestHeaders: new Headers(),
      provider: 'openrouter', credentialType: 'oauth-openrouter', upstreamSecret: 'test-key',
      complianceGate: null, returnModel: null, cookieUserId: actor.userId,
      currentActor: actor,
      resolveIdentity: async () => ({
        providerId: 'openrouter', accountId: 'external', email: 'ext@example.test',
        emailVerified: false, name: 'External', image: null, scope: null,
      }),
    });
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await store.pg.exec(`
      CREATE FUNCTION fail_save() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'test write failure'; END $$;
      CREATE TRIGGER fail_save BEFORE INSERT ON user_provider_credentials
        FOR EACH ROW EXECUTE FUNCTION fail_save();
    `);
    try {
      expect((await login()).ok).toBe(false);
      expect(await store.db.select().from(user)).toHaveLength(1);
      expect(await store.db.select().from(account)).toHaveLength(0);
      expect(createSession).not.toHaveBeenCalled();
    } finally {
      await store.pg.exec('DROP TRIGGER fail_save ON user_provider_credentials; DROP FUNCTION fail_save();');
    }
    expect((await login()).ok).toBe(true);
    expect(await store.db.select().from(account)).toMatchObject([{ userId: actor.userId }]);
  });
});

describe('Vault versions and revocation', () => {
  const ping = (fields: Record<string, string>) => postKey(new Request(`${origin}/api/keys`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'ping', ...fields }),
  }));

  it('uses the tested key’s privacy metadata even if the newest row has a different scope', async () => {
    const raw = crypto.randomUUID();
    await store.db.insert(apikey).values([
      { id: 'strict', key: await sha256Hex(raw), userId: actor.userId, metadata: '{"zdrOnly":true}' },
      { id: 'newest', key: await sha256Hex(crypto.randomUUID()), userId: actor.userId },
    ]);
    const fetchFn = vi.fn(async () => Response.json({ choices: [{ message: { content: 'OK' } }] }));
    vi.stubGlobal('fetch', fetchFn);
    const result = await ping({ keyId: 'newest', apiKey: raw });
    expect(result.status).toBe(422);
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it.each(['disabled', 'expired', 'revoked', 'gone'])('declines a ping for a %s key', async mode => {
    if (mode !== 'gone') {
      await store.db.insert(apikey).values({
        id: 'inactive', key: await sha256Hex(crypto.randomUUID()), userId: actor.userId,
        enabled: mode !== 'disabled', expiresAt: mode === 'expired' ? new Date(0) : null,
        revokedAt: mode === 'revoked' ? new Date() : null,
      });
    }
    const fetchFn = vi.fn(async () => Response.json({ choices: [{ message: { content: 'OK' } }] }));
    vi.stubGlobal('fetch', fetchFn);
    const result = await ping({ keyId: 'inactive' });
    expect(result.status).toBe(404);
    expect(fetchFn).not.toHaveBeenCalled();
    expect(put).not.toHaveBeenCalled();
  });

  it.each([true, false])('keeps test retries inside the selected model scope (connected=%s)', async (connected) => {
    const poolModels = ALL_MODELS.filter(model => model.routes.some(route => ZERO_SIGNUP_CLOUD_PROVIDER_SET.has(route.provider)));
    const allowed = connected ? poolModels.at(-1)!.id : 'offline/unavailable';
    const raw = crypto.randomUUID();
    await store.db.insert(apikey).values({
      id: 'custom', key: await sha256Hex(raw), userId: actor.userId,
      metadata: JSON.stringify({ scopePreset: 'custom', allowedModels: [allowed] }),
    });
    const requested: string[] = [];
    vi.stubGlobal('fetch', async (_url: string, init?: RequestInit) => {
      const model = JSON.parse(String(init?.body)).model;
      requested.push(model);
      if (model === 'wireseal/auto') {
        return Response.json({ error: { code: 'missing_provider_credential' } }, { status: 400 });
      }
      if (model !== allowed) return Response.json({ error: { code: 'model_not_allowed_for_key' } }, { status: 403 });
      return Response.json({ choices: [{ message: { content: 'OK' } }] });
    });
    const response = await ping({ apiKey: raw });
    expect(requested).toEqual(connected ? ['wireseal/auto', allowed] : ['wireseal/auto']);
    expect(response.status).toBe(connected ? 200 : 400);
  });

  it('does not drop the test scope on a second output budget retry', async () => {
    const allowed = ALL_MODELS.find(model => model.category === 'fast' &&
      model.routes.some(route => ZERO_SIGNUP_CLOUD_PROVIDER_SET.has(route.provider)))!;
    await store.db.insert(apikey).values({
      id: 'one-model', key: await sha256Hex(crypto.randomUUID()), userId: actor.userId,
      metadata: JSON.stringify({ scopePreset: 'fast', allowedModels: [allowed.id] }),
    });
    const requested: string[] = [];
    vi.stubGlobal('fetch', async (_url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body));
      requested.push(body.model);
      if (body.model === 'wireseal/auto') return Response.json({}, { status: 422 });
      if (body.max_tokens < 1024) return Response.json({ error: { message: 'max_tokens' } }, { status: 400 });
      return Response.json({ choices: [{ message: { content: 'OK' } }] });
    });
    const response = await ping({ keyId: 'one-model' });
    expect(requested).toEqual(['wireseal/auto', allowed.id, allowed.id]);
    expect(response.status).toBe(200);
  });

  it('preserves selected scope and budgets on a temporary test without reporting a real key use', async () => {
    await store.db.insert(apikey).values({
      id: 'limited', key: await sha256Hex(crypto.randomUUID()), userId: actor.userId,
      rateLimitMax: 10, metadata: '{"scopePreset":"fast","rateLimitRpd":24,"redactSecrets":true}',
    });
    let matched = false;
    vi.stubGlobal('fetch', vi.fn(async () => {
      const current = [...cache].find(([name]) => name.startsWith('apikey:sha256:'));
      const active = JSON.parse(current?.[1] ?? '{}');
      matched = active.id !== 'limited' && active.scopePreset === 'fast' && active.rateLimitMax === 10 &&
        active.rateLimitRpd === 24 && active.redactSecrets === true;
      return Response.json({ choices: [{ message: { content: 'OK' } }] });
    }));
    expect((await ping({ keyId: 'limited' })).status).toBe(200);
    expect(matched).toBe(true);
    expect([...cache.keys()].some(k => k.startsWith('apikey:sha256:'))).toBe(false);
  });

  it.each(['disable', 'rotate', 'delete', 'revoke'])('#2 writes a long-lived tombstone on %s', async (action) => {
    const raw = 'wsl_live_test_token_for_revocation';
    const hash = await sha256Hex(raw);
    const id = 'key_test';
    await store.db.insert(apikey).values({ id, key: hash, userId: actor.userId, enabled: true });
    cache.set(`apikey:sha256:${hash}`, 'stale');
    const req = new Request(`${origin}/api/keys`, {
      method: action === 'delete' ? 'DELETE' : 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(action === 'rotate' ? { action, id } : { id, enabled: false }),
    });
    const res = action === 'revoke' ? await revoke(new Request(`${origin}/api/oauth/mcp/revoke`, {
      method: 'POST', body: new URLSearchParams({ token: raw }),
    })) : action === 'delete' ? await deleteKey(req) : await patchKey(req);
    expect(res.status).toBe(200);
    expect(cache.has(`apikey:sha256:${hash}`)).toBe(false);
    expect(put).toHaveBeenCalledWith(`apikey:revoked:sha256:${hash}`, expect.stringMatching(/^revoked:/),
      { expirationTtl: 86_400 });
    if (action === 'disable') {
      const restored = await patchKey(new Request(`${origin}/api/keys`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id, enabled: true }),
      }));
      expect(restored.status).toBe(200);
      expect(cache.get(`apikey:revoked:sha256:${hash}`)).toMatch(/^active:/);
    }
  });

  it('#2 retries a throttled tombstone write before finishing revocation', async () => {
    const kv = {
      get: vi.fn(async () => null),
      put: vi.fn(async () => {}).mockRejectedValueOnce(new Error('throttled')),
      delete: vi.fn(async () => {}),
    };
    vi.useFakeTimers();
    try {
      const pending = invalidateGatewayApiKey(kv, 'hash');
      await vi.advanceTimersByTimeAsync(1000);
      expect(await pending).toBe(true);
      expect(kv.put).toHaveBeenCalledTimes(2);
      expect(kv.put).toHaveBeenLastCalledWith('apikey:revoked:sha256:hash', expect.stringMatching(/^revoked:/),
        { expirationTtl: 86_400 });
      expect(kv.delete).toHaveBeenCalledWith('apikey:sha256:hash');
    } finally {
      vi.useRealTimers();
    }
  });

  function save(keyLabel: string, ttl: number) {
    return upsertEncryptedCredential({
      actor, provider, keyLabel, credentialType: 'oauth-kilo', complianceGate: null,
      secret: serializeStoredOAuthEnvelope({
        __wiresealOAuth: 1, provider, accessToken: keyLabel, refreshToken: 'rotating',
        expiresAtMs: Date.now() + ttl,
      }),
    });
  }
  const lookup = () => decryptUserProviderCredentialForModel(actor, model, provider);

  function credentialRequest(method: 'DELETE' | 'POST', fields: Record<string, unknown>) {
    return new Request(origin + '/api/credentials', {
      method, headers: { origin, 'content-type': 'application/json' },
      body: JSON.stringify({ provider, ...fields }),
    });
  }

  it('refuses automatic slot collisions without touching the old key or its vault generation', async () => {
    const send = (apiKey: string, createOnly?: boolean) => addCredential(credentialRequest('POST', {
      provider, apiKey, createOnly, complianceAccepted: true, keyLabel: ' Backup 2 ',
    }));
    const first = crypto.randomUUID();
    const second = crypto.randomUUID();
    expect((await send(first, true)).status).toBe(200);
    const gen = cache.get(`creds:gen:v1:${actor.userId}`);
    expect(gen).toBeTruthy();
    expect((await send(second, true)).status).toBe(409);
    expect(cache.get(`creds:gen:v1:${actor.userId}`)).toBe(gen);
    expect((await lookup())?.apiKey === first).toBe(true);
    expect((await send(second)).status).toBe(200);
    expect((await lookup())?.apiKey === second).toBe(true);
  });

  it('applies create-only semantics in demo mode too', async () => {
    const demoActor = { ...actor, userId: crypto.randomUUID(), isDemo: true };
    const input = {
      actor: demoActor, provider, keyLabel: 'primary', credentialType: 'byok',
      secret: crypto.randomUUID(), complianceGate: null, createOnly: true,
    } as const;
    expect((await upsertEncryptedCredential(input)).ok).toBe(true);
    const conflict = await upsertEncryptedCredential({ ...input, secret: crypto.randomUUID() });
    expect(conflict.ok ? 200 : conflict.status).toBe(409);
    expect((await upsertEncryptedCredential({ ...input, createOnly: false })).ok).toBe(true);
  });

  it.each(['aihorde', 'blockrun'])('keeps personal %s credentials on BYOK', async (pool) => {
    const saved = await addCredential(credentialRequest('POST', {
      provider: pool, apiKey: crypto.randomUUID(), complianceAccepted: true,
    }));
    expect(saved.status).toBe(200);
    expect((await saved.json()).credential.credentialType).toBe('byok');
  });

  it.each(['zero-signup-cloud', 'oauth-kado'])('rejects an incompatible declared source %s', async (credentialType) => {
    const saved = await addCredential(credentialRequest('POST', {
      provider: 'groq', apiKey: crypto.randomUUID(), complianceAccepted: true, credentialType,
    }));
    expect(saved.status).toBe(400);
  });

  it('does not use a disabled saved anonymous pool in place of a personal live proof key', async () => {
    const opts = { actor, provider, credentialType: 'byok', complianceGate: null } as const;
    expect((await upsertEncryptedCredential({ ...opts, keyLabel: 'primary', secret: 'keyless' })).ok).toBe(true);
    expect((await lookup())?.quotaSource).toBe('zero-signup-cloud');
    cache.set(`prefs:pools:v1:${actor.userId}`, JSON.stringify({ disabledZeroSignupPools: [provider] }));
    expect((await lookup()) === null).toBe(true);
    expect((await upsertEncryptedCredential({ ...opts, keyLabel: 'backup', secret: crypto.randomUUID() })).ok).toBe(true);
    expect((await lookup())?.quotaSource).toBe('byok');
  });

  it('classifies existing personal keys by their actual use when requesting a proof', async () => {
    const result = await upsertEncryptedCredential({
      actor, provider, keyLabel: 'primary', credentialType: 'zero-signup-cloud', complianceGate: null,
      secret: crypto.randomUUID(),
    });
    expect(result.ok).toBe(true);
    expect((await lookup())?.quotaSource).toBe('byok');
  });

  it.each([
    { key_label: 'backup' }, { keyLabel: '---' }, { keyLabel: '工作' }, { keyLabel: 'primary.' },
    { keyLabel: 'backup.' }, { keyLabel: 'backup 工作' },
  ])(
    'rejects a mistyped slot instead of deleting all slots or replacing primary %#', async (fields) => {
      await save('primary', 120_000);
      await save('backup', 120_000);
      const gen = cache.get(`creds:gen:v1:${actor.userId}`);
      const deletion = await removeCredential(credentialRequest('DELETE', fields));
      const replacement = await addCredential(credentialRequest('POST', { ...fields, apiKey: crypto.randomUUID() }));
      expect([deletion.status, replacement.status]).toEqual([400, 400]);
      expect(cache.get(`creds:gen:v1:${actor.userId}`)).toBe(gen);
      expect(await store.db.select({ id: userProviderCredentials.id }).from(userProviderCredentials)).toHaveLength(2);
    },
  );

  it('normalizes mixed-case labels and spaces consistently for save and removal', async () => {
    const keyLabel = 'Claude Code';
    const saved = await addCredential(credentialRequest('POST', { keyLabel, apiKey: crypto.randomUUID() }));
    expect(saved.status).toBe(200);
    expect((await saved.json()).credential.keyLabel).toBe('claude-code');
    const deletion = await removeCredential(credentialRequest('DELETE', { keyLabel }));
    expect(await deletion.json()).toMatchObject({ removed: true, keyLabel: 'claude-code' });
  });

  it('distinguishes an absent slot from a successful removal while keeping provider-only deletes', async () => {
    await save('primary', 120_000);
    await save('backup', 120_000);
    const remove = (fields: Record<string, unknown>) => removeCredential(credentialRequest('DELETE', fields));
    const first = await remove({ keyLabel: 'Backup' });
    expect(await first.json()).toMatchObject({ removed: true, keyLabel: 'backup' });
    const retry = await remove({ keyLabel: 'Backup' });
    expect(await retry.json()).toMatchObject({ removed: false, keyLabel: 'backup' });
    const left = await store.db.select({ label: userProviderCredentials.keyLabel }).from(userProviderCredentials);
    expect(left).toEqual([{ label: 'primary' }]);
    expect(await (await remove({})).json()).toMatchObject({ removed: true, provider });
    expect(await store.db.select({ id: userProviderCredentials.id }).from(userProviderCredentials)).toHaveLength(0);
  });

  it('does not confirm a removal when the vault database is unconfigured', async () => {
    vi.stubEnv('DATABASE_URL', '');
    const response = await removeCredential(credentialRequest('DELETE', { keyLabel: 'primary' }));
    expect(response.status).toBe(503);
    expect(response.headers.get('cache-control')).toContain('no-store');
    expect((await response.json()).removed).not.toBe(true);
  });

  it('#4 rejects provider mismatches before persistence', async () => {
    const result = await upsertEncryptedCredential({
      actor, provider, credentialType: 'oauth-kilo', complianceGate: null,
      secret: serializeStoredOAuthEnvelope({
        __wiresealOAuth: 1, provider: 'kado', accessToken: 'other', expiresAtMs: Date.now() + 100_000,
      }),
    });
    expect(result).toMatchObject({ ok: false, status: 400 });
    expect(await store.db.select().from(userProviderCredentials)).toHaveLength(0);
  });

  it('#3 #21 #28 shares one rotating token between portal requests and advances the generation on every mutation', async () => {
    const key = `creds:gen:v1:${actor.userId}`;
    await save('primary', -1000);
    const first = cache.get(key)!;
    const pending = Promise.withResolvers<Response>();
    const started = Promise.withResolvers<void>();
    const fetchToken = vi.fn(async () => { started.resolve(); return pending.promise; });
    vi.stubGlobal('fetch', fetchToken);
    const a = lookup();
    await started.promise;
    const execute = vi.spyOn(store.db, 'execute');
    const b = lookup();
    await vi.waitFor(() => expect(execute.mock.calls.length).toBeGreaterThanOrEqual(2));
    pending.resolve(Response.json({ access_token: 'winner', expires_in: 3600 }));
    expect(await Promise.all([a, b])).toMatchObject([{ apiKey: 'winner' }, { apiKey: 'winner' }]);
    expect(fetchToken).toHaveBeenCalledTimes(1);
    const rotated = cache.get(key)!;
    expect(await store.db.select().from(verification)).toMatchObject([{ identifier: key, value: rotated }]);
    expect(parseInt(rotated)).toBeGreaterThan(parseInt(first));
    await deleteUserCredential(actor, provider);
    expect(parseInt(cache.get(key)!)).toBeGreaterThan(parseInt(rotated));
    expect(put).toHaveBeenCalledWith(key, expect.any(String), { expirationTtl: 86_400 });
  });

  it('#28 allocates increasing versions for concurrent writers even with a stale KV clock', async () => {
    const key = `creds:gen:v1:${actor.userId}`;
    const initial = 8_000_000_000_000;
    await store.db.insert(verification).values({
      id: key, identifier: key, value: String(initial), expiresAt: new Date(initial),
    });
    const results = await Promise.all([save('one', 300_000), save('two', 300_000)]);
    expect(results.every((result) => result.ok)).toBe(true);
    expect(cache.get(key)).toBe(String(initial + 2));
    expect(await store.db.select().from(verification)).toMatchObject([{ id: key, value: String(initial + 2) }]);
  });

  it('#30 finds a valid secondary slot before submitting any of five expired refresh tokens', async () => {
    for (let i = 0; i < 5; i++) await save(`expired-${i}`, -1000);
    await save('usable', 300_000);
    const fetchToken = vi.fn();
    vi.stubGlobal('fetch', fetchToken);
    const reads = vi.spyOn(store.db.query.userProviderCredentials, 'findMany');
    const execute = vi.spyOn(store.db, 'execute');
    getDb.mockClear();
    expect(await lookup()).toMatchObject({ apiKey: 'usable' });
    expect(fetchToken).not.toHaveBeenCalled();
    expect(execute).not.toHaveBeenCalled();
    expect(reads).toHaveBeenCalledTimes(1);
    expect(getDb).toHaveBeenCalledTimes(1);
  });
});
