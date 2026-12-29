// SPDX-License-Identifier: AGPL-3.0-only
import { LIVE_PROBE_PAUSED_MESSAGE, WIRESEAL_HEADERS, WiresealReceiptSchema, type QuotaSource, type UpstreamProviderId } from '@wireseal/shared';
import { getCloudflareEnv, readRuntimeEnvVar, type VerifierLiveProofRpcResponse } from './runtime-env';

const ECHOED_API_KEY_PATTERN =
  /\b(?:sk-[A-Za-z0-9_-]{8,}|sk_[A-Za-z0-9_-]{8,}|wsl_live_[A-Za-z0-9_-]{8,}|AIza[A-Za-z0-9_-]{12,}|gsk_[A-Za-z0-9_-]{8,}|xai-[A-Za-z0-9_-]{8,}|nvapi-[A-Za-z0-9_-]{8,}|kilo_(?:pat|bot)_[A-Za-z0-9_-]{8,}|rqsty-[A-Za-z0-9_-]{8,}|vaaya_sk_[A-Za-z0-9_-]{8,}|kado_(?:live|eu)_[A-Za-z0-9_-]{8,}|thk_live_[A-Za-z0-9_-]{8,}|rc_live_[A-Za-z0-9_-]{8,}|rc-[A-Za-z0-9_-]{8,}|ms-[A-Za-z0-9_-]{8,})\b/g;

function scrubSecretFromText(
  text: string,
  ...secrets: ReadonlyArray<string | null | undefined>
): string {
  let sanitized = text;
  if (!sanitized) return sanitized;
  for (const secret of secrets) {
    const trimmed = secret?.trim();
    if (!trimmed || trimmed.length < 6) continue;
    sanitized = sanitized.split(trimmed).join('[REDACTED]');
    const encoded = encodeURIComponent(trimmed);
    if (encoded !== trimmed && encoded.length >= 6) {
      sanitized = sanitized.split(encoded).join('[REDACTED]');
    }
  }
  return sanitized.replace(ECHOED_API_KEY_PATTERN, '[REDACTED]');
}

interface Challenge {
  readonly modelId: string;
  readonly nonce: string;
  readonly upstreamOverride: UpstreamProviderId;
  readonly providerApiKey: string;
  readonly prompt?: string;
  readonly quotaSource?: QuotaSource;
  readonly skipGlobalStatusMutation: boolean;
}

type Outcome =
  | { ok: true; mode: 'service-binding' | 'internal-http'; data: VerifierLiveProofRpcResponse }
  | { ok: false; status: number; code: string; message: string };

function failure(status: number, code: string, message: string): Outcome {
  return { ok: false, status, code, message };
}

function checkChallenge(raw: unknown, input: Challenge, mode: 'service-binding' | 'internal-http'): Outcome {
  const result = raw as Partial<VerifierLiveProofRpcResponse> | null;
  const receipt = WiresealReceiptSchema.safeParse(result?.receipt);
  if (input.modelId.endsWith(':zdr') && (!receipt.success || !receipt.data.zdrEnforced ||
      receipt.data.privacyPolicy !== 'zdr' || receipt.data.upstreamProvider !== input.upstreamOverride)) {
    return failure(422, 'zdr_unverified', 'The verifier receipt does not attest the requested ZDR route.');
  }
  if (!receipt.success || result?.ok !== true || typeof result.passed !== 'boolean' || result.nonce !== input.nonce ||
      receipt.data.stream || receipt.data.modelRequested !== input.modelId ||
      receipt.data.upstreamProvider !== input.upstreamOverride ||
      (input.quotaSource && receipt.data.quotaSource !== input.quotaSource)) {
    return failure(502, 'verifier_invalid_response', 'Verifier returned an incomplete or mismatched challenge.');
  }
  return { ok: true, mode, data: result as VerifierLiveProofRpcResponse };
}

// Resolve the binding once for the whole batch. Never retry a dispatched
// challenge over the other transport since each attempt consumes user quota.
export async function resolveLiveProofTransport() {
  const env = await getCloudflareEnv();
  const binding = env?.VERIFIER;
  const [internalUrl, internalSecret, fallbackUrl] = await Promise.all([
    readRuntimeEnvVar('VERIFIER_INTERNAL_URL'),
    readRuntimeEnvVar('INTERNAL_VERIFIER_SECRET'),
    readRuntimeEnvVar('VERIFIER_URL'),
  ]);
  const base = (internalUrl || fallbackUrl || '').replace(/\/+$/, '');
  if (!binding?.runLiveProof && (!base || !internalSecret)) return null;

  async function dispatch(input: Challenge, signal: AbortSignal): Promise<Outcome> {
    if (binding?.runLiveProof) {
      const result = await binding.runLiveProof(input);
      return checkChallenge(result, input, 'service-binding');
    }

    const { providerApiKey, ...body } = input;
    const response = await fetch(`${base}/internal/live-proof`, {
      method: 'POST',
      redirect: 'manual',
      headers: {
        'Content-Type': 'application/json',
        'X-Wireseal-Internal-Secret': internalSecret!,
        [WIRESEAL_HEADERS.PROVIDER_KEY]: providerApiKey,
      },
      body: JSON.stringify(body),
      signal,
    });
    if (response.status >= 300 && response.status < 400) {
      void response.body?.cancel().catch(() => {});
      return failure(502, 'verifier_redirect_blocked', 'Verifier endpoint returned an unexpected redirect.');
    }
    const raw = await response.json().catch(() => null);
    if (!response.ok) {
      const error = raw as { code?: unknown; message?: unknown; error?: unknown } | null;
      const code = typeof error?.code === 'string' && /^[a-z_]{1,64}$/.test(error.code)
        ? error.code : 'verifier_error';
      const text = error?.message ?? error?.error;
      const message = typeof text === 'string' ? text : `Live proof challenge failed (HTTP ${response.status}).`;
      return failure(response.status || 502, scrubSecretFromText(code, providerApiKey, internalSecret),
        scrubSecretFromText(message, providerApiKey, internalSecret));
    }
    return checkChallenge(raw, input, 'internal-http');
  }

  return async (input: Challenge, caller: AbortSignal): Promise<Outcome> => {
    const cancelled = () => failure(499, 'client_aborted', 'Challenge cancelled.');
    if (caller.aborted) return cancelled();
    const controller = new AbortController();
    const onCancel = () => controller.abort();
    caller.addEventListener('abort', onCancel, { once: true });
    const timer = setTimeout(onCancel, 22_000);
    const interrupted = () => caller.aborted ? cancelled()
      : failure(504, 'verifier_timeout', 'Verifier did not respond in time.');
    try {
      // Service binding RPCs cannot accept an AbortSignal. Stop waiting on
      // disconnect or deadline, and let the existing verifier finish in place.
      const aborted = new Promise<Outcome>(resolve => {
        controller.signal.addEventListener('abort', () => resolve(interrupted()), { once: true });
      });
      return await Promise.race([dispatch(input, controller.signal), aborted]);
    } catch (err) {
      if (controller.signal.aborted) return interrupted();
      const message = err instanceof Error ? err.message : 'Live verifier challenge failed.';
      if (binding?.runLiveProof && message === LIVE_PROBE_PAUSED_MESSAGE) {
        return input.modelId.endsWith(':zdr')
          ? failure(422, 'zdr_unavailable', message)
          : failure(503, 'route_unavailable', message);
      }
      return failure(502, 'upstream_error', scrubSecretFromText(message, input.providerApiKey, internalSecret));
    } finally {
      clearTimeout(timer);
      caller.removeEventListener('abort', onCancel);
    }
  };
}
