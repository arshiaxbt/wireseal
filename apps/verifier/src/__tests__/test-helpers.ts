import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import {
  D1ReceiptStore,
  type D1DatabaseLike,
  type D1PreparedStatementLike,
  type D1ResultLike,
  type modelProbeRuns,
  type modelQuarantineEvents,
} from '@wireseal/db';
import {
  exportPrivatePkcs8Base64,
  generateEd25519KeyPair,
  type Ed25519PublicJwk,
  exportPublicJwk,
} from '@wireseal/shared';
import type { TelemetryDbWriter } from '../merkle-publisher.js';
import type { KVNamespaceLike, UpstreamCompletionResponse } from '../types.js';

const D1_SCHEMA_SQL = readFileSync(
  resolve(import.meta.dirname, '../../../../packages/db/src/d1-receipt-schema.sql'),
  'utf8',
);

/**
 * Real SQLite-backed Cloudflare D1 binding executing packages/db/src/d1-receipt-schema.sql.
 */
export function createSqliteBackedD1(): D1DatabaseLike {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(D1_SCHEMA_SQL);

  function makePrepared(query: string, params: unknown[] = []): D1PreparedStatementLike {
    const sqlParams = (): SQLInputValue[] => params as SQLInputValue[];
    return {
      bind(...values: unknown[]) {
        return makePrepared(query, values);
      },
      async first<T = Record<string, unknown>>(colName?: string): Promise<T | null> {
        const stmt = sqlite.prepare(query);
        const row = stmt.get(...sqlParams()) as Record<string, unknown> | undefined;
        if (!row) return null;
        if (colName !== undefined) {
          return (row[colName] ?? null) as T | null;
        }
        return row as T;
      },
      async run<T = Record<string, unknown>>(): Promise<D1ResultLike<T>> {
        const stmt = sqlite.prepare(query);
        const info = stmt.run(...sqlParams());
        return {
          success: true,
          meta: {
            changes: Number(info.changes),
            rows_written: Number(info.changes),
          },
        };
      },
      async all<T = Record<string, unknown>>(): Promise<D1ResultLike<T>> {
        const stmt = sqlite.prepare(query);
        const rows = stmt.all(...sqlParams()) as T[];
        return { success: true, results: rows };
      },
    };
  }

  return {
    prepare(query: string) {
      return makePrepared(query);
    },
  };
}

export function createTestD1ReceiptStore(): {
  readonly d1: D1DatabaseLike;
  readonly store: D1ReceiptStore;
} {
  const d1 = createSqliteBackedD1();
  return { d1, store: new D1ReceiptStore(d1) };
}

export interface InstrumentedKV extends KVNamespaceLike {
  readonly store: Map<string, string>;
  readonly putCounts: Map<string, number>;
  totalPuts(): number;
}

export function createInstrumentedKV(): InstrumentedKV {
  const store = new Map<string, string>();
  const putCounts = new Map<string, number>();

  return {
    store,
    putCounts,
    totalPuts() {
      let sum = 0;
      for (const count of putCounts.values()) sum += count;
      return sum;
    },
    async get(key: string) {
      return store.get(key) ?? null;
    },
    async put(key: string, value: string) {
      store.set(key, value);
      putCounts.set(key, (putCounts.get(key) ?? 0) + 1);
    },
    async delete(key: string) {
      store.delete(key);
    },
  };
}

export interface MockTelemetryDb extends TelemetryDbWriter {
  readonly probeRuns: Array<typeof modelProbeRuns.$inferInsert>;
  readonly quarantineEvents: Array<typeof modelQuarantineEvents.$inferInsert>;
}

export function createMockTelemetryDb(): MockTelemetryDb {
  const probeRuns: Array<typeof modelProbeRuns.$inferInsert> = [];
  const quarantineEvents: Array<typeof modelQuarantineEvents.$inferInsert> = [];
  return {
    probeRuns,
    quarantineEvents,
    async insertProbeRun(row) {
      probeRuns.push(row);
    },
    async insertQuarantineEvent(row) {
      quarantineEvents.push(row);
    },
  };
}

export async function createTestEd25519Fixture(keyId = 'wireseal-ed25519-test'): Promise<{
  readonly keyId: string;
  readonly privateKeyPkcs8Base64: string;
  readonly privateKey: CryptoKey;
  readonly publicKey: CryptoKey;
  readonly publicJwk: Ed25519PublicJwk;
}> {
  const keyPair = await generateEd25519KeyPair(true);
  const [privateKeyPkcs8Base64, publicJwk] = await Promise.all([
    exportPrivatePkcs8Base64(keyPair.privateKey),
    exportPublicJwk(keyPair.publicKey, keyId),
  ]);
  return {
    keyId,
    privateKeyPkcs8Base64,
    privateKey: keyPair.privateKey,
    publicKey: keyPair.publicKey,
    publicJwk,
  };
}

export function makeMockResponse(
  overrides: Partial<UpstreamCompletionResponse> = {},
): UpstreamCompletionResponse {
  const text = overrides.text ?? 'ok';
  return {
    text,
    modelServed: overrides.modelServed ?? 'prime-intellect/intellect-4:free',
    finishReason: overrides.finishReason ?? 'stop',
    upstreamRequestId: overrides.upstreamRequestId ?? 'req_mock_123',
    toolCalls: overrides.toolCalls ?? [],
    logprobs: overrides.logprobs ?? null,
    promptTokens: overrides.promptTokens ?? 24,
    completionTokens: overrides.completionTokens ?? 12,
    ttftMs: overrides.ttftMs ?? 45,
    latencyMs: overrides.latencyMs ?? 120,
    rawRequestBody: overrides.rawRequestBody ?? '{"mock":"request"}',
    rawResponseBody: overrides.rawResponseBody ?? JSON.stringify({ text }),
  };
}

export function createMockExecutionContext(): ExecutionContext {
  const pending: Promise<unknown>[] = [];
  return {
    waitUntil(promise: Promise<unknown>) {
      pending.push(promise);
    },
    passThroughOnException() {},
    props: {},
  } as unknown as ExecutionContext;
}
