// SPDX-License-Identifier: AGPL-3.0-only
import {
  clearGatewayCredentialCooldown,
  isLocalDemoAllowed,
  purgeUserCredentialCache,
  resolveCredentialActor,
} from '@/lib/credentials-store';
import {
  redirectToKeys,
  redirectToValidatedPath,
  resolvePollinationsAppKey,
  verifyPkceStateCookie,
} from '@/lib/oauth-pkce';
import {
  completeOAuthLoginAndProvision,
  resolvePollinationsIdentity,
} from '@/lib/oauth-session';

export async function GET(request: Request) {
  const requestUrl = new URL(request.url);
  const { searchParams } = requestUrl;

  // Check ?error= FIRST before validating state
  if (searchParams.get('error')) {
    return redirectToKeys(
      requestUrl,
      { oauth_cancelled: 'pollinations-byop' },
      { clearPkceCookie: true },
    );
  }

  const [currentActor, demoAllowed] = await Promise.all([
    resolveCredentialActor(request.headers, { requestUrl }),
    isLocalDemoAllowed(request.headers, requestUrl),
  ]);
  const isDemo = currentActor ? currentActor.isDemo : demoAllowed;

  const code = searchParams.get('code')?.trim();
  const receivedState = searchParams.get('state')?.trim() ?? null;
  const receivedStates = searchParams.getAll('state');

  const verified = await verifyPkceStateCookie({
    requestUrl,
    cookieHeader: request.headers.get('cookie'),
    provider: 'pollinations-byop',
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
      },
      { clearPkceCookie: true },
    );
  }

  if (!code) {
    return redirectToKeys(
      requestUrl,
      { oauth_error: 'missing_code' },
      { clearPkceCookie: true },
    );
  }

  const redirectUri = `${requestUrl.origin}/api/oauth/pollinations/callback`;
  const appKey = await resolvePollinationsAppKey();
  const formBody = new URLSearchParams({
    grant_type: 'authorization_code',
    code,
    redirect_uri: redirectUri,
    code_verifier: verified.codeVerifier,
  });
  // Include client_id ONLY if sent in Step 1 (POLLINATIONS_APP_KEY starting with pk_)
  if (appKey) {
    formBody.set('client_id', appKey);
  }

  let accessToken: string | null = null;
  let expiresInSeconds = 30 * 24 * 60 * 60; // Default 30-day Pollinations BYOP token expiry
  try {
    const tokenRes = await fetch('https://enter.pollinations.ai/api/oauth/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: formBody.toString(),
      signal: AbortSignal.timeout(10_000),
    });

    if (!tokenRes.ok) {
      return redirectToKeys(
        requestUrl,
        { oauth_error: 'exchange_failed' },
        { clearPkceCookie: true },
      );
    }

    const tokenJson = (await tokenRes.json()) as {
      access_token?: unknown;
      expires_in?: unknown;
    };
    if (typeof tokenJson.access_token === 'string') {
      accessToken = tokenJson.access_token.trim();
    }
    if (
      typeof tokenJson.expires_in === 'number' &&
      Number.isFinite(tokenJson.expires_in) &&
      tokenJson.expires_in > 0
    ) {
      expiresInSeconds = Math.min(365 * 24 * 60 * 60, Math.round(tokenJson.expires_in));
    }
  } catch {
    return redirectToKeys(
      requestUrl,
      { oauth_error: 'exchange_failed' },
      { clearPkceCookie: true },
    );
  }

  // Strictly reject non-sk_ tokens (never store pk_ publishable keys)
  if (!accessToken || !accessToken.startsWith('sk_')) {
    return redirectToKeys(
      requestUrl,
      { oauth_error: 'invalid_token_type' },
      { clearPkceCookie: true },
    );
  }

  const expiresAt = new Date(Date.now() + expiresInSeconds * 1000);

  const provisioned = await completeOAuthLoginAndProvision({
    requestUrl,
    requestHeaders: request.headers,
    provider: 'pollinations-byop',
    credentialType: 'oauth-pollinations',
    upstreamSecret: accessToken,
    complianceGate: 'pollinations-quest-balance',
    keyLabel: 'primary',
    expiresAt,
    cookieUserId: verified.cookieUserId,
    currentActor,
    returnModel: verified.returnModel,
    zdrOnly: verified.zdrOnly,
    resolveIdentity: () => resolvePollinationsIdentity(accessToken),
  });

  if (!provisioned.ok) {
    return redirectToKeys(
      requestUrl,
      { oauth_error: provisioned.errorCode },
      { clearPkceCookie: true },
    );
  }

  if (!provisioned.actor.isDemo) {
    await purgeUserCredentialCache(provisioned.actor.userId);
    await clearGatewayCredentialCooldown(provisioned.actor.userId, 'pollinations-byop', 'primary');
  }

  if (verified.returnTo) {
    return redirectToValidatedPath(requestUrl, verified.returnTo, {
      clearPkceCookie: true,
      extraSetCookies: provisioned.setCookies,
    });
  }

  const redirectParams: Record<string, string> = { connected: 'pollinations-byop' };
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
