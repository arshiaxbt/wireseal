// SPDX-License-Identifier: AGPL-3.0-only
import { D1ReceiptStore } from '@wireseal/db';
import {
  buildTileBytes,
  computeMerkleRoot,
  generateReceiptId,
  hashLeaf,
  importPublicKeyFromJwk,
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
    // Checkpoint in raw C2SP text/plain
    const cpTextRes = await app.request(
      'http://api.wireseal.dev/v1/transparency/checkpoint',
      {},
      env,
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
      env,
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
