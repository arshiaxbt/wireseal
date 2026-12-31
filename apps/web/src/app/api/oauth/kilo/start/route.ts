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

const KILO_AUTHORIZE_URL = 'https://uts.kiloapps.io/authorize';
const KILO_RESOURCE = 'https://ai-gateway.kilo.ai';
const KILO_SCOPE = 'kilo-gateway:inference';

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
    provider: 'kilo-gateway',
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
    provider: 'kilo-gateway',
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
    return redirectToKeys(canonicalUrl, {
      oauth_error: 'vault_unavailable',
      provider: 'kilo-gateway',
    });
  }

  const clientId = `${baseOrigin}/oauth/kilo-client.json`;
  const redirectUri = `${baseOrigin}/api/oauth/kilo/callback`;

  const authUrl = new URL(KILO_AUTHORIZE_URL);
  authUrl.searchParams.set('client_id', clientId);
  authUrl.searchParams.set('response_type', 'code');
  authUrl.searchParams.set('redirect_uri', redirectUri);
  authUrl.searchParams.set('scope', KILO_SCOPE);
  authUrl.searchParams.set('resource', KILO_RESOURCE);
  authUrl.searchParams.set('code_challenge', codeChallenge);
  authUrl.searchParams.set('code_challenge_method', 'S256');
  authUrl.searchParams.set('state', state);

  const response = NextResponse.redirect(authUrl, { status: 303 });
  response.headers.set('Cache-Control', 'no-store');
  response.headers.append('Set-Cookie', buildPkceSetCookieHeader(canonicalUrl, sealedCookie, state));
  return response;
}
