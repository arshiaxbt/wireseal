import { describe, expect, it } from 'vitest';
import {
  buildConsistencyProof,
  buildInclusionProof,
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
});
