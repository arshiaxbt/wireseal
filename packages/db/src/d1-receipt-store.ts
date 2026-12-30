// SPDX-License-Identifier: AGPL-3.0-only
import {
  DEFAULT_RECEIPT_TTL_SECONDS,
  extractIncidentsFromReceipts,
  WiresealReceiptSchema,
  type CompactionWindowSummary24h,
  type HourlyMetricBucket,
  type IncidentFilter,
  type ReceiptRouteMetrics,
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

const CHALLENGE_TABLE_SQL = `CREATE TABLE IF NOT EXISTS model_challenge_states (
  model_id TEXT PRIMARY KEY,
  issued_at_ms INTEGER NOT NULL,
  version INTEGER NOT NULL,
  state_json TEXT NOT NULL
)`;
const CHALLENGE_INDEX_SQL = `CREATE INDEX IF NOT EXISTS idx_model_challenge_states_issued ON model_challenge_states (issued_at_ms DESC)`;

/**
 * Canonical idempotent Cloudflare D1 (SQLite) schema for receipts and C2SP tlog-tiles.
 * Kept byte-identical to `packages/db/src/d1-receipt-schema.sql`.
 */
export const D1_RECEIPTS_SCHEMA_SQL = `-- SPDX-License-Identifier: AGPL-3.0-only
-- Zero-Card Cloudflare D1 (SQLite) Receipt & C2SP tlog-tiles Schema
-- Default V1/V3 driver: RECEIPT_STORE_DRIVER=d1

CREATE TABLE IF NOT EXISTS receipts (
  receipt_id TEXT PRIMARY KEY,
  model_requested TEXT NOT NULL,
  model_served TEXT NOT NULL,
  upstream_provider TEXT NOT NULL,
  proof_tier TEXT NOT NULL,
  receipt_json TEXT NOT NULL,
  issued_at TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  merkle_index INTEGER,
  merkle_root TEXT,
  silent_swap_detected INTEGER NOT NULL DEFAULT 0,
  tool_call_safety TEXT,
  ttft_ms REAL,
  latency_ms REAL,
  completion_tokens INTEGER
);

CREATE INDEX IF NOT EXISTS idx_receipts_expires_at ON receipts (expires_at);
CREATE INDEX IF NOT EXISTS idx_receipts_issued_at ON receipts (issued_at DESC, expires_at);
CREATE INDEX IF NOT EXISTS idx_receipts_merkle_null ON receipts (issued_at ASC, created_at ASC) WHERE merkle_index IS NULL;
CREATE INDEX IF NOT EXISTS idx_receipts_incidents ON receipts (issued_at DESC) WHERE silent_swap_detected = 1 OR tool_call_safety IN ('blocked-undeclared', 'malformed-json');

-- Latest public proof per model. The log index breaks equal-time ties.
${CHALLENGE_TABLE_SQL};
${CHALLENGE_INDEX_SQL};

CREATE TABLE IF NOT EXISTS tlog_entries (
  merkle_index INTEGER PRIMARY KEY,
  receipt_id TEXT NOT NULL UNIQUE,
  leaf_hash_hex TEXT NOT NULL,
  payload_json TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS tlog_tiles (
  tile_path TEXT PRIMARY KEY,
  tile_data BLOB NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS tlog_checkpoints (
  origin TEXT PRIMARY KEY,
  tree_size INTEGER NOT NULL,
  root_hash_base64 TEXT NOT NULL,
  note TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_tlog_checkpoints_updated_at ON tlog_checkpoints (updated_at DESC);
`;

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

function requireD1Success<T>(result: D1ResultLike<T>): D1ResultLike<T> {
  if (result?.success !== true) throw new Error('D1 operation did not succeed');
  return result;
}

export interface D1PreparedStatementLike {
  bind(...values: unknown[]): D1PreparedStatementLike;
  first<T = Record<string, unknown>>(colName?: string): Promise<T | null>;
  run<T = Record<string, unknown>>(): Promise<D1ResultLike<T>>;
  all<T = Record<string, unknown>>(): Promise<D1ResultLike<T>>;
}

export interface D1DatabaseLike {
  prepare(query: string): D1PreparedStatementLike;
  batch?<T = Record<string, unknown>>(
    statements: readonly D1PreparedStatementLike[],
  ): Promise<D1ResultLike<T>[]>;
}

export interface D1ReceiptRow {
  readonly receipt_id: string;
  readonly receipt_json: string;
  readonly merkle_index?: number | null;
  readonly merkle_root?: string | null;
}

interface FullReceiptRow extends D1ReceiptRow {
  readonly issued_at: string;
  readonly created_at: string;
  readonly expires_at: string;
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

interface CompactionAggregateRow {
  readonly model_id: string;
  readonly hour_utc: string | null;
  readonly calls: number;
  readonly provider: WiresealReceipt['upstreamProvider'];
  readonly successes: number;
  readonly swaps: number;
  readonly blocked: number;
  readonly checked: number;
  readonly safe: number;
  readonly median_ttft: number | null;
  readonly median_tps: number | null;
  readonly latest_id: string;
  readonly latest_at: string;
}

const D1_MAX_IN_PARAMS = 90;
const D1_BATCH_CHUNK_SIZE = 100;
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

function parseLogEntryRow(row: LogEntryRow): StoredLogEntry {
  return {
    merkleIndex: Number(row.merkle_index),
    receiptId: row.receipt_id,
    leafHashHex: row.leaf_hash_hex,
    payloadJson: row.payload_json,
    createdAt: row.created_at,
  };
}

/** An unreadable row must never masquerade as a different receipt or abort a whole page. */
export function parseD1ReceiptRow(row: D1ReceiptRow): WiresealReceipt | null {
  let payload: unknown;
  try {
    payload = JSON.parse(row.receipt_json);
  } catch {
    return null;
  }
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null;
  const parsed = WiresealReceiptSchema.safeParse({
    ...payload,
    ...(row.merkle_index != null ? { merkleIndex: row.merkle_index } : {}),
    ...(row.merkle_root != null ? { merkleRoot: row.merkle_root } : {}),
  });
  return parsed.success && parsed.data.receiptId === row.receipt_id ? parsed.data : null;
}

/**
 * Production Zero-Card Cloudflare D1 implementation of ReceiptStore.
 * Every SQL statement uses strictly parameterized bindings (zero string interpolation).
 */
export class D1ReceiptStore implements ReceiptStore {
  constructor(private readonly db: D1DatabaseLike) {}

  private challengeSchemaReady = false;

  // Existing deployments may predate the challenge table. Avoid caching an
  // unresolved Promise on the instance so Cloudflare Workers never hits
  // cross-request promise resolution errors if a store is ever reused.
  private async ensureChallengeSchema(): Promise<void> {
    if (this.challengeSchemaReady) return;
    requireD1Success(await this.db.prepare(CHALLENGE_TABLE_SQL).run());
    requireD1Success(await this.db.prepare(CHALLENGE_INDEX_SQL).run());
    this.challengeSchemaReady = true;
  }

  async putModelChallengeState(state: ModelChallengeState): Promise<boolean> {
    await this.ensureChallengeSchema();
    const written = await this.db
      .prepare(
        `INSERT INTO model_challenge_states (model_id, issued_at_ms, version, state_json)
         VALUES (?, ?, ?, ?)
         ON CONFLICT(model_id) DO UPDATE SET
           issued_at_ms = excluded.issued_at_ms,
           version = excluded.version,
           state_json = excluded.state_json
         WHERE (excluded.issued_at_ms, excluded.version) >
               (model_challenge_states.issued_at_ms, model_challenge_states.version)
         RETURNING model_id`,
      )
      .bind(state.modelId, Date.parse(state.issuedAt), state.version, JSON.stringify(state))
      .first();
    return written !== null;
  }

  async getModelChallengeStates(sinceIso: string): Promise<readonly ModelChallengeState[]> {
    await this.ensureChallengeSchema();
    const result = await this.db
      .prepare('SELECT state_json FROM model_challenge_states WHERE issued_at_ms >= ?')
      .bind(Date.parse(sinceIso))
      .all<{ state_json: string }>();
    if (!result.success) throw new Error('D1 challenge state read failed');
    return (result.results ?? []).map((row) => JSON.parse(row.state_json) as ModelChallengeState);
  }

  async putReceipt(
    receipt: WiresealReceipt,
    ttlSeconds = DEFAULT_RECEIPT_TTL_SECONDS,
  ): Promise<void> {
    const validated = WiresealReceiptSchema.parse(receipt);
    const parsedIssuedMs = Date.parse(validated.issuedAt);
    const normalizedIssuedAt = Number.isFinite(parsedIssuedMs)
      ? new Date(parsedIssuedMs).toISOString()
      : validated.issuedAt;
    const expiresAt = new Date(Date.now() + Math.max(1, ttlSeconds) * 1000).toISOString();
    const receiptJson = JSON.stringify(validated);
    const merkleIndex =
      validated.merkleIndex !== undefined && validated.merkleIndex !== null
        ? validated.merkleIndex
        : null;
    const merkleRoot =
      validated.merkleRoot !== undefined && validated.merkleRoot !== null
        ? validated.merkleRoot
        : null;
    const silentSwapDetected = validated.silentSwapDetected === true ? 1 : 0;
    const toolCallSafety = validated.toolCallSafety ?? null;
    const ttftMs = validated.ttftMs ?? null;
    const latencyMs = validated.latencyMs ?? null;
    const completionTokens = validated.completionTokens ?? null;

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
           expires_at,
           merkle_index,
           merkle_root,
           silent_swap_detected,
           tool_call_safety,
           ttft_ms,
           latency_ms,
           completion_tokens
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(receipt_id) DO UPDATE SET
           model_requested = excluded.model_requested,
           model_served = excluded.model_served,
           upstream_provider = excluded.upstream_provider,
           proof_tier = excluded.proof_tier,
           receipt_json = excluded.receipt_json,
           issued_at = excluded.issued_at,
           expires_at = excluded.expires_at,
           merkle_index = COALESCE(excluded.merkle_index, receipts.merkle_index),
           merkle_root = COALESCE(excluded.merkle_root, receipts.merkle_root),
           silent_swap_detected = excluded.silent_swap_detected,
           tool_call_safety = excluded.tool_call_safety,
           ttft_ms = excluded.ttft_ms,
           latency_ms = excluded.latency_ms,
           completion_tokens = excluded.completion_tokens`,
      )
      .bind(
        validated.receiptId,
        validated.modelRequested,
        validated.modelServed,
        validated.upstreamProvider,
        validated.proofTier,
        receiptJson,
        normalizedIssuedAt,
        expiresAt,
        merkleIndex,
        merkleRoot,
        silentSwapDetected,
        toolCallSafety,
        ttftMs,
        latencyMs,
        completionTokens,
      )
      .run()
      .then(requireD1Success);
  }

  async getReceipt(receiptId: string): Promise<WiresealReceipt | null> {
    const nowIso = new Date().toISOString();
    const row = await this.db
      .prepare(
        `SELECT receipt_id, receipt_json, merkle_index, merkle_root
         FROM receipts
         WHERE receipt_id = ? AND expires_at > ?
         LIMIT 1`,
      )
      .bind(receiptId, nowIso)
      .first<D1ReceiptRow>();

    if (!row) return null;
    return row.receipt_id === receiptId ? parseD1ReceiptRow(row) : null;
  }

  async getReceiptsByIds(receiptIds: readonly string[]): Promise<Map<string, WiresealReceipt>> {
    const result = new Map<string, WiresealReceipt>();
    const uniqueIds = [...new Set(receiptIds.filter((id) => id.length > 0))];
    if (uniqueIds.length === 0) return result;

    const nowIso = new Date().toISOString();
    for (let i = 0; i < uniqueIds.length; i += D1_MAX_IN_PARAMS) {
      const chunk = uniqueIds.slice(i, i + D1_MAX_IN_PARAMS);
      const placeholders = chunk.map(() => '?').join(', ');
      const res = await this.db
        .prepare(
          `SELECT receipt_id, receipt_json, merkle_index, merkle_root
           FROM receipts
           WHERE receipt_id IN (${placeholders}) AND expires_at > ?`,
        )
        .bind(...chunk, nowIso)
        .all<D1ReceiptRow>();

      if (!res.success) throw new Error('D1 receipt batch read failed');
      for (const row of res.results ?? []) {
        const parsed = parseD1ReceiptRow(row);
        if (parsed) result.set(parsed.receiptId, parsed);
      }
    }

    return result;
  }

  async deleteExpiredReceipts(nowIso = new Date().toISOString()): Promise<number> {
    const result = await this.db
      .prepare(`DELETE FROM receipts WHERE expires_at <= ?`)
      .bind(new Date(nowIso).toISOString())
      .run()
      .then(requireD1Success);
    return result.meta?.changes ?? 0;
  }

  async getOldestPendingAt(publishedTreeSize: number, nowMs: number) {
    // Use the partial pending index and unique log ID index. Never run the compactor's repair UPDATE here.
    const row = await this.db.prepare(
      `WITH bounds AS (SELECT ? AS cutoff, ? AS published)
       SELECT (SELECT COALESCE(MAX(merkle_index) + 1, 0) FROM tlog_entries) AS tree_size,
              (SELECT COUNT(*) FROM tlog_entries te
               WHERE te.merkle_index >= published AND te.merkle_index < published + 500
                 AND EXISTS (
                   SELECT 1 FROM receipts r WHERE r.receipt_id = te.receipt_id
                   AND r.merkle_index IS NULL AND r.expires_at > cutoff AND r.upstream_provider <> 'wireseal-sandbox'
                 )) AS represented,
              (SELECT issued_at FROM receipts INDEXED BY idx_receipts_merkle_null
               WHERE merkle_index IS NULL AND expires_at > cutoff AND upstream_provider <> 'wireseal-sandbox'
                 AND NOT EXISTS (
                   SELECT 1 FROM tlog_entries te
                   WHERE te.receipt_id = receipts.receipt_id AND te.merkle_index < published
                 )
               ORDER BY issued_at, created_at LIMIT 1) AS oldest
       FROM bounds`,
    ).bind(new Date(nowMs).toISOString(), publishedTreeSize)
      .first<{ tree_size: number; represented: number; oldest: string | null }>();
    // Count at most one compaction batch. A missing or already marked tail makes the age uncertain.
    if (!row || row.tree_size - publishedTreeSize !== row.represented) return undefined;
    return row.oldest ?? (row.tree_size === publishedTreeSize ? null : undefined);
  }

  async listUnmerklizedReceipts(limit: number): Promise<StoredReceiptRecord[]> {
    const safeLimit = Number.isInteger(limit) && limit > 0 ? limit : 0;
    if (safeLimit === 0) return [];

    // Reconcile any receipts that already committed into `tlog_entries` before an interrupted
    // compaction could call `markReceiptsMerklized`, preventing permanent UNIQUE wedges.
    await this.db
      .prepare(
        `UPDATE receipts
         SET merkle_index = (SELECT te.merkle_index FROM tlog_entries te WHERE te.receipt_id = receipts.receipt_id),
             merkle_root = COALESCE(
               merkle_root,
               (SELECT c.root_hash_base64 FROM tlog_checkpoints c ORDER BY c.tree_size DESC LIMIT 1)
             )
         WHERE merkle_index IS NULL
           AND EXISTS (
             SELECT 1
             FROM tlog_entries te
             WHERE te.receipt_id = receipts.receipt_id
               AND te.merkle_index < (SELECT COALESCE(MAX(tree_size), 0) FROM tlog_checkpoints)
           )`,
      )
      .run()
      .then(requireD1Success)
      .catch(() => {
        console.warn('[d1-receipt-store] Pending receipt reconciliation failed.');
      });

    const nowIso = new Date().toISOString();
    const records: StoredReceiptRecord[] = [];
    const pageSize = Math.min(safeLimit, 500);
    let cursor: { issuedAt: string; createdAt: string; receiptId: string } | null = null;

    let skipped = 0;
    while (records.length < safeLimit) {
      const res: D1ResultLike<FullReceiptRow> = cursor
        ? await this.db
            .prepare(
              `SELECT receipt_id, receipt_json, merkle_index, merkle_root, issued_at, created_at, expires_at
               FROM receipts
               WHERE merkle_index IS NULL AND upstream_provider <> 'wireseal-sandbox'
                 AND expires_at > ?
                 AND (
                   issued_at > ?
                   OR (issued_at = ? AND created_at > ?)
                   OR (issued_at = ? AND created_at = ? AND receipt_id > ?)
                 )
               ORDER BY issued_at ASC, created_at ASC, receipt_id ASC
               LIMIT ?`,
            )
            .bind(
              nowIso,
              cursor.issuedAt,
              cursor.issuedAt,
              cursor.createdAt,
              cursor.issuedAt,
              cursor.createdAt,
              cursor.receiptId,
              pageSize,
            )
            .all<FullReceiptRow>()
        : await this.db
            .prepare(
              `SELECT receipt_id, receipt_json, merkle_index, merkle_root, issued_at, created_at, expires_at
               FROM receipts
               WHERE merkle_index IS NULL AND expires_at > ? AND upstream_provider <> 'wireseal-sandbox'
               ORDER BY issued_at ASC, created_at ASC, receipt_id ASC
               LIMIT ?`,
            )
            .bind(nowIso, pageSize)
            .all<FullReceiptRow>();

      const rows = requireD1Success(res).results ?? [];
      if (rows.length === 0) break;

      for (const row of rows) {
        cursor = {
          issuedAt: row.issued_at,
          createdAt: row.created_at,
          receiptId: row.receipt_id,
        };
        const receipt = parseD1ReceiptRow(row);
        if (!receipt) {
          skipped++;
          continue;
        }
        records.push({
          receiptId: row.receipt_id,
          receipt,
          merkleIndex: row.merkle_index ?? null,
          merkleRoot: row.merkle_root ?? null,
          issuedAt: row.issued_at,
          createdAt: row.created_at,
          expiresAt: row.expires_at,
        });
        if (records.length >= safeLimit) break;
      }
      if (rows.length < pageSize) break;
    }
    if (skipped) console.warn('[d1-receipt-store] Invalid pending rows skipped', skipped);
    return records;
  }

  private async runWrites(statements: readonly D1PreparedStatementLike[]): Promise<void> {
    if (!this.db.batch) {
      for (const statement of statements) requireD1Success(await statement.run());
      return;
    }
    for (let i = 0; i < statements.length; i += D1_BATCH_CHUNK_SIZE) {
      const chunk = statements.slice(i, i + D1_BATCH_CHUNK_SIZE);
      const results = await this.db.batch(chunk);
      if (results?.length !== chunk.length) throw new Error('D1 batch result count mismatch');
      for (const result of results) requireD1Success(result);
    }
  }

  async markReceiptsMerklized(updates: ReadonlyArray<MerkleReceiptUpdate>): Promise<void> {
    if (updates.length === 0) return;

    const sql = `UPDATE receipts
                 SET merkle_index = ?, merkle_root = ?
                 WHERE receipt_id = ?`;

    await this.runWrites(updates.map((u) =>
      this.db.prepare(sql).bind(u.merkleIndex, u.merkleRoot, u.receiptId),
    ));
  }

  async pruneExpiredReceipts(olderThanIso: string): Promise<number> {
    const nowIso = new Date().toISOString();
    const result = await this.db
      .prepare(
        `DELETE FROM receipts WHERE (issued_at < ? AND merkle_index IS NOT NULL) OR expires_at <= ?`,
      )
      .bind(new Date(olderThanIso).toISOString(), nowIso)
      .run()
      .then(requireD1Success);
    return result.meta?.changes ?? 0;
  }

  async getPassiveMetrics24h(sinceIso: string): Promise<Record<string, PassiveModelMetrics>> {
    return (await this.getCompactionWindowSummary24h(sinceIso)).passiveByModel;
  }

  async getHourlyMetrics24h(
    sinceIso: string,
  ): Promise<Record<string, readonly HourlyMetricBucket[]>> {
    return (await this.getCompactionWindowSummary24h(sinceIso)).hourlyByModel;
  }

  async getRouteMetrics24h(sinceIso: string, untilIso: string): Promise<ReceiptRouteMetrics[]> {
    const rows = await this.aggregateReceipts(sinceIso, untilIso);
    return rows.map((row) => ({
      modelId: row.model_id,
      provider: row.provider,
      observedCalls24h: row.calls,
      successCount24h: row.successes,
      silentSwapCount24h: row.swaps,
      p50TtftMs: row.median_ttft === null ? null : Number(row.median_ttft.toFixed(1)),
      p50TokPerSec: row.median_tps === null ? null : Number(row.median_tps.toFixed(1)),
      lastObservedAt: row.latest_at,
    }));
  }

  // Observatory needs provider-specific totals. The compactor also needs model-wide hourly buckets.
  private async aggregateReceipts(sinceIso: string, routeWindowEnd?: string) {
    const sinceMs = Date.parse(sinceIso);
    const normalizedSince = Number.isFinite(sinceMs) ? new Date(sinceMs).toISOString() : sinceIso;

    // Each indexed sample participates in two partitions: its UTC hour and the
    // whole model (NULL hour). Rank non-null samples first so each metric uses
    // its own denominator. An even sample count selects both middle ranks.
    const result = await this.db
      .prepare(
        `WITH samples AS (
           SELECT model_served AS model_id, ${routeWindowEnd ? 'upstream_provider' : 'NULL'} AS provider,
                  receipt_id, issued_at, created_at, rowid AS seq,
                  strftime('%Y-%m-%dT%H:00:00Z', issued_at) AS hour_utc,
                  CASE WHEN ttft_ms >= 0 THEN ttft_ms END AS ttft,
                  CASE WHEN completion_tokens > 0 AND latency_ms > 0 THEN
                    CAST(completion_tokens AS REAL) /
                    CASE WHEN latency_ms > ttft_ms THEN latency_ms - ttft_ms ELSE latency_ms END
                    * 1000.0
                  END AS tok_per_sec,
                  silent_swap_detected, tool_call_safety
           FROM receipts INDEXED BY idx_receipts_issued_at
           WHERE issued_at >= ? AND expires_at > ? AND upstream_provider <> 'wireseal-sandbox'
             ${routeWindowEnd ? 'AND issued_at <= ?' : ''}
         ), buckets AS (
           SELECT model_id, provider, receipt_id, issued_at, created_at, seq,
                  CASE WHEN hourly THEN hour_utc END AS hour_utc,
                  ttft, tok_per_sec, silent_swap_detected, tool_call_safety
           FROM samples CROSS JOIN (SELECT 0 AS hourly ${routeWindowEnd ? '' : 'UNION ALL SELECT 1'})
         ), ranked AS (
           SELECT *,
                  COUNT(*) OVER (PARTITION BY model_id, provider, hour_utc) AS calls,
                  COUNT(ttft) OVER bucket AS n_ttft,
                  COUNT(tok_per_sec) OVER bucket AS n_tps,
                  ROW_NUMBER() OVER (bucket ORDER BY ttft NULLS LAST) AS ttft_rank,
                  ROW_NUMBER() OVER (bucket ORDER BY tok_per_sec NULLS LAST) AS tps_rank,
                  ROW_NUMBER() OVER (bucket ORDER BY issued_at DESC, created_at DESC, seq DESC) AS newest
           FROM buckets
           WINDOW bucket AS (PARTITION BY model_id, provider, hour_utc)
         ), totals AS (
           SELECT model_id, provider, hour_utc, MAX(calls) AS calls,
                  COUNT(*) FILTER (WHERE silent_swap_detected = 0 AND
                    COALESCE(tool_call_safety, '') NOT IN ('blocked-undeclared', 'malformed-json')) AS successes,
                  SUM(silent_swap_detected = 1) AS swaps,
                  COUNT(*) FILTER (WHERE tool_call_safety = 'blocked-undeclared') AS blocked,
                  COUNT(*) FILTER (WHERE tool_call_safety IN ('schema-valid', 'blocked-undeclared', 'malformed-json')) AS checked,
                  COUNT(*) FILTER (WHERE tool_call_safety = 'schema-valid') AS safe,
                  AVG(ttft) FILTER (WHERE ttft_rank IN ((n_ttft + 1) / 2, (n_ttft + 2) / 2)) AS median_ttft,
                  AVG(tok_per_sec) FILTER (WHERE tps_rank IN ((n_tps + 1) / 2, (n_tps + 2) / 2)) AS median_tps,
                  MAX(receipt_id) FILTER (WHERE newest = 1) AS latest_id,
                  MAX(issued_at) AS latest_at,
                  ROW_NUMBER() OVER (PARTITION BY model_id, provider ORDER BY hour_utc DESC) AS recency
           FROM ranked
           GROUP BY model_id, provider, hour_utc
         )
         SELECT * FROM totals WHERE hour_utc IS NULL OR recency <= 24
         ORDER BY model_id, hour_utc`,
      )
      .bind(normalizedSince, new Date().toISOString(), ...(routeWindowEnd ? [new Date(routeWindowEnd).toISOString()] : []))
      .all<CompactionAggregateRow>();

    if (!result.success) throw new Error('D1 compaction summary read failed');
    return result.results ?? [];
  }

  async getCompactionWindowSummary24h(sinceIso: string): Promise<CompactionWindowSummary24h> {
    const rows = await this.aggregateReceipts(sinceIso);
    // Keep the shared aggregator's JS rounding semantics, including midpoint ties.
    const passiveByModel: Record<string, PassiveModelMetrics> = {};
    const hourlyByModel: Record<string, HourlyMetricBucket[]> = Object.create(null);
    const latestByModel: CompactionWindowSummary24h['latestByModel'] = {};
    for (const row of rows) {
      const okCalls = row.successes;
      const p50TtftMs = row.median_ttft === null ? null : Number(row.median_ttft.toFixed(1));
      const p50TokPerSec = row.median_tps === null ? null : Number(row.median_tps.toFixed(1));
      if (row.hour_utc !== null) {
        (hourlyByModel[row.model_id] ??= []).push({
          hourUtc: row.hour_utc,
          calls: row.calls,
          okCalls,
          okRate: Number((okCalls / row.calls).toFixed(4)),
          p50TtftMs,
          p50TokPerSec,
        });
        continue;
      }
      passiveByModel[row.model_id] = {
        observedCalls24h: row.calls,
        successCount24h: okCalls,
        rateLimit429Count24h: 0,
        p50TtftMs,
        p50TokPerSec,
        modelMatchPct: Number((((row.calls - row.swaps) / row.calls) * 100).toFixed(1)),
        toolSafetyPct: row.checked ? Number(((row.safe / row.checked) * 100).toFixed(1)) : null,
        silentSwapCount24h: row.swaps,
        toolBlockCount24h: row.blocked,
        lastObservedAt: row.latest_at,
      };
      latestByModel[row.model_id] = { receiptId: row.latest_id, issuedAt: row.latest_at };
    }
    return { passiveByModel, hourlyByModel, latestByModel };
  }

  async listIncidents(limit = 50, sinceIso?: string, filter?: IncidentFilter): Promise<IncidentRecord[]> {
    const safeLimit = Number.isInteger(limit) && limit > 0 ? limit : 50;
    const nowIso = new Date().toISOString();
    const since = sinceIso ? Date.parse(sinceIso) : null;
    const until = Date.parse(filter?.untilIso ?? nowIso);
    if (!Number.isFinite(until) || (since !== null && (!Number.isFinite(since) || since > until))) return [];
    // Order ties by the first emitted incident ID (swap, tool block, tool JSON).
    // Only advance past malformed rows after reading the rest of the requested page.
    const statement = this.db.prepare(
      `SELECT receipt_id, receipt_json, merkle_index, merkle_root
       FROM receipts
       WHERE expires_at > ? AND issued_at >= ? AND issued_at <= ?
         AND upstream_provider <> 'wireseal-sandbox'
         AND (silent_swap_detected = 1
              ${filter?.silentSwapsOnly ? '' : "OR tool_call_safety IN ('blocked-undeclared', 'malformed-json')"})
       ORDER BY issued_at DESC,
         CASE WHEN silent_swap_detected = 1 THEN 0 WHEN tool_call_safety = 'blocked-undeclared' THEN 1 ELSE 2 END,
         receipt_id ASC
       LIMIT ? OFFSET ?`,
    );
    const start = since === null ? '' : new Date(since).toISOString();
    const end = new Date(until).toISOString();
    const receipts: WiresealReceipt[] = [];
    let offset = 0;
    while (receipts.length < safeLimit) {
      const size = Math.min(500, Math.max(offset ? 32 : 1, safeLimit - receipts.length));
      const response = await statement.bind(nowIso, start, end, size, offset).all<D1ReceiptRow>();
      const rows = requireD1Success(response).results ?? [];
      for (const row of rows) {
        const receipt = parseD1ReceiptRow(row);
        if (!receipt || receipt.upstreamProvider === 'wireseal-sandbox') continue;
        const toolIncident = receipt.toolCallSafety === 'blocked-undeclared' || receipt.toolCallSafety === 'malformed-json';
        if (!receipt.silentSwapDetected && (filter?.silentSwapsOnly || !toolIncident)) continue;
        receipts.push(receipt);
        if (receipts.length === safeLimit) break;
      }
      if (rows.length < size) break;
      offset += rows.length;
    }
    return extractIncidentsFromReceipts(receipts, safeLimit, filter?.silentSwapsOnly);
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
      .run()
      .then(requireD1Success);
  }

  async putTilesBatch(tiles: ReadonlyArray<TileBatchEntry>): Promise<void> {
    if (tiles.length === 0) return;

    const deduped = new Map<string, Uint8Array>();
    for (const tile of tiles) {
      assertSafeTilePath(tile.tilePath);
      deduped.set(tile.tilePath, new Uint8Array(tile.tileData));
    }

    const updatedAt = new Date().toISOString();
    const sql = `INSERT INTO tlog_tiles (tile_path, tile_data, updated_at)
                 VALUES (?, ?, ?)
                 ON CONFLICT(tile_path) DO UPDATE SET
                   tile_data = excluded.tile_data,
                   updated_at = excluded.updated_at`;

    const statements = Array.from(deduped.entries(), ([tilePath, data]) =>
      this.db.prepare(sql).bind(tilePath, data, updatedAt),
    );

    await this.runWrites(statements);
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
    const written = await this.db
      .prepare(
        `INSERT INTO tlog_checkpoints (origin, tree_size, root_hash_base64, note, updated_at)
         VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(origin) DO UPDATE SET
           tree_size = excluded.tree_size,
           root_hash_base64 = excluded.root_hash_base64,
           note = excluded.note,
           updated_at = excluded.updated_at
         WHERE excluded.tree_size > tlog_checkpoints.tree_size
         RETURNING tree_size`,
      )
      .bind(
        checkpoint.origin,
        checkpoint.treeSize,
        checkpoint.rootHashBase64,
        checkpoint.note,
        checkpoint.updatedAt,
      )
      .first<TreeSizeRow>();

    // The guarded upsert leaves the original signed note intact on retries.
    if (!written && !isCheckpointRetry(await this.getCheckpoint(checkpoint.origin), checkpoint)) {
      throw new Error('Failed to persist checkpoint to D1');
    }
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

    return parseLogEntryRow(row);
  }

  async appendLogEntriesBatch(entries: ReadonlyArray<NewLogEntry>): Promise<StoredLogEntry[]> {
    if (entries.length === 0) return [];

    const seenReceiptIds = new Set<string>();
    for (const entry of entries) {
      if (!/^[0-9a-f]{64}$/.test(entry.leafHashHex)) {
        throw new Error('leafHashHex must be a 64-character lowercase SHA-256 hex string');
      }
      if (seenReceiptIds.has(entry.receiptId)) {
        throw new Error(`Duplicate receiptId in Merkle batch: ${entry.receiptId}`);
      }
      seenReceiptIds.add(entry.receiptId);
    }

    const fallbackNow = new Date().toISOString();
    const insertSql = `INSERT INTO tlog_entries (merkle_index, receipt_id, leaf_hash_hex, payload_json, created_at)
                       VALUES (?, ?, ?, ?, ?)`;

    // Each batch (or individual run without batch support) commits independently.
    const chunkSize = this.db.batch ? D1_BATCH_CHUNK_SIZE : 1;
    const committed: StoredLogEntry[] = [];
    let nextIndex = await this.getTreeSize();
    let collisions = 0;
    while (committed.length < entries.length) {
      const chunk = entries.slice(committed.length, committed.length + chunkSize);
      const planned: StoredLogEntry[] = chunk.map((entry, idx) => ({
        merkleIndex: nextIndex + idx,
        receiptId: entry.receiptId,
        leafHashHex: entry.leafHashHex,
        payloadJson: entry.payloadJson,
        createdAt: entry.createdAt ?? fallbackNow,
      }));

      const statements = planned.map((item) =>
        this.db
          .prepare(insertSql)
          .bind(
            item.merkleIndex,
            item.receiptId,
            item.leafHashHex,
            item.payloadJson,
            item.createdAt,
          ),
      );

      try {
        await this.runWrites(statements);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        const isReceiptDup = msg.includes('receipt_id');
        const isIndexCollision =
          !isReceiptDup && (msg.includes('merkle_index') || msg.includes('PRIMARY KEY'));
        if (!isIndexCollision || collisions === 2) {
          throw err;
        }
        collisions++;
        nextIndex = await this.getTreeSize();
        continue;
      }
      committed.push(...planned);
      nextIndex += planned.length;
      collisions = 0;
    }

    return committed;
  }

  async getLogEntryByReceiptId(receiptId: string): Promise<StoredLogEntry | null> {
    const row = await this.db.prepare(
      `SELECT merkle_index, receipt_id, leaf_hash_hex, payload_json, created_at
       FROM tlog_entries WHERE receipt_id = ?`,
    ).bind(receiptId).first<LogEntryRow>();
    return row ? parseLogEntryRow(row) : null;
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
    return parseLogEntryRow(row);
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
    const result = await this.db
      .prepare(
        `SELECT merkle_index, receipt_id, leaf_hash_hex, payload_json, created_at
         FROM tlog_entries
         WHERE merkle_index >= ?
         ORDER BY merkle_index ASC
         LIMIT ?`,
      )
      .bind(startIndex, limit)
      .all<LogEntryRow>();
    return (requireD1Success(result).results ?? []).map(parseLogEntryRow);
  }

  async getTreeSize(): Promise<number> {
    const row = await this.db
      .prepare(`SELECT COALESCE(MAX(merkle_index) + 1, 0) AS tree_size FROM tlog_entries`)
      .first<TreeSizeRow>();
    return row ? Number(row.tree_size) : 0;
  }
}
