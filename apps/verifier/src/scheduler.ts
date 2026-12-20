import { createReceiptStore } from '@wireseal/db';
import {
  ELITE_MODELS,
  isCardFreeCloudflareSlug,
  type ReceiptStore,
  type UpstreamRoute,
  type WiresealModel,
} from '@wireseal/shared';
import { resolveSigningKeyMaterial, type VerifierSigningKeyMaterial } from './lib/crypto-keys.js';
import {
  createUpstreamInvoker,
  isProviderConfigured,
  type FetchLike,
} from './lib/upstream-client.js';
import { MerkleAuditPublisher, type TelemetryDbWriter } from './merkle-publisher.js';
import { runModelProbe } from './probes/runner.js';
import type { CronRunSummary, UpstreamInvoker, VerifierEnv } from './types.js';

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
  readonly store?: ReceiptStore;
  readonly signingKeys?: VerifierSigningKeyMaterial;
  readonly dbWriter?: TelemetryDbWriter | null;
  readonly fetchFn?: FetchLike;
  readonly targetsOverride?: readonly ProbeTarget[];
  readonly maxLogprobProbes?: number;
  readonly includeToolProbe?: boolean;
  readonly includeNeedleProbe?: boolean;
}

function parseBatchSize(raw: string | undefined): number {
  const parsed = raw ? Number.parseInt(raw, 10) : DEFAULT_PROBE_BATCH_SIZE;
  if (!Number.isFinite(parsed) || parsed < 1) {
    return DEFAULT_PROBE_BATCH_SIZE;
  }
  return Math.min(16, parsed);
}

/**
 * Builds the deterministic staggered probe queue across the Elite 8 models,
 * picking eligible Zero-KYC routes (never paid-gated Cloudflare Workers AI slugs).
 */
export function buildProbeTargets(
  env: VerifierEnv,
  requireConfigured: boolean,
): ProbeTarget[] {
  const targets: ProbeTarget[] = [];

  for (const model of ELITE_MODELS) {
    const sortedRoutes = [...model.routes].sort((a, b) => a.priority - b.priority);

    for (const route of sortedRoutes) {
      if (
        route.provider === 'cloudflare-workers-ai' &&
        !isCardFreeCloudflareSlug(route.upstreamModelId)
      ) {
        continue;
      }
      if (!route.zeroKyc) {
        continue;
      }
      // Prefer instant-pool routes, or user-credential routes only if operator explicitly configured a key
      if (route.requiresUserCredential && !isProviderConfigured(env, route.provider)) {
        continue;
      }
      if (requireConfigured && !isProviderConfigured(env, route.provider)) {
        continue;
      }

      targets.push({ model, route });
      // Pick top eligible route per model in staggered round-robin to keep Free-tier CPU tiny
      break;
    }
  }

  return targets;
}

/**
 * Executes either:
 * - Daily `0 3 * * *` expired-receipt pruning in ReceiptStore (D1 Free / R2), OR
 * - Staggered `every 15 min` authenticity probing (`PROBE_BATCH_SIZE` models/tick)
 *   committing EVERY pass AND fail to the C2SP Merkle log and flushing KV in 1 batched write.
 */
export async function runScheduledTask(
  options: RunScheduledTaskOptions,
): Promise<CronRunSummary> {
  const startedAt = new Date().toISOString();
  const normalizedCron = options.cron.trim();

  if (normalizedCron === CRON_PRUNE_RECEIPTS) {
    const store =
      options.store ??
      createReceiptStore({
        driver: options.env.RECEIPT_STORE_DRIVER ?? 'd1',
        d1: options.env.RECEIPTS_D1,
        r2: options.env.RECEIPTS_R2,
      });
    const deleted = await store.deleteExpiredReceipts(startedAt);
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
      treeSize,
      kvWrites: 0,
    };
  }

  const batchSize = parseBatchSize(options.env.PROBE_BATCH_SIZE);
  const targets =
    options.targetsOverride ?? buildProbeTargets(options.env, !options.invoker);

  const signingKeys =
    options.signingKeys ?? (await resolveSigningKeyMaterial(options.env));
  const publisher = await MerkleAuditPublisher.create({
    env: options.env,
    store: options.store,
    signingKeys,
    dbWriter: options.dbWriter,
    fetchFn: options.fetchFn,
  });

  if (targets.length === 0) {
    return {
      cron: normalizedCron,
      action: 'probe-batch',
      startedAt,
      finishedAt: new Date().toISOString(),
      probesExecuted: 0,
      probesPassed: 0,
      probesFailed: 0,
      quarantinedEvents: 0,
      deletedExpiredReceipts: 0,
      treeSize: await publisher.getReceiptStore().getTreeSize(),
      kvWrites: 0,
    };
  }

  const invoker = options.invoker ?? createUpstreamInvoker(options.env, options.fetchFn);
  const startCursor = publisher.getCursor() % targets.length;
  const count = Math.min(batchSize, targets.length);

  let probesPassed = 0;
  let probesFailed = 0;
  let quarantinedEvents = 0;
  let lastTreeSize: number | null = null;

  for (let i = 0; i < count; i++) {
    const target = targets[(startCursor + i) % targets.length]!;
    const execution = await runModelProbe({
      modelId: target.model.id,
      routeOverride: target.route,
      env: options.env,
      invoker,
      signingKeys,
      maxLogprobProbes: options.maxLogprobProbes ?? 4,
      includeToolProbe: options.includeToolProbe ?? true,
      includeNeedleProbe: options.includeNeedleProbe ?? false,
    });

    const published = await publisher.publishProbeExecution(execution);
    lastTreeSize = published.treeSize;
    if (published.probeResult.passed) {
      probesPassed++;
    } else {
      probesFailed++;
    }
    if (published.quarantineTransition?.action === 'quarantined') {
      quarantinedEvents++;
    }
  }

  publisher.setCursor((startCursor + count) % targets.length);
  const kvWrites = await publisher.flush();

  return {
    cron: normalizedCron,
    action: 'probe-batch',
    startedAt,
    finishedAt: new Date().toISOString(),
    probesExecuted: count,
    probesPassed,
    probesFailed,
    quarantinedEvents,
    deletedExpiredReceipts: 0,
    treeSize: lastTreeSize,
    kvWrites,
  };
}
