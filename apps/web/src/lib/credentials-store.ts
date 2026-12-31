// SPDX-License-Identifier: AGPL-3.0-only
import {
  bytesToBase64Url,
  CLOUDFLARE_ACCOUNT_ID_REGEX,
  decryptSecret,
  encryptSecret,
  fetchBoundedText,
  generateAesGcmMasterKeyBase64,
  MAX_CREDENTIALS_PER_USER,
  UPSTREAM_PROVIDER_IDS,
  type ComplianceGate,
  credentialQuotaSource,
  type QuotaSource,
  type UpstreamProviderId,
  type WiresealModel,
} from '@wireseal/shared';
import {
  account,
  apikey,
  createNeonHttpDb,
  user,
  userProviderCredentials,
  type ApiKeyScopePreset,
  type NeonHttpDb,
} from '@wireseal/db';
import { and, eq, notInArray, sql } from 'drizzle-orm';
import { readAdminPausedUsers } from './admin-controls';
import { getAuth } from './auth';
import { isRetiredCredential, RETIRED_PROVIDER_IDS } from './utils';
import { lockOAuthIdentity, lockUser, mutateForUser, readCommitted } from './user-mutation';
import {
  type CloudflareKvBinding,
  getCloudflareEnv,
  getCloudflareExecutionContext,
  getGatewayServiceBinding,
  readRuntimeEnvVar,
} from './runtime-env';

import { readPoolPreferences } from './pool-preferences';

export { readRuntimeEnvVar };

// Keep the fence separate from cached key data. Even re-enabling a key
// publishes a new generation so pre-disable writes cannot become valid again.
export async function invalidateGatewayApiKey(
  kv: CloudflareKvBinding | undefined, hash: string, enabled = false,
): Promise<boolean> {
  if (!kv || !hash) return false;
  const key = `apikey:revoked:sha256:${hash}`;
  const now = Date.now();
  const marker = `${enabled ? 'active' : 'revoked'}:${now}:${crypto.randomUUID()}`;
  const publish = () => kv.put(key, marker, { expirationTtl: 86_400 });
  try {
    await publish().catch(async () => {
      // A rapid disable/re-enable can hit KV's per-key write limit. Do
      // not retry an old operation over a newer observed marker.
      await new Promise((resolve) => setTimeout(resolve, 1000));
      const current = await kv.get(key, 'text').catch(() => null);
      if (!current || Number(current.split(':')[1]) < now ||
          (Number(current.split(':')[1]) === now && !enabled && current.startsWith('active:'))) {
        await publish();
      }
    });
  } finally {
    await Promise.all([kv.delete?.(`apikey:sha256:${hash}`), kv.delete?.(`apikey:${hash}`)]);
  }
  return true;
}

// Allocate versions under the same row lock in the portal and gateway. KV
// alone cannot atomically increment a counter when two writers race.
function bumpVaultGeneration(userId: string) {
  const key = `creds:gen:v1:${userId}`;
  return sql`
    INSERT INTO verification (id, identifier, value, expires_at)
    SELECT ${key}, ${key}, floor(extract(epoch FROM clock_timestamp()) * 1000)::bigint::text, now() + interval '1 day'
    WHERE EXISTS (SELECT 1 FROM saved)
    ON CONFLICT (id) DO UPDATE SET
      value = greatest(verification.value::bigint + 1, excluded.value::bigint)::text,
      expires_at = excluded.expires_at, updated_at = now()
    RETURNING value AS generation
  `;
}

export async function purgeUserCredentialCache(userId: string, generation: string): Promise<void> {
  const kv = (await getCloudflareEnv())?.GATEWAY_KV;
  if (!kv || !userId) return;
  const key = `creds:gen:v1:${userId}`;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const current = await kv.get(key, 'text').catch(() => null);
      if (Number(current) >= Number(generation)) break;
      await kv.put(key, generation, { expirationTtl: 86_400 });
      break;
    } catch {
      // A second mutation in the same second can hit the KV per-key write limit.
      if (!attempt) await new Promise((resolve) => setTimeout(resolve, 1000));
    }
  }
  await kv.delete?.(`creds:v1:${userId}`).catch(() => {});
}

/**
 * Fire-and-forget clears any stale Durable Object 402/429 cooldown on Gateway when a user
 * saves or refreshes a provider credential so newly topped-up or rotated keys recover immediately.
 */
export async function clearGatewayCredentialCooldown(
  userId: string,
  provider: string,
  keyLabel: string,
): Promise<void> {
  if (!userId || !provider) return;
  try {
    const [gateway, verifierSecret, internalSecret] = await Promise.all([
      getGatewayServiceBinding(),
      readRuntimeEnvVar('INTERNAL_VERIFIER_SECRET'),
      readRuntimeEnvVar('WIRESEAL_INTERNAL_SECRET'),
    ]);
    const secret = verifierSecret || internalSecret;
    if (!gateway || !secret) return;

    const reqPromise = gateway
      .fetch('https://wireseal-gateway.internal/v1/account/cooldowns/clear', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Wireseal-Internal-Secret': secret,
        },
        body: JSON.stringify({ userId, provider, keyLabel }),
        redirect: 'manual',
        signal: AbortSignal.timeout(2_500),
      })
      .then((res) => {
        if (res.status >= 300 && res.status < 400) {
          void res.body?.cancel().catch(() => {});
        }
      })
      .catch(() => undefined);

    const cfCtx = await getCloudflareExecutionContext();
    if (cfCtx) {
      cfCtx.waitUntil(reqPromise);
    } else {
      void reqPromise;
    }
  } catch {
    // Non-fatal fire-and-forget
  }
}

export type StoredCredentialType =
  | 'oauth-openrouter'
  | 'oauth-bazaarlink'
  | 'oauth-orcarouter'
  | 'oauth-kilo'
  | 'oauth-cloudflare'
  | 'oauth-kado'
  | 'oauth-pollinations'
  | 'zero-signup-cloud'
  | 'byok';

export type RefreshableOAuthProvider = 'kilo-gateway' | 'cloudflare-workers-ai' | 'kado';

const KILO_OAUTH_TOKEN_URL = 'https://uts.kiloapps.io/token';
const CLOUDFLARE_OAUTH_TOKEN_URL = 'https://dash.cloudflare.com/oauth2/token';
const KADO_OAUTH_TOKEN_URL = 'https://api.kado.so/oauth/token';
const KILO_OAUTH_DEFAULT_SCOPE = 'kilo-gateway:inference';
const KILO_OAUTH_DEFAULT_RESOURCE = 'https://ai-gateway.kilo.ai';
export const OAUTH_REFRESH_SKEW_MS = 60_000;
const OAUTH_REFRESH_TIMEOUT_MS = 10_000;

function isOAuthType(type: string, provider: string): boolean {
  const expected = provider === 'kilo-gateway' ? 'oauth-kilo'
    : provider === 'cloudflare-workers-ai' ? 'oauth-cloudflare' : 'oauth-kado';
  return type === 'oauth' || type.replace('_', '-') === expected;
}

function isRefreshableOAuthProvider(provider: string): provider is RefreshableOAuthProvider {
  return (
    provider === 'kilo-gateway' ||
    provider === 'cloudflare-workers-ai' ||
    provider === 'kado'
  );
}

/**
 * AES-256-GCM encrypted JSON credential envelope stored in `user_provider_credentials.ciphertext`
 * for rotating-refresh OAuth providers (`kilo-gateway`, `cloudflare-workers-ai`, `kado`).
 * Matches `apps/gateway/src/lib/auth.ts` byte-for-byte with `"__wiresealOAuth":1` serialized first.
 */
export interface StoredOAuthEnvelope {
  readonly __wiresealOAuth: 1;
  readonly provider: RefreshableOAuthProvider;
  readonly accessToken: string;
  readonly refreshToken?: string | null;
  readonly expiresAtMs: number;
  readonly clientId?: string;
  readonly resource?: string;
  readonly scope?: string;
  readonly accountId?: string;
}

export function serializeStoredOAuthEnvelope(envelope: StoredOAuthEnvelope): string {
  const ordered: Record<string, unknown> = {
    __wiresealOAuth: 1,
    provider: envelope.provider,
    accessToken: envelope.accessToken,
    refreshToken: envelope.refreshToken ?? null,
    expiresAtMs: envelope.expiresAtMs,
  };
  if (envelope.clientId) ordered.clientId = envelope.clientId;
  if (envelope.resource) ordered.resource = envelope.resource;
  if (envelope.scope) ordered.scope = envelope.scope;
  if (envelope.accountId) ordered.accountId = envelope.accountId;
  return JSON.stringify(ordered);
}

export function parseStoredOAuthEnvelope(raw: string): StoredOAuthEnvelope | null {
  const trimmed = raw.trim();
  if (
    !trimmed.startsWith('{') ||
    !trimmed.endsWith('}') ||
    !trimmed.includes('"__wiresealOAuth"')
  ) {
    return null;
  }
  let parsedRaw: unknown;
  try {
    parsedRaw = JSON.parse(trimmed);
  } catch {
    return null;
  }
  if (!parsedRaw || typeof parsedRaw !== 'object' || Array.isArray(parsedRaw)) {
    return null;
  }
  const parsed = parsedRaw as Partial<StoredOAuthEnvelope>;
  if (
    parsed.__wiresealOAuth !== 1 ||
    typeof parsed.provider !== 'string' ||
    !isRefreshableOAuthProvider(parsed.provider) ||
    typeof parsed.accessToken !== 'string' ||
    !parsed.accessToken.trim() ||
    typeof parsed.expiresAtMs !== 'number' ||
    !Number.isFinite(new Date(parsed.expiresAtMs).getTime())
  ) {
    return null;
  }
  return {
    __wiresealOAuth: 1,
    provider: parsed.provider,
    accessToken: parsed.accessToken.trim(),
    refreshToken:
      typeof parsed.refreshToken === 'string' && parsed.refreshToken.trim().length > 0
        ? parsed.refreshToken.trim()
        : null,
    expiresAtMs: parsed.expiresAtMs,
    ...(typeof parsed.clientId === 'string' && parsed.clientId.trim()
      ? { clientId: parsed.clientId.trim() }
      : {}),
    ...(typeof parsed.resource === 'string' && parsed.resource.trim()
      ? { resource: parsed.resource.trim() }
      : {}),
    ...(typeof parsed.scope === 'string' && parsed.scope.trim()
      ? { scope: parsed.scope.trim() }
      : {}),
    ...(typeof parsed.accountId === 'string' && parsed.accountId.trim()
      ? { accountId: parsed.accountId.trim() }
      : {}),
  };
}

export function formatOAuthEnvelopeSecret(envelope: StoredOAuthEnvelope): string {
  if (envelope.provider === 'cloudflare-workers-ai' && envelope.accountId) {
    return `${envelope.accountId}:${envelope.accessToken}`;
  }
  return envelope.accessToken;
}

export function extractUsableSecretFromDecrypted(raw: string): string {
  const envelope = parseStoredOAuthEnvelope(raw);
  if (!envelope) return raw.trim();
  return formatOAuthEnvelopeSecret(envelope);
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

/**
 * Refreshes an expired or near-expiry rotating OAuth envelope (`kilo-gateway`,
 * `cloudflare-workers-ai`, `kado`) against the provider's token endpoint.
 * Preserves existing `refreshToken` when omitted by the upstream (e.g. Cloudflare)
 * and captures rotated `refresh_token` values (e.g. Kilo Gateway).
 */
export async function refreshStoredOAuthEnvelope(options: {
  readonly envelope: StoredOAuthEnvelope;
  readonly fetchImpl?: typeof globalThis.fetch;
  readonly nowMs?: number;
}): Promise<StoredOAuthEnvelope | null> {
  const { envelope } = options;
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const nowMs = options.nowMs ?? Date.now();
  const refreshToken = envelope.refreshToken?.trim();
  if (!refreshToken) {
    return null;
  }

  let tokenUrl: string;
  const form = new URLSearchParams();
  form.set('grant_type', 'refresh_token');
  form.set('refresh_token', refreshToken);

  if (envelope.provider === 'kilo-gateway') {
    tokenUrl = (await readRuntimeEnvVar('KILO_OAUTH_TOKEN_URL')) || KILO_OAUTH_TOKEN_URL;
    if (envelope.clientId?.trim()) {
      form.set('client_id', envelope.clientId.trim());
    }
    form.set('scope', envelope.scope?.trim() || KILO_OAUTH_DEFAULT_SCOPE);
    form.set('resource', envelope.resource?.trim() || KILO_OAUTH_DEFAULT_RESOURCE);
  } else if (envelope.provider === 'cloudflare-workers-ai') {
    const [envTokenUrl, envClientId, envClientSecret] = await Promise.all([
      readRuntimeEnvVar('CLOUDFLARE_OAUTH_TOKEN_URL'),
      readRuntimeEnvVar('CLOUDFLARE_OAUTH_CLIENT_ID'),
      readRuntimeEnvVar('CLOUDFLARE_OAUTH_CLIENT_SECRET'),
    ]);
    tokenUrl = envTokenUrl || CLOUDFLARE_OAUTH_TOKEN_URL;
    const effectiveClientId = envelope.clientId?.trim() || envClientId;
    if (effectiveClientId) {
      form.set('client_id', effectiveClientId);
    }
    if (envClientSecret) {
      form.set('client_secret', envClientSecret);
    }
    if (envelope.scope?.trim()) {
      form.set('scope', envelope.scope.trim());
    }
  } else {
    const [envTokenUrl, envClientId, envClientSecret] = await Promise.all([
      readRuntimeEnvVar('KADO_OAUTH_TOKEN_URL'),
      readRuntimeEnvVar('KADO_OAUTH_CLIENT_ID'),
      readRuntimeEnvVar('KADO_OAUTH_CLIENT_SECRET'),
    ]);
    tokenUrl = envTokenUrl || KADO_OAUTH_TOKEN_URL;
    const effectiveClientId = envelope.clientId?.trim() || envClientId;
    if (effectiveClientId) {
      form.set('client_id', effectiveClientId);
    }
    if (envClientSecret) {
      form.set('client_secret', envClientSecret);
    }
    if (envelope.scope?.trim()) {
      form.set('scope', envelope.scope.trim());
    }
  }

  let json: RawOAuthRefreshResponse;
  try {
    const { response, rawResponseBody } = await fetchBoundedText(fetchImpl, tokenUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
      },
      body: form.toString(),
    }, { timeoutMs: OAUTH_REFRESH_TIMEOUT_MS, maxBytes: 256 * 1024 });
    if (!response.ok) return null;
    const decoded: unknown = JSON.parse(rawResponseBody);
    if (!decoded || typeof decoded !== 'object' || Array.isArray(decoded)) return null;
    json = decoded as RawOAuthRefreshResponse;
  } catch {
    return null;
  }

  let newAccessToken = typeof json.access_token === 'string' ? json.access_token.trim() : '';
  let expiry = json.expires_in;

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
    }
    expiry = issued?.expires_in ?? expiry;
  }

  const expiresInSec = expiry === undefined || expiry === null ? 3600
    : typeof expiry === 'number' || typeof expiry === 'string' ? Number(expiry) : NaN;
  const expiresAtMs = nowMs + Math.round(expiresInSec * 1000);
  if (!newAccessToken || expiresAtMs <= nowMs || !Number.isFinite(new Date(expiresAtMs).getTime())) {
    return null;
  }

  const rotatedRefreshToken =
    typeof json.refresh_token === 'string' && json.refresh_token.trim().length > 0
      ? json.refresh_token.trim()
      : refreshToken;

  return {
    __wiresealOAuth: 1,
    provider: envelope.provider,
    accessToken: newAccessToken,
    refreshToken: rotatedRefreshToken,
    expiresAtMs,
    ...(envelope.clientId ? { clientId: envelope.clientId } : {}),
    ...(envelope.resource ? { resource: envelope.resource } : {}),
    ...(typeof json.scope === 'string' && json.scope.trim()
      ? { scope: json.scope.trim() }
      : envelope.scope
        ? { scope: envelope.scope }
        : {}),
    ...(envelope.accountId ? { accountId: envelope.accountId } : {}),
  };
}

export type CloudflareAccountDiscoveryResult =
  | { readonly ok: true; readonly accountId: string; readonly accountName: string | null }
  | {
      readonly ok: false;
      readonly status: number;
      readonly error: string;
      readonly code?: 'multiple_accounts' | 'invalid_account_id';
      readonly accountCount?: number;
    };

/**
 * Discovers the single 32-hex Cloudflare Account ID for an API token or OAuth access token
 * via `GET https://api.cloudflare.com/client/v4/accounts`. Fails closed with HTTP 409 if the
 * token can access multiple accounts and no `preferredAccountId` is explicitly specified, so
 * Wireseal never silently binds a Paid account (Workers spend limits exclude Workers AI).
 * Validates `accountId` strictly against `CLOUDFLARE_ACCOUNT_ID_REGEX` (`^[a-f0-9]{32}$`).
 */
export async function discoverCloudflareAccountId(
  apiToken: string,
  timeoutMs = 5_000,
  signal?: AbortSignal,
  preferredAccountId?: string | null,
): Promise<CloudflareAccountDiscoveryResult> {
  const trimmedToken = apiToken.trim();
  if (!trimmedToken || trimmedToken.length < 8) {
    return { ok: false, status: 400, error: 'Invalid Cloudflare API token.' };
  }
  const normalizedPreferred = preferredAccountId?.trim().toLowerCase() || null;
  if (normalizedPreferred && !CLOUDFLARE_ACCOUNT_ID_REGEX.test(normalizedPreferred)) {
    return {
      ok: false,
      status: 400,
      code: 'invalid_account_id',
      error: 'Cloudflare account_id must be a 32-character lowercase hexadecimal string.',
    };
  }
  try {
    const { response: res, rawResponseBody } = await fetchBoundedText(
      fetch,
      'https://api.cloudflare.com/client/v4/accounts?per_page=50',
      {
        method: 'GET',
        signal,
        headers: {
          Authorization: `Bearer ${trimmedToken}`,
          Accept: 'application/json',
        },
      },
      { timeoutMs, maxBytes: 256 * 1024 },
    );
    if (res.status >= 300 && res.status < 400) {
      return {
        ok: false,
        status: 502,
        error: 'Cloudflare API redirect blocked for token safety.',
      };
    }
    if (res.status === 401 || res.status === 403) {
      return {
        ok: false,
        status: res.status,
        error:
          'Cloudflare token rejected or missing Account:Read permission for auto-discovery. Grant Account:Read or paste "<accountId>:<apiToken>".',
      };
    }
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        error: `Cloudflare account discovery failed (HTTP ${res.status}). You can also paste "<accountId>:<apiToken>" directly.`,
      };
    }
    const json = JSON.parse(rawResponseBody) as {
      readonly result?: ReadonlyArray<{ readonly id?: unknown; readonly name?: unknown }>;
      readonly result_info?: { readonly total_count?: unknown };
    };
    const accounts = Array.isArray(json.result) ? json.result : [];
    const validAccounts: Array<{ readonly accountId: string; readonly accountName: string | null }> = [];
    const seenIds = new Set<string>();
    for (const acct of accounts) {
      if (typeof acct?.id !== 'string') continue;
      const candidate = acct.id.trim().toLowerCase();
      if (!CLOUDFLARE_ACCOUNT_ID_REGEX.test(candidate) || seenIds.has(candidate)) continue;
      seenIds.add(candidate);
      const accountName =
        typeof acct.name === 'string' && acct.name.trim().length > 0
          ? acct.name.trim().slice(0, 80)
          : null;
      validAccounts.push({ accountId: candidate, accountName });
    }
    const totalCountRaw = json.result_info?.total_count;
    const totalCount =
      typeof totalCountRaw === 'number' && Number.isFinite(totalCountRaw) && totalCountRaw > 0
        ? Math.floor(totalCountRaw)
        : validAccounts.length;

    if (normalizedPreferred) {
      const matched = validAccounts.find((a) => a.accountId === normalizedPreferred);
      if (matched) {
        return { ok: true, accountId: matched.accountId, accountName: matched.accountName };
      }
      return {
        ok: false,
        status: 400,
        code: 'invalid_account_id',
        error:
          'Selected Cloudflare account_id was not found in this token’s accessible accounts. Verify the 32-hex Free account ID or paste "<freeAccountId>:<apiToken>".',
      };
    }

    if (validAccounts.length > 1 || totalCount > 1) {
      const count = Math.max(validAccounts.length, totalCount);
      return {
        ok: false,
        status: 409,
        code: 'multiple_accounts',
        accountCount: count,
        error: `Multiple Cloudflare accounts (${count}) are accessible on this credential. Wireseal refuses to auto-pick accounts[0] because Cloudflare Workers spend limits exclude Workers AI and Paid accounts incur overage above 10,000 Neurons/day. Paste "<freeAccountId>:<apiToken>" for a Free account, or pass ?account_id=<32-hex-free-account-id> to Cloudflare OAuth.`,
      };
    }

    if (validAccounts.length === 1) {
      return {
        ok: true,
        accountId: validAccounts[0]!.accountId,
        accountName: validAccounts[0]!.accountName,
      };
    }

    return {
      ok: false,
      status: 400,
      error:
        'No Cloudflare account found for this token. Ensure Account:Read is enabled or paste "<accountId>:<apiToken>" directly.',
    };
  } catch {
    return {
      ok: false,
      status: 502,
      error:
        'Cloudflare account discovery timed out or failed. Paste "<accountId>:<apiToken>" directly or retry.',
    };
  }
}

export interface StoredCredentialSummary {
  readonly id: string;
  readonly provider: UpstreamProviderId | string;
  readonly keyLabel: string;
  readonly credentialType: StoredCredentialType;
  readonly keyHint: string;
  readonly complianceGate: string | null;
  readonly complianceAttestedAt: string | null;
  readonly expiresAt: string | null;
  readonly updatedAt: string;
}

export interface CredentialActor {
  readonly userId: string;
  readonly isDemo: boolean;
  readonly email?: string | null;
  readonly emailVerified?: boolean;
}

/**
 * Revokes every gateway KV cache entry for a deleted user (all API key hashes + credential vault).
 */
export async function revokeAllUserGatewayCaches(
  db: NeonHttpDb,
  userId: string,
): Promise<void> {
  if (!userId) return;
  const kv = (await getCloudflareEnv())?.GATEWAY_KV;
  if (!kv) return;
  try {
    const keyRows = await db
      .select({ key: apikey.key })
      .from(apikey)
      .where(eq(apikey.userId, userId));
    await Promise.all([
      ...keyRows.map((row) => invalidateGatewayApiKey(kv, row.key, false)),
      purgeUserCredentialCache(userId, String(Date.now() + 60_000)),
    ]);
  } catch {
    // Best-effort KV purge before DB cascade delete.
  }
}

export interface MaskedApiKeyRecord {
  readonly id: string;
  readonly name: string;
  readonly start: string;
  readonly prefix: string;
  readonly enabled: boolean;
  readonly createdAt: string;
  readonly lastRequest: string | null;
  readonly requestCount: number;
  readonly expiresAt: string | null;
  readonly rateLimitMax: number;
  readonly rateLimitRpd?: number | null;
  readonly rateLimitTpd?: number | null;
  readonly zdrOnly: boolean;
  readonly scopePreset: ApiKeyScopePreset;
  readonly allowedModels: readonly string[];
  readonly redactSecrets: boolean;
  readonly compactContext: boolean;
  readonly cacheEnabled: boolean;
  readonly kvPurged?: boolean;
}

export const DEMO_SESSION_COOKIE_NAME = 'wireseal_demo_session';

declare global {
  var __wiresealDemoCredentials: Map<string, StoredCredentialSummary[]> | undefined;
  var __wiresealDemoKeys: Map<string, MaskedApiKeyRecord[]> | undefined;
  var __wiresealFallbackMasterKey: string | undefined;
}

function computeCredentialKeyHint(
  provider: string,
  secret: string,
  oauthEnvelope: StoredOAuthEnvelope | null,
): string {
  if (oauthEnvelope) {
    if (oauthEnvelope.provider === 'cloudflare-workers-ai' && oauthEnvelope.accountId) {
      return `cf:${oauthEnvelope.accountId.slice(0, 6)}...${oauthEnvelope.accountId.slice(-4)}`;
    }
    if (oauthEnvelope.accessToken.length >= 12) {
      return `oauth:${oauthEnvelope.accessToken.slice(0, 4)}...${oauthEnvelope.accessToken.slice(-4)}`;
    }
    return `oauth:${oauthEnvelope.provider}`;
  }
  if (provider === 'aihorde' && secret === '0000000000') {
    return '0000000000 (anonymous)';
  }
  if (provider === 'blockrun' && secret.toLowerCase() === 'keyless') {
    return 'keyless (free pool)';
  }
  if (secret.length >= 12) {
    return `${secret.slice(0, 6)}...${secret.slice(-4)}`;
  }
  return `${secret.slice(0, 3)}••••`;
}

export function getDemoCredsStore(): Map<string, StoredCredentialSummary[]> {
  if (!globalThis.__wiresealDemoCredentials) {
    globalThis.__wiresealDemoCredentials = new Map();
  }
  return globalThis.__wiresealDemoCredentials;
}

export function getDemoKeysStore(): Map<string, MaskedApiKeyRecord[]> {
  if (!globalThis.__wiresealDemoKeys) {
    globalThis.__wiresealDemoKeys = new Map();
  }
  return globalThis.__wiresealDemoKeys;
}

export function normalizeKeyLabel(raw: string | undefined | null): string {
  if (!raw) return 'primary';
  let cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-');
  while (cleaned.startsWith('-')) cleaned = cleaned.slice(1);
  while (cleaned.endsWith('-')) cleaned = cleaned.slice(0, -1);
  return cleaned.slice(0, 32) || 'primary';
}

function readCookieValue(cookieHeader: string | null, name: string): string | null {
  if (!cookieHeader) return null;
  for (const rawPair of cookieHeader.split(';')) {
    const idx = rawPair.indexOf('=');
    if (idx <= 0) continue;
    const key = rawPair.slice(0, idx).trim();
    if (key === name) {
      return rawPair.slice(idx + 1).trim();
    }
  }
  return null;
}

function extractHostnamesFromHeader(rawHost: string | null | undefined): string[] {
  if (!rawHost) return [];
  const parts = rawHost
    .split(',')
    .map((segment) => segment.trim().toLowerCase())
    .filter((segment) => segment.length > 0);
  const hosts: string[] = [];
  for (const part of parts) {
    if (/\s/.test(part)) {
      hosts.push('invalid');
      continue;
    }
    const withoutPort =
      part === '::1'
        ? '::1'
        : part.startsWith('[')
          ? part.includes(']')
            ? part.slice(0, part.indexOf(']') + 1)
            : 'invalid'
          : (part.split(':')[0] ?? '');
    hosts.push(withoutPort || 'invalid');
  }
  return hosts;
}

function isLocalLoopbackHost(hostname: string): boolean {
  const lower = hostname.trim().toLowerCase();
  return (
    lower === 'localhost' ||
    lower === '127.0.0.1' ||
    lower === '::1' ||
    lower === '[::1]'
  );
}

function inferRequestUrlFromHeaders(reqHeaders?: Headers | null): URL | undefined {
  if (!reqHeaders) return undefined;
  // Never trust spoofable X-Forwarded-Host headers when inferring request URLs.
  const rawHost = reqHeaders.get('host')?.trim();
  if (!rawHost) return undefined;
  const hostNoPort = extractHostnamesFromHeader(rawHost)[0] ?? null;
  const proto = hostNoPort && isLocalLoopbackHost(hostNoPort) ? 'http' : 'https';
  const formattedHost = rawHost === '::1' ? '[::1]' : rawHost;
  try {
    return new URL(`${proto}://${formattedHost}`);
  } catch {
    return undefined;
  }
}

/**
 * Strictly guards local demo session issuance and acceptance.
 * Returns `true` ONLY when:
 * - `DATABASE_URL` is unset
 * - Runtime `ENVIRONMENT` / `VERCEL_ENV` is NOT `production`, `staging`, or `preview`
 * - Hostname (across `requestUrl`, `Host`, and `X-Forwarded-Host`) is strictly `localhost` or `127.0.0.1`
 */
export async function isLocalDemoAllowed(
  reqHeaders?: Headers | null,
  requestUrl?: URL | null,
): Promise<boolean> {
  const databaseUrl = await readRuntimeEnvVar('DATABASE_URL');
  if (databaseUrl) return false;

  const [runtimeEnv, vercelEnv] = await Promise.all([
    readRuntimeEnvVar('ENVIRONMENT'),
    readRuntimeEnvVar('VERCEL_ENV'),
  ]);
  const normalizedRuntimeEnv = runtimeEnv?.toLowerCase();
  const normalizedVercelEnv = vercelEnv?.toLowerCase();
  if (
    normalizedRuntimeEnv === 'production' ||
    normalizedRuntimeEnv === 'staging' ||
    normalizedVercelEnv === 'production' ||
    normalizedVercelEnv === 'preview'
  ) {
    return false;
  }

  const hostCandidates: string[] = [];
  if (requestUrl?.hostname) {
    hostCandidates.push(requestUrl.hostname.toLowerCase());
  }
  hostCandidates.push(...extractHostnamesFromHeader(reqHeaders?.get('host')));
  hostCandidates.push(...extractHostnamesFromHeader(reqHeaders?.get('x-forwarded-host')));

  if (hostCandidates.length === 0) return false;
  return hostCandidates.every((host) => isLocalLoopbackHost(host));
}

/**
 * Resolves the 32-byte AES-256-GCM vault/PKCE master key.
 * Fails closed (`null`) if persisting to a real Neon Postgres DB or running in production/staging
 * without `WIRESEAL_BYOK_MASTER_KEY`.
 */
export async function getVaultMasterKey(isDemo: boolean): Promise<string | null> {
  const configured = await readRuntimeEnvVar('WIRESEAL_BYOK_MASTER_KEY');
  if (configured) return configured;
  if (!isDemo) {
    return null;
  }
  const [databaseUrl, runtimeEnv, vercelEnv] = await Promise.all([
    readRuntimeEnvVar('DATABASE_URL'),
    readRuntimeEnvVar('ENVIRONMENT'),
    readRuntimeEnvVar('VERCEL_ENV'),
  ]);
  const normalizedRuntimeEnv = runtimeEnv?.toLowerCase();
  const normalizedVercelEnv = vercelEnv?.toLowerCase();
  if (
    databaseUrl ||
    normalizedRuntimeEnv === 'production' ||
    normalizedRuntimeEnv === 'staging' ||
    normalizedVercelEnv === 'production' ||
    normalizedVercelEnv === 'preview'
  ) {
    return null;
  }
  if (!globalThis.__wiresealFallbackMasterKey) {
    const generated = await generateAesGcmMasterKeyBase64();
    globalThis.__wiresealFallbackMasterKey ??= generated;
  }
  return globalThis.__wiresealFallbackMasterKey;
}

/**
 * Resolves the authenticated Wireseal user session.
 */
export async function resolveCredentialActor(
  reqHeaders: Headers,
  options?: {
    readonly requestUrl?: URL;
    readonly allowLocalhostOAuthFallback?: boolean;
    readonly disableCookieCache?: boolean;
  },
): Promise<CredentialActor | null> {
  const effectiveRequestUrl = options?.requestUrl ?? inferRequestUrlFromHeaders(reqHeaders);

  try {
    const authInstance = await getAuth(effectiveRequestUrl);
    const session = await authInstance.api.getSession({
      headers: reqHeaders,
      ...(options?.disableCookieCache ? { query: { disableCookieCache: true } } : {}),
    });
    if (session?.user?.id) {
      const pausedUsers = await readAdminPausedUsers();
      if (pausedUsers.has(session.user.id)) {
        return null;
      }
      return {
        userId: session.user.id,
        isDemo: false,
        ...(typeof session.user.email === 'string'
          ? {
              email: session.user.email,
              emailVerified: Boolean(session.user.emailVerified),
            }
          : {}),
      };
    }
  } catch {
    // Fall through cleanly
  }

  if (await isLocalDemoAllowed(reqHeaders, options?.requestUrl)) {
    if (
      reqHeaders.get('x-wireseal-demo-session') === '1' ||
      readCookieValue(reqHeaders.get('cookie'), DEMO_SESSION_COOKIE_NAME) === '1'
    ) {
      return { userId: 'demo-user-local', isDemo: true };
    }
    if (options?.allowLocalhostOAuthFallback) {
      return { userId: 'demo-user-local', isDemo: true };
    }
  }

  return null;
}

export function normalizeCredentialType(raw: string): StoredCredentialType {
  switch (raw) {
    case 'oauth-openrouter':
    case 'oauth-bazaarlink':
    case 'oauth-orcarouter':
    case 'oauth-kilo':
    case 'oauth-cloudflare':
    case 'oauth-kado':
    case 'oauth-pollinations':
    case 'zero-signup-cloud':
    case 'byok':
      return raw;
    default:
      return 'byok';
  }
}

export function mapCredentialTypeToQuotaSource(credentialType: string): QuotaSource {
  switch (credentialType) {
    case 'oauth-openrouter':
      return 'oauth-openrouter';
    case 'oauth-bazaarlink':
      return 'oauth-bazaarlink';
    case 'oauth-orcarouter':
      return 'oauth-orcarouter';
    case 'oauth-kilo':
      return 'oauth-kilo';
    case 'oauth-cloudflare':
      return 'oauth-cloudflare';
    case 'oauth-kado':
      return 'oauth-kado';
    case 'oauth-pollinations':
      return 'oauth-pollinations';
    case 'zero-signup-cloud':
      return 'zero-signup-cloud';
    default:
      return 'byok';
  }
}

export async function listUserCredentials(
  actor: CredentialActor,
): Promise<StoredCredentialSummary[]> {
  const databaseUrl = await readRuntimeEnvVar('DATABASE_URL');
  if (!actor.isDemo) {
    if (!databaseUrl) {
      return [];
    }
    const db = createNeonHttpDb(databaseUrl);
    const rows = await db
      .select({
        id: userProviderCredentials.id,
        provider: userProviderCredentials.provider,
        keyLabel: userProviderCredentials.keyLabel,
        credentialType: userProviderCredentials.credentialType,
        keyHint: userProviderCredentials.keyHint,
        complianceGate: userProviderCredentials.complianceGate,
        complianceAttestedAt: userProviderCredentials.complianceAttestedAt,
        expiresAt: userProviderCredentials.expiresAt,
        updatedAt: userProviderCredentials.updatedAt,
      })
      .from(userProviderCredentials)
      .where(eq(userProviderCredentials.userId, actor.userId));

    return rows
      .map((r) => ({
        id: r.id,
        provider: r.provider,
        keyLabel: normalizeKeyLabel(r.keyLabel),
        credentialType: normalizeCredentialType(r.credentialType),
        keyHint: r.keyHint ?? 'encrypted',
        complianceGate: r.complianceGate,
        complianceAttestedAt: r.complianceAttestedAt ? r.complianceAttestedAt.toISOString() : null,
        expiresAt: r.expiresAt ? r.expiresAt.toISOString() : null,
        updatedAt: r.updatedAt.toISOString(),
      }))
      .sort((a, b) => {
        if (a.provider !== b.provider) return a.provider.localeCompare(b.provider);
        const aPrimary = a.keyLabel === 'primary' ? 0 : 1;
        const bPrimary = b.keyLabel === 'primary' ? 0 : 1;
        if (aPrimary !== bPrimary) return aPrimary - bPrimary;
        return a.keyLabel.localeCompare(b.keyLabel);
      });
  }

  return getDemoCredsStore().get(actor.userId) ?? [];
}

export interface UpsertCredentialInput {
  /** Automatically suggested labels must never replace a concurrent or unseen slot. */
  readonly createOnly?: boolean;
  /** Signed-out logins must prove their predicted user ID inside the write transaction. */
  readonly accountLink?: {
    readonly newLinkId: string | null;
    readonly login?: {
      readonly create: boolean;
      readonly email: string;
      readonly emailVerified: boolean;
      readonly collisionEmail: string;
      readonly name: string;
      readonly image: string | null;
    };
    readonly accountId: string;
    readonly scope: string | null;
  };
  readonly actor: CredentialActor;
  readonly provider: UpstreamProviderId;
  readonly keyLabel?: string;
  readonly credentialType: StoredCredentialType;
  readonly secret: string;
  readonly complianceGate: ComplianceGate | null;
  readonly expiresAt?: Date | null;
}

export type UpsertCredentialResult =
  | {
      readonly ok: true;
      readonly credential: StoredCredentialSummary & { readonly encryption: 'AES-256-GCM' };
    }
  | { readonly ok: false; readonly status: 400 | 409 | 503; readonly error: string };

const slotOccupied = {
  ok: false,
  status: 409,
  error: 'This key slot is already in use. Refresh the list or choose a different label.',
} as const;

const credentialLimitReached = {
  ok: false,
  status: 400,
  error: `Maximum of ${MAX_CREDENTIALS_PER_USER} stored provider credentials per account reached. Remove an unused key slot before adding another.`,
} as const;

export async function upsertEncryptedCredential(
  input: UpsertCredentialInput,
): Promise<UpsertCredentialResult> {
  if (input.createOnly && input.accountLink) {
    return { ok: false, status: 400, error: 'Account links require a named credential update.' };
  }
  const masterKey = await getVaultMasterKey(input.actor.isDemo);
  if (!masterKey) {
    return {
      ok: false,
      status: 503,
      error:
        'Encrypted BYOK vault is unavailable: WIRESEAL_BYOK_MASTER_KEY must be configured when DATABASE_URL is active.',
    };
  }

  const keyLabel = normalizeKeyLabel(input.keyLabel);
  const aad =
    keyLabel === 'primary'
      ? `${input.actor.userId}:${input.provider}`
      : `${input.actor.userId}:${input.provider}:${keyLabel}`;
  const oauthEnvelope = parseStoredOAuthEnvelope(input.secret);
  if ((oauthEnvelope && (oauthEnvelope.provider !== input.provider ||
      !isOAuthType(input.credentialType, input.provider))) ||
      (!oauthEnvelope && input.secret.includes('"__wiresealOAuth"'))) {
    return { ok: false, status: 400, error: 'Invalid OAuth credential for this provider.' };
  }
  const envelope = await encryptSecret(input.secret, masterKey, aad);
  const keyHint = computeCredentialKeyHint(input.provider, input.secret, oauthEnvelope);
  const now = new Date();
  const expiresAtDate = input.expiresAt ?? null;
  const randomIdBytes = new Uint8Array(new ArrayBuffer(12));
  globalThis.crypto.getRandomValues(randomIdBytes);
  let id = `cred_${bytesToBase64Url(randomIdBytes)}`;

  const databaseUrl = await readRuntimeEnvVar('DATABASE_URL');
  if (!input.actor.isDemo) {
    if (!databaseUrl) {
      return {
        ok: false,
        status: 503,
        error: 'Encrypted BYOK vault is unavailable: DATABASE_URL is not configured.',
      };
    }
    const db = createNeonHttpDb(databaseUrl);
    const { userId } = input.actor;
    const { provider, accountLink } = input;

    // Mirror isRetiredCredential, including legacy Z AI slots without consent.
    // Replacing an active slot is legal even on accounts already above the cap.
    const capacity = sql`
      WITH active AS (
        SELECT provider, key_label FROM ${userProviderCredentials}
        WHERE user_id = ${userId}
          AND ${notInArray(userProviderCredentials.provider, [...RETIRED_PROVIDER_IDS])}
          AND (provider <> 'z-ai' OR
               (compliance_gate = 'z-ai-regional-non-zdr' AND compliance_attested_at IS NOT NULL))
      )
      SELECT 1 WHERE (SELECT count(*) FROM active) < ${MAX_CREDENTIALS_PER_USER}
        OR EXISTS (SELECT 1 FROM active WHERE provider = ${provider} AND key_label = ${keyLabel})
    `;
    const upsert = sql`
      INSERT INTO ${userProviderCredentials} (
        id, user_id, provider, key_label, credential_type, ciphertext, iv, auth_tag, key_hint,
        compliance_gate, compliance_attested_at, expires_at, created_at, updated_at
      )
      SELECT ${id}, ${userId}, ${provider}, ${keyLabel}, ${input.credentialType},
             ${envelope.ciphertext}, ${envelope.iv}, ${envelope.authTag}, ${keyHint},
             ${input.complianceGate}, ${input.complianceGate ? now.toISOString() : null},
             ${expiresAtDate?.toISOString() ?? null}, ${now.toISOString()}, ${now.toISOString()}
      FROM permitted
      ON CONFLICT (user_id, provider, key_label) DO ${input.createOnly ? sql`NOTHING` : sql`UPDATE SET
        credential_type = excluded.credential_type, ciphertext = excluded.ciphertext,
        iv = excluded.iv, auth_tag = excluded.auth_tag, key_hint = excluded.key_hint,
        compliance_gate = excluded.compliance_gate, compliance_attested_at = excluded.compliance_attested_at,
        expires_at = excluded.expires_at, updated_at = excluded.updated_at`}
      RETURNING id
    `;

    let generation: string;
    if (accountLink?.login) {
      const { login, accountId, newLinkId, scope } = accountLink;
      // Neon HTTP batches are a single transaction. Lock first, then take a
      // fresh snapshot for identity, verified email and capacity checks.
      const [, , , result] = await db.batch([
        readCommitted(db),
        lockOAuthIdentity(db, provider, accountId),
        lockUser(db, userId),
        db.execute<{ id: string | null; available: boolean; generation: string }>(sql`
          WITH slot AS (${capacity}), linked AS (
            SELECT DISTINCT user_id FROM ${account}
            WHERE provider_id = ${provider} AND account_id = ${accountId} LIMIT 2
          ), email_owner AS (
            SELECT id, email_verified FROM ${user} WHERE email = ${login.email}
          ), candidate AS (
            SELECT 1 FROM slot WHERE
              (SELECT count(*) FROM linked) = 1 AND EXISTS (SELECT 1 FROM linked WHERE user_id = ${userId})
              OR (NOT EXISTS (SELECT 1 FROM linked) AND ${newLinkId !== null} AND (
                (${login.create} AND NOT EXISTS (
                  SELECT 1 FROM email_owner WHERE email_verified AND ${login.emailVerified}
                )) OR (${!login.create && login.emailVerified} AND EXISTS (
                  SELECT 1 FROM email_owner WHERE email_verified AND id = ${userId}
                ))
              ))
          ), created AS (
            INSERT INTO ${user} (id, name, email, email_verified, image, created_at, updated_at)
            SELECT ${userId}, ${login.name},
                   CASE WHEN EXISTS (SELECT 1 FROM email_owner) THEN ${login.collisionEmail} ELSE ${login.email} END,
                   ${login.emailVerified} AND NOT EXISTS (SELECT 1 FROM email_owner),
                   ${login.image}, statement_timestamp(), statement_timestamp()
            FROM candidate WHERE ${login.create} AND NOT EXISTS (SELECT 1 FROM linked)
            RETURNING id
          ), attached AS (
            INSERT INTO ${account} (id, account_id, provider_id, user_id, scope, created_at, updated_at)
            SELECT ${newLinkId}, ${accountId}, ${provider}, ${userId}, ${scope},
                   statement_timestamp(), statement_timestamp()
            FROM candidate WHERE NOT EXISTS (SELECT 1 FROM linked)
              AND (${!login.create} OR EXISTS (SELECT 1 FROM created WHERE id = ${userId}))
            RETURNING user_id, account_id, provider_id
          ), relinked AS (
            UPDATE ${account} SET scope = ${scope}, updated_at = statement_timestamp()
            WHERE provider_id = ${provider} AND account_id = ${accountId} AND user_id = ${userId}
              AND EXISTS (SELECT 1 FROM candidate)
            RETURNING user_id, account_id, provider_id
          ), permitted AS (
            SELECT 1 FROM (SELECT * FROM attached UNION ALL SELECT * FROM relinked) AS owner
            WHERE user_id = ${userId} AND provider_id = ${provider} AND account_id = ${accountId}
            LIMIT 1
          ), saved AS (${upsert}), bumped AS (${bumpVaultGeneration(userId)})
          SELECT (SELECT id FROM saved) AS id, (SELECT generation FROM bumped) AS generation,
            EXISTS (SELECT 1 FROM slot) AS available,
            -- A trigger suppressing or redirecting a write must abort the whole transaction.
            1 / CASE WHEN EXISTS (SELECT 1 FROM candidate) AND NOT EXISTS (SELECT 1 FROM saved)
                     THEN 0 ELSE 1 END AS committed
        `),
      ]);
      const saved = result.rows[0];
      if (!saved?.available) return credentialLimitReached;
      if (!saved.id) return { ok: false, status: 409, error: 'Provider account ownership changed.' };
      id = saved.id;
      generation = saved.generation;
    } else if (accountLink) {
      const match = and(eq(account.providerId, provider), eq(account.accountId, accountLink.accountId));
      // Only a confirmed owner may write the slot. RETURNING ties the
      // credential to the exact link created or matched in this transaction.
      const [, , , result, owners] = await db.batch([
        readCommitted(db),
        lockOAuthIdentity(db, provider, accountLink.accountId),
        lockUser(db, userId),
        db.execute<{ id: string | null; available: boolean; generation: string }>(sql`
          WITH slot AS (${capacity}), linked AS (
            SELECT DISTINCT user_id FROM ${account} WHERE ${match} LIMIT 2
          ), existing_user_provider AS (
            SELECT id FROM ${account}
            WHERE provider_id = 'kado' AND ${provider === 'kado'} AND user_id = ${userId}
              AND ${accountLink.newLinkId !== null}
              AND NOT EXISTS (SELECT 1 FROM linked)
            ORDER BY updated_at DESC
            LIMIT 1
          ), attached AS (
            INSERT INTO ${account} (id, account_id, provider_id, user_id, scope, created_at, updated_at)
            SELECT ${accountLink.newLinkId}, ${accountLink.accountId}, ${provider}, ${userId}, ${accountLink.scope},
                   statement_timestamp(), statement_timestamp()
            FROM slot
            WHERE ${accountLink.newLinkId !== null}
              AND NOT EXISTS (SELECT 1 FROM linked)
              AND NOT EXISTS (SELECT 1 FROM existing_user_provider)
            RETURNING user_id
          ), updated_user_provider AS (
            UPDATE ${account}
            SET account_id = ${accountLink.accountId}, scope = ${accountLink.scope}, updated_at = statement_timestamp()
            WHERE id = (SELECT id FROM existing_user_provider)
              AND ${provider === 'kado'}
              AND ${accountLink.newLinkId !== null}
              AND user_id = ${userId}
              AND EXISTS (SELECT 1 FROM slot)
            RETURNING user_id
          ), relinked AS (
            UPDATE ${account} SET scope = ${accountLink.scope}, updated_at = statement_timestamp()
            WHERE ${match} AND user_id = ${userId} AND (SELECT count(*) FROM linked) = 1
              AND EXISTS (SELECT 1 FROM slot)
            RETURNING user_id
          ), permitted AS (
            SELECT 1 WHERE EXISTS (SELECT 1 FROM attached WHERE user_id = ${userId})
                        OR EXISTS (SELECT 1 FROM updated_user_provider WHERE user_id = ${userId})
                        OR EXISTS (SELECT 1 FROM relinked WHERE user_id = ${userId})
          ), saved AS (${upsert}), bumped AS (${bumpVaultGeneration(userId)})
          SELECT (SELECT id FROM saved) AS id, (SELECT generation FROM bumped) AS generation,
            EXISTS (SELECT 1 FROM slot) AS available
        `),
        db.selectDistinct({ userId: account.userId }).from(account).where(match).limit(2),
      ]);
      const saved = result.rows[0];
      if (!saved?.available) return credentialLimitReached;
      if (!saved.id || owners.length !== 1 || owners[0]?.userId !== userId) {
        return { ok: false, status: 409, error: 'Unable to confirm provider account ownership.' };
      }
      id = saved.id;
      generation = saved.generation;
    } else {
      const [saved] = await mutateForUser<{ id: string | null; generation: string | null }>(db, userId, sql`
        WITH permitted AS (${capacity}), saved AS (${upsert}), bumped AS (${bumpVaultGeneration(userId)})
        SELECT (SELECT id FROM saved) AS id, (SELECT generation FROM bumped) AS generation FROM permitted
      `);
      if (!saved) return credentialLimitReached;
      if (!saved.id || !saved.generation) return slotOccupied;
      id = saved.id;
      generation = saved.generation;
    }
    await purgeUserCredentialCache(userId, generation);
  } else {
    const slots = getDemoCredsStore().get(input.actor.userId) ?? [];
    const current = slots.find((c) => c.provider === input.provider && c.keyLabel === keyLabel);
    if (input.createOnly && current) return slotOccupied;
    if (
      (!current || isRetiredCredential(current)) &&
      slots.filter((c) => !isRetiredCredential(c)).length >= MAX_CREDENTIALS_PER_USER
    ) {
      return credentialLimitReached;
    }
    id = current?.id ?? id;
    const existing = slots.filter((c) => c !== current);
    const summary: StoredCredentialSummary = {
      id,
      provider: input.provider,
      keyLabel,
      credentialType: input.credentialType,
      keyHint,
      complianceGate: input.complianceGate,
      complianceAttestedAt: input.complianceGate ? now.toISOString() : null,
      expiresAt: expiresAtDate ? expiresAtDate.toISOString() : null,
      updatedAt: now.toISOString(),
    };
    getDemoCredsStore().set(input.actor.userId, [summary, ...existing]);
  }

  return {
    ok: true,
    credential: {
      id,
      provider: input.provider,
      keyLabel,
      credentialType: input.credentialType,
      keyHint,
      encryption: envelope.algorithm,
      complianceGate: input.complianceGate,
      complianceAttestedAt: input.complianceGate ? now.toISOString() : null,
      expiresAt: expiresAtDate ? expiresAtDate.toISOString() : null,
      updatedAt: now.toISOString(),
    },
  };
}

export async function deleteUserCredential(
  actor: CredentialActor,
  provider: string,
  keyLabel?: string,
): Promise<'removed' | 'absent' | 'unavailable'> {
  const normalizedLabel = keyLabel === undefined ? undefined : normalizeKeyLabel(keyLabel);
  const databaseUrl = await readRuntimeEnvVar('DATABASE_URL');

  if (!actor.isDemo) {
    if (!databaseUrl) return 'unavailable';
    const db = createNeonHttpDb(databaseUrl);
    const result = await db.execute<{ generation: string }>(sql`
      WITH saved AS (
        DELETE FROM ${userProviderCredentials}
        WHERE user_id = ${actor.userId} AND provider = ${provider}
          ${normalizedLabel ? sql`AND key_label = ${normalizedLabel}` : sql``}
        RETURNING id
      )
      ${bumpVaultGeneration(actor.userId)}
    `);
    const [deleted] = result.rows;
    if (!deleted) return 'absent';
    await purgeUserCredentialCache(actor.userId, deleted.generation);
    return 'removed';
  }

  const existing = getDemoCredsStore().get(actor.userId) ?? [];
  const retained = existing.filter((c) =>
    c.provider !== provider || (normalizedLabel !== undefined && c.keyLabel !== normalizedLabel),
  );
  if (retained.length === existing.length) return 'absent';
  getDemoCredsStore().set(actor.userId, retained);
  return 'removed';
}

type VaultRow = typeof userProviderCredentials.$inferSelect;

async function decryptVaultRow(row: VaultRow, masterKey: string, userId: string) {
  const base = `${userId}:${row.provider}`;
  const label = normalizeKeyLabel(row.keyLabel);
  const labeled = `${base}:${label}`;
  // Preserve the actual AAD of older, unlabeled vault entries on refresh.
  for (const aad of label === 'primary' ? [base, labeled] : [labeled, base]) {
    try {
      const decrypted = await decryptSecret({
        algorithm: 'AES-256-GCM',
        ciphertext: row.ciphertext,
        iv: row.iv,
        authTag: row.authTag,
      }, masterKey, aad);
      return { secret: decrypted.trim(), aad };
    } catch {
      // Try the alternate AAD.
    }
  }
  return null;
}

interface VaultCandidate {
  row: VaultRow;
  aad: string;
  oauth: StoredOAuthEnvelope;
}

async function inspectVaultRow(row: VaultRow, masterKey: string, userId: string) {
  if (isRetiredCredential(row)) return null;
  const decrypted = await decryptVaultRow(row, masterKey, userId);
  if (!decrypted?.secret) return null;
  const { secret, aad } = decrypted;
  const oauth = parseStoredOAuthEnvelope(secret);
  if (oauth) {
    if (oauth.provider !== row.provider || !isOAuthType(row.credentialType, row.provider)) return null;
    return { row, aad, oauth };
  }
  if (secret.includes('"__wiresealOAuth"') || (row.expiresAt && row.expiresAt.getTime() <= Date.now())) {
    return null;
  }
  return { row, apiKey: secret };
}

type VaultSelection = { row: VaultRow; apiKey: string };

async function selectVaultCredential(
  db: NeonHttpDb, userId: string, rows: VaultRow[], masterKey: string, allowRefresh: boolean,
  enabledPool?: (provider: UpstreamProviderId) => Promise<boolean>,
): Promise<VaultSelection | null> {
  const pending: VaultCandidate[] = [];
  for (const row of rows) {
    const slot = await inspectVaultRow(row, masterKey, userId);
    if (!slot) continue;
    if (!slot.oauth) {
      const provider = row.provider as UpstreamProviderId;
      if (enabledPool && credentialQuotaSource(provider, slot.apiKey) === 'zero-signup-cloud' &&
          !(await enabledPool(provider))) continue;
      return { row, apiKey: slot.apiKey };
    }
    const now = Date.now();
    if (allowRefresh && slot.oauth.refreshToken && now >= slot.oauth.expiresAtMs - OAUTH_REFRESH_SKEW_MS) {
      pending.push(slot);
    } else if (now < slot.oauth.expiresAtMs) {
      return { row, apiKey: formatOAuthEnvelopeSecret(slot.oauth) };
    }
  }
  if (!pending.length) return null;

  // Prefer a still-valid token in its renewal window over hard-expired slots.
  const now = Date.now();
  const renewable = pending.filter((slot) => slot.oauth.expiresAtMs > now);
  const candidates = renewable.length ? renewable : pending;
  const owner = crypto.randomUUID();
  const waiting: string[] = [];
  const attempted = new Set<string>();
  for (let i = 0; i < candidates.length; i += 2) {
    const group = candidates.slice(i, i + 2);
    const requested = group.map(({ row }) => ({
      id: row.id, iv: row.iv, provider: row.provider, kind: row.credentialType,
    }));
    try {
      // The verification identifier index is non-unique. Both services use
      // the same deterministic primary key and fence writes by owner and IV.
      const leases = await db.execute<{ id: string }>(sql`
        INSERT INTO verification (id, identifier, value, expires_at)
        SELECT 'oauth-refresh-lease:' || c.id, 'oauth-refresh-lease:' || c.id, ${owner}, now() + interval '15 seconds'
        FROM ${userProviderCredentials} c
        JOIN jsonb_to_recordset(${JSON.stringify(requested)}::jsonb)
          AS r(id text, iv text, provider text, kind text)
          ON c.id = r.id AND c.iv = r.iv AND c.provider = r.provider AND c.credential_type = r.kind
        WHERE c.user_id = ${userId} ORDER BY c.id
        ON CONFLICT (id) DO UPDATE SET value = excluded.value, expires_at = excluded.expires_at, updated_at = now()
          WHERE verification.expires_at <= now()
        RETURNING id
      `);
      const owned = new Set(leases.rows.map((lease) => lease.id));
      const acquired = group.filter(({ row }) => {
        const id = `oauth-refresh-lease:${row.id}`;
        if (owned.has(id)) return true;
        waiting.push(id);
        return false;
      });
      if (!acquired.length) continue;
      const rotated = await Promise.all(acquired.map(async ({ row, oauth, aad }) => {
        try {
          const refreshed = await refreshStoredOAuthEnvelope({ envelope: oauth });
          if (!refreshed || refreshed.provider !== row.provider) return null;
          attempted.add(row.iv);
          const secret = serializeStoredOAuthEnvelope(refreshed);
          const encrypted = await encryptSecret(secret, masterKey, aad);
          return {
            row, refreshed,
            update: {
              id: row.id, provider: row.provider, kind: row.credentialType, original_iv: row.iv,
              ciphertext: encrypted.ciphertext, iv: encrypted.iv, tag: encrypted.authTag,
              hint: computeCredentialKeyHint(row.provider, secret, refreshed),
              expiry: row.expiresAt ? new Date(refreshed.expiresAtMs).toISOString() : null,
            },
          };
        } catch {
          return null;
        }
      }));
      const updates = rotated.flatMap((item) => item ? [item.update] : []);
      const result = await db.execute<{ id: string; generation: string }>(sql`
        WITH saved AS (
          UPDATE ${userProviderCredentials} c
          SET ciphertext = r.ciphertext, iv = r.iv, auth_tag = r.tag, key_hint = r.hint,
              expires_at = r.expiry, updated_at = now()
          FROM jsonb_to_recordset(${JSON.stringify(updates)}::jsonb)
            AS r(id text, provider text, kind text, original_iv text, ciphertext text, iv text,
                 tag text, hint text, expiry timestamptz), verification v
          WHERE c.id = r.id AND c.iv = r.original_iv AND c.credential_type = r.kind
            AND c.user_id = ${userId} AND c.provider = r.provider
            AND v.id = 'oauth-refresh-lease:' || c.id AND v.value = ${owner} AND v.expires_at > now()
          RETURNING c.id
        ), released AS (
          DELETE FROM verification WHERE value = ${owner}
            AND id IN (SELECT jsonb_array_elements_text(${JSON.stringify([...owned])}::jsonb))
        ), bumped AS (${bumpVaultGeneration(userId)})
        SELECT id, generation FROM saved CROSS JOIN bumped
      `);
      if (result.rows[0]) {
        await purgeUserCredentialCache(userId, result.rows[0].generation);
        for (const item of rotated) {
          if (item && result.rows.some((r) => r.id === item.row.id) && item.refreshed.expiresAtMs > Date.now()) {
            return { row: item.row, apiKey: formatOAuthEnvelopeSecret(item.refreshed) };
          }
        }
      }
    } catch {
      // Ambiguous commits are resolved by the authoritative reload below.
      break;
    }
  }

  try {
    // Wait for other workers without sharing promises or holding a DB transaction.
    for (let n = 0; waiting.length && n < 33; n++) {
      const active = await db.execute(sql`
        SELECT 1 FROM verification WHERE expires_at > now()
          AND id IN (SELECT jsonb_array_elements_text(${JSON.stringify(waiting)}::jsonb)) LIMIT 1
      `);
      if (!active.rows.length) break;
      await new Promise((resolve) => setTimeout(resolve, Math.min(20 * 2 ** n, 500)));
    }
    const current = await db.query.userProviderCredentials.findMany({
      where: (table, { eq }) => eq(table.userId, userId),
    });
    const winners = candidates.flatMap(({ row }) => current.filter((r) =>
      r.provider === row.provider && r.keyLabel === row.keyLabel && !attempted.has(r.iv)));
    return selectVaultCredential(db, userId, winners, masterKey, false, enabledPool);
  } catch {
    return null;
  }
}

/** Prefer a ready personal slot to refreshing a primary or probing a public pool. */
export async function resolveBalanceCredential(
  db: NeonHttpDb, userId: string, rows: VaultRow[], masterKey: string,
): Promise<string | null> {
  const selected = await selectVaultCredential(db, userId, rows, masterKey, true, async () => false);
  return selected?.apiKey ?? null;
}

export interface DecryptedUserRouteCredential {
  readonly provider: UpstreamProviderId;
  readonly keyLabel: string;
  readonly apiKey: string;
  readonly quotaSource: QuotaSource;
}

const VALID_PROVIDER_SET = new Set<string>(UPSTREAM_PROVIDER_IDS);

/**
 * Decrypts the signed-in user's highest-priority non-expired vault credential matching
 * one of `model.routes` (or `upstreamOverride` if specified) strictly in server RAM
 * for live BYOK verification challenges (`$0` operator spend).
 */
export async function decryptUserProviderCredentialForModel(
  actor: CredentialActor,
  model: WiresealModel,
  upstreamOverride?: UpstreamProviderId,
  options?: { readonly zdrOnly?: boolean },
): Promise<DecryptedUserRouteCredential | null> {
  if (actor.isDemo) return null;

  const [databaseUrl, masterKey] = await Promise.all([
    readRuntimeEnvVar('DATABASE_URL'),
    getVaultMasterKey(false),
  ]);
  if (!databaseUrl || !masterKey) return null;

  const db = createNeonHttpDb(databaseUrl);
  const rows = await db.query.userProviderCredentials.findMany({
    where: (table, { eq: eqOp }) => eqOp(table.userId, actor.userId),
  });

  if (rows.length === 0) return null;

  const nowMs = Date.now();
  const routes = [...model.routes]
    .filter((r) => {
      if (upstreamOverride && r.provider !== upstreamOverride) return false;
      if (options?.zdrOnly && r.privacyPolicy !== 'zdr') return false;
      return true;
    })
    .sort((a, b) => a.priority - b.priority);

  const candidates = new Set<VaultRow>();
  for (const route of routes) {
    const matchingRows = rows
      .filter((r) => {
        if (r.provider !== route.provider || !VALID_PROVIDER_SET.has(r.provider)) return false;
        if (isRetiredCredential(r)) return false;
        // Refreshable OAuth providers may store an access-token expiresAt alongside a rotating
        // refreshToken inside the encrypted StoredOAuthEnvelope; defer expiry check until after decrypt.
        if (isRefreshableOAuthProvider(r.provider)) return true;
        if (r.expiresAt && r.expiresAt.getTime() <= nowMs) return false;
        return true;
      })
      .sort((a, b) => {
        const aPrimary = (a.keyLabel ?? 'primary') === 'primary' ? 0 : 1;
        const bPrimary = (b.keyLabel ?? 'primary') === 'primary' ? 0 : 1;
        if (aPrimary !== bPrimary) return aPrimary - bPrimary;
        return a.createdAt.getTime() - b.createdAt.getTime();
      });

    for (const row of matchingRows) candidates.add(row);
  }

  let poolPreferences: ReturnType<typeof readPoolPreferences> | undefined;
  const resolved = await selectVaultCredential(db, actor.userId, [...candidates], masterKey, true, async (id) => {
    poolPreferences ??= readPoolPreferences(actor);
    const disabled = await poolPreferences;
    return disabled !== null && !disabled.includes(id);
  });
  if (!resolved) return null;
  const provider = resolved.row.provider as UpstreamProviderId;
  return {
    provider,
    keyLabel: normalizeKeyLabel(resolved.row.keyLabel),
    apiKey: resolved.apiKey,
    quotaSource: credentialQuotaSource(provider, resolved.apiKey, mapCredentialTypeToQuotaSource(resolved.row.credentialType)),
  };
}
