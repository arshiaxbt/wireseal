// SPDX-License-Identifier: AGPL-3.0-only
import {
  ALL_MODELS,
  MEDIA_MODELS,
  PROVIDER_LIST,
  PROVIDER_METADATA,
  ZERO_SIGNUP_CLOUD_PROVIDER_SET,
  type ReceiptRouteMetrics,
  type ReceiptStore,
  type UpstreamProviderId,
} from '@wireseal/shared';
import type { GatewayBindings } from '../env.js';
import { fetchLiveMultiProviderCatalogSync, isModelLiveAvailable } from './catalog-sync.js';

export const KV_OBSERVATORY_TELEMETRY_KEY = 'observatory:telemetry:v1';
const OBSERVATORY_KV_TTL_SECONDS = 86_400;
/**
 * Time-gated flush cadence (15 minutes -> at most 96 KV puts/day per warm isolate),
 * keeping KV writes strictly inside Cloudflare Workers Free's 1,000 puts/day cap.
 */
export const OBSERVATORY_FLUSH_INTERVAL_MS = 900_000;
/**
 * Failure telemetry flush debounce matches the 15-minute observatory cadence so upstream 429/503
 * bursts never exceed Cloudflare Workers KV Free's 1,000 puts/day cap. In-isolate RAM still
 * updates immediately on every failure for instant routing awareness.
 */
export const OBSERVATORY_FAILURE_FLUSH_DEBOUNCE_MS = 900_000;
const OBSERVATORY_MAX_MODEL_PROVIDER_KEYS = 250;
const OBSERVATORY_READ_ISOLATE_TTL_MS = 30_000;
const MAX_RESERVOIR_SAMPLES = 64;

export interface ProviderRollingTelemetry {
  quotaSource?: string;
  calls24h: number;
  successes24h: number;
  rateLimit429Count24h: number;
  balance402Count24h: number;
  error5xxCount24h: number;
  silentSwapCount24h?: number;
  consecutiveFailures?: number;
  consecutive404Failures?: number;
  lastErrorCode?: string | null;
  lastErrorMessage?: string | null;
  totalLatencyMs: number;
  totalOutputTokens: number;
  ttftSamplesMs: number[];
  tokPerSecSamples: number[];
  lastObservedAt: string | null;
}

export interface LiveTelemetryStorePayload {
  readonly version: 1;
  readonly updatedAt: string;
  readonly windowStartMs: number;
  readonly providers: Record<string, ProviderRollingTelemetry>;
  readonly modelProviders: Record<string, ProviderRollingTelemetry>;
}

export interface LiveProviderSpeedScore {
  readonly provider: UpstreamProviderId;
  readonly observedCalls: number;
  readonly successRate: number;
  readonly rateLimit429Rate: number;
  readonly p50TtftMs: number | null;
  readonly p95TtftMs: number | null;
  readonly p50TokPerSec: number | null;
  /** Lower is faster/more reliable for sorting. */
  readonly compositeRankMs: number;
}

export interface ObservatoryProviderRow {
  readonly provider: UpstreamProviderId;
  readonly name: string;
  readonly authMode: 'oauth' | 'zero-signup' | 'byok';
  readonly zdr: boolean;
  readonly activeModelsCount: number;
  readonly silentSwapCount24h: number;
  readonly observedCalls24h: number;
  readonly successRatePct: number | null;
  readonly rateLimit429Pct: number | null;
  readonly p50TtftMs: number | null;
  readonly p95TtftMs: number | null;
  readonly p50TokPerSec: number | null;
  readonly avgLatencyMs: number | null;
  readonly lastObservedAt: string | null;
}

export interface ObservatoryModelRouteRow {
  readonly modelId: string;
  readonly provider: UpstreamProviderId;
  readonly providerName: string;
  readonly zdr: boolean;
  readonly observedCalls24h: number;
  readonly successRatePct: number | null;
  readonly p50TtftMs: number | null;
  readonly p50TokPerSec: number | null;
  readonly lastObservedAt: string | null;
}

export interface ObservatorySnapshot {
  readonly object: 'observatory_snapshot';
  readonly generated_at: string;
  readonly window: '24h';
  readonly data_source: 'analytics-engine' | 'live-rolling-kv' | 'receipt-store' | 'catalog-baseline';
  readonly summary: {
    readonly total_providers: number;
    readonly zdr_providers: number;
    readonly oauth_providers: number;
    readonly observed_providers_24h: number;
    readonly total_observed_calls_24h: number;
    readonly global_success_rate_pct: number | null;
    readonly global_429_rate_pct: number | null;
    readonly median_ttft_ms: number | null;
  };
  readonly providers: readonly ObservatoryProviderRow[];
  readonly fastest_routes: readonly ObservatoryModelRouteRow[];
}

interface PendingObservation {
  readonly quotaSource?: string;
  readonly provider: string;
  readonly modelId: string;
  readonly status: number;
  readonly ttftMs: number;
  readonly latencyMs: number;
  readonly completionTokens: number;
  readonly observedAtIso: string;
  readonly silentSwap?: boolean;
  readonly errorCode?: string;
  readonly errorMessage?: string;
}

// Keep counts and bounded sample reservoirs, including during prolonged KV outages.
type ObservationBatch = Pick<LiveTelemetryStorePayload, 'providers' | 'modelProviders'>;
let pending: ObservationBatch = { providers: {}, modelProviders: {} };
let inFlight: ObservationBatch | null = null;
let lastFlushMs = 0;
let cachedSnapshot: { readonly payload: LiveTelemetryStorePayload; readonly loadedAtMs: number } | null = null;
let cachedSpeedMap: { readonly map: ReadonlyMap<UpstreamProviderId, LiveProviderSpeedScore>; readonly loadedAtMs: number } | null = null;

export function resetLiveTelemetryForTests(): void {
  pending = { providers: {}, modelProviders: {} };
  inFlight = null;
  lastFlushMs = 0;
  cachedSnapshot = null;
  cachedSpeedMap = null;
}

export function getLiveTelemetrySnapshotForTests(): LiveTelemetryStorePayload | null {
  return cachedSnapshot?.payload ?? null;
}

function createEmptyRollingBucket(): ProviderRollingTelemetry {
  return {
    calls24h: 0,
    successes24h: 0,
    rateLimit429Count24h: 0,
    balance402Count24h: 0,
    error5xxCount24h: 0,
    silentSwapCount24h: 0,
    consecutiveFailures: 0,
    consecutive404Failures: 0,
    lastErrorCode: null,
    lastErrorMessage: null,
    totalLatencyMs: 0,
    totalOutputTokens: 0,
    ttftSamplesMs: [],
    tokPerSecSamples: [],
    lastObservedAt: null,
  };
}

function pushReservoirSample(arr: number[], value: number): void {
  if (!Number.isFinite(value) || value < 0) return;
  if (arr.length >= MAX_RESERVOIR_SAMPLES) {
    arr.shift();
  }
  arr.push(Math.round(value * 10) / 10);
}

export function computePercentile(values: readonly number[], pct: number): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].filter((n) => Number.isFinite(n) && n >= 0).sort((a, b) => a - b);
  if (sorted.length === 0) return null;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((pct / 100) * sorted.length) - 1));
  return Math.round(sorted[idx]! * 10) / 10;
}

function applyObservationToBucket(bucket: ProviderRollingTelemetry, obs: PendingObservation): void {
  bucket.calls24h += 1;
  bucket.quotaSource = obs.quotaSource;
  if (obs.silentSwap) {
    bucket.silentSwapCount24h = (bucket.silentSwapCount24h ?? 0) + 1;
    bucket.consecutiveFailures = (bucket.consecutiveFailures ?? 0) + 1;
    bucket.consecutive404Failures = 0;
    bucket.lastErrorCode = (obs.errorCode ?? 'silent_swap').slice(0, 64);
    if (obs.errorMessage) {
      bucket.lastErrorMessage = obs.errorMessage.slice(0, 200);
    }
  } else if (obs.status >= 200 && obs.status < 300) {
    bucket.successes24h += 1;
    bucket.consecutiveFailures = 0;
    bucket.consecutive404Failures = 0;
  } else {
    if (obs.status === 429) {
      bucket.rateLimit429Count24h += 1;
    } else if (obs.status === 402) {
      bucket.balance402Count24h += 1;
    } else if (obs.status >= 500) {
      bucket.error5xxCount24h += 1;
    }
    if (obs.status === 404) {
      bucket.consecutive404Failures = (bucket.consecutive404Failures ?? 0) + 1;
    } else {
      bucket.consecutive404Failures = 0;
    }
    if (
      obs.status === 402 ||
      obs.status === 404 ||
      obs.status === 410 ||
      obs.status === 429 ||
      obs.status >= 500
    ) {
      bucket.consecutiveFailures = (bucket.consecutiveFailures ?? 0) + 1;
      bucket.lastErrorCode = (obs.errorCode ?? `upstream_${obs.status}`).slice(0, 64);
      if (obs.errorMessage) {
        bucket.lastErrorMessage = obs.errorMessage.slice(0, 200);
      }
    }
  }
  if (obs.latencyMs > 0) {
    bucket.totalLatencyMs += obs.latencyMs;
  }
  if (obs.completionTokens > 0) {
    bucket.totalOutputTokens += obs.completionTokens;
  }
  if (!obs.silentSwap && obs.status >= 200 && obs.status < 300 && obs.ttftMs > 0) {
    pushReservoirSample(bucket.ttftSamplesMs, obs.ttftMs);
    if (obs.completionTokens >= 8 && obs.latencyMs > 50) {
      const tokPerSec = (obs.completionTokens / obs.latencyMs) * 1000;
      if (tokPerSec > 0 && tokPerSec < 5000) {
        pushReservoirSample(bucket.tokPerSecSamples, tokPerSec);
      }
    }
  }
  bucket.lastObservedAt = obs.observedAtIso;
}

function computeProviderSpeedScore(
  provKey: string,
  bucket: ProviderRollingTelemetry,
): LiveProviderSpeedScore | null {
  if (bucket.calls24h < 3) return null;
  const provider = provKey as UpstreamProviderId;
  const successRate = bucket.calls24h > 0 ? bucket.successes24h / bucket.calls24h : 0;
  const rateLimit429Rate = bucket.calls24h > 0 ? bucket.rateLimit429Count24h / bucket.calls24h : 0;
  const sortedTtft = bucket.ttftSamplesMs
    .filter((n) => Number.isFinite(n) && n >= 0)
    .sort((a, b) => a - b);
  const p50TtftMs = computePercentileSorted(sortedTtft, 50);
  const p95TtftMs = computePercentileSorted(sortedTtft, 95);
  const p50TokPerSec = computePercentile(bucket.tokPerSecSamples, 50);

  // Lower compositeRankMs = better route for :fast and latency sort.
  // Penalizes 429s and failures heavily so flaky-fast providers don't outrank reliable ones.
  const baseMs = p50TtftMs ?? (bucket.calls24h > 0 ? bucket.totalLatencyMs / bucket.calls24h : 2500);
  const throughputBonusMs = p50TokPerSec ? Math.min(350, p50TokPerSec * 2) : 0;
  const reliabilityPenaltyMs = (1 - successRate) * 4000 + rateLimit429Rate * 3000;
  const compositeRankMs = Math.max(10, Math.round(baseMs - throughputBonusMs + reliabilityPenaltyMs));

  return {
    provider,
    observedCalls: bucket.calls24h,
    successRate,
    rateLimit429Rate,
    p50TtftMs,
    p95TtftMs,
    p50TokPerSec,
    compositeRankMs,
  };
}

function computePercentileSorted(sorted: readonly number[], pct: number): number | null {
  if (sorted.length === 0) return null;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((pct / 100) * sorted.length) - 1));
  return Math.round(sorted[idx]! * 10) / 10;
}

function buildSpeedMapFromPayload(
  payload: LiveTelemetryStorePayload,
): ReadonlyMap<UpstreamProviderId, LiveProviderSpeedScore> {
  const map = new Map<UpstreamProviderId, LiveProviderSpeedScore>();
  for (const [provKey, bucket] of Object.entries(payload.providers)) {
    const score = computeProviderSpeedScore(provKey, bucket);
    if (score) {
      map.set(score.provider, score);
    }
  }
  return map;
}

function cloneRollingBucket(src: ProviderRollingTelemetry): ProviderRollingTelemetry {
  return {
    quotaSource: src.quotaSource,
    calls24h: src.calls24h,
    successes24h: src.successes24h,
    rateLimit429Count24h: src.rateLimit429Count24h,
    balance402Count24h: src.balance402Count24h,
    error5xxCount24h: src.error5xxCount24h,
    silentSwapCount24h: src.silentSwapCount24h ?? 0,
    consecutiveFailures: src.consecutiveFailures ?? 0,
    consecutive404Failures: src.consecutive404Failures ?? 0,
    lastErrorCode: src.lastErrorCode ?? null,
    lastErrorMessage: src.lastErrorMessage ?? null,
    totalLatencyMs: src.totalLatencyMs,
    totalOutputTokens: src.totalOutputTokens,
    ttftSamplesMs: [...(src.ttftSamplesMs ?? [])],
    tokPerSecSamples: [...(src.tokPerSecSamples ?? [])],
    lastObservedAt: src.lastObservedAt ?? null,
  };
}

function cloneRollingPayload(src: LiveTelemetryStorePayload, updatedAt: string): LiveTelemetryStorePayload {
  const providers: Record<string, ProviderRollingTelemetry> = {};
  for (const [k, v] of Object.entries(src.providers ?? {})) {
    providers[k] = cloneRollingBucket(v);
  }
  const modelProviders: Record<string, ProviderRollingTelemetry> = {};
  for (const [k, v] of Object.entries(src.modelProviders ?? {})) {
    modelProviders[k] = cloneRollingBucket(v);
  }
  return {
    version: 1,
    updatedAt,
    windowStartMs: src.windowStartMs,
    providers,
    modelProviders,
  };
}

function recordObservation(payload: ObservationBatch, item: PendingObservation): ProviderRollingTelemetry {
  const provider = payload.providers[item.provider] ??= createEmptyRollingBucket();
  applyObservationToBucket(provider, item);
  const key = `${item.modelId}::${item.provider}`;
  if (payload.modelProviders[key] || Object.keys(payload.modelProviders).length < OBSERVATORY_MAX_MODEL_PROVIDER_KEYS) {
    applyObservationToBucket(payload.modelProviders[key] ??= createEmptyRollingBucket(), item);
  }
  return provider;
}

// Append newer observations in order. A success resets the earlier failure streak.
function appendBatch(target: ObservationBatch, batch: ObservationBatch): void {
  for (const kind of ['providers', 'modelProviders'] as const) {
    for (const [key, delta] of Object.entries(batch[kind])) {
      const bucket = target[kind][key];
      if (!bucket) {
        if (kind === 'providers' || Object.keys(target[kind]).length < OBSERVATORY_MAX_MODEL_PROVIDER_KEYS) {
          target[kind][key] = cloneRollingBucket(delta);
        }
        continue;
      }
      for (const field of ['calls24h', 'successes24h', 'rateLimit429Count24h', 'balance402Count24h',
        'error5xxCount24h', 'totalLatencyMs', 'totalOutputTokens'] as const) {
        bucket[field] += delta[field];
      }
      bucket.silentSwapCount24h = (bucket.silentSwapCount24h ?? 0) + (delta.silentSwapCount24h ?? 0);
      bucket.consecutiveFailures = (delta.successes24h ? 0 : bucket.consecutiveFailures ?? 0) +
        (delta.consecutiveFailures ?? 0);
      bucket.consecutive404Failures = (delta.consecutive404Failures === delta.calls24h
        ? bucket.consecutive404Failures ?? 0 : 0) + (delta.consecutive404Failures ?? 0);
      bucket.lastObservedAt = delta.lastObservedAt;
      bucket.quotaSource = delta.quotaSource;
      bucket.lastErrorCode = delta.lastErrorCode ?? bucket.lastErrorCode;
      bucket.lastErrorMessage = delta.lastErrorMessage ?? bucket.lastErrorMessage;
      for (const sample of delta.ttftSamplesMs) pushReservoirSample(bucket.ttftSamplesMs, sample);
      for (const sample of delta.tokPerSecSamples) pushReservoirSample(bucket.tokPerSecSamples, sample);
    }
  }
}

async function loadRollingPayloadFromKv(
  env: GatewayBindings,
  nowMs: number,
): Promise<LiveTelemetryStorePayload | null> {
  if (cachedSnapshot && nowMs - cachedSnapshot.loadedAtMs < OBSERVATORY_READ_ISOLATE_TTL_MS) {
    return cachedSnapshot.payload;
  }
  if (!env.GATEWAY_KV) return cachedSnapshot?.payload ?? null;
  try {
    const raw = await env.GATEWAY_KV.get<LiveTelemetryStorePayload>(KV_OBSERVATORY_TELEMETRY_KEY, 'json');
    if (raw && raw.version === 1 && raw.providers && typeof raw.providers === 'object') {
      // Reset 24h rolling window if stale beyond 24h
      const base: LiveTelemetryStorePayload =
        nowMs - (raw.windowStartMs ?? 0) > 24 * 60 * 60 * 1000
          ? {
              version: 1,
              updatedAt: new Date(nowMs).toISOString(),
              windowStartMs: nowMs,
              providers: {},
              modelProviders: {},
            }
          : cloneRollingPayload(raw, raw.updatedAt ?? new Date(nowMs).toISOString());

      // Re-apply any un-flushed isolate observations so KV refresh never clobbers recent traffic
      if (inFlight) appendBatch(base, inFlight);
      appendBatch(base, pending);

      cachedSnapshot = { payload: base, loadedAtMs: nowMs };
      cachedSpeedMap = { map: buildSpeedMapFromPayload(base), loadedAtMs: nowMs };
      return base;
    }
  } catch {
    // Non-fatal
  }
  return cachedSnapshot?.payload ?? null;
}

/**
 * Fast cached accessor used by router.ts for live telemetry-driven `:fast` and `sort: latency`.
 * Returns null if KV is absent or no providers have reached >=3 live samples yet.
 */
export async function getLiveProviderSpeedMap(
  env: GatewayBindings,
  nowMs: number,
): Promise<ReadonlyMap<UpstreamProviderId, LiveProviderSpeedScore> | null> {
  if (cachedSpeedMap && nowMs - cachedSpeedMap.loadedAtMs < OBSERVATORY_READ_ISOLATE_TTL_MS) {
    return cachedSpeedMap.map.size > 0 ? cachedSpeedMap.map : null;
  }
  const payload = await loadRollingPayloadFromKv(env, nowMs);
  if (!payload) return null;
  const map = buildSpeedMapFromPayload(payload);
  cachedSpeedMap = { map, loadedAtMs: nowMs };
  return map.size > 0 ? map : null;
}

/**
 * Synchronous in-isolate accessor for router sorting when already warmed, avoiding extra KV latency.
 */
export function getWarmLiveProviderSpeedMapSync(
  nowMs: number,
): ReadonlyMap<UpstreamProviderId, LiveProviderSpeedScore> | null {
  if (
    cachedSpeedMap &&
    nowMs - cachedSpeedMap.loadedAtMs < OBSERVATORY_READ_ISOLATE_TTL_MS * 4 &&
    cachedSpeedMap.map.size > 0
  ) {
    return cachedSpeedMap.map;
  }
  return null;
}

/**
 * Buffers an inference observation in isolate memory and periodically merges it into GATEWAY_KV
 * so both live routing (`:fast`) and `/v1/observatory` stay fresh with near-zero KV write cost.
 */
export function recordLiveProviderObservation(
  env: GatewayBindings,
  input: {
    readonly provider: string;
    readonly modelId: string;
    readonly quotaSource?: string;
    readonly status: number;
    readonly ttftMs: number;
    readonly latencyMs: number;
    readonly completionTokens: number;
    readonly silentSwap?: boolean;
    readonly errorCode?: string;
    readonly errorMessage?: string;
    readonly nowMs?: number;
  },
  options?: {
    readonly flushOnColdStart?: boolean;
    readonly minFlushIntervalMs?: number;
  },
): Promise<void> {
  const nowMs = input.nowMs ?? Date.now();
  // Local account limits belong to the per-key coordinator. In particular a BYOK
  // credential can share its provider ID with a keyless pool.
  if (input.quotaSource && input.quotaSource !== 'zero-signup-cloud' && !input.silentSwap &&
      (input.status === 402 || input.status === 429 ||
       (input.status >= 500 && ZERO_SIGNUP_CLOUD_PROVIDER_SET.has(input.provider as UpstreamProviderId)))) {
    return Promise.resolve();
  }
  const obs: PendingObservation = {
    provider: input.provider,
    modelId: input.modelId,
    quotaSource: input.quotaSource,
    status: input.status,
    ttftMs: input.ttftMs,
    latencyMs: input.latencyMs,
    completionTokens: input.completionTokens,
    observedAtIso: new Date(nowMs).toISOString(),
    ...(input.silentSwap ? { silentSwap: true } : {}),
    ...(input.errorCode ? { errorCode: input.errorCode } : {}),
    ...(input.errorMessage ? { errorMessage: input.errorMessage } : {}),
  };

  // Update warm in-isolate snapshot immediately so subsequent requests benefit right away
  if (!cachedSnapshot) {
    cachedSnapshot = {
      payload: {
        version: 1,
        updatedAt: obs.observedAtIso,
        windowStartMs: nowMs,
        providers: {},
        modelProviders: {},
      },
      loadedAtMs: nowMs,
    };
  }
  const provBucket = recordObservation(cachedSnapshot.payload, obs);
  // Recompute only the changed provider's speed score instead of rebuilding the entire map on every call.
  const nextSpeedScore = computeProviderSpeedScore(obs.provider, provBucket);
  if (cachedSpeedMap) {
    const nextMap = new Map(cachedSpeedMap.map);
    if (nextSpeedScore) {
      nextMap.set(nextSpeedScore.provider, nextSpeedScore);
    } else {
      nextMap.delete(obs.provider as UpstreamProviderId);
    }
    cachedSpeedMap = { map: nextMap, loadedAtMs: nowMs };
  } else {
    cachedSpeedMap = { map: buildSpeedMapFromPayload(cachedSnapshot.payload), loadedAtMs: nowMs };
  }

  if (!env.GATEWAY_KV) {
    return Promise.resolve();
  }

  recordObservation(pending, obs);
  const isColdIsolate = lastFlushMs === 0;
  const effectiveFlushIntervalMs = options?.minFlushIntervalMs ?? OBSERVATORY_FLUSH_INTERVAL_MS;
  const shouldFlush =
    (options?.flushOnColdStart === true && isColdIsolate) ||
    (!isColdIsolate && nowMs - lastFlushMs >= effectiveFlushIntervalMs);
  if (isColdIsolate && !shouldFlush) {
    lastFlushMs = nowMs;
  }

  if (!shouldFlush || inFlight) {
    return Promise.resolve();
  }

  const batch = pending;
  inFlight = batch;
  pending = { providers: {}, modelProviders: {} };
  lastFlushMs = nowMs;

  return (async () => {
    try {
      const existing = await env.GATEWAY_KV!.get<LiveTelemetryStorePayload>(
        KV_OBSERVATORY_TELEMETRY_KEY,
        'json',
      );
      const isFresh =
        existing &&
        existing.version === 1 &&
        nowMs - (existing.windowStartMs ?? 0) <= 24 * 60 * 60 * 1000;
      const lastGlobalWriteMs =
        isFresh && typeof existing.updatedAt === 'string' ? Date.parse(existing.updatedAt) : NaN;
      const merged: LiveTelemetryStorePayload = isFresh
        ? cloneRollingPayload(existing, new Date(nowMs).toISOString())
        : {
            version: 1,
            updatedAt: new Date(nowMs).toISOString(),
            windowStartMs: nowMs,
            providers: {},
            modelProviders: {},
          };

      appendBatch(merged, batch);

      // Global cross-isolate write gate: never exceed 1 KV put per effectiveFlushIntervalMs
      // across ALL Cloudflare POP isolates combined (<= 96 puts/day worldwide).
      const withinGlobalDebounce =
        Number.isFinite(lastGlobalWriteMs) &&
        nowMs >= lastGlobalWriteMs &&
        nowMs - lastGlobalWriteMs < effectiveFlushIntervalMs;

      if (!withinGlobalDebounce) {
        await env.GATEWAY_KV!.put(KV_OBSERVATORY_TELEMETRY_KEY, JSON.stringify(merged), {
          expirationTtl: OBSERVATORY_KV_TTL_SECONDS,
        });
        inFlight = null;
      } else {
        lastFlushMs = lastGlobalWriteMs;
      }
      appendBatch(merged, pending);
      cachedSnapshot = { payload: merged, loadedAtMs: nowMs };
      cachedSpeedMap = { map: buildSpeedMapFromPayload(merged), loadedAtMs: nowMs };
    } catch {
      // Keep all unacknowledged observations for the next debounced attempt.
    } finally {
      if (inFlight) {
        appendBatch(batch, pending);
        pending = batch;
        inFlight = null;
      }
    }
  })();
}

/**
 * Records passive route failure telemetry (`402`, `429`, `5xx`, `silent_swap`) into the bounded
 * `observatory:telemetry:v1` rolling buffer for continuous Verifier health fusion.
 */
export function recordLiveTelemetryFailure(
  env: GatewayBindings,
  input: {
    readonly provider: string;
    readonly modelId: string;
    readonly quotaSource?: string;
    readonly status: number;
    readonly silentSwap?: boolean;
    readonly errorCode?: string;
    readonly errorMessage?: string;
    readonly latencyMs?: number;
    readonly nowMs?: number;
  },
): Promise<void> | null {
  const nowMs = input.nowMs ?? Date.now();
  const willFlushKv = Boolean(
    env.GATEWAY_KV &&
      (lastFlushMs === 0 || nowMs - lastFlushMs >= OBSERVATORY_FAILURE_FLUSH_DEBOUNCE_MS),
  );
  const promise = recordLiveProviderObservation(
    env,
    {
      provider: input.provider,
      modelId: input.modelId,
      quotaSource: input.quotaSource,
      status: input.silentSwap ? 502 : input.status,
      ttftMs: 0,
      latencyMs: input.latencyMs ?? 0,
      completionTokens: 0,
      silentSwap: input.silentSwap,
      errorCode: input.errorCode,
      errorMessage: input.errorMessage,
      nowMs,
    },
    {
      flushOnColdStart: true,
      minFlushIntervalMs: OBSERVATORY_FAILURE_FLUSH_DEBOUNCE_MS,
    },
  );
  return willFlushKv ? promise : null;
}

interface AeSqlRow {
  readonly provider: string;
  readonly calls: number;
  readonly successes: number;
  readonly rl429: number;
  readonly avg_ttft: number;
  readonly avg_latency: number;
  readonly p50_ttft?: number;
  readonly p95_ttft?: number;
  readonly total_completion_tokens?: number;
}

async function queryCloudflareAnalyticsEngine24h(
  env: GatewayBindings,
  fetchImpl: typeof globalThis.fetch,
): Promise<ReadonlyMap<string, AeSqlRow> | null> {
  const accountId = env.CF_ACCOUNT_ID?.trim();
  const token = env.CF_AE_API_TOKEN?.trim();
  if (!accountId || !token) return null;

  const rawDataset =
    env.CF_AE_DATASET?.trim() ||
    (env.ENVIRONMENT === 'production'
      ? 'wireseal_usage_production'
      : env.ENVIRONMENT === 'staging'
        ? 'wireseal_usage_staging'
        : 'wireseal_usage_dev');
  // Strict identifier guard against SQL injection
  if (!/^[a-zA-Z0-9_]+$/.test(rawDataset)) return null;

  const summarySql = `
    SELECT
      blob4 AS provider,
      SUM(_sample_interval) AS calls,
      SUM(IF(double1 >= 200 AND double1 < 300, _sample_interval, 0)) AS successes,
      SUM(IF(double1 = 429, _sample_interval, 0)) AS rl429,
      SUM(IF(double1 >= 200 AND double1 < 300 AND double4 > 0, double4 * _sample_interval, 0))
        / NULLIF(SUM(IF(double1 >= 200 AND double1 < 300 AND double4 > 0, _sample_interval, 0)), 0) AS avg_ttft,
      SUM(IF(double1 >= 200 AND double1 < 300 AND double5 > 0, double5 * _sample_interval, 0))
        / NULLIF(SUM(IF(double1 >= 200 AND double1 < 300 AND double5 > 0, _sample_interval, 0)), 0) AS avg_latency,
      SUM(double3 * _sample_interval) AS total_completion_tokens
    FROM ${rawDataset}
    WHERE timestamp >= NOW() - INTERVAL '24' HOUR
      AND blob4 != ''
    GROUP BY provider
  `;
  const ttftQuantilesSql = `
    SELECT
      blob4 AS provider,
      quantileExactWeighted(0.5)(double4, _sample_interval) AS p50_ttft,
      quantileExactWeighted(0.95)(double4, _sample_interval) AS p95_ttft
    FROM ${rawDataset}
    WHERE timestamp >= NOW() - INTERVAL '24' HOUR
      AND blob4 != ''
      AND double1 >= 200 AND double1 < 300
      AND double4 > 0
    GROUP BY provider
  `;

  try {
    const endpoint = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/analytics_engine/sql`;
    const reqInit = (sqlBody: string) => ({
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'text/plain',
      },
      body: sqlBody,
      redirect: 'manual' as const,
      signal: AbortSignal.timeout(4_500),
    });
    const [summaryRes, quantilesRes] = await Promise.all([
      fetchImpl(endpoint, reqInit(summarySql)),
      fetchImpl(endpoint, reqInit(ttftQuantilesSql)).catch(() => null),
    ]);
    if (summaryRes.status >= 300 && summaryRes.status < 400) {
      await summaryRes.body?.cancel().catch(() => {});
      await quantilesRes?.body?.cancel().catch(() => {});
      return null;
    }
    if (!summaryRes.ok) {
      await summaryRes.body?.cancel().catch(() => {});
      await quantilesRes?.body?.cancel().catch(() => {});
      return null;
    }
    const json = (await summaryRes.json()) as { readonly data?: readonly AeSqlRow[] };
    if (!Array.isArray(json.data) || json.data.length === 0) {
      await quantilesRes?.body?.cancel().catch(() => {});
      return null;
    }

    const quantilesByProvider = new Map<string, { p50_ttft?: number; p95_ttft?: number }>();
    if (quantilesRes && quantilesRes.status >= 300 && quantilesRes.status < 400) {
      await quantilesRes.body?.cancel().catch(() => {});
    } else if (quantilesRes && quantilesRes.ok) {
      try {
        const qJson = (await quantilesRes.json()) as {
          readonly data?: ReadonlyArray<{ provider?: string; p50_ttft?: number; p95_ttft?: number }>;
        };
        for (const qr of qJson.data ?? []) {
          if (qr.provider) {
            quantilesByProvider.set(qr.provider, qr);
          }
        }
      } catch {
        // Non-fatal; avg_ttft remains available
      }
    } else if (quantilesRes) {
      await quantilesRes.body?.cancel().catch(() => {});
    }

    const map = new Map<string, AeSqlRow>();
    for (const row of json.data) {
      if (row.provider) {
        const q = quantilesByProvider.get(row.provider);
        map.set(row.provider, {
          ...row,
          ...(q?.p50_ttft !== undefined ? { p50_ttft: q.p50_ttft } : {}),
          ...(q?.p95_ttft !== undefined ? { p95_ttft: q.p95_ttft } : {}),
        });
      }
    }
    return map.size > 0 ? map : null;
  } catch {
    return null;
  }
}

export async function buildObservatorySnapshot(options: {
  readonly env: GatewayBindings;
  readonly fetchImpl: typeof globalThis.fetch;
  readonly nowMs: number;
  readonly receiptStore: ReceiptStore | null;
}): Promise<ObservatorySnapshot> {
  const { env, fetchImpl, nowMs, receiptStore } = options;
  const since24hIso = new Date(nowMs - 24 * 60 * 60 * 1000).toISOString();
  const untilIso = new Date(nowMs).toISOString();

  const [aeMap, kvPayload, catalogSync, receiptRoutes] = await Promise.all([
    queryCloudflareAnalyticsEngine24h(env, fetchImpl),
    loadRollingPayloadFromKv(env, nowMs),
    fetchLiveMultiProviderCatalogSync({ env, fetchImpl, nowMs }).catch(() => null),
    receiptStore?.getRouteMetrics24h?.(since24hIso, untilIso)
      .catch((): ReceiptRouteMetrics[] => []) ?? [],
  ]);

  const receiptTotals = new Map<string, { calls: number; successes: number; swaps: number; latest: string }>();
  for (const route of receiptRoutes) {
    const totals = receiptTotals.get(route.provider) ?? { calls: 0, successes: 0, swaps: 0, latest: '' };
    totals.calls += route.observedCalls24h;
    totals.successes += route.successCount24h;
    totals.swaps += route.silentSwapCount24h;
    if (route.lastObservedAt > totals.latest) totals.latest = route.lastObservedAt;
    receiptTotals.set(route.provider, totals);
  }

  // Count active models per provider from catalog
  const activeModelsPerProvider = new Map<UpstreamProviderId, number>();
  for (const m of ALL_MODELS) {
    const live = catalogSync ? isModelLiveAvailable(m, catalogSync) : true;
    if (!live) continue;
    for (const r of m.routes) {
      activeModelsPerProvider.set(r.provider, (activeModelsPerProvider.get(r.provider) ?? 0) + 1);
    }
  }
  for (const m of MEDIA_MODELS) {
    for (const r of m.routes) {
      activeModelsPerProvider.set(r.provider, (activeModelsPerProvider.get(r.provider) ?? 0) + 1);
    }
  }

  let dataSource: ObservatorySnapshot['data_source'] = 'catalog-baseline';
  if (aeMap && aeMap.size > 0) {
    dataSource = 'analytics-engine';
  } else if (kvPayload && Object.keys(kvPayload.providers).length > 0) {
    dataSource = 'live-rolling-kv';
  } else if (receiptRoutes.length) {
    dataSource = 'receipt-store';
  }

  const providerRows: ObservatoryProviderRow[] = [];
  let totalObservedCalls = 0;
  let totalSuccessCalls = 0;
  let total429Calls = 0;
  let observedProvidersCount = 0;
  const allP50Ttfts: number[] = [];

  for (const provMeta of PROVIDER_LIST) {
    const pid = provMeta.id;
    const ae = aeMap?.get(pid);
    const kv = kvPayload?.providers[pid];
    const receipts = receiptTotals.get(pid);

    const calls = ae ? Math.round(Number(ae.calls) || 0) : kv?.calls24h ?? receipts?.calls ?? 0;
    const successes = ae ? Math.round(Number(ae.successes) || 0) : kv?.successes24h ?? receipts?.successes ?? 0;
    const rl429 = ae ? Math.round(Number(ae.rl429) || 0) : kv?.rateLimit429Count24h ?? 0;

    const p50TtftMs = ae
      ? Number.isFinite(Number(ae.p50_ttft)) && Number(ae.p50_ttft) > 0
        ? Math.round(Number(ae.p50_ttft))
        : Number.isFinite(Number(ae.avg_ttft)) && Number(ae.avg_ttft) > 0
          ? Math.round(Number(ae.avg_ttft))
          : null
      : kv
        ? computePercentile(kv.ttftSamplesMs, 50)
        : null;

    const p95TtftMs = ae
      ? Number.isFinite(Number(ae.p95_ttft)) && Number(ae.p95_ttft) > 0
        ? Math.round(Number(ae.p95_ttft))
        : null
      : kv
        ? computePercentile(kv.ttftSamplesMs, 95)
        : null;

    const avgLatencyMs = ae
      ? Number.isFinite(Number(ae.avg_latency)) && Number(ae.avg_latency) > 0
        ? Math.round(Number(ae.avg_latency))
        : null
      : kv && kv.calls24h > 0 && kv.totalLatencyMs > 0
        ? Math.round(kv.totalLatencyMs / kv.calls24h)
        : null;

    const p50TokPerSec = kv ? computePercentile(kv.tokPerSecSamples, 50) : null;

    if (calls > 0) {
      observedProvidersCount++;
      totalObservedCalls += calls;
      totalSuccessCalls += successes;
      total429Calls += rl429;
      if (p50TtftMs !== null) {
        allP50Ttfts.push(p50TtftMs);
      }
    }

    const authMode: ObservatoryProviderRow['authMode'] = provMeta.oauthSupported
      ? 'oauth'
      : ZERO_SIGNUP_CLOUD_PROVIDER_SET.has(pid)
        ? 'zero-signup'
        : 'byok';

    providerRows.push({
      provider: pid,
      name: provMeta.name,
      authMode,
      zdr: provMeta.privacyPolicy === 'zdr',
      activeModelsCount: activeModelsPerProvider.get(pid) ?? 0,
      observedCalls24h: calls,
      successRatePct: calls > 0 ? Math.round((successes / calls) * 1000) / 10 : null,
      rateLimit429Pct: calls > 0 ? Math.round((rl429 / calls) * 1000) / 10 : null,
      p50TtftMs,
      p95TtftMs,
      p50TokPerSec,
      avgLatencyMs,
      lastObservedAt: kv?.lastObservedAt ?? receipts?.latest ?? null,
      silentSwapCount24h: receipts?.swaps ?? (
        kv?.lastObservedAt && kv.lastObservedAt >= since24hIso && kv.lastObservedAt <= untilIso
          ? kv.silentSwapCount24h ?? 0 : 0
      ),
    });
  }

  // Sort observed providers first by fastest p50 TTFT, then unobserved by active model count
  providerRows.sort((a, b) => {
    if ((a.observedCalls24h > 0) !== (b.observedCalls24h > 0)) {
      return a.observedCalls24h > 0 ? -1 : 1;
    }
    if (a.observedCalls24h > 0 && b.observedCalls24h > 0) {
      const aMs = a.p50TtftMs ?? 999_999;
      const bMs = b.p50TtftMs ?? 999_999;
      if (aMs !== bMs) return aMs - bMs;
      return b.observedCalls24h - a.observedCalls24h;
    }
    if (b.activeModelsCount !== a.activeModelsCount) {
      return b.activeModelsCount - a.activeModelsCount;
    }
    return a.name.localeCompare(b.name);
  });

  // Build fastest observed model-provider routes
  const fastestRoutes: ObservatoryModelRouteRow[] = [];
  if (kvPayload) {
    for (const [key, bucket] of Object.entries(kvPayload.modelProviders)) {
      if (bucket.calls24h <= 0) continue;
      const sep = key.lastIndexOf('::');
      if (sep <= 0) continue;
      const modelId = key.slice(0, sep);
      const provider = key.slice(sep + 2) as UpstreamProviderId;
      const provMeta = PROVIDER_METADATA[provider];
      if (!provMeta) continue;
      fastestRoutes.push({
        modelId,
        provider,
        providerName: provMeta.name,
        zdr: provMeta.privacyPolicy === 'zdr',
        observedCalls24h: bucket.calls24h,
        successRatePct: Math.round((bucket.successes24h / bucket.calls24h) * 1000) / 10,
        p50TtftMs: computePercentile(bucket.ttftSamplesMs, 50),
        p50TokPerSec: computePercentile(bucket.tokPerSecSamples, 50),
        lastObservedAt: bucket.lastObservedAt,
      });
    }
  }

  // Merge passive receipt-store observations if KV doesn't already cover them
  for (const passive of receiptRoutes) {
    const { modelId } = passive;
    const provider = passive.provider as UpstreamProviderId;
    if (!Object.hasOwn(PROVIDER_METADATA, provider)) continue;
    if (passive.observedCalls24h <= 0 || kvPayload?.modelProviders[modelId + '::' + provider]?.calls24h) continue;
    const provMeta = PROVIDER_METADATA[provider];
    if (!provMeta) continue;
    fastestRoutes.push({
      modelId,
      provider,
      providerName: provMeta.name,
      zdr: provMeta.privacyPolicy === 'zdr',
      observedCalls24h: passive.observedCalls24h,
      successRatePct: Math.round((passive.successCount24h / passive.observedCalls24h) * 1000) / 10,
      p50TtftMs: passive.p50TtftMs,
      p50TokPerSec: passive.p50TokPerSec,
      lastObservedAt: passive.lastObservedAt,
    });
  }

  fastestRoutes.sort((a, b) => {
    const aMs = a.p50TtftMs ?? 999_999;
    const bMs = b.p50TtftMs ?? 999_999;
    if (aMs !== bMs) return aMs - bMs;
    return b.observedCalls24h - a.observedCalls24h;
  });

  const zdrProviders = PROVIDER_LIST.filter((p) => p.privacyPolicy === 'zdr').length;
  const oauthProviders = PROVIDER_LIST.filter((p) => p.oauthSupported).length;

  return {
    object: 'observatory_snapshot',
    generated_at: new Date(nowMs).toISOString(),
    window: '24h',
    data_source: dataSource,
    summary: {
      total_providers: PROVIDER_LIST.length,
      zdr_providers: zdrProviders,
      oauth_providers: oauthProviders,
      observed_providers_24h: observedProvidersCount,
      total_observed_calls_24h: totalObservedCalls,
      global_success_rate_pct:
        totalObservedCalls > 0
          ? Math.round((totalSuccessCalls / totalObservedCalls) * 1000) / 10
          : null,
      global_429_rate_pct:
        totalObservedCalls > 0
          ? Math.round((total429Calls / totalObservedCalls) * 1000) / 10
          : null,
      median_ttft_ms: computePercentile(allP50Ttfts, 50),
    },
    providers: providerRows,
    fastest_routes: fastestRoutes.slice(0, 30),
  };
}
