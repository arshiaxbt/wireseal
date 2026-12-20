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
 * Minimal structural subset of Cloudflare Workers R2Bucket bindings.
 * V2-ready drop-in adapter enabled by setting RECEIPT_STORE_DRIVER=r2.
 */
export interface R2ObjectBodyLike {
  readonly key: string;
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
  readonly expiresAt: string;
}

interface TreeStateEnvelope {
  readonly treeSize: number;
  readonly receiptIds: readonly string[];
}

const SAFE_RECEIPT_ID_REGEX = /^rcpt_[A-Za-z0-9_-]{16,64}$/;
const SAFE_TILE_PATH_REGEX = /^[A-Za-z0-9_./-]+$/;
const TREE_STATE_KEY = 'meta/tree-state.json';
const LATEST_CHECKPOINT_KEY = 'checkpoints/_latest.json';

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
 * V2-ready Cloudflare R2 implementation of ReceiptStore.
 */
export class R2ReceiptStore implements ReceiptStore {
  constructor(private readonly bucket: R2BucketLike) {}

  async putReceipt(
    receipt: WiresealReceipt,
    ttlSeconds = DEFAULT_RECEIPT_TTL_SECONDS,
  ): Promise<void> {
    const validated = WiresealReceiptSchema.parse(receipt);
    const expiresAt = new Date(Date.now() + Math.max(1, ttlSeconds) * 1000).toISOString();
    const envelope: StoredReceiptEnvelope = {
      receipt: validated,
      expiresAt,
    };
    await this.bucket.put(receiptKey(validated.receiptId), JSON.stringify(envelope), {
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

  async deleteExpiredReceipts(nowIso = new Date().toISOString()): Promise<number> {
    let deleted = 0;
    let cursor: string | undefined;

    for (;;) {
      const page = await this.bucket.list({
        prefix: 'receipts/',
        ...(cursor ? { cursor } : {}),
      });
      const expiredKeys: string[] = [];
      for (const item of page.objects) {
        const obj = await this.bucket.get(item.key);
        if (!obj) continue;
        const envelope = JSON.parse(await obj.text()) as StoredReceiptEnvelope;
        if (envelope.expiresAt <= nowIso) {
          expiredKeys.push(item.key);
        }
      }
      if (expiredKeys.length > 0) {
        await this.bucket.delete(expiredKeys);
        deleted += expiredKeys.length;
      }
      if (!page.truncated || !page.cursor) {
        break;
      }
      cursor = page.cursor;
    }

    return deleted;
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

  async getTile(tilePath: string): Promise<Uint8Array | null> {
    assertSafeTilePath(tilePath);
    const obj = await this.bucket.get(`tiles/${tilePath}`);
    if (!obj) return null;
    return new Uint8Array(await obj.arrayBuffer());
  }

  async putCheckpoint(checkpoint: StoredCheckpoint): Promise<void> {
    const serialized = JSON.stringify(checkpoint);
    const options: R2PutOptionsLike = {
      httpMetadata: {
        contentType: 'application/json; charset=utf-8',
        cacheControl: 'public, max-age=30',
      },
    };
    await Promise.all([
      this.bucket.put(checkpointKey(checkpoint.origin), serialized, options),
      this.bucket.put(LATEST_CHECKPOINT_KEY, serialized, options),
    ]);
  }

  async getCheckpoint(origin?: string): Promise<StoredCheckpoint | null> {
    const key = origin ? checkpointKey(origin) : LATEST_CHECKPOINT_KEY;
    const obj = await this.bucket.get(key);
    if (!obj) return null;
    return JSON.parse(await obj.text()) as StoredCheckpoint;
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
}
