// SPDX-License-Identifier: AGPL-3.0-only
import {
  closeWiresealDb,
  createHyperdriveDb,
  createNeonHttpDb,
  getApiKeyAllowedModels,
  getApiKeyOAuthScopes,
  getApiKeyRpdLimit,
  getApiKeyScopePreset,
  getApiKeyTpdLimit,
  hasApiKeyInferenceScope,
  isApiKeyCacheEnabled,
  isApiKeyCompactEnabled,
  isApiKeyRedactEnabled,
  isApiKeyZdrOnly,
  isModelAllowedForApiKeyMetadata,
  type ApiKeyMetadata,
  type ApiKeyScopePreset,
  type ModelScopeCheckOptions,
} from '@wireseal/db';
import {
  constantTimeEqual,
  decryptSecret,
  detectProviderFromKeyPrefix,
  encryptSecret,
  PROVIDER_METADATA,
  sha256Hex,
  UPSTREAM_PROVIDER_IDS,
  utf8ToBytes,
  WIRESEAL_HEADERS,
  ZERO_SIGNUP_CLOUD_PROVIDER_IDS,
  ZERO_SIGNUP_CLOUD_PROVIDER_SET,
  type QuotaSource,
  type UpstreamProviderId,
  type WiresealMediaModel,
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

export type StatelessProviderAuth =
  | 'byok'
  | 'oauth-openrouter'
  | 'oauth-bazaarlink'
  | 'oauth-orcarouter'
  | 'oauth-kilo'
  | 'oauth-cloudflare'
  | 'oauth-kado'
  | 'zero-signup-cloud';

export type RefreshableOAuthProviderId = 'kilo-gateway' | 'cloudflare-workers-ai' | 'kado';

/**
 * AES-256-GCM encrypted JSON credential envelope stored inside the existing
 * `user_provider_credentials` (`ciphertext` / `iv` / `auth_tag`) columns with zero DB migration.
 */
export interface StoredOAuthEnvelope {
  readonly __wiresealOAuth: 1;
  readonly provider: RefreshableOAuthProviderId;
  readonly accessToken: string;
  readonly refreshToken?: string | null;
  readonly expiresAtMs: number;
  readonly clientId?: string;
  readonly resource?: string;
  readonly scope?: string;
  readonly accountId?: string;
}

export interface AuthenticatedPrincipal {
  readonly userId: string;
  readonly apiKeyId: string | null;
  readonly isPlayground: boolean;
  readonly isLiveProof: boolean;
  readonly zdrOnly: boolean;
  readonly scopePreset?: ApiKeyScopePreset;
  readonly allowedModels?: readonly string[];
  readonly oauthScopes?: readonly string[];
  readonly redactSecrets?: boolean;
  readonly compactContext?: boolean;
  readonly cacheEnabled?: boolean;
  readonly rateLimitRpm?: number;
  readonly rateLimitRpd?: number;
  readonly rateLimitTpd?: number;
  readonly statelessProviderKey?: string;
  readonly statelessProviderAuth?: StatelessProviderAuth;
  readonly preferredProvider?: UpstreamProviderId;
}

export function hasInferenceScope(principal: AuthenticatedPrincipal): boolean {
  return hasApiKeyInferenceScope(principal.oauthScopes);
}

export interface CachedApiKeyRecord {
  readonly generation?: string;
  readonly id: string;
  readonly userId: string;
  readonly enabled: boolean;
  readonly revokedAt: string | null;
  readonly expiresAt: string | null;
  readonly rateLimitMax?: number | null;
  readonly rateLimitRpd?: number | null;
  readonly rateLimitTpd?: number | null;
  readonly zdrOnly?: boolean;
  readonly scopePreset?: ApiKeyScopePreset;
  readonly allowedModels?: readonly string[];
  readonly oauthScopes?: readonly string[];
  readonly redactSecrets?: boolean;
  readonly compactContext?: boolean;
  readonly cacheEnabled?: boolean;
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
export const API_KEY_KV_CACHE_TTL_SECONDS = 21_600;
export const API_KEY_ISOLATE_TTL_MS = 60_000;
const API_KEY_ISOLATE_MAX_ENTRIES = 512;
export const INVALID_API_KEY_ISOLATE_TTL_MS = 30_000;
const INVALID_API_KEY_ISOLATE_MAX_ENTRIES = 512;

export const KV_ENCRYPTED_CREDS_PREFIX = 'creds:v1:';
export const ENCRYPTED_CREDS_KV_TTL_SECONDS = 21_600;
export const ENCRYPTED_CREDS_ISOLATE_TTL_MS = 15_000;
export const EMPTY_ENCRYPTED_CREDS_ISOLATE_TTL_MS = 120_000;
const ENCRYPTED_CREDS_ISOLATE_MAX_ENTRIES = 256;
const API_KEY_KV_WRITE_LOCK_TTL_MS = 60_000;
const API_KEY_KV_WRITE_FAILURE_BACKOFF_MS = 10_000;

const TURNSTILE_VERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';
const TURNSTILE_DEV_DUMMY_PASS_TOKEN = '1x00000000000000000000AA';

export const KILO_OAUTH_TOKEN_URL = 'https://uts.kiloapps.io/token';
export const CLOUDFLARE_OAUTH_TOKEN_URL = 'https://dash.cloudflare.com/oauth2/token';
export const KADO_OAUTH_TOKEN_URL = 'https://api.kado.so/oauth/token';
const KILO_OAUTH_DEFAULT_SCOPE = 'kilo-gateway:inference';
const KILO_OAUTH_DEFAULT_RESOURCE = 'https://ai-gateway.kilo.ai';
export const OAUTH_REFRESH_SKEW_MS = 60_000;
const OAUTH_REFRESH_TIMEOUT_MS = 10_000;

/**
 * Strictly ciphertext-only AES-256-GCM envelope shape stored in KV `creds:v1:${userId}`
 * and isolate RAM cache. ZERO plaintext credentials are EVER stored in KV or isolate Maps!
 */
export interface EncryptedCredentialCacheRow {
  readonly id: string;
  readonly provider: string;
  readonly keyLabel: string;
  readonly credentialType: string;
  readonly complianceGate?: string | null;
  readonly ciphertext: string;
  readonly iv: string;
  readonly authTag: string;
  readonly expiresAt: string | null;
  readonly createdAtMs: number;
}

interface EncryptedCredentialsKvEnvelope {
  readonly generation: string;
  readonly version: 1;
  readonly rows: readonly EncryptedCredentialCacheRow[];
}

interface IsolateApiKeyEntry {
  readonly record: CachedApiKeyRecord;
  readonly cachedAtMs: number;
}

interface IsolateEncryptedCredsEntry {
  readonly generation: string;
  readonly rows: readonly EncryptedCredentialCacheRow[];
  readonly cachedAtMs: number;
}

interface PendingApiKeyUsageEntry {
  readonly apiKeyId: string;
  readonly userId: string;
  delta: number;
  lastRequestMs: number;
}

const keyFences = new Map<string, { value: string; at: number }>();
const apiKeyIsolateCache = new Map<string, IsolateApiKeyEntry>();
const invalidApiKeyIsolateCache = new Map<string, number>();
const apiKeyKvWriteScheduledAt = new Map<string, number>();
let failedApiKeyKvWriteCount = 0;
const encryptedCredsIsolateCache = new Map<string, IsolateEncryptedCredsEntry>();
const observedVaultVersions = new Map<string, { value: number; at: number }>();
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
    invalidApiKeyIsolateCache.delete(keyHash);
    apiKeyKvWriteScheduledAt.delete(keyHash);
  } else {
    apiKeyIsolateCache.clear();
    invalidApiKeyIsolateCache.clear();
    apiKeyKvWriteScheduledAt.clear();
  }
}

export function getFailedApiKeyKvWriteCountForTests(): number {
  return failedApiKeyKvWriteCount;
}

export function resetFailedApiKeyKvWriteCountForTests(): void {
  failedApiKeyKvWriteCount = 0;
}

export function getInvalidApiKeyIsolateCacheSizeForTests(): number {
  return invalidApiKeyIsolateCache.size;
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

export const KV_POOL_PREFERENCES_PREFIX = 'prefs:pools:v1:';
export const POOL_PREFERENCES_ISOLATE_TTL_MS = 15_000;
const POOL_PREFERENCES_ISOLATE_MAX_ENTRIES = 512;

export const KV_ADMIN_PAUSED_USERS_KEY = 'admin:paused-users:v1';
export const ADMIN_PAUSED_USERS_ISOLATE_TTL_MS = 15_000;

export interface AdminPausedUserEntry {
  readonly fullUserPaused: boolean;
  readonly pausedKeyIds: ReadonlySet<string>;
}

interface IsolateAdminPausedUsersEntry {
  readonly fetchedAtMs: number;
  readonly users: ReadonlyMap<string, AdminPausedUserEntry>;
}

let memoryAdminPausedUsersEntry: IsolateAdminPausedUsersEntry | null = null;

/**
 * Reads the authoritative cross-isolate paused-user / per-key pause map from
 * `admin:paused-users:v1` with a 15-second isolate RAM cache.
 * Supports both full-user pauses (`{ pausedAtMs }`) and capped/partial per-key pauses
 * (`{ pausedKeyIds: string[] }`, zero raw key hashes). Fails soft to the last validated
 * snapshot (or empty map) on transient KV errors so inference never crashes.
 */
export async function readAdminPausedUsers(
  env: GatewayBindings,
  nowMs = Date.now(),
): Promise<ReadonlyMap<string, AdminPausedUserEntry>> {
  if (
    memoryAdminPausedUsersEntry &&
    nowMs >= memoryAdminPausedUsersEntry.fetchedAtMs &&
    nowMs - memoryAdminPausedUsersEntry.fetchedAtMs < ADMIN_PAUSED_USERS_ISOLATE_TTL_MS
  ) {
    return memoryAdminPausedUsersEntry.users;
  }

  if (!env.GATEWAY_KV) {
    return memoryAdminPausedUsersEntry?.users ?? new Map();
  }

  try {
    const raw = await env.GATEWAY_KV.get<unknown>(KV_ADMIN_PAUSED_USERS_KEY, 'json');
    const users = new Map<string, AdminPausedUserEntry>();
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
      const root = raw as { version?: unknown; users?: unknown };
      if (
        root.version === 1 &&
        root.users &&
        typeof root.users === 'object' &&
        !Array.isArray(root.users)
      ) {
        for (const [userId, meta] of Object.entries(root.users as Record<string, unknown>)) {
          if (!userId || !meta || typeof meta !== 'object' || Array.isArray(meta)) continue;
          const record = meta as { pausedAtMs?: unknown; pausedKeyIds?: unknown };
          const fullUserPaused =
            typeof record.pausedAtMs === 'number' && Number.isFinite(record.pausedAtMs);
          const pausedKeyIds = new Set<string>();
          if (Array.isArray(record.pausedKeyIds)) {
            for (const keyId of record.pausedKeyIds) {
              if (typeof keyId === 'string' && keyId.trim().length > 0) {
                pausedKeyIds.add(keyId.trim());
              }
            }
          }
          if (fullUserPaused || pausedKeyIds.size > 0) {
            users.set(userId, { fullUserPaused, pausedKeyIds });
          }
        }
      }
    }
    memoryAdminPausedUsersEntry = { fetchedAtMs: nowMs, users };
    return users;
  } catch {
    return memoryAdminPausedUsersEntry?.users ?? new Map();
  }
}

export interface UserPoolPreferences {
  readonly disabledZeroSignupPools: readonly UpstreamProviderId[];
}

interface IsolatePoolPreferencesEntry {
  readonly prefs: UserPoolPreferences;
  readonly cachedAtMs: number;
}

const poolPreferencesIsolateCache = new Map<string, IsolatePoolPreferencesEntry>();

export function invalidatePoolPreferencesCache(userId?: string): void {
  if (userId) {
    poolPreferencesIsolateCache.delete(userId);
  } else {
    poolPreferencesIsolateCache.clear();
  }
}

export function resetAuthCachesForTests(): void {
  apiKeyIsolateCache.clear();
  invalidApiKeyIsolateCache.clear();
  apiKeyKvWriteScheduledAt.clear();
  keyFences.clear();
  observedVaultVersions.clear();
  encryptedCredsIsolateCache.clear();
  poolPreferencesIsolateCache.clear();
  memoryAdminPausedUsersEntry = null;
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

function extractRawCredentials(headers: Headers, allowPlayground = true): {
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

  if (allowPlayground && bearer?.startsWith('wsl_play_')) {
    return { apiKey: null, playgroundToken: bearer.slice('wsl_play_'.length) };
  }
  if (allowPlayground && xApiKey?.startsWith('wsl_play_')) {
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

function isApiKeyRecordExpired(record: CachedApiKeyRecord, nowMs: number): boolean {
  if (!record.expiresAt) return false;
  const expMs = Date.parse(record.expiresAt);
  return Number.isFinite(expMs) && expMs <= nowMs;
}

function isApiKeyRecordActive(record: CachedApiKeyRecord, nowMs: number): boolean {
  if (!record.enabled) return false;
  if (record.revokedAt) return false;
  if (isApiKeyRecordExpired(record, nowMs)) return false;
  return true;
}

/**
 * Checks whether `principal`'s scoped virtual key allows invoking `canonicalModelId`.
 * Note: legacy `zdrOnly`-only keys without an explicit `scopePreset` / `allowedModels`
 * continue to be enforced fail-closed by the route planner (`422 zdr_route_unavailable`);
 * keys with an explicit V5.0 `scopePreset` (`'zdr' | 'fast' | 'flagship' | 'custom'`) or
 * explicit `allowedModels` are enforced here via `isModelAllowedForApiKeyMetadata` -> `403 model_not_allowed_for_key`.
 */
export function hasExplicitPrincipalModelScope(principal: AuthenticatedPrincipal): boolean {
  if (principal.isPlayground) return false;
  if (Array.isArray(principal.allowedModels) && principal.allowedModels.length > 0) {
    return true;
  }
  return Boolean(principal.scopePreset && principal.scopePreset !== 'all');
}

export function isModelAllowedForPrincipal(
  principal: AuthenticatedPrincipal,
  canonicalModelId: string,
  opts?: ModelScopeCheckOptions,
): boolean {
  if (!hasExplicitPrincipalModelScope(principal)) {
    return true;
  }
  const metadata: ApiKeyMetadata = {
    ...(principal.scopePreset ? { scopePreset: principal.scopePreset } : {}),
    ...(principal.allowedModels ? { allowedModels: principal.allowedModels } : {}),
    ...(principal.scopePreset === 'zdr' ? { zdrOnly: true } : {}),
  };
  return isModelAllowedForApiKeyMetadata(metadata, canonicalModelId, opts);
}

export function isMediaModelAllowedByPrincipal(
  principal: AuthenticatedPrincipal,
  model: WiresealMediaModel,
): boolean {
  return isModelAllowedForPrincipal(principal, model.id, {
    isZdr: model.routes.some((r) => r.privacyPolicy === 'zdr'),
    isFlagship: false,
    isSubagent: false,
    category: model.modality,
  });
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

type PostgresApiKeyLookupResult =
  | { readonly status: 'found'; readonly record: CachedApiKeyRecord }
  | { readonly status: 'not_found' }
  | { readonly status: 'unavailable' }
  | { readonly status: 'error' };

async function lookupApiKeyInPostgres(
  env: GatewayBindings,
  keyHash: string,
): Promise<PostgresApiKeyLookupResult> {
  let db: ReturnType<typeof openPostgresDb> = null;
  try {
    db = openPostgresDb(env);
    if (!db || typeof db.query?.apikey?.findFirst !== 'function') {
      return { status: 'unavailable' };
    }
    const row = await db.query.apikey.findFirst({
      where: (table, { eq }) => eq(table.key, keyHash),
    });

    if (!row) {
      return { status: 'not_found' };
    }

    const scopePreset = getApiKeyScopePreset(row.metadata);
    const allowedModels = getApiKeyAllowedModels(row.metadata);
    const oauthScopes = getApiKeyOAuthScopes(row.metadata);
    const hasExplicitScopeInMetadata =
      typeof row.metadata === 'string' &&
      (row.metadata.includes('"scopePreset"') || row.metadata.includes('"allowedModels"'));

    return {
      status: 'found',
      record: {
        id: row.id,
        userId: row.userId,
        enabled: row.enabled,
        revokedAt: row.revokedAt ? row.revokedAt.toISOString() : null,
        expiresAt: row.expiresAt ? row.expiresAt.toISOString() : null,
        rateLimitMax: row.rateLimitMax ?? null,
        rateLimitRpd: getApiKeyRpdLimit(row.metadata),
        rateLimitTpd: getApiKeyTpdLimit(row.metadata),
        zdrOnly: isApiKeyZdrOnly(row.metadata),
        ...(hasExplicitScopeInMetadata || allowedModels.length > 0
          ? { scopePreset }
          : {}),
        ...(allowedModels.length > 0 ? { allowedModels } : {}),
        ...(oauthScopes ? { oauthScopes } : {}),
        ...(isApiKeyRedactEnabled(row.metadata) ? { redactSecrets: true } : {}),
        ...(isApiKeyCompactEnabled(row.metadata) ? { compactContext: true } : {}),
        ...(isApiKeyCacheEnabled(row.metadata) ? { cacheEnabled: true } : {}),
      },
    };
  } catch {
    return { status: 'error' };
  } finally {
    await closeWiresealDb(db);
  }
}

export class AuthBackendUnavailableError extends Error {
  readonly code = 'auth_backend_unavailable';
  constructor() {
    super('Authentication backend temporarily unavailable. Please retry shortly.');
  }
}

// A miss after observing a tombstone may be a stale KV replica. Retain the
// last observed fence locally for longer than any cached positive record.
async function keyFence(env: GatewayBindings, hash: string): Promise<string> {
  const marker = await env.GATEWAY_KV?.get(`apikey:revoked:sha256:${hash}`, 'text');
  const previous = keyFences.get(hash);
  const now = Date.now();
  if (previous && now - previous.at < 86_400_000) {
    if (!marker || Number(marker.split(':')[1]) < Number(previous.value.split(':')[1])) {
      return previous.value;
    }
  }
  if (marker && marker !== previous?.value) {
    setBoundedMapEntry(keyFences, hash, { value: marker, at: now }, API_KEY_ISOLATE_MAX_ENTRIES);
    invalidateApiKeyIsolateCache(hash);
  }
  return marker ?? '';
}

function isRevoked(fence: string): boolean {
  return fence !== '' && !fence.startsWith('active:');
}

function publishApiKey(c: Context<AppEnv>, hash: string, record: CachedApiKeyRecord, now: number) {
  const kv = c.env.GATEWAY_KV;
  if (!kv) return;
  const last = apiKeyKvWriteScheduledAt.get(hash);
  if (last !== undefined && now >= last && now - last < API_KEY_KV_WRITE_LOCK_TTL_MS) return;
  setBoundedMapEntry(apiKeyKvWriteScheduledAt, hash, now, API_KEY_ISOLATE_MAX_ENTRIES);
  const key = `${KV_API_KEY_PREFIX}${hash}`;
  const publish = async () => {
    if (await keyFence(c.env, hash) !== record.generation) return;
    await kv.put(key, JSON.stringify(record), { expirationTtl: API_KEY_KV_CACHE_TTL_SECONDS });
    // The PUT itself can have been delayed past a revoke/delete.
    if (await keyFence(c.env, hash) !== record.generation) await kv.delete(key);
  };
  safeWaitUntil(c, publish().catch((err) => {
    failedApiKeyKvWriteCount++;
    setBoundedMapEntry(apiKeyKvWriteScheduledAt, hash,
      now - (API_KEY_KV_WRITE_LOCK_TTL_MS - API_KEY_KV_WRITE_FAILURE_BACKOFF_MS), API_KEY_ISOLATE_MAX_ENTRIES);
    console.error('[wireseal-gateway] apikey KV cache write failed:', err instanceof Error ? err.message : String(err));
  }));
}

async function loadApiKey(
  c: Context<AppEnv>, hash: string, now: number,
): Promise<CachedApiKeyRecord | null | 'unavailable'> {
  const { env } = c;
  const kv = env.GATEWAY_KV;
  const key = `${KV_API_KEY_PREFIX}${hash}`;
  const missing = invalidApiKeyIsolateCache.get(hash);
  if (missing !== undefined && now >= missing && now - missing < INVALID_API_KEY_ISOLATE_TTL_MS) {
    return null;
  }
  invalidApiKeyIsolateCache.delete(hash);

  const local = apiKeyIsolateCache.get(hash);
  const hit = kv && local && now >= local.cachedAtMs && now - local.cachedAtMs < API_KEY_ISOLATE_TTL_MS
    && isApiKeyRecordActive(local.record, now) ? local.record : null;
  let generation: string | null = null;
  try {
    const record = hit ?? await kv?.get<CachedApiKeyRecord>(key, 'json');
    generation = await keyFence(env, hash);
    if (record && !isRevoked(generation) && (record.generation ?? '') === generation) {
      if (!hit && isApiKeyRecordActive(record, now)) {
        setBoundedMapEntry(apiKeyIsolateCache, hash, { record, cachedAtMs: now }, API_KEY_ISOLATE_MAX_ENTRIES);
      }
      return record;
    }
    if (record) {
      apiKeyIsolateCache.delete(hash);
      if (kv) safeWaitUntil(c, kv.delete(key).catch(() => {}));
    }
    if (isRevoked(generation)) return null;
  } catch {
    // A KV failure invalidates the cache path only. Never publish an unfenced value.
    apiKeyIsolateCache.delete(hash);
  }

  // A standalone dev vault can be backed solely by KV. A failed KV read
  // or an unavailable configured database must still surface as a 503.
  if (kv && generation !== null && !env.DATABASE_URL && !env.NEON_HD && isDevOrTestEnvironment(env)) {
    return null;
  }
  const result = await lookupApiKeyInPostgres(env, hash);
  if (result.status === 'unavailable' || result.status === 'error') return 'unavailable';
  if (result.status === 'not_found') {
    setBoundedMapEntry(invalidApiKeyIsolateCache, hash, now, INVALID_API_KEY_ISOLATE_MAX_ENTRIES);
    return null;
  }
  if (!kv || generation === null || !isApiKeyRecordActive(result.record, now)) return result.record;
  try {
    const current = await keyFence(env, hash);
    if (current !== generation || isRevoked(current)) return null;
  } catch {
    return result.record;
  }
  const record = { ...result.record, generation };
  setBoundedMapEntry(apiKeyIsolateCache, hash, { record, cachedAtMs: now }, API_KEY_ISOLATE_MAX_ENTRIES);
  publishApiKey(c, hash, record, now);
  return record;
}

type TaggedSqlClient = (strings: TemplateStringsArray, ...values: unknown[]) => Promise<unknown>;

function getSqlClientFromDb(db: ReturnType<typeof openPostgresDb>): TaggedSqlClient | null {
  if (!db) return null;
  const sqlClient = (db as unknown as { $client?: TaggedSqlClient }).$client;
  return typeof sqlClient === 'function' ? sqlClient : null;
}

async function executeApiKeyUsageUpdate(
  sqlClient: TaggedSqlClient,
  entry: PendingApiKeyUsageEntry,
): Promise<void> {
  // Pass ISO-8601 strings with explicit ::timestamptz casts rather than Date objects:
  // drizzle-orm/postgres-js overwrites postgres.js's OID 1184 serializer with an identity
  // function, so raw db.$client calls with Date throw ERR_INVALID_ARG_TYPE in postgres.js Bind().
  const lastIso = new Date(entry.lastRequestMs).toISOString();
  await sqlClient`UPDATE apikey SET request_count = request_count + ${entry.delta}, last_request = GREATEST(COALESCE(last_request, ${lastIso}::timestamptz), ${lastIso}::timestamptz), updated_at = GREATEST(COALESCE(updated_at, ${lastIso}::timestamptz), ${lastIso}::timestamptz) WHERE id = ${entry.apiKeyId} AND user_id = ${entry.userId}`;
}

function logApiKeyUsageFlushError(
  env: GatewayBindings,
  entry: PendingApiKeyUsageEntry,
  err: unknown,
): void {
  const errObj =
    err && typeof err === 'object'
      ? (err as { name?: unknown; code?: unknown; message?: unknown })
      : null;
  const rawMsg =
    err instanceof Error
      ? err.message
      : typeof errObj?.message === 'string'
        ? errObj.message
        : String(err);
  const safeMsg = rawMsg
    .replace(/postgres(?:ql)?:\/\/\S+/gi, 'postgres://[REDACTED]')
    .replace(/\bwsl_(?:live|play)_[A-Za-z0-9_-]+/g, 'wsl_[REDACTED]')
    .slice(0, 240);
  console.error(
    '[wireseal-gateway] api key usage flush failed:',
    JSON.stringify({
      event: 'apikey_usage_flush_failed',
      apiKeyId: entry.apiKeyId,
      delta: entry.delta,
      driver: env.NEON_HD?.connectionString
        ? 'hyperdrive'
        : env.DATABASE_URL
          ? 'neon-http'
          : 'none',
      errorName: typeof errObj?.name === 'string' ? errObj.name : 'Error',
      ...(typeof errObj?.code === 'string' || typeof errObj?.code === 'number'
        ? { errorCode: String(errObj.code) }
        : {}),
      errorMessage: safeMsg,
    }),
  );
}

// Seal each DO batch before delivery. A lost acknowledgement can replay
// the same batch, so claim its ID and increment in one statement.
export async function flushDurableApiKeyUsage(
  env: GatewayBindings, entry: PendingApiKeyUsageEntry & { batchId: string },
): Promise<void> {
  const db = openPostgresDb(env);
  try {
    const sql = getSqlClientFromDb(db);
    if (!sql) throw new Error('API key usage backend unavailable');
    const last = new Date(entry.lastRequestMs).toISOString();
    const id = `apikey-usage:${entry.batchId}`;
    await sql`WITH accepted AS (
      INSERT INTO verification (id, identifier, value, expires_at)
      VALUES (${id}, ${id}, '1', now() + interval '7 days')
      ON CONFLICT (id) DO NOTHING RETURNING id
    )
    UPDATE apikey SET request_count = request_count + ${entry.delta},
      last_request = GREATEST(last_request, ${last}::timestamptz),
      updated_at = GREATEST(updated_at, ${last}::timestamptz)
    WHERE id = ${entry.apiKeyId} AND user_id = ${entry.userId}
      AND EXISTS (SELECT 1 FROM accepted)`;
  } finally {
    await closeWiresealDb(db);
  }
}

// Without a DO, the route's waitUntil owns the entire SQL update. Only failed
// writes remain in RAM, and are included in the next flush.
async function flushUsage(env: GatewayBindings, entry: PendingApiKeyUsageEntry): Promise<boolean> {
  let db: ReturnType<typeof openPostgresDb> = null;
  try {
    db = openPostgresDb(env);
    const sql = getSqlClientFromDb(db);
    if (!sql) throw new Error('API key usage backend unavailable');
    await executeApiKeyUsageUpdate(sql, entry);
    return true;
  } catch (error) {
    logApiKeyUsageFlushError(env, entry, error);
    const other = pendingApiKeyUsage.get(entry.apiKeyId);
    pendingApiKeyUsage.set(entry.apiKeyId, {
      ...entry,
      delta: entry.delta + (other?.delta ?? 0),
      lastRequestMs: Math.max(entry.lastRequestMs, other?.lastRequestMs ?? 0),
    });
    return false;
  } finally {
    await closeWiresealDb(db);
  }
}

export async function flushPendingApiKeyUsage(env: GatewayBindings): Promise<number> {
  let flushed = 0;
  for (const id of [...pendingApiKeyUsage.keys()]) {
    const entry = pendingApiKeyUsage.get(id);
    if (!entry) continue;
    pendingApiKeyUsage.delete(id);
    if (await flushUsage(env, entry)) flushed++;
  }
  return flushed;
}

export async function incrementApiKeyUsageAsync(options: {
  readonly env: GatewayBindings;
  readonly apiKeyId: string | null;
  readonly userId: string;
  readonly nowMs: number;
  readonly onApiKeyUsed?: ApiKeyUsedHook;
}): Promise<void> {
  if (!options.apiKeyId) return;
  // Synthetic KV-only ping tokens have no row in Postgres `apikey`; skip guaranteed zero-row UPDATEs.
  if (options.apiKeyId.startsWith('ping_')) return;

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

  const { env, apiKeyId, userId, nowMs } = options;
  if (!env.NEON_HD?.connectionString && !env.DATABASE_URL) return;
  if (env.QUOTA_DO) {
    try {
      const stub = env.QUOTA_DO.get(env.QUOTA_DO.idFromName(userId));
      const response = await stub.fetch('https://quota-do/api-key-usage', {
        method: 'POST', redirect: 'manual', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ apiKeyId, userId, nowMs }),
      });
      if (response.ok) {
        const failed = pendingApiKeyUsage.get(apiKeyId);
        if (failed) {
          pendingApiKeyUsage.delete(apiKeyId);
          await flushUsage(env, failed);
        }
        return;
      }
    } catch {
      // If the coordinator is unavailable, persist directly in this request.
    }
  }
  const pending = pendingApiKeyUsage.get(apiKeyId);
  pendingApiKeyUsage.delete(apiKeyId);
  await flushUsage(env, {
    apiKeyId, userId, delta: (pending?.delta ?? 0) + 1,
    lastRequestMs: Math.max(nowMs, pending?.lastRequestMs ?? 0),
  });
}

async function verifyTurnstileToken(options: {
  readonly token: string;
  readonly remoteIp: string | null;
  readonly env: GatewayBindings;
  readonly fetchImpl: typeof globalThis.fetch;
}): Promise<boolean> {
  const secret = options.env.TURNSTILE_SECRET_KEY?.trim();

  if (!secret) {
    const isStrictTestEnv = (options.env.ENVIRONMENT ?? '').trim().toLowerCase() === 'test';
    if (
      isStrictTestEnv &&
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
      redirect: 'manual',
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
): StatelessProviderAuth | undefined {
  if (!providerKey) return undefined;
  const explicit = headers.get('x-wireseal-provider-auth')?.trim().toLowerCase();
  switch (explicit) {
    case 'oauth-openrouter':
    case 'oauth-bazaarlink':
    case 'oauth-orcarouter':
    case 'oauth-kilo':
    case 'oauth-cloudflare':
    case 'oauth-kado':
    case 'zero-signup-cloud':
      return explicit;
    default:
      return 'byok';
  }
}

export function parseHeaderZdrOnly(headers: Headers): boolean {
  const noTraining = headers.get('x-wireseal-no-training')?.trim().toLowerCase();
  const zdrOnlyHeader = headers.get(WIRESEAL_HEADERS.ZDR_ONLY)?.trim().toLowerCase();
  const zdrAliasHeader = headers.get('x-wireseal-zdr')?.trim().toLowerCase();
  const privacyHeader = headers.get('x-wireseal-privacy')?.trim().toLowerCase();
  return (
    noTraining === 'true' ||
    zdrOnlyHeader === 'true' ||
    zdrAliasHeader === 'true' ||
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

/** Share the constant-time check between the /v1 gate and route authentication. */
export async function verifySelfHostApiKey(c: Context<AppEnv>): Promise<boolean> {
  const expected = c.env.WIRESEAL_SELFHOST_API_KEY?.trim();
  if (!expected || expected.length < 16) return false;
  if (c.get('selfHostAuthenticated') === true) return true;
  // A configured static key can itself start with the playground prefix.
  const { apiKey } = extractRawCredentials(c.req.raw.headers, false);
  if (!apiKey) return false;
  const [providedDigest, expectedDigest] = await Promise.all([
    crypto.subtle.digest('SHA-256', utf8ToBytes(apiKey)),
    crypto.subtle.digest('SHA-256', utf8ToBytes(expected)),
  ]);
  if (!constantTimeEqual(new Uint8Array(providedDigest), new Uint8Array(expectedDigest))) {
    return false;
  }
  c.set('selfHostAuthenticated', true);
  return true;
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
  const rawLiveProofRequested =
    headers.get('x-wireseal-live-proof')?.trim().toLowerCase() === 'true';
  const isLiveProof = rawLiveProofRequested
    ? (await verifyInternalSecretHeader(headers, env)).valid
    : false;

  if (env.WIRESEAL_SELFHOST_API_KEY && (await verifySelfHostApiKey(c))) {
    const parsedRpm = Number.parseInt(env.USER_DEFAULT_RPM ?? '120', 10);
    const effectiveRpm = Number.isFinite(parsedRpm) && parsedRpm > 0 ? parsedRpm : 120;
    if (typeof c.set === 'function') {
      c.set('rateLimitRpm', effectiveRpm);
    }
    return {
      ok: true,
      principal: {
        userId: 'selfhost',
        apiKeyId: 'selfhost-env',
        isPlayground: false,
        isLiveProof,
        zdrOnly: headerZdrOnly,
        rateLimitRpm: effectiveRpm,
        ...(statelessProviderKey ? { statelessProviderKey, statelessProviderAuth } : {}),
        ...(preferredProvider ? { preferredProvider } : {}),
      },
    };
  }
  if (apiKey) {
    const keyHash = await sha256Hex(apiKey);
    const record = await loadApiKey(c, keyHash, nowMs);
    if (record === 'unavailable') {
      const error = new AuthBackendUnavailableError();
      // The MCP unauthorized responder only supports 401/403. Let the app
      // return an infrastructure error without issuing an OAuth challenge.
      if (c.req.path === '/mcp') throw error;
      return { ok: false, status: 503, code: error.code, message: error.message };
    }

    if (!record) {
      apiKeyIsolateCache.delete(keyHash);
      return {
        ok: false,
        status: 401,
        code: 'invalid_api_key',
        message: 'Invalid, expired, or revoked Wireseal API key.',
      };
    }

    if (record.enabled && !record.revokedAt && isApiKeyRecordExpired(record, nowMs)) {
      apiKeyIsolateCache.delete(keyHash);
      return {
        ok: false,
        status: 401,
        code: 'api_key_expired',
        message: 'Wireseal API key has expired. Issue a new key in the Wireseal dashboard.',
      };
    }

    if (!isApiKeyRecordActive(record, nowMs)) {
      apiKeyIsolateCache.delete(keyHash);
      return {
        ok: false,
        status: 401,
        code: 'invalid_api_key',
        message: 'Invalid, expired, or revoked Wireseal API key.',
      };
    }

    const pausedUsers = await readAdminPausedUsers(c.env, nowMs);
    const pausedEntry = pausedUsers.get(record.userId);
    if (
      pausedEntry &&
      (pausedEntry.fullUserPaused || pausedEntry.pausedKeyIds.has(record.id))
    ) {
      apiKeyIsolateCache.delete(keyHash);
      return {
        ok: false,
        status: 401,
        code: 'invalid_api_key',
        message: 'Invalid, expired, or revoked Wireseal API key.',
      };
    }

    const recordZdr = record.zdrOnly === true || record.scopePreset === 'zdr';
    if (record.rateLimitMax && record.rateLimitMax > 0 && typeof c.set === 'function') {
      c.set('rateLimitRpm', record.rateLimitMax);
    }

    return {
      ok: true,
      principal: {
        userId: record.userId,
        apiKeyId: record.id,
        isPlayground: false,
        isLiveProof,
        zdrOnly: headerZdrOnly || recordZdr,
        ...(record.scopePreset ? { scopePreset: record.scopePreset } : {}),
        ...(record.allowedModels && record.allowedModels.length > 0
          ? { allowedModels: record.allowedModels }
          : {}),
        ...(record.oauthScopes && record.oauthScopes.length > 0
          ? { oauthScopes: record.oauthScopes }
          : {}),
        ...(record.redactSecrets === true ? { redactSecrets: true } : {}),
        ...(record.compactContext === true ? { compactContext: true } : {}),
        ...(record.cacheEnabled === true ? { cacheEnabled: true } : {}),
        ...(record.rateLimitMax && record.rateLimitMax > 0
          ? { rateLimitRpm: record.rateLimitMax }
          : {}),
        ...(record.rateLimitRpd && record.rateLimitRpd > 0
          ? { rateLimitRpd: record.rateLimitRpd }
          : {}),
        ...(record.rateLimitTpd && record.rateLimitTpd > 0
          ? { rateLimitTpd: record.rateLimitTpd }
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
    if (typeof c.set === 'function') {
      c.set('rateLimitRpm', 6);
    }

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

export function mapCredentialTypeToQuotaSource(credentialType: string): QuotaSource {
  switch (credentialType.trim().toLowerCase()) {
    case 'oauth-openrouter':
    case 'oauth_openrouter':
      return 'oauth-openrouter';
    case 'oauth-bazaarlink':
    case 'oauth_bazaarlink':
      return 'oauth-bazaarlink';
    case 'oauth-orcarouter':
    case 'oauth_orcarouter':
      return 'oauth-orcarouter';
    case 'oauth-kilo':
    case 'oauth_kilo':
      return 'oauth-kilo';
    case 'oauth-cloudflare':
    case 'oauth_cloudflare':
      return 'oauth-cloudflare';
    case 'oauth-kado':
    case 'oauth_kado':
      return 'oauth-kado';
    case 'zero-signup-cloud':
    case 'zero_signup_cloud':
      return 'zero-signup-cloud';
    case 'oauth-pollinations':
    case 'oauth_pollinations':
      return 'oauth-pollinations';
    default:
      return 'byok';
  }
}

function isRefreshableOAuthProvider(provider: string): provider is RefreshableOAuthProviderId {
  return (
    provider === 'kilo-gateway' ||
    provider === 'cloudflare-workers-ai' ||
    provider === 'kado'
  );
}

export function parseStoredOAuthEnvelope(plaintext: string): StoredOAuthEnvelope | null {
  const trimmed = plaintext.trim();
  if (!trimmed.startsWith('{') || !trimmed.includes('"__wiresealOAuth"')) {
    return null;
  }
  let raw: unknown;
  try {
    raw = JSON.parse(trimmed);
  } catch {
    return null;
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return null;
  }
  const obj = raw as Record<string, unknown>;
  if (obj.__wiresealOAuth !== 1) {
    return null;
  }
  if (typeof obj.provider !== 'string' || !isRefreshableOAuthProvider(obj.provider)) {
    return null;
  }
  if (typeof obj.accessToken !== 'string' || !obj.accessToken.trim()) {
    return null;
  }
  if (typeof obj.expiresAtMs !== 'number' || !Number.isFinite(new Date(obj.expiresAtMs).getTime())) {
    return null;
  }
  const refreshToken =
    typeof obj.refreshToken === 'string' && obj.refreshToken.trim().length > 0
      ? obj.refreshToken.trim()
      : null;

  return {
    __wiresealOAuth: 1,
    provider: obj.provider,
    accessToken: obj.accessToken.trim(),
    refreshToken,
    expiresAtMs: obj.expiresAtMs,
    ...(typeof obj.clientId === 'string' && obj.clientId.trim()
      ? { clientId: obj.clientId.trim() }
      : {}),
    ...(typeof obj.resource === 'string' && obj.resource.trim()
      ? { resource: obj.resource.trim() }
      : {}),
    ...(typeof obj.scope === 'string' && obj.scope.trim() ? { scope: obj.scope.trim() } : {}),
    ...(typeof obj.accountId === 'string' && obj.accountId.trim()
      ? { accountId: obj.accountId.trim() }
      : {}),
  };
}

function formatOAuthEnvelopeApiKey(envelope: StoredOAuthEnvelope): string {
  if (envelope.provider === 'cloudflare-workers-ai' && envelope.accountId?.trim()) {
    return `${envelope.accountId.trim()}:${envelope.accessToken.trim()}`;
  }
  return envelope.accessToken.trim();
}

interface RawOAuthRefreshResponse {
  readonly access_token?: unknown;
  readonly refresh_token?: unknown;
  readonly expires_in?: unknown;
  readonly scope?: unknown;
  readonly issued_tokens?: ReadonlyArray<{
    readonly scope?: unknown;
    readonly access_token?: unknown;
    readonly expires_in?: unknown;
  }>;
}

async function performOAuthTokenRefresh(
  envelope: StoredOAuthEnvelope, env: GatewayBindings, fetchImpl: typeof globalThis.fetch,
): Promise<StoredOAuthEnvelope | null> {
  const nowMs = Date.now();
  const refreshToken = envelope.refreshToken?.trim();
  if (!refreshToken) {
    return null;
  }

  let tokenUrl: string;
  const form = new URLSearchParams();
  form.set('grant_type', 'refresh_token');
  form.set('refresh_token', refreshToken);

  if (envelope.provider === 'kilo-gateway') {
    tokenUrl = env.KILO_OAUTH_TOKEN_URL?.trim() || KILO_OAUTH_TOKEN_URL;
    if (envelope.clientId?.trim()) {
      form.set('client_id', envelope.clientId.trim());
    }
    form.set('scope', envelope.scope?.trim() || KILO_OAUTH_DEFAULT_SCOPE);
    form.set('resource', envelope.resource?.trim() || KILO_OAUTH_DEFAULT_RESOURCE);
  } else if (envelope.provider === 'cloudflare-workers-ai') {
    tokenUrl = env.CLOUDFLARE_OAUTH_TOKEN_URL?.trim() || CLOUDFLARE_OAUTH_TOKEN_URL;
    if (envelope.clientId?.trim()) {
      form.set('client_id', envelope.clientId.trim());
    }
    if (env.CLOUDFLARE_OAUTH_CLIENT_SECRET?.trim()) {
      form.set('client_secret', env.CLOUDFLARE_OAUTH_CLIENT_SECRET.trim());
    }
    if (envelope.scope?.trim()) {
      form.set('scope', envelope.scope.trim());
    }
  } else {
    tokenUrl = env.KADO_OAUTH_TOKEN_URL?.trim() || KADO_OAUTH_TOKEN_URL;
    if (envelope.clientId?.trim()) {
      form.set('client_id', envelope.clientId.trim());
    }
    if (env.KADO_OAUTH_CLIENT_SECRET?.trim()) {
      form.set('client_secret', env.KADO_OAUTH_CLIENT_SECRET.trim());
    }
    if (envelope.scope?.trim()) {
      form.set('scope', envelope.scope.trim());
    }
  }

  let res: Response;
  try {
    res = await fetchImpl(tokenUrl, {
      method: 'POST',
      redirect: 'manual',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
      },
      body: form.toString(),
      signal: AbortSignal.timeout(OAUTH_REFRESH_TIMEOUT_MS),
    });
  } catch {
    return null;
  }

  if (!res.ok) {
    return null;
  }

  let json: RawOAuthRefreshResponse;
  try {
    json = (await res.json()) as RawOAuthRefreshResponse;
  } catch {
    return null;
  }

  let newAccessToken = '';
  let expiresInSec = 3600;

  if (envelope.provider === 'kilo-gateway') {
    const preferredScope = envelope.scope?.trim() || KILO_OAUTH_DEFAULT_SCOPE;
    const issued = Array.isArray(json.issued_tokens)
      ? (json.issued_tokens.find(
          (t) =>
            t &&
            typeof t === 'object' &&
            t.scope === KILO_OAUTH_DEFAULT_SCOPE &&
            typeof t.access_token === 'string' &&
            t.access_token.trim().length > 0,
        ) ??
        json.issued_tokens.find(
          (t) =>
            t &&
            typeof t === 'object' &&
            t.scope === preferredScope &&
            typeof t.access_token === 'string' &&
            t.access_token.trim().length > 0,
        ))
      : undefined;
    if (typeof issued?.access_token === 'string' && issued.access_token.trim().length > 0) {
      newAccessToken = issued.access_token.trim();
    } else if (typeof json.access_token === 'string' && json.access_token.trim().length > 0) {
      newAccessToken = json.access_token.trim();
    }
    if (
      typeof issued?.expires_in === 'number' &&
      Number.isFinite(issued.expires_in) &&
      issued.expires_in > 0
    ) {
      expiresInSec = issued.expires_in;
    } else if (
      typeof json.expires_in === 'number' &&
      Number.isFinite(json.expires_in) &&
      json.expires_in > 0
    ) {
      expiresInSec = json.expires_in;
    }
  } else {
    if (typeof json.access_token === 'string' && json.access_token.trim().length > 0) {
      newAccessToken = json.access_token.trim();
    }
    if (
      typeof json.expires_in === 'number' &&
      Number.isFinite(json.expires_in) &&
      json.expires_in > 0
    ) {
      expiresInSec = json.expires_in;
    }
  }

  if (!newAccessToken) {
    return null;
  }

  // Keep existing refreshToken if omitted by provider (e.g. Cloudflare); atomically rotate when returned (e.g. Kilo).
  const rotatedRefreshToken =
    typeof json.refresh_token === 'string' && json.refresh_token.trim().length > 0
      ? json.refresh_token.trim()
      : refreshToken;

  const refreshedEnvelope: StoredOAuthEnvelope = {
    __wiresealOAuth: 1,
    provider: envelope.provider,
    accessToken: newAccessToken,
    refreshToken: rotatedRefreshToken,
    expiresAtMs: nowMs + Math.round(expiresInSec * 1000),
    ...(envelope.clientId ? { clientId: envelope.clientId } : {}),
    ...(envelope.resource ? { resource: envelope.resource } : {}),
    ...(typeof json.scope === 'string' && json.scope.trim()
      ? { scope: json.scope.trim() }
      : envelope.scope
        ? { scope: envelope.scope }
        : {}),
    ...(envelope.accountId ? { accountId: envelope.accountId } : {}),
  };

  return refreshedEnvelope;
}

type VaultDb = NonNullable<ReturnType<typeof openPostgresDb>>;

function sqlRows<Row = { id: string }>(result: unknown): Row[] {
  return Array.isArray(result) ? result : (result as { rows: Row[] }).rows;
}

// Once this isolate has observed a rotation, a lagging KV replica must
// never authorize an earlier version (including a cached marker miss).
function rememberVaultVersion(userId: string, value: number): boolean {
  const prior = observedVaultVersions.get(userId);
  const now = Date.now();
  if (prior && now - prior.at < 86_400_000 && value < prior.value) return false;
  if (value > 0 && value !== prior?.value) {
    setBoundedMapEntry(observedVaultVersions, userId, { value, at: now }, ENCRYPTED_CREDS_ISOLATE_MAX_ENTRIES);
  }
  return true;
}

async function readCredentialGeneration(env: GatewayBindings, userId: string): Promise<string> {
  const generation = (await env.GATEWAY_KV?.get(`creds:gen:v1:${userId}`, 'text')) ?? '0';
  if (!rememberVaultVersion(userId, Number(generation))) throw new Error('Stale vault generation');
  return generation;
}

async function invalidateRotatedCredentials(env: GatewayBindings, userId: string, generation: string) {
  invalidateEncryptedCredsIsolateCache(userId);
  const kv = env.GATEWAY_KV;
  if (!kv || !rememberVaultVersion(userId, Number(generation))) return;
  const key = `creds:gen:v1:${userId}`;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const current = await kv.get(key, 'text').catch(() => null);
      if (Number(current) >= Number(generation)) break;
      await kv.put(key, generation, { expirationTtl: 86_400 });
      break;
    } catch {
      if (!attempt) await new Promise((resolve) => setTimeout(resolve, 1000));
    }
  }
  await kv.delete(`${KV_ENCRYPTED_CREDS_PREFIX}${userId}`).catch(() => {});
}

async function readVaultRows(db: VaultDb, userId: string): Promise<EncryptedCredentialCacheRow[]> {
  const rows = await db.query.userProviderCredentials.findMany({
    where: (table, { eq }) => eq(table.userId, userId),
  });
  return rows.filter((row) => VALID_PROVIDERS.has(row.provider))
    .map((row) => ({
      id: row.id,
      provider: row.provider,
      keyLabel: row.keyLabel?.trim() || 'primary',
      credentialType: row.credentialType,
      complianceGate: row.complianceAttestedAt ? row.complianceGate : null,
      ciphertext: row.ciphertext,
      iv: row.iv,
      authTag: row.authTag,
      expiresAt: row.expiresAt?.toISOString() ?? null,
      createdAtMs: row.createdAt.getTime(),
    }))
    .sort((a, b) => Number(b.keyLabel === 'primary') - Number(a.keyLabel === 'primary')
      || a.createdAtMs - b.createdAtMs);
}

async function cachedVaultRows(
  env: GatewayBindings, userId: string, nowMs: number, getDb: () => VaultDb | null,
  onBackgroundWrite?: (promise: Promise<unknown>) => void,
): Promise<readonly EncryptedCredentialCacheRow[]> {
  const kv = env.GATEWAY_KV;
  const key = `${KV_ENCRYPTED_CREDS_PREFIX}${userId}`;
  const local = encryptedCredsIsolateCache.get(userId);
  const ttl = local?.rows.length === 0 ? EMPTY_ENCRYPTED_CREDS_ISOLATE_TTL_MS : ENCRYPTED_CREDS_ISOLATE_TTL_MS;
  const hit = local && nowMs >= local.cachedAtMs && nowMs - local.cachedAtMs < ttl ? local : null;
  let generation: string | null = null;
  try {
    const cached = hit ?? await kv?.get<EncryptedCredentialsKvEnvelope>(key, 'json');
    generation = kv ? await readCredentialGeneration(env, userId) : 'standalone-empty';
    // Standalone KV-only deployments may have legacy, non-refreshable snapshots.
    const legacy = !env.DATABASE_URL && !env.NEON_HD && generation === '0';
    if (cached && (hit || ('version' in cached && cached.version === 1)) && Array.isArray(cached.rows)
        && (cached.generation === generation || (legacy && !cached.generation))) {
      if (!hit) {
        setBoundedMapEntry(encryptedCredsIsolateCache, userId,
          { generation, rows: cached.rows, cachedAtMs: nowMs }, ENCRYPTED_CREDS_ISOLATE_MAX_ENTRIES);
      }
      return cached.rows;
    }
  } catch {
    // Without a trustworthy generation, read only from Postgres.
  }
  invalidateEncryptedCredsIsolateCache(userId);
  const db = getDb();
  if (!db) return [];
  const rows = await readVaultRows(db, userId);
  // Without a shared generation only cache confirmed empty lookups in RAM.
  if (generation === null || (!kv && rows.length)) return rows;
  const current = kv ? await readCredentialGeneration(env, userId).catch(() => null) : generation;
  if (current === null) return rows;
  if (current !== generation) return readVaultRows(db, userId);
  setBoundedMapEntry(encryptedCredsIsolateCache, userId,
    { generation, rows, cachedAtMs: nowMs }, ENCRYPTED_CREDS_ISOLATE_MAX_ENTRIES);
  if (kv && rows.length) {
    const snapshot: EncryptedCredentialsKvEnvelope = { version: 1, generation, rows };
    const publish = async () => {
      if (await readCredentialGeneration(env, userId) !== snapshot.generation) return;
      await kv.put(key, JSON.stringify(snapshot), { expirationTtl: ENCRYPTED_CREDS_KV_TTL_SECONDS });
      if (await readCredentialGeneration(env, userId) !== snapshot.generation) await kv.delete(key);
    };
    const write = publish().catch(() => {});
    if (onBackgroundWrite) onBackgroundWrite(write);
    else await write;
  }
  return rows;
}

interface VaultSlot {
  row: EncryptedCredentialCacheRow;
  aad: string;
  secret: string;
  oauth: StoredOAuthEnvelope | null;
}

async function decryptVaultSlot(
  row: EncryptedCredentialCacheRow, userId: string, masterKey: string,
): Promise<VaultSlot | null> {
  if (!row || !VALID_PROVIDERS.has(row.provider)) return null;
  if (row.provider === 'z-ai' && row.complianceGate !== PROVIDER_METADATA['z-ai'].complianceGate) return null;
  const base = `${userId}:${row.provider}`;
  const labeled = `${base}:${row.keyLabel}`;
  for (const aad of row.keyLabel === 'primary' ? [base, labeled] : [labeled, base]) {
    try {
      const secret = (await decryptSecret({ ...row, algorithm: 'AES-256-GCM' }, masterKey, aad)).trim();
      if (!secret) return null;
      const oauth = parseStoredOAuthEnvelope(secret);
      if (oauth) {
        const expected = row.provider === 'kilo-gateway' ? 'oauth-kilo'
          : row.provider === 'cloudflare-workers-ai' ? 'oauth-cloudflare' : 'oauth-kado';
        if (oauth.provider !== row.provider ||
            (row.credentialType !== 'oauth' && row.credentialType.replace('_', '-') !== expected)) return null;
      } else if (secret.includes('"__wiresealOAuth"')) return null;
      return { row, aad, secret, oauth };
    } catch {
      // Older slots used only the provider in the AAD.
    }
  }
  return null;
}

function isCurrentSlot({ row, oauth }: VaultSlot, now: number): boolean {
  return oauth ? oauth.expiresAtMs > now : !isCredentialExpired(row.expiresAt, now);
}

function usableCredential(slot: VaultSlot, now: number): ResolvedProviderCredential | null {
  if (!isCurrentSlot(slot, now)) return null;
  const { row, oauth } = slot;
  return {
    provider: row.provider as UpstreamProviderId,
    keyLabel: row.keyLabel,
    apiKey: oauth ? formatOAuthEnvelopeApiKey(oauth) : slot.secret,
    quotaSource: mapCredentialTypeToQuotaSource(row.credentialType),
    expiresAt: oauth ? new Date(oauth.expiresAtMs).toISOString() : row.expiresAt,
  };
}

async function refreshVaultSlots(
  pending: VaultSlot[], db: VaultDb, userId: string, masterKey: string,
  env: GatewayBindings, fetchImpl: typeof globalThis.fetch,
): Promise<VaultSlot[]> {
  const sql = getSqlClientFromDb(db);
  if (!sql) return [];
  const owner = crypto.randomUUID();
  const waiting: string[] = [];
  const attempted = new Set<string>();
  const saved = new Map<string, VaultSlot>();
  const generationKey = `creds:gen:v1:${userId}`;
  let generation: string | undefined;
  for (let i = 0; i < pending.length; i += 2) {
    const group = pending.slice(i, i + 2);
    const requested = group.map(({ row }) => ({
      id: row.id, iv: row.iv, provider: row.provider, kind: row.credentialType,
    }));
    try {
      // Same primary key and lease duration as the portal. A stale snapshot
      // cannot claim a rotating token after the original IV has changed.
      const leases = sqlRows(await sql`
        INSERT INTO verification (id, identifier, value, expires_at)
        SELECT 'oauth-refresh-lease:' || c.id, 'oauth-refresh-lease:' || c.id, ${owner}, now() + interval '15 seconds'
        FROM user_provider_credentials c
        JOIN jsonb_to_recordset(${JSON.stringify(requested)}::jsonb)
          AS r(id text, iv text, provider text, kind text)
          ON c.id = r.id AND c.iv = r.iv AND c.provider = r.provider AND c.credential_type = r.kind
        WHERE c.user_id = ${userId} ORDER BY c.id
        ON CONFLICT (id) DO UPDATE SET value = excluded.value, expires_at = excluded.expires_at, updated_at = now()
          WHERE verification.expires_at <= now()
        RETURNING id`);
      const owned = new Set(leases.map((lease) => lease.id));
      const acquired = group.filter(({ row }) => {
        const id = `oauth-refresh-lease:${row.id}`;
        if (owned.has(id)) return true;
        waiting.push(id);
        return false;
      });
      if (!acquired.length) continue;
      const rotated = await Promise.all(acquired.map(async (slot) => {
        const { row, aad, oauth } = slot;
        if (!oauth || row.provider !== oauth.provider) return null;
        try {
          const refreshed = await performOAuthTokenRefresh(oauth, env, fetchImpl);
          if (!refreshed || refreshed.provider !== row.provider) return null;
          attempted.add(row.iv);
          const encrypted = await encryptSecret(JSON.stringify(refreshed), masterKey, aad);
          return {
            slot: { ...slot, oauth: refreshed },
            update: {
              id: row.id, provider: row.provider, kind: row.credentialType, original_iv: row.iv,
              ciphertext: encrypted.ciphertext, iv: encrypted.iv, tag: encrypted.authTag,
              expiry: row.expiresAt ? new Date(refreshed.expiresAtMs).toISOString() : null,
            },
          };
        } catch {
          return null;
        }
      }));
      const updates = rotated.flatMap((item) => item ? [item.update] : []);
      const result = sqlRows<{ id: string; generation: string }>(await sql`
        WITH saved AS (
          UPDATE user_provider_credentials c
          SET ciphertext = r.ciphertext, iv = r.iv, auth_tag = r.tag,
              expires_at = r.expiry, updated_at = now()
          FROM jsonb_to_recordset(${JSON.stringify(updates)}::jsonb)
            AS r(id text, provider text, kind text, original_iv text, ciphertext text, iv text,
                 tag text, expiry timestamptz), verification v
          WHERE c.id = r.id AND c.iv = r.original_iv AND c.credential_type = r.kind
            AND c.user_id = ${userId} AND c.provider = r.provider
            AND v.id = 'oauth-refresh-lease:' || c.id AND v.value = ${owner} AND v.expires_at > now()
          RETURNING c.id
        ), released AS (
          DELETE FROM verification WHERE value = ${owner}
            AND id IN (SELECT jsonb_array_elements_text(${JSON.stringify([...owned])}::jsonb))
        ), bumped AS (
          INSERT INTO verification (id, identifier, value, expires_at)
          SELECT ${generationKey}, ${generationKey}, floor(extract(epoch FROM clock_timestamp()) * 1000)::bigint::text,
                 now() + interval '1 day'
          WHERE EXISTS (SELECT 1 FROM saved)
          ON CONFLICT (id) DO UPDATE SET
            value = greatest(verification.value::bigint + 1, excluded.value::bigint)::text,
            expires_at = excluded.expires_at, updated_at = now()
          RETURNING value AS generation
        )
        SELECT id, generation FROM saved CROSS JOIN bumped`);
      if (result[0]) generation = result[0].generation;
      for (const item of rotated) {
        if (item && result.some((r) => r.id === item.update.id)) saved.set(item.update.id, item.slot);
      }
    } catch {
      // A network failure may have happened after the commit. Resolve from the DB.
      break;
    }
  }
  if (generation) await invalidateRotatedCredentials(env, userId, generation);
  if (saved.size === pending.length) return [...saved.values()];

  // Wait on leases only, then reload all failed or conflicting slots in one query.
  invalidateEncryptedCredsIsolateCache(userId);
  try {
    for (let n = 0; waiting.length && n < 33; n++) {
      const active = sqlRows(await sql`
        SELECT id FROM verification WHERE expires_at > now()
          AND id IN (SELECT jsonb_array_elements_text(${JSON.stringify(waiting)}::jsonb)) LIMIT 1`);
      if (!active.length) break;
      await new Promise((resolve) => setTimeout(resolve, Math.min(20 * 2 ** n, 500)));
    }
    const current = await readVaultRows(db, userId);
    const winners = current.filter((row) => !attempted.has(row.iv) && pending.some((slot) =>
      !saved.has(slot.row.id) && slot.row.provider === row.provider && slot.row.keyLabel === row.keyLabel));
    for (const row of winners) {
      const slot = await decryptVaultSlot(row, userId, masterKey);
      if (slot) saved.set(row.id, slot);
    }
  } catch {
    // Only confirmed committed versions may be returned.
  }
  return [...saved.values()];
}

export function resolveStatelessQuotaSource(
  targetProvider: UpstreamProviderId,
  statelessProviderKey: string,
  statelessProviderAuth: StatelessProviderAuth | undefined,
): QuotaSource {
  if (statelessProviderAuth === 'oauth-openrouter' && targetProvider === 'openrouter') {
    return 'oauth-openrouter';
  }
  if (statelessProviderAuth === 'oauth-bazaarlink' && targetProvider === 'bazaarlink') {
    return 'oauth-bazaarlink';
  }
  if (statelessProviderAuth === 'oauth-orcarouter' && targetProvider === 'orcarouter') {
    return 'oauth-orcarouter';
  }
  if (statelessProviderAuth === 'oauth-kilo' && targetProvider === 'kilo-gateway') {
    return 'oauth-kilo';
  }
  if (statelessProviderAuth === 'oauth-cloudflare' && targetProvider === 'cloudflare-workers-ai') {
    return 'oauth-cloudflare';
  }
  if (statelessProviderAuth === 'oauth-kado' && targetProvider === 'kado') {
    return 'oauth-kado';
  }
  if (
    (statelessProviderAuth === 'zero-signup-cloud' && ZERO_SIGNUP_CLOUD_PROVIDER_SET.has(targetProvider)) ||
    (targetProvider === 'blockrun' && statelessProviderKey.trim().toLowerCase() === 'keyless') ||
    (targetProvider === 'kilo-gateway' && statelessProviderKey.trim().toLowerCase() === 'keyless') ||
    (targetProvider === 'aihorde' && statelessProviderKey.trim() === '0000000000')
  ) {
    return 'zero-signup-cloud';
  }
  return 'byok';
}

function normalizeDisabledZeroSignupPools(raw: unknown): UpstreamProviderId[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<UpstreamProviderId>();
  const out: UpstreamProviderId[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const norm = item.trim().toLowerCase() as UpstreamProviderId;
    if (ZERO_SIGNUP_CLOUD_PROVIDER_SET.has(norm) && !seen.has(norm)) {
      seen.add(norm);
      out.push(norm);
    }
  }
  return out;
}

export async function loadUserPoolPreferences(options: {
  readonly userId: string;
  readonly env: GatewayBindings;
  readonly nowMs?: number;
}): Promise<UserPoolPreferences> {
  const { userId, env } = options;
  const nowMs = options.nowMs ?? Date.now();

  const isolateHit = poolPreferencesIsolateCache.get(userId);
  if (
    isolateHit &&
    nowMs >= isolateHit.cachedAtMs &&
    nowMs - isolateHit.cachedAtMs < POOL_PREFERENCES_ISOLATE_TTL_MS
  ) {
    return isolateHit.prefs;
  }

  let prefs: UserPoolPreferences = { disabledZeroSignupPools: [] };
  if (env.GATEWAY_KV) {
    try {
      const raw = await env.GATEWAY_KV.get<{ disabledZeroSignupPools?: unknown }>(
        `${KV_POOL_PREFERENCES_PREFIX}${userId}`,
        'json',
      );
      if (raw && typeof raw === 'object') {
        prefs = {
          disabledZeroSignupPools: normalizeDisabledZeroSignupPools(raw.disabledZeroSignupPools),
        };
      }
    } catch {
      // Non-fatal KV read error; default to all enabled
    }
  }

  setBoundedMapEntry(
    poolPreferencesIsolateCache,
    userId,
    { prefs, cachedAtMs: nowMs },
    POOL_PREFERENCES_ISOLATE_MAX_ENTRIES,
  );
  return prefs;
}

export async function saveUserPoolPreferences(options: {
  readonly userId: string;
  readonly env: GatewayBindings;
  readonly disabledZeroSignupPools: readonly string[];
  readonly nowMs?: number;
}): Promise<UserPoolPreferences> {
  const { userId, env } = options;
  const nowMs = options.nowMs ?? Date.now();
  const normalized: UserPoolPreferences = {
    disabledZeroSignupPools: normalizeDisabledZeroSignupPools(options.disabledZeroSignupPools),
  };

  if (env.GATEWAY_KV) {
    // Stored durably WITHOUT expirationTtl so user opt-outs never silently expire.
    await env.GATEWAY_KV.put(
      `${KV_POOL_PREFERENCES_PREFIX}${userId}`,
      JSON.stringify(normalized),
    );
  }

  setBoundedMapEntry(
    poolPreferencesIsolateCache,
    userId,
    { prefs: normalized, cachedAtMs: nowMs },
    POOL_PREFERENCES_ISOLATE_MAX_ENTRIES,
  );

  return normalized;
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
 * Loads ALL user provider credentials across all approved zero-card providers,
 * including multiple labeled keys per provider (`keyLabel`) for OmniRoute multi-key rotation,
 * and transparently decrypts + single-flight refreshes rotating OAuth envelopes (`kilo-gateway`,
 * `cloudflare-workers-ai`, `kado`).
 * Automatically excludes expired non-refreshable credentials (`expiresAt <= nowMs`) and silently
 * skips any legacy/retired provider rows (e.g. `pollinations-byop`, `sambanova`, `tripo3d`,
 * `assemblyai`, `jina`) so existing users never hit HTTP 500.
 */
export async function resolveAllUserProviderCredentials(options: {
  readonly principal: AuthenticatedPrincipal;
  readonly env: GatewayBindings;
  readonly nowMs?: number;
  readonly fetchImpl?: typeof globalThis.fetch;
  readonly defaultStatelessProvider?: UpstreamProviderId;
  readonly skipVaultLookup?: boolean;
  /** Inspect current slots without rotating tokens for disabled providers or during a dry run. */
  readonly skipOAuthRefresh?: true | ReadonlySet<UpstreamProviderId>;
  /** Optional provider allowlist to avoid decrypting/refreshing unrelated vault slots (M14). */
  readonly candidateProviders?: ReadonlySet<UpstreamProviderId>;
  /** Optional providers ignored by the caller's routing preferences (`X-Wireseal-Provider-Ignore`). */
  readonly ignoredProviders?: ReadonlySet<UpstreamProviderId>;
  readonly onBackgroundWrite?: (promise: Promise<unknown>) => void;
  readonly runtimeResolver?: ProviderCredentialResolver;
  readonly runtimeListResolver?: UserCredentialsListResolver;
}): Promise<Map<UpstreamProviderId, ResolvedProviderCredential[]>> {
  const {
    principal,
    env,
    defaultStatelessProvider,
    skipVaultLookup,
    candidateProviders,
    ignoredProviders,
    onBackgroundWrite,
    runtimeResolver,
    runtimeListResolver,
  } = options;
  const nowMs = options.nowMs ?? Date.now();
  const fetchImpl: typeof globalThis.fetch =
    options.fetchImpl ?? ((input, init) => globalThis.fetch(input, init));
  const byProvider = new Map<UpstreamProviderId, ResolvedProviderCredential[]>();

  const pushUnique = (cred: ResolvedProviderCredential) => {
    const list = byProvider.get(cred.provider) ?? [];
    if (!list.some((item) => item.keyLabel === cred.keyLabel && item.apiKey === cred.apiKey)) {
      list.push(cred);
      byProvider.set(cred.provider, list);
    }
  };

  // 1. Stateless RAM-only X-Provider-Key header (highest precedence, never persisted)
  let statelessResolved = false;
  if (principal.statelessProviderKey) {
    const targetProvider =
      principal.preferredProvider ??
      inferProviderFromKeyPrefix(principal.statelessProviderKey) ??
      defaultStatelessProvider;

    if (targetProvider && VALID_PROVIDERS.has(targetProvider)) {
      const quotaSource = resolveStatelessQuotaSource(
        targetProvider,
        principal.statelessProviderKey,
        principal.statelessProviderAuth,
      );
      pushUnique({
        provider: targetProvider,
        keyLabel: 'stateless',
        apiKey: principal.statelessProviderKey,
        quotaSource,
      });
      statelessResolved = true;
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
    const providersToQuery =
      candidateProviders && candidateProviders.size > 0
        ? UPSTREAM_PROVIDER_IDS.filter((p) => candidateProviders.has(p))
        : UPSTREAM_PROVIDER_IDS;
    const resolvedAll = await Promise.all(
      providersToQuery.map(async (provider) => ({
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

  // 4. Reuse one request-scoped client for cold loads, refreshes and reconciliation.
  const masterKey = env.WIRESEAL_BYOK_MASTER_KEY?.trim();
  if (!skipVaultLookup && !principal.isPlayground && masterKey) {
    const userId = principal.userId;
    let db: VaultDb | null = null;
    const getDb = () => db ??= openPostgresDb(env);
    try {
      const rows = await cachedVaultRows(env, userId, nowMs, getDb, onBackgroundWrite);
      const eligible = rows.filter((row) => row &&
        (!candidateProviders?.size || candidateProviders.has(row.provider as UpstreamProviderId)) &&
        !ignoredProviders?.has(row.provider as UpstreamProviderId));
      const slots = await Promise.all(eligible.map((row) => decryptVaultSlot(row, userId, masterKey)));
      const pending: (VaultSlot & { oauth: StoredOAuthEnvelope })[] = [];
      const usable = new Set(byProvider.keys());
      const selected: VaultSlot[] = [];
      for (const slot of slots) {
        if (!slot) continue;
        const { oauth } = slot;
        const skipRefresh = options.skipOAuthRefresh === true ||
          options.skipOAuthRefresh?.has(slot.row.provider as UpstreamProviderId);
        if (!skipRefresh && oauth?.refreshToken && nowMs >= oauth.expiresAtMs - OAUTH_REFRESH_SKEW_MS) {
          pending.push({ ...slot, oauth });
          continue;
        }
        if (isCurrentSlot(slot, nowMs)) {
          usable.add(slot.row.provider as UpstreamProviderId);
          selected.push(slot);
        }
      }
      const renewable = new Set(pending.filter((slot) => slot.oauth.expiresAtMs > nowMs)
        .map((slot) => slot.row.provider));
      const refresh = pending.filter(({ row, oauth }) =>
        !usable.has(row.provider as UpstreamProviderId) &&
        (!renewable.has(row.provider) || oauth.expiresAtMs > nowMs));
      for (const slot of pending) {
        if (usable.has(slot.row.provider as UpstreamProviderId)) {
          selected.push(slot);
        }
      }
      if (refresh.length) {
        const client = getDb();
        const results = client
          ? await refreshVaultSlots(refresh, client, userId, masterKey, env, fetchImpl)
          : refresh;
        selected.push(...results);
      }
      // Renewing another slot can take the originally usable tokens past expiry.
      const current = refresh.length ? Math.max(nowMs, Date.now()) : nowMs;
      for (const slot of selected) {
        const cred = usableCredential(slot, current);
        if (cred) pushUnique(cred);
      }
    } finally {
      await closeWiresealDb(db);
    }
  }

  // 5. Default-On Zero-Signup Remote Cloud Pools (`aihorde`, `blockrun`, `kilo-gateway`):
  //    Enabled automatically on standard authenticated requests unless:
  //    - `principal.isPlayground` is true
  //    - `principal.statelessProviderKey` was resolved to a provider (or `defaultStatelessProvider`
  //      was explicitly supplied), preserving strict stateless BYOK isolation; if an opaque
  //      stateless key cannot be resolved on a catalog lookup (`!statelessResolved &&
  //      defaultStatelessProvider === undefined`), do not wipe out enabled zero-signup cloud pools
  //    - `skipVaultLookup` is true (stateless X-Provider-Key already satisfies pinned request)
  //    - an explicit `runtimeListResolver` / `runtimeResolver` test override is forcing a closed vault
  //    - provider is disabled in `prefs:pools:v1:${userId}` or `ignoredProviders`
  //    - user already has an authenticated OAuth / BYOK / stateless credential for that provider
  const hasExplicitTestResolverOverride = Boolean(runtimeListResolver || runtimeResolver);
  const suppressZeroSignupForStateless =
    Boolean(principal.statelessProviderKey) &&
    (statelessResolved || defaultStatelessProvider !== undefined);
  if (
    !principal.isPlayground &&
    !suppressZeroSignupForStateless &&
    !skipVaultLookup &&
    !hasExplicitTestResolverOverride
  ) {
    const candidateZeroSignup = ZERO_SIGNUP_CLOUD_PROVIDER_IDS.filter((pid) => {
      if (byProvider.has(pid)) return false;
      if (ignoredProviders?.has(pid)) return false;
      if (candidateProviders && candidateProviders.size > 0 && !candidateProviders.has(pid)) {
        return false;
      }
      return true;
    });

    if (candidateZeroSignup.length > 0) {
      const prefs = await loadUserPoolPreferences({
        userId: principal.userId,
        env,
        nowMs,
      });
      const disabledSet = new Set<UpstreamProviderId>(prefs.disabledZeroSignupPools);
      for (const pid of candidateZeroSignup) {
        if (disabledSet.has(pid)) continue;
        const defaultSecret = PROVIDER_METADATA[pid].zeroSignupDefaultSecret;
        if (!defaultSecret) continue;
        pushUnique({
          provider: pid,
          keyLabel: 'zero-signup-default',
          apiKey: defaultSecret,
          quotaSource: 'zero-signup-cloud',
        });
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
  readonly fetchImpl?: typeof globalThis.fetch;
  readonly defaultStatelessProvider?: UpstreamProviderId;
  readonly runtimeResolver?: ProviderCredentialResolver;
  readonly runtimeListResolver?: UserCredentialsListResolver;
  readonly nowMs?: number;
}): Promise<ResolvedProviderCredential | null> {
  const all = await resolveAllUserProviderCredentials({
    principal: options.principal,
    env: options.env,
    candidateProviders: new Set([options.provider]),
    nowMs: options.nowMs,
    fetchImpl: options.fetchImpl,
    defaultStatelessProvider: options.defaultStatelessProvider,
    runtimeResolver: options.runtimeResolver,
    runtimeListResolver: options.runtimeListResolver,
  });
  return all.get(options.provider)?.[0] ?? null;
}
