// SPDX-License-Identifier: AGPL-3.0-only
import { PGlite, type Transaction } from '@electric-sql/pglite';
import { schema, type NeonHttpDb } from '@wireseal/db';
import { sql } from 'drizzle-orm';
import { drizzle, type NeonHttpClient } from 'drizzle-orm/neon-http';
import { getTableConfig, PgDialect } from 'drizzle-orm/pg-core';

const tables = [
  schema.user, schema.account, schema.verification, schema.apikey,
  schema.userProviderCredentials, schema.userRoutingPresets, schema.userObservabilityConfigs,
].map(getTableConfig);

// Use the actual Drizzle columns and defaults, including the intentionally
// non-unique provider/account pair. This database only exists in test memory.
const dialect = new PgDialect();
const ddl = tables.map(({ name, columns }) => {
  const fields = columns.map((col) => {
    const defaultSql = col.default === undefined
      ? ''
      : dialect.sqlToQuery(sql` DEFAULT ${col.default}`.inlineParams()).sql;
    return [
      `"${col.name}"`, col.getSQLType(), col.primary ? 'PRIMARY KEY' : '',
      col.notNull ? 'NOT NULL' : '', col.isUnique ? 'UNIQUE' : '', defaultSql,
      col.name === 'user_id' ? 'REFERENCES "user"(id) ON DELETE CASCADE' : '',
    ].join(' ');
  });
  return `CREATE TABLE "${name}" (${fields.join(', ')});`;
}).join('\n');

type Statement = {
  text: string;
  run: (connection: Pick<Transaction, 'query'>) => Promise<unknown>;
};

/** Exercise the real Neon HTTP Drizzle adapter, replacing only the HTTP transport.
 * PGlite has one connection, so also capture batch boundaries and lock ordering. */
export async function createTestNeon() {
  const pg = new PGlite();
  await pg.exec(ddl + `
    CREATE UNIQUE INDEX credential_slot ON user_provider_credentials(user_id, provider, key_label);
    CREATE UNIQUE INDEX combo_slug ON user_routing_presets(user_id, slug);
  `);
  const batches: string[][] = [];
  const client = {
    query(text: string, params: unknown[], options: { arrayMode: boolean }) {
      const run = (connection: Pick<Transaction, 'query'>) =>
        connection.query(text, params, { rowMode: options.arrayMode ? 'array' : 'object' });
      return {
        text, run,
        // oxlint-disable-next-line unicorn/no-thenable -- intentional Drizzle query builder PromiseLike mock
        then(resolve: (result: unknown) => void, reject: (error: unknown) => void) {
          return run(pg).then(resolve, reject);
        },
      };
    },
    transaction(queries: Statement[]) {
      batches.push(queries.map((q) => q.text));
      return pg.transaction(async (tx) => {
        const results = [];
        for (const q of queries) results.push(await q.run(tx));
        return results;
      });
    },
  };
  const db: NeonHttpDb = drizzle({ client: client as unknown as NeonHttpClient, schema });
  return {
    db, pg, batches,
    async reset() {
      batches.length = 0;
      await pg.exec(`TRUNCATE ${tables.map(({ name }) => `"${name}"`).join(', ')} CASCADE`);
    },
  };
}
