// SPDX-License-Identifier: AGPL-3.0-only
import { NextResponse } from 'next/server';
import {
  isLocalDemoAllowed,
  readRuntimeEnvVar,
  resolveCredentialActor,
} from '@/lib/credentials-store';
import {
  buildPkceSetCookieHeader,
  generatePkceMaterial,
  redirectToKeys,
  sanitizeOAuthReturnTo,
  sanitizeReturnModel,
  sealPkceStateCookie,
} from '@/lib/oauth-pkce';

const CLOUDFLARE_AUTHORIZE_URL = 'https://dash.cloudflare.com/oauth2/auth';
const CLOUDFLARE_OAUTH_SCOPE = 'ai.read ai.write account-settings.read offline_access';

export async function GET(request: Request) {
  const requestUrl = new URL(request.url);
  const clientId = await readRuntimeEnvVar('CLOUDFLARE_OAUTH_CLIENT_ID');

  if (!clientId) {
    return redirectToKeys(requestUrl, {
      oauth_error: 'oauth_not_configured',
      provider: 'cloudflare-workers-ai',
    });
  }

  const [actor, databaseUrl, demoAllowed] = await Promise.all([
    resolveCredentialActor(request.headers, { requestUrl }),
    readRuntimeEnvVar('DATABASE_URL'),
    isLocalDemoAllowed(request.headers, requestUrl),
  ]);

  if (!actor && !databaseUrl && !demoAllowed) {
    return redirectToKeys(requestUrl, {
      oauth_error: 'session_failed',
      provider: 'cloudflare-workers-ai',
    });
  }

  const isDemo = actor ? actor.isDemo : demoAllowed;
  const returnModel = sanitizeReturnModel(requestUrl.searchParams.get('model'));
  const returnTo = sanitizeOAuthReturnTo(requestUrl.searchParams.get('return_to'));
  const zdrParam = requestUrl.searchParams.get('zdr')?.trim().toLowerCase();
  const zdrOnly = zdrParam === '1' || zdrParam === 'true';

  const { codeVerifier, codeChallenge, state } = await generatePkceMaterial();
  const sealedCookie = await sealPkceStateCookie({
    provider: 'cloudflare-workers-ai',
    userId: actor?.userId ?? null,
    isDemo,
    state,
    codeVerifier,
    returnModel,
    returnTo,
    zdrOnly,
  });

  if (!sealedCookie) {
    return redirectToKeys(requestUrl, {
      oauth_error: 'vault_unavailable',
      provider: 'cloudflare-workers-ai',
    });
  }

  const redirectUri = `${requestUrl.origin}/api/oauth/cloudflare/callback`;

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
  response.headers.append('Set-Cookie', buildPkceSetCookieHeader(requestUrl, sealedCookie));
  return response;
}
