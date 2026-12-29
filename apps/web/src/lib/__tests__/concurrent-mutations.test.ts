// SPDX-License-Identifier: AGPL-3.0-only
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import {
  account, apikey, user, userObservabilityConfigs, userProviderCredentials, userRoutingPresets,
} from '@wireseal/db';
import {
  ALL_MODELS, PROVIDER_METADATA, decryptSecret, MAX_CREDENTIALS_PER_USER, MAX_USER_ROUTING_PRESETS, sha256Hex,
} from '@wireseal/shared';
import { createTestNeon } from './neon-test-db';
import { GET as getKeys, POST as postKey, PATCH as patchKey } from '@/app/api/keys/route';
import { POST as postCombo } from '@/app/api/combos/route';
import { POST as postObservation } from '@/app/api/observability/route';
import { POST as postCredential } from '@/app/api/credentials/route';
import { GET as getBalances } from '@/app/api/credentials/balances/route';
import { exchangeMcpAuthorizationCode, issueMcpAuthorizationCode } from '../mcp-oauth';
import { updateApiKeyInNeon } from '../api-key-limits';
import {
  completeOAuthLoginAndProvision, type CompleteOAuthLoginInput, type ExternalOAuthIdentity,
} from '../oauth-session';
import {
  decryptUserProviderCredentialForModel, serializeStoredOAuthEnvelope, upsertEncryptedCredential,
} from '../credentials-store';

const { getDb, getAuth, createSession, purge } = vi.hoisted(() => ({
  getDb: vi.fn(), getAuth: vi.fn(), createSession: vi.fn(), purge: vi.fn(),
}));

vi.mock('@wireseal/db', async (original) => ({
  ...await original<typeof import('@wireseal/db')>(), createNeonHttpDb: getDb,
}));
vi.mock('next/headers', () => ({ headers: async () => new Headers() }));
vi.mock('../auth', () => ({ getAuth }));
vi.mock('../runtime-env', async (original) => ({
  ...await original<typeof import('../runtime-env')>(),
  getCloudflareEnv: async () => ({ GATEWAY_KV: { delete: purge, get: async () => null, put: async () => {} } }),
  getGatewayServiceBinding: async () => null,
  readRuntimeEnvVar: async (name: string) => process.env[name],
}));

const userId = 'usr_test';
const actor = { userId, isDemo: false };
const masterKey = Buffer.alloc(32, 71).toString('base64');
const identity: ExternalOAuthIdentity = {
  providerId: 'openrouter', accountId: 'external-id', name: 'External',
  email: 'or_external@oauth.wireseal.dev', emailVerified: false, image: null, scope: 'api',
};

function oauth(overrides: Partial<CompleteOAuthLoginInput> = {}) {
  return completeOAuthLoginAndProvision({
    requestUrl: new URL('https://wireseal.dev/api/oauth/openrouter/callback'),
    requestHeaders: new Headers(), provider: 'openrouter', credentialType: 'oauth-openrouter',
    upstreamSecret: 'test-secret', complianceGate: null, cookieUserId: null, currentActor: null,
    returnModel: null, resolveIdentity: async () => identity, ...overrides,
  });
}

function link(owner = userId, keyLabel = 'primary') {
  return oauth({ cookieUserId: owner, currentActor: { userId: owner, isDemo: false }, keyLabel });
}

function request(path: string, body: unknown, method = 'POST') {
  return new Request(`https://wireseal.dev/api/${path}`, {
    method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
}

let store: Awaited<ReturnType<typeof createTestNeon>>;

beforeAll(async () => { store = await createTestNeon(); }, 30_000);
afterAll(async () => { await store.pg.close(); });

beforeEach(async () => {
  await store.reset();
  await store.db.insert(user).values([
    { id: userId, email: 'test@example.com', name: 'Test', emailVerified: true },
    { id: 'other', email: 'other@example.com', name: 'Other' },
  ]);
  getDb.mockReturnValue(store.db);
  createSession.mockResolvedValue({ token: 'test-session-token' });
  getAuth.mockResolvedValue({
    api: { getSession: async () => ({ user: { id: userId } }) },
    $context: {
      generateId: ({ model }: { model: string }) => `${model}_${crypto.randomUUID()}`,
      adapter: { id: 'drizzle' }, internalAdapter: { createSession },
      secret: 'test-auth-secret', sessionConfig: { expiresIn: 100 },
      authCookies: {
        sessionToken: { name: 'session_token', attributes: {} },
        sessionData: { name: 'session_data', attributes: {} },
      },
    },
  });
  vi.stubEnv('DATABASE_URL', 'postgres://unit-test.invalid/wireseal');
  vi.stubEnv('WIRESEAL_BYOK_MASTER_KEY', masterKey);
  vi.stubEnv('TURNSTILE_SECRET_KEY', '');
  purge.mockResolvedValue(undefined);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

// The in-memory backend queues transactions. Verify that serialization is also
// requested from Postgres, in a statement before every guarded write.
function expectUserLocks(count: number) {
  const batches = store.batches.filter((queries) =>
    queries.some((query) => query.startsWith('select "id" from "user"')));
  expect(batches).toHaveLength(count);
  for (const queries of batches) {
    const [isolation, lock, mutation] = queries.filter((q) => !q.includes('pg_advisory_xact_lock'));
    expect(isolation).toMatch(/read committed/i);
    expect(lock).toMatch(/from "user" where "user"."id" = \$1 for no key update/i);
    expect(mutation).toMatch(/returning/i);
  }
}

async function seedKeys(count: number, patch: Partial<typeof apikey.$inferInsert> = {}) {
  const createdAt = new Date(Date.now() - 7_200_000);
  await store.db.insert(apikey).values(Array.from({ length: count }, (_, i) => ({
    id: `key_${i}`, userId, key: `hash_${i}`, createdAt, ...patch,
  })));
}

const mint = () => postKey(request('keys', { name: 'Manual' }));
const activate = (id: string) => patchKey(request('keys', { id, enabled: true }, 'PATCH'));

async function mcpMint() {
  const resource = 'https://api.wireseal.dev/mcp';
  const clientId = 'https://client.example/metadata.json';
  const redirectUri = 'http://127.0.0.1:43210/callback';
  const verifier = 'x'.repeat(64);
  const challenge = Buffer.from(await sha256Hex(verifier), 'hex').toString('base64url');
  const issued = await issueMcpAuthorizationCode({
    actor, zdrOnly: false,
    request: {
      client: {
        clientId, clientName: 'Test', source: 'cimd', redirectUri, redirectDisplayHost: 'localhost',
        isDesktopScheme: false, isLoopback: true, verifiedDomain: 'client.example',
      },
      codeChallenge: challenge, codeChallengeMethod: 'S256', scope: 'mcp:read',
      scopes: ['mcp:read'], state: 'test', resource, canonicalResource: resource,
    },
  }, { kv: null });
  if (!issued.ok) throw new Error(issued.error);
  return exchangeMcpAuthorizationCode({
    grant_type: 'authorization_code', code: issued.code, redirect_uri: redirectUri,
    client_id: clientId, code_verifier: verifier, resource,
  }, resource, { kv: null });
}

describe('API key quotas', () => {
  it('shares the sliding window across manual, MCP and automatic mints including revoked and disabled rows', async () => {
    await seedKeys(4, { createdAt: new Date(Date.now() - 1_800_000), enabled: false, revokedAt: new Date() });
    const [manual, mcp, automatic] = await Promise.all([mint(), mcpMint(), link()]);
    expect(automatic.ok).toBe(true);
    expect([manual.status === 201, mcp.ok, automatic.ok && automatic.autoKeyMinted].filter(Boolean)).toHaveLength(1);
    expect(await store.db.select().from(apikey)).toHaveLength(5);
    expectUserLocks(4);
    const rejected = await mint();
    expect(rejected.status).toBe(429);
    expect(Number(rejected.headers.get('retry-after'))).toBeGreaterThan(1700);
    expect(await rejected.json()).toMatchObject({ code: 'api_key_rate_limit_exceeded', limit: 5 });
    expect(await mcpMint()).toMatchObject({ ok: false, status: 429 });
    expect(await link()).toMatchObject({ ok: true, autoKeyMinted: false });
  });

  it('allows only one contender for the last active slot, excluding paused, expired and revoked keys', async () => {
    await seedKeys(9);
    await store.db.insert(apikey).values([
      { userId, id: 'expired', key: 'expired', expiresAt: new Date(Date.now() - 1000) },
      { userId, id: 'revoked', key: 'revoked', revokedAt: new Date() },
      { userId, id: 'paused_a', key: 'paused_a', enabled: false },
      { userId, id: 'paused_b', key: 'paused_b', enabled: false },
    ]);
    const results = await Promise.all([mint(), activate('paused_a'), activate('paused_b')]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    for (const response of results.filter((r) => !r.ok)) {
      expect(response.status).toBe(400);
      expect(await response.json()).toMatchObject({ code: 'max_active_keys_reached' });
    }
    expectUserLocks(3);
    const keys = await store.db.select().from(apikey);
    expect(keys.filter((row) => row.enabled && !row.revokedAt && !row.expiresAt)).toHaveLength(10);
  });

  it('allows MCP to take the tenth slot and rejects subsequent mints through either endpoint', async () => {
    await seedKeys(9);
    expect(await mcpMint()).toMatchObject({ ok: true });
    expect(await mcpMint()).toMatchObject({ ok: false, status: 400 });
    expect((await mint()).status).toBe(400);
    expect(await store.db.select().from(apikey)).toHaveLength(10);
    expectUserLocks(3);
  });

  it('respects the hourly limit even when OAuth finds no active key', async () => {
    await seedKeys(5, { createdAt: new Date(), enabled: false });
    expect(await link()).toMatchObject({ ok: true, autoKeyMinted: false });
    expect(await store.db.select().from(apikey)).toHaveLength(5);
  });

  it('reactivates independently of the hourly mint limit and never undoes a racing pause', async () => {
    await seedKeys(5, { createdAt: new Date(), enabled: false });
    expect((await activate('key_0')).status).toBe(200);
    expect((await mint()).status).toBe(429);
    const current = (await store.db.select().from(apikey).where(eq(apikey.id, 'key_0')))[0]!;
    await store.db.update(apikey).set({ enabled: false }).where(eq(apikey.id, current.id));
    const result = await updateApiKeyInNeon(store.db, current, {
      name: 'Stale', enabled: true, metadata: current.metadata,
      rateLimitMax: current.rateLimitMax, updatedAt: new Date(),
    });
    expect(result).toEqual({ ok: true, rows: [] });
    expect((await store.db.select().from(apikey).where(eq(apikey.id, current.id)))[0]?.enabled).toBe(false);
  });

  it('keeps GET /api/keys read-only and auto-mints once via POST auto_mint_first with loser re-query and no re-mint after revocation', async () => {
    const readBefore = await getKeys(new Request('https://wireseal.dev/api/keys'));
    expect(readBefore.status).toBe(200);
    expect(await readBefore.json()).toEqual({ keys: [], mode: 'neon' });
    expect(await store.db.select().from(apikey)).toHaveLength(0);

    const postAutoMint = () =>
      postKey(
        new Request('https://wireseal.dev/api/keys', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'auto_mint_first' }),
        }),
      );
    const [r1, r2] = await Promise.all([postAutoMint(), postAutoMint()]);
    expect([r1.status, r2.status].sort()).toEqual([200, 201]);
    const b1 = (await r1.json()) as { keys: Array<{ id: string }>; autoMintedPlaintextKey?: string };
    const b2 = (await r2.json()) as { keys: Array<{ id: string }>; autoMintedPlaintextKey?: string };
    const mintedPayloads = [b1, b2].filter((b) => Boolean(b.autoMintedPlaintextKey));
    const loserPayloads = [b1, b2].filter((b) => !b.autoMintedPlaintextKey);
    expect(mintedPayloads).toHaveLength(1);
    expect(mintedPayloads[0]!.autoMintedPlaintextKey).toMatch(/^wsl_live_/);
    // Loser MUST still receive the winner's masked key row (no empty list overwrite!)
    expect(loserPayloads[0]!.keys).toHaveLength(1);
    const rowsAfterMint = await store.db.select().from(apikey);
    expect(rowsAfterMint).toHaveLength(1);

    // Revoke the auto-minted key -> subsequent POST auto_mint_first MUST NOT re-mint
    await store.db
      .update(apikey)
      .set({ enabled: false, revokedAt: new Date(), updatedAt: new Date() })
      .where(eq(apikey.id, rowsAfterMint[0]!.id));
    const r3 = await postAutoMint();
    expect(r3.status).toBe(200);
    const b3 = (await r3.json()) as { keys: Array<{ id: string }>; autoMintedPlaintextKey?: string };
    expect(b3.keys).toHaveLength(0);
    expect(b3.autoMintedPlaintextKey).toBeUndefined();
    expect(await store.db.select().from(apikey)).toHaveLength(1);
  });

  it('fails closed if the atomic batch fails without attempting a second write', async () => {
    vi.spyOn(store.db, 'batch').mockRejectedValueOnce(new Error('transaction unavailable'));
    const res = await mint();
    expect(res.status).toBe(500);
    expect(await res.json()).not.toHaveProperty('plaintextKey');
    expect(await store.db.select().from(apikey)).toHaveLength(0);
  });
});

describe('OAuth identity ownership', () => {
  it('keeps the OAuth login and omits the database error if auto-mint fails', async () => {
    const logError = vi.spyOn(console, 'error').mockImplementation(() => {});
    await store.pg.exec(`ALTER TABLE apikey ADD CONSTRAINT block_mint CHECK (false)`);
    try {
      expect(await oauth()).toMatchObject({ ok: true, autoKeyMinted: false });
      expect(createSession).toHaveBeenCalledOnce();
      expect(await store.db.select().from(apikey)).toHaveLength(0);
      expect(logError).toHaveBeenCalledWith(expect.stringContaining('Auto-mint first key failed'), 'Error');
    } finally {
      await store.pg.exec('ALTER TABLE apikey DROP CONSTRAINT block_mint');
    }
  });

  it.each(['revoked', 'paused', 'expired'])('does not replace the last key when linking a source after it was %s', async (state) => {
    const now = new Date();
    await seedKeys(1, {
      createdAt: new Date(now.getTime() - 3_600_000),
      ...(state === 'expired' ? { expiresAt: now } : { enabled: false }),
      ...(state === 'revoked' ? { revokedAt: now } : {}),
    });
    expect(await link()).toMatchObject({ ok: true, autoKeyMinted: false });
    expect(await store.db.select({ id: apikey.id }).from(apikey)).toHaveLength(1);
  });

  it('serializes competing login callbacks and issues at most one default key for the persisted owner', async () => {
    const results = await Promise.all([oauth(), oauth(), oauth()]);
    expect(results.every((result) => result.ok)).toBe(true);
    const links = await store.db.select().from(account);
    expect(links).toHaveLength(1);
    expect(await store.db.select().from(user)).toHaveLength(3);
    expect(createSession).toHaveBeenCalledTimes(3);
    for (const [id] of createSession.mock.calls) expect(id).toBe(links[0]?.userId);
    expect(results.filter((r) => r.ok && r.autoKeyMinted)).toHaveLength(1);
    expect(await store.db.select().from(apikey)).toHaveLength(1);
    const logins = store.batches.filter((queries) => queries[1]?.includes('pg_advisory_xact_lock'));
    expect(logins.length).toBeGreaterThanOrEqual(3);
    for (const batch of logins) {
      expect(batch[3]).toMatch(/INSERT INTO "user".*INSERT INTO "account".*INSERT INTO "user_provider_credentials"/s);
    }
    expectUserLocks(logins.length + 3);
  });

  it('revalidates login ownership after choosing the user ID for encryption', async () => {
    await store.db.insert(account).values({
      id: 'existing', userId, providerId: identity.providerId, accountId: identity.accountId,
    });
    const batch = store.db.batch.bind(store.db);
    vi.spyOn(store.db, 'batch').mockImplementationOnce(async (queries) => {
      await store.db.insert(account).values({
        id: 'conflict', userId: 'other', providerId: identity.providerId, accountId: identity.accountId,
      });
      return batch(queries);
    });
    expect(await oauth()).toMatchObject({ ok: false, errorCode: 'session_failed' });
    expect(createSession).not.toHaveBeenCalled();
    expect(await store.db.select().from(userProviderCredentials)).toHaveLength(0);
  });

  it('prevents cross-user relinking and rejects a pre-existing ambiguous mapping', async () => {
    const results = await Promise.all([link(), link('other')]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
    expect(results.find((r) => !r.ok)).toMatchObject({ errorCode: 'account_already_linked' });
    const [winner] = await store.db.select().from(account);
    expect(await store.db.select().from(userProviderCredentials)).toMatchObject([{ userId: winner?.userId }]);
    await store.db.insert(account).values({
      id: 'conflict', userId: winner!.userId === userId ? 'other' : userId,
      providerId: identity.providerId, accountId: identity.accountId,
    });
    expect(await oauth()).toMatchObject({ ok: false, errorCode: 'session_failed' });
    expect(await link()).toMatchObject({ ok: false, errorCode: 'account_already_linked' });
    expect(createSession).not.toHaveBeenCalled();
  });

  it.each(['error', 'missing', 'wrong owner'])('rejects an account insert with %s before starting a session', async (failure) => {
    const logError = vi.spyOn(console, 'error').mockImplementation(() => {});
    const action = failure === 'error'
      ? "RAISE EXCEPTION 'unexpected account write failure';"
      : failure === 'missing' ? 'RETURN NULL;' : "NEW.user_id := 'other'; RETURN NEW;";
    await store.pg.exec(`
      CREATE FUNCTION intercept() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN ${action} END $$;
      CREATE TRIGGER simulate BEFORE INSERT ON account FOR EACH ROW EXECUTE FUNCTION intercept();
    `);
    try {
      expect(await oauth()).toMatchObject({ ok: false, errorCode: 'session_failed' });
      expect(createSession).not.toHaveBeenCalled();
      expect(await store.db.select().from(userProviderCredentials)).toHaveLength(0);
      expect(await store.db.select().from(apikey)).toHaveLength(0);
      if (failure === 'error') {
        expect(logError).toHaveBeenCalledWith(expect.stringContaining('Failed to provision'), 'Error');
        expect(await store.db.select().from(user)).toHaveLength(2);
      }
    } finally {
      await store.pg.exec('DROP TRIGGER simulate ON account; DROP FUNCTION intercept();');
    }
  });

  it.each([true, false])('uses an existing verified email only if the external identity is verified (%s)', async (emailVerified) => {
    const result = await oauth({
      resolveIdentity: async () => ({ ...identity, email: 'test@example.com', emailVerified }),
    });
    expect(result.ok).toBe(true);
    const [owner] = await store.db.select().from(account);
    expect(owner?.userId === userId).toBe(emailVerified);
    expect(createSession).toHaveBeenCalledWith(owner?.userId, false, expect.anything());
  });
});

describe('Account resource limits', () => {
  function combo(slug: string) {
    return postCombo(request('combos', { slug, name: slug, steps: [{ modelId: ALL_MODELS[0]!.id }] }));
  }

  it('reserves the final combo slot once, reports duplicate slugs and purges only successful writes', async () => {
    const attempts = await Promise.all(Array.from({ length: MAX_USER_ROUTING_PRESETS + 2 }, (_, i) =>
      combo(`combo-${i}`)));
    expect(attempts.filter((r) => r.status === 201)).toHaveLength(MAX_USER_ROUTING_PRESETS);
    expect(attempts.filter((r) => r.status === 400)).toHaveLength(2);
    const combos = await store.db.select().from(userRoutingPresets);
    expect(combos).toHaveLength(MAX_USER_ROUTING_PRESETS);
    expect((await combo(combos[0]!.slug)).status).toBe(409);
    expect(purge).toHaveBeenCalledTimes(MAX_USER_ROUTING_PRESETS);
    expectUserLocks(attempts.length + 1);
  });

  it('deduplicates concurrent inserts of the same combo before reaching the limit', async () => {
    const results = await Promise.all([combo('same'), combo('same')]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(await store.db.select().from(userRoutingPresets)).toHaveLength(1);
  });

  it('caps concurrent observability destinations and binds each encrypted field to its own ID', async () => {
    const endpointUrl = 'https://hooks.example.com/wireseal';
    const secret = 'whsec_test_123';
    const results = await Promise.all(Array.from({ length: 7 }, () =>
      postObservation(request('observability', {
        action: 'create', name: 'My Hook', targetType: 'webhook', endpointUrl, secret,
      }))));
    expect(results.filter((r) => r.status === 201)).toHaveLength(5);
    expect(results.filter((r) => r.status === 400)).toHaveLength(2);
    const configs = await store.db.select().from(userObservabilityConfigs);
    expect(configs).toHaveLength(5);
    expect(purge).toHaveBeenCalledTimes(5);
    expectUserLocks(7);
    for (const row of configs) {
      expect(await decryptSecret({
        algorithm: 'AES-256-GCM', ciphertext: row.endpointCiphertext, iv: row.endpointIv,
        authTag: row.endpointAuthTag,
      }, masterKey, `${userId}:obs:${row.id}:endpoint`)).toBe(endpointUrl);
      expect(await decryptSecret({
        algorithm: 'AES-256-GCM', ciphertext: row.secretCiphertext!, iv: row.secretIv!,
        authTag: row.secretAuthTag!,
      }, masterKey, `${userId}:obs:${row.id}:secret`)).toBe(secret);
    }
  });

  async function fillVault(remaining: number) {
    const base = { userId, provider: 'openrouter', ciphertext: 'seed', iv: 'test', authTag: 'test' };
    await store.db.insert(userProviderCredentials).values([
      ...Array.from({ length: MAX_CREDENTIALS_PER_USER - remaining }, (_, i) => ({
        ...base, id: `cred_${i}`, keyLabel: `slot-${i}`,
      })),
      { ...base, id: 'legacy', provider: 'jina' },
      { ...base, id: 'legacy-z', provider: 'z-ai' },
    ]);
  }

  function manualCredential(keyLabel: string) {
    return postCredential(request('credentials', {
      provider: 'openrouter', keyLabel, apiKey: 'manual-secret', complianceAccepted: true,
    }));
  }

  it('shares the last non-retired slot across OAuth and manual saves and permits in-place replacement', async () => {
    await fillVault(1);
    const [manual, automatic] = await Promise.all([manualCredential('manual'), link()]);
    expect([manual.ok, automatic.ok].filter(Boolean)).toHaveLength(1);
    if (!manual.ok) expect(manual.status).toBe(400);
    if (!automatic.ok) expect(automatic.errorCode).toBe('credential_limit_reached');
    expect((await manualCredential('additional')).status).toBe(400);
    expect(await link(userId, 'more')).toMatchObject({ ok: false, errorCode: 'credential_limit_reached' });

    const replacement = await manualCredential('SLOT-0');
    expect(replacement.status).toBe(200);
    expect(await replacement.json()).toMatchObject({ credential: { id: 'cred_0' } });
    expect(await link(userId, 'slot-0')).toMatchObject({ ok: true });
    const rows = await store.db.select().from(userProviderCredentials);
    expect(rows).toHaveLength(MAX_CREDENTIALS_PER_USER + 2);
    expect(rows.find((r) => r.id === 'cred_0')?.credentialType).toBe('oauth-openrouter');
    expect(store.batches.filter((b) => b.some((q) => q.includes('INSERT INTO "user_provider_credentials"')))).toHaveLength(6);
  });

  it('does not create new login links or sessions when the vault is full', async () => {
    await fillVault(0);
    expect(await link()).toMatchObject({ ok: false, errorCode: 'credential_limit_reached' });
    expect(await store.db.select().from(account)).toHaveLength(0);
    await store.db.insert(account).values({
      id: 'existing', userId, providerId: identity.providerId, accountId: identity.accountId,
    });
    expect(await oauth()).toMatchObject({ ok: false, errorCode: 'credential_limit_reached' });
    expect(createSession).not.toHaveBeenCalled();
    expect(purge).not.toHaveBeenCalled();
    expect(await store.db.select().from(apikey)).toHaveLength(0);
  });

  it('does not count the same slot twice or treat a retired Z AI row as an active replacement', async () => {
    await fillVault(1);
    const updates = await Promise.all([manualCredential('shared'), manualCredential('shared')]);
    const [first, second] = await Promise.all(updates.map(async (r) => {
      expect(r.status).toBe(200);
      return (await r.json()).credential.id;
    }));
    expect(second).toBe(first);
    const revived = await postCredential(request('credentials', {
      provider: 'z-ai', apiKey: 'test-credential', complianceAccepted: true,
    }));
    expect(revived.status).toBe(400);
    expect(await revived.json()).toMatchObject({ error: expect.stringContaining('Maximum') });
    expect(await store.db.select().from(userProviderCredentials)).toHaveLength(MAX_CREDENTIALS_PER_USER + 2);
    expectUserLocks(3);
  });
});

describe('OAuth refresh compare-and-swap', () => {
  const provider = 'kilo-gateway';
  const baseModel = ALL_MODELS.find((m) => m.routes.some((r) => r.provider === provider))!;
  const resolve = () => decryptUserProviderCredentialForModel(actor, baseModel, provider);
  const balances = () => getBalances(new Request('https://wireseal.dev/api/credentials/balances'));
  const rotated = (token: string) => Response.json({
    access_token: token, refresh_token: `rotated-${token}`, expires_in: 3600,
  });

  it.each([true, false])('makes one personal balance probe with a usable slot (primary expired=%s)', async (expired) => {
    const backup = crypto.randomUUID();
    const primary = crypto.randomUUID();
    for (const [label, value] of [['backup', backup], ['primary', primary]] as const) {
      const result = await upsertEncryptedCredential({
        actor, provider, keyLabel: label, credentialType: 'byok', complianceGate: null,
        secret: value, expiresAt: expired && label === 'primary' ? new Date(0) : null,
      });
      expect(result.ok).toBe(true);
    }
    const selected: boolean[] = [];
    vi.stubGlobal('fetch', async (_url: string, init?: RequestInit) => {
      selected.push(new Headers(init?.headers).get('authorization') === 'Bearer ' + (expired ? backup : primary));
      return Response.json({ data: [] });
    });
    const data = await (await balances()).json();
    expect(selected).toEqual([true]);
    expect(data.balances[provider]).toMatchObject({ ok: true, catalogOnly: true, limitRemaining: null });
  });

  it('skips legacy anonymous pool entries when probing personal balances', async () => {
    const saved = await upsertEncryptedCredential({
      actor, provider: 'aihorde', keyLabel: 'primary', credentialType: 'byok', complianceGate: null,
      secret: PROVIDER_METADATA.aihorde.zeroSignupDefaultSecret!,
    });
    expect(saved.ok).toBe(true);
    let attempts = 0;
    vi.stubGlobal('fetch', async () => {
      attempts++;
      return Response.json({ kudos: 42 });
    });
    const data = await (await balances()).json();
    expect(attempts).toBe(0);
    expect(data.balances).toEqual({});
  });

  async function seedToken(ttl = -10_000) {
    const expiresAt = new Date(Date.now() + ttl);
    const saved = await upsertEncryptedCredential({
      actor, provider, keyLabel: 'secondary', credentialType: 'oauth-kilo', complianceGate: null,
      secret: serializeStoredOAuthEnvelope({
        __wiresealOAuth: 1, provider, accessToken: 'old', refreshToken: 'old-refresh',
        expiresAtMs: expiresAt.getTime(),
      }),
      expiresAt,
    });
    expect(saved.ok).toBe(true);
    purge.mockClear();
    return (await store.db.select().from(userProviderCredentials))[0]!;
  }

  function delayRefresh() {
    const started = Promise.withResolvers<void>();
    const pending = Promise.withResolvers<Response>();
    const probes: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      if (url.includes('/token')) {
        started.resolve();
        return pending.promise;
      }
      probes.push(new Headers(init?.headers).get('authorization') ?? '');
      return Response.json({});
    }));
    return { started: started.promise, finish: pending.resolve, probes };
  }

  it.each(['resolver', 'balances'])('a slow %s refresh loses to an in-place reconnect and uses only the new slot', async (path) => {
    const original = await seedToken(30_000);
    const refresh = delayRefresh();
    const pending = path === 'resolver' ? resolve() : balances();
    await refresh.started;
    const saved = await upsertEncryptedCredential({
      actor, provider, keyLabel: 'secondary', credentialType: 'byok',
      secret: 'reconnected', complianceGate: null,
    });
    expect(saved).toMatchObject({ ok: true, credential: { id: original.id } });
    const [reconnected] = await store.db.select().from(userProviderCredentials);
    expect(reconnected?.iv).not.toBe(original.iv);
    refresh.finish(rotated('discarded'));

    const response = await pending;
    if (response instanceof Response) {
      expect(response.status).toBe(200);
      expect(refresh.probes).toEqual(['Bearer reconnected']);
    } else {
      expect(response).toEqual({ provider, keyLabel: 'secondary', apiKey: 'reconnected', quotaSource: 'byok' });
    }
    expect(await store.db.select().from(userProviderCredentials)).toEqual([reconnected]);
    expect(purge).toHaveBeenCalledTimes(1); // only the reconnect
  });

  it('also checks the immutable row ID when the replacement carries the same IV', async () => {
    const original = await seedToken();
    const refresh = delayRefresh();
    const pending = resolve();
    await refresh.started;
    await store.db.update(userProviderCredentials).set({ id: 'new-id' })
      .where(eq(userProviderCredentials.id, original.id));
    refresh.finish(rotated('discarded'));
    expect(await pending).toBeNull();
    expect(await store.db.select().from(userProviderCredentials)).toEqual([{ ...original, id: 'new-id' }]);
    expect(purge).not.toHaveBeenCalled();
  });

  it('never falls back to a deleted token even inside the refresh skew window', async () => {
    await seedToken(30_000);
    const refresh = delayRefresh();
    const pending = balances();
    await refresh.started;
    await store.db.delete(userProviderCredentials);
    refresh.finish(rotated('discarded'));
    expect(await (await pending).json()).toEqual({ balances: {} });
    expect(refresh.probes).toEqual([]);
    expect(purge).not.toHaveBeenCalled();
  });

  it.each([true, false])('keeps competing Worker requests independent and reloads the winning rotation (loser succeeded: %s)', async (success) => {
    await seedToken();
    const started = Promise.withResolvers<void>();
    const slow = Promise.withResolvers<Response>();
    const fetchToken = vi.fn()
      .mockImplementationOnce(() => { started.resolve(); return slow.promise; })
      .mockResolvedValueOnce(rotated('winner'));
    vi.stubGlobal('fetch', fetchToken);
    const first = resolve();
    await started.promise;
    // Simulate an abandoned worker whose lease expires while the provider is still responding.
    await store.pg.exec("UPDATE verification SET expires_at = now() - interval '1 second' WHERE id LIKE 'oauth-refresh-lease:%'");
    const second = resolve();
    try {
      await vi.waitFor(() => expect(fetchToken).toHaveBeenCalledTimes(2));
      expect(await second).toMatchObject({ apiKey: 'winner' });
    } finally {
      slow.resolve(success ? rotated('loser') : new Response(null, { status: 400 }));
    }
    expect(await first).toMatchObject({ apiKey: 'winner' });
    expect(purge).toHaveBeenCalledExactlyOnceWith(`creds:v1:${userId}`);
    const [row] = await store.db.select().from(userProviderCredentials);
    const plaintext = await decryptSecret({ ...row!, algorithm: 'AES-256-GCM' }, masterKey,
      `${userId}:${provider}:secondary`);
    expect(JSON.parse(plaintext)).toMatchObject({ accessToken: 'winner', refreshToken: 'rotated-winner' });
  });

  it('keeps Kado account linking idempotent per (user_id, provider_id) only for authenticated link flows, preserving multi-links on OpenRouter and failing closed on stale logins', async () => {
    const first = await upsertEncryptedCredential({
      actor,
      provider: 'kado',
      credentialType: 'oauth-kado',
      secret: 'kado_token_first_1234',
      complianceGate: 'ad-funded-non-zdr',
      accountLink: { newLinkId: 'acc_kado_1', accountId: 'kado_opaque_1', scope: 'llm:inference' },
    });
    const second = await upsertEncryptedCredential({
      actor,
      provider: 'kado',
      credentialType: 'oauth-kado',
      secret: 'kado_token_second_5678',
      complianceGate: 'ad-funded-non-zdr',
      accountLink: { newLinkId: 'acc_kado_2', accountId: 'kado_opaque_2', scope: 'llm:inference' },
    });
    expect(first.ok).toBe(true);
    expect(second.ok).toBe(true);
    const kadoRows = await store.db.select().from(account).where(eq(account.providerId, 'kado'));
    expect(kadoRows).toHaveLength(1);
    expect(kadoRows[0]).toMatchObject({ userId, providerId: 'kado', accountId: 'kado_opaque_2' });

    // Stale login (newLinkId === null) MUST NOT overwrite the replaced Kado link
    const staleLogin = await upsertEncryptedCredential({
      actor,
      provider: 'kado',
      credentialType: 'oauth-kado',
      secret: 'kado_token_stale_0000',
      complianceGate: 'ad-funded-non-zdr',
      accountLink: { newLinkId: null, accountId: 'kado_opaque_1', scope: 'llm:inference' },
    });
    expect(staleLogin.ok).toBe(false);
    expect(staleLogin).toMatchObject({ status: 409 });

    // Stable OpenRouter multi-link preserves both distinct accounts
    const or1 = await upsertEncryptedCredential({
      actor,
      provider: 'openrouter',
      credentialType: 'oauth-openrouter',
      secret: 'or_token_1',
      complianceGate: null,
      accountLink: { newLinkId: 'acc_or_1', accountId: 'or_stable_1', scope: 'all' },
    });
    const or2 = await upsertEncryptedCredential({
      actor,
      provider: 'openrouter',
      credentialType: 'oauth-openrouter',
      secret: 'or_token_2',
      complianceGate: null,
      accountLink: { newLinkId: 'acc_or_2', accountId: 'or_stable_2', scope: 'all' },
    });
    expect(or1.ok).toBe(true);
    expect(or2.ok).toBe(true);
    const orRows = await store.db.select().from(account).where(eq(account.providerId, 'openrouter'));
    expect(orRows).toHaveLength(2);
  });

  it('fails closed without purging the cache when the refresh write fails', async () => {
    await seedToken();
    vi.stubGlobal('fetch', vi.fn(async () => rotated('uncommitted')));
    await store.pg.exec(`
      CREATE FUNCTION fail_rotation() RETURNS trigger LANGUAGE plpgsql AS $$
        BEGIN RAISE EXCEPTION 'offline'; END $$;
      CREATE TRIGGER fail_rotation BEFORE UPDATE ON user_provider_credentials
        FOR EACH ROW EXECUTE FUNCTION fail_rotation();
    `);
    try {
      expect(await resolve()).toBeNull();
      expect(purge).not.toHaveBeenCalled();
    } finally {
      await store.pg.exec('DROP TRIGGER fail_rotation ON user_provider_credentials; DROP FUNCTION fail_rotation();');
    }
  });
});
