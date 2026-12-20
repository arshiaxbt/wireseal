import {
  DEFAULT_RECEIPT_TTL_SECONDS,
  WiresealReceiptSchema,
  type NewLogEntry,
  type ReceiptStore,
  type StoredCheckpoint,
  type StoredLogEntry,
  type WiresealReceipt,
} from '@wireseal/shared';

/**
 * Minimal structural subset of Cloudflare Workers D1 bindings so @wireseal/db
 * stays portable without hard-coupling to a single workers-types version.
 */
export interface D1ResultMetaLike {
  readonly changes?: number;
  readonly rows_written?: number;
}

export interface D1ResultLike<T = unknown> {
  readonly success: boolean;
  readonly results?: readonly T[];
  readonly meta?: D1ResultMetaLike;
}

export interface D1PreparedStatementLike {
  bind(...values: unknown[]): D1PreparedStatementLike;
  first<T = Record<string, unknown>>(colName?: string): Promise<T | null>;
  run<T = Record<string, unknown>>(): Promise<D1ResultLike<T>>;
  all<T = Record<string, unknown>>(): Promise<D1ResultLike<T>>;
}

export interface D1DatabaseLike {
  prepare(query: string): D1PreparedStatementLike;
}

interface ReceiptRow {
  readonly receipt_json: string;
}

interface TileRow {
  readonly tile_data: unknown;
}

interface CheckpointRow {
  readonly origin: string;
  readonly tree_size: number;
  readonly root_hash_base64: string;
  readonly note: string;
  readonly updated_at: string;
}

interface LogEntryRow {
  readonly merkle_index: number;
  readonly receipt_id: string;
  readonly leaf_hash_hex: string;
  readonly payload_json: string;
  readonly created_at: string;
}

interface TreeSizeRow {
  readonly tree_size: number;
}

const SAFE_TILE_PATH_REGEX = /^[A-Za-z0-9_./-]+$/;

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

function toUint8Array(value: unknown): Uint8Array {
  if (value instanceof Uint8Array) {
    return new Uint8Array(value);
  }
  if (value instanceof ArrayBuffer) {
    return new Uint8Array(value.slice(0));
  }
  if (ArrayBuffer.isView(value)) {
    return new Uint8Array(value.buffer.slice(value.byteOffset, value.byteOffset + value.byteLength));
  }
  if (Array.isArray(value)) {
    return Uint8Array.from(value as number[]);
  }
  throw new Error('Unexpected BLOB column value returned from D1');
}

/**
 * Production Zero-Card Cloudflare D1 implementation of ReceiptStore.
 * Every SQL statement uses strictly parameterized bindings (zero string interpolation).
 */
export class D1ReceiptStore implements ReceiptStore {
  constructor(private readonly db: D1DatabaseLike) {}

  async putReceipt(
    receipt: WiresealReceipt,
    ttlSeconds = DEFAULT_RECEIPT_TTL_SECONDS,
  ): Promise<void> {
    const validated = WiresealReceiptSchema.parse(receipt);
    const expiresAt = new Date(Date.now() + Math.max(1, ttlSeconds) * 1000).toISOString();
    const receiptJson = JSON.stringify(validated);

    await this.db
      .prepare(
        `INSERT INTO receipts (
           receipt_id,
           model_requested,
           model_served,
           upstream_provider,
           proof_tier,
           receipt_json,
           issued_at,
           expires_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(receipt_id) DO UPDATE SET
           model_requested = excluded.model_requested,
           model_served = excluded.model_served,
           upstream_provider = excluded.upstream_provider,
           proof_tier = excluded.proof_tier,
           receipt_json = excluded.receipt_json,
           issued_at = excluded.issued_at,
           expires_at = excluded.expires_at`,
      )
      .bind(
        validated.receiptId,
        validated.modelRequested,
        validated.modelServed,
        validated.upstreamProvider,
        validated.proofTier,
        receiptJson,
        validated.issuedAt,
        expiresAt,
      )
      .run();
  }

  async getReceipt(receiptId: string): Promise<WiresealReceipt | null> {
    const nowIso = new Date().toISOString();
    const row = await this.db
      .prepare(
        `SELECT receipt_json
         FROM receipts
         WHERE receipt_id = ? AND expires_at > ?
         LIMIT 1`,
      )
      .bind(receiptId, nowIso)
      .first<ReceiptRow>();

    if (!row) return null;
    const parsed = JSON.parse(row.receipt_json) as unknown;
    return WiresealReceiptSchema.parse(parsed);
  }

  async deleteExpiredReceipts(nowIso = new Date().toISOString()): Promise<number> {
    const result = await this.db
      .prepare(`DELETE FROM receipts WHERE expires_at <= ?`)
      .bind(nowIso)
      .run();
    return result.meta?.changes ?? 0;
  }

  async putTile(tilePath: string, data: Uint8Array): Promise<void> {
    assertSafeTilePath(tilePath);
    const updatedAt = new Date().toISOString();
    const copy = new Uint8Array(data);
    await this.db
      .prepare(
        `INSERT INTO tlog_tiles (tile_path, tile_data, updated_at)
         VALUES (?, ?, ?)
         ON CONFLICT(tile_path) DO UPDATE SET
           tile_data = excluded.tile_data,
           updated_at = excluded.updated_at`,
      )
      .bind(tilePath, copy, updatedAt)
      .run();
  }

  async getTile(tilePath: string): Promise<Uint8Array | null> {
    assertSafeTilePath(tilePath);
    const row = await this.db
      .prepare(`SELECT tile_data FROM tlog_tiles WHERE tile_path = ? LIMIT 1`)
      .bind(tilePath)
      .first<TileRow>();

    if (!row) return null;
    return toUint8Array(row.tile_data);
  }

  async putCheckpoint(checkpoint: StoredCheckpoint): Promise<void> {
    await this.db
      .prepare(
        `INSERT INTO tlog_checkpoints (origin, tree_size, root_hash_base64, note, updated_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(origin) DO UPDATE SET
           tree_size = excluded.tree_size,
           root_hash_base64 = excluded.root_hash_base64,
           note = excluded.note,
           updated_at = excluded.updated_at`,
      )
      .bind(
        checkpoint.origin,
        checkpoint.treeSize,
        checkpoint.rootHashBase64,
        checkpoint.note,
        checkpoint.updatedAt,
      )
      .run();
  }

  async getCheckpoint(origin?: string): Promise<StoredCheckpoint | null> {
    const row = origin
      ? await this.db
          .prepare(
            `SELECT origin, tree_size, root_hash_base64, note, updated_at
             FROM tlog_checkpoints
             WHERE origin = ?
             LIMIT 1`,
          )
          .bind(origin)
          .first<CheckpointRow>()
      : await this.db
          .prepare(
            `SELECT origin, tree_size, root_hash_base64, note, updated_at
             FROM tlog_checkpoints
             ORDER BY updated_at DESC, rowid DESC
             LIMIT 1`,
          )
          .first<CheckpointRow>();

    if (!row) return null;
    return {
      origin: row.origin,
      treeSize: Number(row.tree_size),
      rootHashBase64: row.root_hash_base64,
      note: row.note,
      updatedAt: row.updated_at,
    };
  }

  async appendLogEntry(entry: NewLogEntry): Promise<StoredLogEntry> {
    if (!/^[0-9a-f]{64}$/.test(entry.leafHashHex)) {
      throw new Error('leafHashHex must be a 64-character lowercase SHA-256 hex string');
    }
    const createdAt = entry.createdAt ?? new Date().toISOString();
    const row = await this.db
      .prepare(
        `INSERT INTO tlog_entries (merkle_index, receipt_id, leaf_hash_hex, payload_json, created_at)
         VALUES (
           COALESCE((SELECT MAX(merkle_index) + 1 FROM tlog_entries), 0),
           ?,
           ?,
           ?,
           ?
         )
         RETURNING merkle_index, receipt_id, leaf_hash_hex, payload_json, created_at`,
      )
      .bind(entry.receiptId, entry.leafHashHex, entry.payloadJson, createdAt)
      .first<LogEntryRow>();

    if (!row) {
      throw new Error('Failed to append Merkle log entry to D1');
    }

    return {
      merkleIndex: Number(row.merkle_index),
      receiptId: row.receipt_id,
      leafHashHex: row.leaf_hash_hex,
      payloadJson: row.payload_json,
      createdAt: row.created_at,
    };
  }

  async getLogEntry(merkleIndex: number): Promise<StoredLogEntry | null> {
    if (!Number.isInteger(merkleIndex) || merkleIndex < 0) {
      return null;
    }
    const row = await this.db
      .prepare(
        `SELECT merkle_index, receipt_id, leaf_hash_hex, payload_json, created_at
         FROM tlog_entries
         WHERE merkle_index = ?
         LIMIT 1`,
      )
      .bind(merkleIndex)
      .first<LogEntryRow>();

    if (!row) return null;
    return {
      merkleIndex: Number(row.merkle_index),
      receiptId: row.receipt_id,
      leafHashHex: row.leaf_hash_hex,
      payloadJson: row.payload_json,
      createdAt: row.created_at,
    };
  }

  async getTreeSize(): Promise<number> {
    const row = await this.db
      .prepare(`SELECT COALESCE(MAX(merkle_index) + 1, 0) AS tree_size FROM tlog_entries`)
      .first<TreeSizeRow>();
    return row ? Number(row.tree_size) : 0;
  }
}
