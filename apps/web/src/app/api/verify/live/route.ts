// SPDX-License-Identifier: AGPL-3.0-only
import { headers } from 'next/headers';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import {
  detectProviderFromKeyPrefix,
  resolveModelOrAlias,
  UPSTREAM_PROVIDER_IDS,
  WIRESEAL_HEADERS,
  type QuotaSource,
  type UpstreamProviderId,
} from '@wireseal/shared';
import {
  decryptUserProviderCredentialForModel,
  resolveCredentialActor,
} from '@/lib/credentials-store';
import { checkCookieMutationCsrf } from '@/lib/csrf';
import type { VerifierLiveProofRpcResponse } from '@/lib/runtime-env';
import { resolveLiveProofTransport } from '@/lib/live-proof-transport';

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
) {
  const probeTrack = raw.telemetry?.probeTrack ?? 'track-b-behavioral';
  const isLogprob = probeTrack === 'track-a-logprob';
  return {
    mode,
    ok: true,
    passed: raw.passed,
    nonce: raw.nonce,
    checkedAt: raw.checkedAt ?? raw.receipt.issuedAt,
    durationMs: raw.durationMs ?? raw.receipt.latencyMs ?? 0,
    selectedProvider: raw.receipt.upstreamProvider,
    zdrEnforced: raw.receipt.zdrEnforced === true,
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

  const zdrOnly = parsed.data.zdrOnly === true || resolved.modifiers?.zdr === true;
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
  let quotaSource: QuotaSource | undefined;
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
    let vaultCred;
    try {
      vaultCred = await decryptUserProviderCredentialForModel(
        actor,
        resolved.model,
        parsed.data.upstreamOverride,
        { zdrOnly },
      );
    } catch {
      return NextResponse.json(
        { error: 'Unable to load credentials for this challenge.', code: 'credential_unavailable' },
        { status: 503, headers: { 'Cache-Control': 'no-store' } },
      );
    }
    if (vaultCred && allowedProviders.has(vaultCred.provider) &&
        (!targetProvider || targetProvider === vaultCred.provider)) {
      providerApiKey = vaultCred.apiKey;
      targetProvider = vaultCred.provider;
      quotaSource = vaultCred.quotaSource;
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

  // Keep the policy in the slug so either verifier transport repeats the eligibility check.
  const transport = await resolveLiveProofTransport();
  if (transport && targetProvider) {
    const outcome = await transport({
      modelId: resolved.resolvedModelId + (zdrOnly ? ':zdr' : ''),
      prompt,
      nonce: parsed.data.nonce,
      upstreamOverride: targetProvider,
      providerApiKey,
      quotaSource,
      skipGlobalStatusMutation,
    }, request.signal);
    if (!outcome.ok) {
      return NextResponse.json(
        { error: outcome.message, code: outcome.code },
        { status: outcome.status, headers: { 'Cache-Control': 'no-store' } },
      );
    }
    const payload = buildNormalizedLiveResponse(outcome.data, outcome.mode);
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

  return NextResponse.json(
    {
      error:
        'Live verifier service is not bound in this environment (configure Cloudflare VERIFIER service binding or VERIFIER_INTERNAL_URL + INTERNAL_VERIFIER_SECRET).',
      code: 'verifier_unavailable',
    },
    { status: 503, headers: { 'Cache-Control': 'no-store' } },
  );
}
