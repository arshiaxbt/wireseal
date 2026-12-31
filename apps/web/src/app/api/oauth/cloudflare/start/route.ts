// SPDX-License-Identifier: AGPL-3.0-only
import { NextResponse } from 'next/server';
import { CLOUDFLARE_ACCOUNT_ID_REGEX } from '@wireseal/shared/models';
import { resolveBaseUrl } from '@/lib/auth';
import {
  isLocalDemoAllowed,
  readRuntimeEnvVar,
  resolveCredentialActor,
} from '@/lib/credentials-store';
import {
  buildPkceSetCookieHeader,
  generatePkceMaterial,
  guardProviderOAuthStart,
  redirectToKeys,
  prepareOAuthStart,
  sanitizeReturnModel,
  sealPkceStateCookie,
} from '@/lib/oauth-pkce';

const CLOUDFLARE_AUTHORIZE_URL = 'https://dash.cloudflare.com/oauth2/auth';
const CLOUDFLARE_OAUTH_SCOPE = 'ai.read ai.write account-settings.read offline_access';

export async function GET(request: Request) {
  const requestUrl = new URL(request.url);
  const [baseOrigin, clientId] = await Promise.all([
    resolveBaseUrl(requestUrl),
    readRuntimeEnvVar('CLOUDFLARE_OAUTH_CLIENT_ID'),
  ]);
  const canonicalUrl = new URL(requestUrl.pathname + requestUrl.search, baseOrigin);

  if (!clientId) {
    return redirectToKeys(canonicalUrl, {
      oauth_error: 'oauth_not_configured',
      provider: 'cloudflare-workers-ai',
    });
  }

  const [actor, databaseUrl, demoAllowed] = await Promise.all([
    resolveCredentialActor(request.headers, { requestUrl: canonicalUrl, disableCookieCache: true }),
    readRuntimeEnvVar('DATABASE_URL'),
    isLocalDemoAllowed(request.headers, requestUrl),
  ]);

  const guard = guardProviderOAuthStart({
    canonicalUrl,
    provider: 'cloudflare-workers-ai',
    actor,
    databaseUrl,
    demoAllowed,
  });
  if (!guard.ok) return guard.response;

  const isDemo = actor ? actor.isDemo : demoAllowed;
  const returnModel = sanitizeReturnModel(requestUrl.searchParams.get('model'));
  const returnTo = await prepareOAuthStart(request, canonicalUrl, isDemo);
  if (returnTo instanceof NextResponse) return returnTo;
  const zdrParam = requestUrl.searchParams.get('zdr')?.trim().toLowerCase();
  const zdrOnly = zdrParam === '1' || zdrParam === 'true';
  const rawAccountId = requestUrl.searchParams.get('account_id')?.trim().toLowerCase() ?? null;
  if (rawAccountId && !CLOUDFLARE_ACCOUNT_ID_REGEX.test(rawAccountId)) {
    return redirectToKeys(canonicalUrl, {
      oauth_error: 'invalid_account_id',
      provider: 'cloudflare-workers-ai',
    });
  }

  const { codeVerifier, codeChallenge, state } = await generatePkceMaterial();
  const sealedCookie = await sealPkceStateCookie({
    provider: 'cloudflare-workers-ai',
    userId: actor?.userId ?? null,
    isDemo,
    state,
    codeVerifier,
    returnModel,
    returnClient: requestUrl.searchParams.get('client'),
    returnTo,
    zdrOnly,
    legacyRecovery: guard.legacyRecovery,
    cloudflareAccountId: rawAccountId,
  });

  if (!sealedCookie) {
    return redirectToKeys(canonicalUrl, {
      oauth_error: 'vault_unavailable',
      provider: 'cloudflare-workers-ai',
    });
  }

  const redirectUri = `${baseOrigin}/api/oauth/cloudflare/callback`;

  const authUrl = new URL(CLOUDFLARE_AUTHORIZE_URL);
  authUrl.searchParams.set('client_id', clientId);
  authUrl.searchParams.set('response_type', 'code');
  authUrl.searchParams.set('redirect_uri', redirectUri);
  authUrl.searchParams.set('scope', CLOUDFLARE_OAUTH_SCOPE);
  authUrl.searchParams.set('code_challenge', codeChallenge);
  authUrl.searchParams.set('code_challenge_method', 'S256');
  authUrl.searchParams.set('state', state);

  const response = NextResponse.redirect(authUrl, { status: 303 });
  response.headers.set('Cache-Control', 'no-store');
  response.headers.append('Set-Cookie', buildPkceSetCookieHeader(canonicalUrl, sealedCookie, state));
  return response;
}
