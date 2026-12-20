import { describe, expect, it } from 'vitest';
import {
  buildInclusionProof,
  buildJwks,
  bytesToBase64,
  canonicalReceiptPayload,
  computeMerkleRoot,
  exportPublicJwk,
  generateEd25519KeyPair,
  generateReceiptId,
  hashLeaf,
  sha256Hex,
  signCheckpoint,
  signReceipt,
  type WiresealReceiptPayload,
} from '@wireseal/shared';
import { runCli } from '../cli.js';
import type { FetchLike } from '../lib/http.js';

async function makeSignedReceiptFixture() {
  const keyPair = await generateEd25519KeyPair(true);
  const kid = 'wireseal-key-2026-01';
  const jwk = await exportPublicJwk(keyPair.publicKey, kid);
  const jwks = buildJwks([jwk]);

  const payload: WiresealReceiptPayload = {
    version: '1',
    receiptId: generateReceiptId(),
    issuedAt: '2026-12-20T22:00:00.000Z',
    keyId: kid,
    modelRequested: 'openai/gpt-oss-120b',
    modelServed: 'openai/gpt-oss-120b',
    upstreamProvider: 'cloudflare-workers-ai',
    upstreamRequestId: 'cf-req-12345',
    proofTier: 'T1-Audited',
    quotaSource: 'sandbox',
    stream: false,
    requestSha256: await sha256Hex('{"model":"openai/gpt-oss-120b"}'),
    responseSha256: await sha256Hex('{"choices":[{"message":{"content":"42"}}]}'),
    promptTokens: 12,
    completionTokens: 4,
    ttftMs: 85,
    latencyMs: 140,
  };

  const receipt = await signReceipt(payload, keyPair.privateKey);
  return { keyPair, kid, jwks, payload, receipt };
}

function captureCli() {
  const out: string[] = [];
  const err: string[] = [];
  return {
    out,
    err,
    io: {
      stdout: (text: string) => out.push(text),
      stderr: (text: string) => err.push(text),
    },
  };
}

describe('wireseal-verify receipt', () => {
  it('passes (exit 0) for a valid signed receipt with valid C2SP Merkle inclusion proof and checkpoint', async () => {
    const { keyPair, kid, jwks, payload, receipt } = await makeSignedReceiptFixture();

    const leaf0 = await hashLeaf('prior-entry-0');
    const leaf1 = await hashLeaf(canonicalReceiptPayload(payload));
    const leaf2 = await hashLeaf('later-entry-2');
    const leaves = [leaf0, leaf1, leaf2];
    const root = await computeMerkleRoot(leaves);
    const proof = await buildInclusionProof(leaves, 1);
    const checkpoint = await signCheckpoint(
      { origin: 'wireseal.dev/transparency/v1', treeSize: leaves.length, rootHash: root },
      keyPair.privateKey,
      kid,
    );

    const mockFetch: FetchLike = async (input) => {
      const url = String(input);
      if (url.endsWith('/.well-known/wireseal-jwks.json')) {
        return new Response(JSON.stringify(jwks), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.endsWith(`/v1/receipts/${receipt.receiptId}`)) {
        return new Response(
          JSON.stringify({
            receipt: {
              ...receipt,
              merkleIndex: 1,
              merkleRoot: bytesToBase64(root),
            },
            merkleProof: {
              index: 1,
              treeSize: leaves.length,
              hashes: proof.map((h) => bytesToBase64(h)),
              leafHash: bytesToBase64(leaf1),
            },
            checkpoint: checkpoint.note,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response('Not found', { status: 404 });
    };

    const { out, io } = captureCli();
    const exitCode = await runCli(
      ['receipt', receipt.receiptId, '--api', 'https://api.wireseal.dev', '--json'],
      { ...io, fetchFn: mockFetch, env: { NO_COLOR: '1' } },
    );

    expect(exitCode).toBe(0);
    const parsed = JSON.parse(out.join('\n')) as {
      ok: boolean;
      signatureValid: boolean;
      merkle: { checked: boolean; inclusionValid: boolean; checkpointValid: boolean };
    };
    expect(parsed.ok).toBe(true);
    expect(parsed.signatureValid).toBe(true);
    expect(parsed.merkle.checked).toBe(true);
    expect(parsed.merkle.inclusionValid).toBe(true);
    expect(parsed.merkle.checkpointValid).toBe(true);
  });

  it('respects NO_COLOR in human-readable terminal output', async () => {
    const { jwks, receipt } = await makeSignedReceiptFixture();
    const mockFetch: FetchLike = async (input) => {
      const url = String(input);
      if (url.endsWith('/.well-known/wireseal-jwks.json')) {
        return new Response(JSON.stringify(jwks), { status: 200 });
      }
      if (url.endsWith(`/v1/receipts/${receipt.receiptId}`)) {
        return new Response(JSON.stringify(receipt), { status: 200 });
      }
      return new Response('Not found', { status: 404 });
    };

    const { out, io } = captureCli();
    const exitCode = await runCli(
      ['receipt', receipt.receiptId, '--api', 'https://api.wireseal.dev'],
      { ...io, fetchFn: mockFetch, env: { NO_COLOR: '1' } },
    );

    expect(exitCode).toBe(0);
    const text = out.join('\n');
    expect(text).toContain('[VERIFIED]');
    expect(text).not.toMatch(/\x1b\[/);
  });

  it('fails (exit 1) when Ed25519 signature or receipt payload is tampered', async () => {
    const { jwks, receipt } = await makeSignedReceiptFixture();
    const tamperedReceipt = {
      ...receipt,
      modelServed: 'cheap/spoofed-model-7b',
    };

    const mockFetch: FetchLike = async (input) => {
      const url = String(input);
      if (url.endsWith('/.well-known/wireseal-jwks.json')) {
        return new Response(JSON.stringify(jwks), { status: 200 });
      }
      if (url.endsWith(`/v1/receipts/${receipt.receiptId}`)) {
        return new Response(JSON.stringify(tamperedReceipt), { status: 200 });
      }
      return new Response('Not found', { status: 404 });
    };

    const { out, io } = captureCli();
    const exitCode = await runCli(
      ['receipt', receipt.receiptId, '--api', 'https://api.wireseal.dev', '--json'],
      { ...io, fetchFn: mockFetch, env: { NO_COLOR: '1' } },
    );

    expect(exitCode).toBe(1);
    const parsed = JSON.parse(out.join('\n')) as {
      ok: boolean;
      signatureValid: boolean;
      errors: string[];
    };
    expect(parsed.ok).toBe(false);
    expect(parsed.signatureValid).toBe(false);
    expect(parsed.errors.some((e) => e.toLowerCase().includes('signature'))).toBe(true);
  });

  it('fails (exit 1) when C2SP Merkle inclusion proof is tampered', async () => {
    const { keyPair, kid, jwks, payload, receipt } = await makeSignedReceiptFixture();

    const leaf0 = await hashLeaf('entry-0');
    const leaf1 = await hashLeaf(canonicalReceiptPayload(payload));
    const leaf2 = await hashLeaf('entry-2');
    const leaves = [leaf0, leaf1, leaf2];
    const root = await computeMerkleRoot(leaves);
    const proof = await buildInclusionProof(leaves, 1);
    const checkpoint = await signCheckpoint(
      { origin: 'wireseal.dev/transparency/v1', treeSize: leaves.length, rootHash: root },
      keyPair.privateKey,
      kid,
    );

    // Flip a byte in the first sibling hash of the inclusion proof
    const tamperedSibling = new Uint8Array(proof[0]!);
    tamperedSibling[0] = tamperedSibling[0]! ^ 0xff;
    const tamperedProof = [tamperedSibling, ...proof.slice(1)];

    const mockFetch: FetchLike = async (input) => {
      const url = String(input);
      if (url.endsWith('/.well-known/wireseal-jwks.json')) {
        return new Response(JSON.stringify(jwks), { status: 200 });
      }
      if (url.endsWith(`/v1/receipts/${receipt.receiptId}`)) {
        return new Response(
          JSON.stringify({
            receipt,
            merkleProof: {
              index: 1,
              treeSize: leaves.length,
              hashes: tamperedProof.map((h) => bytesToBase64(h)),
              leafHash: bytesToBase64(leaf1),
            },
            checkpoint: checkpoint.note,
          }),
          { status: 200 },
        );
      }
      return new Response('Not found', { status: 404 });
    };

    const { out, io } = captureCli();
    const exitCode = await runCli(
      ['receipt', receipt.receiptId, '--api', 'https://api.wireseal.dev', '--json'],
      { ...io, fetchFn: mockFetch, env: { NO_COLOR: '1' } },
    );

    expect(exitCode).toBe(1);
    const parsed = JSON.parse(out.join('\n')) as {
      ok: boolean;
      signatureValid: boolean;
      merkle: { inclusionValid: boolean; checkpointValid: boolean };
    };
    expect(parsed.ok).toBe(false);
    expect(parsed.signatureValid).toBe(true);
    expect(parsed.merkle.checkpointValid).toBe(true);
    expect(parsed.merkle.inclusionValid).toBe(false);
  });

  it('fails (exit 1) when merkleProof.leafHash belongs to a different logged entry (leaf substitution attack)', async () => {
    const { keyPair, kid, jwks, receipt } = await makeSignedReceiptFixture();

    const leaf0 = await hashLeaf('different-logged-entry-0');
    const leaf1 = await hashLeaf('attacker-substituted-leaf-1');
    const leaves = [leaf0, leaf1];
    const root = await computeMerkleRoot(leaves);
    // Valid inclusion proof for leaf1 — which is NOT this receipt!
    const proof = await buildInclusionProof(leaves, 1);
    const checkpoint = await signCheckpoint(
      { origin: 'wireseal.dev/transparency/v1', treeSize: leaves.length, rootHash: root },
      keyPair.privateKey,
      kid,
    );

    const mockFetch: FetchLike = async (input) => {
      const url = String(input);
      if (url.endsWith('/.well-known/wireseal-jwks.json')) {
        return new Response(JSON.stringify(jwks), { status: 200 });
      }
      if (url.endsWith(`/v1/receipts/${receipt.receiptId}`)) {
        return new Response(
          JSON.stringify({
            receipt,
            merkleProof: {
              index: 1,
              treeSize: leaves.length,
              hashes: proof.map((h) => bytesToBase64(h)),
              leafHash: bytesToBase64(leaf1),
            },
            checkpoint: checkpoint.note,
          }),
          { status: 200 },
        );
      }
      return new Response('Not found', { status: 404 });
    };

    const { out, io } = captureCli();
    const exitCode = await runCli(
      ['receipt', receipt.receiptId, '--api', 'https://api.wireseal.dev', '--json'],
      { ...io, fetchFn: mockFetch, env: { NO_COLOR: '1' } },
    );

    expect(exitCode).toBe(1);
    const parsed = JSON.parse(out.join('\n')) as {
      ok: boolean;
      merkle: { inclusionValid: boolean };
      errors: string[];
    };
    expect(parsed.ok).toBe(false);
    expect(parsed.merkle.inclusionValid).toBe(false);
    expect(parsed.errors.some((e) => e.toLowerCase().includes('leafhash'))).toBe(true);
  });

  it('fails closed (exit 1) when merkleProof has only an unsigned rootHash and no signed checkpoint is available', async () => {
    const { jwks, payload, receipt } = await makeSignedReceiptFixture();

    const leaf0 = await hashLeaf(canonicalReceiptPayload(payload));
    const leaf1 = await hashLeaf('entry-1');
    const leaves = [leaf0, leaf1];
    const root = await computeMerkleRoot(leaves);
    const proof = await buildInclusionProof(leaves, 0);

    const mockFetch: FetchLike = async (input) => {
      const url = String(input);
      if (url.endsWith('/.well-known/wireseal-jwks.json')) {
        return new Response(JSON.stringify(jwks), { status: 200 });
      }
      if (url.endsWith(`/v1/receipts/${receipt.receiptId}`)) {
        return new Response(
          JSON.stringify({
            receipt,
            merkleProof: {
              index: 0,
              treeSize: leaves.length,
              hashes: proof.map((h) => bytesToBase64(h)),
              rootHash: bytesToBase64(root),
            },
          }),
          { status: 200 },
        );
      }
      // /v1/transparency/checkpoint returns 404 -> no signed checkpoint available
      return new Response('Not found', { status: 404 });
    };

    const { out, io } = captureCli();
    const exitCode = await runCli(
      ['receipt', receipt.receiptId, '--api', 'https://api.wireseal.dev', '--json'],
      { ...io, fetchFn: mockFetch, env: { NO_COLOR: '1' } },
    );

    expect(exitCode).toBe(1);
    const parsed = JSON.parse(out.join('\n')) as {
      ok: boolean;
      merkle: { inclusionValid: boolean; checkpointValid: boolean };
      errors: string[];
    };
    expect(parsed.ok).toBe(false);
    expect(parsed.merkle.checkpointValid).toBe(false);
    expect(parsed.merkle.inclusionValid).toBe(false);
    expect(parsed.errors.some((e) => e.toLowerCase().includes('checkpoint'))).toBe(true);
  });
});
