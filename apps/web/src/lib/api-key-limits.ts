// SPDX-License-Identifier: AGPL-3.0-only
import { MAX_ACTIVE_KEYS_PER_USER, MAX_KEYS_MINTED_PER_HOUR } from '@wireseal/shared/models';
import { apikey, type NeonHttpDb } from '@wireseal/db';
import { and, desc, eq, gt, gte, isNull, or } from 'drizzle-orm';
import type { MaskedApiKeyRecord } from './credentials-store';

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

function buildActiveCapError(): ApiKeyMintQuotaResult {
  return {
    ok: false,
    status: 400,
    code: 'max_active_keys_reached',
    error: `Maximum of ${MAX_ACTIVE_KEYS_PER_USER} active API keys per account reached. Revoke or pause an unused key before enabling or minting another.`,
    limit: MAX_ACTIVE_KEYS_PER_USER,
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

/**
 * Counts currently active (enabled, unrevoked, unexpired) keys for `userId` in Neon Postgres.
 */
export async function checkActiveKeyCapInNeon(
  db: NeonHttpDb,
  userId: string,
  now: Date,
): Promise<ApiKeyMintQuotaResult> {
  const activeRows = await db
    .select({ id: apikey.id })
    .from(apikey)
    .where(
      and(
        eq(apikey.userId, userId),
        isNull(apikey.revokedAt),
        eq(apikey.enabled, true),
        or(isNull(apikey.expiresAt), gt(apikey.expiresAt, now)),
      ),
    )
    .limit(MAX_ACTIVE_KEYS_PER_USER);

  if (activeRows.length >= MAX_ACTIVE_KEYS_PER_USER) {
    return buildActiveCapError();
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
): Promise<ApiKeyMintQuotaResult> {
  const rateLimit = await checkMintRateLimitInNeon(db, userId, now);
  if (!rateLimit.ok) {
    return rateLimit;
  }
  return checkActiveKeyCapInNeon(db, userId, now);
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
): ApiKeyMintQuotaResult {
  const activeCount = existing.filter((item) => {
    if (!item.enabled) return false;
    if (item.expiresAt && Date.parse(item.expiresAt) <= nowMs) return false;
    return true;
  }).length;
  if (activeCount >= MAX_ACTIVE_KEYS_PER_USER) {
    return buildActiveCapError();
  }
  return { ok: true };
}

export function checkDemoKeyMintQuota(
  userId: string,
  existing: readonly MaskedApiKeyRecord[],
  nowMs: number,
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
  return checkDemoActiveKeyCap(existing, nowMs);
}
