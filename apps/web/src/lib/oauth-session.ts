// SPDX-License-Identifier: AGPL-3.0-only
import {
  base64UrlToBytes,
  bytesToBase64Url,
  bytesToUtf8,
  decryptSecret,
  encryptSecret,
  sha256Hex,
  utf8ToBytes,
  type ComplianceGate,
  type EncryptedEnvelope,
} from '@wireseal/shared';
import {
  account,
  apikey,
  createNeonHttpDb,
  serializeApiKeyMetadata,
  user as userTable,
} from '@wireseal/db';
import { and, eq, isNull } from 'drizzle-orm';
import { getAuth } from './auth';
import {
  DEMO_SESSION_COOKIE_NAME,
  getDemoKeysStore,
  getVaultMasterKey,
  isLocalDemoAllowed,
  parseStoredOAuthEnvelope,
  purgeUserCredentialCache,
  readRuntimeEnvVar,
  serializeStoredOAuthEnvelope,
  upsertEncryptedCredential,
  type CredentialActor,
  type MaskedApiKeyRecord,
  type RefreshableOAuthProvider,
  type StoredCredentialType,
  type StoredOAuthEnvelope,
} from './credentials-store';
import {
  isOAuthPkceProvider,
  readCookieFromHeader,
  sanitizeReturnModel,
  type OAuthPkceProvider,
} from './oauth-pkce';

export {
  parseStoredOAuthEnvelope,
  serializeStoredOAuthEnvelope,
  type RefreshableOAuthProvider,
  type StoredOAuthEnvelope,
};

export interface ExternalOAuthIdentity {
  readonly providerId: OAuthPkceProvider;
  readonly accountId: string;
  readonly name: string;
  readonly email: string;
  readonly image: string | null;
  readonly emailVerified: boolean;
  readonly scope: string | null;
}

interface SealedNewKeyCookiePayload {
  readonly v: 1;
  readonly userId: string;
  readonly key: string;
  readonly model: string | null;
  readonly provider: OAuthPkceProvider;
  readonly exp: number;
}

export interface RevealedNewKeyPayload {
  readonly key: string;
  readonly model: string | null;
  readonly provider: OAuthPkceProvider | null;
}

const NEW_KEY_COOKIE_TTL_SECONDS = 60;
const NEW_KEY_COOKIE_TTL_MS = NEW_KEY_COOKIE_TTL_SECONDS * 1000;
const HOST_NEW_KEY_COOKIE_NAME = '__Host-wireseal_new_key';
const LOCAL_NEW_KEY_COOKIE_NAME = 'wireseal_new_key';
const SESSION_TTL_SECONDS = 60 * 60 * 24 * 7;
export const CLOUDFLARE_OAUTH_SCOPE = 'ai.read ai.write account-settings.read offline_access';
const DEFAULT_USER_API_KEY_RPM = 120;

function randomId(prefix: string, bytesLength = 16): string {
  const buf = new Uint8Array(new ArrayBuffer(bytesLength));
  globalThis.crypto.getRandomValues(buf);
  return prefix ? `${prefix}${bytesToBase64Url(buf)}` : bytesToBase64Url(buf);
}

function normalizeEmail(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim().toLowerCase();
  if (trimmed.length < 5 || trimmed.length > 254) return null;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed)) return null;
  return trimmed;
}

function normalizeDisplayName(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  return trimmed.slice(0, 80);
}

function normalizeAvatarUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 512) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'https:') {
      return parsed.toString();
    }
  } catch {
    // Ignore malformed image URL
  }
  return null;
}

function sanitizeSyntheticLocalPart(raw: string, fallbackHash: string): string {
  const cleaned = raw.toLowerCase().replace(/[^a-z0-9._-]/g, '').slice(0, 48);
  return cleaned.length > 0 ? cleaned : fallbackHash;
}

/**
 * Signs a Better Auth cookie value using the exact HMAC-SHA256 + Base64 + encodeURIComponent
 * format verified against `better-call@1.4.6` (`signCookieValue` / `getSignedCookie`).
 */
export async function signBetterAuthCookieValue(value: string, secret: string): Promise<string> {
  const encoder = new TextEncoder();
  const key = await globalThis.crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const signatureBuffer = await globalThis.crypto.subtle.sign('HMAC', key, encoder.encode(value));
  const signatureBytes = new Uint8Array(signatureBuffer);
  let binary = '';
  for (let i = 0; i < signatureBytes.length; i++) {
    binary += String.fromCharCode(signatureBytes[i]!);
  }
  const base64Signature = btoa(binary);
  return encodeURIComponent(`${value}.${base64Signature}`);
}

interface CookieSerializeOptions {
  readonly maxAge?: number;
  readonly domain?: string;
  readonly path?: string;
  readonly httpOnly?: boolean;
  readonly secure?: boolean;
  readonly sameSite?: string;
  readonly partitioned?: boolean;
}

function serializeSetCookie(
  name: string,
  encodedValue: string,
  options: CookieSerializeOptions,
): string {
  const lower = name.toLowerCase();
  const isHostPrefix = lower.startsWith('__host-');
  const isSecurePrefix = lower.startsWith('__secure-');
  const secure = isHostPrefix || isSecurePrefix ? true : Boolean(options.secure);
  const path = isHostPrefix ? '/' : options.path || '/';
  const domain = isHostPrefix ? undefined : options.domain;

  const parts = [`${name}=${encodedValue}`];
  if (typeof options.maxAge === 'number' && options.maxAge >= 0) {
    parts.push(`Max-Age=${Math.floor(options.maxAge)}`);
  }
  if (domain) {
    parts.push(`Domain=${domain}`);
  }
  if (path) {
    parts.push(`Path=${path}`);
  }
  if (options.httpOnly) {
    parts.push('HttpOnly');
  }
  if (secure) {
    parts.push('Secure');
  }
  if (options.sameSite) {
    const normalized = options.sameSite.toLowerCase();
    parts.push(`SameSite=${normalized.charAt(0).toUpperCase() + normalized.slice(1)}`);
  }
  if (options.partitioned) {
    parts.push('Partitioned');
  }
  return parts.join('; ');
}

/**
 * Generates exact Better Auth `Set-Cookie` headers matching `auth.$context.authCookies.sessionToken`
 * (and expires any stale `sessionData` cookie cache so the next read loads the fresh session).
 */
export async function buildBetterAuthSessionSetCookies(
  sessionToken: string,
  requestUrl?: URL,
): Promise<string[]> {
  const authInstance = await getAuth(requestUrl);
  const authCtx = await authInstance.$context;
  const tokenCookie = authCtx.authCookies.sessionToken;
  const dataCookie = authCtx.authCookies.sessionData;
  const maxAge = authCtx.sessionConfig.expiresIn || SESSION_TTL_SECONDS;
  const signedValue = await signBetterAuthCookieValue(sessionToken, authCtx.secret);

  const sessionSetCookie = serializeSetCookie(tokenCookie.name, signedValue, {
    ...tokenCookie.attributes,
    maxAge,
  });
  const clearStaleCacheCookie = serializeSetCookie(dataCookie.name, '', {
    ...dataCookie.attributes,
    maxAge: 0,
  });

  return [sessionSetCookie, clearStaleCacheCookie];
}

export function buildDemoSessionSetCookie(requestUrl: URL): string {
  const isHttps = requestUrl.protocol === 'https:';
  return serializeSetCookie(DEMO_SESSION_COOKIE_NAME, '1', {
    httpOnly: true,
    secure: isHttps,
    sameSite: 'lax',
    path: '/',
    maxAge: SESSION_TTL_SECONDS,
  });
}

export function buildDemoSessionClearCookie(requestUrl: URL): string {
  const isHttps = requestUrl.protocol === 'https:';
  return serializeSetCookie(DEMO_SESSION_COOKIE_NAME, '', {
    httpOnly: true,
    secure: isHttps,
    sameSite: 'lax',
    path: '/',
    maxAge: 0,
  });
}

/**
 * RFC 6265bis compliant 60-second single-use reveal cookie for freshly auto-minted `wsl_live_...` keys.
 */
export function getNewKeyCookieName(requestUrl: URL): string {
  return requestUrl.protocol === 'https:' ? HOST_NEW_KEY_COOKIE_NAME : LOCAL_NEW_KEY_COOKIE_NAME;
}

export function buildNewKeySetCookieHeader(requestUrl: URL, value: string): string {
  const isHttps = requestUrl.protocol === 'https:';
  const name = getNewKeyCookieName(requestUrl);
  return serializeSetCookie(name, value, {
    httpOnly: true,
    secure: isHttps,
    sameSite: 'lax',
    path: '/',
    maxAge: NEW_KEY_COOKIE_TTL_SECONDS,
  });
}

export function buildNewKeyClearCookieHeader(requestUrl: URL): string {
  const isHttps = requestUrl.protocol === 'https:';
  const name = getNewKeyCookieName(requestUrl);
  return serializeSetCookie(name, '', {
    httpOnly: true,
    secure: isHttps,
    sameSite: 'lax',
    path: '/',
    maxAge: 0,
  });
}

export async function sealNewKeyRevealCookie(input: {
  readonly userId: string;
  readonly isDemo: boolean;
  readonly key: string;
  readonly model: string | null;
  readonly provider: OAuthPkceProvider;
}): Promise<string | null> {
  const masterKey = await getVaultMasterKey(input.isDemo);
  if (!masterKey) return null;

  const payload: SealedNewKeyCookiePayload = {
    v: 1,
    userId: input.userId,
    key: input.key,
    model: sanitizeReturnModel(input.model),
    provider: input.provider,
    exp: Date.now() + NEW_KEY_COOKIE_TTL_MS,
  };

  const envelope = await encryptSecret(
    JSON.stringify(payload),
    masterKey,
    `new-key:${input.userId}`,
  );
  return bytesToBase64Url(utf8ToBytes(JSON.stringify(envelope)));
}

export async function verifyNewKeyRevealCookie(input: {
  readonly requestUrl: URL;
  readonly cookieHeader: string | null;
  readonly userId: string;
  readonly isDemo: boolean;
}): Promise<RevealedNewKeyPayload | null> {
  const cookieName = getNewKeyCookieName(input.requestUrl);
  const rawCookie = readCookieFromHeader(input.cookieHeader, cookieName);
  if (!rawCookie) return null;

  const masterKey = await getVaultMasterKey(input.isDemo);
  if (!masterKey) return null;

  try {
    const envelopeJson = bytesToUtf8(base64UrlToBytes(rawCookie));
    const envelope = JSON.parse(envelopeJson) as EncryptedEnvelope;
    const plaintext = await decryptSecret(envelope, masterKey, `new-key:${input.userId}`);
    const parsed = JSON.parse(plaintext) as Partial<SealedNewKeyCookiePayload>;

    if (
      parsed.v !== 1 ||
      parsed.userId !== input.userId ||
      typeof parsed.key !== 'string' ||
      !parsed.key.startsWith('wsl_live_') ||
      typeof parsed.exp !== 'number' ||
      Date.now() > parsed.exp
    ) {
      return null;
    }

    return {
      key: parsed.key,
      model: sanitizeReturnModel(typeof parsed.model === 'string' ? parsed.model : null),
      provider: isOAuthPkceProvider(parsed.provider) ? parsed.provider : null,
    };
  } catch {
    return null;
  }
}

/**
 * Resolves a stable external identity from OpenRouter PKCE token exchange:
 * 1. `user_id` returned by `POST /api/v1/auth/keys`
 * 2. Fallback: `GET https://openrouter.ai/api/v1/key` -> `data.creator_user_id`
 * 3. Deterministic fallback: `sha256Hex(key).slice(0, 24)`
 */
export async function resolveOpenRouterIdentity(
  exchangedKey: string,
  exchangeUserId: unknown,
): Promise<ExternalOAuthIdentity> {
  const keyHashFallback = (await sha256Hex(exchangedKey)).slice(0, 24);
  let externalId =
    typeof exchangeUserId === 'string' && exchangeUserId.trim().length > 0
      ? exchangeUserId.trim()
      : null;

  if (!externalId) {
    try {
      const keyInfoRes = await fetch('https://openrouter.ai/api/v1/key', {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${exchangedKey}`,
          'HTTP-Referer': 'https://wireseal.dev',
          'X-Title': 'Wireseal Gateway',
        },
        signal: AbortSignal.timeout(8_000),
      });
      if (keyInfoRes.ok) {
        const keyInfoJson = (await keyInfoRes.json()) as {
          data?: { creator_user_id?: unknown };
        };
        if (
          typeof keyInfoJson.data?.creator_user_id === 'string' &&
          keyInfoJson.data.creator_user_id.trim().length > 0
        ) {
          externalId = keyInfoJson.data.creator_user_id.trim();
        }
      }
    } catch {
      // Fall back deterministically below
    }
  }

  const stableId = (externalId ?? keyHashFallback).slice(0, 128);
  const emailLocal = sanitizeSyntheticLocalPart(stableId, keyHashFallback);

  return {
    providerId: 'openrouter',
    accountId: stableId,
    name: 'OpenRouter User',
    email: `or_${emailLocal}@oauth.wireseal.dev`,
    image: null,
    emailVerified: false,
    scope: null,
  };
}

/**
 * Safely extracts an unverified JWT `sub` claim solely as a deterministic external account handle.
 * Never trusts `email_verified` or email assertions from unverified tokens.
 */
function extractUnverifiedJwtSubject(token: string): string | null {
  const parts = token.split('.');
  if (parts.length !== 3 || !parts[1]) return null;
  try {
    const decoded = bytesToUtf8(base64UrlToBytes(parts[1]));
    const payload = JSON.parse(decoded) as { readonly sub?: unknown };
    if (typeof payload.sub === 'string' && payload.sub.trim().length > 0) {
      return payload.sub.trim();
    }
  } catch {
    // Non-JWT opaque token
  }
  return null;
}

/**
 * Resolves a stable external identity from BazaarLink PKCE key exchange (`{ key, user_id }`).
 */
export async function resolveBazaarLinkIdentity(
  exchangedKey: string,
  exchangeUserId: unknown,
): Promise<ExternalOAuthIdentity> {
  const keyHashFallback = (await sha256Hex(exchangedKey)).slice(0, 24);
  const externalId =
    typeof exchangeUserId === 'string' && exchangeUserId.trim().length > 0
      ? exchangeUserId.trim()
      : null;
  const stableId = (externalId ?? keyHashFallback).slice(0, 128);
  const emailLocal = sanitizeSyntheticLocalPart(stableId, keyHashFallback);

  return {
    providerId: 'bazaarlink',
    accountId: stableId,
    name: 'BazaarLink User',
    email: `bl_${emailLocal}@oauth.wireseal.dev`,
    image: null,
    emailVerified: false,
    scope: null,
  };
}

/**
 * Resolves a stable external identity from OrcaRouter PKCE key exchange (`{ key, user_id? }`).
 */
export async function resolveOrcaRouterIdentity(
  exchangedKey: string,
  exchangeUserId: unknown,
): Promise<ExternalOAuthIdentity> {
  const keyHashFallback = (await sha256Hex(exchangedKey)).slice(0, 24);
  const externalId =
    typeof exchangeUserId === 'string' && exchangeUserId.trim().length > 0
      ? exchangeUserId.trim()
      : null;
  const stableId = (externalId ?? keyHashFallback).slice(0, 128);
  const emailLocal = sanitizeSyntheticLocalPart(stableId, keyHashFallback);

  return {
    providerId: 'orcarouter',
    accountId: stableId,
    name: 'OrcaRouter User',
    email: `orca_${emailLocal}@oauth.wireseal.dev`,
    image: null,
    emailVerified: false,
    scope: 'api',
  };
}

/**
 * Resolves a stable external identity from Kilo Gateway OAuth 2.1 CIMD token response.
 */
export async function resolveKiloIdentity(
  accessToken: string,
  refreshToken: string | null,
  rawSubject?: unknown,
): Promise<ExternalOAuthIdentity> {
  const hashFallback = (await sha256Hex(refreshToken || accessToken)).slice(0, 24);
  const externalId =
    (typeof rawSubject === 'string' && rawSubject.trim().length > 0 ? rawSubject.trim() : null) ??
    extractUnverifiedJwtSubject(accessToken);
  const stableId = (externalId ?? hashFallback).slice(0, 128);
  const emailLocal = sanitizeSyntheticLocalPart(stableId, hashFallback);

  return {
    providerId: 'kilo-gateway',
    accountId: stableId,
    name: 'Kilo Gateway User',
    email: `kilo_${emailLocal}@oauth.wireseal.dev`,
    image: null,
    emailVerified: false,
    scope: 'kilo-gateway:inference',
  };
}

/**
 * Resolves a stable external identity from Cloudflare OAuth 2.0 account discovery.
 */
export async function resolveCloudflareIdentity(
  accountId: string,
  accountName: string | null,
  scope: string | null,
): Promise<ExternalOAuthIdentity> {
  const stableId = accountId.trim().toLowerCase().slice(0, 128);
  const hashFallback = (await sha256Hex(stableId)).slice(0, 24);
  const emailLocal = sanitizeSyntheticLocalPart(stableId, hashFallback);
  const displayName = normalizeDisplayName(accountName) ?? 'Cloudflare User';

  return {
    providerId: 'cloudflare-workers-ai',
    accountId: stableId,
    name: displayName,
    email: `cf_${emailLocal}@oauth.wireseal.dev`,
    image: null,
    emailVerified: false,
    scope: scope ?? CLOUDFLARE_OAUTH_SCOPE,
  };
}

/**
 * Resolves a stable external identity from Kado OAuth 2.0 PKCE token exchange.
 */
export async function resolveKadoIdentity(
  accessToken: string,
  rawSubject?: unknown,
  scope?: string | null,
): Promise<ExternalOAuthIdentity> {
  const hashFallback = (await sha256Hex(accessToken)).slice(0, 24);
  const externalId =
    (typeof rawSubject === 'string' && rawSubject.trim().length > 0 ? rawSubject.trim() : null) ??
    extractUnverifiedJwtSubject(accessToken);
  const stableId = (externalId ?? hashFallback).slice(0, 128);
  const emailLocal = sanitizeSyntheticLocalPart(stableId, hashFallback);

  return {
    providerId: 'kado',
    accountId: stableId,
    name: 'Kado User',
    email: `kado_${emailLocal}@oauth.wireseal.dev`,
    image: null,
    emailVerified: false,
    scope: scope ?? 'llm:inference',
  };
}

const PROVIDER_EMAIL_PREFIX: Readonly<Record<OAuthPkceProvider, string>> = {
  openrouter: 'or',
  bazaarlink: 'bl',
  orcarouter: 'orca',
  'kilo-gateway': 'kilo',
  'cloudflare-workers-ai': 'cf',
  kado: 'kado',
};

function extractClientIp(headers: Headers): string {
  const cfIp = headers.get('cf-connecting-ip')?.trim();
  if (cfIp) return cfIp;
  const xff = headers.get('x-forwarded-for')?.split(',')[0]?.trim();
  return xff ?? '';
}

async function synthesizeScopedCollisionEmail(
  identity: ExternalOAuthIdentity,
): Promise<string> {
  const prefix = PROVIDER_EMAIL_PREFIX[identity.providerId] ?? 'oauth';
  const hash = (
    await sha256Hex(`${identity.providerId}:${identity.accountId}:${randomId('', 8)}`)
  ).slice(0, 24);
  return `${prefix}_${hash}@oauth.wireseal.dev`;
}

async function linkExternalAccountToUser(
  databaseUrl: string,
  userId: string,
  identity: ExternalOAuthIdentity,
  requestUrl?: URL,
): Promise<
  | { readonly ok: true }
  | { readonly ok: false; readonly errorCode: 'account_already_linked' }
> {
  const db = createNeonHttpDb(databaseUrl);
  const now = new Date();

  const existing = await db
    .select({ id: account.id, userId: account.userId })
    .from(account)
    .where(
      and(
        eq(account.providerId, identity.providerId),
        eq(account.accountId, identity.accountId),
      ),
    )
    .limit(1);

  if (existing[0]) {
    if (existing[0].userId !== userId) {
      return { ok: false, errorCode: 'account_already_linked' };
    }
    await db
      .update(account)
      .set({
        scope: identity.scope,
        updatedAt: now,
      })
      .where(eq(account.id, existing[0].id));
    return { ok: true };
  }

  const authInstance = await getAuth(requestUrl);
  const authCtx = await authInstance.$context;
  const generatedAccountId = authCtx.generateId({ model: 'account' });
  const accountRowId =
    typeof generatedAccountId === 'string' && generatedAccountId
      ? generatedAccountId
      : randomId('acc_');

  await db.insert(account).values({
    id: accountRowId,
    accountId: identity.accountId,
    providerId: identity.providerId,
    userId,
    accessToken: null,
    refreshToken: null,
    scope: identity.scope,
    createdAt: now,
    updatedAt: now,
  });

  return { ok: true };
}

async function resolveOrProvisionPostgresUser(
  databaseUrl: string,
  identity: ExternalOAuthIdentity,
  requestUrl?: URL,
): Promise<string> {
  const db = createNeonHttpDb(databaseUrl);
  const authInstance = await getAuth(requestUrl);
  const authCtx = await authInstance.$context;
  const now = new Date();
  const normalizedEmail = identity.email.toLowerCase();

  // 1. Always match by (providerId, accountId) FIRST
  const linkedAccounts = await db
    .select({ userId: account.userId })
    .from(account)
    .where(
      and(
        eq(account.providerId, identity.providerId),
        eq(account.accountId, identity.accountId),
      ),
    )
    .limit(1);

  if (linkedAccounts[0]?.userId) {
    return linkedAccounts[0].userId;
  }

  // 2. Check existing user by email — ONLY link if BOTH external identity AND existing user are verified!
  const existingUsers = await db
    .select({ id: userTable.id, emailVerified: userTable.emailVerified })
    .from(userTable)
    .where(eq(userTable.email, normalizedEmail))
    .limit(1);

  const existingUser = existingUsers[0] ?? null;
  let userId: string | null =
    existingUser && identity.emailVerified === true && existingUser.emailVerified === true
      ? existingUser.id
      : null;

  // 3. Create fresh user row if not linked by verified email (never hijack an unverified account)
  if (!userId) {
    const emailCollided = existingUser !== null;
    const candidateEmail = emailCollided
      ? await synthesizeScopedCollisionEmail(identity)
      : normalizedEmail;
    const candidateEmailVerified = emailCollided ? false : identity.emailVerified;

    const generatedUserId = authCtx.generateId({ model: 'user' });
    const newUserId =
      typeof generatedUserId === 'string' && generatedUserId ? generatedUserId : randomId('usr_');

    try {
      await db.insert(userTable).values({
        id: newUserId,
        name: identity.name,
        email: candidateEmail,
        emailVerified: candidateEmailVerified,
        image: identity.image,
        createdAt: now,
        updatedAt: now,
      });
      userId = newUserId;
    } catch {
      // Concurrent callback race: first re-check (providerId, accountId)
      const racedAccounts = await db
        .select({ userId: account.userId })
        .from(account)
        .where(
          and(
            eq(account.providerId, identity.providerId),
            eq(account.accountId, identity.accountId),
          ),
        )
        .limit(1);

      if (racedAccounts[0]?.userId) {
        return racedAccounts[0].userId;
      }

      // Only reuse a raced email row if BOTH sides are explicitly verified
      if (!emailCollided && identity.emailVerified === true) {
        const racedUsers = await db
          .select({ id: userTable.id, emailVerified: userTable.emailVerified })
          .from(userTable)
          .where(eq(userTable.email, normalizedEmail))
          .limit(1);
        if (racedUsers[0]?.id && racedUsers[0].emailVerified === true) {
          userId = racedUsers[0].id;
        }
      }

      // If email raced with an unverified account or collided synthetically, isolate in a fresh user
      if (!userId) {
        const retryEmail = await synthesizeScopedCollisionEmail(identity);
        const retryGeneratedId = authCtx.generateId({ model: 'user' });
        const retryUserId =
          typeof retryGeneratedId === 'string' && retryGeneratedId
            ? retryGeneratedId
            : randomId('usr_');
        await db.insert(userTable).values({
          id: retryUserId,
          name: identity.name,
          email: retryEmail,
          emailVerified: false,
          image: identity.image,
          createdAt: now,
          updatedAt: now,
        });
        userId = retryUserId;
      }
    }
  }

  // 4. Link account row (upstream secrets live exclusively AES-256-GCM encrypted in user_provider_credentials)
  const existingLink = await db
    .select({ id: account.id, userId: account.userId })
    .from(account)
    .where(
      and(
        eq(account.providerId, identity.providerId),
        eq(account.accountId, identity.accountId),
      ),
    )
    .limit(1);

  if (existingLink[0]) {
    return existingLink[0].userId;
  }

  const generatedAccountId = authCtx.generateId({ model: 'account' });
  const accountRowId =
    typeof generatedAccountId === 'string' && generatedAccountId
      ? generatedAccountId
      : randomId('acc_');

  try {
    await db.insert(account).values({
      id: accountRowId,
      accountId: identity.accountId,
      providerId: identity.providerId,
      userId,
      accessToken: null,
      refreshToken: null,
      scope: identity.scope,
      createdAt: now,
      updatedAt: now,
    });
  } catch {
    // Ignore benign duplicate race on concurrent callback
  }

  return userId;
}

async function createBetterAuthSessionForUser(
  userId: string,
  requestHeaders: Headers,
  requestUrl?: URL,
): Promise<{ readonly token: string; readonly setCookies: string[] }> {
  const authInstance = await getAuth(requestUrl);
  const authCtx = await authInstance.$context;
  if (authCtx.adapter.id === 'memory') {
    throw new Error('Better Auth database adapter is unavailable.');
  }

  const ipAddress = extractClientIp(requestHeaders);
  const userAgent = requestHeaders.get('user-agent')?.slice(0, 512) ?? '';

  const created = await authCtx.internalAdapter.createSession(userId, false, {
    ipAddress,
    userAgent,
  });

  const setCookies = await buildBetterAuthSessionSetCookies(created.token, requestUrl);
  return { token: created.token, setCookies };
}

/**
 * Checks whether the user has 0 active keys; if so, atomically mints their first `wsl_live_...`
 * key (SHA-256 hashed at rest, matching `apps/gateway/src/lib/auth.ts` verbatim) and returns
 * the plaintext key ONCE so the caller can seal it into the 60-second encrypted reveal cookie.
 */
async function maybeAutoMintFirstApiKey(
  actor: CredentialActor,
  databaseUrl: string | undefined,
  zdrOnly: boolean,
): Promise<string | null> {
  const now = new Date();
  const serializedMetadata = zdrOnly ? serializeApiKeyMetadata({ zdrOnly: true }) : null;

  if (!actor.isDemo) {
    if (!databaseUrl) {
      return null;
    }
    const db = createNeonHttpDb(databaseUrl);
    const existingKeys = await db
      .select({ id: apikey.id })
      .from(apikey)
      .where(
        and(
          eq(apikey.userId, actor.userId),
          isNull(apikey.revokedAt),
          eq(apikey.enabled, true),
        ),
      )
      .limit(1);

    if (existingKeys.length > 0) {
      return null;
    }

    const rawSecretBytes = new Uint8Array(new ArrayBuffer(32));
    globalThis.crypto.getRandomValues(rawSecretBytes);
    const plaintextKey = `wsl_live_${bytesToBase64Url(rawSecretBytes)}`;
    const keyHash = await sha256Hex(plaintextKey);
    const visibleStart = plaintextKey.slice(0, 15);
    const keyId = randomId('key_', 10);

    await db.insert(apikey).values({
      id: keyId,
      name: 'Default Key',
      start: visibleStart,
      prefix: 'wsl_live_',
      key: keyHash,
      userId: actor.userId,
      enabled: true,
      rateLimitEnabled: true,
      rateLimitTimeWindow: 60_000,
      rateLimitMax: DEFAULT_USER_API_KEY_RPM,
      requestCount: 0,
      metadata: serializedMetadata,
      createdAt: now,
      updatedAt: now,
    });

    return plaintextKey;
  }

  const demoStore = getDemoKeysStore();
  const existingDemoKeys = demoStore.get(actor.userId) ?? [];
  if (existingDemoKeys.length > 0) {
    return null;
  }

  const rawSecretBytes = new Uint8Array(new ArrayBuffer(32));
  globalThis.crypto.getRandomValues(rawSecretBytes);
  const plaintextKey = `wsl_live_${bytesToBase64Url(rawSecretBytes)}`;
  const visibleStart = plaintextKey.slice(0, 15);
  const keyId = randomId('key_', 10);

  const record: MaskedApiKeyRecord = {
    id: keyId,
    name: 'Default Key',
    start: visibleStart,
    prefix: 'wsl_live_',
    enabled: true,
    createdAt: now.toISOString(),
    lastRequest: null,
    requestCount: 0,
    expiresAt: null,
    rateLimitMax: DEFAULT_USER_API_KEY_RPM,
    zdrOnly,
    scopePreset: zdrOnly ? 'zdr' : 'all',
    allowedModels: [],
    redactSecrets: false,
    compactContext: false,
    cacheEnabled: false,
  };
  demoStore.set(actor.userId, [record]);

  return plaintextKey;
}

export interface CompleteOAuthLoginInput {
  readonly requestUrl: URL;
  readonly requestHeaders: Headers;
  readonly provider: OAuthPkceProvider;
  readonly credentialType: StoredCredentialType;
  readonly upstreamSecret: string;
  readonly complianceGate: ComplianceGate | null;
  readonly keyLabel?: string;
  readonly expiresAt?: Date | null;
  readonly cookieUserId: string | null;
  readonly currentActor: CredentialActor | null;
  readonly returnModel: string | null;
  readonly zdrOnly?: boolean;
  readonly resolveIdentity: () => Promise<ExternalOAuthIdentity>;
}

export type CompleteOAuthLoginErrorCode =
  | 'auth_required'
  | 'session_failed'
  | 'vault_unavailable'
  | 'account_already_linked';

export type CompleteOAuthLoginResult =
  | {
      readonly ok: true;
      readonly actor: CredentialActor;
      readonly setCookies: readonly string[];
      readonly autoKeyMinted: boolean;
    }
  | {
      readonly ok: false;
      readonly error: CompleteOAuthLoginErrorCode;
      readonly errorCode: CompleteOAuthLoginErrorCode;
    };

function oauthFailure(code: CompleteOAuthLoginErrorCode): CompleteOAuthLoginResult {
  return { ok: false, error: code, errorCode: code };
}

/**
 * Atomic 1-Click "OAuth IS Login" completion pipeline:
 * 1. If `cookieUserId !== null` (already signed in), verifies session continuity, resolves external
 *    identity, rejects cross-user account link conflicts (`account_already_linked`), and upserts the
 *    `account` link to `cookieUserId`.
 *    Otherwise provisions/resolves the user + Better Auth session cookie (or strict localhost-only
 *    local preview cookie when `isLocalDemoAllowed` is true; fails closed everywhere else).
 * 2. Encrypts & upserts the upstream credential into `user_provider_credentials` (AES-256-GCM).
 * 3. Auto-mints the user's first `wsl_live_...` key if they have 0 active keys and seals it into a
 *    60-second single-use AES-256-GCM HttpOnly reveal cookie (`__Host-wireseal_new_key`).
 */
export async function completeOAuthLoginAndProvision(
  input: CompleteOAuthLoginInput,
): Promise<CompleteOAuthLoginResult> {
  const [databaseUrl, demoAllowed] = await Promise.all([
    readRuntimeEnvVar('DATABASE_URL'),
    isLocalDemoAllowed(input.requestHeaders, input.requestUrl),
  ]);
  const setCookies: string[] = [];
  let actor: CredentialActor;

  if (input.cookieUserId !== null) {
    if (!input.currentActor || input.currentActor.userId !== input.cookieUserId) {
      return oauthFailure('auth_required');
    }
    if (input.currentActor.isDemo && !demoAllowed) {
      return oauthFailure('auth_required');
    }
    actor = input.currentActor;

    if (!actor.isDemo) {
      if (!databaseUrl) {
        return oauthFailure('session_failed');
      }
      try {
        const identity = await input.resolveIdentity();
        const linked = await linkExternalAccountToUser(
          databaseUrl,
          actor.userId,
          identity,
          input.requestUrl,
        );
        if (!linked.ok) {
          return oauthFailure('account_already_linked');
        }
      } catch (err) {
        console.error('[wireseal-oauth] Failed to link external account:', err);
        return oauthFailure('session_failed');
      }
    }
  } else if (databaseUrl) {
    try {
      const identity = await input.resolveIdentity();
      const userId = await resolveOrProvisionPostgresUser(databaseUrl, identity, input.requestUrl);
      const { setCookies: sessionCookies } = await createBetterAuthSessionForUser(
        userId,
        input.requestHeaders,
        input.requestUrl,
      );
      setCookies.push(...sessionCookies);
      actor = { userId, isDemo: false };
    } catch (err) {
      console.error('[wireseal-oauth] Failed to provision user/session:', err);
      return oauthFailure('session_failed');
    }
  } else if (demoAllowed) {
    actor = { userId: 'demo-user-local', isDemo: true };
    setCookies.push(buildDemoSessionSetCookie(input.requestUrl));
  } else {
    return oauthFailure('session_failed');
  }

  const saved = await upsertEncryptedCredential({
    actor,
    provider: input.provider,
    keyLabel: input.keyLabel,
    credentialType: input.credentialType,
    secret: input.upstreamSecret,
    complianceGate: input.complianceGate,
    expiresAt: input.expiresAt ?? null,
  });

  if (!saved.ok) {
    return oauthFailure('vault_unavailable');
  }

  if (!actor.isDemo) {
    await purgeUserCredentialCache(actor.userId);
  }

  let autoKeyMinted = false;
  try {
    const newPlaintextKey = await maybeAutoMintFirstApiKey(
      actor,
      databaseUrl,
      Boolean(input.zdrOnly),
    );
    if (newPlaintextKey) {
      const sealedReveal = await sealNewKeyRevealCookie({
        userId: actor.userId,
        isDemo: actor.isDemo,
        key: newPlaintextKey,
        model: input.returnModel,
        provider: input.provider,
      });
      if (sealedReveal) {
        setCookies.push(buildNewKeySetCookieHeader(input.requestUrl, sealedReveal));
        autoKeyMinted = true;
      }
    }
  } catch (err) {
    // Do not fail OAuth login if optional first-key auto-mint encounters an unexpected error;
    // user still lands signed in with provider connected and can mint manually on /keys.
    console.error('[wireseal-oauth] Auto-mint first key failed:', err);
  }

  return {
    ok: true,
    actor,
    setCookies,
    autoKeyMinted,
  };
}
