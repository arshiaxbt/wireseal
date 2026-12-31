// SPDX-License-Identifier: AGPL-3.0-only
import { NextResponse } from 'next/server';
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

export async function GET(request: Request) {
  const requestUrl = new URL(request.url);
  const baseOrigin = await resolveBaseUrl(requestUrl);
  const canonicalUrl = new URL(requestUrl.pathname + requestUrl.search, baseOrigin);
  const [actor, databaseUrl, demoAllowed] = await Promise.all([
    resolveCredentialActor(request.headers, { requestUrl: canonicalUrl, disableCookieCache: true }),
    readRuntimeEnvVar('DATABASE_URL'),
    isLocalDemoAllowed(request.headers, requestUrl),
  ]);

  const guard = guardProviderOAuthStart({
    canonicalUrl,
    provider: 'openrouter',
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

  const { codeVerifier, codeChallenge, state } = await generatePkceMaterial();
  const sealedCookie = await sealPkceStateCookie({
    provider: 'openrouter',
    userId: actor?.userId ?? null,
    isDemo,
    state,
    codeVerifier,
    returnModel,
    returnClient: requestUrl.searchParams.get('client'),
    returnTo,
    zdrOnly,
    legacyRecovery: guard.legacyRecovery,
  });

  if (!sealedCookie) {
    return redirectToKeys(canonicalUrl, { oauth_error: 'vault_unavailable' });
  }

  // Embed `state` in BOTH `callback_url` AND top-level query param so CSRF state
  // survives even if OpenRouter strips unknown top-level query params on `/auth`.
  const callbackUrl = new URL('/api/oauth/openrouter/callback', baseOrigin);
  callbackUrl.searchParams.set('state', state);

  const authUrl = new URL('https://openrouter.ai/auth');
  authUrl.searchParams.set('callback_url', callbackUrl.toString());
  authUrl.searchParams.set('code_challenge', codeChallenge);
  authUrl.searchParams.set('code_challenge_method', 'S256');
  authUrl.searchParams.set('state', state);
  authUrl.searchParams.set('key_label', 'Wireseal Gateway');

  const response = NextResponse.redirect(authUrl, { status: 303 });
  response.headers.set('Cache-Control', 'no-store');
  response.headers.append('Set-Cookie', buildPkceSetCookieHeader(canonicalUrl, sealedCookie, state));
  return response;
}
