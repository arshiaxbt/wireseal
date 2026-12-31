// SPDX-License-Identifier: AGPL-3.0-only
import {
  ALL_MODELS,
  computeTrustScore,
  fetchBoundedText,
  generateReceiptId,
  KV_PROVIDER_MANUAL_PAUSES_KEY,
  LIVE_PROBE_PAUSED_MESSAGE,
  readBoundedText,
  ProbeResultSchema,
  PROVIDER_METADATA,
  resolveModelOrAlias,
  sha256Hex,
  signReceipt,
  ZERO_SIGNUP_CLOUD_PROVIDER_SET,
  type ModelHealthSnapshotV1,
  type ProbeResult,
  type ProbeTrack,
  type ProofTier,
  type ToolCallSafety,
  type TrustScoreBreakdown,
  type UpstreamProviderId,
  type UpstreamRoute,
  type WiresealModel,
} from '@wireseal/shared';
import {
  isCatalogLiveV2Fresh,
  KV_CATALOG_LIVE_KEY,
  KV_PROVIDER_OUTAGES_KEY,
  parseActiveProviderOutagesV1,
  parseCatalogLiveV2,
  tryParseProviderOutagesV1,
} from '../cron/compactor.js';
import { readKvText, withinKvDeadline } from '../lib/kv-deadline.js';
import { resolveSigningKeyMaterial, type VerifierSigningKeyMaterial } from '../lib/crypto-keys.js';
import {
  createUpstreamInvoker,
  getCallerProviderApiKey,
  isProviderConfigured,
  resolveQuotaSourceForProvider,
  UpstreamHttpStatusError,
  type FetchLike,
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
import {
  KV_MODELS_HEALTH_KEY,
  KV_MODELS_HEALTH_TTL_SECONDS,
  KV_OBSERVATORY_TELEMETRY_KEY,
  makeRouteKey,
  parseModelsHealthSnapshot,
  parsePassiveTelemetryObservations,
  reconcileModelHealthSnapshot,
  type RouteProbeOutcome,
} from './health-state.js';
import { runLogprobTracker } from './logprob-tracker.js';
import { runToolVerifier } from './tool-verifier.js';

// Check operator pauses once per batch. Automatic outages still need recovery
// probes, and scheduled pauses should leave measured health unchanged.
export async function readManualProviderPauses(
  env: VerifierEnv,
  nowMs = Date.now(),
): Promise<ReadonlySet<UpstreamProviderId> | null> {
  const raw = await readKvText(env.GATEWAY_KV, KV_PROVIDER_MANUAL_PAUSES_KEY);
  return raw === undefined ? null : tryParseProviderOutagesV1(raw, nowMs);
}

export interface SelectRouteOptions {
  readonly upstreamOverride?: UpstreamProviderId;
  readonly zdrOnly?: boolean;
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
    if (options.zdrOnly && route.privacyPolicy !== 'zdr') return false;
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
  readonly merkleLogConsistent: boolean | null;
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
      : null;

  const recentToolF1s = recent7d
    .map((h) => h.toolCallF1)
    .filter((v): v is number => v !== null && Number.isFinite(v));
  const toolCallF1 =
    params.latestToolCallF1 ??
    (recentToolF1s.length > 0
      ? recentToolF1s.reduce((a, b) => a + b, 0) / recentToolF1s.length
      : null);

  const recentNeedles = recent7d
    .map((h) => h.needleRecallScore)
    .filter((v): v is number => v !== null && Number.isFinite(v));
  const needleRecallScore =
    params.latestNeedleRecallScore ??
    (recentNeedles.length > 0
      ? recentNeedles.reduce((a, b) => a + b, 0) / recentNeedles.length
      : null);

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
  const zdrOnly = resolved.modifiers?.zdr === true;

  const route =
    options.routeOverride ??
    selectProbeRoute(model, {
      zdrOnly,
      upstreamOverride: options.upstreamOverride,
      providerKeys: options.providerKeys,
      requireConfigured: !options.invoker,
    });
  if (zdrOnly && route?.privacyPolicy !== 'zdr') {
    throw new Error('No eligible ZDR route for this probe.');
  }
  if (!route) {
    throw new Error(
      `No eligible Zero-KYC upstream route available for model "${model.id}"${
        options.upstreamOverride ? ` with provider override "${options.upstreamOverride}"` : ''
      }`,
    );
  }

  const pauses = await readManualProviderPauses(options.env);
  if (!pauses || pauses.has(route.provider)) throw new Error(LIVE_PROBE_PAUSED_MESSAGE);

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
        const servedModel = representativeResponse.modelServed?.trim() || null;
        if (!servedModel) {
          failureReasons.push('missing_model_identity: upstream omitted model identity');
        } else {
          silentFallbackDetected =
            silentFallbackDetected || detectSilentModelFallback(route.upstreamModelId, servedModel);
        }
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
        const needleServedModel = needle.response.modelServed?.trim() || null;
        if (!needleServedModel) {
          failureReasons.push('missing_model_identity: upstream omitted model identity in needle probe');
        } else {
          silentFallbackDetected =
            silentFallbackDetected ||
            detectSilentModelFallback(route.upstreamModelId, needleServedModel);
        }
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
        const servedModel = representativeResponse.modelServed?.trim() || null;
        if (!servedModel) {
          failureReasons.push('missing_model_identity: upstream omitted model identity');
        } else {
          silentFallbackDetected =
            silentFallbackDetected || detectSilentModelFallback(route.upstreamModelId, servedModel);
        }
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
      classifyProbeError(err).errorMessage,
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
  const upstreamModelReturned = representativeResponse?.modelServed?.trim() || null;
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
      modelServed:
        silentFallbackDetected && upstreamModelReturned ? upstreamModelReturned : model.id,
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
      ...(upstreamModelReturned ? { upstreamModelReturned } : {}),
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

export const DEFAULT_ACTIVE_PROBE_CAP = 8;
export const ACTIVE_PROBE_TIMEOUT_MS = 6_000;
export const MAX_AIHORDE_PROBES_PER_TICK = 1;
export const MAX_PROBE_CHECK_AGE_MS = 6 * 60 * 60 * 1000; // 6h overdue promotion ceiling
const ACTIVE_PROBE_CONCURRENCY = 4;
const AIHORDE_POLL_DELAY_MS = 500;

const MINIMAL_TOOLCALL_PROBE_TOOLS = [
  {
    type: 'function' as const,
    function: {
      name: 'wireseal_probe_ping',
      description: 'Health check no-op tool.',
      parameters: {
        type: 'object',
        properties: { ok: { type: 'boolean' } },
        required: ['ok'],
      },
    },
  },
];

export interface ActiveZeroSignupProbeTarget {
  readonly model: WiresealModel;
  readonly route: UpstreamRoute;
  readonly routeKey: string;
}

/**
 * Enumerates all keyless zero-signup remote cloud routes (`aihorde`, `blockrun`, `kilo-gateway`)
 * across the catalog. Enforces Zero-Operator-AI-Spend: never includes OAuth or operator-paid routes.
 */
export function buildZeroSignupProbeTargets(
  models: readonly WiresealModel[] = ALL_MODELS,
): ActiveZeroSignupProbeTarget[] {
  const targets: ActiveZeroSignupProbeTarget[] = [];
  for (const model of models) {
    const sortedRoutes = [...model.routes].sort((a, b) => a.priority - b.priority);
    for (const route of sortedRoutes) {
      if (!ZERO_SIGNUP_CLOUD_PROVIDER_SET.has(route.provider)) {
        continue;
      }
      targets.push({
        model,
        route,
        routeKey: makeRouteKey(route.provider, route.upstreamModelId),
      });
    }
  }
  return targets;
}

/**
 * Selects a bounded rotating batch (`<= 8` completions per 15m tick, `<= 1` AI Horde probe)
 * prioritizing unchecked routes first, then degraded/pruned routes needing recovery checks,
 * then least-recently-checked healthy routes.
 */
export function selectRotatingProbeBatch(options: {
  readonly targets: readonly ActiveZeroSignupProbeTarget[];
  readonly previousSnapshot: ModelHealthSnapshotV1 | null;
  readonly maxProbes?: number;
  readonly maxAiHordeProbes?: number;
  readonly nowMs?: number;
}): ActiveZeroSignupProbeTarget[] {
  const cap = Math.max(0, Math.min(DEFAULT_ACTIVE_PROBE_CAP, Math.floor(options.maxProbes ?? DEFAULT_ACTIVE_PROBE_CAP)));
  const maxAiHorde = Math.max(0, Math.min(MAX_AIHORDE_PROBES_PER_TICK, options.maxAiHordeProbes ?? MAX_AIHORDE_PROBES_PER_TICK));
  if (cap === 0 || options.targets.length === 0) {
    return [];
  }

  const nowMs = options.nowMs ?? Date.now();
  const ranked = options.targets.map((target, index) => {
    const prev = options.previousSnapshot?.models[target.model.id]?.routes[target.routeKey];
    let priorityBucket = 0; // 0 = never checked or overdue
    let lastCheckedMs = 0;
    if (prev) {
      const parsedMs = Date.parse(prev.lastCheckedAt);
      lastCheckedMs = Number.isFinite(parsedMs) ? parsedMs : 0;
      const isOverdue = nowMs - lastCheckedMs >= MAX_PROBE_CHECK_AGE_MS;
      priorityBucket = isOverdue ? 0 : prev.state === 'healthy' ? 2 : 1; // 1 = pruned/degraded, 2 = healthy
    }
    return { target, index, priorityBucket, lastCheckedMs };
  });

  ranked.sort((a, b) => {
    if (a.priorityBucket !== b.priorityBucket) {
      return a.priorityBucket - b.priorityBucket;
    }
    if (a.lastCheckedMs !== b.lastCheckedMs) {
      return a.lastCheckedMs - b.lastCheckedMs;
    }
    return a.index - b.index;
  });

  const selected: ActiveZeroSignupProbeTarget[] = [];
  let aiHordeCount = 0;
  for (const item of ranked) {
    if (selected.length >= cap) break;
    if (item.target.route.provider === 'aihorde') {
      if (aiHordeCount >= maxAiHorde) continue;
      aiHordeCount++;
    }
    selected.push(item.target);
  }
  return selected;
}

function classifyProbeError(err: unknown): {
  readonly errorCode: string;
  readonly errorMessage: string;
  readonly immediatePrune: boolean;
} {
  const message = err instanceof Error ? err.message : String(err);
  let status: number | null = err instanceof UpstreamHttpStatusError ? err.status : null;
  if (status === null) {
    const match = message.match(/\bHTTP\s+(\d{3})\b/i);
    if (match?.[1]) {
      status = Number.parseInt(match[1], 10);
    }
  }

  if (status !== null && Number.isInteger(status) && status >= 100 && status <= 599) {
    return {
      errorCode: `upstream_${status}`,
      errorMessage: `Upstream returned HTTP ${status}.`,
      immediatePrune: status === 402 || status === 503 || status === 410,
    };
  }
  if ((err instanceof Error && (err.name === 'AbortError' || err.name === 'TimeoutError')) ||
      /abort|timed?\s*out/i.test(message)) {
    return { errorCode: 'timeout', errorMessage: 'Upstream probe timed out.', immediatePrune: false };
  }
  return { errorCode: 'upstream_error', errorMessage: 'Upstream probe failed.', immediatePrune: false };
}

function wrapFetchForZeroSignupProbe(
  baseFetch: FetchLike,
  provider: UpstreamProviderId,
  options: {
    readonly tryConsumeAiHordePoll: () => boolean;
    readonly pollDelayMs: number;
    readonly timeoutMs: number;
  },
): FetchLike {
  if (provider !== 'aihorde') {
    return baseFetch;
  }

  return async (input, init) => {
    const res = await baseFetch(input, init);
    if (res.status !== 202 || init?.signal?.aborted) {
      return res;
    }

    // AI Horde async poll capped to strictly 1 poll per tick!
    if (!options.tryConsumeAiHordePoll()) {
      return res;
    }
    const { rawResponseBody: raw202 } = await readBoundedText(res, {
      maxBytes: 64 * 1024, signal: init?.signal ?? undefined,
    });
    let pollUrl: string | null = null;
    const location = res.headers.get('location')?.trim();
    if (location) {
      try {
        const resolved = new URL(location, typeof input === 'string' ? input : input.toString());
        if (resolved.origin === 'https://oai.aihorde.net') {
          pollUrl = resolved.toString();
        }
      } catch {
        pollUrl = null;
      }
    }
    if (!pollUrl && raw202) {
      try {
        const parsed = JSON.parse(raw202) as Record<string, unknown>;
        const candidate =
          typeof parsed.status_url === 'string'
            ? parsed.status_url
            : typeof parsed.id === 'string' && parsed.id.trim().length > 0
              ? `https://oai.aihorde.net/v1/chat/completions/${encodeURIComponent(parsed.id.trim())}`
              : null;
        if (candidate) {
          const resolved = new URL(candidate, typeof input === 'string' ? input : input.toString());
          if (resolved.origin === 'https://oai.aihorde.net') {
            pollUrl = resolved.toString();
          }
        }
      } catch {
        pollUrl = null;
      }
    }

    if (!pollUrl) {
      return new Response(raw202 || '{"error":"AI Horde async 202 without poll URL"}', {
        status: 202,
        headers: { 'content-type': 'application/json' },
      });
    }

    const signal = init?.signal ?? AbortSignal.timeout(options.timeoutMs);
    signal.throwIfAborted();
    if (options.pollDelayMs > 0) {
      await new Promise<void>((resolve, reject) => {
        const cancel = () => {
          clearTimeout(timer);
          reject(signal.reason);
        };
        const timer = setTimeout(() => {
          signal.removeEventListener('abort', cancel);
          resolve();
        }, options.pollDelayMs);
        signal.addEventListener('abort', cancel, { once: true });
      });
      signal.throwIfAborted();
    }

    const pollRes = await baseFetch(pollUrl, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        'Client-Agent': 'wireseal:1.0:https://wireseal.dev',
      },
      redirect: 'manual',
      signal,
    });
    if (pollRes.status >= 300 && pollRes.status < 400) {
      void pollRes.body?.cancel().catch(() => {});
      return new Response('{"error":"AI Horde poll redirect blocked"}', {
        status: 502,
        headers: { 'content-type': 'application/json' },
      });
    }
    return pollRes;
  };
}

export interface ExecuteZeroSignupProbeOptions {
  readonly target: ActiveZeroSignupProbeTarget;
  readonly env: VerifierEnv;
  readonly fetchFn?: FetchLike;
  readonly invoker?: UpstreamInvoker;
  readonly timeoutMs?: number;
  readonly nowMs?: number;
  readonly tryConsumeAiHordePoll?: () => boolean;
  readonly aiHordePollDelayMs?: number;
  /** Override lightweight AI Horde worker-status probe (defaults to true in production). */
  readonly useAiHordeStatusProbe?: boolean;
}

const AIHORDE_STATUS_MODELS_URL = 'https://aihorde.net/api/v2/status/models?type=text';

async function executeAiHordeAvailabilityProbe(options: {
  readonly target: ActiveZeroSignupProbeTarget;
  readonly baseFetch: FetchLike;
  readonly timeoutMs: number;
  readonly checkedAt: string;
}): Promise<RouteProbeOutcome> {
  const { target, baseFetch, timeoutMs, checkedAt } = options;
  const startedAt = Date.now();
  try {
    const { response: res, latencyMs, rawResponseBody } = await fetchBoundedText(baseFetch, AIHORDE_STATUS_MODELS_URL, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        'Client-Agent': 'wireseal:1.0:https://wireseal.dev',
      },
    }, { timeoutMs, maxBytes: 2 * 1024 * 1024 });
    if (res.status >= 300 && res.status < 400) {
      return {
        modelId: target.model.id,
        routeKey: target.routeKey,
        passed: false,
        checkedAt,
        checkSource: 'synthetic-zero-signup',
        errorCode: 'upstream_redirect_blocked',
        errorMessage: `AI Horde status probe redirect blocked (HTTP ${res.status})`,
        latencyMs,
      };
    }
    if (!res.ok) {
      return {
        modelId: target.model.id,
        routeKey: target.routeKey,
        passed: false,
        checkedAt,
        checkSource: 'synthetic-zero-signup',
        errorCode: `upstream_${res.status}`,
        errorMessage: `AI Horde status endpoint returned HTTP ${res.status}`,
        latencyMs,
      };
    }
    let rows: unknown;
    try {
      rows = JSON.parse(rawResponseBody);
    } catch {
      rows = null;
    }
    if (!Array.isArray(rows)) {
      return {
        modelId: target.model.id,
        routeKey: target.routeKey,
        passed: false,
        checkedAt,
        checkSource: 'synthetic-zero-signup',
        errorCode: 'invalid_status_payload',
        errorMessage: 'AI Horde status endpoint did not return a JSON array',
        latencyMs,
      };
    }
    const expectedLower = target.route.upstreamModelId.trim().toLowerCase();
    const matched = rows.find((row) => {
      if (!row || typeof row !== 'object') return false;
      const name = (row as { name?: unknown }).name;
      return typeof name === 'string' && name.trim().toLowerCase() === expectedLower;
    }) as { count?: unknown; eta?: unknown } | undefined;
    const workerCount = typeof matched?.count === 'number' ? matched.count : 0;
    if (!matched || workerCount < 1) {
      return {
        modelId: target.model.id,
        routeKey: target.routeKey,
        passed: false,
        checkedAt,
        checkSource: 'synthetic-zero-signup',
        errorCode: 'no_active_workers',
        errorMessage: `AI Horde currently has 0 active workers serving "${target.route.upstreamModelId}"`,
        latencyMs,
      };
    }
    return {
      modelId: target.model.id,
      routeKey: target.routeKey,
      passed: true,
      checkedAt,
      checkSource: 'synthetic-zero-signup',
      latencyMs,
    };
  } catch (err) {
    const classified = classifyProbeError(err);
    return {
      modelId: target.model.id,
      routeKey: target.routeKey,
      passed: false,
      checkedAt,
      checkSource: 'synthetic-zero-signup',
      errorCode: classified.errorCode,
      errorMessage: classified.errorMessage,
      latencyMs: Math.max(0, Date.now() - startedAt),
    };
  }
}

/**
 * Executes a single `$0.00`-compliant keyless zero-signup E2E completion probe
 * (`max_tokens: 16`, or `64` for reasoning models so encrypted/internal thinking does
 * not truncate `content` to `""`) — or a lightweight worker-availability check for
 * `aihorde` crowd queues whose ETAs routinely exceed the 6s completion timeout.
 */
export async function executeZeroSignupE2EProbe(
  options: ExecuteZeroSignupProbeOptions,
): Promise<RouteProbeOutcome> {
  const { target } = options;
  if (!ZERO_SIGNUP_CLOUD_PROVIDER_SET.has(target.route.provider)) {
    throw new Error(
      `Zero-Operator-AI-Spend violation: active background probe refused non-zero-signup provider "${target.route.provider}"`,
    );
  }

  const nowMs = options.nowMs ?? Date.now();
  const checkedAt = new Date(nowMs).toISOString();
  const timeoutMs = Math.max(500, Math.min(ACTIVE_PROBE_TIMEOUT_MS, options.timeoutMs ?? ACTIVE_PROBE_TIMEOUT_MS));
  const baseFetch: FetchLike =
    options.fetchFn ?? ((input, init) => globalThis.fetch(input, init));

  // Avoid permanently pruning AI Horde crowd-queue models (typical queue ETA 12s–360s)
  // via an impossible 6s completion timeout in production.
  const useStatusProbe =
    target.route.provider === 'aihorde' &&
    (options.useAiHordeStatusProbe ?? (!options.fetchFn && !options.invoker));
  if (useStatusProbe) {
    return executeAiHordeAvailabilityProbe({
      target,
      baseFetch,
      timeoutMs,
      checkedAt,
    });
  }

  const defaultSecret =
    PROVIDER_METADATA[target.route.provider].zeroSignupDefaultSecret ?? 'keyless';
  const providerKeys: CallerProviderKeys = { [target.route.provider]: defaultSecret };

  const wrappedFetch = wrapFetchForZeroSignupProbe(baseFetch, target.route.provider, {
    tryConsumeAiHordePoll: options.tryConsumeAiHordePoll ?? (() => true),
    pollDelayMs: options.aiHordePollDelayMs ?? AIHORDE_POLL_DELAY_MS,
    timeoutMs,
  });

  const invoker =
    options.invoker ?? createUpstreamInvoker(options.env, wrappedFetch, providerKeys);

  const startedAt = Date.now();
  try {
    const requiresTools = target.model.id === 'scaledown/toolcall:free';
    const response = await invoker.invoke({
      provider: target.route.provider,
      upstreamModelId: target.route.upstreamModelId,
      messages: [
        {
          role: 'user',
          content: requiresTools
            ? 'Call wireseal_probe_ping with {"ok": true}.'
            : 'Reply with the single word ok.',
        },
      ],
      ...(requiresTools
        ? { tools: MINIMAL_TOOLCALL_PROBE_TOOLS, toolChoice: 'auto' as const }
        : {}),
      maxTokens: target.model.category === 'reasoning' ? 64 : 16,
      temperature: 0,
      timeoutMs,
      apiKey: defaultSecret,
    });

    if (requiresTools) {
      const call = response.toolCalls[0];
      let ok = false;
      if (response.toolCalls.length === 1 && call?.function.name === 'wireseal_probe_ping') {
        try {
          ok = JSON.parse(call.function.arguments)?.ok === true;
        } catch {
          // A malformed argument payload fails the probe.
        }
      }
      if (!ok) {
        return {
          modelId: target.model.id, routeKey: target.routeKey, passed: false, checkedAt,
          checkSource: 'synthetic-zero-signup', errorCode: 'invalid_tool_call',
          errorMessage: 'Expected one wireseal_probe_ping call with ok=true', latencyMs: response.latencyMs,
        };
      }
    } else if (!response.text.trim()) {
      return {
        modelId: target.model.id,
        routeKey: target.routeKey,
        passed: false,
        checkedAt,
        checkSource: 'synthetic-zero-signup',
        errorCode: 'empty_completion',
        errorMessage: 'Upstream returned HTTP 200 with empty choices[0].message.content',
        latencyMs: response.latencyMs,
      };
    }

    const servedModel = response.modelServed?.trim() || null;
    if (!servedModel) {
      return {
        modelId: target.model.id,
        routeKey: target.routeKey,
        passed: false,
        checkedAt,
        checkSource: 'synthetic-zero-signup',
        errorCode: 'missing_model_identity',
        errorMessage: 'Upstream returned HTTP 200 without a model identity field',
        latencyMs: response.latencyMs,
      };
    }

    if (detectSilentModelFallback(target.route.upstreamModelId, servedModel)) {
      return {
        modelId: target.model.id,
        routeKey: target.routeKey,
        passed: false,
        checkedAt,
        checkSource: 'synthetic-zero-signup',
        errorCode: 'silent_swap',
        errorMessage: 'Upstream returned an unexpected model identity.',
        latencyMs: response.latencyMs,
        immediatePrune: true,
      };
    }

    return {
      modelId: target.model.id,
      routeKey: target.routeKey,
      passed: true,
      checkedAt,
      checkSource: 'synthetic-zero-signup',
      latencyMs: response.latencyMs,
    };
  } catch (err) {
    const latencyMs = Math.max(0, Date.now() - startedAt);
    const classified = classifyProbeError(err);
    return {
      modelId: target.model.id,
      routeKey: target.routeKey,
      passed: false,
      checkedAt,
      checkSource: 'synthetic-zero-signup',
      errorCode: classified.errorCode,
      errorMessage: classified.errorMessage,
      latencyMs,
      immediatePrune: classified.immediatePrune,
    };
  }
}

export interface RunZeroSignupHealthSweepOptions {
  readonly env: VerifierEnv;
  readonly invoker?: UpstreamInvoker;
  readonly fetchFn?: FetchLike;
  readonly maxProbes?: number;
  readonly timeoutMs?: number;
  readonly nowMs?: number;
  readonly models?: readonly WiresealModel[];
  readonly targetsOverride?: readonly ActiveZeroSignupProbeTarget[];
  readonly aiHordePollDelayMs?: number;
}

export interface ZeroSignupHealthSweepSummary {
  readonly inputsUnavailable: boolean;
  readonly snapshot: ModelHealthSnapshotV1;
  readonly probesExecuted: number;
  readonly probesPassed: number;
  readonly probesFailed: number;
  readonly newlyPrunedRoutes: number;
  readonly newlyPrunedModels: number;
  readonly aiHordePollsUsed: number;
  readonly kvWrites: number;
  readonly catalog?: ReturnType<typeof parseCatalogLiveV2>;
  readonly outageProviders?: ReadonlySet<UpstreamProviderId>;
  readonly manualPauses?: ReadonlySet<UpstreamProviderId>;
}

/**
 * Executes a Workers-Free-bounded rotating `$0.00` active E2E health sweep across keyless
 * zero-signup remote cloud routes, fuses passive Gateway telemetry (`observatory:telemetry:v1`)
 * and provider outages (`provider:outage:v1` / `catalog:live:v2`), and persists `models:health:v1`
 * atomically in `GATEWAY_KV`.
 */
export async function runZeroSignupHealthSweep(
  options: RunZeroSignupHealthSweepOptions,
): Promise<ZeroSignupHealthSweepSummary> {
  const nowMs = options.nowMs ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const models = options.models ?? ALL_MODELS;
  const kv = options.env.GATEWAY_KV;

  const [rawHealthJson, rawCatalogJson, rawOutagesJson, rawObservatoryJson, pauses] = await Promise.all([
    readKvText(kv, KV_MODELS_HEALTH_KEY),
    readKvText(kv, KV_CATALOG_LIVE_KEY),
    readKvText(kv, KV_PROVIDER_OUTAGES_KEY),
    readKvText(kv, KV_OBSERVATORY_TELEMETRY_KEY),
    readManualProviderPauses(options.env, nowMs),
  ]);
  const readFailed = [rawHealthJson, rawCatalogJson, rawOutagesJson, rawObservatoryJson].includes(undefined);

  const previousSnapshot = parseModelsHealthSnapshot(rawHealthJson ?? null);
  const catalog = parseCatalogLiveV2(rawCatalogJson ?? null, nowMs);
  const parsedCatalog = isCatalogLiveV2Fresh(catalog, nowMs) ? catalog : parseCatalogLiveV2(null);
  const rawOutageProviders = new Set<UpstreamProviderId>(
    parseActiveProviderOutagesV1(rawOutagesJson ?? null, nowMs),
  );
  const offlineProviders = new Set<UpstreamProviderId>(rawOutageProviders);
  for (const [provider, entry] of parsedCatalog.providers.entries()) {
    if (entry.liveChecked && entry.ids.size === 0) {
      offlineProviders.add(provider);
    }
  }

  const isTestEnvWithoutMocks =
    (options.env.ENVIRONMENT ?? '').trim().toLowerCase() === 'test' &&
    !options.invoker &&
    !options.fetchFn;

  const probeOutcomes: RouteProbeOutcome[] = [];
  let aiHordePollsUsed = 0;

  if (!isTestEnvWithoutMocks && pauses) {
    const allTargets = options.targetsOverride
      ? [...options.targetsOverride]
      : buildZeroSignupProbeTargets(models);
    const eligibleTargets = allTargets.filter((target) => {
      if (pauses.has(target.route.provider)) return false;
      if (!options.targetsOverride) {
        const provCatalog = parsedCatalog.providers.get(target.route.provider);
        // Skip active completion probing for zero-signup routes that a fresh live catalog
        // already marks unavailable (e.g. BlockRun `available: false`) so rotating probe slots
        // prioritize live-listed routes needing recovery checks.
        if (provCatalog?.liveChecked && !provCatalog.ids.has(target.route.upstreamModelId)) {
          return false;
        }
      }
      return true;
    });
    const batch = selectRotatingProbeBatch({
      targets: eligibleTargets,
      previousSnapshot,
      maxProbes: options.maxProbes ?? DEFAULT_ACTIVE_PROBE_CAP,
      maxAiHordeProbes: MAX_AIHORDE_PROBES_PER_TICK,
      nowMs,
    });

    for (let i = 0; i < batch.length; i += ACTIVE_PROBE_CONCURRENCY) {
      const slice = batch.slice(i, i + ACTIVE_PROBE_CONCURRENCY);
      const outcomes = await Promise.all(
        slice.map((target) =>
          executeZeroSignupE2EProbe({
            target,
            env: options.env,
            fetchFn: options.fetchFn,
            invoker: options.invoker,
            timeoutMs: options.timeoutMs,
            nowMs,
            tryConsumeAiHordePoll: () => {
              if (aiHordePollsUsed >= MAX_AIHORDE_PROBES_PER_TICK) {
                return false;
              }
              aiHordePollsUsed++;
              return true;
            },
            aiHordePollDelayMs: options.aiHordePollDelayMs,
          }),
        ),
      );
      probeOutcomes.push(...outcomes);
    }
  }

  const passiveObservations = parsePassiveTelemetryObservations(rawObservatoryJson ?? null, models);
  const probesExecuted = probeOutcomes.length;
  const probesPassed = probeOutcomes.filter((o) => o.passed).length;
  const probesFailed = probesExecuted - probesPassed;

  const reconciled = reconcileModelHealthSnapshot({
    previous: previousSnapshot,
    probeOutcomes,
    passiveObservations,
    offlineProviders,
    nowIso,
    probesExecuted,
    models,
  });

  const inputsUnavailable = pauses === null || readFailed || (rawHealthJson !== null && !previousSnapshot);
  let kvWrites = 0;
  if (kv && !inputsUnavailable && (probesExecuted > 0 || reconciled.changed)) {
    try {
      await withinKvDeadline(() => kv.put(KV_MODELS_HEALTH_KEY, JSON.stringify(reconciled.snapshot), {
        expirationTtl: KV_MODELS_HEALTH_TTL_SECONDS,
        metadata: { updatedAt: nowIso },
      }));
      kvWrites = 1;
    } catch {
      // Non-fatal so scheduled D1 compaction never stalls on optional KV write failures
      kvWrites = 0;
    }
  }

  return {
    inputsUnavailable,
    snapshot: inputsUnavailable && previousSnapshot ? previousSnapshot : reconciled.snapshot,
    probesExecuted,
    probesPassed,
    probesFailed,
    newlyPrunedRoutes: reconciled.newlyPrunedRoutes,
    newlyPrunedModels: reconciled.newlyPrunedModels,
    aiHordePollsUsed,
    kvWrites,
    catalog: parsedCatalog,
    outageProviders: rawOutageProviders,
    ...(pauses ? { manualPauses: pauses } : {}),
  };
}
