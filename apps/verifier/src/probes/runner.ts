// SPDX-License-Identifier: AGPL-3.0-only
import {
  computeTrustScore,
  generateReceiptId,
  ProbeResultSchema,
  PROVIDER_METADATA,
  resolveModelOrAlias,
  sha256Hex,
  signReceipt,
  type ProbeResult,
  type ProbeTrack,
  type ProofTier,
  type ToolCallSafety,
  type TrustScoreBreakdown,
  type UpstreamProviderId,
  type UpstreamRoute,
  type WiresealModel,
} from '@wireseal/shared';
import { resolveSigningKeyMaterial, type VerifierSigningKeyMaterial } from '../lib/crypto-keys.js';
import {
  createUpstreamInvoker,
  getCallerProviderApiKey,
  isProviderConfigured,
  resolveQuotaSourceForProvider,
} from '../lib/upstream-client.js';
import type {
  BehavioralProbeOutcome,
  CallerProviderKeys,
  LogprobProbeOutcome,
  ModelProbeExecution,
  ProbeHistoryEntry,
  ToolVerifierOutcome,
  UpstreamCompletionResponse,
  UpstreamInvoker,
  VerifierEnv,
} from '../types.js';
import { detectSilentModelFallback } from './baselines.js';
import { runBehavioralProbe, runNeedleRecallProbe } from './behavioral-probe.js';
import { runLogprobTracker } from './logprob-tracker.js';
import { runToolVerifier } from './tool-verifier.js';

export interface SelectRouteOptions {
  readonly upstreamOverride?: UpstreamProviderId;
  readonly providerKeys?: CallerProviderKeys;
  /** When true, only considers routes whose provider has a caller-supplied key in `providerKeys`. */
  readonly requireConfigured?: boolean;
}

export interface RunModelProbeOptions {
  readonly modelId: string;
  readonly env: VerifierEnv;
  readonly upstreamOverride?: UpstreamProviderId;
  readonly routeOverride?: UpstreamRoute;
  readonly providerKeys?: CallerProviderKeys;
  readonly invoker?: UpstreamInvoker;
  readonly signingKeys?: VerifierSigningKeyMaterial;
  readonly includeToolProbe?: boolean;
  readonly includeNeedleProbe?: boolean;
  readonly maxLogprobProbes?: number;
  readonly needleHaystackChars?: number;
  readonly rotationSeed?: number;
  readonly checkedAt?: string;
}

/**
 * Selects the best executable route for a Wireseal model according to Zero-KYC priority
 * (1-Click OpenRouter :free first) and caller-provided credential availability.
 */
export function selectProbeRoute(
  model: WiresealModel,
  options: SelectRouteOptions = {},
): UpstreamRoute | null {
  const sortedRoutes = [...model.routes].sort((a, b) => a.priority - b.priority);

  const isRouteAllowed = (route: UpstreamRoute): boolean => {
    if (options.requireConfigured && !isProviderConfigured(options.providerKeys, route.provider)) {
      return false;
    }
    return true;
  };

  if (options.upstreamOverride) {
    const exact = sortedRoutes.find(
      (r) => r.provider === options.upstreamOverride && isRouteAllowed(r),
    );
    return exact ?? null;
  }

  // Prefer 1-Click OpenRouter :free Zero-KYC routes first
  const zeroKycRoute = sortedRoutes.find((r) => r.zeroKyc && isRouteAllowed(r));
  if (zeroKycRoute) {
    return zeroKycRoute;
  }

  return sortedRoutes.find(isRouteAllowed) ?? null;
}

/**
 * Dynamically selects Track A (Logprob Tracking + API-TAIL) vs Track B (LLMmap +
 * Stability Gap + Needle Recall) from @wireseal/shared route capability metadata.
 * In the V4.1 46-LLM roster across 37 LLM providers, logprob-capable routes (OpenRouter
 * Track-A models and ModelScope DeepSeek V4.1 Flash) run Track A; all other routes run
 * Track B behavioral + stability probes.
 */
export function resolveAdaptiveProbeTrack(
  model: WiresealModel,
  route: UpstreamRoute,
): ProbeTrack {
  if (!route.supportsLogprobs || route.probeTrack === 'track-b-behavioral') {
    return 'track-b-behavioral';
  }
  if (model.supportsLogprobs && route.supportsLogprobs) {
    return 'track-a-logprob';
  }
  return 'track-b-behavioral';
}

function generateProbeId(): string {
  const bytes = new Uint8Array(new ArrayBuffer(12));
  crypto.getRandomValues(bytes);
  let hex = '';
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i]!.toString(16).padStart(2, '0');
  }
  return `prb_${hex}`;
}

/**
 * Computes the deterministic Trust Score (0-100, honestly capped at 85/100 in T1
 * and <= 49 on failure/staleness/quarantine) using @wireseal/shared's canonical formula.
 */
export function computeProbeTrustScore(params: {
  readonly proofTier?: ProofTier;
  readonly history: readonly ProbeHistoryEntry[];
  readonly latestPassed: boolean;
  readonly latestToolCallF1: number | null;
  readonly latestNeedleRecallScore: number | null;
  readonly silentFallbackDetected: boolean;
  readonly stalenessMinutes: number;
  readonly merkleLogConsistent: boolean;
  readonly quarantined: boolean;
}): TrustScoreBreakdown {
  const nowMs = Date.now();
  const sevenDaysMs = 7 * 24 * 60 * 60 * 1000;
  const recent7d = params.history.filter(
    (entry) => nowMs - Date.parse(entry.checkedAt) <= sevenDaysMs,
  );

  const passRate7d =
    recent7d.length > 0
      ? recent7d.filter((h) => h.passed).length / recent7d.length
      : params.latestPassed
        ? 1
        : 0;

  const recentToolF1s = recent7d
    .map((h) => h.toolCallF1)
    .filter((v): v is number => v !== null && Number.isFinite(v));
  const toolCallF1 =
    params.latestToolCallF1 ??
    (recentToolF1s.length > 0
      ? recentToolF1s.reduce((a, b) => a + b, 0) / recentToolF1s.length
      : params.latestPassed
        ? 0.9
        : 0);

  const recentNeedles = recent7d
    .map((h) => h.needleRecallScore)
    .filter((v): v is number => v !== null && Number.isFinite(v));
  const needleRecallScore =
    params.latestNeedleRecallScore ??
    (recentNeedles.length > 0
      ? recentNeedles.reduce((a, b) => a + b, 0) / recentNeedles.length
      : params.latestPassed
        ? 1
        : 0);

  const zeroSilentFallbackClean =
    !params.silentFallbackDetected && recent7d.every((h) => !h.silentFallbackDetected);

  return computeTrustScore({
    proofTier: params.proofTier ?? 'T1-Audited',
    passRate7d,
    toolCallF1,
    needleRecallScore,
    zeroSilentFallbackClean,
    stalenessMinutes: params.stalenessMinutes,
    merkleLogConsistent: params.merkleLogConsistent,
    latestProbeFailed: !params.latestPassed,
    quarantined: params.quarantined,
  });
}

function estimateTokensPerSec(response: UpstreamCompletionResponse | null): number | null {
  if (!response || response.latencyMs <= 0) return null;
  const tokens =
    response.completionTokens ??
    (response.text.trim().length > 0 ? Math.max(1, Math.ceil(response.text.length / 4)) : null);
  if (tokens === null || tokens <= 0) return null;
  return Number(((tokens / response.latencyMs) * 1000).toFixed(2));
}

/**
 * Executes a full provider-adaptive authenticity probe cycle for one model+route:
 * - Dynamically selects Track A (LT + API-TAIL) or Track B (LLMmap + Stability Gap + Needle)
 * - Runs universal K2VV tool-calling JSON Schema F1 verifier
 * - Checks for silent model fallback
 * - Signs an Ed25519 receipt over SHA-256 request/response digests (ZERO plaintext stored)
 */
export async function runModelProbe(
  options: RunModelProbeOptions,
): Promise<ModelProbeExecution> {
  const resolved = resolveModelOrAlias(options.modelId);
  if (!resolved) {
    throw new Error(`Unknown Wireseal model or alias: "${options.modelId}"`);
  }
  const { model } = resolved;

  const route =
    options.routeOverride ??
    selectProbeRoute(model, {
      upstreamOverride: options.upstreamOverride,
      providerKeys: options.providerKeys,
      requireConfigured: !options.invoker,
    });
  if (!route) {
    throw new Error(
      `No eligible Zero-KYC upstream route available for model "${model.id}"${
        options.upstreamOverride ? ` with provider override "${options.upstreamOverride}"` : ''
      }`,
    );
  }

  const probeTrack = resolveAdaptiveProbeTrack(model, route);
  const invoker =
    options.invoker ?? createUpstreamInvoker(options.env, undefined, options.providerKeys);
  const signingKeys = options.signingKeys ?? (await resolveSigningKeyMaterial(options.env));
  const checkedAt = options.checkedAt ?? new Date().toISOString();
  const probeId = generateProbeId();
  const receiptId = generateReceiptId();

  let logprobOutcome: LogprobProbeOutcome | null = null;
  let behavioralOutcome: BehavioralProbeOutcome | null = null;
  let toolOutcome: ToolVerifierOutcome | null = null;
  let needleRecallScore: number | null = null;
  let totalLatencyMs = 0;
  let representativeResponse: UpstreamCompletionResponse | null = null;
  let silentFallbackDetected = false;
  const failureReasons: string[] = [];

  try {
    if (probeTrack === 'track-a-logprob') {
      logprobOutcome = await runLogprobTracker({
        provider: route.provider,
        upstreamModelId: route.upstreamModelId,
        modelFamily: model.family,
        invoker,
        maxProbes: options.maxLogprobProbes,
      });
      totalLatencyMs += logprobOutcome.totalLatencyMs;
      representativeResponse = logprobOutcome.lastResponse;
      if (representativeResponse) {
        silentFallbackDetected =
          silentFallbackDetected ||
          detectSilentModelFallback(route.upstreamModelId, representativeResponse.modelServed);
      }
      if (!logprobOutcome.passed && logprobOutcome.failureReason) {
        failureReasons.push(logprobOutcome.failureReason);
      }

      if (options.includeNeedleProbe) {
        const needle = await runNeedleRecallProbe({
          provider: route.provider,
          upstreamModelId: route.upstreamModelId,
          invoker,
          haystackChars: options.needleHaystackChars,
        });
        totalLatencyMs += needle.latencyMs;
        needleRecallScore = needle.score;
        silentFallbackDetected =
          silentFallbackDetected ||
          detectSilentModelFallback(route.upstreamModelId, needle.response.modelServed);
        if (!needle.passed) {
          failureReasons.push('Track A long-context needle recall failed (silent context truncation)');
        }
      }
    } else {
      behavioralOutcome = await runBehavioralProbe({
        provider: route.provider,
        upstreamModelId: route.upstreamModelId,
        invoker,
        rotationSeed: options.rotationSeed,
        includeNeedleProbe: options.includeNeedleProbe ?? true,
        needleHaystackChars: options.needleHaystackChars,
      });
      totalLatencyMs += behavioralOutcome.totalLatencyMs;
      representativeResponse = behavioralOutcome.lastResponse;
      needleRecallScore = behavioralOutcome.needleRecallScore;
      if (representativeResponse) {
        silentFallbackDetected =
          silentFallbackDetected ||
          detectSilentModelFallback(route.upstreamModelId, representativeResponse.modelServed);
      }
      if (!behavioralOutcome.passed && behavioralOutcome.failureReason) {
        failureReasons.push(behavioralOutcome.failureReason);
      }
    }

    const shouldRunTools = (options.includeToolProbe ?? true) && model.supportsTools;
    if (shouldRunTools) {
      toolOutcome = await runToolVerifier({
        provider: route.provider,
        upstreamModelId: route.upstreamModelId,
        invoker,
      });
      totalLatencyMs += toolOutcome.totalLatencyMs;
      if (!toolOutcome.passed && toolOutcome.failureReason) {
        failureReasons.push(toolOutcome.failureReason);
      }
    }

    if (silentFallbackDetected) {
      failureReasons.push(
        `Silent upstream model substitution detected (requested "${route.upstreamModelId}", served "${representativeResponse?.modelServed ?? 'unknown'}")`,
      );
    }
  } catch (err) {
    failureReasons.push(
      `Upstream probe execution error: ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  const passed = failureReasons.length === 0;
  const failureReason = passed ? null : failureReasons.join(' | ');

  // Hash canonical request & probe-verdict/response digests — NEVER store plaintext prompts/outputs in receipt!
  const requestDigestSource =
    representativeResponse?.rawRequestBody ??
    JSON.stringify({
      probeId,
      modelId: model.id,
      upstreamProvider: route.provider,
      upstreamModelId: route.upstreamModelId,
      probeTrack,
      checkedAt,
    });
  const rawUpstreamResponseSha256 = representativeResponse
    ? await sha256Hex(representativeResponse.rawResponseBody)
    : null;
  const responseDigestSource = JSON.stringify({
    probeId,
    probeTrack,
    passed,
    logprobDrift: logprobOutcome?.meanLogprobDrift ?? null,
    behavioralScore: behavioralOutcome?.behavioralScore ?? null,
    toolCallF1: toolOutcome?.toolCallF1 ?? null,
    needleRecallScore,
    silentFallbackDetected,
    failureReason,
    rawUpstreamResponseSha256,
    checkedAt,
  });

  const [requestSha256, responseSha256] = await Promise.all([
    sha256Hex(requestDigestSource),
    sha256Hex(responseDigestSource),
  ]);

  const upstreamOrigin = new URL(PROVIDER_METADATA[route.provider].inferenceBaseUrl).origin;
  const upstreamModelReturned = representativeResponse?.modelServed?.trim() || route.upstreamModelId;
  const toolCallSafety: ToolCallSafety = toolOutcome
    ? toolOutcome.brokenParserDetected
      ? 'malformed-json'
      : toolOutcome.passed
        ? 'schema-valid'
        : 'malformed-json'
    : 'no-tools';

  const receipt = await signReceipt(
    {
      version: '1',
      receiptId,
      issuedAt: checkedAt,
      keyId: signingKeys.keyId,
      modelRequested: model.id,
      modelServed: silentFallbackDetected
        ? upstreamModelReturned
        : model.id,
      upstreamProvider: route.provider,
      upstreamRequestId: representativeResponse?.upstreamRequestId ?? null,
      proofTier: 'T1-Audited',
      quotaSource: resolveQuotaSourceForProvider(
        route.provider,
        getCallerProviderApiKey(options.providerKeys, route.provider) ?? undefined,
      ),
      stream: false,
      requestSha256,
      responseSha256,
      promptTokens: representativeResponse?.promptTokens ?? null,
      completionTokens: representativeResponse?.completionTokens ?? null,
      ttftMs: representativeResponse?.ttftMs ?? null,
      latencyMs: totalLatencyMs,
      upstreamOrigin,
      upstreamModelRequested: route.upstreamModelId,
      upstreamModelReturned,
      silentSwapDetected: silentFallbackDetected,
      toolCallSafety,
      zdrEnforced: route.privacyPolicy === 'zdr',
      privacyPolicy: route.privacyPolicy,
      failoverCount: 0,
      attemptedProviders: [route.provider],
    },
    signingKeys.privateKey,
  );

  const probeResult: ProbeResult = ProbeResultSchema.parse({
    probeId,
    modelId: model.id,
    upstreamProvider: route.provider,
    probeTrack,
    passed,
    checkedAt,
    latencyMs: totalLatencyMs,
    logprobDrift: logprobOutcome?.meanLogprobDrift ?? null,
    behavioralScore: behavioralOutcome?.behavioralScore ?? null,
    toolCallF1: toolOutcome?.toolCallF1 ?? null,
    needleRecallScore,
    silentFallbackDetected,
    receiptId,
    merkleIndex: null,
    failureReason,
  });

  return {
    probeResult,
    receipt,
    modelId: model.id,
    upstreamProvider: route.provider,
    upstreamModelId: route.upstreamModelId,
    probeTrack,
    logprobOutcome,
    behavioralOutcome,
    toolOutcome,
    needleRecallScore,
    silentFallbackDetected,
    ttftMs: representativeResponse?.ttftMs ?? null,
    tokensPerSec: estimateTokensPerSec(representativeResponse),
    latencyMs: totalLatencyMs,
  };
}
