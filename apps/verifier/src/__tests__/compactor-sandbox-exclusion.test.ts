// SPDX-License-Identifier: AGPL-3.0-only
import { signReceipt } from '@wireseal/shared';
import { describe, expect, it } from 'vitest';
import { runBatchCompaction } from '../cron/compactor.js';
import {
  createInstrumentedKV,
  createTestD1ReceiptStore,
  createTestEd25519Fixture,
} from './test-helpers.js';

const NOW = Date.parse('2026-12-29T00:35:00Z');
const iso = (ms: number) => new Date(ms).toISOString();

describe('H-3 defense-in-depth: compactor excludes wireseal-sandbox receipts from production Merkle log', () => {
  it('skips wireseal-sandbox receipts while still compacting genuine production receipts', async () => {
    const { d1, store } = createTestD1ReceiptStore();
    const signingKeys = { ...(await createTestEd25519Fixture()), ephemeral: false };
    const env = { ENVIRONMENT: 'test', RECEIPTS_D1: d1, GATEWAY_KV: createInstrumentedKV() } as const;

    const sandboxReceipt = await signReceipt(
      {
        version: '1',
        receiptId: 'rcpt_sbx_0000000000000001',
        issuedAt: iso(NOW),
        keyId: signingKeys.keyId,
        modelRequested: 'wireseal/sandbox-echo',
        modelServed: 'wireseal/sandbox-echo',
        upstreamProvider: 'wireseal-sandbox',
        upstreamRequestId: 'sbx_1',
        proofTier: 'T1-Audited',
        quotaSource: 'zero-signup-cloud',
        stream: false,
        requestSha256: 'a'.repeat(64),
        responseSha256: 'b'.repeat(64),
        promptTokens: 5,
        completionTokens: 10,
        ttftMs: 1,
        latencyMs: 2,
      },
      signingKeys.privateKey,
    );

    const realReceipt = await signReceipt(
      {
        version: '1',
        receiptId: 'rcpt_real_000000000000001',
        issuedAt: iso(NOW),
        keyId: signingKeys.keyId,
        modelRequested: 'z-ai/glm-5.3:free',
        modelServed: 'z-ai/glm-5.3:free',
        upstreamProvider: 'openrouter',
        upstreamRequestId: 'or_1',
        proofTier: 'T1-Audited',
        quotaSource: 'byok',
        stream: false,
        requestSha256: 'c'.repeat(64),
        responseSha256: 'd'.repeat(64),
        promptTokens: 20,
        completionTokens: 40,
        ttftMs: 80,
        latencyMs: 220,
      },
      signingKeys.privateKey,
    );

    await store.putReceipt(sandboxReceipt);
    await store.putReceipt(realReceipt);

    const summary = await runBatchCompaction({
      env,
      store,
      signingKeys,
      nowMs: NOW,
    });

    expect(summary.receiptsCompacted).toBe(1);
    expect(summary.treeSize).toBe(1);

    const storedReal = await store.getReceipt(realReceipt.receiptId);
    const storedSandbox = await store.getReceipt(sandboxReceipt.receiptId);
    expect(storedReal?.merkleIndex).toBe(0);
    expect(storedSandbox?.merkleIndex).toBeUndefined();
  });

  it('publishes genesis treeSize=0 checkpoint when only wireseal-sandbox receipts are present', async () => {
    const { d1, store } = createTestD1ReceiptStore();
    const signingKeys = { ...(await createTestEd25519Fixture()), ephemeral: false };
    const env = { ENVIRONMENT: 'test', RECEIPTS_D1: d1, GATEWAY_KV: createInstrumentedKV() } as const;

    const sandboxReceipt = await signReceipt(
      {
        version: '1',
        receiptId: 'rcpt_sbx_only_00000000001',
        issuedAt: iso(NOW),
        keyId: signingKeys.keyId,
        modelRequested: 'wireseal/sandbox-echo',
        modelServed: 'wireseal/sandbox-echo',
        upstreamProvider: 'wireseal-sandbox',
        upstreamRequestId: 'sbx_only_1',
        proofTier: 'T1-Audited',
        quotaSource: 'zero-signup-cloud',
        stream: false,
        requestSha256: 'e'.repeat(64),
        responseSha256: 'f'.repeat(64),
        promptTokens: 5,
        completionTokens: 10,
        ttftMs: 1,
        latencyMs: 2,
      },
      signingKeys.privateKey,
    );
    await store.putReceipt(sandboxReceipt);

    const summary = await runBatchCompaction({
      env,
      store,
      signingKeys,
      nowMs: NOW,
    });

    expect(summary.receiptsCompacted).toBe(0);
    expect(summary.treeSize).toBe(0);
    expect(summary.checkpoint?.treeSize).toBe(0);
  });
});
