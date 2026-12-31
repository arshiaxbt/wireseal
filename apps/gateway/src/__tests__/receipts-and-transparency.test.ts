// SPDX-License-Identifier: AGPL-3.0-only
import { D1ReceiptStore } from '@wireseal/db';
import {
  buildTileBytes,
  computeMerkleRoot,
  generateReceiptId,
  hashLeaf,
  importPublicKeyFromJwk,
  InMemoryReceiptStore,
  sha256Hex,
  signCheckpoint,
  signReceipt,
  tilePathFor,
  verifyCheckpoint,
  verifyReceipt,
  type WiresealJwks,
  type WiresealReceipt,
} from '@wireseal/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createGatewayApp } from '../index.js';
import { getSigningKeyMaterial, resetSigningKeyCacheForTests } from '../lib/signing.js';
import {
  createBaseTestEnv,
  createMockExecutionContext,
  createTestSigningEnv,
  MockEdgeCache,
  SqliteD1Database,
} from './helpers.js';

async function publishGenesis(store: InMemoryReceiptStore, origin: string, privateKey: CryptoKey) {
  const rootHash = await computeMerkleRoot([]);
  const cp = await signCheckpoint({ origin, treeSize: 0, rootHash }, privateKey, 'test');
  await store.putCheckpoint({
    origin, treeSize: 0, rootHashBase64: cp.rootHashBase64, note: cp.note, updatedAt: new Date().toISOString(),
  });
  return cp.note;
}

describe('Receipts, JWKS & C2SP Transparency endpoints', () => {
  const originalCaches = (globalThis as { caches?: unknown }).caches;

  beforeEach(() => {
    resetSigningKeyCacheForTests();
  });

  afterEach(() => {
    if (originalCaches === undefined) {
      delete (globalThis as { caches?: unknown }).caches;
    } else {
      (globalThis as { caches?: unknown }).caches = originalCaches;
    }
  });

  it('serves GET /.well-known/wireseal-jwks.json from configured key, allows ephemeral ONLY in dev/test, and fails closed in production', async () => {
    const app = createGatewayApp();

    // Production without WIRESEAL_ED25519_PRIVATE_KEY MUST fail closed (503)
    const prodRes = await app.request(
      'http://api.wireseal.dev/.well-known/wireseal-jwks.json',
      {},
      { ENVIRONMENT: 'production' },
    );
    expect(prodRes.status).toBe(503);

    // Staging without WIRESEAL_ED25519_PRIVATE_KEY MUST fail closed (503)
    const stagingRes = await app.request(
      'http://api.wireseal.dev/.well-known/wireseal-jwks.json',
      {},
      { ENVIRONMENT: 'staging' },
    );
    expect(stagingRes.status).toBe(503);

    // Dev without WIRESEAL_ED25519_PRIVATE_KEY succeeds with ephemeral Ed25519 JWK
    const devRes = await app.request(
      'http://api.wireseal.dev/.well-known/wireseal-jwks.json',
      {},
      { ENVIRONMENT: 'dev' },
    );
    expect(devRes.status).toBe(200);
    const devJwks = (await devRes.json()) as WiresealJwks;
    expect(devJwks.keys).toHaveLength(1);
    expect(devJwks.keys[0]?.kty).toBe('OKP');
    expect(devJwks.keys[0]?.crv).toBe('Ed25519');
    expect(devJwks.keys[0]?.alg).toBe('EdDSA');
  });

  it('serves unmerklized receipts with Cache-Control: no-store (never edge-cached) and caches compacted receipts with zero-D1-read mutable hits', async () => {
    const d1 = new SqliteD1Database();
    const store = new D1ReceiptStore(d1);
    const { privateKeyPkcs8Base64, keyId } = await createTestSigningEnv();
    const env = createBaseTestEnv({
      RECEIPTS_D1: d1,
      WIRESEAL_ED25519_PRIVATE_KEY: privateKeyPkcs8Base64,
      WIRESEAL_ED25519_KEY_ID: keyId,
    });

    const material = await getSigningKeyMaterial(env);
    const receipt = await signReceipt(
      {
        version: '1',
        receiptId: generateReceiptId(),
        issuedAt: '2026-12-20T22:00:00.000Z',
        keyId: material.keyId,
        modelRequested: 'prime-intellect/intellect-4:free',
        modelServed: 'prime-intellect/intellect-4:free',
        upstreamProvider: 'openrouter',
        upstreamRequestId: 'or-req-123',
        proofTier: 'T1-Audited',
        quotaSource: 'oauth-openrouter',
        stream: false,
        requestSha256: await sha256Hex('req'),
        responseSha256: await sha256Hex('res'),
        promptTokens: 10,
        completionTokens: 20,
        ttftMs: 80,
        latencyMs: 220,
      },
      material.privateKey,
    );
    await store.putReceipt(receipt);

    const mockCache = new MockEdgeCache();
    (globalThis as { caches?: unknown }).caches = { default: mockCache };

    const app = createGatewayApp();
    const ctxUncompacted = createMockExecutionContext();
    const queriesBeforeUncompacted = d1.queryCount;

    // 1. Unmerklized receipt (merkleIndex absent) MUST return Cache-Control: no-store and MUST NOT write to edgeCache!
    const uncompactedRes = await app.request(
      `http://api.wireseal.dev/v1/receipts/${receipt.receiptId}`,
      {},
      env,
      ctxUncompacted.executionCtx,
    );
    expect(uncompactedRes.status).toBe(200);
    await ctxUncompacted.flushWaitUntil();
    expect(uncompactedRes.headers.get('cache-control')).toBe('no-store');
    expect(d1.queryCount).toBe(queriesBeforeUncompacted + 1);
    expect(mockCache.putCalls).toBe(0);

    // 2. Mark receipt compacted (merkleIndex + merkleRoot attached)
    await store.markReceiptsMerklized([
      {
        receiptId: receipt.receiptId,
        merkleIndex: 0,
        merkleRoot: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA=',
      },
    ]);

    const ctx1 = createMockExecutionContext();
    const queriesBefore = d1.queryCount;

    // 1st GET after compaction -> cache miss, 1 D1 query, immutable Cache-Control, populates edge cache
    const res1 = await app.request(
      `http://api.wireseal.dev/v1/receipts/${receipt.receiptId}`,
      {},
      env,
      ctx1.executionCtx,
    );
    expect(res1.status).toBe(200);
    await ctx1.flushWaitUntil();
    expect(res1.headers.get('cache-control')).toBe(
      'public, max-age=3600, s-maxage=86400, immutable',
    );
    expect(d1.queryCount).toBe(queriesBefore + 1);
    expect(mockCache.putCalls).toBe(1);

    const fetched = (await res1.json()) as WiresealReceipt;
    expect(fetched.merkleIndex).toBe(0);
    expect(await verifyReceipt(fetched, material.publicKey)).toBe(true);

    // 2nd GET -> cache HIT, ZERO additional D1 queries!
    const res2 = await app.request(
      `http://api.wireseal.dev/v1/receipts/${receipt.receiptId}`,
      {},
      env,
    );
    expect(res2.status).toBe(200);
    expect(d1.queryCount).toBe(queriesBefore + 1);

    // Invalid receipt ID format -> 400
    const badRes = await app.request('http://api.wireseal.dev/v1/receipts/invalid-id', {}, env);
    expect(badRes.status).toBe(400);
  });

  it('partitions HTTP cache entries by the selected origin and representation and agrees with MCP', async () => {
    const store = new InMemoryReceiptStore();
    const env = createBaseTestEnv();
    const app = createGatewayApp({ receiptStore: store });
    const originA = 'first.test/log';
    const originB = 'second.test/log';
    const key = await getSigningKeyMaterial(env);
    const uri = 'wireseal://transparency/checkpoint';
    const http = async (origin: string, accept = 'text/plain', query = '') => {
      const ctx = createMockExecutionContext();
      const res = await app.request('/v1/transparency/checkpoint' + query, {
        headers: { accept },
      }, { ...env, WIRESEAL_ORIGIN: originA, TLOG_ORIGIN: origin }, ctx.executionCtx);
      await ctx.flushWaitUntil();
      return res;
    };
    const mcp = async (origin: string) => {
      const res = await app.request('/mcp', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Mcp-Method': 'resources/read' },
        body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'resources/read', params: { uri } }),
      }, { ...env, WIRESEAL_ORIGIN: originA, TLOG_ORIGIN: origin });
      return res.json() as Promise<{ result?: { contents: { text: string }[] }; error?: { code: number } }>;
    };
    (globalThis as { caches?: unknown }).caches = { default: new MockEdgeCache() };
    const noteA = await publishGenesis(store, originA, key.privateKey);
    expect(await (await http(originA)).text() === noteA).toBe(true);
    const noteB = await publishGenesis(store, originB, key.privateKey);
    expect(await (await http(originB)).text() === noteB).toBe(true);
    expect((await mcp(originB)).result?.contents[0]?.text === noteB).toBe(true);
    const explicit = await http(originB, 'application/json', '?origin=' + encodeURIComponent(originA));
    expect((await explicit.json() as { origin: string }).origin).toBe(originA);
    const json = await http(originB, 'application/json, text/plain;q=0.1');
    expect((await json.json() as { origin: string }).origin).toBe(originB);
    expect(json.headers.get('vary')).toMatch(/Accept/i);
  });

  it('does not substitute a different log or fabricate an unsigned checkpoint for a missing origin', async () => {
    const store = new InMemoryReceiptStore();
    const app = createGatewayApp({ receiptStore: store });
    const env = createBaseTestEnv({ TLOG_ORIGIN: 'missing.test/log' });
    const origin = 'published.test/log';
    const key = await getSigningKeyMaterial(env);
    await publishGenesis(store, origin, key.privateKey);
    const response = await app.request('/v1/transparency/checkpoint', {}, env);
    expect.soft(response.status).toBe(404);
    const uri = 'wireseal://transparency/checkpoint';
    const resource = await app.request('/mcp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Mcp-Method': 'resources/read' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'resources/read', params: { uri } }),
    }, env);
    const body = await resource.json() as { error?: { code: number; data: { uri: string } } };
    expect(body.error?.code).toBe(-32002);
    expect(body.error?.data?.uri).toBe(uri);
  });

  it.each([
    ['application/json;q=0, text/plain', '', 'text/plain'],
    ['text/plain, application/json;q=0.1', '', 'text/plain'],
    ['application/jsonp, text/plain', '', 'text/plain'],
    ['application/json', '?format=text', 'text/plain'],
    ['text/plain', '?format=json', 'application/json'],
  ])('negotiates checkpoint media types for %s %s', async (accept, query, expected) => {
    const store = new InMemoryReceiptStore();
    const env = createBaseTestEnv();
    const origin = env.WIRESEAL_ORIGIN!;
    const key = await getSigningKeyMaterial(env);
    await publishGenesis(store, origin, key.privateKey);
    const res = await createGatewayApp({ receiptStore: store }).request(
      '/v1/transparency/checkpoint' + query, { headers: { accept } }, env,
    );
    expect(res.headers.get('content-type')).toContain(expected);
  });

  it.each(['current', 'stale', 'pending', 'overdue', 'unknown'] as const)(
    'reports %s publication from a verified checkpoint and read-only queue metadata', async expected => {
      const now = Date.now();
      const ago = (minutes: number) => new Date(now - minutes * 60_000).toISOString();
      const env = createBaseTestEnv();
      const origin = env.WIRESEAL_ORIGIN!;
      const store = new InMemoryReceiptStore();
      const key = await getSigningKeyMaterial(env);
      const note = await publishGenesis(store, origin, key.privateKey);
      const checkpoint = (await store.getCheckpoint(origin))!;
      const storedAt = ago(expected === 'stale' ? 32 : 4);
      const pending = expected === 'pending' ? ago(2) : expected === 'overdue' ? ago(31) : null;
      store.getCheckpoint = async () => ({ ...checkpoint, updatedAt: storedAt, note });
      store.getOldestPendingAt = async (size, observed) => {
        if (expected === 'unknown') throw new Error('test storage unavailable');
        return size === 0 && observed === now ? pending : undefined;
      };
      const app = createGatewayApp({ receiptStore: store, now: () => now });
      const res = await app.request('/v1/transparency/publication?origin=ignored', {}, env);
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({
        observedAt: ago(0), checkpoint: { treeSize: 0, storedAt }, pendingKnown: expected !== 'unknown',
        oldestPendingAt: pending, status: expected,
      });
      if (expected === 'unknown') expect(res.headers.get('Cache-Control')).toContain('no-store');
    },
  );

  it.each(['wrong-log', 'wrong-key', 'missing', 'root', 'tree', 'clock', 'storage'])(
    'does not promote a %s checkpoint to a fresh publication', async mode => {
      const now = Date.now();
      const store = new InMemoryReceiptStore();
      const env = createBaseTestEnv();
      const origin = env.WIRESEAL_ORIGIN!;
      const signer = mode === 'wrong-key' ? { ...env, WIRESEAL_ED25519_KEY_ID: 'other' } : env;
      const key = await getSigningKeyMaterial(signer);
      const log = mode === 'wrong-log' ? 'other.test/log' : origin;
      await publishGenesis(store, log, key.privateKey);
      const checkpoint = (await store.getCheckpoint(log))!;
      store.getCheckpoint = async () => {
        if (mode === 'storage') throw new Error('storage offline');
        if (mode === 'missing') return null;
        return { ...checkpoint, origin,
          updatedAt: new Date(mode === 'clock' ? now + 60_000 : now).toISOString(),
          ...(mode === 'root' && { rootHashBase64: 'inconsistent' }),
          ...(mode === 'tree' && { treeSize: 1 }),
        };
      };
      const app = createGatewayApp({ receiptStore: store, now: () => now });
      const res = await app.request('/v1/transparency/publication', {}, env);
      expect(await res.json()).toMatchObject({ status: 'unknown', checkpoint: null });
      expect(res.headers.get('Cache-Control')).toContain('no-store');
    },
  );

  it.each(['checkpoint', 'receipt'] as const)(
    'limits the public cache lifetime to the next %s deadline, including cache hits', async edge => {
      const env = createBaseTestEnv();
      const origin = env.WIRESEAL_ORIGIN!;
      const store = new InMemoryReceiptStore();
      const key = await getSigningKeyMaterial(env);
      const note = await publishGenesis(store, origin, key.privateKey);
      const checkpoint = (await store.getCheckpoint(origin))!;
      let now = Date.now();
      const near = new Date(now - 30 * 60_000 + 5_500).toISOString();
      const storedAt = edge === 'checkpoint' ? near : new Date(now).toISOString();
      store.getCheckpoint = async () => ({ ...checkpoint, updatedAt: storedAt, note });
      store.getOldestPendingAt = async () => edge === 'receipt' ? near : null;
      const app = createGatewayApp({ receiptStore: store, now: () => now });
      const cache = new MockEdgeCache();
      (globalThis as { caches?: unknown }).caches = { default: cache };
      const get = async () => {
        const ctx = createMockExecutionContext();
        const response = await app.request('/v1/transparency/publication', {}, env, ctx.executionCtx);
        await ctx.flushWaitUntil();
        return response;
      };
      expect((await get()).headers.get('cache-control')).toContain('s-maxage=5,');
      now += 3_000;
      expect((await get()).headers.get('cache-control')).toContain('s-maxage=2,');
      now += 2_000;
      expect((await get()).headers.get('cache-control')).toBe('no-store');
      expect(cache.putCalls).toBe(1);
      now += 500;
      expect(await (await get()).json()).toMatchObject({ status: edge === 'checkpoint' ? 'stale' : 'overdue' });
    },
  );

  it('rechecks freshness after storage returns from a slow read', async () => {
    const store = new InMemoryReceiptStore();
    const env = createBaseTestEnv();
    const key = await getSigningKeyMaterial(env);
    await publishGenesis(store, env.WIRESEAL_ORIGIN!, key.privateKey);
    let now = Date.now();
    const app = createGatewayApp({ receiptStore: store, now: () => now });
    store.getOldestPendingAt = async () => {
      now += 120_000;
      return null;
    };
    const response = await app.request('/v1/transparency/publication', {}, env);
    expect(response.status).toBe(503);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.json()).toMatchObject({ status: 'unknown' });
  });

  it('returns 200 when a receipt or checkpoint timestamp lands during storage RTT or within bounded isolate skew, while failing closed on +60s future timestamps', async () => {
    const store = new InMemoryReceiptStore();
    const env = createBaseTestEnv();
    const origin = env.WIRESEAL_ORIGIN!;
    const key = await getSigningKeyMaterial(env);
    const note = await publishGenesis(store, origin, key.privateKey);
    const checkpoint = (await store.getCheckpoint(origin))!;
    let now = Date.now();
    const startedAt = now;
    const rttPendingAt = new Date(startedAt + 20).toISOString();
    const slightSkewStoredAt = new Date(startedAt + 1_200).toISOString();
    store.getCheckpoint = async () => ({ ...checkpoint, updatedAt: slightSkewStoredAt, note });
    store.getOldestPendingAt = async () => {
      now += 35;
      return rttPendingAt;
    };
    const app = createGatewayApp({ receiptStore: store, now: () => now });
    const okRes = await app.request('/v1/transparency/publication', {}, env);
    expect(okRes.status).toBe(200);
    expect(await okRes.json()).toMatchObject({
      status: 'pending',
      observedAt: new Date(startedAt + 35).toISOString(),
      oldestPendingAt: rttPendingAt,
      checkpoint: { treeSize: 0, storedAt: slightSkewStoredAt },
    });

    // Far-future +60s storage timestamp must still fail closed with HTTP 503
    store.getOldestPendingAt = async () => new Date(now + 60_000).toISOString();
    const badRes = await app.request('/v1/transparency/publication', {}, env);
    expect(badRes.status).toBe(503);
    expect(await badRes.json()).toMatchObject({ status: 'unknown', checkpoint: null });
  });

  it('caches a publication only briefly and never reuses it across configured origins', async () => {
    const store = new InMemoryReceiptStore();
    const env = createBaseTestEnv();
    const key = await getSigningKeyMaterial(env);
    await publishGenesis(store, env.WIRESEAL_ORIGIN!, key.privateKey);
    let now = Date.now();
    const app = createGatewayApp({ receiptStore: store, now: () => now });
    const cache = new MockEdgeCache();
    (globalThis as { caches?: unknown }).caches = { default: cache };
    const get = async (origin = env.WIRESEAL_ORIGIN) => {
      const ctx = createMockExecutionContext();
      const response = await app.request('/v1/transparency/publication', {}, { ...env, TLOG_ORIGIN: origin }, ctx.executionCtx);
      await ctx.flushWaitUntil();
      return { ...(await response.json() as { status: string }), cache: response.headers.get('cache-control') };
    };
    expect((await get()).status).toBe('current');
    expect(cache.putCalls).toBe(1);
    store.getOldestPendingAt = async () => undefined;
    now += 27_000;
    const hit = await get();
    expect(hit.status).toBe('current');
    expect(hit.cache).toContain('s-maxage=3,');
    expect((await get('other.test/log')).status).toBe('unknown');
    now += 4_000;
    expect((await get()).status).toBe('unknown');
  });

  it('serves signed C2SP checkpoint and binary tlog-tiles and rejects path traversal', async () => {
    const d1 = new SqliteD1Database();
    const store = new D1ReceiptStore(d1);
    const { privateKeyPkcs8Base64, keyId } = await createTestSigningEnv();
    const env = createBaseTestEnv({
      RECEIPTS_D1: d1,
      WIRESEAL_ED25519_PRIVATE_KEY: privateKeyPkcs8Base64,
      WIRESEAL_ED25519_KEY_ID: keyId,
    });

    const material = await getSigningKeyMaterial(env);
    const leaf0 = await hashLeaf('probe-leaf-0');
    const leaf1 = await hashLeaf('probe-leaf-1');
    const root = await computeMerkleRoot([leaf0, leaf1]);
    const signedCheckpoint = await signCheckpoint(
      {
        origin: 'wireseal.dev/transparency/v1',
        treeSize: 2,
        rootHash: root,
      },
      material.privateKey,
      'wireseal.dev',
    );
    await store.putCheckpoint({
      origin: signedCheckpoint.origin,
      treeSize: signedCheckpoint.treeSize,
      rootHashBase64: signedCheckpoint.rootHashBase64,
      note: signedCheckpoint.note,
      updatedAt: '2026-12-20T22:10:00.000Z',
    });

    const partialPath = tilePathFor(0, 0, 2);
    const tileBytes = buildTileBytes([leaf0, leaf1]);
    await store.putTile(partialPath, tileBytes);

    const app = createGatewayApp();

    // Both synchronous cache errors and rejected cache writes must leave the store usable.
    (globalThis as { caches?: unknown }).caches = { default: {
      match() { throw new Error('cache offline'); },
      async put() { throw new Error('cache write failed'); },
    } };
    // The test environment has a separate default log, published later below.
    const publishedEnv = { ...env, WIRESEAL_ORIGIN: signedCheckpoint.origin };
    // Checkpoint in raw C2SP text/plain
    const cpTextRes = await app.request(
      'http://api.wireseal.dev/v1/transparency/checkpoint',
      {},
      publishedEnv,
    );
    expect(cpTextRes.status).toBe(200);
    expect(cpTextRes.headers.get('content-type')).toContain('text/plain');
    const cpNote = await cpTextRes.text();

    const jwksRes = await app.request(
      'http://api.wireseal.dev/.well-known/wireseal-jwks.json',
      {},
      env,
    );
    const jwks = (await jwksRes.json()) as WiresealJwks;
    const pubKey = await importPublicKeyFromJwk(jwks.keys[0]!);
    const verified = await verifyCheckpoint(cpNote, pubKey, 'wireseal.dev/transparency/v1');
    expect(verified.valid).toBe(true);
    expect(verified.treeSize).toBe(2);

    // Checkpoint in JSON format
    const cpJsonRes = await app.request(
      'http://api.wireseal.dev/v1/transparency/checkpoint?format=json',
      {},
      publishedEnv,
    );
    expect(cpJsonRes.status).toBe(200);
    const cpJson = (await cpJsonRes.json()) as { treeSize: number; origin: string };
    expect(cpJson.treeSize).toBe(2);

    // Binary C2SP partial tile
    const tileRes = await app.request(
      `http://api.wireseal.dev/v1/transparency/${partialPath}`,
      {},
      env,
    );
    expect(tileRes.status).toBe(200);
    expect(tileRes.headers.get('content-type')).toBe('application/octet-stream');
    const fetchedBytes = new Uint8Array(await tileRes.arrayBuffer());
    expect(fetchedBytes).toEqual(tileBytes);

    // Path traversal / malformed tile path MUST return 400
    const badTileRes = await app.request(
      'http://api.wireseal.dev/v1/transparency/tile/0/..%2Fsecret',
      {},
      env,
    );
    expect(badTileRes.status).toBe(400);

    // Multi-origin disambiguation: prefers WIRESEAL_ORIGIN over a newer checkpoint from another origin
    const matchingOriginCp = await signCheckpoint(
      {
        origin: 'test.wireseal.dev/transparency/v1',
        treeSize: 1,
        rootHash: root,
      },
      material.privateKey,
      'wireseal.dev',
    );
    await store.putCheckpoint({
      origin: matchingOriginCp.origin,
      treeSize: matchingOriginCp.treeSize,
      rootHashBase64: matchingOriginCp.rootHashBase64,
      note: matchingOriginCp.note,
      updatedAt: '2026-12-20T22:00:00.000Z', // older than wireseal.dev/transparency/v1!
    });

    const originSelectedRes = await app.request(
      'http://api.wireseal.dev/v1/transparency/checkpoint?format=json',
      {},
      env,
    );
    expect(originSelectedRes.status).toBe(200);
    const originSelectedJson = (await originSelectedRes.json()) as { origin: string; treeSize: number };
    expect(originSelectedJson.origin).toBe('test.wireseal.dev/transparency/v1');
    expect(originSelectedJson.treeSize).toBe(1);
  });
});
