// SPDX-License-Identifier: Apache-2.0
import {
  WiresealReceiptSchema,
  type HourlyMetricBucket,
  type TrustScoreBreakdown,
  type WiresealReceipt,
} from '../headers.js';
import type {
  IncidentRecord,
  PassiveModelMetrics,
  PassiveModelMetrics24h,
} from '../trust-score.js';
export type { PassiveModelMetrics24h } from '../trust-score.js';

export const DEFAULT_RECEIPT_TTL_SECONDS = 30 * 24 * 60 * 60; // 30 days
export const DEFAULT_V30_RECEIPT_TTL_SECONDS = 7 * 24 * 60 * 60; // 7 days (D1 Free 5GB cap safety)

export interface StoredCheckpoint {
  readonly origin: string;
  readonly treeSize: number;
  readonly rootHashBase64: string;
  readonly note: string;
  readonly updatedAt: string;
}

export interface NewLogEntry {
  readonly receiptId: string;
  readonly leafHashHex: string;
  readonly payloadJson: string;
  readonly createdAt?: string;
}

export interface StoredLogEntry {
  readonly merkleIndex: number;
  readonly receiptId: string;
  readonly leafHashHex: string;
  readonly payloadJson: string;
  readonly createdAt: string;
}

export type TransparencyLogEntry = StoredLogEntry;

/** The original score survives offline periods and is aged only when presented. */
export interface ModelChallengeState {
  readonly modelId: string;
  readonly receiptId: string;
  readonly issuedAt: string;
  /** Merkle index breaks ties between challenges issued in the same millisecond. */
  readonly version: number;
  readonly trustScore: TrustScoreBreakdown | null;
  readonly evaluatedAtMs: number;
}

export function isNewerChallenge(
  next: ModelChallengeState,
  current: ModelChallengeState | undefined,
): boolean {
  if (!current) return true;
  const delta = Date.parse(next.issuedAt) - Date.parse(current.issuedAt);
  return delta > 0 || (delta === 0 && next.version > current.version);
}

export interface StoredReceiptRecord {
  readonly receiptId: string;
  readonly receipt: WiresealReceipt;
  readonly merkleIndex: number | null;
  readonly merkleRoot: string | null;
  readonly issuedAt: string;
  readonly createdAt: string;
  readonly expiresAt: string;
}

export interface MerkleReceiptUpdate {
  readonly receiptId: string;
  readonly merkleIndex: number;
  readonly merkleRoot: string;
}

export interface TileBatchEntry {
  readonly tilePath: string;
  readonly tileData: Uint8Array;
}

/**
 * Minimal structural projection of a receipt required for 24h passive telemetry aggregation.
 * Enables SQL-side lightweight column queries without deserializing or Zod-parsing `receipt_json`.
 */
export interface PassiveMetricSample {
  readonly modelServed: string;
  readonly upstreamProvider?: string;
  readonly issuedAt: string;
  readonly ttftMs: number | null;
  readonly latencyMs: number | null;
  readonly completionTokens: number | null;
  readonly silentSwapDetected?: boolean;
  readonly toolCallSafety?: string | null;
}

/**
 * Minimal structural projection of a receipt required for 24h hourly sparkline aggregation.
 * Computed directly from lightweight SQL columns without touching `receipt_json`.
 */
export interface HourlyMetricSample {
  readonly toolCallSafety?: string | null;
  readonly modelId: string;
  readonly hourUtc: string;
  readonly ttftMs: number | null;
  readonly tokPerSec: number | null;
  readonly silentSwapDetected?: boolean;
}

/**
 * Lightweight pointer to the newest receipt observed for a model inside the 24h compaction window.
 */
export interface CompactionLatestReceiptRef {
  readonly receiptId: string;
  readonly issuedAt: string;
}

/**
 * Consolidated 24h compaction summary computed in a single pass over receipts/scalar columns.
 * Unifies passive telemetry, 24h hourly sparkline buckets, and latest receipt pointers per model.
 */
export interface CompactionWindowSummary24h {
  readonly passiveByModel: Record<string, PassiveModelMetrics24h>;
  readonly hourlyByModel: Record<string, readonly HourlyMetricBucket[]>;
  readonly latestByModel: Record<string, CompactionLatestReceiptRef>;
}

/**
 * Minimal scalar projection of a receipt required for single-pass 24h compaction aggregation.
 * R2 and in-memory stores use these projections to match the D1 aggregates.
 */
export interface CompactionWindowSample {
  readonly receiptId: string;
  readonly modelId: string;
  readonly upstreamProvider?: string;
  readonly issuedAt: string;
  readonly hourUtc?: string;
  readonly ttftMs: number | null;
  readonly tokPerSec?: number | null;
  readonly latencyMs?: number | null;
  readonly completionTokens?: number | null;
  readonly silentSwapDetected?: boolean;
  readonly toolCallSafety?: string | null;
}

export interface ReceiptRouteMetrics {
  readonly modelId: string;
  readonly provider: WiresealReceipt['upstreamProvider'];
  readonly observedCalls24h: number;
  readonly successCount24h: number;
  readonly silentSwapCount24h: number;
  readonly p50TtftMs: number | null;
  readonly p50TokPerSec: number | null;
  readonly lastObservedAt: string;
}

export interface IncidentFilter {
  readonly untilIso?: string;
  readonly silentSwapsOnly?: boolean;
}

/**
 * Pluggable storage seam isolating signed receipts & C2SP tlog-tiles from the underlying store.
 * Default V1/V3 driver is Cloudflare D1 Free (zero card / zero KYC); R2 is drop-in via 1 env var.
 */
export interface ReceiptStore {
  putReceipt(receipt: WiresealReceipt, ttlSeconds?: number): Promise<void>;
  getReceipt(receiptId: string): Promise<WiresealReceipt | null>;
  /** Batch-loads non-expired receipts by ID in a single query where supported. */
  getReceiptsByIds(receiptIds: readonly string[]): Promise<Map<string, WiresealReceipt>>;
  deleteExpiredReceipts(nowIso?: string): Promise<number>;

  /** Atomically accept a newer public challenge. False means a replay or an older proof. */
  putModelChallengeState(state: ModelChallengeState): Promise<boolean>;
  getModelChallengeStates(sinceIso: string): Promise<readonly ModelChallengeState[]>;

  /** Read-only queue observation against a signed prefix. Null means empty, undefined means unknown. */
  getOldestPendingAt?(publishedTreeSize: number, nowMs: number): Promise<string | null | undefined>;
  /** Returns unlogged production receipts, excluding sandbox before the oldest-first limit. */
  listUnmerklizedReceipts(limit: number): Promise<StoredReceiptRecord[]>;
  /** Attaches C2SP Merkle coordinates to persisted receipts after batch compaction. */
  markReceiptsMerklized(updates: ReadonlyArray<MerkleReceiptUpdate>): Promise<void>;
  /** Prunes receipts older than `olderThanIso` (or already expired) to enforce 7-day retention under D1 Free 5GB. */
  pruneExpiredReceipts(olderThanIso: string): Promise<number>;
  /** Aggregates real 24h passive telemetry per model from persisted receipts since `sinceIso`. */
  getPassiveMetrics24h(sinceIso: string): Promise<Record<string, PassiveModelMetrics>>;
  /** Provider attribution must come from the receipt, even on multi-route models. */
  getRouteMetrics24h?(sinceIso: string, untilIso: string): Promise<readonly ReceiptRouteMetrics[]>;
  /** Aggregates real 24h hourly telemetry buckets per model (max 24 sorted UTC hours) since `sinceIso`. */
  getHourlyMetrics24h?(sinceIso: string): Promise<Record<string, readonly HourlyMetricBucket[]>>;
  /**
   * Consolidated single-pass 24h compaction summary returning passive metrics, hourly buckets,
   * and latest receipt reference per model in one query/pass.
   */
  getCompactionWindowSummary24h?(sinceIso: string): Promise<CompactionWindowSummary24h>;
  /** Returns real incident records derived from receipts with silent swaps or unsafe tool calls. */
  listIncidents(limit?: number, sinceIso?: string, filter?: IncidentFilter): Promise<IncidentRecord[]>;

  putTile(tilePath: string, data: Uint8Array): Promise<void>;
  /** Batch-writes C2SP Merkle tiles in a single batched round-trip where supported. */
  putTilesBatch(tiles: ReadonlyArray<TileBatchEntry>): Promise<void>;
  getTile(tilePath: string): Promise<Uint8Array | null>;

  putCheckpoint(checkpoint: StoredCheckpoint): Promise<void>;
  getCheckpoint(origin?: string): Promise<StoredCheckpoint | null>;
  /** Reconcile split checkpoint indexes before scanning pending receipts on a writer. */
  getCheckpointForCompaction?(origin: string): Promise<StoredCheckpoint | null>;

  appendLogEntry(entry: NewLogEntry): Promise<StoredLogEntry>;
  /** Batch-appends Merkle log entries sequentially from the current tree size using batched DB ops. */
  appendLogEntriesBatch(entries: ReadonlyArray<NewLogEntry>): Promise<StoredLogEntry[]>;
  getLogEntry(merkleIndex: number): Promise<StoredLogEntry | null>;
  getLogEntryByReceiptId?(receiptId: string): Promise<StoredLogEntry | null>;
  /** Inclusive start, ascending Merkle index. Callers must check for gaps before publishing. */
  getLogEntriesRange(startIndex: number, limit: number): Promise<readonly TransparencyLogEntry[]>;
  getTreeSize(): Promise<number>;
}

function computeMedian(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) {
    return sorted[mid]!;
  }
  return (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/**
 * Pure deterministic aggregator for 24h passive model telemetry from signed receipts.
 * Shared across D1, R2, and InMemory ReceiptStore implementations for 100% parity.
 */
export function aggregatePassiveMetrics24h(
  receipts: readonly PassiveMetricSample[],
  sinceIso: string,
): Record<string, PassiveModelMetrics> {
  const sinceMs = Date.parse(sinceIso);
  const grouped = new Map<string, PassiveMetricSample[]>();

  for (const receipt of receipts) {
    if (receipt.upstreamProvider === 'wireseal-sandbox') continue;
    const issuedMs = Date.parse(receipt.issuedAt);
    if (Number.isFinite(sinceMs) && Number.isFinite(issuedMs) && issuedMs < sinceMs) {
      continue;
    }
    const bucket = grouped.get(receipt.modelServed);
    if (bucket) {
      bucket.push(receipt);
    } else {
      grouped.set(receipt.modelServed, [receipt]);
    }
  }

  const out: Record<string, PassiveModelMetrics> = {};

  for (const [modelId, items] of grouped.entries()) {
    const ttfts: number[] = [];
    const tokPerSecSamples: number[] = [];
    let silentSwapCount = 0;
    let toolBlockCount = 0;
    let toolCheckedCount = 0;
    let toolSafeCount = 0;
    let lastObservedAt: string | null = null;
    let lastObservedMs = Number.NEGATIVE_INFINITY;

    for (const r of items) {
      const issuedMs = Date.parse(r.issuedAt);
      if (Number.isFinite(issuedMs) && issuedMs >= lastObservedMs) {
        lastObservedMs = issuedMs;
        lastObservedAt = r.issuedAt;
      } else if (lastObservedAt === null) {
        lastObservedAt = r.issuedAt;
      }

      if (typeof r.ttftMs === 'number' && Number.isFinite(r.ttftMs) && r.ttftMs >= 0) {
        ttfts.push(r.ttftMs);
      }

      if (
        typeof r.completionTokens === 'number' &&
        Number.isFinite(r.completionTokens) &&
        r.completionTokens > 0 &&
        typeof r.latencyMs === 'number' &&
        Number.isFinite(r.latencyMs) &&
        r.latencyMs > 0
      ) {
        const effectiveMs =
          typeof r.ttftMs === 'number' && Number.isFinite(r.ttftMs) && r.latencyMs > r.ttftMs
            ? r.latencyMs - r.ttftMs
            : r.latencyMs;
        if (effectiveMs > 0) {
          tokPerSecSamples.push((r.completionTokens / effectiveMs) * 1000);
        }
      }

      if (r.silentSwapDetected === true) {
        silentSwapCount++;
      }

      if (
        r.toolCallSafety === 'schema-valid' ||
        r.toolCallSafety === 'malformed-json' ||
        r.toolCallSafety === 'blocked-undeclared'
      ) {
        toolCheckedCount++;
        if (r.toolCallSafety === 'schema-valid') {
          toolSafeCount++;
        } else if (r.toolCallSafety === 'blocked-undeclared') {
          toolBlockCount++;
        }
      }
    }

    const observedCalls24h = items.length;
    const medianTtft = computeMedian(ttfts);
    const medianTps = computeMedian(tokPerSecSamples);

    out[modelId] = {
      observedCalls24h,
      successCount24h: items.filter(isSuccessfulReceipt).length,
      rateLimit429Count24h: 0,
      p50TtftMs: medianTtft === null ? null : Number(medianTtft.toFixed(1)),
      p50TokPerSec: medianTps === null ? null : Number(medianTps.toFixed(1)),
      modelMatchPct:
        observedCalls24h > 0
          ? Number((((observedCalls24h - silentSwapCount) / observedCalls24h) * 100).toFixed(1))
          : null,
      toolSafetyPct:
        toolCheckedCount > 0 ? Number(((toolSafeCount / toolCheckedCount) * 100).toFixed(1)) : null,
      silentSwapCount24h: silentSwapCount,
      toolBlockCount24h: toolBlockCount,
      lastObservedAt,
    };
  }

  return out;
}

function isSuccessfulReceipt(sample: { silentSwapDetected?: boolean; toolCallSafety?: string | null }) {
  return !sample.silentSwapDetected &&
    sample.toolCallSafety !== 'blocked-undeclared' && sample.toolCallSafety !== 'malformed-json';
}

const MAX_HOURLY_BUCKETS = 24;

/**
 * Pure deterministic aggregator turning lightweight hourly telemetry samples into
 * sorted `HourlyMetricBucket[]` per model (capped at the most recent 24 UTC hours).
 * Shared across D1, R2, and InMemory ReceiptStore implementations for 100% parity.
 */
export function aggregateHourlyMetrics24h(
  samples: readonly HourlyMetricSample[],
): Record<string, readonly HourlyMetricBucket[]> {
  const byModel = new Map<
    string,
    Map<
      string,
      {
        calls: number;
        okCalls: number;
        ttfts: number[];
        tokPerSec: number[];
      }
    >
  >();

  for (const sample of samples) {
    if (!sample.modelId || !sample.hourUtc) continue;
    let modelHours = byModel.get(sample.modelId);
    if (!modelHours) {
      modelHours = new Map();
      byModel.set(sample.modelId, modelHours);
    }

    let bucket = modelHours.get(sample.hourUtc);
    if (!bucket) {
      bucket = { calls: 0, okCalls: 0, ttfts: [], tokPerSec: [] };
      modelHours.set(sample.hourUtc, bucket);
    }

    bucket.calls++;
    if (isSuccessfulReceipt(sample)) {
      bucket.okCalls++;
    }
    if (typeof sample.ttftMs === 'number' && Number.isFinite(sample.ttftMs) && sample.ttftMs >= 0) {
      bucket.ttfts.push(sample.ttftMs);
    }
    if (
      typeof sample.tokPerSec === 'number' &&
      Number.isFinite(sample.tokPerSec) &&
      sample.tokPerSec >= 0
    ) {
      bucket.tokPerSec.push(sample.tokPerSec);
    }
  }

  const out: Record<string, readonly HourlyMetricBucket[]> = {};

  for (const [modelId, hoursMap] of byModel.entries()) {
    const sortedHours = [...hoursMap.keys()].sort();
    const recentHours =
      sortedHours.length > MAX_HOURLY_BUCKETS
        ? sortedHours.slice(sortedHours.length - MAX_HOURLY_BUCKETS)
        : sortedHours;

    out[modelId] = recentHours.map((hourUtc) => {
      const stats = hoursMap.get(hourUtc)!;
      const medianTtft = computeMedian(stats.ttfts);
      const medianTps = computeMedian(stats.tokPerSec);
      const okRate = stats.calls > 0 ? Number((stats.okCalls / stats.calls).toFixed(4)) : 1;
      return {
        hourUtc,
        calls: stats.calls,
        okCalls: stats.okCalls,
        okRate,
        p50TtftMs: medianTtft === null ? null : Number(medianTtft.toFixed(1)),
        p50TokPerSec: medianTps === null ? null : Number(medianTps.toFixed(1)),
      };
    });
  }

  return out;
}

/**
 * Pure deterministic aggregator deriving 24h hourly buckets from full/projected receipt samples.
 * Used by `InMemoryReceiptStore` and `R2ReceiptStore` for exact parity with `D1ReceiptStore`.
 */
export function aggregateHourlyMetricsFromReceipts(
  receipts: readonly PassiveMetricSample[],
  sinceIso: string,
): Record<string, readonly HourlyMetricBucket[]> {
  const sinceMs = Date.parse(sinceIso);
  const samples: HourlyMetricSample[] = [];

  for (const r of receipts) {
    if (r.upstreamProvider === 'wireseal-sandbox') continue;
    const issuedMs = Date.parse(r.issuedAt);
    if (Number.isFinite(sinceMs) && Number.isFinite(issuedMs) && issuedMs < sinceMs) {
      continue;
    }

    const hourUtc = Number.isFinite(issuedMs)
      ? `${new Date(issuedMs).toISOString().slice(0, 13)}:00:00Z`
      : `${r.issuedAt.slice(0, 13)}:00:00Z`;

    let tokPerSec: number | null = null;
    if (
      typeof r.completionTokens === 'number' &&
      Number.isFinite(r.completionTokens) &&
      r.completionTokens > 0 &&
      typeof r.latencyMs === 'number' &&
      Number.isFinite(r.latencyMs) &&
      r.latencyMs > 0
    ) {
      const effectiveMs =
        typeof r.ttftMs === 'number' && Number.isFinite(r.ttftMs) && r.latencyMs > r.ttftMs
          ? r.latencyMs - r.ttftMs
          : r.latencyMs;
      if (effectiveMs > 0) {
        tokPerSec = (r.completionTokens / effectiveMs) * 1000;
      }
    }

    samples.push({
      modelId: r.modelServed,
      hourUtc,
      ttftMs: r.ttftMs,
      tokPerSec,
      toolCallSafety: r.toolCallSafety,
      silentSwapDetected: r.silentSwapDetected === true,
    });
  }

  return aggregateHourlyMetrics24h(samples);
}

/** Aggregate an iterable, or use the same accumulator incrementally for paginated stores. */
export function aggregateCompactionWindowSummary24h(
  samples: Iterable<CompactionWindowSample>,
  sinceIso: string,
): CompactionWindowSummary24h {
  const window = createCompactionWindowAccumulator(sinceIso);
  for (const sample of samples) window.add(sample);
  return window.finish();
}

export function createCompactionWindowAccumulator(sinceIso: string, includeHourly = true) {
  const sinceMs = Date.parse(sinceIso);

  interface HourlyAcc {
    calls: number;
    okCalls: number;
    ttfts: number[];
    tokPerSec: number[];
  }

  interface ModelAcc {
    observedCalls: number;
    successes: number;
    ttfts: number[];
    tokPerSec: number[];
    silentSwapCount: number;
    toolBlockCount: number;
    toolCheckedCount: number;
    toolSafeCount: number;
    lastObservedAt: string | null;
    lastObservedMs: number;
    latestReceiptId: string | null;
    latestReceiptAt: string | null;
    hours: Map<string, HourlyAcc>;
  }

  const byModel = new Map<string, ModelAcc>();

  function add(sample: CompactionWindowSample): void {
    if (!sample.modelId || sample.upstreamProvider === 'wireseal-sandbox') return;

    const issuedMs = Date.parse(sample.issuedAt);
    if (Number.isFinite(sinceMs) && Number.isFinite(issuedMs) && issuedMs < sinceMs) {
      return;
    }

    let acc = byModel.get(sample.modelId);
    if (!acc) {
      acc = {
        observedCalls: 0,
        successes: 0,
        ttfts: [],
        tokPerSec: [],
        silentSwapCount: 0,
        toolBlockCount: 0,
        toolCheckedCount: 0,
        toolSafeCount: 0,
        lastObservedAt: null,
        lastObservedMs: Number.NEGATIVE_INFINITY,
        latestReceiptId: null,
        latestReceiptAt: null,
        hours: new Map(),
      };
      byModel.set(sample.modelId, acc);
    }

    acc.observedCalls++;

    if (Number.isFinite(issuedMs) && issuedMs >= acc.lastObservedMs) {
      acc.lastObservedMs = issuedMs;
      acc.lastObservedAt = sample.issuedAt;
      if (sample.receiptId) {
        acc.latestReceiptId = sample.receiptId;
        acc.latestReceiptAt = sample.issuedAt;
      }
    } else if (acc.lastObservedAt === null) {
      acc.lastObservedAt = sample.issuedAt;
      if (sample.receiptId) {
        acc.latestReceiptId = sample.receiptId;
        acc.latestReceiptAt = sample.issuedAt;
      }
    }

    const validTtft =
      typeof sample.ttftMs === 'number' && Number.isFinite(sample.ttftMs) && sample.ttftMs >= 0
        ? sample.ttftMs
        : null;
    if (validTtft !== null) {
      acc.ttfts.push(validTtft);
    }

    let tokPerSec: number | null = null;
    if (sample.tokPerSec !== undefined) {
      if (
        typeof sample.tokPerSec === 'number' &&
        Number.isFinite(sample.tokPerSec) &&
        sample.tokPerSec >= 0
      ) {
        tokPerSec = sample.tokPerSec;
      }
    } else if (
      typeof sample.completionTokens === 'number' &&
      Number.isFinite(sample.completionTokens) &&
      sample.completionTokens > 0 &&
      typeof sample.latencyMs === 'number' &&
      Number.isFinite(sample.latencyMs) &&
      sample.latencyMs > 0
    ) {
      const effectiveMs =
        typeof sample.ttftMs === 'number' &&
        Number.isFinite(sample.ttftMs) &&
        sample.latencyMs > sample.ttftMs
          ? sample.latencyMs - sample.ttftMs
          : sample.latencyMs;
      if (effectiveMs > 0) {
        tokPerSec = (sample.completionTokens / effectiveMs) * 1000;
      }
    }

    if (tokPerSec !== null) {
      acc.tokPerSec.push(tokPerSec);
    }

    const success = isSuccessfulReceipt(sample);
    if (success) acc.successes++;
    const isSilentSwap = sample.silentSwapDetected === true;
    if (isSilentSwap) {
      acc.silentSwapCount++;
    }

    if (
      sample.toolCallSafety === 'schema-valid' ||
      sample.toolCallSafety === 'malformed-json' ||
      sample.toolCallSafety === 'blocked-undeclared'
    ) {
      acc.toolCheckedCount++;
      if (sample.toolCallSafety === 'schema-valid') {
        acc.toolSafeCount++;
      } else if (sample.toolCallSafety === 'blocked-undeclared') {
        acc.toolBlockCount++;
      }
    }

    if (!includeHourly) return;
    const hourUtc =
      sample.hourUtc && sample.hourUtc.length > 0
        ? sample.hourUtc
        : Number.isFinite(issuedMs)
          ? `${new Date(issuedMs).toISOString().slice(0, 13)}:00:00Z`
          : `${sample.issuedAt.slice(0, 13)}:00:00Z`;

    if (hourUtc) {
      let bucket = acc.hours.get(hourUtc);
      if (!bucket) {
        bucket = { calls: 0, okCalls: 0, ttfts: [], tokPerSec: [] };
        acc.hours.set(hourUtc, bucket);
      }
      bucket.calls++;
      if (success) {
        bucket.okCalls++;
      }
      if (validTtft !== null) {
        bucket.ttfts.push(validTtft);
      }
      if (tokPerSec !== null) {
        bucket.tokPerSec.push(tokPerSec);
      }
    }
  }

  function finish(): CompactionWindowSummary24h {
    const passiveByModel: Record<string, PassiveModelMetrics24h> = {};
    const hourlyByModel: Record<string, readonly HourlyMetricBucket[]> = {};
    const latestByModel: Record<string, CompactionLatestReceiptRef> = {};

    for (const [modelId, acc] of byModel.entries()) {
      const medianTtft = computeMedian(acc.ttfts);
      const medianTps = computeMedian(acc.tokPerSec);

      passiveByModel[modelId] = {
        observedCalls24h: acc.observedCalls,
        successCount24h: acc.successes,
        rateLimit429Count24h: 0,
        p50TtftMs: medianTtft === null ? null : Number(medianTtft.toFixed(1)),
        p50TokPerSec: medianTps === null ? null : Number(medianTps.toFixed(1)),
        modelMatchPct:
          acc.observedCalls > 0
            ? Number((((acc.observedCalls - acc.silentSwapCount) / acc.observedCalls) * 100).toFixed(1))
            : null,
        toolSafetyPct:
          acc.toolCheckedCount > 0
            ? Number(((acc.toolSafeCount / acc.toolCheckedCount) * 100).toFixed(1))
            : null,
        silentSwapCount24h: acc.silentSwapCount,
        toolBlockCount24h: acc.toolBlockCount,
        lastObservedAt: acc.lastObservedAt,
      };

      const sortedHours = [...acc.hours.keys()].sort();
      const recentHours =
        sortedHours.length > MAX_HOURLY_BUCKETS
          ? sortedHours.slice(sortedHours.length - MAX_HOURLY_BUCKETS)
          : sortedHours;

      if (recentHours.length > 0) {
        hourlyByModel[modelId] = recentHours.map((hourUtc) => {
          const stats = acc.hours.get(hourUtc)!;
          const hMedianTtft = computeMedian(stats.ttfts);
          const hMedianTps = computeMedian(stats.tokPerSec);
          const okRate = stats.calls > 0 ? Number((stats.okCalls / stats.calls).toFixed(4)) : 1;
          return {
            hourUtc,
            calls: stats.calls,
            okCalls: stats.okCalls,
            okRate,
            p50TtftMs: hMedianTtft === null ? null : Number(hMedianTtft.toFixed(1)),
            p50TokPerSec: hMedianTps === null ? null : Number(hMedianTps.toFixed(1)),
          };
        });
      }

      if (acc.latestReceiptId && acc.latestReceiptAt) {
        latestByModel[modelId] = {
          receiptId: acc.latestReceiptId,
          issuedAt: acc.latestReceiptAt,
        };
      }
    }

    return { passiveByModel, hourlyByModel, latestByModel };
  }
  return { add, finish };
}

/** Partition the same scalar samples by their recorded provider for non-SQL stores. */
export function createRouteMetricsAccumulator(sinceIso: string, untilIso: string) {
  const windows = new Map<string, ReturnType<typeof createCompactionWindowAccumulator>>();
  const untilMs = Date.parse(untilIso);
  function add(sample: CompactionWindowSample) {
    const provider = sample.upstreamProvider;
    if (!provider || provider === 'wireseal-sandbox' || Date.parse(sample.issuedAt) > untilMs) return;
    let window = windows.get(provider);
    if (!window) {
      window = createCompactionWindowAccumulator(sinceIso, false);
      windows.set(provider, window);
    }
    window.add(sample);
  }

  function finish(): ReceiptRouteMetrics[] {
    const rows: ReceiptRouteMetrics[] = [];
    for (const [provider, window] of windows) {
      for (const [modelId, metrics] of Object.entries(window.finish().passiveByModel)) {
        if (!metrics.lastObservedAt) continue;
        rows.push({ modelId, provider, ...metrics, lastObservedAt: metrics.lastObservedAt });
      }
    }
    return rows;
  }
  return { add, finish };
}

/**
 * Extracts real public incident records from receipts exhibiting silent model swaps,
 * blocked undeclared tool calls, or malformed tool-call JSON. Ordered newest first.
 */
export function extractIncidentsFromReceipts(
  receipts: readonly WiresealReceipt[],
  limit = 50,
  silentSwapsOnly = false,
): IncidentRecord[] {
  const safeLimit = Number.isInteger(limit) && limit > 0 ? limit : 50;
  const incidents: IncidentRecord[] = [];

  for (const r of receipts) {
    if (r.upstreamProvider === 'wireseal-sandbox') continue;
    const common = {
      modelId: r.modelServed,
      provider: r.upstreamProvider,
      ...(r.upstreamOrigin ? { upstreamOrigin: r.upstreamOrigin } : {}),
      ...(r.upstreamModelRequested ? { upstreamModelRequested: r.upstreamModelRequested } : {}),
      ...(r.upstreamModelReturned ? { upstreamModelReturned: r.upstreamModelReturned } : {}),
      receiptId: r.receiptId,
      createdAt: r.issuedAt,
    };

    if (r.silentSwapDetected === true) {
      incidents.push({
        id: `inc_swap_${r.receiptId}`,
        type: 'silent-swap',
        ...common,
        detail: `Upstream provider "${r.upstreamProvider}" returned "${r.upstreamModelReturned ?? 'unknown'}" instead of requested "${r.upstreamModelRequested ?? r.modelServed}"`,
      });
    }

    if (silentSwapsOnly) continue;
    if (r.toolCallSafety === 'blocked-undeclared') {
      incidents.push({
        id: `inc_tool_block_${r.receiptId}`,
        type: 'forged-tool-blocked',
        ...common,
        detail: `Blocked undeclared tool call emitted by upstream provider "${r.upstreamProvider}" for "${r.modelServed}"`,
      });
    } else if (r.toolCallSafety === 'malformed-json') {
      incidents.push({
        id: `inc_tool_json_${r.receiptId}`,
        type: 'malformed-tool-json',
        ...common,
        detail: `Malformed tool call JSON arguments returned by upstream provider "${r.upstreamProvider}" for "${r.modelServed}"`,
      });
    }
  }

  incidents.sort((a, b) => {
    const diff = Date.parse(b.createdAt) - Date.parse(a.createdAt);
    if (diff !== 0) return diff;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });

  return incidents.slice(0, safeLimit);
}

interface InMemoryReceiptRecord {
  receipt: WiresealReceipt;
  merkleIndex: number | null;
  merkleRoot: string | null;
  readonly createdAt: string;
  readonly createdSeq: number;
  readonly expiresAtMs: number;
  readonly expiresAt: string;
}

export class InMemoryReceiptStore implements ReceiptStore {
  private readonly receipts = new Map<string, InMemoryReceiptRecord>();
  private readonly challenges = new Map<string, ModelChallengeState>();
  private readonly tiles = new Map<string, Uint8Array>();
  private readonly checkpoints = new Map<string, StoredCheckpoint>();
  private readonly logEntries: StoredLogEntry[] = [];
  private latestCheckpointOrigin: string | null = null;
  private insertSeq = 0;
  private lastSweepMs = 0;

  async putReceipt(
    receipt: WiresealReceipt,
    ttlSeconds = DEFAULT_RECEIPT_TTL_SECONDS,
  ): Promise<void> {
    const validated = WiresealReceiptSchema.parse(receipt);
    const nowMs = Date.now();
    if (this.receipts.size > 1024 && nowMs - this.lastSweepMs >= 60_000) {
      this.lastSweepMs = nowMs;
      for (const [id, record] of this.receipts) {
        if (record.expiresAtMs <= nowMs) this.receipts.delete(id);
      }
    }
    const expiresAtMs = nowMs + Math.max(1, ttlSeconds) * 1000;
    const existing = this.receipts.get(validated.receiptId);
    const merkleIndex =
      validated.merkleIndex !== undefined && validated.merkleIndex !== null
        ? validated.merkleIndex
        : (existing?.merkleIndex ?? null);
    const merkleRoot =
      validated.merkleRoot !== undefined && validated.merkleRoot !== null
        ? validated.merkleRoot
        : (existing?.merkleRoot ?? null);

    this.receipts.set(validated.receiptId, {
      receipt: structuredClone(validated),
      merkleIndex,
      merkleRoot,
      createdAt: existing?.createdAt ?? new Date(nowMs).toISOString(),
      createdSeq: existing?.createdSeq ?? this.insertSeq++,
      expiresAtMs,
      expiresAt: new Date(expiresAtMs).toISOString(),
    });
  }

  async getReceipt(receiptId: string): Promise<WiresealReceipt | null> {
    const record = this.receipts.get(receiptId);
    if (!record) return null;
    if (record.expiresAtMs <= Date.now()) {
      this.receipts.delete(receiptId);
      return null;
    }
    const copy = structuredClone(record.receipt);
    if (record.merkleIndex !== null) {
      return {
        ...copy,
        merkleIndex: record.merkleIndex,
        ...(record.merkleRoot !== null ? { merkleRoot: record.merkleRoot } : {}),
      };
    }
    return copy;
  }

  async getReceiptsByIds(receiptIds: readonly string[]): Promise<Map<string, WiresealReceipt>> {
    const result = new Map<string, WiresealReceipt>();
    const uniqueIds = new Set(receiptIds);
    for (const id of uniqueIds) {
      if (!id) continue;
      const found = await this.getReceipt(id);
      if (found) {
        result.set(found.receiptId, found);
      }
    }
    return result;
  }

  async putModelChallengeState(state: ModelChallengeState): Promise<boolean> {
    if (!isNewerChallenge(state, this.challenges.get(state.modelId))) return false;
    this.challenges.set(state.modelId, structuredClone(state));
    return true;
  }

  async getModelChallengeStates(sinceIso: string): Promise<readonly ModelChallengeState[]> {
    const since = Date.parse(sinceIso);
    return Array.from(this.challenges.values())
      .filter((state) => Date.parse(state.issuedAt) >= since)
      .map((state) => structuredClone(state));
  }

  async deleteExpiredReceipts(nowIso?: string): Promise<number> {
    const cutoffMs = nowIso ? Date.parse(nowIso) : Date.now();
    let deleted = 0;
    for (const [id, record] of this.receipts.entries()) {
      if (record.expiresAtMs <= cutoffMs) {
        this.receipts.delete(id);
        deleted++;
      }
    }
    return deleted;
  }

  async getOldestPendingAt(publishedTreeSize: number, nowMs: number) {
    if (publishedTreeSize > this.logEntries.length) return undefined;
    const pending = new Map<string, number>();
    for (const [id, { receipt, expiresAtMs, merkleIndex }] of this.receipts) {
      if (expiresAtMs > nowMs && merkleIndex === null && receipt.upstreamProvider !== 'wireseal-sandbox') {
        pending.set(id, Date.parse(receipt.issuedAt));
      }
    }
    for (let i = publishedTreeSize; i < this.logEntries.length; i++) {
      if (!pending.has(this.logEntries[i]!.receiptId)) return undefined;
    }
    for (let i = 0; i < publishedTreeSize && pending.size; i++) pending.delete(this.logEntries[i]!.receiptId);
    let oldest = Infinity;
    for (const issuedAt of pending.values()) oldest = Math.min(oldest, issuedAt);
    if (pending.size) return new Date(oldest).toISOString();
    return publishedTreeSize === this.logEntries.length ? null : undefined;
  }

  async listUnmerklizedReceipts(limit: number): Promise<StoredReceiptRecord[]> {
    const safeLimit = Number.isInteger(limit) && limit > 0 ? limit : 0;
    if (safeLimit === 0) return [];

    // Reconcile any receipts already committed into log entries covered by a published checkpoint
    // before an interrupted compaction could call `markReceiptsMerklized`.
    let maxCheckpoint: StoredCheckpoint | null = null;
    for (const cp of this.checkpoints.values()) {
      if (!maxCheckpoint || cp.treeSize > maxCheckpoint.treeSize) {
        maxCheckpoint = cp;
      }
    }
    if (maxCheckpoint && maxCheckpoint.treeSize > 0) {
      for (const entry of this.logEntries) {
        if (entry.merkleIndex >= maxCheckpoint.treeSize) break;
        const record = this.receipts.get(entry.receiptId);
        if (!record || record.merkleIndex !== null) continue;
        record.merkleIndex = entry.merkleIndex;
        record.merkleRoot = record.merkleRoot ?? maxCheckpoint.rootHashBase64;
        record.receipt = {
          ...record.receipt,
          merkleIndex: entry.merkleIndex,
          merkleRoot: record.merkleRoot,
        };
      }
    }

    const nowMs = Date.now();
    const pending: InMemoryReceiptRecord[] = [];
    for (const record of this.receipts.values()) {
      if (record.expiresAtMs > nowMs && record.merkleIndex === null &&
          record.receipt.upstreamProvider !== 'wireseal-sandbox') {
        pending.push(record);
      }
    }

    pending.sort((a, b) => {
      const issuedDiff = Date.parse(a.receipt.issuedAt) - Date.parse(b.receipt.issuedAt);
      if (issuedDiff !== 0) return issuedDiff;
      return a.createdSeq - b.createdSeq;
    });

    return pending.slice(0, safeLimit).map((record) => ({
      receiptId: record.receipt.receiptId,
      receipt: structuredClone(record.receipt),
      merkleIndex: record.merkleIndex,
      merkleRoot: record.merkleRoot,
      issuedAt: record.receipt.issuedAt,
      createdAt: record.createdAt,
      expiresAt: record.expiresAt,
    }));
  }

  async markReceiptsMerklized(updates: ReadonlyArray<MerkleReceiptUpdate>): Promise<void> {
    for (const update of updates) {
      const record = this.receipts.get(update.receiptId);
      if (!record) continue;
      record.merkleIndex = update.merkleIndex;
      record.merkleRoot = update.merkleRoot;
      record.receipt = {
        ...record.receipt,
        merkleIndex: update.merkleIndex,
        merkleRoot: update.merkleRoot,
      };
    }
  }

  async pruneExpiredReceipts(olderThanIso: string): Promise<number> {
    const cutoffMs = Date.parse(olderThanIso);
    const nowMs = Date.now();
    let deleted = 0;
    for (const [id, record] of this.receipts.entries()) {
      const issuedMs = Date.parse(record.receipt.issuedAt);
      if (
        record.expiresAtMs <= nowMs ||
        (record.merkleIndex !== null && Number.isFinite(issuedMs) && issuedMs < cutoffMs)
      ) {
        this.receipts.delete(id);
        deleted++;
      }
    }
    return deleted;
  }

  async getPassiveMetrics24h(sinceIso: string): Promise<Record<string, PassiveModelMetrics>> {
    const nowMs = Date.now();
    const active: WiresealReceipt[] = [];
    for (const record of this.receipts.values()) {
      if (record.expiresAtMs > nowMs) {
        active.push(record.receipt);
      }
    }
    return aggregatePassiveMetrics24h(active, sinceIso);
  }

  async getHourlyMetrics24h(
    sinceIso: string,
  ): Promise<Record<string, readonly HourlyMetricBucket[]>> {
    const nowMs = Date.now();
    const active: WiresealReceipt[] = [];
    for (const record of this.receipts.values()) {
      if (record.expiresAtMs > nowMs) {
        active.push(record.receipt);
      }
    }
    return aggregateHourlyMetricsFromReceipts(active, sinceIso);
  }

  private *activeSamples(): Generator<CompactionWindowSample> {
    const nowMs = Date.now();
    for (const record of this.receipts.values()) {
      if (record.expiresAtMs <= nowMs) continue;
      const r = record.receipt;
      yield {
        receiptId: r.receiptId,
        modelId: r.modelServed,
        upstreamProvider: r.upstreamProvider,
        issuedAt: r.issuedAt,
        ttftMs: r.ttftMs,
        latencyMs: r.latencyMs,
        completionTokens: r.completionTokens,
        silentSwapDetected: r.silentSwapDetected === true,
        toolCallSafety: r.toolCallSafety ?? null,
      };
    }
  }

  async getRouteMetrics24h(sinceIso: string, untilIso: string): Promise<ReceiptRouteMetrics[]> {
    const routes = createRouteMetricsAccumulator(sinceIso, untilIso);
    for (const sample of this.activeSamples()) routes.add(sample);
    return routes.finish();
  }

  async getCompactionWindowSummary24h(sinceIso: string): Promise<CompactionWindowSummary24h> {
    return aggregateCompactionWindowSummary24h(this.activeSamples(), sinceIso);
  }

  async listIncidents(limit = 50, sinceIso?: string, filter?: IncidentFilter): Promise<IncidentRecord[]> {
    const nowMs = Date.now();
    const since = sinceIso ? Date.parse(sinceIso) : -Infinity;
    const until = filter?.untilIso ? Date.parse(filter.untilIso) : nowMs;
    const active: WiresealReceipt[] = [];
    for (const record of this.receipts.values()) {
      const issued = Date.parse(record.receipt.issuedAt);
      if (record.expiresAtMs > nowMs && issued >= since && issued <= until) {
        active.push(record.receipt);
      }
    }
    return extractIncidentsFromReceipts(active, limit, filter?.silentSwapsOnly);
  }

  async putTile(tilePath: string, data: Uint8Array): Promise<void> {
    this.tiles.set(tilePath, new Uint8Array(data));
  }

  async putTilesBatch(tiles: ReadonlyArray<TileBatchEntry>): Promise<void> {
    for (const tile of tiles) {
      this.tiles.set(tile.tilePath, new Uint8Array(tile.tileData));
    }
  }

  async getTile(tilePath: string): Promise<Uint8Array | null> {
    const stored = this.tiles.get(tilePath);
    return stored ? new Uint8Array(stored) : null;
  }

  async putCheckpoint(checkpoint: StoredCheckpoint): Promise<void> {
    const previous = this.checkpoints.get(checkpoint.origin);
    if (previous && checkpoint.treeSize < previous.treeSize) throw new Error('Checkpoint rollback');
    if (previous?.treeSize === checkpoint.treeSize) {
      if (previous.rootHashBase64 !== checkpoint.rootHashBase64) {
        throw new Error('Conflicting checkpoint root at the same tree size');
      }
      return;
    }
    this.checkpoints.set(checkpoint.origin, { ...checkpoint });
    this.latestCheckpointOrigin = checkpoint.origin;
  }

  async getCheckpoint(origin?: string): Promise<StoredCheckpoint | null> {
    const targetOrigin = origin ?? this.latestCheckpointOrigin;
    if (!targetOrigin) return null;
    const stored = this.checkpoints.get(targetOrigin);
    return stored ? { ...stored } : null;
  }

  async appendLogEntry(entry: NewLogEntry): Promise<StoredLogEntry> {
    if (!/^[0-9a-f]{64}$/.test(entry.leafHashHex)) {
      throw new Error('leafHashHex must be a 64-character lowercase SHA-256 hex string');
    }
    const existing = this.logEntries.find((item) => item.receiptId === entry.receiptId);
    if (existing) {
      throw new Error(`Log entry already exists for receiptId ${entry.receiptId}`);
    }
    const stored: StoredLogEntry = {
      merkleIndex: this.logEntries.length,
      receiptId: entry.receiptId,
      leafHashHex: entry.leafHashHex,
      payloadJson: entry.payloadJson,
      createdAt: entry.createdAt ?? new Date().toISOString(),
    };
    this.logEntries.push(stored);
    return { ...stored };
  }

  async appendLogEntriesBatch(entries: ReadonlyArray<NewLogEntry>): Promise<StoredLogEntry[]> {
    if (entries.length === 0) return [];

    const existingIds = new Set(this.logEntries.map((item) => item.receiptId));
    const batchIds = new Set<string>();
    for (const entry of entries) {
      if (!/^[0-9a-f]{64}$/.test(entry.leafHashHex)) {
        throw new Error('leafHashHex must be a 64-character lowercase SHA-256 hex string');
      }
      if (existingIds.has(entry.receiptId) || batchIds.has(entry.receiptId)) {
        throw new Error(`Log entry already exists for receiptId ${entry.receiptId}`);
      }
      batchIds.add(entry.receiptId);
    }

    const appended: StoredLogEntry[] = [];
    const fallbackNow = new Date().toISOString();
    for (const entry of entries) {
      const stored: StoredLogEntry = {
        merkleIndex: this.logEntries.length,
        receiptId: entry.receiptId,
        leafHashHex: entry.leafHashHex,
        payloadJson: entry.payloadJson,
        createdAt: entry.createdAt ?? fallbackNow,
      };
      this.logEntries.push(stored);
      appended.push({ ...stored });
    }
    return appended;
  }

  async getLogEntryByReceiptId(receiptId: string): Promise<StoredLogEntry | null> {
    const entry = this.logEntries.find((item) => item.receiptId === receiptId);
    return entry ? { ...entry } : null;
  }

  async getLogEntry(merkleIndex: number): Promise<StoredLogEntry | null> {
    if (
      !Number.isInteger(merkleIndex) ||
      merkleIndex < 0 ||
      merkleIndex >= this.logEntries.length
    ) {
      return null;
    }
    const found = this.logEntries[merkleIndex];
    return found ? { ...found } : null;
  }

  async getLogEntriesRange(startIndex: number, limit: number): Promise<readonly StoredLogEntry[]> {
    if (
      !Number.isSafeInteger(startIndex) ||
      startIndex < 0 ||
      !Number.isSafeInteger(limit) ||
      limit <= 0
    ) {
      return [];
    }
    return this.logEntries.slice(startIndex, startIndex + limit).map((entry) => ({ ...entry }));
  }

  async getTreeSize(): Promise<number> {
    return this.logEntries.length;
  }
}

/** Alias for V3.0 consumers referencing MemoryReceiptStore. */
export { InMemoryReceiptStore as MemoryReceiptStore };
