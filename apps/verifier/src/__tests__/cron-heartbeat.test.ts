// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vitest';
import { VerifierEntrypoint } from '../index.js';
import { sendVerifierHeartbeat } from '../lib/heartbeat.js';
import { CRON_COMPACT_BATCH, CRON_PRUNE_RECEIPTS } from '../scheduler.js';
import type { VerifierEnv } from '../types.js';
import {
  createInstrumentedKV,
  createTestD1ReceiptStore,
  createTestEd25519Fixture,
} from './test-helpers.js';

function createMockCtx() {
  const waitUntilPromises: Promise<unknown>[] = [];
  const ctx = {
    waitUntil(p: Promise<unknown>) {
      waitUntilPromises.push(p);
    },
    passThroughOnException() {
      // no-op
    },
  } as unknown as ExecutionContext;
  return {
    ctx,
    flush: async () => {
      await Promise.all(waitUntilPromises.splice(0, waitUntilPromises.length));
    },
  };
}

describe('Better Stack Verifier Cron Heartbeat', () => {
  it('fires a best-effort GET heartbeat with redirect: manual after successful 15-minute C2SP compaction', async () => {
    const heartbeatUrl = 'https://uptime.betterstack.com/api/v1/heartbeat/wireseal-test-token';
    const heartbeatCalls: Array<{
      url: string;
      method?: string;
      redirect?: string;
      hasSignal: boolean;
    }> = [];

    const mockFetch = async (input: string | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === heartbeatUrl) {
        heartbeatCalls.push({
          url,
          method: init?.method,
          redirect: init?.redirect,
          hasSignal: init?.signal instanceof AbortSignal,
        });
        return new Response('ok', { status: 200 });
      }
      return new Response(JSON.stringify({ data: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    };

    const { store } = createTestD1ReceiptStore();
    const kv = createInstrumentedKV();
    const keyFixture = await createTestEd25519Fixture('wireseal-hb-test');
    const { ctx, flush } = createMockCtx();

    const env: VerifierEnv = {
      ENVIRONMENT: 'production',
      GATEWAY_KV: kv,
      PROBE_BATCH_SIZE: '0',
      WIRESEAL_ED25519_PRIVATE_KEY: keyFixture.privateKeyPkcs8Base64,
      WIRESEAL_ED25519_KEY_ID: keyFixture.keyId,
      VERIFIER_HEARTBEAT_URL: heartbeatUrl,
    };

    const entry = new VerifierEntrypoint(ctx, env);
    entry.configureDependenciesForTest({ store, fetchFn: mockFetch });

    await entry.scheduled({
      cron: CRON_COMPACT_BATCH,
      scheduledTime: Date.now(),
      noRetry: () => undefined,
    });
    await flush();

    expect(heartbeatCalls).toHaveLength(1);
    expect(heartbeatCalls[0]).toEqual({
      url: heartbeatUrl,
      method: 'GET',
      redirect: 'manual',
      hasSignal: true,
    });
  });

  it('skips heartbeat when 15-minute scheduled compaction fails', async () => {
    const heartbeatUrl = 'https://uptime.betterstack.com/api/v1/heartbeat/should-not-fire';
    const heartbeatCalls: string[] = [];

    const mockFetch = async (input: string | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      if (url === heartbeatUrl) {
        heartbeatCalls.push(url);
      }
      return new Response('ok', { status: 200 });
    };

    const { store: failingStore } = createTestD1ReceiptStore();
    failingStore.listUnmerklizedReceipts = async () => {
      throw new Error('Simulated D1 compaction failure');
    };
    const { ctx, flush } = createMockCtx();

    const entry = new VerifierEntrypoint(ctx, {
      ENVIRONMENT: 'production',
      VERIFIER_HEARTBEAT_URL: heartbeatUrl,
    });
    entry.configureDependenciesForTest({ store: failingStore, fetchFn: mockFetch });

    await expect(
      entry.scheduled({
        cron: CRON_COMPACT_BATCH,
        scheduledTime: Date.now(),
        noRetry: () => undefined,
      }),
    ).rejects.toThrow('Verifier scheduled task failed (Error)');
    await flush();

    expect(heartbeatCalls).toHaveLength(0);
  });

  it('skips heartbeat when VERIFIER_HEARTBEAT_URL is unset or on daily prune-receipts cron', async () => {
    const heartbeatUrl = 'https://uptime.betterstack.com/api/v1/heartbeat/unused';
    const heartbeatCalls: string[] = [];

    const mockFetch = async (input: string | URL) => {
      const url = typeof input === 'string' ? input : input.toString();
      const host = new URL(url).hostname.toLowerCase();
      if (host === 'betterstack.com' || host.endsWith('.betterstack.com')) {
        heartbeatCalls.push(url);
      }
      return new Response(JSON.stringify({ data: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    };

    const { store } = createTestD1ReceiptStore();
    const kv = createInstrumentedKV();
    const keyFixture = await createTestEd25519Fixture('wireseal-hb-unset');
    const { ctx, flush } = createMockCtx();

    // 1. Unset VERIFIER_HEARTBEAT_URL
    const entryUnset = new VerifierEntrypoint(ctx, {
      ENVIRONMENT: 'production',
      GATEWAY_KV: kv,
      WIRESEAL_ED25519_PRIVATE_KEY: keyFixture.privateKeyPkcs8Base64,
      WIRESEAL_ED25519_KEY_ID: keyFixture.keyId,
    });
    entryUnset.configureDependenciesForTest({ store, fetchFn: mockFetch });
    await entryUnset.scheduled({
      cron: CRON_COMPACT_BATCH,
      scheduledTime: Date.now(),
      noRetry: () => undefined,
    });
    await flush();
    expect(heartbeatCalls).toHaveLength(0);

    // 2. Daily prune-receipts cron does not ping the 15-minute compactor heartbeat
    const entryPrune = new VerifierEntrypoint(ctx, {
      ENVIRONMENT: 'production',
      VERIFIER_HEARTBEAT_URL: heartbeatUrl,
    });
    entryPrune.configureDependenciesForTest({ store, fetchFn: mockFetch });
    await entryPrune.scheduled({
      cron: CRON_PRUNE_RECEIPTS,
      scheduledTime: Date.now(),
      noRetry: () => undefined,
    });
    await flush();
    expect(heartbeatCalls).toHaveLength(0);
  });

  it('never throws or fails the cron when the heartbeat endpoint errors, redirects, or times out', async () => {
    const heartbeatUrl = 'https://uptime.betterstack.com/api/v1/heartbeat/flaky';

    expect(await sendVerifierHeartbeat(undefined)).toBe(false);
    expect(await sendVerifierHeartbeat('   ')).toBe(false);
    expect(await sendVerifierHeartbeat('ftp://invalid.example.com')).toBe(false);

    const status503 = await sendVerifierHeartbeat(
      heartbeatUrl,
      async () => new Response('down', { status: 503 }),
    );
    expect(status503).toBe(false);

    const status302 = await sendVerifierHeartbeat(
      heartbeatUrl,
      async () => new Response(null, { status: 302, headers: { Location: 'https://evil.test' } }),
    );
    expect(status302).toBe(false);

    const networkError = await sendVerifierHeartbeat(heartbeatUrl, async () => {
      throw new Error('ECONNRESET');
    });
    expect(networkError).toBe(false);

    const timedOut = await sendVerifierHeartbeat(
      heartbeatUrl,
      async (_url, init) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () =>
            reject(new DOMException('Aborted', 'AbortError')),
          );
        }),
      15,
    );
    expect(timedOut).toBe(false);
  });
});
