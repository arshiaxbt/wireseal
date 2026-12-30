// SPDX-License-Identifier: AGPL-3.0-only
import { z } from 'zod';
import { bytesToBase64Url } from '@wireseal/shared';
import { MAJOR_EMAIL_PROVIDERS } from '@/lib/email-guard';
import { getCloudflareEnv } from '@/lib/runtime-env';

export const KV_ADMIN_CONTROLS_KEY = 'admin:controls:v1';
export const KV_ADMIN_PAUSED_USERS_KEY = 'admin:paused-users:v1';
export const KV_ADMIN_AUDIT_KEY = 'admin:audit:v1';
export { KV_PROVIDER_MANUAL_PAUSES_KEY } from '@wireseal/shared';

export const ADMIN_MAX_BLOCKED_DOMAINS = 200;
export const ADMIN_AUDIT_MAX_ENTRIES = 100;
export const ADMIN_AUDIT_RETENTION_MS = 30 * 24 * 60 * 60 * 1000;
const ADMIN_AUDIT_TTL_SECONDS = 30 * 24 * 60 * 60;
const ADMIN_CONTROLS_CACHE_TTL_MS = 30_000;
const ADMIN_PAUSED_USERS_CACHE_TTL_MS = 15_000;

export const ADMIN_DOMAIN_HOSTNAME_RE =
  /^(?!.*\.\.)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

export const AdminRuntimeControlsSchema = z.object({
  version: z.number().int().nonnegative().default(0),
  magicLinkDisabled: z.boolean().default(false),
  extraBlockedEmailDomains: z.array(z.string()).max(ADMIN_MAX_BLOCKED_DOMAINS).default([]),
  maxActiveKeysPerUserOverride: z.number().int().min(1).max(100).nullable().default(null),
  updatedAt: z.string().nullable().default(null),
  updatedByUserId: z.string().nullable().default(null),
});

export type AdminRuntimeControls = z.infer<typeof AdminRuntimeControlsSchema>;

export const DEFAULT_ADMIN_CONTROLS: AdminRuntimeControls = {
  version: 0,
  magicLinkDisabled: false,
  extraBlockedEmailDomains: [],
  maxActiveKeysPerUserOverride: null,
  updatedAt: null,
  updatedByUserId: null,
};

export type AdminControlsReadStatus = 'ok' | 'missing' | 'unconfigured' | 'invalid' | 'error';

export interface AdminControlsReadResult {
  readonly status: AdminControlsReadStatus;
  readonly controls: AdminRuntimeControls;
  readonly fromCache: boolean;
}

export const AdminAuditTargetTypeSchema = z.enum(['user', 'provider', 'controls', 'cache', 'ops']);
export type AdminAuditTargetType = z.infer<typeof AdminAuditTargetTypeSchema>;

/**
 * PII-free structured audit entry (no raw emails, no unrestricted reason text).
 */
export const AdminAuditEntrySchema = z.object({
  id: z.string(),
  at: z.string(),
  actorUserId: z.string(),
  action: z.string(),
  targetType: AdminAuditTargetTypeSchema,
  targetId: z.string().max(160),
  count: z.number().int().nonnegative().optional(),
  outcome: z.enum(['ok', 'error']).optional(),
  status: z.number().int().min(100).max(599).optional(),
});

export type AdminAuditEntry = z.infer<typeof AdminAuditEntrySchema>;

export interface PausedUserKvEntry {
  readonly pausedAtMs?: number;
  readonly pausedKeyIds?: readonly string[];
}

export interface PausedUsersKvRecord {
  readonly version: 1;
  readonly updatedAtMs: number;
  readonly users: Record<string, PausedUserKvEntry>;
}

let controlsCacheGeneration = 0;
let cachedControls: { readonly value: AdminRuntimeControls; readonly expiresAt: number } | null = null;
let lastValidatedControls: AdminRuntimeControls | null = null;

let pausedUsersCacheGeneration = 0;
let cachedPausedUsers: { readonly value: ReadonlySet<string>; readonly expiresAt: number } | null = null;
let lastValidatedPausedUsers: ReadonlySet<string> | null = null;

/** @internal */
export function resetAdminControlsCacheForTests(): void {
  controlsCacheGeneration += 1;
  cachedControls = null;
  lastValidatedControls = null;
  pausedUsersCacheGeneration += 1;
  cachedPausedUsers = null;
  lastValidatedPausedUsers = null;
}

export function normalizeDomainHostname(
  raw: string,
): { readonly ok: true; readonly domain: string } | { readonly ok: false; readonly error: string } {
  const trimmed = raw.trim().toLowerCase();
  let end = trimmed.length;
  while (end > 0 && trimmed.charCodeAt(end - 1) === 46) {
    end -= 1;
  }
  const candidate = end === trimmed.length ? trimmed : trimmed.slice(0, end);
  if (!candidate || !ADMIN_DOMAIN_HOSTNAME_RE.test(candidate)) {
    return {
      ok: false,
      error: `Invalid domain hostname: "${candidate}". Use a bare domain such as example.com.`,
    };
  }
  if (MAJOR_EMAIL_PROVIDERS.has(candidate)) {
    return {
      ok: false,
      error: `Cannot block major email provider "${candidate}".`,
    };
  }
  return { ok: true, domain: candidate };
}

export function normalizeAndValidateBlockedDomains(
  domains: readonly string[],
): { readonly ok: true; readonly domains: string[] } | { readonly ok: false; readonly error: string } {
  const seen = new Set<string>();
  const normalized: string[] = [];

  for (const raw of domains) {
    if (!raw.trim()) continue;
    const checked = normalizeDomainHostname(raw);
    if (!checked.ok) return checked;
    if (seen.has(checked.domain)) continue;
    seen.add(checked.domain);
    normalized.push(checked.domain);
  }

  if (normalized.length > ADMIN_MAX_BLOCKED_DOMAINS) {
    return {
      ok: false,
      error: `At most ${ADMIN_MAX_BLOCKED_DOMAINS} dynamic blocked domains are supported.`,
    };
  }

  return { ok: true, domains: normalized };
}

/**
 * Reads `admin:controls:v1` distinguishing missing vs invalid vs KV error vs unconfigured.
 * Uses a monotonic generation counter so slow overlapping reads never clobber newer writes.
 */
export async function readAdminRuntimeControlsWithStatus(options?: {
  readonly bypassCache?: boolean;
}): Promise<AdminControlsReadResult> {
  const now = Date.now();
  if (!options?.bypassCache && cachedControls && cachedControls.expiresAt > now) {
    return { status: 'ok', controls: cachedControls.value, fromCache: true };
  }

  const readGen = controlsCacheGeneration;
  try {
    const cfEnv = await getCloudflareEnv();
    const kv = cfEnv?.GATEWAY_KV;
    if (!kv) {
      return {
        status: 'unconfigured',
        controls: lastValidatedControls ?? DEFAULT_ADMIN_CONTROLS,
        fromCache: false,
      };
    }

    const raw = await kv.get(KV_ADMIN_CONTROLS_KEY, 'text');
    if (raw === null) {
      if (readGen === controlsCacheGeneration) {
        lastValidatedControls = DEFAULT_ADMIN_CONTROLS;
        cachedControls = {
          value: DEFAULT_ADMIN_CONTROLS,
          expiresAt: Date.now() + ADMIN_CONTROLS_CACHE_TTL_MS,
        };
      }
      return { status: 'missing', controls: DEFAULT_ADMIN_CONTROLS, fromCache: false };
    }

    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(raw);
    } catch {
      return {
        status: 'invalid',
        controls: lastValidatedControls ?? DEFAULT_ADMIN_CONTROLS,
        fromCache: false,
      };
    }

    const parsed = AdminRuntimeControlsSchema.safeParse(parsedJson);
    if (!parsed.success) {
      return {
        status: 'invalid',
        controls: lastValidatedControls ?? DEFAULT_ADMIN_CONTROLS,
        fromCache: false,
      };
    }

    if (readGen === controlsCacheGeneration) {
      lastValidatedControls = parsed.data;
      cachedControls = {
        value: parsed.data,
        expiresAt: Date.now() + ADMIN_CONTROLS_CACHE_TTL_MS,
      };
    }
    return { status: 'ok', controls: parsed.data, fromCache: false };
  } catch {
    return {
      status: 'error',
      controls: lastValidatedControls ?? DEFAULT_ADMIN_CONTROLS,
      fromCache: false,
    };
  }
}

export async function readAdminRuntimeControls(): Promise<AdminRuntimeControls> {
  const result = await readAdminRuntimeControlsWithStatus();
  return result.controls;
}

/**
 * Persists `admin:controls:v1` (persistent without expiration) and bumps the cache
 * generation so no concurrent stale read can overwrite the updated state.
 */
export async function writeAdminRuntimeControls(
  controls: AdminRuntimeControls,
): Promise<AdminRuntimeControls> {
  const validated = AdminRuntimeControlsSchema.parse(controls);
  const cfEnv = await getCloudflareEnv();
  const kv = cfEnv?.GATEWAY_KV;
  if (!kv) {
    throw new Error('GATEWAY_KV binding is unavailable.');
  }
  controlsCacheGeneration += 1;
  await kv.put(KV_ADMIN_CONTROLS_KEY, JSON.stringify(validated));
  lastValidatedControls = validated;
  cachedControls = {
    value: validated,
    expiresAt: Date.now() + ADMIN_CONTROLS_CACHE_TTL_MS,
  };
  return validated;
}

function parsePausedUsersMap(raw: string | null): {
  readonly ok: boolean;
  readonly users: Record<string, PausedUserKvEntry>;
} {
  if (raw === null) return { ok: true, users: {} };
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { ok: false, users: {} };
    }
    const root = parsed as { version?: unknown; users?: unknown };
    if (
      root.version !== 1 ||
      !root.users ||
      typeof root.users !== 'object' ||
      Array.isArray(root.users)
    ) {
      return { ok: false, users: {} };
    }
    const users: Record<string, PausedUserKvEntry> = {};
    for (const [userId, meta] of Object.entries(root.users as Record<string, unknown>)) {
      if (!userId || !meta || typeof meta !== 'object' || Array.isArray(meta)) continue;
      const entry = meta as { pausedAtMs?: unknown; pausedKeyIds?: unknown };
      const hasFullPause =
        typeof entry.pausedAtMs === 'number' && Number.isFinite(entry.pausedAtMs);
      const validKeyIds = Array.isArray(entry.pausedKeyIds)
        ? entry.pausedKeyIds.filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
        : [];
      if (hasFullPause && validKeyIds.length > 0) {
        users[userId] = { pausedAtMs: entry.pausedAtMs as number, pausedKeyIds: validKeyIds };
      } else if (hasFullPause) {
        users[userId] = { pausedAtMs: entry.pausedAtMs as number };
      } else if (validKeyIds.length > 0) {
        users[userId] = { pausedKeyIds: validKeyIds };
      }
    }
    return { ok: true, users };
  } catch {
    return { ok: false, users: {} };
  }
}

/**
 * Reads `admin:paused-users:v1` with a 15-second isolate RAM cache.
 * Marks a user as fully paused (blocking portal session resolution) ONLY when `pausedAtMs`
 * is a finite number — partial per-key pauses (`pausedKeyIds` only) keep the portal usable.
 */
export async function readAdminPausedUsers(): Promise<ReadonlySet<string>> {
  const now = Date.now();
  if (cachedPausedUsers && cachedPausedUsers.expiresAt > now) {
    return cachedPausedUsers.value;
  }

  const readGen = pausedUsersCacheGeneration;
  try {
    const cfEnv = await getCloudflareEnv();
    const kv = cfEnv?.GATEWAY_KV;
    if (!kv) {
      return lastValidatedPausedUsers ?? new Set();
    }
    const raw = await kv.get(KV_ADMIN_PAUSED_USERS_KEY, 'text');
    const parsed = parsePausedUsersMap(raw);
    if (!parsed.ok) {
      return lastValidatedPausedUsers ?? new Set();
    }
    const set = new Set<string>(
      Object.entries(parsed.users)
        .filter(([, meta]) => typeof meta.pausedAtMs === 'number' && Number.isFinite(meta.pausedAtMs))
        .map(([userId]) => userId),
    );
    if (readGen === pausedUsersCacheGeneration) {
      lastValidatedPausedUsers = set;
      cachedPausedUsers = { value: set, expiresAt: Date.now() + ADMIN_PAUSED_USERS_CACHE_TTL_MS };
    }
    return set;
  } catch {
    return lastValidatedPausedUsers ?? new Set();
  }
}

/**
 * Strictly reads `admin:paused-users:v1` for admin read-modify-write mutations so a transient
 * KV error or invalid payload aborts cleanly rather than overwriting existing paused users.
 */
export async function readAdminPausedUsersStrict(): Promise<
  | { readonly ok: true; readonly users: Record<string, PausedUserKvEntry> }
  | { readonly ok: false; readonly error: string }
> {
  try {
    const cfEnv = await getCloudflareEnv();
    const kv = cfEnv?.GATEWAY_KV;
    if (!kv) {
      return { ok: false, error: 'GATEWAY_KV binding is unavailable.' };
    }
    const raw = await kv.get(KV_ADMIN_PAUSED_USERS_KEY, 'text');
    const parsed = parsePausedUsersMap(raw);
    if (!parsed.ok) {
      return { ok: false, error: 'Existing admin:paused-users:v1 payload is corrupted.' };
    }
    return { ok: true, users: { ...parsed.users } };
  } catch {
    return { ok: false, error: 'Failed to read admin:paused-users:v1 from KV.' };
  }
}

export async function writeAdminPausedUsers(
  users: Record<string, PausedUserKvEntry>,
): Promise<void> {
  const cfEnv = await getCloudflareEnv();
  const kv = cfEnv?.GATEWAY_KV;
  if (!kv) {
    throw new Error('GATEWAY_KV binding is unavailable.');
  }
  pausedUsersCacheGeneration += 1;
  const userIds = Object.keys(users);
  if (userIds.length === 0 && typeof kv.delete === 'function') {
    await kv.delete(KV_ADMIN_PAUSED_USERS_KEY);
  } else {
    const payload: PausedUsersKvRecord = {
      version: 1,
      updatedAtMs: Date.now(),
      users,
    };
    await kv.put(KV_ADMIN_PAUSED_USERS_KEY, JSON.stringify(payload));
  }
  const set = new Set<string>(
    Object.entries(users)
      .filter(([, meta]) => typeof meta.pausedAtMs === 'number' && Number.isFinite(meta.pausedAtMs))
      .map(([userId]) => userId),
  );
  lastValidatedPausedUsers = set;
  cachedPausedUsers = { value: set, expiresAt: Date.now() + ADMIN_PAUSED_USERS_CACHE_TTL_MS };
}

function retainRecentAuditEntries(
  entries: readonly AdminAuditEntry[],
  nowMs = Date.now(),
): AdminAuditEntry[] {
  const cutoff = nowMs - ADMIN_AUDIT_RETENTION_MS;
  return entries
    .filter((entry) => {
      const ts = Date.parse(entry.at);
      return Number.isFinite(ts) && ts >= cutoff;
    })
    .slice(0, ADMIN_AUDIT_MAX_ENTRIES);
}

export async function readAdminAuditLogWithStatus(): Promise<{
  readonly ok: boolean;
  readonly entries: AdminAuditEntry[];
  readonly error?: boolean;
}> {
  try {
    const cfEnv = await getCloudflareEnv();
    const kv = cfEnv?.GATEWAY_KV;
    if (!kv) {
      return { ok: false, entries: [], error: true };
    }
    const raw = await kv.get(KV_ADMIN_AUDIT_KEY, 'text');
    if (raw === null) {
      return { ok: true, entries: [] };
    }
    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(raw);
    } catch {
      return { ok: false, entries: [], error: true };
    }
    const parsed = z.array(AdminAuditEntrySchema).safeParse(parsedJson);
    if (!parsed.success) {
      return { ok: false, entries: [], error: true };
    }
    return { ok: true, entries: retainRecentAuditEntries(parsed.data) };
  } catch {
    return { ok: false, entries: [], error: true };
  }
}

async function readAdminAuditLog(): Promise<AdminAuditEntry[]> {
  const result = await readAdminAuditLogWithStatus();
  return result.entries;
}

/**
 * Appends a PII-free structured audit record while preserving existing history.
 * Aborts without overwriting KV if the existing audit record cannot be read cleanly.
 */
export async function appendAdminAuditLog(entry: {
  readonly actorUserId: string;
  readonly action: string;
  readonly targetType: AdminAuditTargetType;
  readonly targetId: string;
  readonly count?: number;
  readonly outcome?: 'ok' | 'error';
  readonly status?: number;
}): Promise<boolean> {
  try {
    const cfEnv = await getCloudflareEnv();
    const kv = cfEnv?.GATEWAY_KV;
    if (!kv) return false;

    const existingResult = await readAdminAuditLogWithStatus();
    if (!existingResult.ok) {
      return false;
    }

    const idBytes = new Uint8Array(new ArrayBuffer(8));
    globalThis.crypto.getRandomValues(idBytes);
    const id =
      typeof globalThis.crypto?.randomUUID === 'function'
        ? `aud_${globalThis.crypto.randomUUID()}`
        : `aud_${bytesToBase64Url(idBytes)}`;
    const nowMs = Date.now();
    const nextEntry: AdminAuditEntry = {
      id,
      at: new Date(nowMs).toISOString(),
      actorUserId: entry.actorUserId.slice(0, 128),
      action: entry.action.slice(0, 80),
      targetType: entry.targetType,
      targetId: entry.targetId.slice(0, 160),
      ...(typeof entry.count === 'number' && Number.isInteger(entry.count) && entry.count >= 0
        ? { count: entry.count }
        : {}),
      ...(entry.outcome ? { outcome: entry.outcome } : {}),
      ...(typeof entry.status === 'number' &&
      Number.isInteger(entry.status) &&
      entry.status >= 100 &&
      entry.status <= 599
        ? { status: entry.status }
        : {}),
    };

    const updated = retainRecentAuditEntries([nextEntry, ...existingResult.entries], nowMs);
    await kv.put(KV_ADMIN_AUDIT_KEY, JSON.stringify(updated), {
      expirationTtl: ADMIN_AUDIT_TTL_SECONDS,
    });
    return true;
  } catch {
    return false;
  }
}
