// SPDX-License-Identifier: AGPL-3.0-only
import { NextResponse } from 'next/server';
import {
  base64UrlToBytes,
  bytesToBase64Url,
  bytesToUtf8,
  constantTimeEqual,
  decryptSecret,
  encryptSecret,
  MAX_COMBO_STEPS,
  parseModelSlugModifiers,
  resolveModelOrAlias,
  utf8ToBytes,
  type EncryptedEnvelope,
} from '@wireseal/shared';
import { parseConnectClient, type ConnectTarget } from './connect-target';
import { MAX_MCP_RETURN_BYTES, saveMcpAuthorizeRequest } from './mcp-oauth';
import { getVaultMasterKey, type CredentialActor } from './credentials-store';
import { requiresEmailVerification } from './email-verification-guard';

export const OAUTH_PKCE_PROVIDERS = [
  'openrouter',
  'bazaarlink',
  'orcarouter',
  'kilo-gateway',
  'cloudflare-workers-ai',
  'kado',
] as const;

export type OAuthPkceProvider = (typeof OAUTH_PKCE_PROVIDERS)[number];

const OAUTH_PKCE_PROVIDER_SET = new Set<string>(OAUTH_PKCE_PROVIDERS);

export function isOAuthPkceProvider(raw: unknown): raw is OAuthPkceProvider {
  return typeof raw === 'string' && OAUTH_PKCE_PROVIDER_SET.has(raw);
}

export interface PkceMaterial {
  readonly codeVerifier: string;
  readonly codeChallenge: string;
  readonly state: string;
}

interface SealedPkceCookiePayload {
  readonly v: 1;
  readonly provider: OAuthPkceProvider;
  readonly userId: string | null;
  readonly state: string;
  readonly codeVerifier: string;
  readonly returnModel: string | null;
  readonly returnClient?: ConnectTarget;
  readonly returnTo?: string | null;
  readonly zdrOnly?: boolean;
  readonly legacyRecovery?: boolean;
  readonly cloudflareAccountId?: string | null;
  readonly exp: number;
}

const PKCE_COOKIE_TTL_SECONDS = 600;
const PKCE_COOKIE_TTL_MS = PKCE_COOKIE_TTL_SECONDS * 1000;
const HOST_COOKIE_NAME = '__Host-wireseal_oauth_pkce';
const LOCAL_COOKIE_NAME = 'wireseal_oauth_pkce';
const SAFE_MODEL_SLUG_RE = /^[a-zA-Z0-9._:/-]{1,160}$/;

/**
 * Validates and sanitizes an optional `?model=<modelId>` query parameter.
 * Prefers exact catalog/alias resolution via `resolveModelOrAlias`, with a strict
 * 160-character safe-slug fallback for dynamically synced model IDs.
 */
export function sanitizeReturnModel(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 512) return null;
  if (trimmed.includes(',')) {
    const steps = trimmed.split(',');
    return steps.length <= MAX_COMBO_STEPS && steps.every(step => SAFE_MODEL_SLUG_RE.test(step))
      ? trimmed : null;
  }
  if (trimmed.length > 160) return null;

  const resolved = resolveModelOrAlias(trimmed);
  if (resolved) {
    return resolved.requestedId;
  }

  if (SAFE_MODEL_SLUG_RE.test(trimmed)) {
    return trimmed;
  }

  return null;
}

/**
 * Strictly validates an optional same-origin relative `return_to` path for OAuth login callbacks.
 * Only permits the consent page and its opaque, same-origin resume handle
 * so this parameter can never become an open redirect.
 */
export function sanitizeOAuthReturnTo(raw: string | null | undefined): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || utf8ToBytes(trimmed).length > MAX_MCP_RETURN_BYTES) return null;
  if (/^\/api\/oauth\/mcp\/authorize\?req=[A-Za-z0-9_-]{32}$/.test(trimmed)) return trimmed;
  if (!trimmed.startsWith('/oauth/authorize')) return null;
  if (trimmed.startsWith('//') || trimmed.includes('\\') || /[\u0000-\u001f\u007f]/.test(trimmed)) {
    return null;
  }
  try {
    const parsed = new URL(trimmed, 'https://wireseal.dev');
    if (parsed.origin !== 'https://wireseal.dev' || parsed.pathname !== '/oauth/authorize') {
      return null;
    }
    return `${parsed.pathname}${parsed.search}`;
  } catch {
    return null;
  }
}

export async function prepareOAuthStart(request: Request, canonicalUrl: URL, isDemo: boolean) {
  const prefix = `${getOAuthPkceCookieName(canonicalUrl)}_`;
  const cookies = request.headers.get('cookie')?.split(';') ?? [];
  const error = (code: string, status: number) =>
    NextResponse.json({ error: code }, { status, headers: { 'Cache-Control': 'no-store' } });
  if (cookies.filter((pair) => pair.trim().startsWith(prefix)).length >= 8) {
    return error('too_many_pending_flows', 429);
  }
  const raw = canonicalUrl.searchParams.get('return_to');
  if (!raw) return null;
  if (utf8ToBytes(raw).length > MAX_MCP_RETURN_BYTES) return error('invalid_request', 413);
  const path = sanitizeOAuthReturnTo(raw);
  if (!path) return error('invalid_request', 400);
  if (path.startsWith('/api/oauth/mcp/authorize?')) return path;
  try {
    return await saveMcpAuthorizeRequest(path, canonicalUrl, { allowDemoFallback: isDemo })
      ?? error('invalid_request', 400);
  } catch {
    return error('temporarily_unavailable', 503);
  }
}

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
export function getOAuthPkceCookieName(requestUrl: URL, state?: string): string {
  const base = requestUrl.protocol === 'https:' ? HOST_COOKIE_NAME : LOCAL_COOKIE_NAME;
  // Generated states are exactly 32 base64url characters. Never reflect arbitrary query text.
  return state && /^[A-Za-z0-9_-]{32}$/.test(state) ? `${base}_${state}` : base;
}

export function buildPkceSetCookieHeader(requestUrl: URL, value: string, state: string): string {
  const isHttps = requestUrl.protocol === 'https:';
  const name = getOAuthPkceCookieName(requestUrl, state);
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

export function buildPkceClearCookieHeader(requestUrl: URL, state: string): string {
  const isHttps = requestUrl.protocol === 'https:';
  const name = getOAuthPkceCookieName(requestUrl, state);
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

export function readCookieFromHeader(cookieHeader: string | null, name: string): string | null {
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
 * Supports both authenticated account-linking (`userId: string`) and unauthenticated 1-click OAuth login (`userId: null`).
 */
export async function sealPkceStateCookie(input: {
  readonly provider: OAuthPkceProvider;
  readonly userId: string | null;
  readonly isDemo: boolean;
  readonly state: string;
  readonly codeVerifier: string;
  readonly returnModel?: string | null;
  readonly returnClient?: string | null;
  readonly returnTo?: string | null;
  readonly zdrOnly?: boolean;
  readonly legacyRecovery?: boolean;
  readonly cloudflareAccountId?: string | null;
}): Promise<string | null> {
  const masterKey = await getVaultMasterKey(input.isDemo);
  if (!masterKey) return null;

  const safeReturnTo = sanitizeOAuthReturnTo(input.returnTo);
  const rawCfAccount = input.cloudflareAccountId?.trim().toLowerCase() ?? null;
  const safeCfAccount = rawCfAccount && /^[a-f0-9]{32}$/.test(rawCfAccount) ? rawCfAccount : null;
  const returnClient = parseConnectClient(input.returnClient);
  const payload: SealedPkceCookiePayload = {
    v: 1,
    provider: input.provider,
    userId: input.userId,
    state: input.state,
    codeVerifier: input.codeVerifier,
    returnModel: sanitizeReturnModel(input.returnModel),
    ...(returnClient ? { returnClient } : {}),
    ...(safeReturnTo ? { returnTo: safeReturnTo } : {}),
    ...(input.zdrOnly ? { zdrOnly: true } : {}),
    ...(input.legacyRecovery ? { legacyRecovery: true } : {}),
    ...(safeCfAccount ? { cloudflareAccountId: safeCfAccount } : {}),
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
  | {
      readonly ok: true;
      readonly codeVerifier: string;
      readonly cookieUserId: string | null;
      readonly returnModel: string | null;
      readonly returnClient: ConnectTarget | null;
      readonly returnTo: string | null;
      readonly zdrOnly: boolean;
      readonly legacyRecovery: boolean;
      readonly cloudflareAccountId: string | null;
    }
  | {
      readonly ok: false;
      readonly reason: 'missing_cookie' | 'vault_unavailable' | 'state_mismatch' | 'expired';
    };

/**
 * Decrypts and verifies the single-use PKCE state cookie with constant-time CSRF state comparison.
 * - If `cookie.userId` is non-null, requires `currentUserId === cookie.userId` (no cross-account CSRF).
 * - If multiple `state` parameters arrive (e.g. callback_url + top-level query param), every non-empty
 *   value must match in constant time.
 */
export async function verifyPkceStateCookie(input: {
  readonly requestUrl: URL;
  readonly cookieHeader: string | null;
  readonly provider: OAuthPkceProvider;
  readonly currentUserId: string | null;
  readonly isDemo: boolean;
  readonly receivedState: string | null;
  readonly receivedStates?: readonly string[];
}): Promise<VerifyPkceCookieResult> {
  const candidateStates = (
    input.receivedStates && input.receivedStates.length > 0
      ? input.receivedStates
      : input.receivedState
        ? [input.receivedState]
        : []
  )
    .map((s) => s.trim())
    .filter((s) => s.length > 0);

  if (candidateStates.length === 0) {
    return { ok: false, reason: 'state_mismatch' };
  }

  const cookieName = getOAuthPkceCookieName(input.requestUrl, candidateStates[0]);
  const rawCookie = readCookieFromHeader(input.cookieHeader, cookieName)
    ?? readCookieFromHeader(input.cookieHeader, getOAuthPkceCookieName(input.requestUrl));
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

    const cookieUserId =
      parsed.userId === null || typeof parsed.userId === 'string' ? parsed.userId : undefined;
    if (
      parsed.v !== 1 ||
      parsed.provider !== input.provider ||
      cookieUserId === undefined ||
      typeof parsed.state !== 'string' ||
      typeof parsed.codeVerifier !== 'string' ||
      typeof parsed.exp !== 'number'
    ) {
      return { ok: false, reason: 'state_mismatch' };
    }

    if (Date.now() > parsed.exp) {
      return { ok: false, reason: 'expired' };
    }

    // Require exact session continuity between /start and /callback:
    // - If signed in at /start, callback must belong to the same user.
    // - If signed out at /start (cookieUserId === null) and the user signed in mid-flow
    //   in another tab (currentUserId !== null), reject instead of overwriting their session.
    if (cookieUserId !== input.currentUserId) {
      return { ok: false, reason: 'state_mismatch' };
    }

    const expectedBytes = utf8ToBytes(parsed.state);
    for (const candidate of candidateStates) {
      if (!constantTimeEqual(expectedBytes, utf8ToBytes(candidate))) {
        return { ok: false, reason: 'state_mismatch' };
      }
    }

    const returnModel = sanitizeReturnModel(
      typeof parsed.returnModel === 'string' ? parsed.returnModel : null,
    );
    const parsedCfAccount =
      typeof parsed.cloudflareAccountId === 'string' && /^[a-f0-9]{32}$/.test(parsed.cloudflareAccountId)
        ? parsed.cloudflareAccountId
        : null;
    return {
      ok: true,
      codeVerifier: parsed.codeVerifier,
      cookieUserId,
      returnModel,
      returnClient: parseConnectClient(typeof parsed.returnClient === 'string' ? parsed.returnClient : null),
      returnTo: sanitizeOAuthReturnTo(
        typeof parsed.returnTo === 'string' ? parsed.returnTo : null,
      ),
      zdrOnly: Boolean(parsed.zdrOnly || returnModel?.split(',').some(id => parseModelSlugModifiers(id).modifiers.zdr)),
      legacyRecovery: Boolean(parsed.legacyRecovery),
      cloudflareAccountId: parsedCfAccount,
    };
  } catch {
    return { ok: false, reason: 'state_mismatch' };
  }
}

function clearCallbackCookie(response: NextResponse, requestUrl: URL) {
  const states = requestUrl.searchParams.getAll('state').map((s) => s.trim()).filter(Boolean);
  const state = states[0];
  if (!state || !/^[A-Za-z0-9_-]{32}$/.test(state) || states.some((s) => s !== state)) return;
  response.headers.append('Set-Cookie', buildPkceClearCookieHeader(requestUrl, state));
}

/**
 * Builds a canonical 303 redirect to `/keys` with query parameters, optional single-use
 * PKCE cookie expiration, and optional extra Set-Cookie headers (session + one-time key reveal).
 */
export function redirectToKeys(
  requestUrl: URL,
  params: Record<string, string>,
  options?: {
    readonly clearPkceCookie?: boolean;
    readonly extraSetCookies?: readonly string[];
  },
): NextResponse {
  const target = new URL('/keys', requestUrl.origin);
  for (const [k, v] of Object.entries(params)) {
    target.searchParams.set(k, v);
  }
  const response = NextResponse.redirect(target, { status: 303 });
  response.headers.set('Cache-Control', 'no-store');
  if (options?.clearPkceCookie) {
    clearCallbackCookie(response, requestUrl);
  }
  if (options?.extraSetCookies) {
    for (const cookieHeader of options.extraSetCookies) {
      response.headers.append('Set-Cookie', cookieHeader);
    }
  }
  return response;
}

/**
 * Redirects back to a validated same-origin relative path (such as `/oauth/authorize?...`)
 * after 1-click OpenRouter OAuth sign-in, preserving session cookies.
 */
function redirectToValidatedPath(
  requestUrl: URL,
  validatedRelativePath: string,
  options?: {
    readonly clearPkceCookie?: boolean;
    readonly extraSetCookies?: readonly string[];
  },
): NextResponse {
  const safePath = sanitizeOAuthReturnTo(validatedRelativePath) ?? '/keys';
  const target = new URL(safePath, requestUrl.origin);
  const response = NextResponse.redirect(target, { status: 303 });
  response.headers.set('Cache-Control', 'no-store');
  if (options?.clearPkceCookie) {
    clearCallbackCookie(response, requestUrl);
  }
  if (options?.extraSetCookies) {
    for (const cookieHeader of options.extraSetCookies) {
      response.headers.append('Set-Cookie', cookieHeader);
    }
  }
  return response;
}

/**
 * Enforces mandatory real-account authentication before connecting any upstream provider OAuth.
 * Anonymous sign-in via provider OAuth is permanently disabled; only signed-out requests carrying
 * `?mode=legacy_recovery` are permitted to look up a pre-existing legacy account (never creates new users).
 */
export function guardProviderOAuthStart(input: {
  readonly canonicalUrl: URL;
  readonly provider: OAuthPkceProvider;
  readonly actor: CredentialActor | null;
  readonly databaseUrl: string | undefined;
  readonly demoAllowed: boolean;
}): { readonly ok: true; readonly legacyRecovery: boolean } | { readonly ok: false; readonly response: NextResponse } {
  const { canonicalUrl, provider, actor, databaseUrl, demoAllowed } = input;
  const legacyRecovery =
    canonicalUrl.searchParams.get('mode')?.trim().toLowerCase() === 'legacy_recovery';

  if (actor) {
    if (requiresEmailVerification(actor)) {
      const target = new URL('/account', canonicalUrl.origin);
      target.searchParams.set('verify_email', '1');
      const res = NextResponse.redirect(target, { status: 303 });
      res.headers.set('Cache-Control', 'no-store');
      return { ok: false, response: res };
    }
    return { ok: true, legacyRecovery: false };
  }

  if (!legacyRecovery) {
    const params: Record<string, string> = {
      oauth_error: 'auth_required',
      provider,
    };
    const model = sanitizeReturnModel(canonicalUrl.searchParams.get('model'));
    const client = parseConnectClient(canonicalUrl.searchParams.get('client'));
    const zdr = canonicalUrl.searchParams.get('zdr')?.trim().toLowerCase();
    if (model) params.model = model;
    if (client) params.client = client;
    if (zdr === '1' || zdr === 'true') params.zdr = '1';
    return { ok: false, response: redirectToKeys(canonicalUrl, params) };
  }

  if (!databaseUrl && !demoAllowed) {
    return {
      ok: false,
      response: redirectToKeys(canonicalUrl, { oauth_error: 'session_failed', provider }),
    };
  }

  return { ok: true, legacyRecovery: true };
}

export function redirectAfterProviderLogin(
  requestUrl: URL,
  provider: OAuthPkceProvider,
  verified: Extract<VerifyPkceCookieResult, { ok: true }>,
  provisioned: {
    readonly setCookies: readonly string[];
    readonly autoKeyMinted: boolean;
    readonly requiresEmailVerification?: boolean;
  },
): NextResponse {
  const options = { clearPkceCookie: true, extraSetCookies: provisioned.setCookies };
  if (provisioned.requiresEmailVerification) {
    const target = new URL('/account', requestUrl.origin);
    target.searchParams.set('verify_email', '1');
    const response = NextResponse.redirect(target, { status: 303 });
    response.headers.set('Cache-Control', 'no-store');
    clearCallbackCookie(response, requestUrl);
    for (const cookieHeader of provisioned.setCookies) {
      response.headers.append('Set-Cookie', cookieHeader);
    }
    return response;
  }
  if (verified.returnTo) {
    return redirectToValidatedPath(requestUrl, verified.returnTo, options);
  }
  const params: Record<string, string> = { connected: provider };
  if (provisioned.autoKeyMinted) params.auto_key = '1';
  if (verified.returnModel) params.model = verified.returnModel;
  if (verified.returnClient) params.client = verified.returnClient;
  if (verified.zdrOnly) params.zdr = '1';
  return redirectToKeys(requestUrl, params, options);
}
