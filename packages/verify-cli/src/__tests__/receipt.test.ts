// SPDX-License-Identifier: Apache-2.0
import { describe, expect, it } from 'vitest';
import {
  buildInclusionProof,
  buildJwks,
  buildTileBytes,
  bytesToBase64,
  canonicalReceiptPayload,
  computeMerkleRoot,
  exportPublicJwk,
  generateEd25519KeyPair,
  generateReceiptId,
  hashLeaf,
  QuotaSourceSchema,
  sha256Hex,
  signCheckpoint,
  signReceipt,
  tilePathFor,
  type QuotaSource,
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

  it('fetches live C2SP checkpoint & tiles to verify a bare Gateway receipt carrying merkleIndex (BUG-HIGH-04)', async () => {
    const { keyPair, kid, jwks, payload, receipt } = await makeSignedReceiptFixture();

    const leaf0 = await hashLeaf('prior-leaf-0');
    const leaf1 = await hashLeaf(canonicalReceiptPayload(payload));
    const leaf2 = await hashLeaf('later-leaf-2');
    const leaf3 = await hashLeaf('grown-leaf-3');
    const leaf4 = await hashLeaf('grown-leaf-4');

    // Receipt was compacted when treeSize was 3, and live tree has since grown to 5!
    const rootAt3 = await computeMerkleRoot([leaf0, leaf1, leaf2]);
    const leaves5 = [leaf0, leaf1, leaf2, leaf3, leaf4];
    const rootAt5 = await computeMerkleRoot(leaves5);
    const checkpoint = await signCheckpoint(
      { origin: 'wireseal.dev/tlog/v1', treeSize: leaves5.length, rootHash: rootAt5 },
      keyPair.privateKey,
      kid,
    );
    const tile0Path = tilePathFor(0, 0, leaves5.length);
    const tile0Bytes = buildTileBytes(leaves5);

    const bareGatewayReceipt = {
      ...receipt,
      merkleIndex: 1,
      merkleRoot: bytesToBase64(rootAt3),
    };

    const mockFetch: FetchLike = async (input) => {
      const url = String(input);
      if (url.endsWith('/.well-known/wireseal-jwks.json')) {
        return new Response(JSON.stringify(jwks), { status: 200 });
      }
      if (url.endsWith(`/v1/receipts/${receipt.receiptId}`)) {
        return new Response(JSON.stringify(bareGatewayReceipt), { status: 200 });
      }
      if (url.endsWith('/v1/transparency/checkpoint')) {
        return new Response(checkpoint.note, {
          status: 200,
          headers: { 'Content-Type': 'text/plain; charset=utf-8' },
        });
      }
      if (url.endsWith(`/v1/transparency/${tile0Path}`)) {
        return new Response(tile0Bytes, {
          status: 200,
          headers: { 'Content-Type': 'application/octet-stream' },
        });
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
      merkle: {
        checked: boolean;
        inclusionValid: boolean;
        checkpointValid: boolean;
        index: number;
        treeSize: number;
      };
    };
    expect(parsed.ok).toBe(true);
    expect(parsed.signatureValid).toBe(true);
    expect(parsed.merkle.checked).toBe(true);
    expect(parsed.merkle.checkpointValid).toBe(true);
    expect(parsed.merkle.inclusionValid).toBe(true);
    expect(parsed.merkle.index).toBe(1);
    expect(parsed.merkle.treeSize).toBe(5);
  });

  it('fails closed (exit 1) when live C2SP tile bytes for a merklized receipt are tampered', async () => {
    const { keyPair, kid, jwks, payload, receipt } = await makeSignedReceiptFixture();

    const leaf0 = await hashLeaf('prior-leaf-0');
    const leaf1 = await hashLeaf(canonicalReceiptPayload(payload));
    const leaves = [leaf0, leaf1];
    const root = await computeMerkleRoot(leaves);
    const checkpoint = await signCheckpoint(
      { origin: 'wireseal.dev/tlog/v1', treeSize: leaves.length, rootHash: root },
      keyPair.privateKey,
      kid,
    );
    const tilePath = tilePathFor(0, 0, leaves.length);
    const tamperedTile = buildTileBytes(leaves);
    tamperedTile[0] = tamperedTile[0]! ^ 0xff;

    const mockFetch: FetchLike = async (input) => {
      const url = String(input);
      if (url.endsWith('/.well-known/wireseal-jwks.json')) {
        return new Response(JSON.stringify(jwks), { status: 200 });
      }
      if (url.endsWith(`/v1/receipts/${receipt.receiptId}`)) {
        return new Response(
          JSON.stringify({ ...receipt, merkleIndex: 1, merkleRoot: bytesToBase64(root) }),
          { status: 200 },
        );
      }
      if (url.endsWith('/v1/transparency/checkpoint')) {
        return new Response(checkpoint.note, { status: 200 });
      }
      if (url.endsWith(`/v1/transparency/${tilePath}`)) {
        return new Response(tamperedTile, { status: 200 });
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
      merkle: { checked: boolean; checkpointValid: boolean; inclusionValid: boolean };
    };
    expect(parsed.ok).toBe(false);
    expect(parsed.merkle.checked).toBe(true);
    expect(parsed.merkle.checkpointValid).toBe(true);
    expect(parsed.merkle.inclusionValid).toBe(false);
  });

  it('verifies OmniRoute alias, Claude-Haiku, and failover receipts without false model mismatch (BUG-CRITICAL-02)', async () => {
    const keyPair = await generateEd25519KeyPair(true);
    const kid = 'wireseal-key-v31';
    const jwks = buildJwks([await exportPublicJwk(keyPair.publicKey, kid)]);

    const cases: Array<Partial<WiresealReceiptPayload>> = [
      { modelRequested: 'wireseal/auto', modelServed: 'google/gemini-helium' },
      { modelRequested: 'wireseal/coding', modelServed: 'deepseek/deepseek-v4.1-flash-1214' },
      { modelRequested: 'claude-3-5-haiku-20241022', modelServed: 'qwen/qwen3.8-27b' },
      {
        modelRequested: 'z-ai/glm-5.3:free',
        modelServed: 'prime-intellect/intellect-4:free',
        failoverCount: 1,
      },
    ];

    for (const overrides of cases) {
      const receiptId = generateReceiptId();
      const receipt = await signReceipt(
        {
          version: '1',
          receiptId,
          issuedAt: '2026-12-21T12:00:00.000Z',
          keyId: kid,
          modelRequested: overrides.modelRequested!,
          modelServed: overrides.modelServed!,
          upstreamProvider: 'openrouter',
          upstreamRequestId: 'req-v31',
          proofTier: 'T1-Audited',
          quotaSource: 'oauth-openrouter',
          stream: false,
          requestSha256: await sha256Hex('req'),
          responseSha256: await sha256Hex('res'),
          promptTokens: 5,
          completionTokens: 5,
          ttftMs: 40,
          latencyMs: 90,
          ...(overrides.failoverCount !== undefined
            ? { failoverCount: overrides.failoverCount }
            : {}),
        },
        keyPair.privateKey,
      );

      const mockFetch: FetchLike = async (input) => {
        const url = String(input);
        if (url.endsWith('/.well-known/wireseal-jwks.json')) {
          return new Response(JSON.stringify(jwks), { status: 200 });
        }
        if (url.endsWith(`/v1/receipts/${receiptId}`)) {
          return new Response(JSON.stringify(receipt), { status: 200 });
        }
        return new Response('Not found', { status: 404 });
      };

      const { out, io } = captureCli();
      const exitCode = await runCli(
        ['receipt', receiptId, '--api', 'https://api.wireseal.dev', '--json'],
        { ...io, fetchFn: mockFetch, env: { NO_COLOR: '1' } },
      );
      expect(exitCode).toBe(0);
      const parsed = JSON.parse(out.join('\n')) as {
        ok: boolean;
        silentFallbackDetected: boolean;
      };
      expect(parsed.ok).toBe(true);
      expect(parsed.silentFallbackDetected).toBe(false);
    }
  });

  it('preserves 100% cryptographic & C2SP Merkle verification for historical oauth-pollinations and retired-provider receipts forever', async () => {
    const keyPair = await generateEd25519KeyPair(true);
    const kid = 'wireseal-prod-v1';
    const jwks = buildJwks([await exportPublicJwk(keyPair.publicKey, kid)]);

    const historicalPayloads: WiresealReceiptPayload[] = [
      {
        version: '1',
        receiptId: generateReceiptId(),
        issuedAt: '2026-12-20T18:00:00.000Z',
        keyId: kid,
        modelRequested: 'openai/gpt-6.2-astra',
        modelServed: 'openai/gpt-6.2-astra',
        upstreamProvider: 'pollinations-byop',
        upstreamRequestId: 'poll-hist-1',
        proofTier: 'T1-Audited',
        quotaSource: 'oauth-pollinations',
        stream: false,
        requestSha256: await sha256Hex('hist-poll-req'),
        responseSha256: await sha256Hex('hist-poll-res'),
        promptTokens: 16,
        completionTokens: 8,
        ttftMs: 55,
        latencyMs: 140,
      },
      {
        version: '1',
        receiptId: generateReceiptId(),
        issuedAt: '2026-12-20T18:05:00.000Z',
        keyId: kid,
        modelRequested: 'z-ai/glm-5.3:free',
        modelServed: 'z-ai/glm-5.3:free',
        upstreamProvider: 'sambanova',
        upstreamRequestId: 'samba-hist-1',
        proofTier: 'T1-Audited',
        quotaSource: 'byok',
        stream: false,
        requestSha256: await sha256Hex('hist-samba-req'),
        responseSha256: await sha256Hex('hist-samba-res'),
        promptTokens: 12,
        completionTokens: 6,
        ttftMs: 42,
        latencyMs: 110,
      },
    ];

    const signedReceipts = await Promise.all(
      historicalPayloads.map((p) => signReceipt(p, keyPair.privateKey)),
    );
    const leaves = await Promise.all(
      historicalPayloads.map((p) => hashLeaf(canonicalReceiptPayload(p))),
    );
    const root = await computeMerkleRoot(leaves);
    const checkpoint = await signCheckpoint(
      { origin: 'wireseal.dev/transparency/v1', treeSize: leaves.length, rootHash: root },
      keyPair.privateKey,
      kid,
    );

    for (let i = 0; i < signedReceipts.length; i++) {
      const receipt = signedReceipts[i]!;
      const proof = await buildInclusionProof(leaves, i);
      const mockFetch: FetchLike = async (input) => {
        const url = String(input);
        if (url.endsWith('/.well-known/wireseal-jwks.json')) {
          return new Response(JSON.stringify(jwks), { status: 200 });
        }
        if (url.endsWith(`/v1/receipts/${receipt.receiptId}`)) {
          return new Response(
            JSON.stringify({
              receipt: { ...receipt, merkleIndex: i, merkleRoot: bytesToBase64(root) },
              merkleProof: {
                index: i,
                treeSize: leaves.length,
                hashes: proof.map((h) => bytesToBase64(h)),
                leafHash: bytesToBase64(leaves[i]!),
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
      expect(exitCode).toBe(0);
      const parsed = JSON.parse(out.join('\n')) as {
        ok: boolean;
        signatureValid: boolean;
        silentFallbackDetected: boolean;
        merkle: { checked: boolean; inclusionValid: boolean; checkpointValid: boolean };
      };
      expect(parsed.ok).toBe(true);
      expect(parsed.signatureValid).toBe(true);
      expect(parsed.silentFallbackDetected).toBe(false);
      expect(parsed.merkle.checked).toBe(true);
      expect(parsed.merkle.inclusionValid).toBe(true);
      expect(parsed.merkle.checkpointValid).toBe(true);
    }
  });

  it('verifies signed receipts & C2SP Merkle inclusion proofs across all 11 V4.1 QuotaSource values and upstream-logs-no-train policy', async () => {
    const keyPair = await generateEd25519KeyPair(true);
    const kid = 'wireseal-v41-key';
    const jwks = buildJwks([await exportPublicJwk(keyPair.publicKey, kid)]);

    const allQuotaSources: readonly QuotaSource[] = QuotaSourceSchema.options;
    expect(allQuotaSources).toHaveLength(11);

    const payloads: WiresealReceiptPayload[] = await Promise.all(
      allQuotaSources.map(async (quotaSource, idx) => ({
        version: '1' as const,
        receiptId: generateReceiptId(),
        issuedAt: `2026-12-23T12:${String(idx).padStart(2, '0')}:00.000Z`,
        keyId: kid,
        modelRequested:
          quotaSource === 'zero-signup-cloud'
            ? 'qwen/qwen4-35b-a3b'
            : quotaSource === 'oauth-kado'
              ? 'deepseek/deepseek-v4.1-flash-1017'
              : 'openai/gpt-6.2-sol',
        modelServed:
          quotaSource === 'zero-signup-cloud'
            ? 'qwen/qwen4-35b-a3b'
            : quotaSource === 'oauth-kado'
              ? 'deepseek/deepseek-v4.1-flash-1017'
              : 'openai/gpt-6.2-sol',
        upstreamProvider:
          quotaSource === 'zero-signup-cloud'
            ? 'aihorde'
            : quotaSource === 'oauth-kado'
              ? 'kado'
              : 'coarena',
        upstreamRequestId: `v41-req-${idx}`,
        proofTier: 'T1-Audited' as const,
        quotaSource,
        stream: false,
        requestSha256: await sha256Hex(`v41-req-${quotaSource}`),
        responseSha256: await sha256Hex(`v41-res-${quotaSource}`),
        promptTokens: 12,
        completionTokens: 16,
        ttftMs: 45,
        latencyMs: 120,
        zdrEnforced: false,
        privacyPolicy:
          quotaSource === 'zero-signup-cloud' || quotaSource === 'oauth-kado'
            ? ('upstream-logs-no-train' as const)
            : ('upstream-trains' as const),
      })),
    );

    const signedReceipts = await Promise.all(
      payloads.map((p) => signReceipt(p, keyPair.privateKey)),
    );
    const leaves = await Promise.all(payloads.map((p) => hashLeaf(canonicalReceiptPayload(p))));
    const root = await computeMerkleRoot(leaves);
    const checkpoint = await signCheckpoint(
      { origin: 'wireseal.dev/transparency/v1', treeSize: leaves.length, rootHash: root },
      keyPair.privateKey,
      kid,
    );

    for (let i = 0; i < signedReceipts.length; i++) {
      const receipt = signedReceipts[i]!;
      const proof = await buildInclusionProof(leaves, i);
      const mockFetch: FetchLike = async (input) => {
        const url = String(input);
        if (url.endsWith('/.well-known/wireseal-jwks.json')) {
          return new Response(JSON.stringify(jwks), { status: 200 });
        }
        if (url.endsWith(`/v1/receipts/${receipt.receiptId}`)) {
          return new Response(
            JSON.stringify({
              receipt: { ...receipt, merkleIndex: i, merkleRoot: bytesToBase64(root) },
              merkleProof: {
                index: i,
                treeSize: leaves.length,
                hashes: proof.map((h) => bytesToBase64(h)),
                leafHash: bytesToBase64(leaves[i]!),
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
      expect(exitCode).toBe(0);
      const parsed = JSON.parse(out.join('\n')) as {
        ok: boolean;
        signatureValid: boolean;
        receipt: { quotaSource: string; privacyPolicy: string };
        merkle: { inclusionValid: boolean; checkpointValid: boolean };
      };
      expect(parsed.ok).toBe(true);
      expect(parsed.signatureValid).toBe(true);
      expect(parsed.receipt.quotaSource).toBe(allQuotaSources[i]);
      expect(parsed.merkle.inclusionValid).toBe(true);
      expect(parsed.merkle.checkpointValid).toBe(true);
    }
  });
});

describe('receipt verification rejects inconsistent evidence', () => {
  it.each(['invalid encoding', 'truncated', 'corrupt'])(
    'rejects a signature with %s',
    async (mode) => {
      const { jwks, receipt } = await makeSignedReceiptFixture();
      const sig = receipt.signature;
      const signature =
        mode === 'invalid encoding'
          ? '%%%'
          : mode === 'truncated'
            ? sig.slice(0, -4)
            : (sig.startsWith('A') ? 'B' : 'A') + sig.slice(1);
      const { out, io } = captureCli();
      const exit = await runCli(['receipt', receipt.receiptId, '--json'], {
        ...io,
        fetchFn: async (url) =>
          Response.json(String(url).endsWith('jwks.json') ? jwks : { ...receipt, signature }),
      });
      expect(exit).toBe(1);
      expect(JSON.parse(out.join(''))).toMatchObject({
        ok: false,
        signatureValid: false,
        errors: [expect.stringMatching(/signature/i)],
      });
    },
  );

  it.each([
    ['tree size', { treeSize: 3 }, 0],
    ['receipt index', {}, 1],
    ['out-of-range proof index', { index: 2 }, null],
    ['truncated path', { hashes: [] }, 0],
    [
      'extra sibling',
      { hashes: [bytesToBase64(new Uint8Array(32)), bytesToBase64(new Uint8Array(32))] },
      0,
    ],
    ['short hash', { hashes: ['AQID'] }, 0],
    ['invalid encoding', { hashes: ['!bad!'] }, 0],
  ] as const)(
    'rejects an incorrect %s even with valid signatures',
    async (_, patch, merkleIndex) => {
      const { keyPair, kid, jwks, payload, receipt } = await makeSignedReceiptFixture();
      const leaves = [await hashLeaf(canonicalReceiptPayload(payload)), await hashLeaf('other')];
      const rootHash = await computeMerkleRoot(leaves);
      const checkpoint = await signCheckpoint(
        { origin: 'wireseal.dev/transparency/v1', treeSize: leaves.length, rootHash },
        keyPair.privateKey,
        kid,
      );
      const merkleProof = {
        index: 0,
        treeSize: leaves.length,
        hashes: (await buildInclusionProof(leaves, 0)).map(bytesToBase64),
        ...patch,
      };
      const { out, io } = captureCli();
      const exit = await runCli(['receipt', receipt.receiptId, '--json'], {
        ...io,
        fetchFn: async (url) =>
          Response.json(
            String(url).endsWith('jwks.json')
              ? jwks
              : { receipt: { ...receipt, merkleIndex }, merkleProof, checkpoint: checkpoint.note },
          ),
      });
      expect(exit).toBe(1);
      expect(JSON.parse(out.join(''))).toMatchObject({
        ok: false,
        signatureValid: true,
        merkle: { checked: true, inclusionValid: false, checkpointValid: true },
        errors: expect.arrayContaining([expect.stringMatching(/Merkle/i)]),
      });
    },
  );
});
