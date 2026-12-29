// SPDX-License-Identifier: AGPL-3.0-only
import { createReceiptStore } from '@wireseal/db';
import {
  ELITE_MODELS,
  type ReceiptStore,
  type UpstreamRoute,
  type WiresealModel,
} from '@wireseal/shared';
import {
  DEFAULT_COMPACT_BATCH_LIMIT,
  DEFAULT_RECEIPT_RETENTION_DAYS,
  runBatchCompaction,
} from './cron/compactor.js';
import type { VerifierSigningKeyMaterial } from './lib/crypto-keys.js';
import { isProviderConfigured, type FetchLike } from './lib/upstream-client.js';
import type { TelemetryDbWriter } from './merkle-publisher.js';
import { runZeroSignupHealthSweep } from './probes/runner.js';
import type {
  CallerProviderKeys,
  CronRunSummary,
  UpstreamInvoker,
  VerifierEnv,
} from './types.js';

export const CRON_COMPACT_BATCH = '*/15 * * * *';
export const CRON_PRUNE_RECEIPTS = '0 3 * * *';
export const DEFAULT_PROBE_BATCH_SIZE = 2;

export interface ProbeTarget {
  readonly model: WiresealModel;
  readonly route: UpstreamRoute;
}

export interface RunScheduledTaskOptions {
  readonly cron: string;
  readonly env: VerifierEnv;
  readonly invoker?: UpstreamInvoker;
  readonly providerKeys?: CallerProviderKeys;
  readonly store?: ReceiptStore;
  readonly signingKeys?: VerifierSigningKeyMaterial;
  readonly dbWriter?: TelemetryDbWriter | null;
  readonly fetchFn?: FetchLike;
  readonly targetsOverride?: readonly ProbeTarget[];
  readonly maxLogprobProbes?: number;
  readonly includeToolProbe?: boolean;
  readonly includeNeedleProbe?: boolean;
  readonly batchLimit?: number;
  readonly retentionDays?: number;
  readonly nowMs?: number;
  readonly challengeReceiptIds?: ReadonlySet<string>;
  readonly maxActiveProbes?: number;
  readonly probeTimeoutMs?: number;
  readonly aiHordePollDelayMs?: number;
}

/**
 * Builds the deterministic probe target list across curated Zero-KYC routes.
 * Enforces Zero-Operator-AI-Spend: never reads operator env API keys — requires either
 * an explicit caller-provided key map or a test mock invoker.
 */
export function buildProbeTargets(
  providerKeys: CallerProviderKeys | undefined,
  requireConfigured: boolean,
): ProbeTarget[] {
  const targets: ProbeTarget[] = [];

  for (const model of ELITE_MODELS) {
    const sortedRoutes = [...model.routes].sort((a, b) => a.priority - b.priority);

    for (const route of sortedRoutes) {
      if (!route.zeroKyc) {
        continue;
      }
      if (requireConfigured && !isProviderConfigured(providerKeys, route.provider)) {
        continue;
      }

      targets.push({ model, route });
      break;
    }
  }

  return targets;
}

/**
 * Executes zero-token scheduled maintenance:
 * - Every 15 minutes (`* / 15 * * * *`): runs the V3.0 Batch C2SP Merkle Compactor,
 *   7-day receipt pruner, and passive telemetry publisher (`0` AI tokens spent, `1` KV write).
 * - Legacy daily (`0 3 * * *`): prunes expired/old receipts in D1 (`0` AI tokens spent).
 */
export async function runScheduledTask(
  options: RunScheduledTaskOptions,
): Promise<CronRunSummary> {
  const nowMs = options.nowMs ?? Date.now();
  const startedAt = new Date(nowMs).toISOString();
  const normalizedCron = options.cron.trim();

  if (normalizedCron === CRON_PRUNE_RECEIPTS) {
    const store =
      options.store ??
      createReceiptStore({
        driver: options.env.RECEIPT_STORE_DRIVER ?? 'd1',
        d1: options.env.RECEIPTS_D1,
        r2: options.env.RECEIPTS_R2,
      });
    const retentionDays = Math.max(1, options.retentionDays ?? DEFAULT_RECEIPT_RETENTION_DAYS);
    const cutoffIso = new Date(nowMs - retentionDays * 24 * 60 * 60 * 1000).toISOString();
    const deleted = await store.pruneExpiredReceipts(cutoffIso);
    const treeSize = await store.getTreeSize();
    return {
      cron: normalizedCron,
      action: 'prune-receipts',
      startedAt,
      finishedAt: new Date().toISOString(),
      probesExecuted: 0,
      probesPassed: 0,
      probesFailed: 0,
      quarantinedEvents: 0,
      deletedExpiredReceipts: deleted,
      receiptsCompacted: 0,
      treeSize,
      kvWrites: 0,
    };
  }

  const parsedProbeBatchSize = options.env.PROBE_BATCH_SIZE
    ? Number.parseInt(options.env.PROBE_BATCH_SIZE, 10)
    : Number.NaN;
  const probeBatchSize =
    Number.isFinite(parsedProbeBatchSize) && parsedProbeBatchSize > 0
      ? parsedProbeBatchSize
      : DEFAULT_PROBE_BATCH_SIZE;

  const healthSweep = await runZeroSignupHealthSweep({
    env: options.env,
    invoker: options.invoker,
    fetchFn: options.fetchFn,
    maxProbes: options.maxActiveProbes ?? probeBatchSize,
    timeoutMs: options.probeTimeoutMs,
    nowMs,
    aiHordePollDelayMs: options.aiHordePollDelayMs,
  });

  const compaction = await runBatchCompaction({
    env: options.env,
    store: options.store,
    signingKeys: options.signingKeys,
    fetchFn: options.fetchFn,
    batchLimit: options.batchLimit ?? DEFAULT_COMPACT_BATCH_LIMIT,
    retentionDays: options.retentionDays ?? DEFAULT_RECEIPT_RETENTION_DAYS,
    nowMs,
    challengeReceiptIds: options.challengeReceiptIds,
    // Let compaction retry the KV read rather than publishing provisional health.
    preloadedHealthSnapshot: healthSweep.inputsUnavailable ? undefined : healthSweep.snapshot,
    ...(!healthSweep.inputsUnavailable && healthSweep.catalog ? { preloadedCatalog: healthSweep.catalog } : {}),
    ...(!healthSweep.inputsUnavailable && healthSweep.outageProviders
      ? { preloadedOutageProviders: healthSweep.outageProviders }
      : {}),
    ...(!healthSweep.inputsUnavailable && healthSweep.manualPauses
      ? { preloadedManualPauses: healthSweep.manualPauses }
      : {}),
  });

  return {
    cron: normalizedCron,
    action: 'compact-batch',
    startedAt: compaction.startedAt,
    finishedAt: compaction.finishedAt,
    probesExecuted: healthSweep.probesExecuted,
    probesPassed: healthSweep.probesPassed,
    probesFailed: healthSweep.probesFailed,
    quarantinedEvents: healthSweep.newlyPrunedRoutes,
    deletedExpiredReceipts: compaction.receiptsPruned,
    receiptsCompacted: compaction.receiptsCompacted,
    modelsPublished: compaction.modelsPublished,
    incidentsObserved: compaction.incidentsObserved,
    treeSize: compaction.treeSize,
    kvWrites: healthSweep.kvWrites + compaction.kvWrites,
    compaction,
  };
}
