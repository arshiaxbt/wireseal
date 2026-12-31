// SPDX-License-Identifier: AGPL-3.0-only
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildInclusionProof,
  buildTileBytes,
  canonicalReceiptPayload,
  computeMerkleRoot,
  exportPublicJwk,
  generateEd25519KeyPair,
  hashLeaf,
  signCheckpoint,
  signReceipt,
  type WiresealReceiptPayload,
} from '@wireseal/shared';
import { ReceiptSeal, sealState } from '@/components/receipt-seal';
import { GET as getCard } from '@/app/api/og/receipt/[id]/route';
import { buildReceiptPermalinkMetadata } from '../trust-badges';
import { fetchPublicJwks, findReceiptById } from '../wireseal-data';
import {
  resetClientJwksCacheForTests,
  traceMerklePath,
  verifyReceiptProofInBrowser,
  verifyReceiptMerkleInclusionInBrowser,
  type BrowserProof,
} from '../verify-client';

globalThis.React = React;

vi.mock('../wireseal-data', () => ({ fetchPublicJwks: vi.fn(), findReceiptById: vi.fn() }));

const id = 'rcpt_KyotoProofFixture01';
const origin = 'wireseal.dev/transparency/v1';
const b64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));

async function signed(mismatch = false, logOrigin = origin) {
  const keys = await generateEd25519KeyPair(true);
  const jwk = await exportPublicJwk(keys.publicKey, 'kyoto-test');
  const jwks = { keys: [jwk] };
  const core: WiresealReceiptPayload = {
    version: '1',
    receiptId: id,
    issuedAt: new Date(0).toISOString(),
    keyId: jwk.kid,
    modelRequested: 'google/gemini-helium',
    modelServed: mismatch ? 'other/model' : 'google/gemini-helium',
    upstreamProvider: 'google-ai-studio',
    upstreamRequestId: 'req_kyoto',
    proofTier: 'T1-Audited',
    quotaSource: 'byok',
    stream: false,
    requestSha256: 'a'.repeat(64),
    responseSha256: 'b'.repeat(64),
    promptTokens: 1,
    completionTokens: 2,
    latencyMs: 42,
    ttftMs: 10,
    zdrEnforced: true,
  };
  const leaf = await hashLeaf(canonicalReceiptPayload(core));
  const leaves = [await hashLeaf('left'), leaf, await hashLeaf('right')];
  const rootHash = await computeMerkleRoot(leaves);
  const checkpoint = await signCheckpoint(
    { origin: logOrigin, treeSize: leaves.length, rootHash },
    keys.privateKey,
    jwk.kid,
  );
  const receipt = {
    ...(await signReceipt(core, keys.privateKey)),
    merkleIndex: 1,
    merkleRoot: b64(rootHash),
  };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      if (init?.redirect !== 'manual') throw new Error('Expected manual redirect handling');
      if (url === '/api/jwks') return Response.json(jwks);
      if (url.endsWith('/checkpoint')) return new Response(checkpoint.note);
      if (url.endsWith('/tile/0/000.p/3')) return new Response(buildTileBytes(leaves));
      throw new Error(`Unexpected URL ${url}`);
    }),
  );
  return { receipt, jwks, leaves, checkpoint, leaf };
}

afterEach(() => {
  vi.resetAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  resetClientJwksCacheForTests();
});

const render = (proof: BrowserProof | null) =>
  renderToStaticMarkup(React.createElement(ReceiptSeal, { proof, locale: 'en' }));

describe('The Seal Closes Twice', () => {
  it('binds downloaded and supplied proofs to the log configured by the portal build', async () => {
    const otherOrigin = 'portal.test/log';
    const { receipt, jwks, leaves, checkpoint, leaf } = await signed(false, otherOrigin);
    const supplied = { merkleProof: {
      index: 1, treeSize: leaves.length, origin: otherOrigin,
      checkpointNote: checkpoint.note,
      hashesBase64: (await buildInclusionProof(leaves, 1)).map(b64),
      leafHashHex: Buffer.from(leaf).toString('hex'),
      rootHashBase64: checkpoint.rootHashBase64,
    } };
    const download = () => verifyReceiptMerkleInclusionInBrowser(receipt, jwks);
    const inline = () => verifyReceiptMerkleInclusionInBrowser(
      { ...receipt, merkleIndex: null }, jwks, undefined, undefined, supplied,
    );
    expect((await download()).status).not.toBe('verified');
    expect((await inline()).status).not.toBe('verified');
    vi.stubEnv('NEXT_PUBLIC_TLOG_ORIGIN', '  ' + otherOrigin + '  ');
    expect((await download()).status).toBe('verified');
    expect((await inline()).status).toBe('verified');
  });

  it('replays the actual C2SP siblings, verifies both roots and provides copy buttons', async () => {
    const { receipt, jwks, leaves, checkpoint, leaf } = await signed();
    const proof = await verifyReceiptProofInBrowser(receipt, jwks, 'https://test.invalid');
    expect(proof.signature).toMatchObject({
      signatureValid: true,
      engine: 'WebCrypto',
      ed25519Ms: expect.any(Number),
      kid: receipt.keyId,
    });
    expect(sealState(proof)).toEqual({ left: true, right: true, closed: true });
    const markup = render(proof);
    expect(markup).toContain('data-seal-closed="true"');
    expect(markup.match(/data-joined="true"/g)).toHaveLength(2);
    expect(markup).toContain('fill="var(--status-verified)"');
    expect(markup).toContain('Copy Leaf SHA-256');
    expect(markup).toContain('Copy Level 0 · L sibling');
    expect(markup).toContain('Copy Level 1 · R sibling');
    expect(markup).toContain('Copy Signed checkpoint root');
    for (const hash of [...leaves.map(b64), checkpoint.rootHashBase64])
      expect(markup).toContain(hash);

    const supplied = await verifyReceiptMerkleInclusionInBrowser(
      { ...receipt, merkleIndex: null },
      jwks,
      undefined,
      undefined,
      {
        merkleProof: {
          index: 1,
          treeSize: leaves.length,
          origin,
          checkpointNote: checkpoint.note,
          hashesBase64: (await buildInclusionProof(leaves, 1)).map(b64),
          leafHashHex: Buffer.from(leaf).toString('hex'),
          rootHashBase64: checkpoint.rootHashBase64,
        },
      },
    );
    expect(supplied.status).toBe('verified');
    if (proof.merkle.status === 'verified' && supplied.status === 'verified') {
      expect(supplied.path).toEqual(proof.merkle.path);
      expect(supplied.path.computedRoot).toBe(checkpoint.rootHashBase64);
    }
  });

  it('skips absent siblings on the uneven right edge and handles a single leaf', async () => {
    const leaves = await Promise.all(['a', 'b', 'c', 'd', 'e', 'f', 'g'].map(hashLeaf));
    for (let size = 1; size <= leaves.length; size++) {
      const tree = leaves.slice(0, size);
      const root = b64(await computeMerkleRoot(tree));
      for (let i = 0; i < size; i++) {
        const path = await traceMerklePath(tree[i]!, i, size, await buildInclusionProof(tree, i));
        expect(path.computedRoot).toBe(root);
        if (size === 5 && i === 4) expect(path.steps).toMatchObject([{ level: 2, side: 'L' }]);
        if (size === 1) expect(path.steps).toEqual([]);
      }
    }
  });

  it('keeps the core dark for a signed model mismatch and a bad signature even when inclusion succeeds', async () => {
    const { receipt, jwks } = await signed(true);
    const mismatch = await verifyReceiptProofInBrowser(receipt, jwks, 'https://test.invalid');
    expect(sealState(mismatch)).toEqual({ left: true, right: true, closed: false });
    expect(render(mismatch)).toContain('Model mismatch');
    expect(render(mismatch)).not.toContain('fill="var(--status-verified)"');
    const invalid = await verifyReceiptProofInBrowser(
      { ...receipt, signature: 'A'.repeat(86) },
      jwks,
      'https://test.invalid',
    );
    expect(sealState(invalid)).toEqual({ left: false, right: true, closed: false });
    expect(render(invalid)).toContain('Ed25519 invalid');
  });

  it('distinguishes unpersisted, uncompacted, stale checkpoint and failed inclusion', async () => {
    const { receipt, jwks } = await signed();
    expect(render(null)).toContain('Unpersisted');
    for (const [merkleIndex, status, text] of [
      [null, 'uncompacted', 'Pending 15m'],
      [4, 'pending', 'Checkpoint pending'],
      [0, 'failed', 'inclusion proof failed'],
    ] as const) {
      const proof = await verifyReceiptProofInBrowser(
        { ...receipt, merkleIndex },
        jwks,
        'https://test.invalid',
      );
      expect(proof.merkle.status).toBe(status);
      expect(sealState(proof)).toEqual({ left: true, right: false, closed: false });
      const markup = render(proof);
      expect(markup).toContain(text);
      expect(markup).toContain('data-joined="true"');
      expect(markup).toContain('data-joined="false"');
      expect(render(proof)).not.toContain('Merkle inclusion path');
    }
  });
});

describe('Receipt social image', () => {
  const get = (receiptId = id) =>
    getCard(new Request('https://test.invalid'), { params: Promise.resolve({ id: receiptId }) });

  function parsePngDimensions(bytes: Uint8Array): { width: number; height: number } {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    // PNG magic bytes: 89 50 4E 47 0D 0A 1A 0A, followed by IHDR chunk at byte 16..24
    expect(Array.from(bytes.slice(0, 8))).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    return { width: view.getUint32(16, false), height: view.getUint32(20, false) };
  }

  it('renders a 1200x630 PNG with verified signature semantics and compacted s-maxage=3600 caching', async () => {
    const { receipt, jwks } = await signed();
    vi.mocked(findReceiptById).mockResolvedValue(receipt);
    vi.mocked(fetchPublicJwks).mockResolvedValue(jwks);
    const res = await get();
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('image/png');
    expect(res.headers.get('cache-control')).toBe('public, max-age=300, s-maxage=3600');
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    const bytes = new Uint8Array(await res.arrayBuffer());
    expect(parsePngDimensions(bytes)).toEqual({ width: 1200, height: 630 });

    const { buildReceiptOgCardModel } = await import('@/app/api/og/receipt/[id]/route');
    const cardModel = buildReceiptOgCardModel(id, receipt, 'valid');
    expect(cardModel).toMatchObject({
      id,
      model: receipt.modelServed,
      provider: receipt.upstreamProvider,
      ed25519: 'Signature valid',
      zdr: 'ZDR enforced',
      merkle: 'Index #1',
      compacted: true,
      cacheControl: 'public, max-age=300, s-maxage=3600',
    });
    expect(JSON.stringify(cardModel)).not.toContain('Merkle verified');
    expect(JSON.stringify(cardModel)).not.toContain(receipt.signature);
  });

  it('uses short caching for uncompacted receipts and strips control characters safely', async () => {
    const { receipt, jwks } = await signed();
    const uncompacted = { ...receipt, merkleIndex: null, modelServed: `</text><script>"&'\u0000` };
    vi.mocked(findReceiptById).mockResolvedValue(uncompacted);
    vi.mocked(fetchPublicJwks).mockResolvedValue(jwks);

    const res = await get();
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('image/png');
    expect(res.headers.get('cache-control')).toBe('public, max-age=0, s-maxage=30');
    parsePngDimensions(new Uint8Array(await res.arrayBuffer()));

    const { buildReceiptOgCardModel } = await import('@/app/api/og/receipt/[id]/route');
    const cardModel = buildReceiptOgCardModel(id, uncompacted, 'invalid');
    expect(cardModel.model).not.toContain('\u0000');
    expect(cardModel.ed25519).toBe('Invalid signature');
    expect(cardModel.zdr).toBe('ZDR unknown');
    expect(cardModel.merkle).toBe('Awaiting compaction');
    expect(cardModel.cacheControl).toBe('public, max-age=0, s-maxage=30');
  });

  it('rejects invalid IDs before lookup and serves no-store PNG fallback for unavailable receipts', async () => {
    const invalidRes = await get('../<script>');
    expect(invalidRes.status).toBe(200);
    expect(invalidRes.headers.get('content-type')).toContain('image/png');
    expect(invalidRes.headers.get('cache-control')).toBe('no-store');
    parsePngDimensions(new Uint8Array(await invalidRes.arrayBuffer()));
    expect(findReceiptById).not.toHaveBeenCalled();

    vi.mocked(findReceiptById)
      .mockResolvedValueOnce(null)
      .mockRejectedValueOnce(new Error('timeout'));
    for (let i = 0; i < 2; i++) {
      const res = await get();
      expect(res.status).toBe(200);
      expect(res.headers.get('content-type')).toContain('image/png');
      expect(res.headers.get('cache-control')).toBe('no-store');
      parsePngDimensions(new Uint8Array(await res.arrayBuffer()));
    }

    const { buildReceiptOgCardModel } = await import('@/app/api/og/receipt/[id]/route');
    const fallbackModel = buildReceiptOgCardModel(id);
    expect(fallbackModel.model).toBe('Receipt unavailable');
    expect(fallbackModel.ed25519).toBe('Unchecked');
    expect(fallbackModel.zdr).toBe('ZDR unknown');
    expect(fallbackModel.cacheControl).toBe('no-store');
  });

  it.each(['en', 'fa'] as const)('uses the same encoded PNG card on %s permalinks', (locale) => {
    const metadata = buildReceiptPermalinkMetadata(id, locale);
    const url = expect.stringContaining('/api/og/receipt/' + encodeURIComponent(id));
    expect(metadata.openGraph?.images).toMatchObject([
      { url, width: 1200, height: 630, type: 'image/png' },
    ]);
    expect(metadata.twitter).toMatchObject({ card: 'summary_large_image', images: [url] });
  });
});
