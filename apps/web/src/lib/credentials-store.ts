import {
  bytesToBase64Url,
  encryptSecret,
  generateAesGcmMasterKeyBase64,
  type ComplianceGate,
  type UpstreamProviderId,
} from '@wireseal/shared';
import { createNeonHttpDb, userProviderCredentials } from '@wireseal/db';
import { and, eq } from 'drizzle-orm';
import { auth, isDatabaseConfigured } from './auth';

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

declare global {
  var __wiresealDemoCredentials: Map<string, StoredCredentialSummary[]> | undefined;
  var __wiresealFallbackMasterKey: Promise<string> | undefined;
}

export function getDemoCredsStore(): Map<string, StoredCredentialSummary[]> {
  if (!globalThis.__wiresealDemoCredentials) {
    globalThis.__wiresealDemoCredentials = new Map();
  }
  return globalThis.__wiresealDemoCredentials;
}

/**
 * Reads an env var from `process.env` with fallback to Cloudflare Workers runtime `env`
 * via `@opennextjs/cloudflare` so OpenNext Worker secrets resolve reliably.
 */
export async function readRuntimeEnvVar(name: string): Promise<string | undefined> {
  const fromProcess = process.env[name]?.trim();
  if (fromProcess) return fromProcess;
  try {
    const cf = await import('@opennextjs/cloudflare');
    const { env } = cf.getCloudflareContext();
    const val = (env as Record<string, unknown> | undefined)?.[name];
    if (typeof val === 'string' && val.trim().length > 0) {
      return val.trim();
    }
  } catch {
    // Non-Cloudflare runtime (Next.js dev/start/build)
  }
  return undefined;
}

/**
 * Resolves the 32-byte AES-256-GCM vault/PKCE master key.
 * Fails closed (`null`) if persisting to a real Neon Postgres DB without `WIRESEAL_BYOK_MASTER_KEY`.
 */
export async function getVaultMasterKey(isDemo: boolean): Promise<string | null> {
  const configured = await readRuntimeEnvVar('WIRESEAL_BYOK_MASTER_KEY');
  if (configured) return configured;
  const databaseUrl = await readRuntimeEnvVar('DATABASE_URL');
  if (!isDemo && Boolean(databaseUrl)) {
    return null;
  }
  if (!globalThis.__wiresealFallbackMasterKey) {
    globalThis.__wiresealFallbackMasterKey = generateAesGcmMasterKeyBase64();
  }
  return globalThis.__wiresealFallbackMasterKey;
}

/**
 * Resolves the authenticated Wireseal user session.
 * Local demo fallback is ONLY permitted when `!isDatabaseConfigured`:
 * - On API requests: via `x-wireseal-demo-session: 1` header.
 * - On browser OAuth redirects (`allowLocalhostOAuthFallback: true`): ONLY when `origin.hostname === 'localhost'`.
 */
export async function resolveCredentialActor(
  reqHeaders: Headers,
  options?: { readonly requestUrl?: URL; readonly allowLocalhostOAuthFallback?: boolean },
): Promise<CredentialActor | null> {
  try {
    const session = await auth.api.getSession({ headers: reqHeaders });
    if (session?.user?.id) {
      return { userId: session.user.id, isDemo: false };
    }
  } catch {
    // Fall through cleanly
  }

  if (!isDatabaseConfigured) {
    if (reqHeaders.get('x-wireseal-demo-session') === '1') {
      return { userId: 'demo-user-local', isDemo: true };
    }
    if (
      options?.allowLocalhostOAuthFallback &&
      options.requestUrl &&
      (options.requestUrl.hostname === 'localhost' || options.requestUrl.hostname === '127.0.0.1')
    ) {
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
  if (!actor.isDemo && databaseUrl) {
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
  if (!input.actor.isDemo && databaseUrl) {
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
  if (!actor.isDemo && databaseUrl) {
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
