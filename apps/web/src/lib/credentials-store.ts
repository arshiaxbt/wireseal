// SPDX-License-Identifier: AGPL-3.0-only
import {
  bytesToBase64Url,
  CLOUDFLARE_ACCOUNT_ID_REGEX,
  decryptSecret,
  encryptSecret,
  generateAesGcmMasterKeyBase64,
  UPSTREAM_PROVIDER_IDS,
  type ComplianceGate,
  type QuotaSource,
  type UpstreamProviderId,
  type WiresealModel,
} from '@wireseal/shared';
import {
  createNeonHttpDb,
  userProviderCredentials,
  type ApiKeyScopePreset,
} from '@wireseal/db';
import { and, eq } from 'drizzle-orm';
import { getAuth } from './auth';
import { isRetiredCredential } from './utils';
import {
  getCloudflareEnv,
  getCloudflareExecutionContext,
  getGatewayServiceBinding,
  readRuntimeEnvVar,
} from './runtime-env';

export { readRuntimeEnvVar };

/**
 * Purges Gateway's encrypted user credential KV cache (`creds:v1:${userId}`) immediately
 * on credential create/update/delete or OAuth callback so Gateway never serves stale credentials.
 */
export async function purgeUserCredentialCache(userId: string): Promise<void> {
  if (!userId) return;
  try {
    const cfEnv = await getCloudflareEnv();
    const kv = cfEnv?.GATEWAY_KV;
    if (kv && typeof kv.delete === 'function') {
      await kv.delete(`creds:v1:${userId}`);
    }
  } catch {
    // Non-fatal: Gateway cache TTL expires cleanly
  }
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
    !Number.isFinite(parsed.expiresAtMs)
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

  if (res.status >= 300 && res.status < 400) {
    await res.body?.cancel().catch(() => {});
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

  const rotatedRefreshToken =
    typeof json.refresh_token === 'string' && json.refresh_token.trim().length > 0
      ? json.refresh_token.trim()
      : refreshToken;

  return {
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
}

export type CloudflareAccountDiscoveryResult =
  | { readonly ok: true; readonly accountId: string; readonly accountName: string | null }
  | { readonly ok: false; readonly status: number; readonly error: string };

/**
 * Auto-discovers the first valid 32-hex Cloudflare Account ID for an API token or OAuth access token
 * via `GET https://api.cloudflare.com/client/v4/accounts`. Validates `accountId` strictly against
 * `CLOUDFLARE_ACCOUNT_ID_REGEX` (`^[a-f0-9]{32}$`) for SSRF safety.
 */
export async function discoverCloudflareAccountId(
  apiToken: string,
  timeoutMs = 5_000,
): Promise<CloudflareAccountDiscoveryResult> {
  const trimmedToken = apiToken.trim();
  if (!trimmedToken || trimmedToken.length < 8) {
    return { ok: false, status: 400, error: 'Invalid Cloudflare API token.' };
  }
  try {
    const res = await fetch('https://api.cloudflare.com/client/v4/accounts?per_page=10', {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${trimmedToken}`,
        Accept: 'application/json',
      },
      redirect: 'manual',
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (res.status >= 300 && res.status < 400) {
      void res.body?.cancel().catch(() => {});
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
    const json = (await res.json()) as {
      readonly result?: ReadonlyArray<{ readonly id?: unknown; readonly name?: unknown }>;
    };
    const accounts = Array.isArray(json.result) ? json.result : [];
    for (const acct of accounts) {
      if (typeof acct?.id === 'string') {
        const candidate = acct.id.trim().toLowerCase();
        if (CLOUDFLARE_ACCOUNT_ID_REGEX.test(candidate)) {
          const accountName =
            typeof acct.name === 'string' && acct.name.trim().length > 0
              ? acct.name.trim().slice(0, 80)
              : null;
          return { ok: true, accountId: candidate, accountName };
        }
      }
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
  var __wiresealFallbackMasterKey: Promise<string> | undefined;
  var __wiresealInFlightOAuthRefreshes: Map<string, Promise<StoredOAuthEnvelope | null>> | undefined;
}

function getInFlightOAuthRefreshes(): Map<string, Promise<StoredOAuthEnvelope | null>> {
  if (!globalThis.__wiresealInFlightOAuthRefreshes) {
    globalThis.__wiresealInFlightOAuthRefreshes = new Map();
  }
  return globalThis.__wiresealInFlightOAuthRefreshes;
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
    globalThis.__wiresealFallbackMasterKey = generateAesGcmMasterKeyBase64();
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
      return { userId: session.user.id, isDemo: false };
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
  | { readonly ok: false; readonly status: 503; readonly error: string };

export async function upsertEncryptedCredential(
  input: UpsertCredentialInput,
): Promise<UpsertCredentialResult> {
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
  const envelope = await encryptSecret(input.secret, masterKey, aad);
  const oauthEnvelope = parseStoredOAuthEnvelope(input.secret);
  const keyHint = computeCredentialKeyHint(input.provider, input.secret, oauthEnvelope);
  const now = new Date();
  const expiresAtDate = input.expiresAt ?? null;
  const randomIdBytes = new Uint8Array(new ArrayBuffer(12));
  globalThis.crypto.getRandomValues(randomIdBytes);
  const id = `cred_${bytesToBase64Url(randomIdBytes)}`;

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
    await db
      .insert(userProviderCredentials)
      .values({
        id,
        userId: input.actor.userId,
        provider: input.provider,
        keyLabel,
        credentialType: input.credentialType,
        ciphertext: envelope.ciphertext,
        iv: envelope.iv,
        authTag: envelope.authTag,
        keyHint,
        complianceGate: input.complianceGate,
        complianceAttestedAt: input.complianceGate ? now : null,
        expiresAt: expiresAtDate,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: [
          userProviderCredentials.userId,
          userProviderCredentials.provider,
          userProviderCredentials.keyLabel,
        ],
        set: {
          credentialType: input.credentialType,
          ciphertext: envelope.ciphertext,
          iv: envelope.iv,
          authTag: envelope.authTag,
          keyHint,
          complianceGate: input.complianceGate,
          complianceAttestedAt: input.complianceGate ? now : null,
          expiresAt: expiresAtDate,
          updatedAt: now,
        },
      });
    await purgeUserCredentialCache(input.actor.userId);
  } else {
    const existing = (getDemoCredsStore().get(input.actor.userId) ?? []).filter(
      (c) => !(c.provider === input.provider && c.keyLabel === keyLabel),
    );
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
): Promise<void> {
  const normalizedLabel = keyLabel ? normalizeKeyLabel(keyLabel) : undefined;
  const databaseUrl = await readRuntimeEnvVar('DATABASE_URL');

  if (!actor.isDemo) {
    if (!databaseUrl) {
      return;
    }
    const db = createNeonHttpDb(databaseUrl);
    if (normalizedLabel) {
      await db
        .delete(userProviderCredentials)
        .where(
          and(
            eq(userProviderCredentials.userId, actor.userId),
            eq(userProviderCredentials.provider, provider),
            eq(userProviderCredentials.keyLabel, normalizedLabel),
          ),
        );
    } else {
      await db
        .delete(userProviderCredentials)
        .where(
          and(
            eq(userProviderCredentials.userId, actor.userId),
            eq(userProviderCredentials.provider, provider),
          ),
        );
    }
    await purgeUserCredentialCache(actor.userId);
  } else {
    const existing = getDemoCredsStore().get(actor.userId) ?? [];
    getDemoCredsStore().set(
      actor.userId,
      existing.filter((c) => {
        if (c.provider !== provider) return true;
        if (normalizedLabel && c.keyLabel !== normalizedLabel) return true;
        return false;
      }),
    );
  }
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
    .filter((r) => !upstreamOverride || r.provider === upstreamOverride)
    .sort((a, b) => a.priority - b.priority);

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

    for (const row of matchingRows) {
      const label = normalizeKeyLabel(row.keyLabel);
      const envelope = {
        algorithm: 'AES-256-GCM' as const,
        ciphertext: row.ciphertext,
        iv: row.iv,
        authTag: row.authTag,
      };

      let decrypted: string | null = null;
      let matchedAad = `${actor.userId}:${route.provider}`;
      try {
        decrypted = await decryptSecret(envelope, masterKey, matchedAad);
      } catch {
        try {
          matchedAad = `${actor.userId}:${route.provider}:${label}`;
          decrypted = await decryptSecret(envelope, masterKey, matchedAad);
        } catch {
          decrypted = null;
        }
      }

      if (!decrypted?.trim()) continue;
      const trimmedPlaintext = decrypted.trim();
      const oauthEnvelope = parseStoredOAuthEnvelope(trimmedPlaintext);

      if (oauthEnvelope) {
        const currentNowMs = Date.now();
        let usableSecret: string | null = null;

        if (currentNowMs < oauthEnvelope.expiresAtMs - OAUTH_REFRESH_SKEW_MS) {
          usableSecret = formatOAuthEnvelopeSecret(oauthEnvelope);
        } else if (oauthEnvelope.refreshToken) {
          const inFlightMap = getInFlightOAuthRefreshes();
          const flightKey = `${actor.userId}:${oauthEnvelope.provider}:${label}`;
          let refreshPromise = inFlightMap.get(flightKey);
          if (!refreshPromise) {
            const created = (async (): Promise<StoredOAuthEnvelope | null> => {
              const refreshed = await refreshStoredOAuthEnvelope({
                envelope: oauthEnvelope,
                nowMs: Date.now(),
              });
              if (!refreshed) return null;

              // Atomically persist the rotated refresh token into Neon DB and purge Gateway KV cache
              // BEFORE returning so single-use refresh tokens (e.g. Kilo) are never lost!
              const serialized = serializeStoredOAuthEnvelope(refreshed);
              const reEncrypted = await encryptSecret(serialized, masterKey, matchedAad);
              const updatedKeyHint = computeCredentialKeyHint(
                refreshed.provider,
                serialized,
                refreshed,
              );
              await db
                .update(userProviderCredentials)
                .set({
                  ciphertext: reEncrypted.ciphertext,
                  iv: reEncrypted.iv,
                  authTag: reEncrypted.authTag,
                  keyHint: updatedKeyHint,
                  expiresAt: row.expiresAt ? new Date(refreshed.expiresAtMs) : null,
                  updatedAt: new Date(),
                })
                .where(
                  and(
                    eq(userProviderCredentials.userId, actor.userId),
                    eq(userProviderCredentials.provider, oauthEnvelope.provider),
                    eq(userProviderCredentials.keyLabel, row.keyLabel),
                  ),
                );
              await purgeUserCredentialCache(actor.userId);
              return refreshed;
            })().finally(() => {
              if (inFlightMap.get(flightKey) === created) {
                inFlightMap.delete(flightKey);
              }
            });
            inFlightMap.set(flightKey, created);
            refreshPromise = created;
          }

          let refreshedEnvelope: StoredOAuthEnvelope | null = null;
          try {
            refreshedEnvelope = await refreshPromise;
          } catch {
            refreshedEnvelope = null;
          }

          if (refreshedEnvelope) {
            usableSecret = formatOAuthEnvelopeSecret(refreshedEnvelope);
          } else if (Date.now() < oauthEnvelope.expiresAtMs) {
            // Transient refresh failure inside the 60s skew window while token is still valid
            usableSecret = formatOAuthEnvelopeSecret(oauthEnvelope);
          }
        } else if (currentNowMs < oauthEnvelope.expiresAtMs) {
          usableSecret = formatOAuthEnvelopeSecret(oauthEnvelope);
        }

        if (!usableSecret) continue;
        return {
          provider: route.provider,
          keyLabel: label,
          apiKey: usableSecret,
          quotaSource: mapCredentialTypeToQuotaSource(row.credentialType),
        };
      }

      // Non-envelope credential on a refreshable provider still obeys row.expiresAt
      if (row.expiresAt && row.expiresAt.getTime() <= nowMs) {
        continue;
      }

      return {
        provider: route.provider,
        keyLabel: label,
        apiKey: trimmedPlaintext,
        quotaSource: mapCredentialTypeToQuotaSource(row.credentialType),
      };
    }
  }

  return null;
}
