// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { expect, it } from 'vitest';

it('backfills legacy hints, enforces new writes, and validates the FK on a clean rerun', async () => {
  const db = new PGlite();
  const migrate = readFileSync(new URL('../../drizzle/0007_reconcile_observability_configs.sql', import.meta.url), 'utf8');
  try {
    await db.exec(`
      CREATE TABLE "user" (id text PRIMARY KEY);
      CREATE TABLE user_observability_configs (user_id text NOT NULL);
      INSERT INTO user_observability_configs VALUES ('legacy');
    `);
    await db.exec(migrate);
    expect((await db.query('SELECT * FROM user_observability_configs')).rows)
      .toEqual([{ user_id: 'legacy', endpoint_hint: '[redacted]' }]);
    await expect(db.exec("INSERT INTO user_observability_configs VALUES ('missing', 'hint')"))
      .rejects.toMatchObject({ code: '23503' });
    await db.exec(`INSERT INTO "user" VALUES ('legacy');
      UPDATE user_observability_configs SET endpoint_hint = 'example.test';`);
    await db.exec(migrate);
    expect((await db.query(`SELECT convalidated FROM pg_constraint
      WHERE conrelid = 'user_observability_configs'::regclass AND contype = 'f'`)).rows)
      .toEqual([{ convalidated: true }]);
    expect((await db.query('SELECT endpoint_hint FROM user_observability_configs')).rows)
      .toEqual([{ endpoint_hint: 'example.test' }]);
    await db.exec('DELETE FROM "user"');
    expect((await db.query('SELECT * FROM user_observability_configs')).rows).toEqual([]);
  } finally {
    await db.close();
  }
}, 20_000);
