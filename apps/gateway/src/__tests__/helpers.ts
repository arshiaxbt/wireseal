// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import type { D1DatabaseLike, D1PreparedStatementLike, D1ResultLike } from '@wireseal/db';
import {
  exportPrivatePkcs8Base64,
  generateEd25519KeyPair,
  sha256Hex,
} from '@wireseal/shared';
import type {
  AnalyticsEngineDataPoint,
  AnalyticsEngineDatasetLike,
  EdgeCacheLike,
  GatewayBindings,
  KVNamespaceLike,
} from '../env.js';
import type { CachedApiKeyRecord } from '../lib/auth.js';
import type { SqlStorageLike } from '../lib/quota-do.js';

export class MockKVNamespace implements KVNamespaceLike {
  private readonly store = new Map<string, string>();
  public getCount = 0;
  public putCount = 0;
  public deleteCount = 0;

  async get(key: string, options?: 'text' | { type: 'text' }): Promise<string | null>;
  async get<T = unknown>(key: string, options: 'json' | { type: 'json' }): Promise<T | null>;
  async get(
    key: string,
    options?: 'text' | 'json' | { type: 'text' | 'json' },
  ): Promise<unknown> {
    this.getCount++;
    const raw = this.store.get(key);
    if (raw === undefined) return null;
    const mode = typeof options === 'string' ? options : options?.type ?? 'text';
    if (mode === 'json') {
      return JSON.parse(raw) as unknown;
    }
    return raw;
  }

  async put(key: string, value: string): Promise<void> {
    this.putCount++;
    this.store.set(key, value);
  }

  async delete(key: string): Promise<void> {
    this.deleteCount++;
    this.store.delete(key);
  }

  seed(key: string, value: unknown): void {
    this.store.set(key, typeof value === 'string' ? value : JSON.stringify(value));
  }
}

export async function seedApiKeyInKv(
  kv: MockKVNamespace,
  rawKey: string,
  overrides: Partial<CachedApiKeyRecord> = {},
): Promise<CachedApiKeyRecord> {
  const hash = await sha256Hex(rawKey);
  const record: CachedApiKeyRecord = {
    id: overrides.id ?? 'key_test_1',
    userId: overrides.userId ?? 'user_test_1',
    enabled: overrides.enabled ?? true,
    revokedAt: overrides.revokedAt ?? null,
    expiresAt: overrides.expiresAt ?? null,
    rateLimitMax: overrides.rateLimitMax ?? null,
    ...(overrides.rateLimitRpd !== undefined ? { rateLimitRpd: overrides.rateLimitRpd } : {}),
    ...(overrides.rateLimitTpd !== undefined ? { rateLimitTpd: overrides.rateLimitTpd } : {}),
    zdrOnly: overrides.zdrOnly ?? false,
    ...(overrides.scopePreset !== undefined ? { scopePreset: overrides.scopePreset } : {}),
    ...(overrides.allowedModels !== undefined ? { allowedModels: overrides.allowedModels } : {}),
    ...(overrides.redactSecrets !== undefined ? { redactSecrets: overrides.redactSecrets } : {}),
    ...(overrides.compactContext !== undefined ? { compactContext: overrides.compactContext } : {}),
    ...(overrides.cacheEnabled !== undefined ? { cacheEnabled: overrides.cacheEnabled } : {}),
  };
  kv.seed(`apikey:sha256:${hash}`, record);
  return record;
}

/**
 * Real SQLite-backed D1DatabaseLike test double using Node 24's built-in `node:sqlite`,
 * initialized with the canonical `packages/db/src/d1-receipt-schema.sql`.
 */
export class SqliteD1Database implements D1DatabaseLike {
  public readonly sqlite: DatabaseSync;
  public queryCount = 0;

  constructor() {
    this.sqlite = new DatabaseSync(':memory:');
    const schemaPath = fileURLToPath(
      new URL('../../../../packages/db/src/d1-receipt-schema.sql', import.meta.url),
    );
    const schemaSql = readFileSync(schemaPath, 'utf8');
    this.sqlite.exec(schemaSql);
  }

  prepare(query: string): D1PreparedStatementLike {
    const getSqlite = () => this.sqlite;
    const bumpQueryCount = () => {
      this.queryCount++;
    };
    const makeStatement = (bound: unknown[]): D1PreparedStatementLike => ({
      bind(...values: unknown[]) {
        return makeStatement(values);
      },
      async first<T = Record<string, unknown>>(colName?: string): Promise<T | null> {
        bumpQueryCount();
        const stmt = getSqlite().prepare(query);
        const normalized = bound.map((v) => (v instanceof Uint8Array ? v : (v as never)));
        const row = stmt.get(...(normalized as never[])) as Record<string, unknown> | undefined;
        if (!row) return null;
        if (colName !== undefined) {
          return (row[colName] as T) ?? null;
        }
        return row as T;
      },
      async run<T = Record<string, unknown>>(): Promise<D1ResultLike<T>> {
        bumpQueryCount();
        const stmt = getSqlite().prepare(query);
        const normalized = bound.map((v) => (v instanceof Uint8Array ? v : (v as never)));
        const res = stmt.run(...(normalized as never[]));
        return {
          success: true,
          meta: {
            changes: Number(res.changes),
            rows_written: Number(res.changes),
          },
        };
      },
      async all<T = Record<string, unknown>>(): Promise<D1ResultLike<T>> {
        bumpQueryCount();
        const stmt = getSqlite().prepare(query);
        const normalized = bound.map((v) => (v instanceof Uint8Array ? v : (v as never)));
        const rows = stmt.all(...(normalized as never[])) as T[];
        return { success: true, results: rows };
      },
    });
    return makeStatement([]);
  }
}

/**
 * Real SQLite-backed Durable Object `ctx.storage.sql` implementation for testing `QuotaCoordinatorDO`.
 */
export function createSqliteDoState(): {
  readonly state: DurableObjectState;
  readonly sqlite: DatabaseSync;
} {
  const sqlite = new DatabaseSync(':memory:');
  const sql: SqlStorageLike = {
    exec<T = Record<string, unknown>>(query: string, ...bindings: unknown[]) {
      const trimmed = query.trim();
      const stmt = sqlite.prepare(trimmed);
      if (/^SELECT\b/i.test(trimmed)) {
        const rows = stmt.all(...(bindings as never[])) as T[];
        return {
          toArray: () => rows,
          one: () => rows[0]!,
        };
      }
      stmt.run(...(bindings as never[]));
      return {
        toArray: () => [] as T[],
      };
    },
  };

  const state = {
    storage: { sql },
  } as unknown as DurableObjectState;

  return { state, sqlite };
}

export class MockAnalyticsEngine implements AnalyticsEngineDatasetLike {
  public readonly points: AnalyticsEngineDataPoint[] = [];

  writeDataPoint(event?: AnalyticsEngineDataPoint): void {
    if (event) this.points.push(event);
  }
}

export class MockEdgeCache implements EdgeCacheLike {
  private readonly entries = new Map<string, Response>();
  public matchCalls = 0;
  public putCalls = 0;

  private keyOf(request: RequestInfo | URL): string {
    if (typeof request === 'string') return request;
    if (request instanceof URL) return request.toString();
    return request.url;
  }

  async match(request: RequestInfo | URL): Promise<Response | undefined> {
    this.matchCalls++;
    const hit = this.entries.get(this.keyOf(request));
    return hit ? hit.clone() : undefined;
  }

  async put(request: RequestInfo | URL, response: Response): Promise<void> {
    this.putCalls++;
    this.entries.set(this.keyOf(request), response.clone());
  }
}

export function createMockExecutionContext(): {
  readonly executionCtx: ExecutionContext;
  readonly flushWaitUntil: () => Promise<void>;
} {
  const pending: Promise<unknown>[] = [];
  const executionCtx = {
    waitUntil(promise: Promise<unknown>) {
      pending.push(promise);
    },
    passThroughOnException() {
      // no-op
    },
    props: {},
  } as unknown as ExecutionContext;

  return {
    executionCtx,
    async flushWaitUntil() {
      await Promise.all(pending.splice(0, pending.length));
    },
  };
}

export function createSseStream(events: readonly string[]): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of events) {
        controller.enqueue(encoder.encode(chunk));
      }
      controller.close();
    },
  });
}

export async function createTestSigningEnv(
  keyId = 'wireseal-test-v1',
): Promise<{
  readonly privateKeyPkcs8Base64: string;
  readonly keyId: string;
}> {
  const keyPair = await generateEd25519KeyPair(true);
  const privateKeyPkcs8Base64 = await exportPrivatePkcs8Base64(keyPair.privateKey);
  return { privateKeyPkcs8Base64, keyId };
}

export function createBaseTestEnv(overrides: Partial<GatewayBindings> = {}): GatewayBindings {
  return {
    ENVIRONMENT: 'test',
    RECEIPT_STORE_DRIVER: 'd1',
    WIRESEAL_ORIGIN: 'test.wireseal.dev/transparency/v1',
    WIRESEAL_ED25519_KEY_ID: 'wireseal-test-v1',
    ...overrides,
  };
}
