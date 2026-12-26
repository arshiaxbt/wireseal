// SPDX-License-Identifier: Apache-2.0
import { describe, expect, it } from 'vitest';
import {
  buildConsistencyProof,
  buildConsistencyProofFromTiles,
  buildInclusionProof,
  buildInclusionProofFromTiles,
  buildTileBytes,
  bytesToHex,
  computeMerkleRoot,
  concatBytes,
  formatCheckpoint,
  generateEd25519KeyPair,
  hashLeaf,
  hashNode,
  parseTileBytes,
  signCheckpoint,
  TILE_WIDTH,
  tilePathFor,
  verifyCheckpoint,
  verifyConsistencyProof,
  verifyInclusionProof,
} from '../index.js';

describe('C2SP tlog-tiles Merkle tree & checkpoints', () => {
  it('enforces RFC 6962 0x00 leaf / 0x01 node domain separation', async () => {
    const left = await hashLeaf('left');
    const right = await hashLeaf('right');
    const node = await hashNode(left, right);
    const forgedLeaf = await hashLeaf(concatBytes(left, right));

    expect(bytesToHex(node)).not.toBe(bytesToHex(forgedLeaf));
    expect(node.byteLength).toBe(32);
    expect(left.byteLength).toBe(32);
  });

  it('computes empty tree root as SHA-256("")', async () => {
    const emptyRoot = await computeMerkleRoot([]);
    expect(bytesToHex(emptyRoot)).toBe(
      'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    );
  });

  it('verifies inclusion proofs across all indices for tree sizes 1..17 and rejects tampering', async () => {
    const allLeaves = await Promise.all(
      Array.from({ length: 17 }, (_, i) => hashLeaf(`receipt-entry-${i}`)),
    );

    for (let size = 1; size <= 17; size++) {
      const slice = allLeaves.slice(0, size);
      const root = await computeMerkleRoot(slice);

      for (let idx = 0; idx < size; idx++) {
        const proof = await buildInclusionProof(slice, idx);
        const ok = await verifyInclusionProof(slice[idx]!, idx, size, proof, root);
        expect(ok).toBe(true);
      }
    }

    // Tamper tests on a tree of size 10
    const slice10 = allLeaves.slice(0, 10);
    const root10 = await computeMerkleRoot(slice10);
    const root11 = await computeMerkleRoot(allLeaves.slice(0, 11));
    const proof3 = await buildInclusionProof(slice10, 3);

    const fakeLeaf = await hashLeaf('tampered-entry');
    expect(await verifyInclusionProof(fakeLeaf, 3, 10, proof3, root10)).toBe(false);
    expect(await verifyInclusionProof(slice10[3]!, 4, 10, proof3, root10)).toBe(false);
    expect(await verifyInclusionProof(slice10[3]!, 3, 11, proof3, root11)).toBe(false);
    expect(await verifyInclusionProof(slice10[3]!, 3, 17, proof3, root10)).toBe(false);

    const mutatedProof = proof3.map((node, i) => {
      if (i !== 0) return node;
      const copy = new Uint8Array(node);
      copy[0] = copy[0]! ^ 0xff;
      return copy;
    });
    expect(await verifyInclusionProof(slice10[3]!, 3, 10, mutatedProof, root10)).toBe(false);
  });

  it('verifies consistency proofs across all pairs 1 <= m <= n <= 17 and rejects history rewrites', async () => {
    const allLeaves = await Promise.all(
      Array.from({ length: 17 }, (_, i) => hashLeaf(`log-item-${i}`)),
    );
    const roots = await Promise.all(
      Array.from({ length: 18 }, (_, size) => computeMerkleRoot(allLeaves.slice(0, size))),
    );

    for (let n = 1; n <= 17; n++) {
      const sliceN = allLeaves.slice(0, n);
      for (let m = 1; m <= n; m++) {
        const proof = await buildConsistencyProof(sliceN, m);
        const ok = await verifyConsistencyProof(m, n, roots[m]!, roots[n]!, proof);
        expect(ok).toBe(true);
      }
    }

    // Rewrite historical leaf 2 -> consistency proof against old root MUST fail
    const rewritten = [...allLeaves.slice(0, 12)];
    rewritten[2] = await hashLeaf('rewritten-history');
    const rewrittenRoot12 = await computeMerkleRoot(rewritten);
    const forgedProof = await buildConsistencyProof(rewritten, 7);

    expect(
      await verifyConsistencyProof(7, 12, roots[7]!, rewrittenRoot12, forgedProof),
    ).toBe(false);
  });

  it('formats, signs, and verifies C2SP signed-note checkpoints and rejects tampering', async () => {
    const keyPair = await generateEd25519KeyPair(true);
    const leaf = await hashLeaf('first-entry');
    const root = await computeMerkleRoot([leaf]);

    const body = formatCheckpoint({
      origin: 'wireseal.dev/tlog/v1',
      treeSize: 1,
      rootHash: root,
    });
    expect(body.split('\n')).toHaveLength(4); // 3 lines + trailing newline

    const signed = await signCheckpoint(
      { origin: 'wireseal.dev/tlog/v1', treeSize: 1, rootHash: root },
      keyPair.privateKey,
      'wireseal.dev+ed25519',
    );

    const verified = await verifyCheckpoint(signed.note, keyPair.publicKey, 'wireseal.dev/tlog/v1');
    expect(verified.valid).toBe(true);
    expect(verified.origin).toBe('wireseal.dev/tlog/v1');
    expect(verified.treeSize).toBe(1);
    expect(verified.keyName).toBe('wireseal.dev+ed25519');

    // Wrong origin
    expect(
      (await verifyCheckpoint(signed.note, keyPair.publicKey, 'evil.example/log')).valid,
    ).toBe(false);

    // Tampered tree size
    const tamperedNote = signed.note.replace('\n1\n', '\n2\n');
    expect((await verifyCheckpoint(tamperedNote, keyPair.publicKey)).valid).toBe(false);
  });

  it('encodes C2SP tlog-tiles paths and packs/unpacks tile bytes accurately', async () => {
    expect(tilePathFor(0, 0)).toBe('tile/0/000');
    expect(tilePathFor(0, 42)).toBe('tile/0/042');
    expect(tilePathFor(1, 1234)).toBe('tile/1/x001/234');
    expect(tilePathFor(2, 1_234_567)).toBe('tile/2/x001/x234/567');
    expect(tilePathFor(0, 1234, 17)).toBe('tile/0/x001/234.p/17');
    expect(tilePathFor('data', 5, 12)).toBe('tile/data/005.p/12');

    expect(() => tilePathFor(-1, 0)).toThrow();
    expect(() => tilePathFor(0, 0, 0)).toThrow();
    expect(() => tilePathFor(0, 0, 256)).toThrow();

    const hashes = await Promise.all([hashLeaf('a'), hashLeaf('b'), hashLeaf('c')]);
    const packed = buildTileBytes(hashes);
    expect(packed.byteLength).toBe(96);
    const unpacked = parseTileBytes(packed);
    expect(unpacked).toHaveLength(3);
    expect(bytesToHex(unpacked[1]!)).toBe(bytesToHex(hashes[1]!));
  });

  it('builds and verifies RFC 6962 inclusion proofs from C2SP tiles across single-tile and multi-level trees', async () => {
    // 1. Small partial tile tree (size 13)
    const leaves13 = await Promise.all(
      Array.from({ length: 13 }, (_, i) => hashLeaf(`browser-leaf-${i}`)),
    );
    const root13 = await computeMerkleRoot(leaves13);
    const tiles13 = new Map<string, Uint8Array>([
      [tilePathFor(0, 0, 13), buildTileBytes(leaves13)],
    ]);

    for (let idx = 0; idx < 13; idx++) {
      let fetchCalls = 0;
      const proof = await buildInclusionProofFromTiles(idx, 13, async (tilePath) => {
        fetchCalls++;
        return tiles13.get(tilePath) ?? null;
      });
      // Cached per call: should fetch the single partial tile at most once
      expect(fetchCalls).toBeLessThanOrEqual(1);
      expect(await verifyInclusionProof(leaves13[idx]!, idx, 13, proof, root13)).toBe(true);
    }

    // 2. Multi-tile tree (size 270 = 256 + 14) with level-1 tile materialized
    const leaves270 = await Promise.all(
      Array.from({ length: 270 }, (_, i) => hashLeaf(`large-leaf-${i}`)),
    );
    const root270 = await computeMerkleRoot(leaves270);
    const level1Node0 = await computeMerkleRoot(leaves270.slice(0, TILE_WIDTH));

    const tilesWithLevel1 = new Map<string, Uint8Array>([
      [tilePathFor(0, 0), buildTileBytes(leaves270.slice(0, TILE_WIDTH))],
      [tilePathFor(0, 1, 14), buildTileBytes(leaves270.slice(TILE_WIDTH))],
      [tilePathFor(1, 0, 1), buildTileBytes([level1Node0])],
    ]);

    for (const idx of [0, 7, 255, 256, 263, 269]) {
      const fetchedPaths: string[] = [];
      const proof = await buildInclusionProofFromTiles(idx, 270, async (tilePath) => {
        fetchedPaths.push(tilePath);
        return tilesWithLevel1.get(tilePath) ?? null;
      });
      expect(await verifyInclusionProof(leaves270[idx]!, idx, 270, proof, root270)).toBe(true);
      if (idx >= 256) {
        // Must leverage level-1 tile instead of downloading all 256 leaves of tile/0/000!
        expect(fetchedPaths).toContain('tile/1/000.p/1');
        expect(fetchedPaths).not.toContain('tile/0/000');
      }
    }

    // 3. Fallback when level-1 tile is absent (level-0-only server) still succeeds!
    const tilesLevel0Only = new Map<string, Uint8Array>([
      [tilePathFor(0, 0), buildTileBytes(leaves270.slice(0, TILE_WIDTH))],
      [tilePathFor(0, 1, 14), buildTileBytes(leaves270.slice(TILE_WIDTH))],
    ]);
    const fallbackProof = await buildInclusionProofFromTiles(263, 270, async (tilePath) => {
      return tilesLevel0Only.get(tilePath) ?? null;
    });
    expect(await verifyInclusionProof(leaves270[263]!, 263, 270, fallbackProof, root270)).toBe(true);

    // 4. Consistency proof from tiles across 200 -> 270
    const root200 = await computeMerkleRoot(leaves270.slice(0, 200));
    const consistencyProof = await buildConsistencyProofFromTiles(200, 270, async (tilePath) => {
      return tilesWithLevel1.get(tilePath) ?? null;
    });
    expect(await verifyConsistencyProof(200, 270, root200, root270, consistencyProof)).toBe(true);

    // 5. Rejects out-of-bounds leaf index
    await expect(
      buildInclusionProofFromTiles(270, 270, async () => null),
    ).rejects.toThrow(RangeError);
  });

  it('derives standard C2SP Ed25519 key IDs, preserves legacy verification only when enabled, and enforces empty-tree/safe-int/tile-width invariants', async () => {
    const keyPair = await generateEd25519KeyPair(true);
    const keyName = 'wireseal.dev/tlog/test-key';
    const rawPub = new Uint8Array(await globalThis.crypto.subtle.exportKey('raw', keyPair.publicKey));
    const leaf = await hashLeaf('c2sp-entry');
    const root = await computeMerkleRoot([leaf]);
    const emptyRoot = await computeMerkleRoot([]);

    // Standard C2SP signed-note key ID: SHA-256(keyName || 0x0a || 0x01 || rawPublicKey)[0..4]
    const expectedKeyIdInput = concatBytes(
      new TextEncoder().encode(keyName),
      new Uint8Array([0x0a, 0x01]),
      rawPub,
    );
    const expectedKeyId = new Uint8Array(
      await globalThis.crypto.subtle.digest('SHA-256', expectedKeyIdInput),
    ).subarray(0, 4);

    const signed = await signCheckpoint(
      { origin: 'wireseal.dev/tlog/v1', treeSize: 1, rootHash: root },
      keyPair.privateKey,
      keyName,
      keyPair.publicKey,
    );
    const sigPayload = Buffer.from(signed.signatureBase64, 'base64');
    expect(sigPayload.subarray(0, 4)).toEqual(Buffer.from(expectedKeyId));
    expect((await verifyCheckpoint(signed, keyPair.publicKey, 'wireseal.dev/tlog/v1', { allowLegacyKeyId: false })).valid).toBe(true);

    // Legacy key-name-only key ID is rejected when allowLegacyKeyId=false
    const legacyKeyId = new Uint8Array(
      await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(keyName)),
    ).subarray(0, 4);
    const legacySig = Buffer.from(
      concatBytes(legacyKeyId, sigPayload.subarray(4)),
    ).toString('base64');
    const legacyNote = `${signed.body}\n— ${keyName} ${legacySig}\n`;
    expect((await verifyCheckpoint(legacyNote, keyPair.publicKey, 'wireseal.dev/tlog/v1')).valid).toBe(true);
    expect((await verifyCheckpoint(legacyNote, keyPair.publicKey, 'wireseal.dev/tlog/v1', { allowLegacyKeyId: false })).valid).toBe(false);

    // Empty-tree consistency check MUST compare secondRoot when secondTreeSize === 0
    const zeroRoot = new Uint8Array(32);
    expect(await verifyConsistencyProof(0, 0, emptyRoot, zeroRoot, [])).toBe(false);
    expect(await verifyConsistencyProof(0, 0, emptyRoot, emptyRoot, [])).toBe(true);

    // 32-bit bitwise truncation regression: 4294967297 is NOT a power of two
    // and unsafe integers must be rejected at public Merkle entry points
    expect(await verifyConsistencyProof(4_294_967_297, 4_294_967_298, emptyRoot, zeroRoot, [])).toBe(false);
    const unsafeInt = Number.MAX_SAFE_INTEGER + 1;
    expect(() =>
      formatCheckpoint({ origin: 'wireseal.dev/tlog/v1', treeSize: unsafeInt, rootHash: emptyRoot }),
    ).toThrow(RangeError);
    await expect(buildInclusionProofFromTiles(0, unsafeInt, async () => null)).rejects.toThrow(RangeError);
    await expect(buildConsistencyProofFromTiles(1, unsafeInt, async () => null)).rejects.toThrow(RangeError);

    // Truncated partial tile (1 hash when width=2 expected) must NOT satisfy readTileSlice
    const truncated = buildTileBytes([leaf]);
    await expect(
      buildInclusionProofFromTiles(1, 2, async (path) => (path === tilePathFor(0, 0, 2) ? truncated : null)),
    ).rejects.toThrow(/Missing or incomplete C2SP tile/);
  });
});
