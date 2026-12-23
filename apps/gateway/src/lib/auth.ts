// SPDX-License-Identifier: AGPL-3.0-only
import { createHyperdriveDb, createNeonHttpDb, isApiKeyZdrOnly } from '@wireseal/db';
import {
  constantTimeEqual,
  decryptSecret,
  detectProviderFromKeyPrefix,
  sha256Hex,
  UPSTREAM_PROVIDER_IDS,
  utf8ToBytes,
  WIRESEAL_HEADERS,
  type QuotaSource,
  type UpstreamProviderId,
} from '@wireseal/shared';
import type { Context } from 'hono';
import {
  isDevOrTestEnvironment,
  safeWaitUntil,
  type ApiKeyUsedHook,
  type AppEnv,
  type GatewayBindings,
  type ProviderCredentialEntry,
  type ProviderCredentialResolver,
  type UserCredentialsListResolver,
} from '../env.js';

export interface AuthenticatedPrincipal {
  readonly userId: string;
  readonly apiKeyId: string | null;
  readonly isPlayground: boolean;
  readonly isLiveProof: boolean;
  readonly zdrOnly: boolean;
  readonly rateLimitRpm?: number;
  readonly rateLimitRpd?: number;
  readonly rateLimitTpd?: number;
  readonly statelessProviderKey?: string;
  readonly statelessProviderAuth?: 'byok' | 'oauth-openrouter';
  readonly preferredProvider?: UpstreamProviderId;
}

export interface CachedApiKeyRecord {
  readonly id: string;
  readonly userId: string;
  readonly enabled: boolean;
  readonly revokedAt: string | null;
  readonly expiresAt: string | null;
  readonly rateLimitMax?: number | null;
  readonly zdrOnly?: boolean;
}

export type AuthResult =
  | { readonly ok: true; readonly principal: AuthenticatedPrincipal }
  | {
      readonly ok: false;
      readonly status: 401 | 403 | 503;
      readonly code: string;
      readonly message: string;
    };

const KV_API_KEY_PREFIX = 'apikey:sha256:';
export const API_KEY_KV_CACHE_TTL_SECONDS = 3600;
export const API_KEY_ISOLATE_TTL_MS = 15_000;
const API_KEY_ISOLATE_MAX_ENTRIES = 512;

export const KV_ENCRYPTED_CREDS_PREFIX = 'creds:v1:';
export const ENCRYPTED_CREDS_KV_TTL_SECONDS = 3600;
export const ENCRYPTED_CREDS_ISOLATE_TTL_MS = 30_000;
const ENCRYPTED_CREDS_ISOLATE_MAX_ENTRIES = 256;

export const API_KEY_USAGE_FLUSH_INTERVAL_MS = 30 * 60 * 1000;
export const API_KEY_USAGE_FLUSH_BATCH_THRESHOLD = 250;
const API_KEY_USAGE_MAX_BUFFER_ENTRIES = 1024;

const TURNSTILE_VERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';
const TURNSTILE_DEV_DUMMY_PASS_TOKEN = '1x00000000000000000000AA';

/**
 * Strictly ciphertext-only AES-256-GCM envelope shape stored in KV `creds:v1:${userId}`
 * and isolate RAM cache. ZERO plaintext credentials are EVER stored in KV or isolate Maps!
 */
export interface EncryptedCredentialCacheRow {
  readonly provider: string;
  readonly keyLabel: string;
  readonly credentialType: string;
  readonly ciphertext: string;
  readonly iv: string;
  readonly authTag: string;
  readonly expiresAt: string | null;
  readonly createdAtMs: number;
}

interface EncryptedCredentialsKvEnvelope {
  readonly version: 1;
  readonly rows: readonly EncryptedCredentialCacheRow[];
}

interface IsolateApiKeyEntry {
  readonly record: CachedApiKeyRecord;
  readonly cachedAtMs: number;
}

interface IsolateEncryptedCredsEntry {
  readonly rows: readonly EncryptedCredentialCacheRow[];
  readonly cachedAtMs: number;
}

interface PendingApiKeyUsageEntry {
  readonly apiKeyId: string;
  readonly userId: string;
  delta: number;
  firstPendingAtMs: number;
  lastRequestMs: number;
}

const apiKeyIsolateCache = new Map<string, IsolateApiKeyEntry>();
const encryptedCredsIsolateCache = new Map<string, IsolateEncryptedCredsEntry>();
const pendingApiKeyUsage = new Map<string, PendingApiKeyUsageEntry>();

function setBoundedMapEntry<K, V>(map: Map<K, V>, key: K, value: V, maxEntries: number): void {
  if (map.has(key)) {
    map.delete(key);
  } else if (map.size >= maxEntries) {
    const oldest = map.keys().next().value;
    if (oldest !== undefined) {
      map.delete(oldest);
    }
  }
  map.set(key, value);
}

export function invalidateApiKeyIsolateCache(keyHash?: string): void {
  if (keyHash) {
    apiKeyIsolateCache.delete(keyHash);
  } else {
    apiKeyIsolateCache.clear();
  }
}

export function invalidateEncryptedCredsIsolateCache(userId?: string): void {
  if (userId) {
    encryptedCredsIsolateCache.delete(userId);
  } else {
    encryptedCredsIsolateCache.clear();
  }
}

export function resetApiKeyUsageBufferForTests(): void {
  pendingApiKeyUsage.clear();
}

export function getPendingApiKeyUsageCountForTests(apiKeyId: string): number {
  return pendingApiKeyUsage.get(apiKeyId)?.delta ?? 0;
}

export function resetAuthCachesForTests(): void {
  apiKeyIsolateCache.clear();
  encryptedCredsIsolateCache.clear();
  pendingApiKeyUsage.clear();
}

function extractBearerToken(authHeader: string | undefined): string | null {
  if (!authHeader) return null;
  const match = /^Bearer\s+(.+)$/i.exec(authHeader.trim());
  return match && match[1] ? match[1].trim() : null;
}

export function hasAuthHeader(headers: Headers): boolean {
  return Boolean(
    headers.get('authorization')?.trim() ||
      headers.get('x-api-key')?.trim() ||
      headers.get('x-wireseal-playground-token')?.trim() ||
      headers.get('x-turnstile-token')?.trim() ||
      headers.get('cf-turnstile-response')?.trim(),
  );
}

function extractRawCredentials(headers: Headers): {
  readonly apiKey: string | null;
  readonly playgroundToken: string | null;
} {
  const bearer = extractBearerToken(headers.get('authorization') ?? undefined);
  const xApiKey = headers.get('x-api-key')?.trim() || null;
  const turnstileHeader =
    headers.get('x-wireseal-playground-token')?.trim() ||
    headers.get('x-turnstile-token')?.trim() ||
    headers.get('cf-turnstile-response')?.trim() ||
    null;

  if (bearer && bearer.startsWith('wsl_play_')) {
    return { apiKey: null, playgroundToken: bearer.slice('wsl_play_'.length) };
  }
  if (xApiKey && xApiKey.startsWith('wsl_play_')) {
    return { apiKey: null, playgroundToken: xApiKey.slice('wsl_play_'.length) };
  }

  // Prefer Wireseal-prefixed key if both headers are sent; otherwise accept either.
  let apiKey: string | null = null;
  if (bearer && bearer.startsWith('wsl_')) {
    apiKey = bearer;
  } else if (xApiKey && xApiKey.startsWith('wsl_')) {
    apiKey = xApiKey;
  } else {
    apiKey = bearer ?? xApiKey;
  }

  return { apiKey, playgroundToken: turnstileHeader };
}

function isApiKeyRecordActive(record: CachedApiKeyRecord, nowMs: number): boolean {
  if (!record.enabled) return false;
  if (record.revokedAt) return false;
  if (record.expiresAt && Date.parse(record.expiresAt) <= nowMs) return false;
  return true;
}

function openPostgresDb(env: GatewayBindings) {
  if (env.NEON_HD?.connectionString) {
    return createHyperdriveDb(env.NEON_HD.connectionString, { maxConnections: 2 });
  }
  if (env.DATABASE_URL) {
    return createNeonHttpDb(env.DATABASE_URL);
  }
  return null;
}

async function lookupApiKeyInPostgres(
  env: GatewayBindings,
  keyHash: string,
): Promise<CachedApiKeyRecord | null> {
  const db = openPostgresDb(env);
  if (!db) {
    return null;
  }

  const row = await db.query.apikey.findFirst({
    where: (table, { eq }) => eq(table.key, keyHash),
  });

  if (!row) {
    return null;
  }

  return {
    id: row.id,
    userId: row.userId,
    enabled: row.enabled,
    revokedAt: row.revokedAt ? row.revokedAt.toISOString() : null,
    expiresAt: row.expiresAt ? row.expiresAt.toISOString() : null,
    rateLimitMax: row.rateLimitMax ?? null,
    zdrOnly: isApiKeyZdrOnly(row.metadata),
  };
}

type TaggedSqlClient = (strings: TemplateStringsArray, ...values: unknown[]) => Promise<unknown>;

function getSqlClientFromDb(db: ReturnType<typeof openPostgresDb>): TaggedSqlClient | null {
  if (!db) return null;
  const sqlClient = (db as unknown as { $client?: TaggedSqlClient }).$client;
  return typeof sqlClient === 'function' ? sqlClient : null;
}

async function flushApiKeyUsageEntryToNeon(
  env: GatewayBindings,
  entry: PendingApiKeyUsageEntry,
): Promise<'flushed' | 'skipped' | 'failed'> {
  if (entry.delta <= 0) return 'skipped';
  const db = openPostgresDb(env);
  const sqlClient = getSqlClientFromDb(db);
  if (!sqlClient) return 'skipped';

  try {
    const lastDate = new Date(entry.lastRequestMs);
    await sqlClient`UPDATE apikey SET request_count = request_count + ${entry.delta}, last_request = ${lastDate}, updated_at = ${lastDate} WHERE id = ${entry.apiKeyId} AND user_id = ${entry.userId}`;
    return 'flushed';
  } catch {
    return 'failed';
  }
}

function restorePendingApiKeyUsageEntry(
  entry: PendingApiKeyUsageEntry,
  retryAnchorMs: number,
): void {
  if (entry.delta <= 0) return;
  const current = pendingApiKeyUsage.get(entry.apiKeyId);
  if (current) {
    current.delta += entry.delta;
    if (entry.lastRequestMs > current.lastRequestMs) {
      current.lastRequestMs = entry.lastRequestMs;
    }
    return;
  }
  if (pendingApiKeyUsage.size >= API_KEY_USAGE_MAX_BUFFER_ENTRIES) {
    // Bounded drop under pressure to prevent unbounded isolate RAM growth.
    return;
  }
  pendingApiKeyUsage.set(entry.apiKeyId, {
    apiKeyId: entry.apiKeyId,
    userId: entry.userId,
    delta: entry.delta,
    firstPendingAtMs: retryAnchorMs,
    lastRequestMs: entry.lastRequestMs,
  });
}

/**
 * Flushes all buffered isolate-level API key usage deltas to Neon Postgres in one pass.
 * Returns the number of API key rows successfully updated in Neon.
 */
export async function flushPendingApiKeyUsage(env: GatewayBindings): Promise<number> {
  if (pendingApiKeyUsage.size === 0) return 0;

  const entries = Array.from(pendingApiKeyUsage.values());
  pendingApiKeyUsage.clear();

  const db = openPostgresDb(env);
  const sqlClient = getSqlClientFromDb(db);
  if (!sqlClient) return 0;

  let flushed = 0;
  for (const entry of entries) {
    if (entry.delta <= 0) continue;
    try {
      const lastDate = new Date(entry.lastRequestMs);
      await sqlClient`UPDATE apikey SET request_count = request_count + ${entry.delta}, last_request = ${lastDate}, updated_at = ${lastDate} WHERE id = ${entry.apiKeyId} AND user_id = ${entry.userId}`;
      flushed++;
    } catch {
      restorePendingApiKeyUsageEntry(entry, entry.lastRequestMs);
    }
  }
  return flushed;
}

/**
 * Debounced/batched API key usage tracker inside `ctx.waitUntil(...)`:
 * - Fires `options.onApiKeyUsed(...)` immediately on every call.
 * - Accumulates `request_count` deltas in a bounded isolate Map (max 1024 keys) so Neon
 *   Postgres can scale to zero instead of waking on every request.
 * - Flushes to Neon ONLY when `delta >= API_KEY_USAGE_FLUSH_BATCH_THRESHOLD` (250),
 *   `nowMs - firstPendingAtMs >= API_KEY_USAGE_FLUSH_INTERVAL_MS` (30m), or an entry is evicted.
 */
export async function incrementApiKeyUsageAsync(options: {
  readonly env: GatewayBindings;
  readonly apiKeyId: string | null;
  readonly userId: string;
  readonly nowMs: number;
  readonly onApiKeyUsed?: ApiKeyUsedHook;
}): Promise<void> {
  if (!options.apiKeyId) return;

  if (options.onApiKeyUsed) {
    try {
      await options.onApiKeyUsed({
        apiKeyId: options.apiKeyId,
        userId: options.userId,
        timestampMs: options.nowMs,
      });
    } catch {
      // Non-blocking telemetry hook
    }
  }

  let entry = pendingApiKeyUsage.get(options.apiKeyId);
  let evictedToFlush: PendingApiKeyUsageEntry | null = null;
  if (entry) {
    entry.delta += 1;
    if (options.nowMs > entry.lastRequestMs) {
      entry.lastRequestMs = options.nowMs;
    }
    // Refresh insertion order for LRU eviction.
    pendingApiKeyUsage.delete(options.apiKeyId);
    pendingApiKeyUsage.set(options.apiKeyId, entry);
  } else {
    // Evict & insert synchronously BEFORE any await so concurrent misses cannot race or exceed max size.
    if (pendingApiKeyUsage.size >= API_KEY_USAGE_MAX_BUFFER_ENTRIES) {
      const oldestKey = pendingApiKeyUsage.keys().next().value;
      if (oldestKey !== undefined) {
        const evicted = pendingApiKeyUsage.get(oldestKey);
        pendingApiKeyUsage.delete(oldestKey);
        if (evicted && evicted.delta > 0) {
          evictedToFlush = { ...evicted };
        }
      }
    }
    entry = {
      apiKeyId: options.apiKeyId,
      userId: options.userId,
      delta: 1,
      firstPendingAtMs: options.nowMs,
      lastRequestMs: options.nowMs,
    };
    pendingApiKeyUsage.set(options.apiKeyId, entry);
  }

  if (evictedToFlush) {
    // Best-effort flush of evicted entry; drop safely on error.
    await flushApiKeyUsageEntryToNeon(options.env, evictedToFlush);
    // Re-read current entry in case concurrent increments arrived during eviction await.
    entry = pendingApiKeyUsage.get(options.apiKeyId);
    if (!entry) {
      return;
    }
  }

  const reachedBatchThreshold = entry.delta >= API_KEY_USAGE_FLUSH_BATCH_THRESHOLD;
  const reachedTimeInterval =
    options.nowMs >= entry.firstPendingAtMs &&
    options.nowMs - entry.firstPendingAtMs >= API_KEY_USAGE_FLUSH_INTERVAL_MS;

  if (!reachedBatchThreshold && !reachedTimeInterval) {
    return;
  }

  const snapshot: PendingApiKeyUsageEntry = { ...entry };
  pendingApiKeyUsage.delete(options.apiKeyId);

  const outcome = await flushApiKeyUsageEntryToNeon(options.env, snapshot);
  if (outcome === 'failed') {
    // Non-fatal: restore safely with refreshed window anchor so Neon errors never spam retries or fail inference.
    restorePendingApiKeyUsageEntry(snapshot, options.nowMs);
  }
}

async function verifyTurnstileToken(options: {
  readonly token: string;
  readonly remoteIp: string | null;
  readonly env: GatewayBindings;
  readonly fetchImpl: typeof globalThis.fetch;
}): Promise<boolean> {
  const secret = options.env.TURNSTILE_SECRET_KEY?.trim();

  if (!secret) {
    if (
      isDevOrTestEnvironment(options.env) &&
      (options.token === TURNSTILE_DEV_DUMMY_PASS_TOKEN ||
        options.token.startsWith('turnstile_test_pass_'))
    ) {
      return true;
    }
    return false;
  }

  const body = new URLSearchParams({
    secret,
    response: options.token,
  });
  if (options.remoteIp) {
    body.set('remoteip', options.remoteIp);
  }

  try {
    const res = await options.fetchImpl(TURNSTILE_VERIFY_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });
    if (!res.ok) return false;
    const data = (await res.json()) as { success?: boolean };
    return data.success === true;
  } catch {
    return false;
  }
}

const VALID_PROVIDERS = new Set<string>(UPSTREAM_PROVIDER_IDS);

function parsePreferredProvider(headers: Headers): UpstreamProviderId | undefined {
  const raw = headers.get('x-wireseal-provider')?.trim().toLowerCase();
  if (raw && VALID_PROVIDERS.has(raw)) {
    return raw as UpstreamProviderId;
  }
  return undefined;
}

function parseStatelessProviderAuth(
  headers: Headers,
  providerKey: string | undefined,
): 'byok' | 'oauth-openrouter' | undefined {
  if (!providerKey) return undefined;
  const explicit = headers.get('x-wireseal-provider-auth')?.trim().toLowerCase();
  if (explicit === 'oauth-openrouter') {
    return 'oauth-openrouter';
  }
  return 'byok';
}

export function parseHeaderZdrOnly(headers: Headers): boolean {
  const noTraining = headers.get('x-wireseal-no-training')?.trim().toLowerCase();
  const zdrHeader = headers.get(WIRESEAL_HEADERS.ZDR_ONLY)?.trim().toLowerCase();
  const privacyHeader = headers.get('x-wireseal-privacy')?.trim().toLowerCase();
  return (
    noTraining === 'true' ||
    zdrHeader === 'true' ||
    privacyHeader === 'zdr-only' ||
    privacyHeader === 'zdr'
  );
}

/**
 * Constant-time verification of `X-Wireseal-Internal-Secret` for server-side `apps/web` calls.
 * Hashes both values with SHA-256 prior to constant-time comparison to eliminate length timing leaks.
 */
export async function verifyInternalSecretHeader(
  headers: Headers,
  env: GatewayBindings,
): Promise<{ readonly present: boolean; readonly configured: boolean; readonly valid: boolean }> {
  const provided = headers.get('x-wireseal-internal-secret')?.trim() || '';
  if (!provided) {
    return { present: false, configured: false, valid: false };
  }
  const candidates = [
    env.WIRESEAL_INTERNAL_SECRET?.trim(),
    env.INTERNAL_VERIFIER_SECRET?.trim(),
  ].filter((val): val is string => Boolean(val));
  if (candidates.length === 0) {
    return { present: true, configured: false, valid: false };
  }
  const digestProvided = await crypto.subtle.digest('SHA-256', utf8ToBytes(provided));
  const providedBytes = new Uint8Array(digestProvided);
  let valid = false;
  for (const expected of candidates) {
    const digestExpected = await crypto.subtle.digest('SHA-256', utf8ToBytes(expected));
    if (constantTimeEqual(providedBytes, new Uint8Array(digestExpected))) {
      valid = true;
    }
  }
  return { present: true, configured: true, valid };
}

/**
 * Zero-Postgres hot-path authentication middleware helper:
 * 1. Accepts `Authorization: Bearer wsl_live_...` AND `x-api-key` (Anthropic SDK standard).
 * 2. Computes SHA-256 and checks `GATEWAY_KV` (strictly read-only on hits — zero per-request KV writes!).
 * 3. On KV cache miss, queries Neon Postgres ONCE and populates read-mostly KV cache via waitUntil.
 * 4. Reads `zdrOnly` from `isApiKeyZdrOnly(apikey.metadata)` OR `X-Wireseal-Zdr-Only: true` / `X-Wireseal-Privacy: zdr-only`.
 * 5. Also supports Turnstile-verified anonymous playground tokens for `/playground` demo quota.
 */
export async function authenticateRequest(c: Context<AppEnv>): Promise<AuthResult> {
  const headers = c.req.raw.headers;
  const env = c.env;
  const runtime = c.get('runtime');
  const nowMs = runtime.now();

  const { apiKey, playgroundToken } = extractRawCredentials(headers);
  const statelessProviderKey = headers.get(WIRESEAL_HEADERS.PROVIDER_KEY)?.trim() || undefined;
  const statelessProviderAuth = parseStatelessProviderAuth(headers, statelessProviderKey);
  const preferredProvider = parsePreferredProvider(headers);
  const headerZdrOnly = parseHeaderZdrOnly(headers);
  const isLiveProof = headers.get('x-wireseal-live-proof')?.trim().toLowerCase() === 'true';

  if (apiKey) {
    const keyHash = await sha256Hex(apiKey);
    const kvKey = `${KV_API_KEY_PREFIX}${keyHash}`;

    let record: CachedApiKeyRecord | null = null;
    const isolateHit = apiKeyIsolateCache.get(keyHash);
    if (
      isolateHit &&
      nowMs >= isolateHit.cachedAtMs &&
      nowMs - isolateHit.cachedAtMs < API_KEY_ISOLATE_TTL_MS &&
      isApiKeyRecordActive(isolateHit.record, nowMs)
    ) {
      record = isolateHit.record;
    } else {
      if (isolateHit) {
        apiKeyIsolateCache.delete(keyHash);
      }

      if (env.GATEWAY_KV) {
        record = await env.GATEWAY_KV.get<CachedApiKeyRecord>(kvKey, 'json');
      }

      if (!record) {
        record = await lookupApiKeyInPostgres(env, keyHash);
        // Populate read-mostly KV cache ONLY on cold miss (never write on cache hits!)
        if (record && isApiKeyRecordActive(record, nowMs) && env.GATEWAY_KV) {
          safeWaitUntil(
            c,
            env.GATEWAY_KV.put(kvKey, JSON.stringify(record), {
              expirationTtl: API_KEY_KV_CACHE_TTL_SECONDS,
            }),
          );
        }
      }

      if (record && isApiKeyRecordActive(record, nowMs)) {
        setBoundedMapEntry(
          apiKeyIsolateCache,
          keyHash,
          { record, cachedAtMs: nowMs },
          API_KEY_ISOLATE_MAX_ENTRIES,
        );
      } else {
        apiKeyIsolateCache.delete(keyHash);
      }
    }

    if (!record || !isApiKeyRecordActive(record, nowMs)) {
      apiKeyIsolateCache.delete(keyHash);
      return {
        ok: false,
        status: 401,
        code: 'invalid_api_key',
        message: 'Invalid, expired, or revoked Wireseal API key.',
      };
    }

    return {
      ok: true,
      principal: {
        userId: record.userId,
        apiKeyId: record.id,
        isPlayground: false,
        isLiveProof,
        zdrOnly: headerZdrOnly || record.zdrOnly === true,
        ...(record.rateLimitMax && record.rateLimitMax > 0
          ? { rateLimitRpm: record.rateLimitMax }
          : {}),
        ...(statelessProviderKey ? { statelessProviderKey, statelessProviderAuth } : {}),
        ...(preferredProvider ? { preferredProvider } : {}),
      },
    };
  }

  if (playgroundToken) {
    const remoteIp =
      headers.get('cf-connecting-ip') ??
      headers.get('x-forwarded-for')?.split(',')[0]?.trim() ??
      null;

    const validTurnstile = await verifyTurnstileToken({
      token: playgroundToken,
      remoteIp,
      env,
      fetchImpl: runtime.fetchImpl,
    });

    if (!validTurnstile) {
      return {
        ok: false,
        status: 401,
        code: 'invalid_turnstile_token',
        message: 'Turnstile verification failed for anonymous playground session.',
      };
    }

    const identitySeed = remoteIp ? `ip:${remoteIp}` : `tok:${playgroundToken}`;
    const anonDigest = await sha256Hex(identitySeed);

    return {
      ok: true,
      principal: {
        userId: `playground:${anonDigest.slice(0, 16)}`,
        apiKeyId: null,
        isPlayground: true,
        isLiveProof,
        zdrOnly: headerZdrOnly,
        rateLimitRpm: 6,
        rateLimitRpd: 30,
        rateLimitTpd: 40_000,
        ...(statelessProviderKey ? { statelessProviderKey, statelessProviderAuth } : {}),
        ...(preferredProvider ? { preferredProvider } : {}),
      },
    };
  }

  return {
    ok: false,
    status: 401,
    code: 'missing_api_key',
    message:
      'Missing authentication. Provide Authorization: Bearer wsl_live_..., x-api-key, or a Turnstile playground token.',
  };
}

export interface ResolvedProviderCredential {
  readonly provider: UpstreamProviderId;
  readonly keyLabel: string;
  readonly apiKey: string;
  readonly quotaSource: QuotaSource;
  readonly expiresAt?: string | null;
}

/**
 * Infers an unambiguous upstream provider from a stateless `X-Provider-Key` prefix
 * by delegating to `@wireseal/shared`'s `detectProviderFromKeyPrefix`.
 */
export function inferProviderFromKeyPrefix(
  apiKey: string | undefined,
  allowedProviders?: ReadonlySet<UpstreamProviderId>,
): UpstreamProviderId | undefined {
  if (!apiKey) return undefined;
  const detected = detectProviderFromKeyPrefix(apiKey);
  if (!detected) return undefined;
  if (allowedProviders && !allowedProviders.has(detected)) {
    return undefined;
  }
  return detected;
}

function isCredentialExpired(expiresAt: string | Date | null | undefined, nowMs: number): boolean {
  if (!expiresAt) return false;
  const expMs = expiresAt instanceof Date ? expiresAt.getTime() : Date.parse(expiresAt);
  return Number.isFinite(expMs) && expMs <= nowMs;
}

function mapCredentialTypeToQuotaSource(credentialType: string): QuotaSource {
  if (credentialType === 'oauth-openrouter') return 'oauth-openrouter';
  return 'byok';
}

function normalizeEntries(
  provider: UpstreamProviderId,
  raw: ProviderCredentialEntry | readonly ProviderCredentialEntry[] | null,
  nowMs: number,
): ResolvedProviderCredential[] {
  if (!raw) return [];
  const list = Array.isArray(raw) ? raw : [raw];
  const out: ResolvedProviderCredential[] = [];
  for (let i = 0; i < list.length; i++) {
    const entry = list[i]!;
    if (!entry.apiKey?.trim()) continue;
    if (isCredentialExpired(entry.expiresAt, nowMs)) continue;
    out.push({
      provider,
      keyLabel: entry.keyLabel?.trim() || (i === 0 ? 'primary' : `key-${i + 1}`),
      apiKey: entry.apiKey.trim(),
      quotaSource: entry.quotaSource,
      ...(entry.expiresAt !== undefined ? { expiresAt: entry.expiresAt } : {}),
    });
  }
  return out;
}

/**
 * Loads ALL user provider credentials across all 19 approved zero-card providers,
 * including multiple labeled keys per provider (`keyLabel`) for OmniRoute multi-key rotation.
 * Automatically excludes expired credentials (`expiresAt <= nowMs`) and silently skips any
 * legacy/retired provider rows (e.g. `pollinations-byop`, `sambanova`, `z-ai`, `tripo3d`,
 * `assemblyai`, `jina`) so existing users never hit HTTP 500.
 */
export async function resolveAllUserProviderCredentials(options: {
  readonly principal: AuthenticatedPrincipal;
  readonly env: GatewayBindings;
  readonly nowMs?: number;
  readonly defaultStatelessProvider?: UpstreamProviderId;
  readonly skipVaultLookup?: boolean;
  readonly onBackgroundWrite?: (promise: Promise<unknown>) => void;
  readonly runtimeResolver?: ProviderCredentialResolver;
  readonly runtimeListResolver?: UserCredentialsListResolver;
}): Promise<Map<UpstreamProviderId, ResolvedProviderCredential[]>> {
  const {
    principal,
    env,
    defaultStatelessProvider,
    skipVaultLookup,
    onBackgroundWrite,
    runtimeResolver,
    runtimeListResolver,
  } = options;
  const nowMs = options.nowMs ?? Date.now();
  const byProvider = new Map<UpstreamProviderId, ResolvedProviderCredential[]>();

  const pushUnique = (cred: ResolvedProviderCredential) => {
    const list = byProvider.get(cred.provider) ?? [];
    if (!list.some((item) => item.keyLabel === cred.keyLabel && item.apiKey === cred.apiKey)) {
      list.push(cred);
      byProvider.set(cred.provider, list);
    }
  };

  // 1. Stateless RAM-only X-Provider-Key header (highest precedence, never persisted)
  if (principal.statelessProviderKey) {
    const targetProvider =
      principal.preferredProvider ??
      inferProviderFromKeyPrefix(principal.statelessProviderKey) ??
      defaultStatelessProvider;

    if (targetProvider && VALID_PROVIDERS.has(targetProvider)) {
      const quotaSource: QuotaSource =
        principal.statelessProviderAuth === 'oauth-openrouter' && targetProvider === 'openrouter'
          ? 'oauth-openrouter'
          : 'byok';
      pushUnique({
        provider: targetProvider,
        keyLabel: 'stateless',
        apiKey: principal.statelessProviderKey,
        quotaSource,
      });
    }
  }

  // 2. Runtime bulk resolver (if supplied by tests/runtime)
  if (runtimeListResolver && !principal.isPlayground) {
    const bulk = await runtimeListResolver(principal.userId);
    for (let i = 0; i < bulk.length; i++) {
      const entry = bulk[i]!;
      if (
        typeof entry?.provider !== 'string' ||
        !VALID_PROVIDERS.has(entry.provider) ||
        !entry.apiKey?.trim()
      ) {
        continue;
      }
      if (isCredentialExpired(entry.expiresAt, nowMs)) continue;
      pushUnique({
        provider: entry.provider,
        keyLabel: entry.keyLabel?.trim() || 'primary',
        apiKey: entry.apiKey.trim(),
        quotaSource: entry.quotaSource,
        ...(entry.expiresAt !== undefined ? { expiresAt: entry.expiresAt } : {}),
      });
    }
  }

  // 3. Per-provider runtime resolver (backward-compatible & supports array return)
  if (runtimeResolver && !principal.isPlayground) {
    const resolvedAll = await Promise.all(
      UPSTREAM_PROVIDER_IDS.map(async (provider) => ({
        provider,
        result: await runtimeResolver({ userId: principal.userId, provider }),
      })),
    );
    for (const { provider, result } of resolvedAll) {
      for (const cred of normalizeEntries(provider, result, nowMs)) {
        pushUnique(cred);
      }
    }
  }

  // 4. Ciphertext-only cached encrypted vault (`creds:v1:${userId}` KV TTL 3600s + 30s isolate RAM)
  //    backed by Neon Postgres `user_provider_credentials` with parallel AES-256-GCM decryption.
  //    Skipped completely when stateless `X-Provider-Key` already satisfies a pinned model!
  if (!skipVaultLookup && !principal.isPlayground && env.WIRESEAL_BYOK_MASTER_KEY?.trim()) {
    let encryptedRows: readonly EncryptedCredentialCacheRow[] | null = null;

    const isolateEntry = encryptedCredsIsolateCache.get(principal.userId);
    if (
      isolateEntry &&
      nowMs >= isolateEntry.cachedAtMs &&
      nowMs - isolateEntry.cachedAtMs < ENCRYPTED_CREDS_ISOLATE_TTL_MS
    ) {
      encryptedRows = isolateEntry.rows;
    } else {
      if (isolateEntry) {
        encryptedCredsIsolateCache.delete(principal.userId);
      }

      const credsKvKey = `${KV_ENCRYPTED_CREDS_PREFIX}${principal.userId}`;
      if (env.GATEWAY_KV) {
        try {
          const kvCached = await env.GATEWAY_KV.get<EncryptedCredentialsKvEnvelope>(
            credsKvKey,
            'json',
          );
          if (kvCached && kvCached.version === 1 && Array.isArray(kvCached.rows)) {
            encryptedRows = kvCached.rows;
            setBoundedMapEntry(
              encryptedCredsIsolateCache,
              principal.userId,
              { rows: encryptedRows, cachedAtMs: nowMs },
              ENCRYPTED_CREDS_ISOLATE_MAX_ENTRIES,
            );
          }
        } catch {
          // Non-fatal KV read error — fall through to Postgres
        }
      }

      if (encryptedRows === null) {
        const db = openPostgresDb(env);
        if (db) {
          const rows = await db.query.userProviderCredentials.findMany({
            where: (table, { eq }) => eq(table.userId, principal.userId),
          });

          // Silently skip any legacy/retired provider rows (e.g. pollinations-byop, sambanova, z-ai,
          // tripo3d, assemblyai, jina) so existing Neon rows never break credential loading.
          const activeRows = rows.filter(
            (row) => typeof row.provider === 'string' && VALID_PROVIDERS.has(row.provider),
          );

          // Order 'primary' first, then by createdAt ascending
          const sortedRows = [...activeRows].sort((a, b) => {
            const aPrimary = (a.keyLabel ?? 'primary') === 'primary' ? 0 : 1;
            const bPrimary = (b.keyLabel ?? 'primary') === 'primary' ? 0 : 1;
            if (aPrimary !== bPrimary) return aPrimary - bPrimary;
            return a.createdAt.getTime() - b.createdAt.getTime();
          });

          // Strictly AES-256-GCM ciphertext envelopes ONLY — ZERO plaintext ever stored in KV!
          encryptedRows = sortedRows.map((row) => ({
            provider: row.provider,
            keyLabel: row.keyLabel?.trim() || 'primary',
            credentialType: row.credentialType,
            ciphertext: row.ciphertext,
            iv: row.iv,
            authTag: row.authTag,
            expiresAt: row.expiresAt ? row.expiresAt.toISOString() : null,
            createdAtMs: row.createdAt.getTime(),
          }));

          setBoundedMapEntry(
            encryptedCredsIsolateCache,
            principal.userId,
            { rows: encryptedRows, cachedAtMs: nowMs },
            ENCRYPTED_CREDS_ISOLATE_MAX_ENTRIES,
          );

          if (env.GATEWAY_KV) {
            const envelope: EncryptedCredentialsKvEnvelope = {
              version: 1,
              rows: encryptedRows,
            };
            const kvWrite = env.GATEWAY_KV
              .put(credsKvKey, JSON.stringify(envelope), {
                expirationTtl: ENCRYPTED_CREDS_KV_TTL_SECONDS,
              })
              .catch(() => {
                // Non-fatal cache write failure
              });
            if (onBackgroundWrite) {
              onBackgroundWrite(kvWrite);
            } else {
              await kvWrite;
            }
          }
        }
      }
    }

    if (encryptedRows && encryptedRows.length > 0) {
      const masterKey = env.WIRESEAL_BYOK_MASTER_KEY.trim();
      const eligibleRows = encryptedRows.filter(
        (row) =>
          row &&
          typeof row.provider === 'string' &&
          VALID_PROVIDERS.has(row.provider) &&
          !isCredentialExpired(row.expiresAt, nowMs),
      );

      // Parallelize AES-256-GCM decryption across all user credentials (uses cached CryptoKey in @wireseal/shared!)
      const decryptedList = await Promise.all(
        eligibleRows.map(async (row): Promise<ResolvedProviderCredential | null> => {
          const provider = row.provider as UpstreamProviderId;
          const keyLabel = row.keyLabel?.trim() || 'primary';
          const envelope = {
            algorithm: 'AES-256-GCM' as const,
            ciphertext: row.ciphertext,
            iv: row.iv,
            authTag: row.authTag,
          };

          let decrypted: string | null = null;
          try {
            decrypted = await decryptSecret(envelope, masterKey, `${principal.userId}:${provider}`);
          } catch {
            try {
              decrypted = await decryptSecret(
                envelope,
                masterKey,
                `${principal.userId}:${provider}:${keyLabel}`,
              );
            } catch {
              decrypted = null;
            }
          }

          if (!decrypted?.trim()) return null;
          return {
            provider,
            keyLabel,
            apiKey: decrypted.trim(),
            quotaSource: mapCredentialTypeToQuotaSource(row.credentialType),
            expiresAt: row.expiresAt,
          };
        }),
      );

      for (const cred of decryptedList) {
        if (cred) {
          pushUnique(cred);
        }
      }
    }
  }

  return byProvider;
}

/**
 * Resolves the primary user-owned credential for a specific upstream provider.
 */
export async function resolveUserProviderCredential(options: {
  readonly principal: AuthenticatedPrincipal;
  readonly provider: UpstreamProviderId;
  readonly env: GatewayBindings;
  readonly defaultStatelessProvider?: UpstreamProviderId;
  readonly runtimeResolver?: ProviderCredentialResolver;
  readonly runtimeListResolver?: UserCredentialsListResolver;
  readonly nowMs?: number;
}): Promise<ResolvedProviderCredential | null> {
  const all = await resolveAllUserProviderCredentials({
    principal: options.principal,
    env: options.env,
    nowMs: options.nowMs,
    defaultStatelessProvider: options.defaultStatelessProvider,
    runtimeResolver: options.runtimeResolver,
    runtimeListResolver: options.runtimeListResolver,
  });
  return all.get(options.provider)?.[0] ?? null;
}
