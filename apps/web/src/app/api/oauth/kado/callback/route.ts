// SPDX-License-Identifier: AGPL-3.0-only
import { resolveBaseUrl } from '@/lib/auth';
import {
  clearGatewayCredentialCooldown,
  isLocalDemoAllowed,
  purgeUserCredentialCache,
  readRuntimeEnvVar,
  resolveCredentialActor,
} from '@/lib/credentials-store';
import {
  redirectToKeys,
  redirectToValidatedPath,
  verifyPkceStateCookie,
} from '@/lib/oauth-pkce';
import {
  completeOAuthLoginAndProvision,
  resolveKadoIdentity,
  serializeStoredOAuthEnvelope,
} from '@/lib/oauth-session';

const KADO_TOKEN_URL = 'https://api.kado.so/oauth/token';
const KADO_OAUTH_SCOPE = 'llm:inference';
const DEFAULT_TOKEN_TTL_SECONDS = 3600;

export async function GET(request: Request) {
  const rawRequestUrl = new URL(request.url);
  const baseOrigin = await resolveBaseUrl(rawRequestUrl);
  const requestUrl = new URL(rawRequestUrl.pathname + rawRequestUrl.search, baseOrigin);
  const { searchParams } = requestUrl;

  if (searchParams.get('error')) {
    return redirectToKeys(
      requestUrl,
      { oauth_cancelled: 'kado' },
      { clearPkceCookie: true },
    );
  }

  const [clientId, clientSecret] = await Promise.all([
    readRuntimeEnvVar('KADO_OAUTH_CLIENT_ID'),
    readRuntimeEnvVar('KADO_OAUTH_CLIENT_SECRET'),
  ]);

  if (!clientId) {
    return redirectToKeys(
      requestUrl,
      { oauth_error: 'oauth_not_configured', provider: 'kado' },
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
    provider: 'kado',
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
        provider: 'kado',
      },
      { clearPkceCookie: true },
    );
  }

  if (!code) {
    return redirectToKeys(
      requestUrl,
      { oauth_error: 'missing_code', provider: 'kado' },
      { clearPkceCookie: true },
    );
  }

  const redirectUri = `${requestUrl.origin}/api/oauth/kado/callback`;

  let accessToken: string | null = null;
  let refreshToken: string | null = null;
  let expiresInSec = DEFAULT_TOKEN_TTL_SECONDS;
  let grantedScope: string = KADO_OAUTH_SCOPE;
  let rawSubject: unknown = null;

  try {
    const form = new URLSearchParams({
      grant_type: 'authorization_code',
      client_id: clientId,
      code,
      redirect_uri: redirectUri,
      code_verifier: verified.codeVerifier,
    });
    if (clientSecret) {
      form.set('client_secret', clientSecret);
    }

    const tokenRes = await fetch(KADO_TOKEN_URL, {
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
        { oauth_error: 'exchange_failed', provider: 'kado' },
        { clearPkceCookie: true },
      );
    }

    const tokenJson = (await tokenRes.json()) as {
      readonly access_token?: unknown;
      readonly refresh_token?: unknown;
      readonly expires_in?: unknown;
      readonly scope?: unknown;
      readonly user_id?: unknown;
      readonly workspace_id?: unknown;
      readonly sub?: unknown;
    };

    if (typeof tokenJson.access_token === 'string' && tokenJson.access_token.trim().length > 0) {
      accessToken = tokenJson.access_token.trim();
    }
    if (typeof tokenJson.refresh_token === 'string' && tokenJson.refresh_token.trim().length > 0) {
      refreshToken = tokenJson.refresh_token.trim();
    }
    if (
      typeof tokenJson.expires_in === 'number' &&
      Number.isFinite(tokenJson.expires_in) &&
      tokenJson.expires_in > 0
    ) {
      expiresInSec = tokenJson.expires_in;
    }
    if (typeof tokenJson.scope === 'string' && tokenJson.scope.trim().length > 0) {
      grantedScope = tokenJson.scope.trim();
    }
    rawSubject = tokenJson.user_id ?? tokenJson.workspace_id ?? tokenJson.sub ?? null;
  } catch {
    return redirectToKeys(
      requestUrl,
      { oauth_error: 'exchange_failed', provider: 'kado' },
      { clearPkceCookie: true },
    );
  }

  if (!accessToken) {
    return redirectToKeys(
      requestUrl,
      { oauth_error: 'invalid_token', provider: 'kado' },
      { clearPkceCookie: true },
    );
  }

  const expiresAtMs = Date.now() + expiresInSec * 1000;
  const storedEnvelope = serializeStoredOAuthEnvelope({
    __wiresealOAuth: 1,
    provider: 'kado',
    accessToken,
    refreshToken,
    expiresAtMs,
    clientId,
    scope: grantedScope,
  });

  const provisioned = await completeOAuthLoginAndProvision({
    requestUrl,
    requestHeaders: request.headers,
    provider: 'kado',
    credentialType: 'oauth-kado',
    upstreamSecret: storedEnvelope,
    complianceGate: 'ad-funded-non-zdr',
    expiresAt: refreshToken ? null : new Date(expiresAtMs),
    cookieUserId: verified.cookieUserId,
    currentActor,
    returnModel: verified.returnModel,
    zdrOnly: verified.zdrOnly,
    resolveIdentity: () => resolveKadoIdentity(accessToken, rawSubject, grantedScope),
  });

  if (!provisioned.ok) {
    return redirectToKeys(
      requestUrl,
      { oauth_error: provisioned.errorCode, provider: 'kado' },
      { clearPkceCookie: true },
    );
  }

  if (!provisioned.actor.isDemo) {
    await purgeUserCredentialCache(provisioned.actor.userId);
    await clearGatewayCredentialCooldown(provisioned.actor.userId, 'kado', 'primary');
  }

  if (verified.returnTo) {
    return redirectToValidatedPath(requestUrl, verified.returnTo, {
      clearPkceCookie: true,
      extraSetCookies: provisioned.setCookies,
    });
  }

  const redirectParams: Record<string, string> = { connected: 'kado' };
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
