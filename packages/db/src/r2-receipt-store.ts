// SPDX-License-Identifier: AGPL-3.0-only
import {
  createCompactionWindowAccumulator,
  createRouteMetricsAccumulator,
  DEFAULT_RECEIPT_TTL_SECONDS,
  extractIncidentsFromReceipts,
  isNewerChallenge,
  WiresealReceiptSchema,
  type CompactionWindowSummary24h,
  type CompactionWindowSample,
  type ReceiptRouteMetrics,
  type HourlyMetricBucket,
  type IncidentFilter,
  type IncidentRecord,
  type MerkleReceiptUpdate,
  type ModelChallengeState,
  type NewLogEntry,
  type PassiveModelMetrics,
  type ReceiptStore,
  type StoredCheckpoint,
  type StoredLogEntry,
  type StoredReceiptRecord,
  type TileBatchEntry,
  type WiresealReceipt,
} from '@wireseal/shared';
import { isCheckpointRetry } from './checkpoint.js';

/**
 * Minimal structural subset of Cloudflare Workers R2Bucket bindings.
 * V2/V3-ready drop-in adapter enabled by setting RECEIPT_STORE_DRIVER=r2.
 */
export interface R2ObjectBodyLike {
  readonly key: string;
  readonly etag?: string;
  text(): Promise<string>;
  arrayBuffer(): Promise<ArrayBuffer>;
}

export interface R2ListEntryLike {
  readonly key: string;
}

export interface R2ListResultLike {
  readonly objects: readonly R2ListEntryLike[];
  readonly truncated: boolean;
  readonly cursor?: string;
}

export interface R2PutOptionsLike {
  readonly onlyIf?: {
    readonly etagMatches?: string;
    readonly etagDoesNotMatch?: string;
  };
  readonly httpMetadata?: {
    readonly contentType?: string;
    readonly cacheControl?: string;
  };
  readonly customMetadata?: Record<string, string>;
}

export interface R2ListOptionsLike {
  readonly prefix?: string;
  readonly startAfter?: string;
  readonly cursor?: string;
  readonly limit?: number;
}

export interface R2BucketLike {
  get(key: string, options?: { range: { offset: number; length: number } }): Promise<R2ObjectBodyLike | null>;
  put(
    key: string,
    value: string | ArrayBuffer | ArrayBufferView,
    options?: R2PutOptionsLike,
  ): Promise<unknown>;
  delete(keys: string | string[]): Promise<void>;
  list(options?: R2ListOptionsLike): Promise<R2ListResultLike>;
}

interface StoredReceiptEnvelope {
  readonly receipt: WiresealReceipt;
  /** Identifies the index write that owns this envelope, outside the signed payload. */
  readonly indexVersion?: string;
  readonly createdAt?: string;
  readonly expiresAt: string;
}

// Keep only the scalars needed for exact rolling medians and partial boundary
// hours. Receipt IDs make retries, TTL changes and replacements idempotent.
type HourMetrics = Record<
  string,
  readonly [
    model: string,
    issuedAt: string,
    expiresMs: number,
    ttft: number | null,
    tokensPerSecond: number | null,
    swap: boolean,
    safety: string | null,
    provider?: string, // Older hourly indexes omit this column and cannot attribute routes.
  ]
>;
type HourIncidents = Record<string, { expiresMs: number; incidents: IncidentRecord[] }>;

const INDEX_META = 'meta/receipt-index-v1/';
const LEGACY_INDEX_READY = INDEX_META + 'ready';
const RECEIPT_INDEX_READY = INDEX_META + 'utc/ready';
// Readers can encounter the repair pointer before its writer has dispatched the envelope.
const INDEX_INTENT_GRACE_MS = 5 * 60_000;

function utc(iso: string): string {
  return new Date(iso).toISOString();
}

function hourOf(iso: string): string {
  return utc(iso).slice(0, 13);
}

function expiryKey({ receipt, expiresAt }: StoredReceiptEnvelope): string {
  return `expiry/${utc(expiresAt)}/${receipt.receiptId}`;
}

function statusKey({ receipt, createdAt }: StoredReceiptEnvelope): string {
  const issued = utc(receipt.issuedAt);
  return receipt.merkleIndex == null
    ? `pending/${issued}/${createdAt ?? issued}/${receipt.receiptId}`
    : `retention/${issued}/${receipt.receiptId}`;
}

function metricTuple({ receipt: r, expiresAt }: StoredReceiptEnvelope): HourMetrics[string] {
  const elapsed =
    r.latencyMs && r.ttftMs !== null && r.latencyMs > r.ttftMs
      ? r.latencyMs - r.ttftMs
      : r.latencyMs;
  const tps = elapsed && r.completionTokens ? (r.completionTokens / elapsed) * 1000 : null;
  return [
    r.modelServed,
    r.issuedAt,
    Date.parse(expiresAt),
    r.ttftMs,
    tps,
    r.silentSwapDetected === true,
    r.toolCallSafety ?? null,
    r.upstreamProvider,
  ];
}

interface TreeStateEnvelope {
  /** Old indexes use the original deterministic key. New entries are immutable per writer. */
  readonly entryKeys?: readonly string[];
  readonly treeSize: number;
  readonly receiptIds: readonly string[];
}

const SAFE_RECEIPT_ID_REGEX = /^rcpt_[A-Za-z0-9_-]{16,64}$/;
const SAFE_TILE_PATH_REGEX = /^[A-Za-z0-9_./-]+$/;
const SAFE_SHARD_ID_REGEX = /^[A-Za-z0-9_-]{1,64}$/;
const SAFE_SHARD_KEY_REGEX = /^shards\/[A-Za-z0-9_./-]+\.ndjson$/;
const TREE_STATE_KEY = 'meta/tree-state.json';
const LATEST_CHECKPOINT_KEY = 'checkpoints/_latest.json';
const R2_DELETE_BATCH_SIZE = 1000;

export const MAX_R2_SHARD_BATCH_SIZE = 1000;

export interface R2ReceiptShardPutOptions {
  readonly ttlSeconds?: number;
  readonly shardId?: string;
  readonly nowIso?: string;
}

export interface R2ReceiptShardWriteResult {
  readonly shardKey: string;
  readonly shardKeys: readonly string[];
  readonly receiptCount: number;
  readonly shardCount: number;
  readonly expiresAt: string;
}

function generateShardId(): string {
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  let hex = '';
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i]!.toString(16).padStart(2, '0');
  }
  return hex;
}

function assertSafeShardKey(shardKey: string): void {
  if (!shardKey || shardKey.includes('..') || !SAFE_SHARD_KEY_REGEX.test(shardKey)) {
    throw new Error(`Invalid receipt shardKey: ${shardKey}`);
  }
}

function normalizeShardId(shardId?: string): string {
  if (!shardId) return generateShardId();
  const trimmed = shardId.trim();
  if (!SAFE_SHARD_ID_REGEX.test(trimmed)) {
    throw new Error(`Invalid shardId: ${shardId}`);
  }
  return trimmed;
}

function utcDatePartitionFromIso(iso: string): string {
  const parsedMs = Date.parse(iso);
  if (Number.isFinite(parsedMs)) {
    return new Date(parsedMs).toISOString().slice(0, 10);
  }
  return new Date().toISOString().slice(0, 10);
}

function assertSafeTilePath(tilePath: string): void {
  if (
    !tilePath ||
    tilePath.startsWith('/') ||
    tilePath.includes('..') ||
    !SAFE_TILE_PATH_REGEX.test(tilePath)
  ) {
    throw new Error(`Invalid tilePath: ${tilePath}`);
  }
}

function receiptKey(receiptId: string): string {
  if (!SAFE_RECEIPT_ID_REGEX.test(receiptId)) {
    throw new Error(`Invalid receiptId: ${receiptId}`);
  }
  return `receipts/${receiptId}.json`;
}

function readEnvelopeData(text: string): Partial<StoredReceiptEnvelope> | null {
  try {
    const value: unknown = JSON.parse(text);
    return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
  } catch {
    return null;
  }
}

/** Validate the object key separately from the contents before following any index. */
function parseEnvelope(
  value: Partial<StoredReceiptEnvelope> | null,
  key: string,
): StoredReceiptEnvelope | null {
  if (!value || typeof value.expiresAt !== 'string' || !Number.isFinite(Date.parse(value.expiresAt))) return null;
  if (value.createdAt != null &&
      (typeof value.createdAt !== 'string' || !Number.isFinite(Date.parse(value.createdAt)))) return null;
  const parsed = WiresealReceiptSchema.safeParse(value.receipt);
  if (!parsed.success || !SAFE_RECEIPT_ID_REGEX.test(parsed.data.receiptId) ||
      key !== receiptKey(parsed.data.receiptId)) return null;
  return {
    receipt: parsed.data, expiresAt: value.expiresAt,
    ...(value.createdAt ? { createdAt: value.createdAt } : {}),
    ...(typeof value.indexVersion === 'string' ? { indexVersion: value.indexVersion } : {}),
  };
}

async function readEnvelope(obj: R2ObjectBodyLike, id: string): Promise<StoredReceiptEnvelope | null> {
  // Propagate transport failures. Isolate only damaged stored data.
  return parseEnvelope(readEnvelopeData(await obj.text()), receiptKey(id));
}

function logEntryKey(merkleIndex: number): string {
  return `entries/${String(merkleIndex).padStart(12, '0')}.json`;
}

function checkpointKey(origin: string): string {
  return `checkpoints/${encodeURIComponent(origin)}.json`;
}

/**
 * V2/V3-ready Cloudflare R2 implementation of ReceiptStore.
 */
export class R2ReceiptStore implements ReceiptStore {
  constructor(private readonly bucket: R2BucketLike) {}

  private async *listKeys(
    prefix: string,
    limit = 256,
    startAfter?: string,
  ): AsyncGenerator<string> {
    let cursor: string | undefined;
    for (;;) {
      const page = await this.bucket.list({
        prefix,
        limit,
        ...(cursor ? { cursor } : { startAfter }),
      });
      for (const item of page.objects) yield item.key;
      if (!page.truncated) return;
      if (!page.cursor || page.cursor === cursor) throw new Error('R2 list cursor did not advance');
      cursor = page.cursor;
    }
  }

  /** Re-evaluate the change against the winning object after an ETag race. */
  private async updateJson<T>(
    key: string,
    change: (previous?: T) => T | undefined,
  ): Promise<boolean> {
    for (let attempt = 0; attempt < 8; attempt++) {
      const obj = await this.bucket.get(key);
      const next = change(obj ? (JSON.parse(await obj.text()) as T) : undefined);
      if (next === undefined) return false;
      const written = await this.bucket.put(key, JSON.stringify(next), {
        onlyIf: obj?.etag ? { etagMatches: obj.etag } : { etagDoesNotMatch: '*' },
        httpMetadata: { contentType: 'application/json; charset=utf-8' },
      });
      if (written !== null) return true;
    }
    throw new Error(`Concurrent R2 updates exhausted retries for ${key}`);
  }

  async putModelChallengeState(state: ModelChallengeState): Promise<boolean> {
    const key = `challenges/${encodeURIComponent(state.modelId)}.json`;
    return this.updateJson<ModelChallengeState>(key, (previous) =>
      isNewerChallenge(state, previous) ? state : undefined,
    );
  }

  async getModelChallengeStates(sinceIso: string): Promise<readonly ModelChallengeState[]> {
    const since = Date.parse(sinceIso);
    const states: ModelChallengeState[] = [];
    for await (const key of this.listKeys('challenges/')) {
      const obj = await this.bucket.get(key);
      if (!obj) continue;
      const state = JSON.parse(await obj.text()) as ModelChallengeState;
      if (Date.parse(state.issuedAt) >= since) states.push(state);
    }
    return states;
  }

  private ready = false;
  private needsExpiryMigration = false;
  private checkedForLegacy = false;
  private initializing?: Promise<number>;

  // The marker is written only after all pre-index envelopes have been visited.
  // A restart can safely repeat the paginated backfill, including a partial delete.
  private async ensureIndexes(expireBefore?: string): Promise<number> {
    if (this.ready) return 0;
    if (this.initializing) {
      await this.initializing;
      return 0;
    }
    this.initializing = this.backfillIndexes(expireBefore);
    try {
      return await this.initializing;
    } finally {
      this.initializing = undefined;
    }
  }

  private async backfillIndexes(expireBefore?: string): Promise<number> {
    let initialized = false;
    let utcExpiries = false;
    let pendingWrites = false;
    for await (const key of this.listKeys(INDEX_META)) {
      if (key === RECEIPT_INDEX_READY || key === LEGACY_INDEX_READY) {
        initialized = true;
        if (key === RECEIPT_INDEX_READY) utcExpiries = true;
        continue;
      }
      // Legacy pointers are just the ID. A separate version per write prevents
      // an older retry from acknowledging a concurrent replacement's intent.
      const [id, version] = key.slice(INDEX_META.length).split('/');
      if (!id || !SAFE_RECEIPT_ID_REGEX.test(id)) continue;
      const obj = await this.bucket.get(receiptKey(id));
      const envelope = obj ? await readEnvelope(obj, id) : null;
      if (obj && !envelope) continue;
      if (version) {
        const startedAt = Number(version.split('-')[0]);
        if (envelope?.indexVersion !== version && Date.now() - startedAt < INDEX_INTENT_GRACE_MS) {
          pendingWrites = true;
          continue;
        }
        const intent = await this.bucket.get(key);
        if (!intent) continue;
        const previousHour = await intent.text();
        if (/^\d{4}-\d{2}-\d{2}T\d{2}$/.test(previousHour)) {
          await this.removeFromHour(id, previousHour, true);
        }
      }
      if (envelope) await this.indexEnvelope(envelope);
      await this.bucket.delete(key);
    }
    if (initialized) {
      this.needsExpiryMigration = !utcExpiries;
      this.ready = !pendingWrites;
      return 0;
    }

    let complete = true;
    let deleted = 0;
    const expired: string[] = [];
    for await (const key of this.listKeys('receipts/')) {
      const obj = await this.bucket.get(key);
      if (!obj) continue;
      const data = readEnvelopeData(await obj.text());
      const envelope = parseEnvelope(data, key);
      if (!envelope) {
        // Old opaque objects can still be cleaned up once their explicit TTL elapses.
        if (expireBefore && typeof data?.expiresAt === 'string' &&
            Date.parse(data.expiresAt) <= Date.parse(expireBefore)) {
          expired.push(key);
          if (expired.length === R2_DELETE_BATCH_SIZE) {
            deleted += await this.deleteReceiptKeys(expired.splice(0));
          }
        } else {
          complete = false;
        }
        continue;
      }
      await this.indexEnvelope(envelope);
    }
    deleted += await this.deleteReceiptKeys(expired);
    if (complete) {
      await this.bucket.put(RECEIPT_INDEX_READY, '');
      this.ready = !pendingWrites;
    }
    return deleted;
  }

  private async removeFromHour(id: string, hour: string, includeIncidents: boolean): Promise<void> {
    const remove = (records?: Record<string, unknown>) => {
      if (!records || !Object.hasOwn(records, id)) return undefined;
      delete records[id];
      return records;
    };
    await Promise.all([
      this.updateJson(`metrics/${hour}.json`, remove),
      includeIncidents && this.updateJson(`incidents/${hour}.json`, remove),
    ]);
  }

  private async updateHour(envelope: StoredReceiptEnvelope, remove = false): Promise<void> {
    const { receipt, expiresAt } = envelope;
    const id = receipt.receiptId;
    const hour = hourOf(receipt.issuedAt);
    const incidents = extractIncidentsFromReceipts([receipt]);
    if (remove) return this.removeFromHour(id, hour, incidents.length > 0);
    await Promise.all([
      this.updateJson<HourMetrics>(`metrics/${hour}.json`, (metrics = {}) => {
        metrics[id] = metricTuple(envelope);
        return metrics;
      }),
      incidents.length &&
        this.updateJson<HourIncidents>(`incidents/${hour}.json`, (records = {}) => {
          records[id] = { expiresMs: Date.parse(expiresAt), incidents };
          return records;
        }),
    ]);
  }

  private async indexEnvelope(envelope: StoredReceiptEnvelope): Promise<void> {
    if (envelope.receipt.upstreamProvider === 'wireseal-sandbox') {
      await this.bucket.put(expiryKey(envelope), '');
      return;
    }
    await Promise.all([
      this.bucket.put(statusKey(envelope), ''),
      this.bucket.put(expiryKey(envelope), ''),
      this.updateHour(envelope),
    ]);
  }

  private async writeEnvelope(envelope: StoredReceiptEnvelope): Promise<void> {
    await this.bucket.put(receiptKey(envelope.receipt.receiptId), JSON.stringify(envelope), {
      httpMetadata: {
        contentType: 'application/json; charset=utf-8',
        cacheControl: 'public, max-age=3600',
      },
      customMetadata: { expiresAt: envelope.expiresAt },
    });
  }

  async putReceipt(
    receipt: WiresealReceipt,
    ttlSeconds = DEFAULT_RECEIPT_TTL_SECONDS,
  ): Promise<void> {
    const validated = WiresealReceiptSchema.parse(receipt);
    // Never backfill a populated bucket on the request path. Only an empty
    // namespace can be marked ready without reading historical envelopes.
    if (!this.ready && !this.checkedForLegacy) {
      const first = await this.bucket.list({ prefix: 'receipts/', limit: 1 });
      if (!first.objects.length && !first.truncated) {
        await this.bucket.put(RECEIPT_INDEX_READY, '');
        this.ready = true;
      }
      this.checkedForLegacy = true;
    }
    const nowIso = new Date().toISOString();
    const expiresAt = new Date(Date.now() + Math.max(1, ttlSeconds) * 1000).toISOString();
    const key = receiptKey(validated.receiptId);

    const existingObj = await this.bucket.get(key);
    let mergedReceipt = validated;
    let createdAt = nowIso;
    const existing = existingObj ? await readEnvelope(existingObj, validated.receiptId) : null;
    if (existing) {
      createdAt = existing.createdAt ?? nowIso;
      if (
        (mergedReceipt.merkleIndex === undefined || mergedReceipt.merkleIndex === null) &&
        existing.receipt.merkleIndex !== undefined &&
        existing.receipt.merkleIndex !== null
      ) {
        mergedReceipt = {
          ...mergedReceipt,
          merkleIndex: existing.receipt.merkleIndex,
          ...(existing.receipt.merkleRoot !== undefined && existing.receipt.merkleRoot !== null
            ? { merkleRoot: existing.receipt.merkleRoot }
            : {}),
        };
      }
    }

    const indexVersion = `${Date.now()}-${generateShardId()}`;
    const envelope: StoredReceiptEnvelope = { receipt: mergedReceipt, indexVersion, createdAt, expiresAt };
    // Persist the intent before the first ambiguous write. The prior hour is
    // sufficient to remove obsolete samples, even if the old receipt is gone.
    const intent = `${INDEX_META}${validated.receiptId}/${indexVersion}`;
    await this.bucket.put(intent, existing ? hourOf(existing.receipt.issuedAt) : '');
    try {
      await this.writeEnvelope(envelope);
      if (existing) {
        const obsolete = [expiryKey(existing), statusKey(existing)].filter(
          (key) => key !== expiryKey(envelope) && key !== statusKey(envelope),
        );
        if (obsolete.length) await this.bucket.delete(obsolete);
        if (
          existing.receipt.issuedAt !== mergedReceipt.issuedAt ||
          existing.receipt.upstreamProvider !== mergedReceipt.upstreamProvider ||
          existing.receipt.silentSwapDetected !== mergedReceipt.silentSwapDetected ||
          existing.receipt.toolCallSafety !== mergedReceipt.toolCallSafety
        ) {
          await this.updateHour(existing, true);
        }
      }
      await this.indexEnvelope(envelope);
      await this.bucket.delete(intent);
    } catch (error) {
      this.ready = false;
      throw error;
    }
  }

  async getReceipt(receiptId: string): Promise<WiresealReceipt | null> {
    if (!SAFE_RECEIPT_ID_REGEX.test(receiptId)) {
      return null;
    }
    const obj = await this.bucket.get(receiptKey(receiptId));
    if (!obj) return null;

    const envelope = await readEnvelope(obj, receiptId);
    return envelope && Date.parse(envelope.expiresAt) > Date.now() ? envelope.receipt : null;
  }

  async getReceiptsByIds(receiptIds: readonly string[]): Promise<Map<string, WiresealReceipt>> {
    const result = new Map<string, WiresealReceipt>();
    const uniqueIds = [...new Set(receiptIds.filter((id) => id.length > 0))];
    if (uniqueIds.length === 0) return result;

    const loaded = await Promise.all(uniqueIds.map((id) => this.getReceipt(id)));
    for (const receipt of loaded) {
      if (receipt) {
        result.set(receipt.receiptId, receipt);
      }
    }
    return result;
  }

  private async migrateExpiryIndex(): Promise<void> {
    // Legacy backfills used the envelope's raw offset timestamp. Migrate
    // just the expiry keys once so early exit remains safe on future runs.
    for await (const key of this.listKeys('expiry/', 1000)) {
      const [, timestamp, id] = key.split('/');
      if (!timestamp || !id || !SAFE_RECEIPT_ID_REGEX.test(id) || !Number.isFinite(Date.parse(timestamp))) continue;
      const canonical = `expiry/${utc(timestamp)}/${id}`;
      if (key !== canonical) {
        await this.bucket.put(canonical, '');
        await this.bucket.delete(key);
      }
    }
    await this.bucket.put(RECEIPT_INDEX_READY, '');
    this.needsExpiryMigration = false;
  }

  async deleteExpiredReceipts(nowIso = new Date().toISOString()): Promise<number> {
    const legacy = await this.ensureIndexes(nowIso);
    if (this.needsExpiryMigration) await this.migrateExpiryIndex();
    return legacy + (await this.pruneIndex('expiry/', utc(nowIso)));
  }

  // Lexicographic UTC keys let us stop at the very first retained object.
  private async pruneIndex(prefix: 'expiry/' | 'retention/', cutoff: string): Promise<number> {
    let count = 0;
    for await (const key of this.listKeys(prefix)) {
      const [, timestamp, id] = key.split('/');
      if (!timestamp || !id || !SAFE_RECEIPT_ID_REGEX.test(id)) continue;
      if (!Number.isFinite(Date.parse(timestamp))) continue;
      if (prefix === 'expiry/' ? timestamp > cutoff : timestamp >= cutoff) break;

      const obj = await this.bucket.get(receiptKey(id));
      const envelope = obj ? await readEnvelope(obj, id) : null;
      if (obj && !envelope) continue;
      // A TTL extension or replacement can leave an obsolete index after a crash.
      if (!envelope || key !== (prefix === 'expiry/' ? expiryKey(envelope) : statusKey(envelope))) {
        await this.bucket.delete(key);
        continue;
      }
      await this.updateHour(envelope, true);
      await this.bucket.delete([receiptKey(id), expiryKey(envelope), statusKey(envelope)]);
      count++;
    }
    return count;
  }

  private async deleteReceiptKeys(keys: readonly string[]): Promise<number> {
    let deleted = 0;
    while (deleted < keys.length) {
      const batch = keys.slice(deleted, deleted + R2_DELETE_BATCH_SIZE);
      await this.bucket.delete(batch);
      deleted += batch.length;
    }
    return deleted;
  }

  async getOldestPendingAt(publishedTreeSize: number, nowMs: number) {
    // Public reads never backfill indexes, repair intents, or traverse an unbounded manifest.
    const meta = await this.bucket.list({ prefix: INDEX_META, limit: 3 });
    if (meta.truncated || !meta.objects.some(({ key }) => key === RECEIPT_INDEX_READY) ||
        meta.objects.some(({ key }) => key !== RECEIPT_INDEX_READY && key !== LEGACY_INDEX_READY)) return undefined;

    const limit = 8;
    const pending = await this.bucket.list({ prefix: 'pending/', limit });
    let published: Set<string> | undefined;
    const length = 256 * 1024;
    const manifest = await this.bucket.get(TREE_STATE_KEY, { range: { offset: 0, length } });
    if (!manifest && publishedTreeSize > 0) return undefined;
    let tail: Set<string> | undefined;
    if (manifest) {
      const bytes = await manifest.arrayBuffer();
      if (bytes.byteLength >= length) return undefined;
      const state = JSON.parse(new TextDecoder().decode(bytes)) as TreeStateEnvelope;
      if (!Array.isArray(state?.receiptIds) || state.receiptIds.length !== state.treeSize ||
          state.treeSize < publishedTreeSize) return undefined;
      published = new Set(state.receiptIds.slice(0, publishedTreeSize));
      if (published.size !== publishedTreeSize) return undefined;
      const count = state.treeSize - publishedTreeSize;
      if (count > limit) return undefined;
      tail = new Set(state.receiptIds.slice(publishedTreeSize));
      if (tail.size !== count) return undefined;
    }
    let oldest: string | null = null;
    for (const { key } of pending.objects.slice(0, limit)) {
      const id = key.split('/').at(-1)!;
      if (!SAFE_RECEIPT_ID_REGEX.test(id)) return undefined;
      if (published?.has(id)) continue;
      const obj = await this.bucket.get(receiptKey(id));
      const envelope = obj && await readEnvelope(obj, id);
      if (!envelope || statusKey(envelope) !== key) return undefined;
      if (Date.parse(envelope.expiresAt) > nowMs && envelope.receipt.upstreamProvider !== 'wireseal-sandbox') {
        oldest ??= utc(envelope.receipt.issuedAt);
        tail?.delete(id);
        if (!tail?.size) return oldest;
      }
    }
    return tail?.size || pending.truncated || pending.objects.length > limit ? undefined : null;
  }

  async listUnmerklizedReceipts(limit: number): Promise<StoredReceiptRecord[]> {
    const safeLimit = Number.isInteger(limit) && limit > 0 ? limit : 0;
    if (safeLimit === 0) return [];

    const nowMs = Date.now();
    await this.ensureIndexes();
    const pending: StoredReceiptRecord[] = [];
    let checkpoint: StoredCheckpoint | null | undefined;
    let state: TreeStateEnvelope | undefined;
    let covered: Map<string, number> | undefined;
    for await (const key of this.listKeys('pending/', Math.min(256, safeLimit))) {
      const id = key.split('/').at(-1)!;
      if (!SAFE_RECEIPT_ID_REGEX.test(id)) continue;
      const obj = await this.bucket.get(receiptKey(id));
      const envelope = obj ? await readEnvelope(obj, id) : null;
      if (obj && !envelope) continue;
      // Discard legacy sandbox pending indexes, keeping the envelope and TTL.
      if (!envelope || statusKey(envelope) !== key || Date.parse(envelope.expiresAt) <= nowMs ||
          envelope.receipt.upstreamProvider === 'wireseal-sandbox') {
        await this.bucket.delete(key);
        continue;
      }

      // Reconcile a checkpoint published just before a crash in markReceiptsMerklized.
      if (checkpoint === undefined) {
        checkpoint = await this.getCheckpoint();
        if (checkpoint && checkpoint.treeSize > 0) {
          state = await this.readTreeState();
          covered = new Map(state.receiptIds.slice(0, checkpoint.treeSize).map((id, i) => [id, i]));
        }
      }
      const index = covered?.get(id);
      if (checkpoint && state && index !== undefined && (await this.readEntry(state, index))?.receiptId === id) {
        await this.markEnvelope(envelope, {
          receiptId: id,
          merkleIndex: index,
          merkleRoot: checkpoint.rootHashBase64,
        });
        continue;
      }

      const { receipt } = envelope;
      pending.push({
        receiptId: id,
        receipt,
        merkleIndex: null,
        merkleRoot: null,
        issuedAt: receipt.issuedAt,
        createdAt: envelope.createdAt ?? receipt.issuedAt,
        expiresAt: envelope.expiresAt,
      });
      if (pending.length === safeLimit) break;
    }
    return pending;
  }

  private async markEnvelope(
    envelope: StoredReceiptEnvelope,
    update: MerkleReceiptUpdate,
  ): Promise<void> {
    const updated = { ...envelope, receipt: { ...envelope.receipt, ...update } };
    await this.bucket.put(statusKey(updated), '');
    await this.writeEnvelope(updated);
    if (envelope.receipt.merkleIndex == null) await this.bucket.delete(statusKey(envelope));
  }

  async markReceiptsMerklized(updates: ReadonlyArray<MerkleReceiptUpdate>): Promise<void> {
    for (const update of updates) {
      if (!SAFE_RECEIPT_ID_REGEX.test(update.receiptId)) continue;
      const obj = await this.bucket.get(receiptKey(update.receiptId));
      const envelope = obj ? await readEnvelope(obj, update.receiptId) : null;
      if (envelope) await this.markEnvelope(envelope, update);
    }
  }

  async pruneExpiredReceipts(olderThanIso: string): Promise<number> {
    const expired = await this.deleteExpiredReceipts();
    return expired + (await this.pruneIndex('retention/', utc(olderThanIso)));
  }

  async getPassiveMetrics24h(sinceIso: string): Promise<Record<string, PassiveModelMetrics>> {
    return (await this.getCompactionWindowSummary24h(sinceIso)).passiveByModel;
  }

  async getHourlyMetrics24h(
    sinceIso: string,
  ): Promise<Record<string, readonly HourlyMetricBucket[]>> {
    return (await this.getCompactionWindowSummary24h(sinceIso)).hourlyByModel;
  }

  private async *readHours<T>(prefix: string, sinceIso?: string): AsyncGenerator<T> {
    await this.ensureIndexes();
    const start = sinceIso ? prefix + hourOf(sinceIso) : prefix;
    for await (const key of this.listKeys(prefix, 32, start)) {
      if (key < start) continue;
      const obj = await this.bucket.get(key);
      if (obj) yield JSON.parse(await obj.text()) as T;
    }
  }

  private async *activeSamples(sinceIso: string): AsyncGenerator<CompactionWindowSample> {
    const now = Date.now();
    // Release each partition before fetching the next. Exact samples keep the
    // whole-window median correct even when hours have different call volumes.
    for await (const hour of this.readHours<HourMetrics>('metrics/', sinceIso)) {
      for (const receiptId in hour) {
        const [modelId, issuedAt, expires, ttftMs, tokPerSec, silentSwapDetected, toolCallSafety, upstreamProvider] =
          hour[receiptId]!;
        if (expires > now) {
          yield {
            receiptId,
            ...(upstreamProvider ? { upstreamProvider } : {}),
            modelId,
            issuedAt,
            ttftMs,
            tokPerSec,
            silentSwapDetected,
            toolCallSafety,
          };
        }
      }
    }
  }

  async getRouteMetrics24h(sinceIso: string, untilIso: string): Promise<ReceiptRouteMetrics[]> {
    const routes = createRouteMetricsAccumulator(sinceIso, untilIso);
    for await (const sample of this.activeSamples(sinceIso)) routes.add(sample);
    return routes.finish();
  }

  async getCompactionWindowSummary24h(sinceIso: string): Promise<CompactionWindowSummary24h> {
    const window = createCompactionWindowAccumulator(sinceIso);
    for await (const sample of this.activeSamples(sinceIso)) window.add(sample);
    return window.finish();
  }

  async listIncidents(
    limit = 50,
    sinceIso?: string,
    filter?: IncidentFilter,
  ): Promise<IncidentRecord[]> {
    const safeLimit = Number.isInteger(limit) && limit > 0 ? limit : 50;
    const now = Date.now();
    const since = sinceIso ? Date.parse(sinceIso) : -Infinity;
    const until = filter?.untilIso ? Date.parse(filter.untilIso) : now;
    if (Number.isNaN(since) || !Number.isFinite(until) || since > until) return [];
    const results: IncidentRecord[] = [];
    for await (const records of this.readHours<HourIncidents>('incidents/', sinceIso)) {
      for (const { expiresMs, incidents } of Object.values(records)) {
        if (expiresMs <= now) continue;
        for (const incident of incidents) {
          if (filter?.silentSwapsOnly && incident.type !== 'silent-swap') continue;
          const issued = Date.parse(incident.createdAt);
          if (issued >= since && issued <= until) results.push(incident);
        }
      }
      results.sort(
        (a, b) =>
          Date.parse(b.createdAt) - Date.parse(a.createdAt) ||
          (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
      );
      if (results.length > safeLimit) results.length = safeLimit;
    }
    return results;
  }

  async putTile(tilePath: string, data: Uint8Array): Promise<void> {
    assertSafeTilePath(tilePath);
    await this.bucket.put(`tiles/${tilePath}`, new Uint8Array(data), {
      httpMetadata: {
        contentType: 'application/octet-stream',
        cacheControl: 'public, max-age=31536000, immutable',
      },
    });
  }

  async putTilesBatch(tiles: ReadonlyArray<TileBatchEntry>): Promise<void> {
    if (tiles.length === 0) return;
    const deduped = new Map<string, Uint8Array>();
    for (const tile of tiles) {
      assertSafeTilePath(tile.tilePath);
      deduped.set(tile.tilePath, tile.tileData);
    }
    await Promise.all(
      Array.from(deduped.entries(), ([tilePath, tileData]) => this.putTile(tilePath, tileData)),
    );
  }

  async getTile(tilePath: string): Promise<Uint8Array | null> {
    assertSafeTilePath(tilePath);
    const obj = await this.bucket.get(`tiles/${tilePath}`);
    if (!obj) return null;
    return new Uint8Array(await obj.arrayBuffer());
  }

  async putCheckpoint(checkpoint: StoredCheckpoint): Promise<void> {
    const key = checkpointKey(checkpoint.origin);
    for (let attempt = 0; attempt < 3; attempt++) {
      const [origin, latest] = await Promise.all([
        this.readCheckpoint(key),
        this.readCheckpoint(LATEST_CHECKPOINT_KEY),
      ]);
      const originRetry = isCheckpointRetry(origin.checkpoint, checkpoint);
      // A new origin may be replaying a shared log in bounded prefixes. Its
      // own head must advance monotonically without rewinding the bucket head.
      const ahead = latest.checkpoint && latest.checkpoint.origin !== checkpoint.origin &&
        latest.checkpoint.treeSize > checkpoint.treeSize;
      const keepLatest = ahead || isCheckpointRetry(latest.checkpoint, checkpoint);

      // Publish the origin first. A retry can repair a missed latest write using
      // the original signed note. A lost ETag race requires checking both again.
      const accepted = originRetry ? origin.checkpoint! : checkpoint;
      if (!originRetry && !(await this.writeCheckpoint(key, accepted, origin.etag))) continue;
      if (
        keepLatest ||
        (await this.writeCheckpoint(LATEST_CHECKPOINT_KEY, accepted, latest.etag))
      ) {
        return;
      }
    }
    throw new Error('Concurrent R2 checkpoint updates exhausted retries');
  }

  private async writeCheckpoint(
    key: string,
    checkpoint: StoredCheckpoint,
    etag?: string,
  ): Promise<boolean> {
    const result = await this.bucket.put(key, JSON.stringify(checkpoint), {
      onlyIf: etag ? { etagMatches: etag } : { etagDoesNotMatch: '*' },
      httpMetadata: {
        contentType: 'application/json; charset=utf-8',
        cacheControl: 'public, max-age=30',
      },
    });
    return result !== null;
  }

  private async readCheckpoint(key: string) {
    const obj = await this.bucket.get(key);
    return {
      checkpoint: obj ? (JSON.parse(await obj.text()) as StoredCheckpoint) : null,
      etag: obj?.etag,
    };
  }

  async getCheckpoint(origin?: string): Promise<StoredCheckpoint | null> {
    const key = origin ? checkpointKey(origin) : LATEST_CHECKPOINT_KEY;
    return (await this.readCheckpoint(key)).checkpoint;
  }

  async getCheckpointForCompaction(origin: string): Promise<StoredCheckpoint | null> {
    // The origin note can survive a failed _latest write. Repair it under the
    // usual ETag guards before the pending scan uses _latest for reconciliation.
    const [head, latest] = await Promise.all([this.getCheckpoint(origin), this.getCheckpoint()]);
    if (head && (!latest || latest.treeSize < head.treeSize)) await this.putCheckpoint(head);
    return head;
  }

  private async readTreeState(): Promise<TreeStateEnvelope> {
    const obj = await this.bucket.get(TREE_STATE_KEY);
    if (!obj) {
      return { treeSize: 0, receiptIds: [] };
    }
    return JSON.parse(await obj.text()) as TreeStateEnvelope;
  }

  async appendLogEntry(entry: NewLogEntry): Promise<StoredLogEntry> {
    return (await this.appendLogEntriesBatch([entry]))[0]!;
  }

  async appendLogEntriesBatch(entries: ReadonlyArray<NewLogEntry>): Promise<StoredLogEntry[]> {
    if (entries.length === 0) return [];

    const batchIds = new Set<string>();
    for (const entry of entries) {
      if (!/^[0-9a-f]{64}$/.test(entry.leafHashHex)) {
        throw new Error('leafHashHex must be a 64-character lowercase SHA-256 hex string');
      }
      if (batchIds.has(entry.receiptId)) {
        throw new Error(`Duplicate receiptId in Merkle batch: ${entry.receiptId}`);
      }
      batchIds.add(entry.receiptId);
    }

    // Stage under unique keys. Only the conditional manifest update publishes the batch.
    // A racing writer or interrupted upload can never overwrite a committed index.
    const createdAt = new Date().toISOString();
    for (let attempt = 0; attempt < 16; attempt++) {
      const current = await this.bucket.get(TREE_STATE_KEY);
      const state: TreeStateEnvelope = current
        ? JSON.parse(await current.text())
        : { treeSize: 0, receiptIds: [] };
      const existing = new Set(state.receiptIds);
      for (const id of batchIds) {
        if (existing.has(id)) throw new Error(`Log entry already exists for receiptId ${id}`);
      }
      const appended = entries.map((entry, offset) => ({
        ...entry,
        merkleIndex: state.treeSize + offset,
        createdAt: entry.createdAt ?? createdAt,
      }));
      const writer = crypto.randomUUID();
      const keys = appended.map((entry) => `entries/${writer}/${entry.merkleIndex}.json`);
      const httpMetadata = { contentType: 'application/json; charset=utf-8' };
      const uploads = await Promise.allSettled(appended.map(async (entry, i) => {
        const saved = await this.bucket.put(keys[i]!, JSON.stringify(entry), {
          onlyIf: { etagDoesNotMatch: '*' }, httpMetadata,
        });
        if (saved === null) throw new Error('R2 log entry conflict');
      }));
      const failed = uploads.find(upload => upload.status === 'rejected');
      if (failed) {
        // The manifest was never attempted. Only remove objects this writer confirmed creating.
        const ours = keys.filter((_, i) => uploads[i]!.status === 'fulfilled');
        await this.deleteReceiptKeys(ours).catch(() => {});
        throw failed.reason;
      }
      const nextState: TreeStateEnvelope = {
        treeSize: state.treeSize + appended.length,
        receiptIds: [...state.receiptIds, ...batchIds],
        entryKeys: [...(state.entryKeys ?? state.receiptIds.map((_, i) => logEntryKey(i))), ...keys],
      };
      const result = await this.bucket.put(TREE_STATE_KEY, JSON.stringify(nextState), {
        onlyIf: current?.etag ? { etagMatches: current.etag } : { etagDoesNotMatch: '*' },
        httpMetadata,
      });
      if (result !== null) return appended;
      // Only a definitive failed condition makes it safe to discard staged objects.
      await this.deleteReceiptKeys(keys);
    }
    throw new Error('R2 log append contention limit exceeded');
  }

  async getLogEntryByReceiptId(receiptId: string): Promise<StoredLogEntry | null> {
    const state = await this.readTreeState();
    const index = state.receiptIds.indexOf(receiptId);
    return index < 0 ? null : this.readEntry(state, index);
  }

  async getLogEntry(merkleIndex: number): Promise<StoredLogEntry | null> {
    if (!Number.isInteger(merkleIndex) || merkleIndex < 0) {
      return null;
    }
    return this.readEntry(await this.readTreeState(), merkleIndex);
  }

  private async readEntry(state: TreeStateEnvelope, merkleIndex: number): Promise<StoredLogEntry | null> {
    if (merkleIndex >= state.treeSize) return null;
    const obj = await this.bucket.get(state.entryKeys?.[merkleIndex] ?? logEntryKey(merkleIndex));
    if (!obj) return null;
    return JSON.parse(await obj.text()) as StoredLogEntry;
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
    const state = await this.readTreeState();
    const end = Math.min(startIndex + limit, state.treeSize);
    const entries: StoredLogEntry[] = [];
    // Each log object has a deterministic key. Fetch bounded groups in parallel, in order.
    for (let start = startIndex; start < end; start += 32) {
      const page = await Promise.all(
        Array.from({ length: Math.min(end - start, 32) }, (_, i) => this.readEntry(state, start + i)),
      );
      for (const entry of page) {
        if (entry) entries.push(entry);
      }
    }
    return entries;
  }

  async getTreeSize(): Promise<number> {
    const state = await this.readTreeState();
    return state.treeSize;
  }

  /**
   * V3.5 Cost Hardening: packs up to `MAX_R2_SHARD_BATCH_SIZE` (1,000) receipts into ONE
   * immutable NDJSON R2 object (`shards/YYYY-MM-DD/shard_<shardId>.ndjson`), cutting R2
   * Class A PUT operations by 1,000x compared to per-receipt JSON writes.
   */
  async putReceiptsShardBatch(
    receipts: ReadonlyArray<WiresealReceipt>,
    options: R2ReceiptShardPutOptions = {},
  ): Promise<R2ReceiptShardWriteResult> {
    const nowIso = options.nowIso ?? new Date().toISOString();
    const nowMs = Number.isFinite(Date.parse(nowIso)) ? Date.parse(nowIso) : Date.now();
    const ttlSeconds = options.ttlSeconds ?? DEFAULT_RECEIPT_TTL_SECONDS;
    const expiresAt = new Date(nowMs + Math.max(1, ttlSeconds) * 1000).toISOString();

    if (receipts.length === 0) {
      return {
        shardKey: '',
        shardKeys: [],
        receiptCount: 0,
        shardCount: 0,
        expiresAt,
      };
    }

    const validated = receipts.map((receipt) => WiresealReceiptSchema.parse(receipt));
    const datePartition = utcDatePartitionFromIso(nowIso);
    const baseShardId = normalizeShardId(options.shardId);
    const totalChunks = Math.ceil(validated.length / MAX_R2_SHARD_BATCH_SIZE);
    const shardKeys: string[] = [];

    for (let chunkIdx = 0; chunkIdx < totalChunks; chunkIdx++) {
      const start = chunkIdx * MAX_R2_SHARD_BATCH_SIZE;
      const batch = validated.slice(start, start + MAX_R2_SHARD_BATCH_SIZE);
      const shardSuffix = totalChunks === 1 ? baseShardId : `${baseShardId}_${chunkIdx}`;
      const key = `shards/${datePartition}/shard_${shardSuffix}.ndjson`;
      assertSafeShardKey(key);

      const ndjsonBody = batch.map((item) => JSON.stringify(item)).join('\n') + '\n';
      await this.bucket.put(key, ndjsonBody, {
        httpMetadata: {
          contentType: 'application/x-ndjson; charset=utf-8',
          cacheControl: 'public, max-age=31536000, immutable',
        },
        customMetadata: {
          expiresAt,
          receiptCount: String(batch.length),
          createdAt: nowIso,
          format: 'ndjson-v1',
        },
      });
      shardKeys.push(key);
    }

    return {
      shardKey: shardKeys[0]!,
      shardKeys,
      receiptCount: validated.length,
      shardCount: shardKeys.length,
      expiresAt,
    };
  }

  /**
   * Reads and validates all receipts from a batched NDJSON R2 archive shard.
   */
  async readReceiptShard(shardKey: string): Promise<WiresealReceipt[]> {
    assertSafeShardKey(shardKey);
    const obj = await this.bucket.get(shardKey);
    if (!obj) return [];

    const text = await obj.text();
    const lines = text.split(/\r?\n/);
    const receipts: WiresealReceipt[] = [];
    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line) continue;
      const parsed = JSON.parse(line) as unknown;
      if (
        parsed &&
        typeof parsed === 'object' &&
        'receipt' in parsed &&
        (parsed as { receipt?: unknown }).receipt
      ) {
        receipts.push(WiresealReceiptSchema.parse((parsed as { receipt: unknown }).receipt));
      } else {
        receipts.push(WiresealReceiptSchema.parse(parsed));
      }
    }
    return receipts;
  }

  /**
   * Lists batched NDJSON receipt shard keys in R2 under `shards/` (or an optional sub-prefix).
   */
  async listReceiptShards(prefix?: string): Promise<string[]> {
    let effectivePrefix = 'shards/';
    if (prefix && prefix.trim().length > 0) {
      const trimmed = prefix.trim();
      if (trimmed.includes('..') || trimmed.startsWith('/')) {
        throw new Error(`Invalid shard prefix: ${prefix}`);
      }
      effectivePrefix = trimmed.startsWith('shards/') ? trimmed : `shards/${trimmed}`;
    }

    const keys: string[] = [];
    let cursor: string | undefined;
    for (;;) {
      const page = await this.bucket.list({
        prefix: effectivePrefix,
        ...(cursor ? { cursor } : {}),
      });
      for (const item of page.objects) {
        if (item.key.endsWith('.ndjson')) {
          keys.push(item.key);
        }
      }
      if (!page.truncated || !page.cursor) {
        break;
      }
      cursor = page.cursor;
    }

    keys.sort();
    return keys;
  }
}
