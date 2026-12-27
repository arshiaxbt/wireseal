// SPDX-License-Identifier: AGPL-3.0-only
import { resolveBaseUrl } from '@/lib/auth';
import {
  clearGatewayCredentialCooldown,
  discoverCloudflareAccountId,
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
  resolveCloudflareIdentity,
  serializeStoredOAuthEnvelope,
} from '@/lib/oauth-session';

const CLOUDFLARE_TOKEN_URL = 'https://dash.cloudflare.com/oauth2/token';
const CLOUDFLARE_OAUTH_SCOPE = 'ai.read ai.write account-settings.read offline_access';
const DEFAULT_TOKEN_TTL_SECONDS = 3600;

export async function GET(request: Request) {
  const rawRequestUrl = new URL(request.url);
  const baseOrigin = await resolveBaseUrl(rawRequestUrl);
  const requestUrl = new URL(rawRequestUrl.pathname + rawRequestUrl.search, baseOrigin);
  const { searchParams } = requestUrl;

  if (searchParams.get('error')) {
    return redirectToKeys(
      requestUrl,
      { oauth_cancelled: 'cloudflare-workers-ai' },
      { clearPkceCookie: true },
    );
  }

  const [clientId, clientSecret] = await Promise.all([
    readRuntimeEnvVar('CLOUDFLARE_OAUTH_CLIENT_ID'),
    readRuntimeEnvVar('CLOUDFLARE_OAUTH_CLIENT_SECRET'),
  ]);

  if (!clientId) {
    return redirectToKeys(
      requestUrl,
      { oauth_error: 'oauth_not_configured', provider: 'cloudflare-workers-ai' },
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
    provider: 'cloudflare-workers-ai',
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
        provider: 'cloudflare-workers-ai',
      },
      { clearPkceCookie: true },
    );
  }

  if (!code) {
    return redirectToKeys(
      requestUrl,
      { oauth_error: 'missing_code', provider: 'cloudflare-workers-ai' },
      { clearPkceCookie: true },
    );
  }

  const redirectUri = `${requestUrl.origin}/api/oauth/cloudflare/callback`;

  let accessToken: string | null = null;
  let refreshToken: string | null = null;
  let expiresInSec = DEFAULT_TOKEN_TTL_SECONDS;
  let grantedScope: string = CLOUDFLARE_OAUTH_SCOPE;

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

    const tokenRes = await fetch(CLOUDFLARE_TOKEN_URL, {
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
        { oauth_error: 'exchange_failed', provider: 'cloudflare-workers-ai' },
        { clearPkceCookie: true },
      );
    }

    const tokenJson = (await tokenRes.json()) as {
      readonly access_token?: unknown;
      readonly refresh_token?: unknown;
      readonly expires_in?: unknown;
      readonly scope?: unknown;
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
  } catch {
    return redirectToKeys(
      requestUrl,
      { oauth_error: 'exchange_failed', provider: 'cloudflare-workers-ai' },
      { clearPkceCookie: true },
    );
  }

  if (!accessToken) {
    return redirectToKeys(
      requestUrl,
      { oauth_error: 'invalid_token', provider: 'cloudflare-workers-ai' },
      { clearPkceCookie: true },
    );
  }

  const discovered = await discoverCloudflareAccountId(accessToken, 8_000);
  if (!discovered.ok) {
    return redirectToKeys(
      requestUrl,
      { oauth_error: 'exchange_failed', provider: 'cloudflare-workers-ai' },
      { clearPkceCookie: true },
    );
  }

  const expiresAtMs = Date.now() + expiresInSec * 1000;
  const storedEnvelope = serializeStoredOAuthEnvelope({
    __wiresealOAuth: 1,
    provider: 'cloudflare-workers-ai',
    accessToken,
    refreshToken,
    expiresAtMs,
    clientId,
    scope: grantedScope,
    accountId: discovered.accountId,
  });

  const provisioned = await completeOAuthLoginAndProvision({
    requestUrl,
    requestHeaders: request.headers,
    provider: 'cloudflare-workers-ai',
    credentialType: 'oauth-cloudflare',
    upstreamSecret: storedEnvelope,
    complianceGate: null,
    expiresAt: refreshToken ? null : new Date(expiresAtMs),
    cookieUserId: verified.cookieUserId,
    currentActor,
    returnModel: verified.returnModel,
    zdrOnly: verified.zdrOnly,
    resolveIdentity: () =>
      resolveCloudflareIdentity(discovered.accountId, discovered.accountName, grantedScope),
  });

  if (!provisioned.ok) {
    return redirectToKeys(
      requestUrl,
      { oauth_error: provisioned.errorCode, provider: 'cloudflare-workers-ai' },
      { clearPkceCookie: true },
    );
  }

  if (!provisioned.actor.isDemo) {
    await purgeUserCredentialCache(provisioned.actor.userId);
    await clearGatewayCredentialCooldown(
      provisioned.actor.userId,
      'cloudflare-workers-ai',
      'primary',
    );
  }

  if (verified.returnTo) {
    return redirectToValidatedPath(requestUrl, verified.returnTo, {
      clearPkceCookie: true,
      extraSetCookies: provisioned.setCookies,
    });
  }

  const redirectParams: Record<string, string> = { connected: 'cloudflare-workers-ai' };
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
