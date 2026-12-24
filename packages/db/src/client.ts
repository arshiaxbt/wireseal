// SPDX-License-Identifier: AGPL-3.0-only
import { neon } from '@neondatabase/serverless';
import { drizzle as drizzleNeonHttp, type NeonHttpDatabase } from 'drizzle-orm/neon-http';
import { drizzle as drizzlePostgresJs, type PostgresJsDatabase } from 'drizzle-orm/postgres-js';
import postgres from 'postgres';
import { schema, type Schema } from './schema.js';

export type HyperdriveDb = PostgresJsDatabase<Schema>;
export type NeonHttpDb = NeonHttpDatabase<Schema>;
export type WiresealDb = HyperdriveDb | NeonHttpDb;

export interface HyperdriveClientOptions {
  readonly maxConnections?: number;
}

/**
 * Creates a Drizzle client over TCP `postgres` for Cloudflare Hyperdrive.
 * Uses `prepare: false` for transaction-mode pooling compatibility (Hyperdrive / PgBouncer).
 */
export function createHyperdriveDb(
  connectionString: string,
  options: HyperdriveClientOptions = {},
): HyperdriveDb {
  if (!connectionString.trim()) {
    throw new Error('Hyperdrive connectionString must be non-empty');
  }
  const sql = postgres(connectionString, {
    prepare: false,
    max: options.maxConnections ?? 5,
    fetch_types: false,
    idle_timeout: 5,
    max_lifetime: 60,
  });
  return drizzlePostgresJs(sql, { schema });
}

/**
 * Creates a stateless HTTP Drizzle client via `@neondatabase/serverless` for
 * serverless scripts, Next.js edge/Vercel routes, and CLI migrations.
 */
export function createNeonHttpDb(connectionString: string): NeonHttpDb {
  if (!connectionString.trim()) {
    throw new Error('Neon HTTP connectionString must be non-empty');
  }
  const sql = neon(connectionString);
  return drizzleNeonHttp(sql, { schema });
}

/**
 * Gracefully releases any underlying `postgres.js` Hyperdrive TCP pool sockets
 * attached to a `WiresealDb` instance. Safe no-op for Neon HTTP clients or test mocks.
 */
export async function closeWiresealDb(db: unknown): Promise<void> {
  if (!db || typeof db !== 'object') return;
  const client = (db as { $client?: { end?: (opts?: { timeout?: number }) => Promise<void> } })
    .$client;
  if (client && typeof client.end === 'function') {
    try {
      await client.end({ timeout: 2 });
    } catch {
      // Non-fatal socket teardown error
    }
  }
}
