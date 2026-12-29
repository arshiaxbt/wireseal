// SPDX-License-Identifier: AGPL-3.0-only
import { KV_PROVIDER_MANUAL_PAUSES_KEY } from '@wireseal/shared';
import { describe, expect, it } from 'vitest';
import { KV_CATALOG_LIVE_KEY, KV_PROVIDER_OUTAGES_KEY } from '../cron/compactor.js';
import { KV_MODELS_HEALTH_KEY } from '../probes/health-state.js';
import { CRON_COMPACT_BATCH, runScheduledTask } from '../scheduler.js';
import type { KVNamespaceLike, VerifierEnv } from '../types.js';
import {
  createTestD1ReceiptStore,
  createTestEd25519Fixture,
  makeMockResponse,
} from './test-helpers.js';

describe('Codex Audit #4 Verifier probe-budget & KV-read deduplication', () => {
  it('#12 & #13: honors PROBE_BATCH_SIZE and reads catalog/outages/health from KV only once per scheduled tick', async () => {
    const { store } = createTestD1ReceiptStore();
    const keyFixture = await createTestEd25519Fixture('wireseal-audit4-ver');
    const nowMs = Date.parse('2026-12-26T20:00:00.000Z');
    const nowIso = new Date(nowMs).toISOString();

    const getCounts = new Map<string, number>();
    const kvData = new Map<string, string>([
      [
        KV_CATALOG_LIVE_KEY,
        JSON.stringify({
          version: 2,
          syncedAt: nowIso,
          fetchedAtMs: nowMs,
          providers: {},
          quantization: {},
        }),
      ],
      [KV_PROVIDER_OUTAGES_KEY, JSON.stringify({ version: 1, providers: {} })],
      [
        KV_MODELS_HEALTH_KEY,
        JSON.stringify({ version: 1, updatedAt: nowIso, probesExecuted: 0, models: {} }),
      ],
    ]);

    const kv: KVNamespaceLike = {
      async get(key: string) {
        getCounts.set(key, (getCounts.get(key) ?? 0) + 1);
        return kvData.get(key) ?? null;
      },
      async put(key: string, value: string) {
        kvData.set(key, value);
      },
      async delete(key: string) {
        kvData.delete(key);
      },
    };

    const env: VerifierEnv = {
      ENVIRONMENT: 'production',
      RECEIPT_STORE_DRIVER: 'd1',
      GATEWAY_KV: kv,
      PROBE_BATCH_SIZE: '2',
      WIRESEAL_ED25519_KEY_ID: keyFixture.keyId,
      WIRESEAL_ED25519_PRIVATE_KEY: keyFixture.privateKeyPkcs8Base64,
    };

    const summary = await runScheduledTask({
      cron: CRON_COMPACT_BATCH,
      env,
      store,
      nowMs,
      fetchFn: async () => new Response('{}', { status: 404 }),
      invoker: {
        async invoke(req) {
          return makeMockResponse({ text: 'ok', modelServed: req.upstreamModelId });
        },
      },
    });

    expect(summary.probesExecuted).toBe(2);
    expect(getCounts.get(KV_CATALOG_LIVE_KEY)).toBe(1);
    expect(getCounts.get(KV_PROVIDER_OUTAGES_KEY)).toBe(1);
    expect(getCounts.get(KV_PROVIDER_MANUAL_PAUSES_KEY)).toBe(1);
    expect(getCounts.get(KV_MODELS_HEALTH_KEY)).toBe(1);
  });
});
