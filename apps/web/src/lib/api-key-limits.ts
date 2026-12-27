// SPDX-License-Identifier: AGPL-3.0-only
import { MAX_ACTIVE_KEYS_PER_USER, MAX_KEYS_MINTED_PER_HOUR } from '@wireseal/shared/models';
import { apikey, type NeonHttpDb } from '@wireseal/db';
import { and, desc, eq, gt, gte, isNull, or, sql, type SQL } from 'drizzle-orm';
import { readAdminRuntimeControls } from './admin-controls';
import type { MaskedApiKeyRecord } from './credentials-store';
import { mutateForUser } from './user-mutation';

export { MAX_ACTIVE_KEYS_PER_USER, MAX_KEYS_MINTED_PER_HOUR };
export const KEY_MINT_RATE_WINDOW_SECONDS = 3600;
export const KEY_MINT_RATE_WINDOW_MS = KEY_MINT_RATE_WINDOW_SECONDS * 1000;
const MAX_DEMO_HISTORY_USERS = 256;

export type ApiKeyMintQuotaResult =
  | { readonly ok: true }
  | {
      readonly ok: false;
      readonly status: 400 | 429;
      readonly code: 'max_active_keys_reached' | 'api_key_rate_limit_exceeded';
      readonly error: string;
      readonly limit: number;
      readonly windowSeconds?: number;
      readonly retryAfterSeconds?: number;
    };

function resolveEffectiveActiveLimit(activeKeyLimit?: number | null): number {
  if (typeof activeKeyLimit === 'number' && Number.isInteger(activeKeyLimit)) {
    return Math.min(100, Math.max(1, activeKeyLimit));
  }
  return MAX_ACTIVE_KEYS_PER_USER;
}

async function resolveCentralActiveLimit(activeKeyLimit?: number | null): Promise<number> {
  if (activeKeyLimit !== undefined) {
    return resolveEffectiveActiveLimit(activeKeyLimit);
  }
  const controls = await readAdminRuntimeControls();
  return resolveEffectiveActiveLimit(controls.maxActiveKeysPerUserOverride);
}

function buildActiveCapError(limit = MAX_ACTIVE_KEYS_PER_USER): ApiKeyMintQuotaResult {
  return {
    ok: false,
    status: 400,
    code: 'max_active_keys_reached',
    error: `Maximum of ${limit} active API keys per account reached. Revoke or pause an unused key before enabling or minting another.`,
    limit,
  };
}

function buildRateLimitError(oldestMintMs: number, nowMs: number): ApiKeyMintQuotaResult {
  const retryAfterSeconds = Math.max(
    1,
    Math.ceil((oldestMintMs + KEY_MINT_RATE_WINDOW_MS - nowMs) / 1000),
  );
  return {
    ok: false,
    status: 429,
    code: 'api_key_rate_limit_exceeded',
    error: `API key creation rate limit reached (max ${MAX_KEYS_MINTED_PER_HOUR} new keys per hour). Try again in ${retryAfterSeconds}s.`,
    limit: MAX_KEYS_MINTED_PER_HOUR,
    windowSeconds: KEY_MINT_RATE_WINDOW_SECONDS,
    retryAfterSeconds,
  };
}

function activeKeys(userId: string, now: Date | SQL) {
  return and(
    eq(apikey.userId, userId),
    isNull(apikey.revokedAt),
    eq(apikey.enabled, true),
    or(isNull(apikey.expiresAt), gt(apikey.expiresAt, now)),
  );
}

/** Read-only diagnostics. Only the guarded mutations below authorize writes. */
export async function checkActiveKeyCapInNeon(
  db: NeonHttpDb,
  userId: string,
  now: Date,
  activeKeyLimit?: number | null,
): Promise<ApiKeyMintQuotaResult> {
  const limit = await resolveCentralActiveLimit(activeKeyLimit);
  const activeRows = await db
    .select({ id: apikey.id })
    .from(apikey)
    .where(activeKeys(userId, now))
    .limit(limit);

  if (activeRows.length >= limit) {
    return buildActiveCapError(limit);
  }
  return { ok: true };
}

/**
 * Enforces the sliding-window minting rate limit (max 5 created keys per hour per user),
 * counting ALL rows created in the last hour including revoked or disabled keys so
 * create-and-revoke loops cannot bypass the cap.
 */
export async function checkMintRateLimitInNeon(
  db: NeonHttpDb,
  userId: string,
  now: Date,
): Promise<ApiKeyMintQuotaResult> {
  const windowStart = new Date(now.getTime() - KEY_MINT_RATE_WINDOW_MS);
  const recentRows = await db
    .select({ createdAt: apikey.createdAt })
    .from(apikey)
    .where(and(eq(apikey.userId, userId), gte(apikey.createdAt, windowStart)))
    .orderBy(desc(apikey.createdAt))
    .limit(MAX_KEYS_MINTED_PER_HOUR);

  if (recentRows.length >= MAX_KEYS_MINTED_PER_HOUR) {
    const oldest = recentRows[recentRows.length - 1]?.createdAt;
    const oldestMs = oldest instanceof Date ? oldest.getTime() : now.getTime();
    return buildRateLimitError(oldestMs, now.getTime());
  }
  return { ok: true };
}

/**
 * Checks rate limit first (429), then active enabled key cap (400).
 */
export async function checkApiKeyMintQuotaInNeon(
  db: NeonHttpDb,
  userId: string,
  now: Date,
  activeKeyLimit?: number | null,
): Promise<ApiKeyMintQuotaResult> {
  const rateLimit = await checkMintRateLimitInNeon(db, userId, now);
  if (!rateLimit.ok) {
    return rateLimit;
  }
  return checkActiveKeyCapInNeon(db, userId, now, activeKeyLimit);
}

function hasActiveKeySlot(userId: string, limit: number) {
  return sql`NOT EXISTS (
    SELECT 1 FROM ${apikey}
    WHERE ${activeKeys(userId, sql`statement_timestamp()`)}
    OFFSET ${limit - 1} LIMIT 1
  )`;
}

type KeyRow = typeof apikey.$inferSelect;
type NewKey = Pick<
  KeyRow,
  'id' | 'name' | 'start' | 'key' | 'userId' | 'rateLimitMax' | 'metadata' | 'expiresAt'
>;

/** Manual, MCP and initial OAuth issuance all share the same user lock and window. */
async function insertKeyIfAllowed(
  db: NeonHttpDb,
  key: NewKey,
  activeLimit: number,
): Promise<boolean> {
  const rows = await mutateForUser(db, key.userId, sql`
    INSERT INTO ${apikey} (
      id, name, start, prefix, key, user_id, enabled, rate_limit_enabled,
      rate_limit_time_window, rate_limit_max, request_count, expires_at, metadata, created_at, updated_at
    )
    SELECT ${key.id}, ${key.name}, ${key.start}, 'wsl_live_', ${key.key}, ${key.userId},
           true, true, 60000, ${key.rateLimitMax}, 0, ${key.expiresAt?.toISOString() ?? null},
           ${key.metadata}, statement_timestamp(), statement_timestamp()
    WHERE ${hasActiveKeySlot(key.userId, activeLimit)}
      AND NOT EXISTS (
        SELECT 1 FROM ${apikey} WHERE user_id = ${key.userId}
          AND created_at >= statement_timestamp() - ${KEY_MINT_RATE_WINDOW_SECONDS} * interval '1 second'
        OFFSET ${MAX_KEYS_MINTED_PER_HOUR - 1} LIMIT 1
      )
    RETURNING id
  `);
  return rows.length === 1 && rows[0]?.id === key.id;
}

export function mintFirstApiKeyInNeon(db: NeonHttpDb, key: NewKey): Promise<boolean> {
  return insertKeyIfAllowed(db, key, 1);
}

/**
 * Atomically mints a user's initial API key ONLY when zero apikey rows (active, paused,
 * or revoked) have ever been created for that user. Prevents re-minting after revocation.
 */
export async function mintFirstApiKeyIfNoKeysEverInNeon(
  db: NeonHttpDb,
  key: NewKey,
): Promise<boolean> {
  const rows = await mutateForUser(db, key.userId, sql`
    INSERT INTO ${apikey} (
      id, name, start, prefix, key, user_id, enabled, rate_limit_enabled,
      rate_limit_time_window, rate_limit_max, request_count, expires_at, metadata, created_at, updated_at
    )
    SELECT ${key.id}, ${key.name}, ${key.start}, 'wsl_live_', ${key.key}, ${key.userId},
           true, true, 60000, ${key.rateLimitMax}, 0, ${key.expiresAt?.toISOString() ?? null},
           ${key.metadata}, statement_timestamp(), statement_timestamp()
    WHERE NOT EXISTS (
      SELECT 1 FROM ${apikey} WHERE user_id = ${key.userId}
    )
    RETURNING id
  `);
  return rows.length === 1 && rows[0]?.id === key.id;
}

export async function mintApiKeyInNeon(
  db: NeonHttpDb,
  key: NewKey,
  options?: { readonly activeKeyLimit?: number | null },
): Promise<ApiKeyMintQuotaResult> {
  const limit = await resolveCentralActiveLimit(options?.activeKeyLimit);
  if (await insertKeyIfAllowed(db, key, limit)) return { ok: true };

  // A concurrent pause or window rollover can change the diagnostic, never
  // turn a rejected INSERT into a successful issuance.
  const quota = await checkApiKeyMintQuotaInNeon(db, key.userId, new Date(), limit);
  return quota.ok ? buildActiveCapError(limit) : quota;
}

export async function updateApiKeyInNeon(
  db: NeonHttpDb,
  existing: Pick<KeyRow, 'id' | 'userId' | 'key' | 'enabled'>,
  patch: Pick<KeyRow, 'name' | 'enabled' | 'rateLimitMax' | 'metadata' | 'updatedAt'>,
  options?: { readonly activeKeyLimit?: number | null },
): Promise<{ ok: true; rows: { id: string }[] } | Extract<ApiKeyMintQuotaResult, { ok: false }>> {
  const limit = await resolveCentralActiveLimit(options?.activeKeyLimit);
  const reactivating = !existing.enabled && patch.enabled;
  const update = db
    .update(apikey)
    .set(patch)
    .where(
      and(
        eq(apikey.id, existing.id),
        eq(apikey.userId, existing.userId),
        eq(apikey.key, existing.key),
        isNull(apikey.revokedAt),
        // A stale metadata edit must not undo a concurrent pause and bypass the lock.
        eq(apikey.enabled, existing.enabled),
        reactivating
          ? or(
              sql`${apikey.expiresAt} <= statement_timestamp()`,
              hasActiveKeySlot(existing.userId, limit),
            )
          : undefined,
      ),
    )
    .returning({ id: apikey.id });

  if (!reactivating) return { ok: true, rows: await update };
  const rows = await mutateForUser(db, existing.userId, update.getSQL());
  if (rows.length === 0) {
    const cap = await checkActiveKeyCapInNeon(db, existing.userId, new Date(), limit);
    if (!cap.ok) return cap;
  }
  return { ok: true, rows };
}

declare global {
  var __wiresealDemoKeyMintHistory: Map<string, number[]> | undefined;
}

function getDemoMintHistoryMap(): Map<string, number[]> {
  if (!globalThis.__wiresealDemoKeyMintHistory) {
    globalThis.__wiresealDemoKeyMintHistory = new Map();
  }
  return globalThis.__wiresealDemoKeyMintHistory;
}

export function resetDemoKeyMintHistoryForTests(): void {
  getDemoMintHistoryMap().clear();
}

export function recordDemoKeyMint(userId: string, nowMs: number): void {
  const map = getDemoMintHistoryMap();
  const cutoff = nowMs - KEY_MINT_RATE_WINDOW_MS;
  const kept = (map.get(userId) ?? []).filter((ts) => ts >= cutoff);
  kept.push(nowMs);
  if (map.has(userId)) {
    map.delete(userId);
  } else if (map.size >= MAX_DEMO_HISTORY_USERS) {
    const oldestUser = map.keys().next().value;
    if (oldestUser !== undefined) {
      map.delete(oldestUser);
    }
  }
  map.set(userId, kept);
}

export function checkDemoActiveKeyCap(
  existing: readonly MaskedApiKeyRecord[],
  nowMs: number,
  activeKeyLimit?: number | null,
): ApiKeyMintQuotaResult {
  const limit = resolveEffectiveActiveLimit(activeKeyLimit);
  const activeCount = existing.filter((item) => {
    if (!item.enabled) return false;
    if (item.expiresAt && Date.parse(item.expiresAt) <= nowMs) return false;
    return true;
  }).length;
  if (activeCount >= limit) {
    return buildActiveCapError(limit);
  }
  return { ok: true };
}

export function checkDemoKeyMintQuota(
  userId: string,
  existing: readonly MaskedApiKeyRecord[],
  nowMs: number,
  activeKeyLimit?: number | null,
): ApiKeyMintQuotaResult {
  const cutoff = nowMs - KEY_MINT_RATE_WINDOW_MS;
  const history = getDemoMintHistoryMap();
  const recent = (history.get(userId) ?? []).filter((ts) => ts >= cutoff);
  if (recent.length > 0) {
    history.set(userId, recent);
  } else {
    history.delete(userId);
  }
  if (recent.length >= MAX_KEYS_MINTED_PER_HOUR) {
    const oldestMs = recent[recent.length - MAX_KEYS_MINTED_PER_HOUR] ?? recent[0]!;
    return buildRateLimitError(oldestMs, nowMs);
  }
  return checkDemoActiveKeyCap(existing, nowMs, activeKeyLimit);
}
