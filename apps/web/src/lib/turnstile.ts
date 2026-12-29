// SPDX-License-Identifier: AGPL-3.0-only
import { fetchBoundedText } from '@wireseal/shared';

export interface TurnstileVerificationResult {
  readonly ok: boolean;
  readonly mode: 'verified' | 'dev-bypass' | 'missing-secret';
  readonly error?: string;
}

async function readRuntimeEnvVar(name: string): Promise<string | undefined> {
  const fromProcess = process.env[name]?.trim();
  if (fromProcess) return fromProcess;
  try {
    const cf = await import('@opennextjs/cloudflare');
    const { env } = cf.getCloudflareContext();
    const val = (env as Record<string, unknown> | undefined)?.[name];
    if (typeof val === 'string' && val.trim().length > 0) {
      return val.trim();
    }
  } catch {
    // Non-Cloudflare runtime (Next.js dev/start/build)
  }
  return undefined;
}

/**
 * Verifies a Cloudflare Turnstile token when TURNSTILE_SECRET_KEY is configured.
 * Fails closed in production unless WIRESEAL_OFFLINE_DEMO is explicitly enabled;
 * allows local/offline preview cleanly otherwise.
 */
export async function verifyTurnstileToken(
  token: string | undefined | null,
  remoteIp?: string | null,
  signal?: AbortSignal,
): Promise<TurnstileVerificationResult> {
  const secretKey = await readRuntimeEnvVar('TURNSTILE_SECRET_KEY');
  if (!secretKey) {
    const runtimeEnv = (await readRuntimeEnvVar('ENVIRONMENT'))?.trim().toLowerCase();
    const vercelEnv = (await readRuntimeEnvVar('VERCEL_ENV'))?.trim().toLowerCase();
    const offlineDemo = (await readRuntimeEnvVar('WIRESEAL_OFFLINE_DEMO'))?.trim().toLowerCase();
    const isDeployedEnv =
      runtimeEnv === 'production' ||
      runtimeEnv === 'staging' ||
      vercelEnv === 'production' ||
      vercelEnv === 'preview' ||
      process.env.NODE_ENV === 'production';
    if (isDeployedEnv && offlineDemo !== 'true') {
      return {
        ok: false,
        mode: 'missing-secret',
        error: 'Turnstile secret key is required in deployed environments',
      };
    }
    return { ok: true, mode: 'dev-bypass' };
  }

  if (!token || token.trim().length < 8 || token.trim().length > 2_048) {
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

    const { response, rawResponseBody } = await fetchBoundedText(fetch, 'https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
      signal,
    }, { timeoutMs: 5_000, maxBytes: 64 * 1024 });

    if (response.status >= 300 && response.status < 400) {
      return {
        ok: false,
        mode: 'verified',
        error: 'Turnstile verification upstream returned an unexpected redirect.',
      };
    }

    if (!response.ok) {
      return {
        ok: false,
        mode: 'verified',
        error: `Turnstile verification upstream returned HTTP ${response.status}.`,
      };
    }

    const data = JSON.parse(rawResponseBody) as { success?: boolean; 'error-codes'?: string[] };
    if (data?.success !== true) {
      const codes = Array.isArray(data?.['error-codes'])
        ? data['error-codes'].filter(code => typeof code === 'string' && /^[a-z-]{1,48}$/.test(code)).slice(0, 3)
        : [];
      return {
        ok: false,
        mode: 'verified',
        error: `Turnstile check failed (${codes.join(', ') || 'unknown'}).`,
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
