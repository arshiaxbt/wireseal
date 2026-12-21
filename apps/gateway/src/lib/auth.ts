import { createHyperdriveDb, createNeonHttpDb } from '@wireseal/db';
import {
  decryptSecret,
  sha256Hex,
  UPSTREAM_PROVIDER_IDS,
  WIRESEAL_HEADERS,
  type QuotaSource,
  type UpstreamProviderId,
} from '@wireseal/shared';
import type { Context } from 'hono';
import {
  isDevOrTestEnvironment,
  safeWaitUntil,
  type AppEnv,
  type GatewayBindings,
  type ProviderCredentialResolver,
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
  readonly statelessProviderAuth?: 'byok' | 'oauth-openrouter' | 'oauth-pollinations';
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
const API_KEY_KV_CACHE_TTL_SECONDS = 300;
const TURNSTILE_VERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';
const TURNSTILE_DEV_DUMMY_PASS_TOKEN = '1x00000000000000000000AA';

function extractBearerToken(authHeader: string | undefined): string | null {
  if (!authHeader) return null;
  const match = /^Bearer\s+(.+)$/i.exec(authHeader.trim());
  return match && match[1] ? match[1].trim() : null;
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

function parseMetadataZdrOnly(metadata: string | null | undefined): boolean {
  if (!metadata) return false;
  try {
    const parsed = JSON.parse(metadata) as { zdrOnly?: unknown; noTrainingOnly?: unknown };
    return parsed.zdrOnly === true || parsed.noTrainingOnly === true;
  } catch {
    return false;
  }
}

async function lookupApiKeyInPostgres(
  env: GatewayBindings,
  keyHash: string,
): Promise<CachedApiKeyRecord | null> {
  const db = env.NEON_HD?.connectionString
    ? createHyperdriveDb(env.NEON_HD.connectionString, { maxConnections: 2 })
    : env.DATABASE_URL
      ? createNeonHttpDb(env.DATABASE_URL)
      : null;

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
    zdrOnly: parseMetadataZdrOnly(row.metadata),
  };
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
): 'byok' | 'oauth-openrouter' | 'oauth-pollinations' | undefined {
  if (!providerKey) return undefined;
  const explicit = headers.get('x-wireseal-provider-auth')?.trim().toLowerCase();
  if (explicit === 'oauth-openrouter') {
    return 'oauth-openrouter';
  }
  if (explicit === 'oauth-pollinations') {
    return 'oauth-pollinations';
  }
  return 'byok';
}

/**
 * Zero-Postgres hot-path authentication middleware helper:
 * 1. Accepts `Authorization: Bearer wsl_live_...` AND `x-api-key` (Anthropic SDK standard).
 * 2. Computes SHA-256 and checks `GATEWAY_KV` (strictly read-only on hits — zero per-request KV writes!).
 * 3. On KV cache miss, queries Neon Postgres ONCE and populates read-mostly KV cache via waitUntil.
 * 4. Also supports Turnstile-verified anonymous playground tokens for `/playground` demo quota.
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
  const headerZdrOnly =
    headers.get('x-wireseal-no-training')?.trim().toLowerCase() === 'true' ||
    headers.get('x-wireseal-zdr-only')?.trim().toLowerCase() === 'true';
  const isLiveProof = headers.get('x-wireseal-live-proof')?.trim().toLowerCase() === 'true';

  if (apiKey) {
    const keyHash = await sha256Hex(apiKey);
    const kvKey = `${KV_API_KEY_PREFIX}${keyHash}`;

    let record: CachedApiKeyRecord | null = null;
    if (env.GATEWAY_KV) {
      record = await env.GATEWAY_KV.get<CachedApiKeyRecord>(kvKey, 'json');
    }

    if (!record) {
      record = await lookupApiKeyInPostgres(env, keyHash);
      // Populate read-mostly KV cache ONLY on cold miss (never write on cache hits!)
      if (record && env.GATEWAY_KV) {
        safeWaitUntil(
          c,
          env.GATEWAY_KV.put(kvKey, JSON.stringify(record), {
            expirationTtl: API_KEY_KV_CACHE_TTL_SECONDS,
          }),
        );
      }
    }

    if (!record || !isApiKeyRecordActive(record, nowMs)) {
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
  readonly apiKey: string;
  readonly quotaSource: QuotaSource;
}

/**
 * Resolves optional user-owned credentials for a specific upstream provider:
 * 1. Stateless RAM-only `X-Provider-Key` header (never persisted or logged).
 * 2. Optional AES-256-GCM encrypted credential from `user_provider_credentials` when Neon & master key are configured.
 */
export async function resolveUserProviderCredential(options: {
  readonly principal: AuthenticatedPrincipal;
  readonly provider: UpstreamProviderId;
  readonly env: GatewayBindings;
  /** Primary route provider used to bind stateless X-Provider-Key when X-Wireseal-Provider is omitted. */
  readonly defaultStatelessProvider?: UpstreamProviderId;
  /** Optional runtime vault/test resolver checked for multi-provider user credentials. */
  readonly runtimeResolver?: ProviderCredentialResolver;
}): Promise<ResolvedProviderCredential | null> {
  const { principal, provider, env, defaultStatelessProvider, runtimeResolver } = options;

  if (principal.statelessProviderKey) {
    const allowedStatelessProvider = principal.preferredProvider ?? defaultStatelessProvider;
    if (!allowedStatelessProvider || allowedStatelessProvider === provider) {
      const quotaSource: QuotaSource =
        principal.statelessProviderAuth === 'oauth-openrouter' && provider === 'openrouter'
          ? 'oauth-openrouter'
          : principal.statelessProviderAuth === 'oauth-pollinations' &&
              provider === 'pollinations-byop'
            ? 'oauth-pollinations'
            : 'byok';
      return {
        apiKey: principal.statelessProviderKey,
        quotaSource,
      };
    }
  }

  if (runtimeResolver && !principal.isPlayground) {
    const resolved = await runtimeResolver({ userId: principal.userId, provider });
    if (resolved) {
      return resolved;
    }
  }

  if (principal.isPlayground || !env.WIRESEAL_BYOK_MASTER_KEY?.trim()) {
    return null;
  }

  const db = env.NEON_HD?.connectionString
    ? createHyperdriveDb(env.NEON_HD.connectionString, { maxConnections: 2 })
    : env.DATABASE_URL
      ? createNeonHttpDb(env.DATABASE_URL)
      : null;

  if (!db) {
    return null;
  }

  const row = await db.query.userProviderCredentials.findFirst({
    where: (table, { eq, and }) =>
      and(eq(table.userId, principal.userId), eq(table.provider, provider)),
  });

  if (!row) {
    return null;
  }

  const decrypted = await decryptSecret(
    {
      algorithm: 'AES-256-GCM',
      ciphertext: row.ciphertext,
      iv: row.iv,
      authTag: row.authTag,
    },
    env.WIRESEAL_BYOK_MASTER_KEY.trim(),
    `${principal.userId}:${provider}`,
  );

  const quotaSource: QuotaSource =
    row.credentialType === 'oauth-openrouter'
      ? 'oauth-openrouter'
      : row.credentialType === 'oauth-pollinations'
        ? 'oauth-pollinations'
        : 'byok';

  return {
    apiKey: decrypted,
    quotaSource,
  };
}
