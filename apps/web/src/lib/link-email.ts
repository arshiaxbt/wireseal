// SPDX-License-Identifier: AGPL-3.0-only
import { verification } from '@wireseal/db';
import { sql } from 'drizzle-orm';

/**
 * Both legacy and current payloads start with the JSON-encoded userId field.
 * Match the complete field (including its delimiter) literally. Better Auth
 * also stores arbitrary non-JSON values in this table.
 */
export function pendingEmailLinks(userId: string) {
  const prefix = `{"userId":${JSON.stringify(userId)},`;
  return sql`${verification.identifier} LIKE 'link-email:%' AND starts_with(${verification.value}, ${prefix})`;
}
