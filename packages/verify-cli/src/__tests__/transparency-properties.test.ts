// SPDX-License-Identifier: Apache-2.0
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  base64ToBytes, buildInclusionProof, buildTileBytes, bytesToBase64, canonicalReceiptPayload,
  computeMerkleRoot, hashLeaf, hashNode, signCheckpoint, signReceipt, tilePathFor, type WiresealReceiptPayload,
} from '@wireseal/shared';
import { describe, expect, it } from 'vitest';
import { runLogVerification } from '../commands/log-verify.js';
import { runReceiptVerification } from '../commands/receipt.js';
import { TileFetcher } from '../lib/merkle-tiles.js';

async function fixture() {
  let seed = 6962;
  const pick = (limit: number) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return Math.floor((seed / 2 ** 32) * limit);
  };
  function mutate(bytes: Uint8Array, offset = 0) {
    const copy = new Uint8Array(bytes);
    const i = offset + pick(bytes.length - offset);
    copy[i] = copy[i]! ^ (1 << pick(8));
    return copy;
  }

  // Test-only PKCS#8 seed, never read keys or state from the host.
  const key = await crypto.subtle.importKey('pkcs8', Uint8Array.from([
    48, 46, 2, 1, 0, 48, 5, 6, 3, 43, 101, 112, 4, 34, 4, 32,
    ...Array.from({ length: 32 }, () => pick(256)),
  ]), 'Ed25519', true, ['sign']);
  const { x } = await crypto.subtle.exportKey('jwk', key);
  const kid = 'test-log';
  const jwks = { keys: [{ kty: 'OKP', crv: 'Ed25519', kid, x }] };
  const payload: WiresealReceiptPayload = {
    version: '1', receiptId: 'rcpt_' + '1'.repeat(24), issuedAt: '2026-01-01T00:00:00.000Z',
    keyId: kid, modelRequested: 'openai/gpt-oss-120b', modelServed: 'openai/gpt-oss-120b',
    upstreamProvider: 'groq', upstreamRequestId: 'fixture', proofTier: 'T1-Audited',
    quotaSource: 'byok', stream: false, requestSha256: 'a'.repeat(64), responseSha256: 'b'.repeat(64),
    promptTokens: 1, completionTokens: 1, ttftMs: 1, latencyMs: 2,
  };
  const receipt = await signReceipt(payload, key);
  const index = 3;
  const leaves = await Promise.all(Array.from({ length: 7 }, (_, i) =>
    hashLeaf(i === index ? canonicalReceiptPayload(payload) : `other-${i}`)));
  const checkpoint = async (size: number) => signCheckpoint({
    origin: 'example.test/log', treeSize: size, rootHash: await computeMerkleRoot(leaves.slice(0, size)),
  }, key, kid);
  const cp = await checkpoint(leaves.length);
  const hashes = await buildInclusionProof(leaves, index);
  const proof = { index, treeSize: leaves.length, hashes: hashes.map(bytesToBase64), rootHash: cp.rootHashBase64 };
  const tile = buildTileBytes(leaves);
  const invalidNotes = [
    cp.note.slice(0, -1), cp.note + 'junk\n', cp.note.replace('\n7\n', '\n8\n'),
    ...Array.from({ length: 12 }, () => cp.note.replace(
      cp.signatureBase64, bytesToBase64(mutate(base64ToBytes(cp.signatureBase64), 4)),
    )),
  ];
  return { receipt, proof, checkpoint, cp, jwks, invalidNotes, tile, mutate };
}

describe('offline CLI transparency properties', () => {
  it('rejects altered proofs and notes even with an authentic receipt', async () => {
    const { receipt, proof, cp, jwks, invalidNotes, mutate } = await fixture();
    const verify = (merkleProof = proof, checkpoint = cp.note) => runReceiptVerification({
      receiptId: receipt.receiptId,
      fetchFn: async input => {
        const url = String(input);
        if (url.endsWith('/wireseal-jwks.json')) return Response.json(jwks);
        if (url.endsWith('/' + receipt.receiptId)) return Response.json({ receipt, merkleProof, checkpoint });
        throw new Error(`Unexpected request ${url}`);
      },
    });
    expect(await verify()).toMatchObject({ ok: true, merkle: { inclusionValid: true, checkpointValid: true } });
    for (const bad of invalidNotes) {
      expect(await verify(proof, bad)).toMatchObject({
        ok: false, signatureValid: true, merkle: { inclusionValid: false, checkpointValid: false },
      });
    }
    const changeHash = (s: string) => bytesToBase64(mutate(base64ToBytes(s)));
    for (const [i, hash] of proof.hashes.entries()) {
      const hashes = [...proof.hashes];
      hashes[i] = changeHash(hash);
      for (const altered of [{ hashes }, { rootHash: changeHash(proof.rootHash) }]) {
        expect(await verify({ ...proof, ...altered })).toMatchObject({
          ok: false, signatureValid: true, merkle: { inclusionValid: false, checkpointValid: true },
        });
      }
    }
    for (const bad of [-1, 0.5, 0, proof.treeSize + 1, 2 ** 53]) {
      expect((await verify({ ...proof, index: bad })).ok).toBe(false);
      expect((await verify({ ...proof, treeSize: bad })).ok).toBe(false);
    }
  });

  it('never overwrites a pinned checkpoint after a bad signature or inconsistent tile', async (t) => {
    const dir = await mkdtemp(join(tmpdir(), 'wireseal-proof-'));
    t.onTestFinished(() => rm(dir, { recursive: true, force: true }));
    const stateFile = join(dir, 'pin.json');
    const { cp, checkpoint, jwks, invalidNotes, tile, mutate } = await fixture();
    const verify = (note: string, bytes = tile) => runLogVerification({
      stateFile,
      fetchFn: async input => {
        const url = String(input);
        if (url.endsWith('/wireseal-jwks.json')) return Response.json(jwks);
        if (url.endsWith('/checkpoint')) return new Response(note);
        if (url.endsWith(tilePathFor(0, 0, cp.treeSize))) return new Response(bytes);
        throw new Error(`Unexpected request ${url}`);
      },
    });
    expect((await verify((await checkpoint(3)).note)).mode).toBe('initial-pin');
    const pinned = await readFile(stateFile, 'utf8');
    for (const bad of invalidNotes) {
      expect(await verify(bad)).toMatchObject({ ok: false, stateUpdated: false, tilesFetched: 0 });
    }
    for (let i = 0; i < 12; i++) {
      expect(await verify(cp.note, mutate(tile))).toMatchObject({
        ok: false, checkpointSignatureValid: true, consistencyVerified: false, stateUpdated: false,
      });
    }
    expect(await readFile(stateFile, 'utf8')).toBe(pinned);
    expect((await verify(cp.note)).mode).toBe('consistent-growth');
  });

  it('rejects invalid coordinates before tile I/O or recursion', async () => {
    const tiles = new TileFetcher('https://example.test', async () => { throw new Error('unexpected fetch'); });
    for (const bad of [-1, 0.5, NaN, Infinity, 2 ** 53]) {
      await expect(tiles.fetchTile(0, 0, bad)).rejects.toThrow(RangeError);
      await expect(tiles.buildInclusionProof(bad, 1)).rejects.toThrow(RangeError);
      await expect(tiles.buildConsistencyProof(0, bad)).rejects.toThrow(RangeError);
      await expect(tiles.buildConsistencyProof(bad, 1)).rejects.toThrow(RangeError);
      await expect(tiles.computeSubtreeHash(0, bad, 1)).rejects.toThrow(RangeError);
    }
    await expect(tiles.buildConsistencyProof(3, 2)).rejects.toThrow(RangeError);
    await expect(tiles.computeSubtreeHash(1, 0, 2)).rejects.toThrow(RangeError);
  });

  it('does not truncate a subtree length above 32 bits to a power of two', async () => {
    // The left 2^32 leaves are summarized by a single level-4 tile node.
    const size = 2 ** 32 + 1;
    const left = await hashLeaf('subtree');
    const right = await hashLeaf('last');
    const tiles = new TileFetcher('https://example.test', async input => {
      if (String(input).endsWith(tilePathFor(4, 0, 1))) return new Response(left);
      if (String(input).endsWith(tilePathFor(0, 2 ** 24, 1))) return new Response(right);
      throw new Error(`Unexpected tile ${input}`);
    });
    expect(await tiles.computeSubtreeHash(0, size, size)).toEqual(await hashNode(left, right));
    expect(tiles.tilesFetched).toBe(2);
  });
});
