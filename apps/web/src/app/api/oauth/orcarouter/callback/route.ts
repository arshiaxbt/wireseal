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
  resolveOrcaRouterIdentity,
} from '@/lib/oauth-session';

const ORCAROUTER_KEY_TTL_MS = 90 * 24 * 60 * 60 * 1000;

export async function GET(request: Request) {
  const rawRequestUrl = new URL(request.url);
  const baseOrigin = await resolveBaseUrl(rawRequestUrl);
  const requestUrl = new URL(rawRequestUrl.pathname + rawRequestUrl.search, baseOrigin);
  const { searchParams } = requestUrl;

  if (searchParams.get('error')) {
    return redirectToKeys(
      requestUrl,
      { oauth_cancelled: 'orcarouter' },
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
    provider: 'orcarouter',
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
        provider: 'orcarouter',
      },
      { clearPkceCookie: true },
    );
  }

  if (!code) {
    return redirectToKeys(
      requestUrl,
      { oauth_error: 'missing_code', provider: 'orcarouter' },
      { clearPkceCookie: true },
    );
  }

  let exchangedKey: string | null = null;
  let exchangeUserId: unknown = null;
  try {
    const exchangeRes = await fetch('https://www.orcarouter.ai/api/v1/auth/keys', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify({
        code,
        code_verifier: verified.codeVerifier,
        code_challenge_method: 'S256',
      }),
      signal: AbortSignal.timeout(10_000),
    });

    if (!exchangeRes.ok) {
      return redirectToKeys(
        requestUrl,
        { oauth_error: 'exchange_failed', provider: 'orcarouter' },
        { clearPkceCookie: true },
      );
    }

    const exchangeJson = (await exchangeRes.json()) as { key?: unknown; user_id?: unknown };
    if (typeof exchangeJson.key === 'string' && exchangeJson.key.trim().length > 0) {
      exchangedKey = exchangeJson.key.trim();
    }
    exchangeUserId = exchangeJson.user_id ?? null;
  } catch {
    return redirectToKeys(
      requestUrl,
      { oauth_error: 'exchange_failed', provider: 'orcarouter' },
      { clearPkceCookie: true },
    );
  }

  if (!exchangedKey) {
    return redirectToKeys(
      requestUrl,
      { oauth_error: 'invalid_token', provider: 'orcarouter' },
      { clearPkceCookie: true },
    );
  }

  const expiresAt = new Date(Date.now() + ORCAROUTER_KEY_TTL_MS);

  const provisioned = await completeOAuthLoginAndProvision({
    requestUrl,
    requestHeaders: request.headers,
    provider: 'orcarouter',
    credentialType: 'oauth-orcarouter',
    upstreamSecret: exchangedKey,
    complianceGate: null,
    expiresAt,
    cookieUserId: verified.cookieUserId,
    currentActor,
    returnModel: verified.returnModel,
    zdrOnly: verified.zdrOnly,
    resolveIdentity: () => resolveOrcaRouterIdentity(exchangedKey, exchangeUserId),
  });

  if (!provisioned.ok) {
    return redirectToKeys(
      requestUrl,
      { oauth_error: provisioned.errorCode, provider: 'orcarouter' },
      { clearPkceCookie: true },
    );
  }

  if (!provisioned.actor.isDemo) {
    await purgeUserCredentialCache(provisioned.actor.userId);
    await clearGatewayCredentialCooldown(provisioned.actor.userId, 'orcarouter', 'primary');
  }

  if (verified.returnTo) {
    return redirectToValidatedPath(requestUrl, verified.returnTo, {
      clearPkceCookie: true,
      extraSetCookies: provisioned.setCookies,
    });
  }

  const redirectParams: Record<string, string> = { connected: 'orcarouter' };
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
