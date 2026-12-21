import { NextResponse } from 'next/server';
import { resolveCredentialActor } from '@/lib/credentials-store';
import {
  buildPkceSetCookieHeader,
  generatePkceMaterial,
  redirectToKeys,
  resolvePollinationsAppKey,
  sealPkceStateCookie,
} from '@/lib/oauth-pkce';

export async function GET(request: Request) {
  const requestUrl = new URL(request.url);
  const actor = await resolveCredentialActor(request.headers, {
    requestUrl,
    allowLocalhostOAuthFallback: true,
  });

  if (!actor) {
    return redirectToKeys(requestUrl, { oauth_error: 'auth_required' });
  }

  const { codeVerifier, codeChallenge, state } = await generatePkceMaterial();
  const sealedCookie = await sealPkceStateCookie({
    provider: 'pollinations-byop',
    userId: actor.userId,
    isDemo: actor.isDemo,
    state,
    codeVerifier,
  });

  if (!sealedCookie) {
    return redirectToKeys(requestUrl, { oauth_error: 'vault_unavailable' });
  }

  const redirectUri = `${requestUrl.origin}/api/oauth/pollinations/callback`;
  const appKey = await resolvePollinationsAppKey();

  const authUrl = new URL('https://enter.pollinations.ai/authorize');
  authUrl.searchParams.set('response_type', 'code');
  authUrl.searchParams.set('redirect_uri', redirectUri);
  authUrl.searchParams.set('scope', 'usage');
  authUrl.searchParams.set('models', 'text');
  authUrl.searchParams.set('expiry', '30');
  authUrl.searchParams.set('state', state);
  authUrl.searchParams.set('code_challenge', codeChallenge);
  authUrl.searchParams.set('code_challenge_method', 'S256');
  // CRITICAL: OMIT client_id completely unless POLLINATIONS_APP_KEY (pk_...) is set
  if (appKey) {
    authUrl.searchParams.set('client_id', appKey);
  }

  const response = NextResponse.redirect(authUrl, { status: 303 });
  response.headers.set('Cache-Control', 'no-store');
  response.headers.append('Set-Cookie', buildPkceSetCookieHeader(requestUrl, sealedCookie));
  return response;
}
