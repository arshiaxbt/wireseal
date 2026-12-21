import { createReceiptStore } from '@wireseal/db';
import {
  generateReceiptId,
  resolveModelOrAlias,
  sha256Hex,
  signReceipt,
  UPSTREAM_PROVIDER_IDS,
  type ReceiptStore,
} from '@wireseal/shared';
import { resolveSigningKeyMaterial, type VerifierSigningKeyMaterial } from './lib/crypto-keys.js';
import { createUpstreamInvoker, type FetchLike } from './lib/upstream-client.js';
import { appendReceiptToMerkleLog, DEFAULT_TLOG_ORIGIN } from './merkle-publisher.js';
import { detectSilentModelFallback } from './probes/baselines.js';
import { resolveAdaptiveProbeTrack, selectProbeRoute } from './probes/runner.js';
import {
  LiveProofRequestSchema,
  type LiveProofRequest,
  type LiveProofResponse,
  type UpstreamInvoker,
  type VerifierEnv,
} from './types.js';

export interface ExecuteLiveProofOptions {
  readonly env: VerifierEnv;
  readonly request: LiveProofRequest;
  readonly invoker?: UpstreamInvoker;
  readonly store?: ReceiptStore;
  readonly signingKeys?: VerifierSigningKeyMaterial;
  readonly fetchFn?: FetchLike;
  readonly checkedAt?: string;
}

/**
 * Executes a fresh, non-cached live authenticity proof bound to the caller's cryptographic `nonce`:
 * - Resolves model / semantic alias & selects a legal Zero-KYC route (or explicit upstreamOverride)
 * - Runs a live challenge passing `logprobs` only on Track A logprob-capable routes
 * - Cryptographically binds `nonce` + prompt digest into `requestSha256` & `challengeBindingSha256`
 * - Signs the Ed25519 receipt (ZERO plaintext stored), persists to ReceiptStore, appends to the
 *   C2SP Merkle log, updates tiles & checkpoint, and returns the complete receipt + Merkle inclusion proof.
 */
export async function executeLiveProof(
  options: ExecuteLiveProofOptions,
): Promise<LiveProofResponse> {
  const parsed = LiveProofRequestSchema.parse(options.request);

  const resolved = resolveModelOrAlias(parsed.modelId);
  if (!resolved) {
    throw new Error(`Unknown Wireseal model or alias: "${parsed.modelId}"`);
  }
  const { model } = resolved;

  const providerKeys = parsed.providerApiKey
    ? parsed.upstreamOverride
      ? { [parsed.upstreamOverride]: parsed.providerApiKey }
      : Object.fromEntries(UPSTREAM_PROVIDER_IDS.map((provider) => [provider, parsed.providerApiKey]))
    : undefined;

  const route = selectProbeRoute(model, {
    upstreamOverride: parsed.upstreamOverride,
    providerKeys,
    requireConfigured: !options.invoker,
  });
  if (!route) {
    throw new Error(
      `No eligible Zero-KYC upstream route available for "${model.id}"${
        parsed.upstreamOverride ? ` (upstreamOverride="${parsed.upstreamOverride}")` : ''
      }`,
    );
  }

  const probeTrack = resolveAdaptiveProbeTrack(model, route);
  const invoker =
    options.invoker ?? createUpstreamInvoker(options.env, options.fetchFn, providerKeys);
  const signingKeys = options.signingKeys ?? (await resolveSigningKeyMaterial(options.env));
  const store =
    options.store ??
    createReceiptStore({
      driver: options.env.RECEIPT_STORE_DRIVER ?? 'd1',
      d1: options.env.RECEIPTS_D1,
      r2: options.env.RECEIPTS_R2,
    });

  const checkedAt = options.checkedAt ?? new Date().toISOString();
  const receiptId = generateReceiptId();

  // Compute deterministic nonce-bound challenge digest (never stores plaintext prompt)
  const promptSha256 = await sha256Hex(parsed.prompt);
  const challengeBindingSha256 = await sha256Hex(
    JSON.stringify({
      version: '1',
      modelRequested: resolved.requestedId,
      modelServed: model.id,
      upstreamProvider: route.provider,
      upstreamModelId: route.upstreamModelId,
      nonce: parsed.nonce,
      promptSha256,
    }),
  );

  const response = await invoker.invoke({
    provider: route.provider,
    upstreamModelId: route.upstreamModelId,
    messages: [
      {
        role: 'system',
        content:
          'You are answering a live Wireseal authenticity challenge. Respond accurately and concisely.',
      },
      {
        role: 'user',
        content: parsed.prompt,
      },
    ],
    maxTokens: 256,
    temperature: 0.0,
    logprobs: probeTrack === 'track-a-logprob',
    topLogprobs: probeTrack === 'track-a-logprob' ? 20 : undefined,
    nonce: parsed.nonce,
    timeoutMs: 20_000,
    ...(parsed.providerApiKey ? { apiKey: parsed.providerApiKey } : {}),
  });

  const silentFallbackDetected = detectSilentModelFallback(
    route.upstreamModelId,
    response.modelServed,
  );

  // Bind the nonce directly into receipt.requestSha256 so replay with a different nonce fails verification
  const [requestSha256, responseSha256] = await Promise.all([
    sha256Hex(
      JSON.stringify({
        challengeBindingSha256,
        nonce: parsed.nonce,
        rawRequestSha256: await sha256Hex(response.rawRequestBody),
      }),
    ),
    sha256Hex(response.rawResponseBody),
  ]);

  const receipt = await signReceipt(
    {
      version: '1',
      receiptId,
      issuedAt: checkedAt,
      keyId: signingKeys.keyId,
      modelRequested: resolved.requestedId,
      modelServed: silentFallbackDetected ? response.modelServed : model.id,
      upstreamProvider: route.provider,
      upstreamRequestId: response.upstreamRequestId,
      proofTier: 'T1-Audited',
      quotaSource:
        route.provider === 'openrouter'
          ? 'oauth-openrouter'
          : route.provider === 'pollinations-byop'
            ? 'oauth-pollinations'
            : 'byok',
      stream: false,
      requestSha256,
      responseSha256,
      promptTokens: response.promptTokens,
      completionTokens: response.completionTokens,
      ttftMs: response.ttftMs,
      latencyMs: response.latencyMs,
    },
    signingKeys.privateKey,
  );

  // Extract empirical telemetry strictly matching the route's actual capability track
  const firstTokenLogprob = response.logprobs?.[0] ?? null;
  const logprobsAvailable = firstTokenLogprob !== null;

  let logprobDrift: number | null = null;
  let apiTailScore: number | null = null;
  if (logprobsAvailable && response.logprobs && response.logprobs.length > 0) {
    // Mean negative log-likelihood dispersion across returned tokens (compact live signal)
    const meanAbsLp =
      response.logprobs.reduce((acc, entry) => acc + Math.abs(entry.logprob), 0) /
      response.logprobs.length;
    logprobDrift = Number(meanAbsLp.toFixed(4));
    const maxSurprisal = Math.max(...response.logprobs.map((entry) => -entry.logprob));
    apiTailScore = Number(maxSurprisal.toFixed(4));
  }

  const behavioralScore =
    probeTrack === 'track-b-behavioral'
      ? Number((response.text.trim().length > 0 && !silentFallbackDetected ? 1 : 0).toFixed(4))
      : null;

  const ttlSeconds = options.env.RECEIPT_TTL_SECONDS
    ? Number.parseInt(options.env.RECEIPT_TTL_SECONDS, 10)
    : undefined;

  // Persist signed receipt + append canonical receipt payload leaf (zero plaintext!) to C2SP Merkle log
  const merkle = await appendReceiptToMerkleLog({
    store,
    receipt,
    signingKeys,
    origin: options.env.TLOG_ORIGIN ?? DEFAULT_TLOG_ORIGIN,
    ttlSeconds: Number.isFinite(ttlSeconds) ? ttlSeconds : undefined,
    githubMirror:
      options.env.GITHUB_AUDIT_TOKEN && options.env.GITHUB_AUDIT_REPO
        ? {
            token: options.env.GITHUB_AUDIT_TOKEN,
            repo: options.env.GITHUB_AUDIT_REPO,
            branch: options.env.GITHUB_AUDIT_BRANCH,
            path: options.env.GITHUB_AUDIT_PATH,
            fetchFn: options.fetchFn,
          }
        : undefined,
  });

  const completionTokens =
    response.completionTokens ??
    (response.text.trim().length > 0 ? Math.max(1, Math.ceil(response.text.length / 4)) : null);
  const tokensPerSec =
    completionTokens !== null && response.latencyMs > 0
      ? Number(((completionTokens / response.latencyMs) * 1000).toFixed(2))
      : null;

  return {
    ok: true,
    nonce: parsed.nonce,
    challengeBindingSha256,
    checkedAt,
    receipt: merkle.updatedReceipt,
    merkleProof: merkle.inclusionProof,
    publicJwk: signingKeys.publicJwk,
    telemetry: {
      modelRequested: resolved.requestedId,
      modelServed: receipt.modelServed,
      upstreamProvider: route.provider,
      upstreamModelId: route.upstreamModelId,
      probeTrack,
      proofTier: 'T1-Audited',
      latencyMs: response.latencyMs,
      ttftMs: response.ttftMs,
      tokensPerSec,
      silentFallbackDetected,
      logprobsAvailable,
      logprobDrift,
      topTokenLogprob: firstTokenLogprob ? Number(firstTokenLogprob.logprob.toFixed(4)) : null,
      apiTailScore,
      behavioralScore,
      responsePreview: response.text.slice(0, 500),
    },
  };
}
