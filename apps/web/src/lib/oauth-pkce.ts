import { NextResponse } from 'next/server';
import {
  base64UrlToBytes,
  bytesToBase64Url,
  bytesToUtf8,
  constantTimeEqual,
  decryptSecret,
  encryptSecret,
  utf8ToBytes,
  type EncryptedEnvelope,
} from '@wireseal/shared';
import { getVaultMasterKey, readRuntimeEnvVar } from './credentials-store';

export type OAuthPkceProvider = 'openrouter' | 'pollinations-byop';

export interface PkceMaterial {
  readonly codeVerifier: string;
  readonly codeChallenge: string;
  readonly state: string;
}

interface SealedPkceCookiePayload {
  readonly v: 1;
  readonly provider: OAuthPkceProvider;
  readonly userId: string;
  readonly state: string;
  readonly codeVerifier: string;
  readonly exp: number;
}

const PKCE_COOKIE_TTL_SECONDS = 600;
const PKCE_COOKIE_TTL_MS = PKCE_COOKIE_TTL_SECONDS * 1000;
const HOST_COOKIE_NAME = '__Host-wireseal_oauth_pkce';
const LOCAL_COOKIE_NAME = 'wireseal_oauth_pkce';

/**
 * Generates fresh CSPRNG PKCE verifier (43 chars), S256 challenge, and CSRF state nonce (32 chars).
 */
export async function generatePkceMaterial(): Promise<PkceMaterial> {
  const verifierBytes = new Uint8Array(new ArrayBuffer(32));
  globalThis.crypto.getRandomValues(verifierBytes);
  const codeVerifier = bytesToBase64Url(verifierBytes);

  const digest = await globalThis.crypto.subtle.digest('SHA-256', utf8ToBytes(codeVerifier));
  const codeChallenge = bytesToBase64Url(new Uint8Array(digest));

  const stateBytes = new Uint8Array(new ArrayBuffer(24));
  globalThis.crypto.getRandomValues(stateBytes);
  const state = bytesToBase64Url(stateBytes);

  return { codeVerifier, codeChallenge, state };
}

/**
 * RFC 6265bis compliant cookie naming:
 * - On HTTPS: `__Host-wireseal_oauth_pkce` (requires `Secure`, `Path=/`, and NO `Domain`).
 * - On `http://localhost`: `wireseal_oauth_pkce` (`Path=/`).
 */
export function getOAuthPkceCookieName(requestUrl: URL): string {
  return requestUrl.protocol === 'https:' ? HOST_COOKIE_NAME : LOCAL_COOKIE_NAME;
}

export function buildPkceSetCookieHeader(requestUrl: URL, value: string): string {
  const isHttps = requestUrl.protocol === 'https:';
  const name = getOAuthPkceCookieName(requestUrl);
  const parts = [
    `${name}=${value}`,
    'HttpOnly',
    ...(isHttps ? ['Secure'] : []),
    'SameSite=Lax',
    'Path=/',
    `Max-Age=${PKCE_COOKIE_TTL_SECONDS}`,
  ];
  return parts.join('; ');
}

export function buildPkceClearCookieHeader(requestUrl: URL): string {
  const isHttps = requestUrl.protocol === 'https:';
  const name = getOAuthPkceCookieName(requestUrl);
  const parts = [
    `${name}=`,
    'HttpOnly',
    ...(isHttps ? ['Secure'] : []),
    'SameSite=Lax',
    'Path=/',
    'Max-Age=0',
  ];
  return parts.join('; ');
}

function readCookieFromHeader(cookieHeader: string | null, name: string): string | null {
  if (!cookieHeader) return null;
  const pairs = cookieHeader.split(';');
  for (const rawPair of pairs) {
    const idx = rawPair.indexOf('=');
    if (idx <= 0) continue;
    const key = rawPair.slice(0, idx).trim();
    if (key === name) {
      return rawPair.slice(idx + 1).trim();
    }
  }
  return null;
}

/**
 * Encrypts the single-use PKCE state + codeVerifier payload with AES-256-GCM bound to AAD `oauth-pkce:<provider>`.
 */
export async function sealPkceStateCookie(input: {
  readonly provider: OAuthPkceProvider;
  readonly userId: string;
  readonly isDemo: boolean;
  readonly state: string;
  readonly codeVerifier: string;
}): Promise<string | null> {
  const masterKey = await getVaultMasterKey(input.isDemo);
  if (!masterKey) return null;

  const payload: SealedPkceCookiePayload = {
    v: 1,
    provider: input.provider,
    userId: input.userId,
    state: input.state,
    codeVerifier: input.codeVerifier,
    exp: Date.now() + PKCE_COOKIE_TTL_MS,
  };

  const envelope = await encryptSecret(
    JSON.stringify(payload),
    masterKey,
    `oauth-pkce:${input.provider}`,
  );

  return bytesToBase64Url(utf8ToBytes(JSON.stringify(envelope)));
}

export type VerifyPkceCookieResult =
  | { readonly ok: true; readonly codeVerifier: string }
  | { readonly ok: false; readonly reason: 'missing_cookie' | 'vault_unavailable' | 'state_mismatch' | 'expired' };

/**
 * Decrypts and verifies the single-use PKCE state cookie with constant-time CSRF state comparison.
 */
export async function verifyPkceStateCookie(input: {
  readonly requestUrl: URL;
  readonly cookieHeader: string | null;
  readonly provider: OAuthPkceProvider;
  readonly userId: string;
  readonly isDemo: boolean;
  readonly receivedState: string | null;
}): Promise<VerifyPkceCookieResult> {
  if (!input.receivedState) {
    return { ok: false, reason: 'state_mismatch' };
  }

  const cookieName = getOAuthPkceCookieName(input.requestUrl);
  const rawCookie = readCookieFromHeader(input.cookieHeader, cookieName);
  if (!rawCookie) {
    return { ok: false, reason: 'missing_cookie' };
  }

  const masterKey = await getVaultMasterKey(input.isDemo);
  if (!masterKey) {
    return { ok: false, reason: 'vault_unavailable' };
  }

  try {
    const envelopeJson = bytesToUtf8(base64UrlToBytes(rawCookie));
    const envelope = JSON.parse(envelopeJson) as EncryptedEnvelope;
    const plaintext = await decryptSecret(
      envelope,
      masterKey,
      `oauth-pkce:${input.provider}`,
    );
    const parsed = JSON.parse(plaintext) as Partial<SealedPkceCookiePayload>;

    if (
      parsed.v !== 1 ||
      parsed.provider !== input.provider ||
      parsed.userId !== input.userId ||
      typeof parsed.state !== 'string' ||
      typeof parsed.codeVerifier !== 'string' ||
      typeof parsed.exp !== 'number'
    ) {
      return { ok: false, reason: 'state_mismatch' };
    }

    if (Date.now() > parsed.exp) {
      return { ok: false, reason: 'expired' };
    }

    const expectedBytes = utf8ToBytes(parsed.state);
    const receivedBytes = utf8ToBytes(input.receivedState);
    if (!constantTimeEqual(expectedBytes, receivedBytes)) {
      return { ok: false, reason: 'state_mismatch' };
    }

    return { ok: true, codeVerifier: parsed.codeVerifier };
  } catch {
    return { ok: false, reason: 'state_mismatch' };
  }
}

/**
 * Pollinations BYOP OAuth 2.1 `client_id` rule (Section 4.3):
 * - If `POLLINATIONS_APP_KEY` is unset, return `undefined` and OMIT `client_id` completely!
 * - Only send `client_id` when a valid registered `pk_...` App Key is configured.
 */
export async function resolvePollinationsAppKey(): Promise<string | undefined> {
  const raw = await readRuntimeEnvVar('POLLINATIONS_APP_KEY');
  if (!raw) return undefined;
  if (!raw.startsWith('pk_')) {
    console.warn(
      '[wireseal-oauth] Ignoring POLLINATIONS_APP_KEY because it does not start with "pk_".',
    );
    return undefined;
  }
  return raw;
}

/**
 * Builds a canonical 303 redirect to `/keys` with query parameters and optional single-use cookie expiration.
 */
export function redirectToKeys(
  requestUrl: URL,
  params: Record<string, string>,
  options?: { readonly clearPkceCookie?: boolean },
): NextResponse {
  const target = new URL('/keys', requestUrl.origin);
  for (const [k, v] of Object.entries(params)) {
    target.searchParams.set(k, v);
  }
  const response = NextResponse.redirect(target, { status: 303 });
  response.headers.set('Cache-Control', 'no-store');
  if (options?.clearPkceCookie) {
    response.headers.append('Set-Cookie', buildPkceClearCookieHeader(requestUrl));
  }
  return response;
}
