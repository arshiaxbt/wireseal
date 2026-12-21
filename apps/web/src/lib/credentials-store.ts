import {
  bytesToBase64Url,
  encryptSecret,
  generateAesGcmMasterKeyBase64,
  type ComplianceGate,
  type UpstreamProviderId,
} from '@wireseal/shared';
import { createNeonHttpDb, userProviderCredentials } from '@wireseal/db';
import { and, eq } from 'drizzle-orm';
import { getAuth } from './auth';
import { readRuntimeEnvVar } from './runtime-env';

export { readRuntimeEnvVar };

export type StoredCredentialType = 'oauth-openrouter' | 'oauth-pollinations' | 'byok';

export interface StoredCredentialSummary {
  readonly id: string;
  readonly provider: UpstreamProviderId | string;
  readonly credentialType: StoredCredentialType;
  readonly keyHint: string;
  readonly complianceGate: string | null;
  readonly complianceAttestedAt: string | null;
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
 * Local demo fallback is ONLY permitted when `isLocalDemoAllowed(reqHeaders, requestUrl)` is `true`:
 * - Via `x-wireseal-demo-session: 1` header or `wireseal_demo_session=1` HttpOnly cookie.
 * - On explicit localhost fallback (`allowLocalhostOAuthFallback: true`) only when requested.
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

function normalizeCredentialType(raw: string): StoredCredentialType {
  if (raw === 'oauth-openrouter') return 'oauth-openrouter';
  if (raw === 'oauth-pollinations') return 'oauth-pollinations';
  return 'byok';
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
        credentialType: userProviderCredentials.credentialType,
        keyHint: userProviderCredentials.keyHint,
        complianceGate: userProviderCredentials.complianceGate,
        complianceAttestedAt: userProviderCredentials.complianceAttestedAt,
        updatedAt: userProviderCredentials.updatedAt,
      })
      .from(userProviderCredentials)
      .where(eq(userProviderCredentials.userId, actor.userId));

    return rows.map((r) => ({
      id: r.id,
      provider: r.provider,
      credentialType: normalizeCredentialType(r.credentialType),
      keyHint: r.keyHint ?? 'encrypted',
      complianceGate: r.complianceGate,
      complianceAttestedAt: r.complianceAttestedAt ? r.complianceAttestedAt.toISOString() : null,
      updatedAt: r.updatedAt.toISOString(),
    }));
  }

  return getDemoCredsStore().get(actor.userId) ?? [];
}

export interface UpsertCredentialInput {
  readonly actor: CredentialActor;
  readonly provider: UpstreamProviderId;
  readonly credentialType: StoredCredentialType;
  readonly secret: string;
  readonly complianceGate: ComplianceGate | null;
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

  const aad = `${input.actor.userId}:${input.provider}`;
  const envelope = await encryptSecret(input.secret, masterKey, aad);
  const keyHint =
    input.secret.length >= 12
      ? `${input.secret.slice(0, 6)}...${input.secret.slice(-4)}`
      : `${input.secret.slice(0, 3)}••••`;
  const now = new Date();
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
        credentialType: input.credentialType,
        ciphertext: envelope.ciphertext,
        iv: envelope.iv,
        authTag: envelope.authTag,
        keyHint,
        complianceGate: input.complianceGate,
        complianceAttestedAt: input.complianceGate ? now : null,
        createdAt: now,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: [userProviderCredentials.userId, userProviderCredentials.provider],
        set: {
          credentialType: input.credentialType,
          ciphertext: envelope.ciphertext,
          iv: envelope.iv,
          authTag: envelope.authTag,
          keyHint,
          complianceGate: input.complianceGate,
          complianceAttestedAt: input.complianceGate ? now : null,
          updatedAt: now,
        },
      });
  } else {
    const existing = (getDemoCredsStore().get(input.actor.userId) ?? []).filter(
      (c) => c.provider !== input.provider,
    );
    const summary: StoredCredentialSummary = {
      id,
      provider: input.provider,
      credentialType: input.credentialType,
      keyHint,
      complianceGate: input.complianceGate,
      complianceAttestedAt: input.complianceGate ? now.toISOString() : null,
      updatedAt: now.toISOString(),
    };
    getDemoCredsStore().set(input.actor.userId, [summary, ...existing]);
  }

  return {
    ok: true,
    credential: {
      id,
      provider: input.provider,
      credentialType: input.credentialType,
      keyHint,
      encryption: envelope.algorithm,
      complianceGate: input.complianceGate,
      complianceAttestedAt: input.complianceGate ? now.toISOString() : null,
      updatedAt: now.toISOString(),
    },
  };
}

export async function deleteUserCredential(
  actor: CredentialActor,
  provider: string,
): Promise<void> {
  const databaseUrl = await readRuntimeEnvVar('DATABASE_URL');
  if (!actor.isDemo) {
    if (!databaseUrl) {
      return;
    }
    const db = createNeonHttpDb(databaseUrl);
    await db
      .delete(userProviderCredentials)
      .where(
        and(
          eq(userProviderCredentials.userId, actor.userId),
          eq(userProviderCredentials.provider, provider),
        ),
      );
  } else {
    const existing = getDemoCredsStore().get(actor.userId) ?? [];
    getDemoCredsStore().set(
      actor.userId,
      existing.filter((c) => c.provider !== provider),
    );
  }
}
