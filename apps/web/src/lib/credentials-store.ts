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
import { createNeonHttpDb, userProviderCredentials } from '@wireseal/db';
import { and, eq } from 'drizzle-orm';
import { getAuth } from './auth';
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
        signal: AbortSignal.timeout(2_500),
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
  if (!trimmed.startsWith('{"__wiresealOAuth":1')) {
    return null;
  }
  try {
    const parsed = JSON.parse(trimmed) as Partial<StoredOAuthEnvelope>;
    if (
      parsed.__wiresealOAuth !== 1 ||
      (parsed.provider !== 'kilo-gateway' &&
        parsed.provider !== 'cloudflare-workers-ai' &&
        parsed.provider !== 'kado') ||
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
  } catch {
    return null;
  }
}

export function extractUsableSecretFromDecrypted(raw: string): string {
  const envelope = parseStoredOAuthEnvelope(raw);
  if (!envelope) return raw.trim();
  if (envelope.provider === 'cloudflare-workers-ai' && envelope.accountId) {
    return `${envelope.accountId}:${envelope.accessToken}`;
  }
  return envelope.accessToken;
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
      signal: AbortSignal.timeout(timeoutMs),
    });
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
  readonly createdAt: string;
  readonly lastRequest: string | null;
  readonly requestCount: number;
  readonly zdrOnly: boolean;
  readonly kvPurged?: boolean;
}

export const DEMO_SESSION_COOKIE_NAME = 'wireseal_demo_session';

declare global {
  var __wiresealDemoCredentials: Map<string, StoredCredentialSummary[]> | undefined;
  var __wiresealDemoKeys: Map<string, MaskedApiKeyRecord[]> | undefined;
  var __wiresealFallbackMasterKey: Promise<string> | undefined;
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
  const cleaned = raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);
  return cleaned || 'primary';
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
    const withoutPort = part.startsWith('[')
      ? part.slice(0, part.indexOf(']') + 1)
      : (part.split(':')[0] ?? '');
    hosts.push(withoutPort || 'invalid');
  }
  return hosts;
}

function inferRequestUrlFromHeaders(reqHeaders?: Headers | null): URL | undefined {
  if (!reqHeaders) return undefined;
  const rawHost =
    reqHeaders.get('x-forwarded-host')?.split(',')[0]?.trim() ||
    reqHeaders.get('host')?.trim();
  if (!rawHost) return undefined;
  const forwardedProto = reqHeaders
    .get('x-forwarded-proto')
    ?.split(',')[0]
    ?.trim()
    .toLowerCase();
  const hostNoPort = extractHostnamesFromHeader(rawHost)[0] ?? null;
  const proto =
    forwardedProto === 'http' || forwardedProto === 'https'
      ? forwardedProto
      : hostNoPort === 'localhost' || hostNoPort === '127.0.0.1'
        ? 'http'
        : 'https';
  try {
    return new URL(`${proto}://${rawHost}`);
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
  return hostCandidates.every((host) => host === 'localhost' || host === '127.0.0.1');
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
  options?: { readonly requestUrl?: URL; readonly allowLocalhostOAuthFallback?: boolean },
): Promise<CredentialActor | null> {
  const effectiveRequestUrl = options?.requestUrl ?? inferRequestUrlFromHeaders(reqHeaders);

  try {
    const authInstance = await getAuth(effectiveRequestUrl);
    const session = await authInstance.api.getSession({ headers: reqHeaders });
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
  let keyHint: string;
  if (oauthEnvelope) {
    if (oauthEnvelope.provider === 'cloudflare-workers-ai' && oauthEnvelope.accountId) {
      keyHint = `cf:${oauthEnvelope.accountId.slice(0, 6)}...${oauthEnvelope.accountId.slice(-4)}`;
    } else if (oauthEnvelope.accessToken.length >= 12) {
      keyHint = `oauth:${oauthEnvelope.accessToken.slice(0, 4)}...${oauthEnvelope.accessToken.slice(-4)}`;
    } else {
      keyHint = `oauth:${oauthEnvelope.provider}`;
    }
  } else if (input.provider === 'aihorde' && input.secret === '0000000000') {
    keyHint = '0000000000 (anonymous)';
  } else if (input.provider === 'blockrun' && input.secret.toLowerCase() === 'keyless') {
    keyHint = 'keyless (free pool)';
  } else if (input.secret.length >= 12) {
    keyHint = `${input.secret.slice(0, 6)}...${input.secret.slice(-4)}`;
  } else {
    keyHint = `${input.secret.slice(0, 3)}••••`;
  }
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
      try {
        decrypted = await decryptSecret(envelope, masterKey, `${actor.userId}:${route.provider}`);
      } catch {
        try {
          decrypted = await decryptSecret(
            envelope,
            masterKey,
            `${actor.userId}:${route.provider}:${label}`,
          );
        } catch {
          decrypted = null;
        }
      }

      if (decrypted?.trim()) {
        const usableSecret = extractUsableSecretFromDecrypted(decrypted);
        if (!usableSecret) continue;
        return {
          provider: route.provider,
          keyLabel: label,
          apiKey: usableSecret,
          quotaSource: mapCredentialTypeToQuotaSource(row.credentialType),
        };
      }
    }
  }

  return null;
}
