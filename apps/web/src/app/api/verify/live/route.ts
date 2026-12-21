// SPDX-License-Identifier: AGPL-3.0-only
import { headers } from 'next/headers';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import {
  resolveModelOrAlias,
  UPSTREAM_PROVIDER_IDS,
  WIRESEAL_HEADERS,
  type UpstreamProviderId,
} from '@wireseal/shared';
import {
  decryptUserProviderCredentialForModel,
  resolveCredentialActor,
} from '@/lib/credentials-store';
import {
  getCloudflareEnv,
  readRuntimeEnvVar,
  type VerifierLiveProofRpcResponse,
} from '@/lib/runtime-env';

const LiveProofRequestSchema = z.object({
  modelId: z.string().min(1).max(200),
  prompt: z.string().min(1).max(1200).optional(),
  nonce: z
    .string()
    .trim()
    .min(8, 'Nonce must be at least 8 characters.')
    .max(128, 'Nonce must be at most 128 characters.')
    .regex(/^[A-Za-z0-9._:-]+$/, 'Nonce may only contain URL-safe characters.'),
  upstreamOverride: z.enum(UPSTREAM_PROVIDER_IDS).optional(),
});

function scrubSecretFromText(text: string, ...secrets: ReadonlyArray<string | null | undefined>): string {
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
  return sanitized;
}

function inferProviderForKey(
  rawKey: string,
  allowedProviders: ReadonlySet<UpstreamProviderId>,
): UpstreamProviderId | undefined {
  const k = rawKey.trim();
  if (k.startsWith('sk-or-') && allowedProviders.has('openrouter')) return 'openrouter';
  if (k.startsWith('nvapi-') && allowedProviders.has('nvidia-nim')) return 'nvidia-nim';
  if (k.startsWith('AIza') && allowedProviders.has('google-ai-studio')) return 'google-ai-studio';
  if (k.startsWith('gsk_') && allowedProviders.has('groq')) return 'groq';
  if ((k.startsWith('kilo_pat_') || k.startsWith('kilo_bot_')) && allowedProviders.has('kilo-gateway')) {
    return 'kilo-gateway';
  }
  if (k.startsWith('sk_') && allowedProviders.has('pollinations-byop')) return 'pollinations-byop';
  return undefined;
}

function buildNormalizedLiveResponse(
  raw: VerifierLiveProofRpcResponse,
  mode: 'service-binding' | 'internal-http',
) {
  const probeTrack = raw.telemetry?.probeTrack ?? 'track-b-behavioral';
  const isLogprob = probeTrack === 'track-a-logprob';
  return {
    mode,
    ok: true,
    passed: Boolean(raw.passed),
    nonce: raw.nonce,
    checkedAt: raw.checkedAt ?? raw.receipt.issuedAt,
    durationMs: raw.durationMs ?? raw.receipt.latencyMs ?? 0,
    receipt: raw.receipt,
    ...(raw.merkleCheckpoint ? { merkleCheckpoint: raw.merkleCheckpoint } : {}),
    ...(raw.merkleProof ? { merkleProof: raw.merkleProof } : {}),
    ...(raw.publicJwk ? { publicJwk: raw.publicJwk } : {}),
    probeTrack,
    telemetry: raw.telemetry ?? null,
    signal: isLogprob
      ? {
          kind: 'logprob' as const,
          jsDivergence: raw.telemetry?.jsDivergence ?? null,
          logprobDeltaNats: raw.telemetry?.logprobDrift ?? null,
          apiTailSurprisalZ: raw.telemetry?.apiTailScore ?? null,
        }
      : {
          kind: 'behavioral' as const,
          behavioralScore: raw.telemetry?.behavioralScore ?? null,
          silentSwapDetected: Boolean(raw.telemetry?.silentSwapDetected),
          toolCallSafety: raw.telemetry?.toolCallSafety ?? raw.receipt.toolCallSafety ?? 'no-tools',
        },
    outputPreview: raw.telemetry?.responsePreview ?? '',
    cliCommand: `npx wireseal-verify receipt ${raw.receipt.receiptId}`,
  };
}

async function callVerifierServiceBinding(input: {
  readonly modelId: string;
  readonly prompt?: string;
  readonly nonce: string;
  readonly upstreamOverride?: UpstreamProviderId;
  readonly providerApiKey: string;
}): Promise<
  | { readonly ok: true; readonly data: VerifierLiveProofRpcResponse }
  | { readonly ok: false; readonly status: number; readonly code: string; readonly message: string }
  | null
> {
  const cfEnv = await getCloudflareEnv();
  const binding = cfEnv?.VERIFIER;
  if (!binding || typeof binding.runLiveProof !== 'function') {
    return null;
  }

  try {
    const res = await binding.runLiveProof({
      modelId: input.modelId,
      ...(input.prompt ? { prompt: input.prompt } : {}),
      nonce: input.nonce,
      ...(input.upstreamOverride ? { upstreamOverride: input.upstreamOverride } : {}),
      providerApiKey: input.providerApiKey,
    });
    if (res && res.receipt) {
      return { ok: true, data: res };
    }
    return {
      ok: false,
      status: 502,
      code: 'verifier_invalid_response',
      message: 'Verifier returned an empty response.',
    };
  } catch (err) {
    const rawMessage = err instanceof Error ? err.message : 'Live verifier challenge failed.';
    return {
      ok: false,
      status: 502,
      code: 'upstream_error',
      message: scrubSecretFromText(rawMessage, input.providerApiKey),
    };
  }
}

async function callVerifierInternalHttp(input: {
  readonly modelId: string;
  readonly prompt?: string;
  readonly nonce: string;
  readonly upstreamOverride?: UpstreamProviderId;
  readonly providerApiKey: string;
}): Promise<
  | { readonly ok: true; readonly data: VerifierLiveProofRpcResponse }
  | { readonly ok: false; readonly status: number; readonly code: string; readonly message: string }
  | null
> {
  const [internalUrl, internalSecret] = await Promise.all([
    readRuntimeEnvVar('VERIFIER_INTERNAL_URL'),
    readRuntimeEnvVar('INTERNAL_VERIFIER_SECRET'),
  ]);
  const fallbackUrl = await readRuntimeEnvVar('VERIFIER_URL');
  const baseUrl = internalUrl || fallbackUrl;
  if (!baseUrl || !internalSecret) {
    return null;
  }

  try {
    const endpoint = `${baseUrl.replace(/\/+$/, '')}/internal/live-proof`;
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Wireseal-Internal-Secret': internalSecret,
        [WIRESEAL_HEADERS.PROVIDER_KEY]: input.providerApiKey,
      },
      body: JSON.stringify({
        modelId: input.modelId,
        ...(input.prompt ? { prompt: input.prompt } : {}),
        nonce: input.nonce,
        ...(input.upstreamOverride ? { upstreamOverride: input.upstreamOverride } : {}),
      }),
      signal: AbortSignal.timeout(22_000),
    });

    const json = (await res.json().catch(() => ({}))) as Partial<VerifierLiveProofRpcResponse> & {
      readonly error?: string;
      readonly code?: string;
      readonly message?: string;
    };

    if (!res.ok || !json.receipt) {
      const rawMessage =
        json.message ?? json.error ?? `Live proof challenge failed (HTTP ${res.status}).`;
      return {
        ok: false,
        status: res.status || 502,
        code: json.code ?? json.error ?? 'verifier_error',
        message: scrubSecretFromText(rawMessage, input.providerApiKey, internalSecret),
      };
    }

    return { ok: true, data: json as VerifierLiveProofRpcResponse };
  } catch (err) {
    const rawMessage = err instanceof Error ? err.message : 'Unable to reach verifier service.';
    return {
      ok: false,
      status: 502,
      code: 'verifier_unreachable',
      message: scrubSecretFromText(rawMessage, input.providerApiKey, internalSecret),
    };
  }
}

export async function POST(request: Request) {
  let rawBody: unknown;
  try {
    rawBody = await request.json();
  } catch {
    return NextResponse.json({ error: 'Malformed JSON body.' }, { status: 400 });
  }

  const parsed = LiveProofRequestSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      { error: 'Invalid live proof request.', details: parsed.error.flatten() },
      { status: 400 },
    );
  }

  const resolved = resolveModelOrAlias(parsed.data.modelId);
  if (!resolved) {
    return NextResponse.json(
      { error: `Unknown model or alias: ${parsed.data.modelId}`, code: 'unknown_model' },
      { status: 404 },
    );
  }

  const allowedProviders = new Set<UpstreamProviderId>(
    resolved.model.routes.map((r) => r.provider),
  );
  const supportedProviders = Array.from(allowedProviders);

  // Strict $0 Operator-AI-Spend enforcement:
  // Resolve caller's ephemeral RAM-only `X-Provider-Key` header OR signed-in user's decrypted vault key.
  let providerApiKey: string | null = null;
  let targetProvider: UpstreamProviderId | undefined = parsed.data.upstreamOverride;

  const headerProviderKey = request.headers.get(WIRESEAL_HEADERS.PROVIDER_KEY)?.trim() || '';
  if (headerProviderKey) {
    providerApiKey = headerProviderKey;
    if (!targetProvider) {
      targetProvider =
        inferProviderForKey(headerProviderKey, allowedProviders) ??
        resolved.model.routes[0]?.provider;
    }
  } else {
    const requestUrl = new URL(request.url);
    const reqHeaders = await headers();
    const actor = await resolveCredentialActor(reqHeaders, { requestUrl });
    if (actor) {
      const vaultCred = await decryptUserProviderCredentialForModel(
        actor,
        resolved.model,
        parsed.data.upstreamOverride,
      );
      if (vaultCred) {
        providerApiKey = vaultCred.apiKey;
        targetProvider = vaultCred.provider;
      }
    }
  }

  if (!providerApiKey) {
    return NextResponse.json(
      {
        error:
          'No free provider credential found for this model. Connect a free provider in /keys or provide a one-time X-Provider-Key header to run a real BYOK challenge ($0 operator spend).',
        code: 'missing_user_credential',
        supportedProviders,
      },
      { status: 400, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const prompt = parsed.data.prompt?.trim() || undefined;

  // 1. Prefer zero-hop Cloudflare VERIFIER Service Binding (`VERIFIER.runLiveProof(...)`)
  const bindingOutcome = await callVerifierServiceBinding({
    modelId: resolved.resolvedModelId,
    prompt,
    nonce: parsed.data.nonce,
    upstreamOverride: targetProvider,
    providerApiKey,
  });

  if (bindingOutcome) {
    if (!bindingOutcome.ok) {
      return NextResponse.json(
        {
          error: scrubSecretFromText(bindingOutcome.message, providerApiKey),
          code: bindingOutcome.code,
        },
        { status: bindingOutcome.status, headers: { 'Cache-Control': 'no-store' } },
      );
    }
    const payload = buildNormalizedLiveResponse(bindingOutcome.data, 'service-binding');
    return NextResponse.json(payload, {
      status: 200,
      headers: {
        'Cache-Control': 'no-store',
        [WIRESEAL_HEADERS.RECEIPT_ID]: payload.receipt.receiptId,
        [WIRESEAL_HEADERS.SIGNATURE]: payload.receipt.signature,
        [WIRESEAL_HEADERS.MODEL_REQUESTED]: payload.receipt.modelRequested,
        [WIRESEAL_HEADERS.MODEL_SERVED]: payload.receipt.modelServed,
        [WIRESEAL_HEADERS.UPSTREAM_PROVIDER]: payload.receipt.upstreamProvider,
        [WIRESEAL_HEADERS.PROOF_TIER]: payload.receipt.proofTier,
        [WIRESEAL_HEADERS.QUOTA_SOURCE]: payload.receipt.quotaSource,
      },
    });
  }

  // 2. Fallback to Verifier internal HTTP endpoint (`${VERIFIER_URL}/internal/live-proof`)
  const httpOutcome = await callVerifierInternalHttp({
    modelId: resolved.resolvedModelId,
    prompt,
    nonce: parsed.data.nonce,
    upstreamOverride: targetProvider,
    providerApiKey,
  });

  if (httpOutcome) {
    if (!httpOutcome.ok) {
      return NextResponse.json(
        {
          error: scrubSecretFromText(httpOutcome.message, providerApiKey),
          code: httpOutcome.code,
        },
        { status: httpOutcome.status, headers: { 'Cache-Control': 'no-store' } },
      );
    }
    const payload = buildNormalizedLiveResponse(httpOutcome.data, 'internal-http');
    return NextResponse.json(payload, {
      status: 200,
      headers: {
        'Cache-Control': 'no-store',
        [WIRESEAL_HEADERS.RECEIPT_ID]: payload.receipt.receiptId,
        [WIRESEAL_HEADERS.SIGNATURE]: payload.receipt.signature,
        [WIRESEAL_HEADERS.MODEL_REQUESTED]: payload.receipt.modelRequested,
        [WIRESEAL_HEADERS.MODEL_SERVED]: payload.receipt.modelServed,
        [WIRESEAL_HEADERS.UPSTREAM_PROVIDER]: payload.receipt.upstreamProvider,
        [WIRESEAL_HEADERS.PROOF_TIER]: payload.receipt.proofTier,
        [WIRESEAL_HEADERS.QUOTA_SOURCE]: payload.receipt.quotaSource,
      },
    });
  }

  // 3. Honest error when verifier service is not configured — NEVER fabricate a fake receipt!
  return NextResponse.json(
    {
      error:
        'Live verifier service is not bound in this environment (configure Cloudflare VERIFIER service binding or VERIFIER_INTERNAL_URL + INTERNAL_VERIFIER_SECRET).',
      code: 'verifier_unavailable',
    },
    { status: 503, headers: { 'Cache-Control': 'no-store' } },
  );
}
