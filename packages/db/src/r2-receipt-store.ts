// SPDX-License-Identifier: AGPL-3.0-only
import {
  aggregateCompactionWindowSummary24h,
  aggregateHourlyMetricsFromReceipts,
  aggregatePassiveMetrics24h,
  DEFAULT_RECEIPT_TTL_SECONDS,
  extractIncidentsFromReceipts,
  WiresealReceiptSchema,
  type CompactionWindowSample,
  type CompactionWindowSummary24h,
  type HourlyMetricBucket,
  type IncidentRecord,
  type MerkleReceiptUpdate,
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
  readonly cursor?: string;
  readonly limit?: number;
}

export interface R2BucketLike {
  get(key: string): Promise<R2ObjectBodyLike | null>;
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
  readonly createdAt?: string;
  readonly expiresAt: string;
}

interface TreeStateEnvelope {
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

  private async listAllReceiptEnvelopes(): Promise<
    Array<{ readonly key: string; readonly envelope: StoredReceiptEnvelope }>
  > {
    const results: Array<{ readonly key: string; readonly envelope: StoredReceiptEnvelope }> = [];
    let cursor: string | undefined;

    for (;;) {
      const page = await this.bucket.list({
        prefix: 'receipts/',
        ...(cursor ? { cursor } : {}),
      });
      for (const item of page.objects) {
        const obj = await this.bucket.get(item.key);
        if (!obj) continue;
        const envelope = JSON.parse(await obj.text()) as StoredReceiptEnvelope;
        results.push({ key: item.key, envelope });
      }
      if (!page.truncated || !page.cursor) {
        break;
      }
      cursor = page.cursor;
    }

    return results;
  }

  async putReceipt(
    receipt: WiresealReceipt,
    ttlSeconds = DEFAULT_RECEIPT_TTL_SECONDS,
  ): Promise<void> {
    const validated = WiresealReceiptSchema.parse(receipt);
    const nowIso = new Date().toISOString();
    const expiresAt = new Date(Date.now() + Math.max(1, ttlSeconds) * 1000).toISOString();
    const key = receiptKey(validated.receiptId);

    const existingObj = await this.bucket.get(key);
    let mergedReceipt = validated;
    let createdAt = nowIso;
    if (existingObj) {
      const existing = JSON.parse(await existingObj.text()) as StoredReceiptEnvelope;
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

    const envelope: StoredReceiptEnvelope = {
      receipt: mergedReceipt,
      createdAt,
      expiresAt,
    };
    await this.bucket.put(key, JSON.stringify(envelope), {
      httpMetadata: {
        contentType: 'application/json; charset=utf-8',
        cacheControl: 'public, max-age=3600',
      },
      customMetadata: {
        expiresAt,
      },
    });
  }

  async getReceipt(receiptId: string): Promise<WiresealReceipt | null> {
    if (!SAFE_RECEIPT_ID_REGEX.test(receiptId)) {
      return null;
    }
    const obj = await this.bucket.get(receiptKey(receiptId));
    if (!obj) return null;

    const envelope = JSON.parse(await obj.text()) as StoredReceiptEnvelope;
    if (envelope.expiresAt <= new Date().toISOString()) {
      return null;
    }
    return WiresealReceiptSchema.parse(envelope.receipt);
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

  async deleteExpiredReceipts(nowIso = new Date().toISOString()): Promise<number> {
    const entries = await this.listAllReceiptEnvelopes();
    const expiredKeys = entries
      .filter((entry) => entry.envelope.expiresAt <= nowIso)
      .map((entry) => entry.key);
    return this.deleteReceiptKeys(expiredKeys);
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

  async listUnmerklizedReceipts(limit: number): Promise<StoredReceiptRecord[]> {
    const safeLimit = Number.isInteger(limit) && limit > 0 ? limit : 0;
    if (safeLimit === 0) return [];

    const nowIso = new Date().toISOString();
    const entries = await this.listAllReceiptEnvelopes();
    const pendingCandidates: StoredReceiptRecord[] = [];
    const pendingIds = new Set<string>();

    for (const { envelope } of entries) {
      if (envelope.expiresAt <= nowIso) continue;
      const parsed = WiresealReceiptSchema.parse(envelope.receipt);
      if (parsed.merkleIndex !== undefined && parsed.merkleIndex !== null) continue;
      pendingIds.add(parsed.receiptId);
      pendingCandidates.push({
        receiptId: parsed.receiptId,
        receipt: parsed,
        merkleIndex: null,
        merkleRoot: null,
        issuedAt: parsed.issuedAt,
        createdAt: envelope.createdAt ?? parsed.issuedAt,
        expiresAt: envelope.expiresAt,
      });
    }

    // Reconcile any pending receipts already committed into log entries covered by the published
    // checkpoint so a post-checkpoint crash before `markReceiptsMerklized` never wedges R2.
    const reconciledIds = new Set<string>();
    if (pendingIds.size > 0) {
      const checkpoint = await this.getCheckpoint();
      if (checkpoint && checkpoint.treeSize > 0) {
        const state = await this.readTreeState();
        const coveredLimit = Math.min(checkpoint.treeSize, state.receiptIds.length);
        const updates: MerkleReceiptUpdate[] = [];
        for (let idx = 0; idx < coveredLimit; idx++) {
          const id = state.receiptIds[idx]!;
          if (!pendingIds.has(id)) continue;
          const entry = await this.getLogEntry(idx);
          if (!entry || entry.receiptId !== id) continue;
          updates.push({
            receiptId: id,
            merkleIndex: entry.merkleIndex,
            merkleRoot: checkpoint.rootHashBase64,
          });
          reconciledIds.add(id);
        }
        if (updates.length > 0) {
          await this.markReceiptsMerklized(updates);
        }
      }
    }

    const pending =
      reconciledIds.size > 0
        ? pendingCandidates.filter((item) => !reconciledIds.has(item.receiptId))
        : pendingCandidates;

    pending.sort((a, b) => {
      const issuedDiff = Date.parse(a.issuedAt) - Date.parse(b.issuedAt);
      if (issuedDiff !== 0) return issuedDiff;
      const createdDiff = Date.parse(a.createdAt) - Date.parse(b.createdAt);
      if (createdDiff !== 0) return createdDiff;
      return a.receiptId < b.receiptId ? -1 : a.receiptId > b.receiptId ? 1 : 0;
    });

    return pending.slice(0, safeLimit);
  }

  async markReceiptsMerklized(updates: ReadonlyArray<MerkleReceiptUpdate>): Promise<void> {
    for (const update of updates) {
      if (!SAFE_RECEIPT_ID_REGEX.test(update.receiptId)) continue;
      const key = receiptKey(update.receiptId);
      const obj = await this.bucket.get(key);
      if (!obj) continue;
      const envelope = JSON.parse(await obj.text()) as StoredReceiptEnvelope;
      const parsed = WiresealReceiptSchema.parse(envelope.receipt);
      const updatedEnvelope: StoredReceiptEnvelope = {
        ...envelope,
        receipt: {
          ...parsed,
          merkleIndex: update.merkleIndex,
          merkleRoot: update.merkleRoot,
        },
      };
      await this.bucket.put(key, JSON.stringify(updatedEnvelope), {
        httpMetadata: {
          contentType: 'application/json; charset=utf-8',
          cacheControl: 'public, max-age=3600',
        },
        customMetadata: {
          expiresAt: envelope.expiresAt,
        },
      });
    }
  }

  async pruneExpiredReceipts(olderThanIso: string): Promise<number> {
    const cutoffMs = Date.parse(olderThanIso);
    const nowMs = Date.now();
    const entries = await this.listAllReceiptEnvelopes();
    const expiredKeys: string[] = [];

    for (const { key, envelope } of entries) {
      const expiresMs = Date.parse(envelope.expiresAt);
      const issuedMs = Date.parse(envelope.receipt.issuedAt);
      const isMerklized =
        envelope.receipt.merkleIndex !== undefined && envelope.receipt.merkleIndex !== null;
      if (
        (Number.isFinite(expiresMs) && expiresMs <= nowMs) ||
        (isMerklized && Number.isFinite(issuedMs) && issuedMs < cutoffMs)
      ) {
        expiredKeys.push(key);
      }
    }

    return this.deleteReceiptKeys(expiredKeys);
  }

  async getPassiveMetrics24h(sinceIso: string): Promise<Record<string, PassiveModelMetrics>> {
    const nowIso = new Date().toISOString();
    const entries = await this.listAllReceiptEnvelopes();
    const active = entries
      .filter((e) => e.envelope.expiresAt > nowIso)
      .map((e) => WiresealReceiptSchema.parse(e.envelope.receipt));
    return aggregatePassiveMetrics24h(active, sinceIso);
  }

  async getHourlyMetrics24h(
    sinceIso: string,
  ): Promise<Record<string, readonly HourlyMetricBucket[]>> {
    const nowIso = new Date().toISOString();
    const entries = await this.listAllReceiptEnvelopes();
    const active = entries
      .filter((e) => e.envelope.expiresAt > nowIso)
      .map((e) => WiresealReceiptSchema.parse(e.envelope.receipt));
    return aggregateHourlyMetricsFromReceipts(active, sinceIso);
  }

  async getCompactionWindowSummary24h(sinceIso: string): Promise<CompactionWindowSummary24h> {
    const nowIso = new Date().toISOString();
    const entries = await this.listAllReceiptEnvelopes();
    const samples: CompactionWindowSample[] = [];
    for (const { envelope } of entries) {
      if (envelope.expiresAt <= nowIso) continue;
      const parsed = WiresealReceiptSchema.parse(envelope.receipt);
      samples.push({
        receiptId: parsed.receiptId,
        modelId: parsed.modelServed,
        upstreamProvider: parsed.upstreamProvider,
        issuedAt: parsed.issuedAt,
        ttftMs: parsed.ttftMs,
        latencyMs: parsed.latencyMs,
        completionTokens: parsed.completionTokens,
        silentSwapDetected: parsed.silentSwapDetected === true,
        toolCallSafety: parsed.toolCallSafety ?? null,
      });
    }
    return aggregateCompactionWindowSummary24h(samples, sinceIso);
  }

  async listIncidents(limit = 50): Promise<IncidentRecord[]> {
    const nowIso = new Date().toISOString();
    const entries = await this.listAllReceiptEnvelopes();
    const active = entries
      .filter((e) => e.envelope.expiresAt > nowIso)
      .map((e) => WiresealReceiptSchema.parse(e.envelope.receipt));
    return extractIncidentsFromReceipts(active, limit);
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
      const latestRetry = isCheckpointRetry(latest.checkpoint, checkpoint);

      // Publish the origin first. A retry can repair a missed latest write using
      // the original signed note. A lost ETag race requires checking both again.
      const accepted = originRetry ? origin.checkpoint! : checkpoint;
      if (!originRetry && !(await this.writeCheckpoint(key, accepted, origin.etag))) continue;
      if (
        latestRetry ||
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

  private async readTreeState(): Promise<TreeStateEnvelope> {
    const obj = await this.bucket.get(TREE_STATE_KEY);
    if (!obj) {
      return { treeSize: 0, receiptIds: [] };
    }
    return JSON.parse(await obj.text()) as TreeStateEnvelope;
  }

  async appendLogEntry(entry: NewLogEntry): Promise<StoredLogEntry> {
    if (!/^[0-9a-f]{64}$/.test(entry.leafHashHex)) {
      throw new Error('leafHashHex must be a 64-character lowercase SHA-256 hex string');
    }
    const state = await this.readTreeState();
    if (state.receiptIds.includes(entry.receiptId)) {
      throw new Error(`Log entry already exists for receiptId ${entry.receiptId}`);
    }

    const stored: StoredLogEntry = {
      merkleIndex: state.treeSize,
      receiptId: entry.receiptId,
      leafHashHex: entry.leafHashHex,
      payloadJson: entry.payloadJson,
      createdAt: entry.createdAt ?? new Date().toISOString(),
    };

    const nextState: TreeStateEnvelope = {
      treeSize: state.treeSize + 1,
      receiptIds: [...state.receiptIds, entry.receiptId],
    };

    await this.bucket.put(logEntryKey(stored.merkleIndex), JSON.stringify(stored), {
      httpMetadata: { contentType: 'application/json; charset=utf-8' },
    });
    await this.bucket.put(TREE_STATE_KEY, JSON.stringify(nextState), {
      httpMetadata: { contentType: 'application/json; charset=utf-8' },
    });

    return stored;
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

    const state = await this.readTreeState();
    const existingIds = new Set(state.receiptIds);
    for (const entry of entries) {
      if (existingIds.has(entry.receiptId)) {
        throw new Error(`Log entry already exists for receiptId ${entry.receiptId}`);
      }
    }

    const fallbackNow = new Date().toISOString();
    const appended: StoredLogEntry[] = entries.map((entry, idx) => ({
      merkleIndex: state.treeSize + idx,
      receiptId: entry.receiptId,
      leafHashHex: entry.leafHashHex,
      payloadJson: entry.payloadJson,
      createdAt: entry.createdAt ?? fallbackNow,
    }));

    await Promise.all(
      appended.map((stored) =>
        this.bucket.put(logEntryKey(stored.merkleIndex), JSON.stringify(stored), {
          httpMetadata: { contentType: 'application/json; charset=utf-8' },
        }),
      ),
    );

    const nextState: TreeStateEnvelope = {
      treeSize: state.treeSize + appended.length,
      receiptIds: [...state.receiptIds, ...appended.map((item) => item.receiptId)],
    };
    await this.bucket.put(TREE_STATE_KEY, JSON.stringify(nextState), {
      httpMetadata: { contentType: 'application/json; charset=utf-8' },
    });

    return appended;
  }

  async getLogEntry(merkleIndex: number): Promise<StoredLogEntry | null> {
    if (!Number.isInteger(merkleIndex) || merkleIndex < 0) {
      return null;
    }
    const obj = await this.bucket.get(logEntryKey(merkleIndex));
    if (!obj) return null;
    return JSON.parse(await obj.text()) as StoredLogEntry;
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
