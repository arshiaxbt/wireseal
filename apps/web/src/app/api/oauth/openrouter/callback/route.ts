import { resolveCredentialActor, upsertEncryptedCredential } from '@/lib/credentials-store';
import { redirectToKeys, verifyPkceStateCookie } from '@/lib/oauth-pkce';

export async function GET(request: Request) {
  const requestUrl = new URL(request.url);
  const { searchParams } = requestUrl;

  // Check ?error= FIRST — OpenRouter omits `state` on ?error=access_denied
  if (searchParams.get('error')) {
    return redirectToKeys(
      requestUrl,
      { oauth_cancelled: 'openrouter' },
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
    provider: 'openrouter',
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

  let exchangedKey: string | null = null;
  try {
    const exchangeRes = await fetch('https://openrouter.ai/api/v1/auth/keys', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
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
        { oauth_error: 'exchange_failed' },
        { clearPkceCookie: true },
      );
    }

    const exchangeJson = (await exchangeRes.json()) as { key?: unknown };
    if (typeof exchangeJson.key === 'string' && exchangeJson.key.trim().length > 0) {
      exchangedKey = exchangeJson.key.trim();
    }
  } catch {
    return redirectToKeys(
      requestUrl,
      { oauth_error: 'exchange_failed' },
      { clearPkceCookie: true },
    );
  }

  if (!exchangedKey) {
    return redirectToKeys(
      requestUrl,
      { oauth_error: 'invalid_token' },
      { clearPkceCookie: true },
    );
  }

  const saved = await upsertEncryptedCredential({
    actor,
    provider: 'openrouter',
    credentialType: 'oauth-openrouter',
    secret: exchangedKey,
    complianceGate: null,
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
    { connected: 'openrouter' },
    { clearPkceCookie: true },
  );
}
