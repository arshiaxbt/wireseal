// SPDX-License-Identifier: AGPL-3.0-only
import { headers } from 'next/headers';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import {
  detectProviderFromKeyPrefix,
  resolveModelOrAlias,
  UPSTREAM_PROVIDER_IDS,
  WIRESEAL_HEADERS,
  type UpstreamProviderId,
} from '@wireseal/shared';
import {
  decryptUserProviderCredentialForModel,
  resolveCredentialActor,
} from '@/lib/credentials-store';
import { checkCookieMutationCsrf } from '@/lib/csrf';
import {
  getCloudflareEnv,
  readRuntimeEnvVar,
  type VerifierLiveProofRpcResponse,
} from '@/lib/runtime-env';

const LIVE_PROOF_RATE_WINDOW_MS = 60_000;
const LIVE_PROOF_MAX_PER_WINDOW = 6;
const liveProofRateHits = new Map<string, number[]>();

function isLiveProofRateLimited(key: string, nowMs: number): boolean {
  const cutoff = nowMs - LIVE_PROOF_RATE_WINDOW_MS;
  const recent = (liveProofRateHits.get(key) ?? []).filter((ts) => ts > cutoff);
  if (recent.length >= LIVE_PROOF_MAX_PER_WINDOW) {
    liveProofRateHits.set(key, recent);
    return true;
  }
  recent.push(nowMs);
  if (liveProofRateHits.size > 1024) {
    const oldest = liveProofRateHits.keys().next().value;
    if (oldest !== undefined) liveProofRateHits.delete(oldest);
  }
  liveProofRateHits.set(key, recent);
  return false;
}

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
  zdrOnly: z.boolean().optional(),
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
  const detected = detectProviderFromKeyPrefix(rawKey);
  if (detected && allowedProviders.has(detected)) {
    return detected;
  }
  return undefined;
}

function buildNormalizedLiveResponse(
  raw: VerifierLiveProofRpcResponse,
  mode: 'service-binding' | 'internal-http',
  meta?: { readonly selectedProvider?: UpstreamProviderId; readonly zdrEnforced?: boolean },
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
    selectedProvider: meta?.selectedProvider ?? raw.receipt.upstreamProvider,
    zdrEnforced: Boolean(meta?.zdrEnforced ?? raw.receipt.zdrEnforced),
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
  readonly skipGlobalStatusMutation?: boolean;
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
      ...(input.skipGlobalStatusMutation ? { skipGlobalStatusMutation: true } : {}),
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
  readonly skipGlobalStatusMutation?: boolean;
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
      redirect: 'manual',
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
        ...(input.skipGlobalStatusMutation ? { skipGlobalStatusMutation: true } : {}),
      }),
      signal: AbortSignal.timeout(22_000),
    });

    if (res.status >= 300 && res.status < 400) {
      await res.body?.cancel().catch(() => {});
      return {
        ok: false,
        status: 502,
        code: 'verifier_redirect_blocked',
        message: 'Verifier endpoint returned an unexpected redirect.',
      };
    }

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

  const zdrOnly = Boolean(parsed.data.zdrOnly);
  const eligibleRoutes = zdrOnly
    ? resolved.model.routes.filter((r) => r.privacyPolicy === 'zdr')
    : resolved.model.routes;
  const allowedProviders = new Set<UpstreamProviderId>(
    eligibleRoutes.map((r) => r.provider),
  );
  const supportedProviders = Array.from(allowedProviders);

  if (zdrOnly && supportedProviders.length === 0) {
    return NextResponse.json(
      {
        error: `No Zero Data Retention (ZDR) route is available for model "${resolved.resolvedModelId}". Fail-closed :zdr aborted before dispatch.`,
        code: 'zdr_unavailable',
        zdrEnforced: true,
        supportedProviders: [],
      },
      { status: 422, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const requestUrl = new URL(request.url);
  const reqHeaders = await headers();
  const headerProviderKey = request.headers.get(WIRESEAL_HEADERS.PROVIDER_KEY)?.trim() || '';
  const authHeader = (
    request.headers.get('authorization') ??
    reqHeaders.get('authorization') ??
    ''
  ).trim();
  const hasExplicitApiAuth = Boolean(headerProviderKey) || /^Bearer\s+wsl_/i.test(authHeader);
  if (!hasExplicitApiAuth) {
    const csrfError = await checkCookieMutationCsrf(request, reqHeaders, requestUrl);
    if (csrfError) return csrfError;
  }

  const actor = await resolveCredentialActor(reqHeaders, {
    requestUrl,
    disableCookieCache: true,
  });
  const isSignedInActor = Boolean(actor && !actor.isDemo);

  const rateLimitKey = isSignedInActor
    ? `usr:${actor!.userId}`
    : `ip:${
        request.headers.get('cf-connecting-ip')?.trim() ||
        request.headers.get('x-forwarded-for')?.split(',')[0]?.trim() ||
        'anon'
      }`;
  if (isLiveProofRateLimited(rateLimitKey, Date.now())) {
    return NextResponse.json(
      {
        error: 'Too many live proof requests. Please wait a minute and retry.',
        code: 'rate_limit_exceeded',
      },
      { status: 429, headers: { 'Cache-Control': 'no-store', 'Retry-After': '60' } },
    );
  }

  // Strict $0 Operator-AI-Spend enforcement:
  // Resolve caller's ephemeral RAM-only `X-Provider-Key` header OR signed-in user's decrypted vault key.
  let providerApiKey: string | null = null;
  let targetProvider: UpstreamProviderId | undefined = parsed.data.upstreamOverride;

  if (targetProvider && !allowedProviders.has(targetProvider)) {
    return NextResponse.json(
      {
        error: zdrOnly
          ? `Provider "${targetProvider}" does not satisfy strict ZDR policy for model "${resolved.resolvedModelId}".`
          : `Provider "${targetProvider}" does not serve model "${resolved.resolvedModelId}".`,
        code: zdrOnly ? 'zdr_provider_disallowed' : 'unsupported_provider_for_model',
        supportedProviders,
      },
      { status: zdrOnly ? 422 : 400, headers: { 'Cache-Control': 'no-store' } },
    );
  }
  if (headerProviderKey) {
    providerApiKey = headerProviderKey;
    const detected = detectProviderFromKeyPrefix(headerProviderKey);
    if (targetProvider) {
      if (detected && detected !== targetProvider) {
        return NextResponse.json(
          {
            error: `Provided API key appears to belong to "${detected}", which does not match requested provider "${targetProvider}". Refusing to forward secret across providers.`,
            code: 'provider_key_mismatch',
            detectedProvider: detected,
            supportedProviders,
          },
          { status: 400, headers: { 'Cache-Control': 'no-store' } },
        );
      }
    } else {
      const matched = inferProviderForKey(headerProviderKey, allowedProviders);
      if (!matched) {
        return NextResponse.json(
          {
            error: detected
              ? zdrOnly
                ? `Provided API key belongs to "${detected}", which has no ZDR route for "${resolved.resolvedModelId}". Fail-closed :zdr refused dispatch.`
                : `Provided API key belongs to "${detected}", which does not serve "${resolved.resolvedModelId}". Refusing to forward secret to another provider.`
              : `Could not safely identify the provider for X-Provider-Key. Specify an explicit supported upstreamOverride (${supportedProviders.join(', ')}) before sending your key.`,
            code: detected
              ? zdrOnly
                ? 'zdr_provider_disallowed'
                : 'provider_key_mismatch'
              : 'provider_override_required',
            ...(detected ? { detectedProvider: detected } : {}),
            supportedProviders,
          },
          { status: detected && zdrOnly ? 422 : 400, headers: { 'Cache-Control': 'no-store' } },
        );
      }
      targetProvider = matched;
    }
  } else if (actor) {
    const vaultCred = await decryptUserProviderCredentialForModel(
      actor,
      resolved.model,
      parsed.data.upstreamOverride,
      { zdrOnly },
    );
    if (vaultCred) {
      providerApiKey = vaultCred.apiKey;
      targetProvider = vaultCred.provider;
    }
  }

  if (!providerApiKey) {
    return NextResponse.json(
      {
        error: zdrOnly
          ? 'No connected ZDR-eligible provider credential found for this model. Connect a ZDR provider in /keys or provide a one-time X-Provider-Key for a ZDR route (fail-closed :zdr).'
          : 'No free provider credential found for this model. Connect a free provider in /keys or provide a one-time X-Provider-Key header to run a real BYOK challenge ($0 operator spend).',
        code: zdrOnly ? 'zdr_credential_missing' : 'missing_user_credential',
        zdrEnforced: zdrOnly,
        supportedProviders,
      },
      { status: zdrOnly ? 422 : 400, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const prompt = parsed.data.prompt?.trim() || undefined;
  // Never allow custom prompts or unauthenticated callers to overwrite global models:status:latest trust scores or exhaust KV write quota!
  const skipGlobalStatusMutation = Boolean(prompt) || !isSignedInActor;

  // 1. Prefer zero-hop Cloudflare VERIFIER Service Binding (`VERIFIER.runLiveProof(...)`)
  const bindingOutcome = await callVerifierServiceBinding({
    modelId: resolved.resolvedModelId,
    prompt,
    nonce: parsed.data.nonce,
    upstreamOverride: targetProvider,
    providerApiKey,
    skipGlobalStatusMutation,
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
    const payload = buildNormalizedLiveResponse(bindingOutcome.data, 'service-binding', {
      selectedProvider: targetProvider,
      zdrEnforced: zdrOnly || Boolean(bindingOutcome.data.receipt.zdrEnforced),
    });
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
    skipGlobalStatusMutation,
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
    const payload = buildNormalizedLiveResponse(httpOutcome.data, 'internal-http', {
      selectedProvider: targetProvider,
      zdrEnforced: zdrOnly || Boolean(httpOutcome.data.receipt.zdrEnforced),
    });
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
