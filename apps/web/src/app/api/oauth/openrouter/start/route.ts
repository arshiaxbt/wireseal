import { NextResponse } from 'next/server';
import { resolveCredentialActor } from '@/lib/credentials-store';
import {
  buildPkceSetCookieHeader,
  generatePkceMaterial,
  redirectToKeys,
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
    provider: 'openrouter',
    userId: actor.userId,
    isDemo: actor.isDemo,
    state,
    codeVerifier,
  });

  if (!sealedCookie) {
    return redirectToKeys(requestUrl, { oauth_error: 'vault_unavailable' });
  }

  const callbackUrl = `${requestUrl.origin}/api/oauth/openrouter/callback`;
  const authUrl = new URL('https://openrouter.ai/auth');
  authUrl.searchParams.set('callback_url', callbackUrl);
  authUrl.searchParams.set('code_challenge', codeChallenge);
  authUrl.searchParams.set('code_challenge_method', 'S256');
  authUrl.searchParams.set('state', state);
  authUrl.searchParams.set('key_label', 'Wireseal Gateway');

  const response = NextResponse.redirect(authUrl, { status: 303 });
  response.headers.set('Cache-Control', 'no-store');
  response.headers.append('Set-Cookie', buildPkceSetCookieHeader(requestUrl, sealedCookie));
  return response;
}
