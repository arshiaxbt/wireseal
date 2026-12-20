export interface TurnstileVerificationResult {
  readonly ok: boolean;
  readonly mode: 'verified' | 'dev-bypass' | 'missing-secret';
  readonly error?: string;
}

/**
 * Verifies a Cloudflare Turnstile token when TURNSTILE_SECRET_KEY is configured.
 * Fails closed in production unless WIRESEAL_OFFLINE_DEMO is explicitly enabled;
 * allows local/offline preview cleanly otherwise.
 */
export async function verifyTurnstileToken(
  token: string | undefined | null,
  remoteIp?: string | null,
): Promise<TurnstileVerificationResult> {
  const secretKey = process.env.TURNSTILE_SECRET_KEY?.trim();
  if (!secretKey) {
    if (
      process.env.ENVIRONMENT === 'production' &&
      process.env.WIRESEAL_OFFLINE_DEMO !== 'true'
    ) {
      return {
        ok: false,
        mode: 'missing-secret',
        error: 'Turnstile secret key is required in production',
      };
    }
    return { ok: true, mode: 'dev-bypass' };
  }

  if (!token || token.trim().length < 8) {
    return {
      ok: false,
      mode: 'verified',
      error: 'Human verification (Turnstile) token is required.',
    };
  }

  try {
    const body = new URLSearchParams({
      secret: secretKey,
      response: token.trim(),
      ...(remoteIp ? { remoteip: remoteIp } : {}),
    });

    const response = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });

    if (!response.ok) {
      return {
        ok: false,
        mode: 'verified',
        error: `Turnstile verification upstream returned HTTP ${response.status}.`,
      };
    }

    const data = (await response.json()) as { success?: boolean; 'error-codes'?: string[] };
    if (!data.success) {
      return {
        ok: false,
        mode: 'verified',
        error: `Turnstile check failed (${(data['error-codes'] ?? ['unknown']).join(', ')}).`,
      };
    }

    return { ok: true, mode: 'verified' };
  } catch {
    return {
      ok: false,
      mode: 'verified',
      error: 'Unable to reach Cloudflare Turnstile verifier.',
    };
  }
}
