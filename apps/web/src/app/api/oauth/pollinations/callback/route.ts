import { resolveCredentialActor, upsertEncryptedCredential } from '@/lib/credentials-store';
import {
  redirectToKeys,
  resolvePollinationsAppKey,
  verifyPkceStateCookie,
} from '@/lib/oauth-pkce';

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

  const actor = await resolveCredentialActor(request.headers, {
    requestUrl,
    allowLocalhostOAuthFallback: true,
  });

  if (!actor) {
    return redirectToKeys(
      requestUrl,
      { oauth_error: 'auth_required' },
      { clearPkceCookie: true },
    );
  }

  const code = searchParams.get('code')?.trim();
  const receivedState = searchParams.get('state')?.trim() ?? null;

  const verified = await verifyPkceStateCookie({
    requestUrl,
    cookieHeader: request.headers.get('cookie'),
    provider: 'pollinations-byop',
    userId: actor.userId,
    isDemo: actor.isDemo,
    receivedState,
  });

  if (!verified.ok) {
    return redirectToKeys(
      requestUrl,
      { oauth_error: verified.reason === 'vault_unavailable' ? 'vault_unavailable' : 'state_mismatch' },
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

    const tokenJson = (await tokenRes.json()) as { access_token?: unknown };
    if (typeof tokenJson.access_token === 'string') {
      accessToken = tokenJson.access_token.trim();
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

  const saved = await upsertEncryptedCredential({
    actor,
    provider: 'pollinations-byop',
    credentialType: 'oauth-pollinations',
    secret: accessToken,
    complianceGate: 'pollinations-quest-balance',
  });

  if (!saved.ok) {
    return redirectToKeys(
      requestUrl,
      { oauth_error: 'vault_unavailable' },
      { clearPkceCookie: true },
    );
  }

  return redirectToKeys(
    requestUrl,
    { connected: 'pollinations-byop' },
    { clearPkceCookie: true },
  );
}
