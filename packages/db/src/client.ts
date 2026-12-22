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
