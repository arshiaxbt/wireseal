// SPDX-License-Identifier: AGPL-3.0-only
import { Validator, type Schema } from '@cfworker/json-schema';
import { createReceiptStore } from '@wireseal/db';
import {
  computeTrustScore,
  createEmptyPassiveModelMetrics,
  DEFAULT_V30_RECEIPT_TTL_SECONDS,
  generateReceiptId,
  LIVE_PROBE_PAUSED_MESSAGE,
  ModelStatusRecordSchema,
  PROVIDER_METADATA,
  resolveModelOrAlias,
  sha256Hex,
  signReceipt,
  detectProviderFromKeyPrefix,
  type ModelStatusRecord,
  type ReceiptStore,
  type ToolCallSafety,
  type UpstreamProviderId,
} from '@wireseal/shared';
import { loadModelStatusSnapshotWithMeta, publishModelStatus } from '../cron/compactor.js';
import { readKvText } from './kv-deadline.js';
import { resolveSigningKeyMaterial, type VerifierSigningKeyMaterial } from './crypto-keys.js';
import {
  createUpstreamInvoker,
  resolveQuotaSourceForProvider,
  UpstreamHttpStatusError,
  type FetchLike,
} from './upstream-client.js';
import { appendReceiptToMerkleLog, DEFAULT_TLOG_ORIGIN, KV_VERIFIER_STATE_KEY } from '../merkle-publisher.js';
import {
  detectSilentModelFallback,
  getModelFingerprintProfile,
  LIVE_SINGLE_TOKEN_CHALLENGE_PROMPT,
  LIVE_TOOL_CALL_CHALLENGE,
  SINGLE_TOKEN_FINGERPRINT_PROMPTS,
} from '../probes/baselines.js';
import { computeSingleTokenJsDivergence } from '../probes/logprob-tracker.js';
import { readManualProviderPauses, resolveAdaptiveProbeTrack, selectProbeRoute } from '../probes/runner.js';
import {
  LiveProofRequestSchema,
  type LiveProofRequest,
  type ProbeHistoryEntry,
  type VerifierStateSnapshot,
  type LiveProofResponse,
  type UpstreamInvoker,
  type UpstreamToolCall,
  type UpstreamToolDefinition,
  type VerifierEnv,
} from '../types.js';

export type LiveProofErrorCode =
  | 'missing_user_credential'
  | 'unknown_model'
  | 'route_unavailable'
  | 'zdr_unavailable'
  | 'upstream_error';

export class LiveProofError extends Error {
  readonly status: 400 | 404 | 422 | 502 | 503;
  readonly code: LiveProofErrorCode;

  constructor(status: LiveProofError['status'], code: LiveProofErrorCode, message: string) {
    super(message);
    this.name = 'LiveProofError';
    this.status = status;
    this.code = code;
  }
}

export interface ExecuteLiveProofOptions {
  readonly env: VerifierEnv;
  readonly request: LiveProofRequest;
  readonly invoker?: UpstreamInvoker;
  readonly store?: ReceiptStore;
  readonly signingKeys?: VerifierSigningKeyMaterial;
  readonly fetchFn?: FetchLike;
  readonly checkedAt?: string;
  /** When true, skips updating global `models:status:latest` KV (prevents custom/untrusted calls from altering public scores). */
  readonly skipGlobalStatusMutation?: boolean;
}

function evaluateToolCallSafety(
  toolCalls: readonly UpstreamToolCall[],
  declaredTools: readonly UpstreamToolDefinition[],
  schemaByName: ReadonlyMap<string, Schema>,
): ToolCallSafety {
  if (toolCalls.length === 0) {
    return 'no-tools';
  }

  const declaredNames = new Set(declaredTools.map((t) => t.function.name));

  for (const call of toolCalls) {
    if (!declaredNames.has(call.function.name)) {
      return 'blocked-undeclared';
    }
    let parsedArgs: unknown;
    try {
      parsedArgs = JSON.parse(call.function.arguments);
    } catch {
      return 'malformed-json';
    }
    const schema = schemaByName.get(call.function.name);
    if (schema) {
      const validator = new Validator(schema, '7', false);
      const validation = validator.validate(parsedArgs);
      if (!validation.valid) {
        return 'malformed-json';
      }
    }
  }

  return 'schema-valid';
}

function computeUpstreamOrigin(provider: UpstreamProviderId): string {
  return new URL(PROVIDER_METADATA[provider].inferenceBaseUrl).origin;
}

/**
 * Executes a real, user-triggered BYOK minimal-token live authenticity challenge:
 * - Strictly requires a caller-provided `providerApiKey` (Zero-Operator-AI-Spend guard;
 *   NEVER uses operator keys and NEVER fabricates a fake `signed-challenge` echo!)
 * - Executes a minimal-token probe (`max_tokens: 1` for Track-A logprob anchor; `64` default / `256` reasoning / up to `512` for Track B) against the pinned upstream origin
 * - Inspects `upstreamModelReturned` vs `upstreamModelRequested` (`silentSwapDetected`)
 * - Validates Anti-StealC tool-call schema safety (`toolCallSafety`)
 * - Computes "One Token Is Enough" base-2 $D_{JS}$ logprob divergence (Track A) or
 *   behavioral/tool fidelity (Track B)
 * - Signs a genuine Ed25519 receipt with ALL V3.0 attestation fields (ZERO plaintext stored!)
 * - Persists to D1, appends to C2SP Merkle Log, refreshes `models:status:latest` for that model,
 *   and returns `{ receipt, publicJwk, durationMs, merkleCheckpoint, ... }`.
 */
export async function executeLiveProof(
  options: ExecuteLiveProofOptions,
): Promise<LiveProofResponse> {
  const startedAtMs = Date.now();
  const parsed = LiveProofRequestSchema.parse(options.request);

  // Strict Zero-Operator-AI-Spend guard: NEVER fabricate a challenge without caller credentials!
  const providerApiKey = parsed.providerApiKey?.trim();
  if (!providerApiKey) {
    throw new LiveProofError(
      400,
      'missing_user_credential',
      'Live challenge requires a caller-provided providerApiKey or X-Provider-Key header (Wireseal enforces $0 operator AI spend and never uses operator keys)',
    );
  }

  const resolved = resolveModelOrAlias(parsed.modelId);
  if (!resolved) {
    throw new LiveProofError(
      400,
      'unknown_model',
      'Unknown Wireseal model or alias.',
    );
  }
  const { model } = resolved;

  const detected = detectProviderFromKeyPrefix(providerApiKey);
  if (detected && parsed.upstreamOverride && detected !== parsed.upstreamOverride) {
    throw new LiveProofError(400, 'route_unavailable', 'Provider key conflicts with upstreamOverride');
  }
  const zdrOnly = parsed.zdrOnly === true || resolved.modifiers?.zdr === true;
  const route = selectProbeRoute(model, {
    upstreamOverride: parsed.upstreamOverride ?? detected ?? undefined,
    zdrOnly,
  });
  if (!route) {
    if (zdrOnly) {
      throw new LiveProofError(422, 'zdr_unavailable', 'No eligible ZDR route for this live proof.');
    }
    throw new LiveProofError(
      400,
      'route_unavailable',
      `No eligible upstream route available for "${model.id}"${
        parsed.upstreamOverride ? ` (upstreamOverride="${parsed.upstreamOverride}")` : ''
      }`,
    );
  }

  const pauses = await readManualProviderPauses(options.env);
  if (!pauses || pauses.has(route.provider)) {
    throw new LiveProofError(
      zdrOnly ? 422 : 503,
      zdrOnly ? 'zdr_unavailable' : 'route_unavailable',
      LIVE_PROBE_PAUSED_MESSAGE,
    );
  }
  const providerKeys = { [route.provider]: providerApiKey };
  // A nonce-bound tool response cannot be measured with a single-token logprob anchor.
  const probeTrack = parsed.includeToolCheck && model.supportsTools
    ? 'track-b-behavioral'
    : resolveAdaptiveProbeTrack(model, route);
  const profile = getModelFingerprintProfile(model.family, probeTrack === 'track-a-logprob');
  const upstreamOrigin = computeUpstreamOrigin(route.provider);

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

  // Select calibrated probe token budget (`1` strictly for Track-A anchor; `256` reasoning / `64` standard, capped at `512`)
  const customPrompt = parsed.prompt?.trim();
  const useSingleTokenAnchor = probeTrack === 'track-a-logprob' && !customPrompt;
  const matchedFingerprintPrompt = customPrompt
    ? SINGLE_TOKEN_FINGERPRINT_PROMPTS.find((p) => p.prompt === customPrompt) ?? null
    : useSingleTokenAnchor
      ? LIVE_SINGLE_TOKEN_CHALLENGE_PROMPT
      : null;

  const shouldAttachToolChallenge =
    (parsed.includeToolCheck === true ||
      (probeTrack === 'track-b-behavioral' && !customPrompt && parsed.includeToolCheck !== false)) &&
    model.supportsTools;

  const declaredTools: readonly UpstreamToolDefinition[] = shouldAttachToolChallenge
    ? LIVE_TOOL_CALL_CHALLENGE.tools
    : [];
  const schemaByName = new Map<string, Schema>(
    shouldAttachToolChallenge
      ? [[LIVE_TOOL_CALL_CHALLENGE.expectedToolName, LIVE_TOOL_CALL_CHALLENGE.schema]]
      : [],
  );

  const effectiveSystem = useSingleTokenAnchor
    ? LIVE_SINGLE_TOKEN_CHALLENGE_PROMPT.system
    : shouldAttachToolChallenge
      ? customPrompt
        ? `${LIVE_TOOL_CALL_CHALLENGE.system} ${LIVE_TOOL_CALL_CHALLENGE.buildPrompt(parsed.nonce)}`
        : LIVE_TOOL_CALL_CHALLENGE.system
      : 'You are answering a minimal-token Wireseal live authenticity challenge. Reply accurately and concisely.';

  const effectivePrompt =
    customPrompt ??
    (useSingleTokenAnchor
      ? LIVE_SINGLE_TOKEN_CHALLENGE_PROMPT.prompt
      : shouldAttachToolChallenge
        ? LIVE_TOOL_CALL_CHALLENGE.buildPrompt(parsed.nonce)
        : `Reply with exactly ${parsed.nonce} and nothing else.`);

  const defaultMaxTokens = useSingleTokenAnchor
    ? 1
    : model.category === 'reasoning'
      ? 256
      : 64;
  const rawEffectiveMaxTokens = useSingleTokenAnchor
    ? 1
    : Math.min(512, Math.max(1, parsed.maxTokens ?? defaultMaxTokens));
  const effectiveMaxTokens =
    route.provider === 'aihorde' ? Math.max(16, rawEffectiveMaxTokens) : rawEffectiveMaxTokens;

  // Compute deterministic nonce-bound challenge digest (ZERO plaintext ever persisted!)
  const promptSha256 = await sha256Hex(effectivePrompt);
  const challengeBindingSha256 = await sha256Hex(
    JSON.stringify({
      version: '1',
      modelRequested: resolved.requestedId,
      modelServed: model.id,
      upstreamProvider: route.provider,
      upstreamOrigin,
      upstreamModelId: route.upstreamModelId,
      nonce: parsed.nonce,
      promptSha256,
    }),
  );

  let response;
  try {
    response = await invoker.invoke({
      provider: route.provider,
      upstreamModelId: route.upstreamModelId,
      messages: [
        { role: 'system', content: effectiveSystem },
        { role: 'user', content: effectivePrompt },
      ],
      maxTokens: effectiveMaxTokens,
      temperature: 0.0,
      logprobs: probeTrack === 'track-a-logprob',
      topLogprobs: probeTrack === 'track-a-logprob' ? 20 : undefined,
      ...(declaredTools.length > 0
        ? { tools: declaredTools, toolChoice: 'auto' as const }
        : {}),
      nonce: parsed.nonce,
      timeoutMs: 20_000,
      apiKey: providerApiKey,
    });
  } catch (err) {
    throw new LiveProofError(
      502,
      'upstream_error',
      err instanceof UpstreamHttpStatusError
        ? `Live proof upstream returned HTTP ${err.status}.`
        : 'Live proof upstream request failed.',
    );
  }

  const upstreamModelRequested = route.upstreamModelId;
  const upstreamModelReturned = response.modelServed?.trim() || null;
  const missingModelIdentity = upstreamModelReturned === null;
  const silentSwapDetected =
    upstreamModelReturned !== null
      ? detectSilentModelFallback(upstreamModelRequested, upstreamModelReturned)
      : false;
  const toolCallSafety = evaluateToolCallSafety(response.toolCalls, declaredTools, schemaByName);

  // Bind the nonce directly into receipt.requestSha256 so replay with a different nonce fails verification
  const [rawRequestSha256, responseSha256] = await Promise.all([
    sha256Hex(response.rawRequestBody),
    sha256Hex(response.rawResponseBody),
  ]);
  const requestSha256 = await sha256Hex(
    JSON.stringify({
      challengeBindingSha256,
      nonce: parsed.nonce,
      rawRequestSha256,
    }),
  );

  const zdrEnforced = route.privacyPolicy === 'zdr';

  const receipt = await signReceipt(
    {
      version: '1',
      receiptId,
      issuedAt: checkedAt,
      keyId: signingKeys.keyId,
      modelRequested: resolved.requestedId,
      modelServed: silentSwapDetected && upstreamModelReturned ? upstreamModelReturned : model.id,
      upstreamProvider: route.provider,
      upstreamRequestId: response.upstreamRequestId,
      proofTier: 'T1-Audited',
      quotaSource: resolveQuotaSourceForProvider(route.provider, providerApiKey, parsed.quotaSource),
      stream: false,
      requestSha256,
      responseSha256,
      promptTokens: response.promptTokens,
      completionTokens: response.completionTokens,
      ttftMs: response.ttftMs,
      latencyMs: response.latencyMs,
      // Full V3.0 signed attestation fields
      upstreamOrigin,
      upstreamModelRequested,
      ...(upstreamModelReturned ? { upstreamModelReturned } : {}),
      silentSwapDetected,
      toolCallSafety,
      zdrEnforced,
      privacyPolicy: route.privacyPolicy,
      failoverCount: 0,
      attemptedProviders: [route.provider],
    },
    signingKeys.privateKey,
  );

  // Compute Track A D_JS logprob divergence OR Track B behavioral/tool fidelity honestly
  const firstTokenLogprob = response.logprobs?.[0] ?? null;
  const logprobsAvailable = firstTokenLogprob !== null;

  let jsDivergence: number | null = null;
  let logprobDrift: number | null = null;
  let apiTailScore: number | null = null;

  if (logprobsAvailable && response.logprobs && response.logprobs.length > 0) {
    if (matchedFingerprintPrompt) {
      jsDivergence = computeSingleTokenJsDivergence(
        firstTokenLogprob,
        matchedFingerprintPrompt.expectedTokenDistribution,
      );
    }
    const meanAbsLp =
      response.logprobs.reduce((acc, entry) => acc + Math.abs(entry.logprob), 0) /
      response.logprobs.length;
    logprobDrift = Number(meanAbsLp.toFixed(4));
    const maxSurprisal = Math.max(...response.logprobs.map((entry) => -entry.logprob));
    apiTailScore = Number(maxSurprisal.toFixed(4));
  }

  const toolSafePassed =
    toolCallSafety !== 'blocked-undeclared' && toolCallSafety !== 'malformed-json';
  const trackAPassed =
    probeTrack !== 'track-a-logprob' ||
    (logprobsAvailable &&
      (jsDivergence === null ||
        profile.maxJsDivergence === null ||
        jsDivergence <= profile.maxJsDivergence));
  const toolChallengeMatched = (() => {
    if (!shouldAttachToolChallenge) return true;
    if (toolCallSafety !== 'schema-valid' || response.toolCalls.length !== 1) {
      return false;
    }
    const call = response.toolCalls[0]!;
    if (call.function.name !== LIVE_TOOL_CALL_CHALLENGE.expectedToolName) {
      return false;
    }
    try {
      const args = JSON.parse(call.function.arguments) as { nonce?: unknown; verified?: unknown };
      return args.nonce === parsed.nonce && args.verified === true;
    } catch {
      return false;
    }
  })();

  const trackBPassed =
    probeTrack !== 'track-b-behavioral' ||
    (shouldAttachToolChallenge ? toolChallengeMatched : response.text.trim() === parsed.nonce);

  const passed =
    !missingModelIdentity && !silentSwapDetected && toolSafePassed && toolChallengeMatched && trackAPassed && trackBPassed;

  const behavioralScore =
    probeTrack === 'track-b-behavioral'
      ? Number((passed ? 1 : 0).toFixed(4))
      : null;

  const rawTtl = options.env.RECEIPT_TTL_SECONDS
    ? Number.parseInt(options.env.RECEIPT_TTL_SECONDS, 10)
    : DEFAULT_V30_RECEIPT_TTL_SECONDS;
  const ttlSeconds =
    Number.isFinite(rawTtl) && rawTtl > 0 ? rawTtl : DEFAULT_V30_RECEIPT_TTL_SECONDS;

  // Persist signed receipt + append canonical receipt payload leaf (zero plaintext!) to C2SP Merkle log
  const merkle = await appendReceiptToMerkleLog({
    store,
    receipt,
    signingKeys,
    origin: options.env.TLOG_ORIGIN ?? DEFAULT_TLOG_ORIGIN,
    ttlSeconds,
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

  // The current challenge measures one outcome, not a rolling rate or log consistency.
  let history: ProbeHistoryEntry[] = [];
  let historyReadFailed = false;
  try {
    const raw = await readKvText(options.env.GATEWAY_KV, KV_VERIFIER_STATE_KEY);
    historyReadFailed = raw === undefined;
    const state = raw ? JSON.parse(raw) as VerifierStateSnapshot : null;
    const samples = state?.historyByModel?.[model.id];
    if (state?.version === 1 && Array.isArray(samples)) history = samples;
  } catch {
    historyReadFailed = true;
  }
  const recent = history.filter((sample) => {
    const age = Date.parse(checkedAt) - Date.parse(sample?.checkedAt);
    return age >= 0 && age < 7 * 86_400_000 && typeof sample.passed === 'boolean';
  });
  const average = (values: Array<number | null>) => {
    const measured = values.filter((x): x is number => typeof x === 'number' && x >= 0 && x <= 1);
    return measured.length ? measured.reduce((sum, x) => sum + x, 0) / measured.length : null;
  };
  const measurements = {
    checkedAt,
    historySamples: recent.length,
    passRate7d: average(recent.map((sample) => Number(sample.passed))),
    needleRecallScore: average(recent.map((sample) => sample.needleRecallScore)),
    toolCallF1: average(recent.map((sample) => sample.toolCallF1)),
    merkleLogConsistent: null,
    toolChallengeMatched: shouldAttachToolChallenge ? toolChallengeMatched : null,
    nonceMatched: probeTrack === 'track-b-behavioral' && !shouldAttachToolChallenge ? trackBPassed : null,
  };
  const trustScore = computeTrustScore({
    ...measurements,
    proofTier: 'T1-Audited',
    zeroSilentFallbackClean: !missingModelIdentity && !silentSwapDetected,
    stalenessMinutes: 0,
    latestProbeFailed: !passed,
    quarantined: false,
  });

  // Private challenges may produce receipts but must never become public evidence.
  if (!options.skipGlobalStatusMutation && !parsed.skipGlobalStatusMutation) {
    const challenge = {
      modelId: model.id,
      receiptId,
      issuedAt: checkedAt,
      version: merkle.merkleIndex,
      trustScore,
      evaluatedAtMs: Date.parse(checkedAt),
    };
    const accepted = await store.putModelChallengeState(challenge);
    const kv = options.env.GATEWAY_KV;
    if (accepted && kv && !historyReadFailed) {
      const snapshot = await loadModelStatusSnapshotWithMeta(kv);
      const prev = snapshot.records[model.id];
      const previousAt =
        prev?.challengeReceiptAt ??
        (prev?.verificationState === 'challenge-verified' ? prev.latestReceiptAt : null);
      if (
        !snapshot.readFailed &&
        (!previousAt || Date.parse(previousAt) <= Date.parse(checkedAt))
      ) {
        // Compaction owns rolling traffic counts and medians. A probe is not passive traffic.
        const newerReceipt = prev?.latestReceiptAt && Date.parse(prev.latestReceiptAt) > Date.parse(checkedAt);
        const updatedRecord: ModelStatusRecord = ModelStatusRecordSchema.parse({
          modelId: model.id,
          liveAvailable: true,
          verificationState: passed ? 'challenge-verified' : 'traffic-observed',
          trustScore,
          passive: prev?.passive ?? createEmptyPassiveModelMetrics(),
          hourly24h: prev?.hourly24h ?? [],
          quantization: prev?.quantization ?? null,
          latestReceiptId: newerReceipt ? prev.latestReceiptId : merkle.updatedReceipt.receiptId,
          latestReceiptAt: newerReceipt ? prev.latestReceiptAt : checkedAt,
          challengeReceiptId: merkle.updatedReceipt.receiptId,
          challengeReceiptAt: checkedAt,
          activeProvider: newerReceipt ? prev.activeProvider : route.provider,
        });

        try {
          // A second proof may have won while the KV snapshot was in flight.
          const current = await store.getModelChallengeStates(
            new Date(Date.parse(checkedAt) - 86_400_000).toISOString(),
          );
          if (
            current.some((state) => state.modelId === model.id && state.receiptId === receiptId)
          ) {
            const updatedAt =
              snapshot.updatedAtMs === undefined
                ? checkedAt
                : new Date(snapshot.updatedAtMs).toISOString();
            await publishModelStatus(
              kv,
              store,
              { ...snapshot.records, [model.id]: updatedRecord },
              new Map([[model.id, challenge]]),
              updatedAt,
              Date.parse(checkedAt),
              { current, pauses },
            );
          }
        } catch {
          // The signed receipt, checkpoint and challenge remain durable if refresh fails.
        }
      }
    }
  }

  const durationMs = Math.max(0, Date.now() - startedAtMs);

  return {
    ok: true,
    passed,
    nonce: parsed.nonce,
    challengeBindingSha256,
    checkedAt,
    durationMs,
    receipt: merkle.updatedReceipt,
    merkleCheckpoint: merkle.checkpoint,
    merkleProof: merkle.inclusionProof,
    publicJwk: signingKeys.publicJwk,
    telemetry: {
      trustScore,
      measurements,
      modelRequested: resolved.requestedId,
      modelServed: receipt.modelServed,
      upstreamProvider: route.provider,
      upstreamOrigin,
      upstreamModelId: route.upstreamModelId,
      upstreamModelRequested,
      upstreamModelReturned,
      probeTrack,
      verificationTrack: profile.verificationTrack,
      calibrationSource: profile.calibrationSource,
      proofTier: 'T1-Audited',
      latencyMs: response.latencyMs,
      ttftMs: response.ttftMs,
      tokensPerSec,
      silentSwapDetected,
      silentFallbackDetected: silentSwapDetected,
      toolCallSafety,
      logprobsAvailable,
      jsDivergence,
      logprobDrift,
      topTokenLogprob: firstTokenLogprob ? Number(firstTokenLogprob.logprob.toFixed(4)) : null,
      apiTailScore,
      behavioralScore,
      responsePreview: response.text.slice(0, 500),
    },
  };
}

/** Canonical V3.0 export alias for `executeLiveProof`. */
export const runLiveProof = executeLiveProof;
