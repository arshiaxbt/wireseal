// SPDX-License-Identifier: AGPL-3.0-only
import { resolveBaseUrl } from '@/lib/auth';
import {
  clearGatewayCredentialCooldown,
  isLocalDemoAllowed,
  purgeUserCredentialCache,
  resolveCredentialActor,
} from '@/lib/credentials-store';
import {
  redirectToKeys,
  redirectToValidatedPath,
  verifyPkceStateCookie,
} from '@/lib/oauth-pkce';
import {
  completeOAuthLoginAndProvision,
  resolveKiloIdentity,
  serializeStoredOAuthEnvelope,
} from '@/lib/oauth-session';

const KILO_ISSUER = 'https://uts.kiloapps.io';
const KILO_TOKEN_URL = 'https://uts.kiloapps.io/token';
const KILO_RESOURCE = 'https://ai-gateway.kilo.ai';
const KILO_SCOPE = 'kilo-gateway:inference';
const DEFAULT_TOKEN_TTL_SECONDS = 3600;

interface KiloIssuedToken {
  readonly scope?: unknown;
  readonly access_token?: unknown;
  readonly expires_in?: unknown;
}

interface KiloTokenResponse {
  readonly access_token?: unknown;
  readonly refresh_token?: unknown;
  readonly expires_in?: unknown;
  readonly scope?: unknown;
  readonly user_id?: unknown;
  readonly sub?: unknown;
  readonly issued_tokens?: readonly KiloIssuedToken[];
}

export async function GET(request: Request) {
  const rawRequestUrl = new URL(request.url);
  const baseOrigin = await resolveBaseUrl(rawRequestUrl);
  const requestUrl = new URL(rawRequestUrl.pathname + rawRequestUrl.search, baseOrigin);
  const { searchParams } = requestUrl;

  if (searchParams.get('error')) {
    return redirectToKeys(
      requestUrl,
      { oauth_cancelled: 'kilo-gateway' },
      { clearPkceCookie: true },
    );
  }

  // RFC 9207 Issuer Identification check when `iss` is returned by Kilo's authorization server
  const receivedIss = searchParams.get('iss')?.trim();
  if (receivedIss && receivedIss !== KILO_ISSUER) {
    return redirectToKeys(
      requestUrl,
      { oauth_error: 'state_mismatch', provider: 'kilo-gateway' },
      { clearPkceCookie: true },
    );
  }

  const [currentActor, demoAllowed] = await Promise.all([
    resolveCredentialActor(request.headers, { requestUrl, disableCookieCache: true }),
    isLocalDemoAllowed(request.headers, rawRequestUrl),
  ]);
  const isDemo = currentActor ? currentActor.isDemo : demoAllowed;

  const code = searchParams.get('code')?.trim();
  const receivedState = searchParams.get('state')?.trim() ?? null;
  const receivedStates = searchParams.getAll('state');

  const verified = await verifyPkceStateCookie({
    requestUrl,
    cookieHeader: request.headers.get('cookie'),
    provider: 'kilo-gateway',
    currentUserId: currentActor?.userId ?? null,
    isDemo,
    receivedState,
    receivedStates,
  });

  if (!verified.ok) {
    return redirectToKeys(
      requestUrl,
      {
        oauth_error:
          verified.reason === 'vault_unavailable' ? 'vault_unavailable' : 'state_mismatch',
        provider: 'kilo-gateway',
      },
      { clearPkceCookie: true },
    );
  }

  if (!code) {
    return redirectToKeys(
      requestUrl,
      { oauth_error: 'missing_code', provider: 'kilo-gateway' },
      { clearPkceCookie: true },
    );
  }

  const clientId = `${requestUrl.origin}/oauth/kilo-client.json`;
  const redirectUri = `${requestUrl.origin}/api/oauth/kilo/callback`;

  let accessToken: string | null = null;
  let refreshToken: string | null = null;
  let expiresInSec = DEFAULT_TOKEN_TTL_SECONDS;
  let rawSubject: unknown = null;

  try {
    const form = new URLSearchParams({
      grant_type: 'authorization_code',
      client_id: clientId,
      code,
      redirect_uri: redirectUri,
      code_verifier: verified.codeVerifier,
      scope: KILO_SCOPE,
      resource: KILO_RESOURCE,
    });

    // Public OAuth 2.1 CIMD client (`token_endpoint_auth_method: "none"`): NEVER send Authorization header
    const tokenRes = await fetch(KILO_TOKEN_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
      },
      body: form.toString(),
      signal: AbortSignal.timeout(10_000),
    });

    if (!tokenRes.ok) {
      return redirectToKeys(
        requestUrl,
        { oauth_error: 'exchange_failed', provider: 'kilo-gateway' },
        { clearPkceCookie: true },
      );
    }

    const tokenJson = (await tokenRes.json()) as KiloTokenResponse;

    // Extract inference-scoped JWT from `issued_tokens[]` before falling back to top-level `access_token`
    const inferenceToken = Array.isArray(tokenJson.issued_tokens)
      ? tokenJson.issued_tokens.find((t) => t?.scope === KILO_SCOPE)
      : undefined;

    if (
      typeof inferenceToken?.access_token === 'string' &&
      inferenceToken.access_token.trim().length > 0
    ) {
      accessToken = inferenceToken.access_token.trim();
    } else if (
      typeof tokenJson.access_token === 'string' &&
      tokenJson.access_token.trim().length > 0
    ) {
      accessToken = tokenJson.access_token.trim();
    }

    if (
      typeof inferenceToken?.expires_in === 'number' &&
      Number.isFinite(inferenceToken.expires_in) &&
      inferenceToken.expires_in > 0
    ) {
      expiresInSec = inferenceToken.expires_in;
    } else if (
      typeof tokenJson.expires_in === 'number' &&
      Number.isFinite(tokenJson.expires_in) &&
      tokenJson.expires_in > 0
    ) {
      expiresInSec = tokenJson.expires_in;
    }

    if (
      typeof tokenJson.refresh_token === 'string' &&
      tokenJson.refresh_token.trim().length > 0
    ) {
      refreshToken = tokenJson.refresh_token.trim();
    }

    rawSubject = tokenJson.user_id ?? tokenJson.sub ?? null;
  } catch {
    return redirectToKeys(
      requestUrl,
      { oauth_error: 'exchange_failed', provider: 'kilo-gateway' },
      { clearPkceCookie: true },
    );
  }

  if (!accessToken) {
    return redirectToKeys(
      requestUrl,
      { oauth_error: 'invalid_token', provider: 'kilo-gateway' },
      { clearPkceCookie: true },
    );
  }

  const expiresAtMs = Date.now() + expiresInSec * 1000;
  const storedEnvelope = serializeStoredOAuthEnvelope({
    __wiresealOAuth: 1,
    provider: 'kilo-gateway',
    accessToken,
    refreshToken,
    expiresAtMs,
    clientId,
    resource: KILO_RESOURCE,
    scope: KILO_SCOPE,
  });

  const provisioned = await completeOAuthLoginAndProvision({
    requestUrl,
    requestHeaders: request.headers,
    provider: 'kilo-gateway',
    credentialType: 'oauth-kilo',
    upstreamSecret: storedEnvelope,
    complianceGate: null,
    // Keep DB row non-expiring when refreshToken exists so Gateway performs rotating auto-refresh
    expiresAt: refreshToken ? null : new Date(expiresAtMs),
    cookieUserId: verified.cookieUserId,
    currentActor,
    returnModel: verified.returnModel,
    zdrOnly: verified.zdrOnly,
    resolveIdentity: () => resolveKiloIdentity(accessToken, refreshToken, rawSubject),
  });

  if (!provisioned.ok) {
    return redirectToKeys(
      requestUrl,
      { oauth_error: provisioned.errorCode, provider: 'kilo-gateway' },
      { clearPkceCookie: true },
    );
  }

  if (!provisioned.actor.isDemo) {
    await purgeUserCredentialCache(provisioned.actor.userId);
    await clearGatewayCredentialCooldown(provisioned.actor.userId, 'kilo-gateway', 'primary');
  }

  if (verified.returnTo) {
    return redirectToValidatedPath(requestUrl, verified.returnTo, {
      clearPkceCookie: true,
      extraSetCookies: provisioned.setCookies,
    });
  }

  const redirectParams: Record<string, string> = { connected: 'kilo-gateway' };
  if (provisioned.autoKeyMinted) {
    redirectParams.auto_key = '1';
  }
  if (verified.returnModel) {
    redirectParams.model = verified.returnModel;
  }

  return redirectToKeys(requestUrl, redirectParams, {
    clearPkceCookie: true,
    extraSetCookies: provisioned.setCookies,
  });
}
