import { createReceiptStore } from '@wireseal/db';
import {
  ALL_MODELS,
  computeTrustScore,
  createEmptyPassiveModelMetrics,
  ModelStatusRecordSchema,
  QuantizationSummarySchema,
  type ModelStatusRecord,
  type QuantizationSummary,
  type ReceiptStore,
  type StoredCheckpoint,
  type TrustScoreBreakdown,
  type UpstreamProviderId,
  type VerificationState,
  type WiresealModel,
} from '@wireseal/shared';
import { resolveSigningKeyMaterial, type VerifierSigningKeyMaterial } from '../lib/crypto-keys.js';
import type { FetchLike } from '../lib/upstream-client.js';
import {
  appendReceiptsBatchToMerkleLog,
  DEFAULT_TLOG_ORIGIN,
  KV_MODELS_STATUS_KEY,
} from '../merkle-publisher.js';
import type { CompactionSummary, KVNamespaceLike, VerifierEnv } from '../types.js';

export const KV_CATALOG_LIVE_KEY = 'catalog:live:v2';
export const DEFAULT_COMPACT_BATCH_LIMIT = 500;
export const DEFAULT_RECEIPT_RETENTION_DAYS = 7;

const DAY_MS = 24 * 60 * 60 * 1000;
const STALENESS_CAP_MINUTES = 60;

const SYNCED_CATALOG_PROVIDERS = new Set<UpstreamProviderId>([
  'openrouter',
  'pollinations-byop',
  'nvidia-nim',
  'kilo-gateway',
]);

export interface RunBatchCompactionOptions {
  readonly env: VerifierEnv;
  readonly store?: ReceiptStore;
  readonly signingKeys?: VerifierSigningKeyMaterial;
  readonly fetchFn?: FetchLike;
  readonly batchLimit?: number;
  readonly retentionDays?: number;
  readonly nowMs?: number;
  /** Optional explicit set of receipt IDs known to be active cryptographic challenge receipts. */
  readonly challengeReceiptIds?: ReadonlySet<string>;
}

interface ParsedProviderCatalogEntry {
  readonly ids: ReadonlySet<string>;
  readonly liveChecked: boolean;
}

interface ParsedCatalogLiveV2 {
  readonly providers: ReadonlyMap<UpstreamProviderId, ParsedProviderCatalogEntry>;
  readonly modelLiveOverrides: ReadonlyMap<string, boolean>;
  readonly quantizations: ReadonlyMap<string, QuantizationSummary>;
}

function parseQuantization(raw: unknown): QuantizationSummary | null {
  if (!raw || typeof raw !== 'object') return null;
  const parsed = QuantizationSummarySchema.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

function addQuantizationsFromRecord(
  target: Map<string, QuantizationSummary>,
  record: unknown,
): void {
  if (!record || typeof record !== 'object' || Array.isArray(record)) return;
  for (const [key, value] of Object.entries(record as Record<string, unknown>)) {
    const parsed = parseQuantization(value);
    if (parsed) {
      target.set(key, parsed);
    }
  }
}

function extractStringArray(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null;
  return value.filter((item): item is string => typeof item === 'string' && item.trim().length > 0);
}

/**
 * Defensively parses Gateway's consolidated `catalog:live:v2` KV payload.
 * Supports provider live-ID maps (`providers[p].ids` / `liveIdsByProvider[p]`),
 * per-model `liveAvailable` overrides (`models[id].liveAvailable`), and OpenRouter
 * `/endpoints` quantization summaries (`quantization` / `quantizations` / `endpoints`).
 */
export function parseCatalogLiveV2(rawJson: string | null): ParsedCatalogLiveV2 {
  const providers = new Map<UpstreamProviderId, ParsedProviderCatalogEntry>();
  const modelLiveOverrides = new Map<string, boolean>();
  const quantizations = new Map<string, QuantizationSummary>();

  if (!rawJson) {
    return { providers, modelLiveOverrides, quantizations };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    return { providers, modelLiveOverrides, quantizations };
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { providers, modelLiveOverrides, quantizations };
  }

  const root = parsed as Record<string, unknown>;

  // 1. Provider-keyed live ID lists (`providers` or `liveIdsByProvider` or `liveIds`)
  const providerMaps = [root.providers, root.liveIdsByProvider, root.liveIds];
  for (const mapObj of providerMaps) {
    if (!mapObj || typeof mapObj !== 'object' || Array.isArray(mapObj)) continue;
    for (const [providerId, entry] of Object.entries(mapObj as Record<string, unknown>)) {
      if (!SYNCED_CATALOG_PROVIDERS.has(providerId as UpstreamProviderId)) continue;
      const typedProvider = providerId as UpstreamProviderId;

      const directIds = extractStringArray(entry);
      if (directIds !== null) {
        providers.set(typedProvider, {
          ids: new Set(directIds),
          liveChecked: directIds.length > 0,
        });
        continue;
      }

      if (entry && typeof entry === 'object' && !Array.isArray(entry)) {
        const obj = entry as Record<string, unknown>;
        const ids = extractStringArray(obj.ids) ?? extractStringArray(obj.liveIds) ?? [];
        const source = typeof obj.source === 'string' ? obj.source : undefined;
        const liveChecked =
          source !== undefined
            ? source !== 'fallback-catalog'
            : ids.length > 0 || obj.live === true || typeof obj.syncedAt === 'string';
        providers.set(typedProvider, {
          ids: new Set(ids),
          liveChecked,
        });
      }
    }
  }

  // 2. Per-model live availability & quantization overrides (`models`)
  if (root.models && typeof root.models === 'object' && !Array.isArray(root.models)) {
    for (const [modelId, entry] of Object.entries(root.models as Record<string, unknown>)) {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
      const obj = entry as Record<string, unknown>;
      if (typeof obj.liveAvailable === 'boolean') {
        modelLiveOverrides.set(modelId, obj.liveAvailable);
      } else if (typeof obj.live_available === 'boolean') {
        modelLiveOverrides.set(modelId, obj.live_available);
      }
      const quant = parseQuantization(obj.quantization);
      if (quant) {
        quantizations.set(modelId, quant);
      }
    }
  }

  // 3. Consolidated quantization maps (`quantization`, `quantizations`, `quantizationByModel`, `endpoints`, `openrouterEndpoints`)
  addQuantizationsFromRecord(quantizations, root.quantization);
  addQuantizationsFromRecord(quantizations, root.quantizations);
  addQuantizationsFromRecord(quantizations, root.quantizationByModel);
  addQuantizationsFromRecord(quantizations, root.endpoints);
  addQuantizationsFromRecord(quantizations, root.openrouterEndpoints);

  return { providers, modelLiveOverrides, quantizations };
}

function resolveModelCatalogState(
  model: WiresealModel,
  catalog: ParsedCatalogLiveV2,
): {
  readonly liveAvailable: boolean;
  readonly activeProvider: UpstreamProviderId;
  readonly quantization: QuantizationSummary | null;
} {
  const sortedRoutes = [...model.routes].sort((a, b) => a.priority - b.priority);
  const fallbackProvider = sortedRoutes[0]?.provider ?? 'openrouter';

  // Resolve quantization by canonical model ID or any upstream route ID
  let quantization: QuantizationSummary | null = catalog.quantizations.get(model.id) ?? null;
  if (!quantization) {
    for (const route of sortedRoutes) {
      const hit =
        catalog.quantizations.get(route.upstreamModelId) ??
        catalog.quantizations.get(`${route.provider}:${route.upstreamModelId}`);
      if (hit) {
        quantization = hit;
        break;
      }
    }
  }

  // Determine first live route for activeProvider
  let activeProvider: UpstreamProviderId = fallbackProvider;
  for (const route of sortedRoutes) {
    const providerCatalog = catalog.providers.get(route.provider);
    if (!providerCatalog || !providerCatalog.liveChecked) {
      activeProvider = route.provider;
      break;
    }
    if (providerCatalog.ids.has(route.upstreamModelId)) {
      activeProvider = route.provider;
      break;
    }
  }

  // Direct per-model liveAvailable override wins when present
  const directOverride = catalog.modelLiveOverrides.get(model.id);
  if (directOverride !== undefined) {
    return {
      liveAvailable: directOverride,
      activeProvider,
      quantization,
    };
  }

  // Otherwise match Gateway's `isModelLiveAvailable` semantics across all routes
  let anyLiveSyncedProviderChecked = false;
  for (const route of sortedRoutes) {
    if (!SYNCED_CATALOG_PROVIDERS.has(route.provider)) {
      if (model.accessMode === 'free-byok') {
        return { liveAvailable: true, activeProvider: route.provider, quantization };
      }
      continue;
    }
    const providerCatalog = catalog.providers.get(route.provider);
    if (!providerCatalog || !providerCatalog.liveChecked) {
      continue;
    }
    anyLiveSyncedProviderChecked = true;
    if (providerCatalog.ids.has(route.upstreamModelId)) {
      return { liveAvailable: true, activeProvider: route.provider, quantization };
    }
  }

  return {
    liveAvailable: !anyLiveSyncedProviderChecked,
    activeProvider,
    quantization,
  };
}

/**
 * Loads existing V3.0 `ModelStatusRecord` entries from `models:status:latest` defensively.
 * Legacy V2 `ModelStatusSnapshot` entries that do not match `ModelStatusRecordSchema` are skipped.
 */
export async function loadModelStatusRecords(
  kv: KVNamespaceLike | undefined,
): Promise<Record<string, ModelStatusRecord>> {
  if (!kv) return {};
  let raw: string | null = null;
  try {
    raw = await kv.get(KV_MODELS_STATUS_KEY, 'text');
  } catch {
    return {};
  }
  if (!raw) return {};

  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return {};
    }
    const result: Record<string, ModelStatusRecord> = {};
    for (const [modelId, value] of Object.entries(parsed as Record<string, unknown>)) {
      const checked = ModelStatusRecordSchema.safeParse(value);
      if (checked.success) {
        result[modelId] = checked.data;
      }
    }
    return result;
  } catch {
    return {};
  }
}

interface LatestReceiptSummary {
  readonly receiptId: string;
  readonly issuedAt: string;
}

async function queryLatestReceiptsByModelFromD1(
  env: VerifierEnv,
  sinceIso: string,
  nowIso: string,
): Promise<Map<string, LatestReceiptSummary>> {
  const map = new Map<string, LatestReceiptSummary>();
  if (!env.RECEIPTS_D1) return map;

  try {
    const res = await env.RECEIPTS_D1
      .prepare(
        `SELECT model_served, receipt_id, issued_at
         FROM receipts
         WHERE issued_at >= ? AND expires_at > ?
         ORDER BY issued_at DESC`,
      )
      .bind(sinceIso, nowIso)
      .all<{ readonly model_served: string; readonly receipt_id: string; readonly issued_at: string }>();

    for (const row of res.results ?? []) {
      if (!row.model_served || !row.receipt_id || !row.issued_at) continue;
      if (!map.has(row.model_served)) {
        map.set(row.model_served, {
          receiptId: row.receipt_id,
          issuedAt: row.issued_at,
        });
      }
    }
  } catch {
    // Non-fatal: fall back to newly compacted batch + preserved KV metadata
  }
  return map;
}

function applyHonestStalenessToChallengeScore(
  existingScore: TrustScoreBreakdown,
  latestReceiptAtIso: string,
  nowMs: number,
): TrustScoreBreakdown {
  const receiptMs = Date.parse(latestReceiptAtIso);
  if (!Number.isFinite(receiptMs)) {
    return existingScore;
  }
  const stalenessMinutes = Math.max(0, (nowMs - receiptMs) / 60_000);
  if (stalenessMinutes <= STALENESS_CAP_MINUTES || existingScore.cappedByCircuitBreaker) {
    return existingScore;
  }

  return computeTrustScore({
    proofTier: existingScore.proofTier,
    passRate7d: existingScore.fidelityScore / 35,
    toolCallF1: Math.min(1, existingScore.integrityScore / 10),
    needleRecallScore: existingScore.integrityScore >= 15 ? 1 : 0,
    zeroSilentFallbackClean: existingScore.integrityScore >= 5,
    stalenessMinutes,
    merkleLogConsistent: existingScore.transparencyScore >= 5,
    latestProbeFailed: false,
    quarantined: false,
  });
}

/**
 * Zero-Token 15-Minute Batch C2SP Merkle Compactor & Passive Telemetry Publisher.
 *
 * Strictly obeys 100% `$0` Operator AI Spend (0 AI tokens invoked):
 * 1. Pulls up to 500 un-merklized persisted receipts from D1 (`listUnmerklizedReceipts(500)`).
 * 2. Appends each receipt's canonical leaf hash to the real C2SP `tlog-tiles` Merkle log,
 *    signs a real Ed25519 `StoredCheckpoint`, and marks receipts merklized (`markReceiptsMerklized`).
 * 3. Prunes receipts older than 7 days (`pruneExpiredReceipts`) to stay well under D1 Free 5GB.
 * 4. Aggregates real 24h passive telemetry (`getPassiveMetrics24h`) + real incidents (`listIncidents(50)`).
 * 5. Reads Gateway's consolidated `catalog:live:v2` from `GATEWAY_KV` and constructs an honest
 *    `Record<string, ModelStatusRecord>` across all 26 curated models (`trustScore: null` when
 *    `'catalog-live'`, `'traffic-observed'`, or `'offline'` — NEVER fabricates `85/100`!).
 * 6. Writes ONE consolidated KV key `models:status:latest` (`96` writes/day << KV Free 1,000/day).
 */
export async function runBatchCompaction(
  options: RunBatchCompactionOptions,
): Promise<CompactionSummary> {
  const nowMs = options.nowMs ?? Date.now();
  const startedAt = new Date(nowMs).toISOString();
  const batchLimit = Math.max(1, Math.min(500, options.batchLimit ?? DEFAULT_COMPACT_BATCH_LIMIT));
  const retentionDays = Math.max(1, options.retentionDays ?? DEFAULT_RECEIPT_RETENTION_DAYS);
  const origin = options.env.TLOG_ORIGIN?.trim() || DEFAULT_TLOG_ORIGIN;

  const store =
    options.store ??
    createReceiptStore({
      driver: options.env.RECEIPT_STORE_DRIVER ?? 'd1',
      d1: options.env.RECEIPTS_D1,
      r2: options.env.RECEIPTS_R2,
    });

  // 1. Pull up to 500 un-merklized receipts ordered oldest-first
  const unmerklized = await store.listUnmerklizedReceipts(batchLimit);

  // 2. Append canonical leaves to real C2SP tlog-tiles, sign Ed25519 checkpoint, & mark merklized
  let receiptsCompacted = 0;
  let treeSize: number;
  let checkpoint: StoredCheckpoint | null;
  let checkpointUpdated = false;

  if (unmerklized.length > 0) {
    const signingKeys = options.signingKeys ?? (await resolveSigningKeyMaterial(options.env));
    const batchResult = await appendReceiptsBatchToMerkleLog({
      store,
      receipts: unmerklized.map((item) => item.receipt),
      signingKeys,
      origin,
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
    receiptsCompacted = batchResult.appendedCount;
    treeSize = batchResult.treeSize;
    checkpoint = batchResult.checkpoint;
    checkpointUpdated = batchResult.appendedCount > 0;
  } else {
    [treeSize, checkpoint] = await Promise.all([
      store.getTreeSize(),
      store.getCheckpoint(origin),
    ]);
  }

  // 3. Prune receipts older than 7 days to stay cleanly inside D1 Free 5GB
  const retentionCutoffIso = new Date(nowMs - retentionDays * DAY_MS).toISOString();
  const receiptsPruned = await store.pruneExpiredReceipts(retentionCutoffIso);

  // 4. Aggregate real 24h passive telemetry & real incidents from D1 + read KV catalog/existing status
  const since24hIso = new Date(nowMs - DAY_MS).toISOString();
  const [passiveByModel, incidents, existingRecords, rawCatalogJson, latestFromD1] =
    await Promise.all([
      store.getPassiveMetrics24h(since24hIso),
      store.listIncidents(50),
      loadModelStatusRecords(options.env.GATEWAY_KV),
      options.env.GATEWAY_KV
        ? options.env.GATEWAY_KV.get(KV_CATALOG_LIVE_KEY, 'text').catch(() => null)
        : Promise.resolve(null),
      queryLatestReceiptsByModelFromD1(options.env, since24hIso, startedAt),
    ]);

  // Also index latest receipt per model from the newly compacted batch (covers InMemoryReceiptStore)
  const latestByModel = new Map<string, LatestReceiptSummary>(latestFromD1);
  for (const item of unmerklized) {
    const r = item.receipt;
    const issuedMs = Date.parse(r.issuedAt);
    if (Number.isFinite(issuedMs) && issuedMs < nowMs - DAY_MS) continue;
    const prev = latestByModel.get(r.modelServed);
    if (!prev || Date.parse(r.issuedAt) >= Date.parse(prev.issuedAt)) {
      latestByModel.set(r.modelServed, {
        receiptId: r.receiptId,
        issuedAt: r.issuedAt,
      });
    }
  }

  // 5. Build honest Record<string, ModelStatusRecord> across all 26 curated models
  const catalog = parseCatalogLiveV2(rawCatalogJson);
  const records: Record<string, ModelStatusRecord> = {};
  const stateCounts: Record<VerificationState, number> = {
    'catalog-live': 0,
    'traffic-observed': 0,
    'challenge-verified': 0,
    offline: 0,
  };

  const challengeCutoffMs = nowMs - DAY_MS;

  for (const model of ALL_MODELS) {
    const { liveAvailable, activeProvider, quantization } = resolveModelCatalogState(model, catalog);
    const passive = passiveByModel[model.id] ?? createEmptyPassiveModelMetrics();
    const existing = existingRecords[model.id];
    const latestFromStore = latestByModel.get(model.id);

    // Verify if a real persisted challenge probe receipt exists within 24h
    let validChallengeRecord: {
      readonly receiptId: string;
      readonly receiptAt: string;
      readonly trustScore: TrustScoreBreakdown | null;
    } | null = null;

    if (
      existing &&
      existing.verificationState === 'challenge-verified' &&
      existing.latestReceiptId &&
      existing.latestReceiptAt
    ) {
      const challengeMs = Date.parse(existing.latestReceiptAt);
      if (Number.isFinite(challengeMs) && challengeMs >= challengeCutoffMs) {
        const persistedChallenge = await store.getReceipt(existing.latestReceiptId);
        if (persistedChallenge) {
          validChallengeRecord = {
            receiptId: persistedChallenge.receiptId,
            receiptAt: persistedChallenge.issuedAt,
            trustScore: existing.trustScore
              ? applyHonestStalenessToChallengeScore(
                  existing.trustScore,
                  persistedChallenge.issuedAt,
                  nowMs,
                )
              : null,
          };
        }
      }
    }

    // Also detect newly compacted receipts explicitly flagged as challenge receipts
    if (!validChallengeRecord && options.challengeReceiptIds && options.challengeReceiptIds.size > 0) {
      const matchingChallenge = unmerklized
        .filter(
          (item) =>
            item.receipt.modelServed === model.id &&
            options.challengeReceiptIds!.has(item.receiptId) &&
            Date.parse(item.receipt.issuedAt) >= challengeCutoffMs,
        )
        .sort((a, b) => Date.parse(b.receipt.issuedAt) - Date.parse(a.receipt.issuedAt))[0];

      if (matchingChallenge) {
        const stalenessMinutes = Math.max(
          0,
          (nowMs - Date.parse(matchingChallenge.receipt.issuedAt)) / 60_000,
        );
        const passed =
          matchingChallenge.receipt.silentSwapDetected !== true &&
          matchingChallenge.receipt.toolCallSafety !== 'blocked-undeclared' &&
          matchingChallenge.receipt.toolCallSafety !== 'malformed-json';
        validChallengeRecord = {
          receiptId: matchingChallenge.receiptId,
          receiptAt: matchingChallenge.receipt.issuedAt,
          trustScore: computeTrustScore({
            proofTier: matchingChallenge.receipt.proofTier,
            passRate7d: passed ? 1 : 0,
            toolCallF1:
              matchingChallenge.receipt.toolCallSafety === 'schema-valid'
                ? 1
                : matchingChallenge.receipt.toolCallSafety === 'no-tools' ||
                    matchingChallenge.receipt.toolCallSafety === undefined
                  ? passed
                    ? 1
                    : 0
                  : 0,
            needleRecallScore: passed ? 1 : 0,
            zeroSilentFallbackClean: matchingChallenge.receipt.silentSwapDetected !== true,
            stalenessMinutes,
            merkleLogConsistent: true,
            latestProbeFailed: !passed,
            quarantined: false,
          }),
        };
      }
    }

    let verificationState: VerificationState;
    if (!liveAvailable) {
      verificationState = 'offline';
    } else if (validChallengeRecord !== null) {
      verificationState = 'challenge-verified';
    } else if (passive.observedCalls24h > 0) {
      verificationState = 'traffic-observed';
    } else {
      verificationState = 'catalog-live';
    }

    // NEVER fabricate 85/100: only genuine active challenge-verified models carry a TrustScore!
    const trustScore: TrustScoreBreakdown | null =
      verificationState === 'challenge-verified' ? (validChallengeRecord?.trustScore ?? null) : null;

    let latestReceiptId: string | null = null;
    let latestReceiptAt: string | null = null;

    if (latestFromStore) {
      latestReceiptId = latestFromStore.receiptId;
      latestReceiptAt = latestFromStore.issuedAt;
    }
    if (
      validChallengeRecord &&
      (!latestReceiptAt ||
        Date.parse(validChallengeRecord.receiptAt) >= Date.parse(latestReceiptAt))
    ) {
      latestReceiptId = validChallengeRecord.receiptId;
      latestReceiptAt = validChallengeRecord.receiptAt;
    }
    if (!latestReceiptId && existing?.latestReceiptId && passive.observedCalls24h > 0) {
      latestReceiptId = existing.latestReceiptId;
      latestReceiptAt = existing.latestReceiptAt ?? passive.lastObservedAt;
    }
    if (!latestReceiptAt && passive.lastObservedAt) {
      latestReceiptAt = passive.lastObservedAt;
    }

    const record = ModelStatusRecordSchema.parse({
      modelId: model.id,
      liveAvailable,
      verificationState,
      trustScore,
      passive,
      quantization,
      latestReceiptId,
      latestReceiptAt,
      activeProvider,
    });

    records[model.id] = record;
    stateCounts[verificationState]++;
  }

  // 6. Write ONE consolidated KV key `models:status:latest` (96 writes/day << 1,000 KV Free cap!)
  let kvWrites = 0;
  if (options.env.GATEWAY_KV) {
    await options.env.GATEWAY_KV.put(KV_MODELS_STATUS_KEY, JSON.stringify(records));
    kvWrites = 1;
  }

  return {
    startedAt,
    finishedAt: new Date().toISOString(),
    receiptsCompacted,
    receiptsPruned,
    treeSize,
    checkpointUpdated,
    checkpoint,
    modelsPublished: Object.keys(records).length,
    incidentsObserved: incidents.length,
    kvWrites,
    stateCounts,
  };
}
