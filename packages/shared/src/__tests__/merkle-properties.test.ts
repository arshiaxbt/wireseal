// SPDX-License-Identifier: Apache-2.0
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
  base64ToBytes,
  buildConsistencyProof,
  buildConsistencyProofFromTiles,
  buildInclusionProof,
  buildInclusionProofFromTiles,
  bytesToBase64,
  computeMerkleRoot,
  formatCheckpoint,
  hashLeaf,
  signCheckpoint,
  tilePathFor,
  verifyCheckpoint,
  verifyConsistencyProof,
  verifyInclusionProof,
} from '../index.js';

function flip(bytes: Uint8Array, bit: number) {
  const copy = new Uint8Array(bytes);
  const index = Math.floor(bit / 8);
  copy[index] = copy[index]! ^ (1 << (bit % 8));
  return copy;
}

const invalidSizes = [-1, 0.5, NaN, Infinity, -Infinity, Number.MAX_SAFE_INTEGER + 1];

describe('RFC 6962 proof properties', () => {
  it('accepts generated paths and rejects changes to leaves, roots and sibling paths', async () => {
    const pool = await Promise.all(Array.from({ length: 65 }, (_, i) => hashLeaf(`leaf-${i}`)));
    await fc.assert(
      fc.asyncProperty(
        fc.integer({ min: 2, max: pool.length }),
        fc.nat(),
        fc.integer({ min: 0, max: 255 }),
        async (size, pick, bit) => {
          const leaves = pool.slice(0, size);
          const index = pick % size;
          const previous = 1 + (pick % (size - 1));
          const leaf = leaves[index]!;
          const [root, oldRoot, inclusion, consistency] = await Promise.all([
            computeMerkleRoot(leaves),
            computeMerkleRoot(leaves.slice(0, previous)),
            buildInclusionProof(leaves, index),
            buildConsistencyProof(leaves, previous),
          ]);
          const checkInclusion = (path: Uint8Array[]) =>
            verifyInclusionProof(leaf, index, size, path, root);
          const checkConsistency = (path: Uint8Array[]) =>
            verifyConsistencyProof(previous, size, oldRoot, root, path);

          expect(await checkInclusion(inclusion)).toBe(true);
          expect(await checkConsistency(consistency)).toBe(true);
          expect(await verifyInclusionProof(flip(leaf, bit), index, size, inclusion, root)).toBe(false);
          expect(await verifyInclusionProof(leaf, index, size, inclusion, flip(root, bit))).toBe(false);
          expect(await verifyConsistencyProof(previous, size, flip(oldRoot, bit), root, consistency)).toBe(false);
          expect(await verifyConsistencyProof(previous, size, oldRoot, flip(root, bit), consistency)).toBe(false);

          for (const [proof, verify] of [[inclusion, checkInclusion], [consistency, checkConsistency]] as const) {
            const pos = pick % proof.length;
            const changed = [...proof];
            changed[pos] = flip(proof[pos]!, bit);
            expect(await verify(changed)).toBe(false);
            changed[pos] = proof[pos]!.slice(1);
            expect(await verify(changed)).toBe(false);
            expect(await verify(proof.slice(1))).toBe(false);
            expect(await verify([...proof, root])).toBe(false);
          }
        },
      ),
      { seed: 6962, numRuns: 32, examples: [[2, 0, 0], [33, 32, 255], [65, 63, 128]] },
    );
  });

  it('rejects invalid proof coordinates before requesting tiles', async () => {
    const root = await hashLeaf('only');
    const noFetch = async () => { throw new Error('unexpected tile read'); };
    for (const index of [...invalidSizes, 1, 2]) {
      expect(await verifyInclusionProof(root, index, 1, [], root)).toBe(false);
      await expect(buildInclusionProofFromTiles(index, 1, noFetch)).rejects.toThrow(RangeError);
    }
    for (const invalid of [...invalidSizes, 0]) {
      expect(await verifyInclusionProof(root, 0, invalid, [], root)).toBe(false);
      await expect(buildInclusionProofFromTiles(0, invalid, noFetch)).rejects.toThrow(RangeError);
      expect(await verifyConsistencyProof(1, invalid, root, root, [])).toBe(false);
      await expect(buildConsistencyProofFromTiles(1, invalid, noFetch)).rejects.toThrow(RangeError);
    }
    for (const invalid of [...invalidSizes, 2]) {
      expect(await verifyConsistencyProof(invalid, 1, root, root, [])).toBe(false);
      await expect(buildConsistencyProofFromTiles(invalid, 1, noFetch)).rejects.toThrow(RangeError);
    }
    for (const index of invalidSizes) {
      expect(() => tilePathFor(0, index)).toThrow(RangeError);
    }
  });
});

async function signedFixture() {
  // PKCS#8 Ed25519 header followed by a fixed, test-only 32-byte seed.
  const key = await crypto.subtle.importKey('pkcs8', Uint8Array.from([
    48, 46, 2, 1, 0, 48, 5, 6, 3, 43, 101, 112, 4, 34, 4, 32, ...new Uint8Array(32).fill(7),
  ]), 'Ed25519', true, ['sign']);
  const { x } = await crypto.subtle.exportKey('jwk', key);
  const publicKey = { kty: 'OKP', crv: 'Ed25519', x: x! } as const;
  const rootHash = await hashLeaf('entry');
  const input = { origin: 'example.test/log', treeSize: 1, rootHash, extensions: ['v1'] };
  const signed = await signCheckpoint(input, key, 'log', publicKey);
  return { signed, input, publicKey, key };
}

describe('C2SP signed checkpoint properties', () => {
  it('rejects every single-bit change in the key ID, signature and root', async () => {
    const { signed, input, publicKey } = await signedFixture();
    const verify = (note: string) => verifyCheckpoint(note, publicKey, input.origin);
    expect(await verify(signed.note)).toMatchObject({ valid: true, treeSize: 1, rootHash: input.rootHash });
    const payload = base64ToBytes(signed.signatureBase64);
    for (const field of [payload, input.rootHash]) {
      for (let bit = 0; bit < field.length * 8; bit++) {
        const note = signed.note.replace(bytesToBase64(field), bytesToBase64(flip(field, bit)));
        expect((await verify(note)).valid, `${field.length} bytes, bit ${bit}`).toBe(false);
      }
    }
  });

  it('requires a complete signature section even when one signature is valid', async () => {
    const { signed, publicKey } = await signedFixture();
    const { note, signatureBase64: sig } = signed;
    const line = `— log ${sig}\n`;
    const witness = `— other ${bytesToBase64(new Uint8Array(76))}\n`;
    for (const valid of [note + witness, note.replace(line, witness + line)]) {
      expect((await verifyCheckpoint(valid, publicKey)).valid).toBe(true);
    }
    const malformed = [
      '', signed.body, note.replace('\n\n', '\n'), note.replace('—', '-'),
      note.slice(0, -1), note + '\n', note + 'junk\n', note + line,
      note.replace(line, 'bad\n' + line), note + '— missing\n',
      note.replace(sig, sig.slice(0, -1)), note.replace(sig, ' ' + sig),
      note.replace(sig, sig.slice(0, 4) + '\t' + sig.slice(4)),
      note.replace(sig, sig.slice(4)), note.replace('v1', 'v2'),
    ];
    for (const [i, bad] of malformed.entries()) {
      expect(await verifyCheckpoint(bad, publicKey), `malformed note ${i}`).toEqual({ valid: false });
    }
  });

  it('rejects checkpoint object fields that disagree with the signed note', async () => {
    const { signed, publicKey, input } = await signedFixture();
    expect((await verifyCheckpoint(signed, publicKey)).valid).toBe(true);
    for (const change of [
      { treeSize: 2 ** 53 }, { origin: 'other' }, { body: signed.body + 'extra\n' },
      { rootHashBase64: bytesToBase64(flip(input.rootHash, 17)) }, { keyName: 'other' },
      { signatureBase64: bytesToBase64(flip(base64ToBytes(signed.signatureBase64), 100)) },
    ]) {
      expect(await verifyCheckpoint({ ...signed, ...change }, publicKey)).toEqual({ valid: false });
    }
  });

  it('validates the signed body independently of the signature', async () => {
    const { signed, publicKey, key, input } = await signedFixture();
    for (const size of invalidSizes) {
      expect(() => formatCheckpoint({ ...input, treeSize: size })).toThrow(RangeError);
    }
    // Sign malformed bodies directly so a signature mismatch cannot hide parser errors.
    const keyId = base64ToBytes(signed.signatureBase64).slice(0, 4);
    const badBodies = [
      ...['-1', '01', '1.0', '1e0', '0', String(2 ** 53)].map(s => signed.body.replace('\n1\n', `\n${s}\n`)),
      signed.body.replace(input.origin, ''), signed.body.replace('v1', 'a\rb'),
      signed.body.replace(signed.rootHashBase64, signed.rootHashBase64.slice(0, -1)),
      signed.body.replace(signed.rootHashBase64, bytesToBase64(input.rootHash.slice(1))),
    ];
    for (const [i, body] of badBodies.entries()) {
      const sig = await crypto.subtle.sign('Ed25519', key, new TextEncoder().encode(body));
      const payload = bytesToBase64(Uint8Array.from([...keyId, ...new Uint8Array(sig)]));
      expect(await verifyCheckpoint(`${body}\n— log ${payload}\n`, publicKey), `body ${i}`).toEqual({ valid: false });
    }
  });
});
