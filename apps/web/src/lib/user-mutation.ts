// SPDX-License-Identifier: AGPL-3.0-only
import { user, type NeonHttpDb } from '@wireseal/db';
import { eq, sql, type SQL } from 'drizzle-orm';

export function readCommitted(db: NeonHttpDb) {
  return db.execute(sql`SET TRANSACTION ISOLATION LEVEL READ COMMITTED`);
}

// Both login and linking take this transaction lock before any user row lock.
// An external identity may have no row to lock yet, or ambiguous legacy rows.
export function lockOAuthIdentity(db: NeonHttpDb, providerId: string, accountId: string) {
  const key = JSON.stringify(['wireseal-oauth', providerId, accountId]);
  return db.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`);
}

export function lockUser(db: NeonHttpDb, userId: string) {
  return db.select({ id: user.id }).from(user).where(eq(user.id, userId)).for('no key update');
}

/**
 * Neon HTTP batches run in one transaction. Acquire the lock in a separate
 * statement so READ COMMITTED takes a fresh snapshot after any wait. A lock
 * inside the counting statement would still see the pre-wait snapshot.
 */
export async function mutateForUser<Row extends Record<string, unknown> = { id: string }>(
  db: NeonHttpDb,
  userId: string,
  mutation: SQL,
): Promise<Row[]> {
  const [, owners, result] = await db.batch([
    readCommitted(db),
    lockUser(db, userId),
    db.execute<Row>(mutation),
  ]);
  if (owners.length !== 1) throw new Error('Missing account for user mutation.');
  return result.rows;
}
