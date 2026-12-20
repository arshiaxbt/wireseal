import { WiresealReceiptSchema, type WiresealReceipt } from '../headers.js';

export const DEFAULT_RECEIPT_TTL_SECONDS = 30 * 24 * 60 * 60; // 30 days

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

/**
 * Pluggable storage seam isolating signed receipts & C2SP tlog-tiles from the underlying store.
 * Default V1 driver is Cloudflare D1 Free (zero card / zero KYC); V2 can flip to R2 in 1 env var.
 */
export interface ReceiptStore {
  putReceipt(receipt: WiresealReceipt, ttlSeconds?: number): Promise<void>;
  getReceipt(receiptId: string): Promise<WiresealReceipt | null>;
  deleteExpiredReceipts(nowIso?: string): Promise<number>;

  putTile(tilePath: string, data: Uint8Array): Promise<void>;
  getTile(tilePath: string): Promise<Uint8Array | null>;

  putCheckpoint(checkpoint: StoredCheckpoint): Promise<void>;
  getCheckpoint(origin?: string): Promise<StoredCheckpoint | null>;

  appendLogEntry(entry: NewLogEntry): Promise<StoredLogEntry>;
  getLogEntry(merkleIndex: number): Promise<StoredLogEntry | null>;
  getTreeSize(): Promise<number>;
}

interface InMemoryReceiptRecord {
  readonly receipt: WiresealReceipt;
  readonly expiresAtMs: number;
}

export class InMemoryReceiptStore implements ReceiptStore {
  private readonly receipts = new Map<string, InMemoryReceiptRecord>();
  private readonly tiles = new Map<string, Uint8Array>();
  private readonly checkpoints = new Map<string, StoredCheckpoint>();
  private readonly logEntries: StoredLogEntry[] = [];
  private latestCheckpointOrigin: string | null = null;

  async putReceipt(
    receipt: WiresealReceipt,
    ttlSeconds = DEFAULT_RECEIPT_TTL_SECONDS,
  ): Promise<void> {
    const validated = WiresealReceiptSchema.parse(receipt);
    const expiresAtMs = Date.now() + Math.max(1, ttlSeconds) * 1000;
    this.receipts.set(validated.receiptId, {
      receipt: structuredClone(validated),
      expiresAtMs,
    });
  }

  async getReceipt(receiptId: string): Promise<WiresealReceipt | null> {
    const record = this.receipts.get(receiptId);
    if (!record) return null;
    if (record.expiresAtMs <= Date.now()) {
      this.receipts.delete(receiptId);
      return null;
    }
    return structuredClone(record.receipt);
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

  async putTile(tilePath: string, data: Uint8Array): Promise<void> {
    this.tiles.set(tilePath, new Uint8Array(data));
  }

  async getTile(tilePath: string): Promise<Uint8Array | null> {
    const stored = this.tiles.get(tilePath);
    return stored ? new Uint8Array(stored) : null;
  }

  async putCheckpoint(checkpoint: StoredCheckpoint): Promise<void> {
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

  async getLogEntry(merkleIndex: number): Promise<StoredLogEntry | null> {
    if (!Number.isInteger(merkleIndex) || merkleIndex < 0 || merkleIndex >= this.logEntries.length) {
      return null;
    }
    const found = this.logEntries[merkleIndex];
    return found ? { ...found } : null;
  }

  async getTreeSize(): Promise<number> {
    return this.logEntries.length;
  }
}
