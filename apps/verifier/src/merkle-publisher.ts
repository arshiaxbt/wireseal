// SPDX-License-Identifier: AGPL-3.0-only
import {
  closeWiresealDb,
  createHyperdriveDb,
  createNeonHttpDb,
  createReceiptStore,
  modelProbeRuns,
  modelQuarantineEvents,
  type WiresealDb,
} from '@wireseal/db';
import {
  base64ToBytes,
  buildTileBytes,
  bytesToBase64,
  bytesToHex,
  canonicalReceiptPayload,
  computeMerkleRoot,
  fetchBoundedText,
  hashLeaf,
  hashNode,
  hexToBytes,
  ModelStatusSnapshotSchema,
  parseTileBytes,
  signCheckpoint,
  TILE_WIDTH,
  tilePathFor,
  utf8ToBytes,
  verifyInclusionProof,
  type MerkleReceiptUpdate,
  type ModelStatusSnapshot,
  type ReceiptStore,
  type StoredCheckpoint,
  type StoredLogEntry,
  type WiresealReceipt,
} from '@wireseal/shared';
import { withinKvDeadline } from './lib/kv-deadline.js';
import { resolveSigningKeyMaterial, type VerifierSigningKeyMaterial } from './lib/crypto-keys.js';
import type { FetchLike } from './lib/upstream-client.js';
import { computeProbeTrustScore } from './probes/runner.js';
import type {
  KVNamespaceLike,
  MerkleInclusionProofBundle,
  ModelProbeExecution,
  ProbeHistoryEntry,
  PublishProbeOutcome,
  QuarantineTransition,
  VerifierEnv,
  VerifierStateSnapshot,
} from './types.js';

export const KV_MODELS_STATUS_KEY = 'models:status:latest';
export const KV_VERIFIER_STATE_KEY = 'verifier:state:v1';
export const AUTO_QUARANTINE_FAILURE_THRESHOLD = 2;
export const DEFAULT_TLOG_ORIGIN = 'wireseal.dev/transparency/v1';

const MAX_HISTORY_ENTRIES_PER_MODEL = 200; // ~2 days at 15-min ticks or 7d staggered, kept compact in KV

export interface TelemetryDbWriter {
  insertProbeRun(row: typeof modelProbeRuns.$inferInsert): Promise<void>;
  insertQuarantineEvent(row: typeof modelQuarantineEvents.$inferInsert): Promise<void>;
}

export interface AppendMerkleResult {
  readonly merkleIndex: number;
  readonly treeSize: number;
  readonly leafHashHex: string;
  readonly rootHash: Uint8Array<ArrayBuffer>;
  readonly rootHashBase64: string;
  readonly checkpoint: StoredCheckpoint;
  readonly updatedReceipt: WiresealReceipt;
  readonly inclusionProof: MerkleInclusionProofBundle;
  readonly githubMirrored: boolean;
}

export interface MerkleAppendOptions {
  readonly store: ReceiptStore;
  readonly receipt: WiresealReceipt;
  readonly signingKeys: VerifierSigningKeyMaterial;
  readonly origin?: string;
  readonly ttlSeconds?: number;
  readonly githubMirror?: {
    readonly token: string;
    readonly repo: string;
    readonly branch?: string;
    readonly path?: string;
    readonly fetchFn?: FetchLike;
  };
}

function largestPowerOfTwoLessThan(n: number): number {
  let k = 1;
  while (k * 2 < n) {
    k *= 2;
  }
  return k;
}

function isPowerOfTwo(n: number): boolean {
  if (!Number.isSafeInteger(n) || n <= 0) return false;
  const v = BigInt(n);
  return (v & (v - 1n)) === 0n;
}

function log2PowerOfTwo(n: number): number {
  let h = 0;
  let v = n;
  while (v > 1) {
    v /= 2;
    h++;
  }
  return h;
}

function tilePathForTreeSize(
  level: number,
  tileIndex: number,
  treeSize: number,
): string {
  const stride = TILE_WIDTH ** level;
  const entriesAtLevel = Math.floor(treeSize / stride);
  const fullTilesAtLevel = Math.floor(entriesAtLevel / TILE_WIDTH);
  if (tileIndex < fullTilesAtLevel) {
    return tilePathFor(level, tileIndex);
  }
  const partialWidth = entriesAtLevel % TILE_WIDTH;
  if (partialWidth === 0) {
    throw new RangeError(
      `No tile exists at level=${level}, tileIndex=${tileIndex} for treeSize=${treeSize}`,
    );
  }
  return tilePathFor(level, tileIndex, partialWidth);
}

/** A range query can skip a missing index. Never sign a non-contiguous prefix. */
async function readCommittedEntries(
  store: ReceiptStore,
  start: number,
  count: number,
  pageSize: number,
): Promise<StoredLogEntry[]> {
  const entries: StoredLogEntry[] = [];
  while (entries.length < count) {
    const limit = Math.min(pageSize, count - entries.length);
    const page = await store.getLogEntriesRange(start + entries.length, limit);
    for (let i = 0; i < limit; i++) {
      const expectedIndex = start + entries.length;
      const entry = page[i];
      if (!entry || entry.merkleIndex !== expectedIndex) {
        throw new Error(
          `Cannot roll forward C2SP Merkle log: missing committed tlog_entry at index ${expectedIndex}`,
        );
      }
      entries.push(entry);
    }
  }
  return entries;
}

/**
 * Reads or recursively reconstructs an exact C2SP `tlog-tiles` hash slice `(level, tileIndex, width)`:
 * - Checks `cache` and `store.getTile(...)` first.
 * - At `level === 0`, falls back to committed `tlog_entries` (`[tileIndex * 256 .. +width)`).
 * - At `level >= 1`, recursively reconstructs each missing entry `i` (`0 .. width - 1`) as the
 *   RFC 6962 Merkle root of the full 256-entry child tile `(level - 1, tileIndex * 256 + i)`.
 */
async function reconstructTileHashes(
  store: ReceiptStore,
  cache: Map<string, Uint8Array<ArrayBuffer>[]>,
  level: number,
  tileIndex: number,
  width: number,
  pageSize = TILE_WIDTH,
): Promise<Uint8Array<ArrayBuffer>[]> {
  if (!Number.isInteger(width) || width < 1 || width > TILE_WIDTH) {
    throw new RangeError(`Invalid C2SP tile width ${width} at level=${level}, tileIndex=${tileIndex}`);
  }
  const path =
    width === TILE_WIDTH ? tilePathFor(level, tileIndex) : tilePathFor(level, tileIndex, width);
  const hit = cache.get(path);
  if (hit && hit.length === width) return [...hit];

  const raw = await store.getTile(path);
  if (raw) {
    const parsed = parseTileBytes(raw);
    if (parsed.length === width) {
      cache.set(path, parsed);
      return [...parsed];
    }
  }

  // Also check if a wider or full tile at the same (level, tileIndex) is already cached/stored
  if (width < TILE_WIDTH) {
    const fullPath = tilePathFor(level, tileIndex);
    const fullCached = cache.get(fullPath);
    if (fullCached && fullCached.length === TILE_WIDTH) {
      const sliced = fullCached.slice(0, width);
      await store.putTile(path, buildTileBytes(sliced));
      cache.set(path, sliced);
      return [...sliced];
    }
    const fullRaw = await store.getTile(fullPath);
    if (fullRaw) {
      const fullParsed = parseTileBytes(fullRaw);
      if (fullParsed.length === TILE_WIDTH) {
        cache.set(fullPath, fullParsed);
        const sliced = fullParsed.slice(0, width);
        await store.putTile(path, buildTileBytes(sliced));
        cache.set(path, sliced);
        return [...sliced];
      }
    }
  }

  if (level === 0) {
    const startIdx = tileIndex * TILE_WIDTH;
    const entries = await readCommittedEntries(store, startIdx, width, pageSize);
    const hashes = entries.map((entry) => hexToBytes(entry.leafHashHex));
    await store.putTile(path, buildTileBytes(hashes));
    cache.set(path, hashes);
    return [...hashes];
  }

  const upperHashes: Uint8Array<ArrayBuffer>[] = [];
  for (let i = 0; i < width; i++) {
    const childTileIndex = tileIndex * TILE_WIDTH + i;
    const childHashes = await reconstructTileHashes(
      store,
      cache,
      level - 1,
      childTileIndex,
      TILE_WIDTH,
      pageSize,
    );
    upperHashes.push(await computeMerkleRoot(childHashes));
  }
  await store.putTile(path, buildTileBytes(upperHashes));
  cache.set(path, upperHashes);
  return [...upperHashes];
}

async function readTileHashesCached(
  store: ReceiptStore,
  cache: Map<string, Uint8Array<ArrayBuffer>[]>,
  level: number,
  tileIndex: number,
  treeSize: number,
  pageSize: number,
): Promise<Uint8Array<ArrayBuffer>[]> {
  const stride = TILE_WIDTH ** level;
  const entriesAtLevel = Math.floor(treeSize / stride);
  const fullTilesAtLevel = Math.floor(entriesAtLevel / TILE_WIDTH);
  let width: number;
  if (tileIndex < fullTilesAtLevel) {
    width = TILE_WIDTH;
  } else {
    width = entriesAtLevel % TILE_WIDTH;
    if (width === 0) {
      throw new RangeError(
        `No tile exists at level=${level}, tileIndex=${tileIndex} for treeSize=${treeSize}`,
      );
    }
  }
  return reconstructTileHashes(store, cache, level, tileIndex, width, pageSize);
}

/**
 * Computes the exact RFC 6962 / C2SP Merkle subtree hash for `[start, end)`
 * reading ONLY O(log_256(N)) tiles from ReceiptStore.
 */
async function computeSubtreeHashFromTiles(
  store: ReceiptStore,
  cache: Map<string, Uint8Array<ArrayBuffer>[]>,
  treeSize: number,
  start: number,
  end: number,
  pageSize = TILE_WIDTH,
): Promise<Uint8Array<ArrayBuffer>> {
  const length = end - start;
  if (length <= 0) {
    return computeMerkleRoot([]);
  }

  // Fast path: complete power-of-two aligned subtree fits inside a single tile at level floor(h / 8)
  if (isPowerOfTwo(length) && start % length === 0) {
    const h = log2PowerOfTwo(length);
    const level = Math.floor(h / 8);
    const localHeight = h % 8;
    const widthInLevel = 1 << localHeight;
    const stride = TILE_WIDTH ** level;
    const globalLevelOffset = start / stride;
    const tileIndex = Math.floor(globalLevelOffset / TILE_WIDTH);
    const offsetInTile = globalLevelOffset % TILE_WIDTH;

    const tileHashes = await readTileHashesCached(
      store,
      cache,
      level,
      tileIndex,
      treeSize,
      pageSize,
    );
    const slice = tileHashes.slice(offsetInTile, offsetInTile + widthInLevel);
    if (slice.length !== widthInLevel) {
      throw new Error(
        `Tile slice underflow at level=${level}, tileIndex=${tileIndex}, offset=${offsetInTile}, want=${widthInLevel}, got=${slice.length}`,
      );
    }
    return computeMerkleRoot(slice);
  }

  const split = largestPowerOfTwoLessThan(length);
  const [left, right] = await Promise.all([
    computeSubtreeHashFromTiles(store, cache, treeSize, start, start + split, pageSize),
    computeSubtreeHashFromTiles(store, cache, treeSize, start + split, end, pageSize),
  ]);
  return hashNode(left, right);
}

/**
 * Computes the exact RFC 6962 / C2SP inclusion proof for `leafIndex` in a tree of
 * size `treeSize` directly from stored C2SP tiles (O(log N) hashes, O(log_256 N) tile reads).
 */
export async function buildInclusionProofFromTiles(
  store: ReceiptStore,
  treeSize: number,
  leafIndex: number,
  tileCache: Map<string, Uint8Array<ArrayBuffer>[]> = new Map(),
): Promise<Uint8Array<ArrayBuffer>[]> {
  if (!Number.isInteger(leafIndex) || leafIndex < 0 || leafIndex >= treeSize) {
    throw new RangeError(`Leaf index ${leafIndex} out of bounds for tree size ${treeSize}`);
  }

  async function walk(
    index: number,
    start: number,
    end: number,
  ): Promise<Uint8Array<ArrayBuffer>[]> {
    const length = end - start;
    if (length <= 1) {
      return [];
    }
    const split = largestPowerOfTwoLessThan(length);
    if (index < split) {
      const [subPath, rightHash] = await Promise.all([
        walk(index, start, start + split),
        computeSubtreeHashFromTiles(store, tileCache, treeSize, start + split, end),
      ]);
      return [...subPath, rightHash];
    }
    const [subPath, leftHash] = await Promise.all([
      walk(index - split, start + split, end),
      computeSubtreeHashFromTiles(store, tileCache, treeSize, start, start + split),
    ]);
    return [...subPath, leftHash];
  }

  return walk(leafIndex, 0, treeSize);
}

export interface BatchMerkleAppendOptions {
  /** Maximum recovered plus fresh entries in a compactor invocation. */
  readonly batchLimit?: number;
  readonly store: ReceiptStore;
  readonly receipts: readonly WiresealReceipt[];
  readonly signingKeys: VerifierSigningKeyMaterial;
  readonly origin?: string;
  readonly githubMirror?: {
    readonly token: string;
    readonly repo: string;
    readonly branch?: string;
    readonly path?: string;
    readonly fetchFn?: FetchLike;
  };
}

export interface BatchMerkleAppendResult {
  readonly appendedCount: number;
  readonly treeSize: number;
  readonly rootHashBase64: string | null;
  readonly checkpoint: StoredCheckpoint | null;
  readonly updates: readonly MerkleReceiptUpdate[];
  readonly githubMirrored: boolean;
}

/**
 * Incrementally stages a single 32-byte leaf hash into level-0 (and recursively promotes
 * completed 256-hash tiles into level-1, level-2, ...) in `tileCache` and `dirtyTiles`,
 * allowing batch compaction to flush each dirty C2SP tile ONCE per batch.
 */
async function stageC2spTilesForAppend(
  store: ReceiptStore,
  merkleIndex: number,
  leafHash: Uint8Array<ArrayBuffer>,
  tileCache: Map<string, Uint8Array<ArrayBuffer>[]>,
  dirtyTiles: Map<string, { readonly path: string; readonly hashes: Uint8Array<ArrayBuffer>[] }>,
  pageSize: number,
): Promise<void> {
  let currentLevel = 0;
  let entryIndexAtLevel = merkleIndex;
  let hashToInsert: Uint8Array<ArrayBuffer> = leafHash;

  for (;;) {
    const tileIndex = Math.floor(entryIndexAtLevel / TILE_WIDTH);
    const offsetInTile = entryIndexAtLevel % TILE_WIDTH;

    let existingHashes: Uint8Array<ArrayBuffer>[] = [];
    if (offsetInTile > 0) {
      existingHashes = await reconstructTileHashes(
        store,
        tileCache,
        currentLevel,
        tileIndex,
        offsetInTile,
        pageSize,
      );
      if (existingHashes.length !== offsetInTile) {
        throw new Error(
          `Tile width mismatch before staging at level=${currentLevel}, tileIndex=${tileIndex}: expected ${offsetInTile}, got ${existingHashes.length}`,
        );
      }
    }

    existingHashes.push(hashToInsert);
    const newWidth = existingHashes.length;
    const targetPath =
      newWidth === TILE_WIDTH
        ? tilePathFor(currentLevel, tileIndex)
        : tilePathFor(currentLevel, tileIndex, newWidth);

    tileCache.set(targetPath, existingHashes);
    dirtyTiles.set(`${currentLevel}:${tileIndex}`, { path: targetPath, hashes: existingHashes });

    if (newWidth < TILE_WIDTH) {
      break;
    }

    hashToInsert = await computeMerkleRoot(existingHashes);
    entryIndexAtLevel = tileIndex;
    currentLevel++;
  }
}

/**
 * Publishes an Ed25519-signed RFC 6962 empty-tree genesis C2SP checkpoint (`treeSize: 0`,
 * standard empty root `SHA-256("") = e3b0c442...`) so `/v1/transparency/checkpoint` returns
 * a valid signed checkpoint even on an empty transparency log.
 */
export async function publishGenesisCheckpoint(options: {
  readonly store: ReceiptStore;
  readonly signingKeys: VerifierSigningKeyMaterial;
  readonly origin?: string;
  readonly nowIso?: string;
}): Promise<StoredCheckpoint> {
  const origin = options.origin?.trim() || DEFAULT_TLOG_ORIGIN;
  const emptyRootHash = await computeMerkleRoot([]);
  const signedCheckpoint = await signCheckpoint(
    {
      origin,
      treeSize: 0,
      rootHash: emptyRootHash,
    },
    options.signingKeys.privateKey,
    options.signingKeys.keyId,
    options.signingKeys.publicJwk,
  );
  const storedCheckpoint: StoredCheckpoint = {
    origin: signedCheckpoint.origin,
    treeSize: 0,
    rootHashBase64: signedCheckpoint.rootHashBase64,
    note: signedCheckpoint.note,
    updatedAt: options.nowIso ?? new Date().toISOString(),
  };
  return publishCheckpoint(options.store, storedCheckpoint);
}

// A simultaneous writer may have already signed a longer committed prefix.
// Equal-size conflicts and all other failures must remain visible.
async function publishCheckpoint(store: ReceiptStore, candidate: StoredCheckpoint): Promise<StoredCheckpoint> {
  try {
    await store.putCheckpoint(candidate);
    return candidate;
  } catch (error) {
    const head = await store.getCheckpoint(candidate.origin);
    if (!head || head.treeSize <= candidate.treeSize) throw error;
    return head;
  }
}

/**
 * Recover committed leaves before appending fresh receipts. Each published prefix
 * flushes its affected tiles once, signs a checkpoint and marks the included receipts.
 */
export async function appendReceiptsBatchToMerkleLog(
  options: BatchMerkleAppendOptions,
): Promise<BatchMerkleAppendResult> {
  const origin = options.origin?.trim() || DEFAULT_TLOG_ORIGIN;
  const [committedTreeSize, existingCheckpoint] = await Promise.all([
    options.store.getTreeSize(),
    options.store.getCheckpoint(origin),
  ]);
  const checkpointTreeSize = existingCheckpoint?.treeSize ?? 0;

  if (options.receipts.length === 0 && committedTreeSize <= checkpointTreeSize) {
    return {
      appendedCount: 0,
      treeSize: committedTreeSize,
      rootHashBase64: existingCheckpoint?.rootHashBase64 ?? null,
      checkpoint: existingCheckpoint,
      updates: [],
      githubMirrored: false,
    };
  }

  const tileCache = new Map<string, Uint8Array<ArrayBuffer>[]>();
  const dirtyTiles = new Map<
    string,
    { readonly path: string; readonly hashes: Uint8Array<ArrayBuffer>[] }
  >();

  const appended: Array<{ readonly receiptId: string; readonly merkleIndex: number }> = [];
  const budget = options.batchLimit ?? Math.max(500, options.receipts.length);
  if (!Number.isSafeInteger(budget) || budget <= 0) throw new RangeError('Invalid batchLimit');
  const pageSize = Math.min(500, budget);
  let finalTreeSize = checkpointTreeSize;

  // Commit a contiguous prefix before attempting any fresh writes. A later
  // collision or failure must not discard the recovered checkpoint.
  if (committedTreeSize > checkpointTreeSize) {
    const count = Math.min(committedTreeSize - checkpointTreeSize, budget);
    const entries = await readCommittedEntries(options.store, checkpointTreeSize, count, pageSize);
    for (const entry of entries) {
      await stageC2spTilesForAppend(
        options.store,
        entry.merkleIndex,
        hexToBytes(entry.leafHashHex),
        tileCache,
        dirtyTiles,
        pageSize,
      );
      appended.push({ receiptId: entry.receiptId, merkleIndex: entry.merkleIndex });
    }
    finalTreeSize += count;
  }

  const recoveredIds = new Set(appended.map((entry) => entry.receiptId));
  const unrecoveredReceipts = options.receipts
    .filter((r) => !recoveredIds.has(r.receiptId))
    .slice(0, budget - appended.length);
  if (appended.length && unrecoveredReceipts.length) {
    await publishStagedBatch();
    dirtyTiles.clear();
  }

  // Compute canonical leaf preimages only after recovery.
  const prepared = await Promise.all(
    unrecoveredReceipts.map(async (receipt) => {
      const {
        signature: _signature,
        merkleIndex: _merkleIndex,
        merkleRoot: _merkleRoot,
        ...corePayload
      } = receipt;
      const payloadJson = canonicalReceiptPayload(corePayload);
      const leafHashBytes = await hashLeaf(payloadJson);
      const leafHashHex = bytesToHex(leafHashBytes);
      return {
        receipt,
        payloadJson,
        leafHashBytes,
        leafHashHex,
      };
    }),
  );

  // 2. Commit new Merkle log entries in batched D1 calls (skipping already-recovered entries)
  if (prepared.length > 0) {
    const storedEntries = await options.store.appendLogEntriesBatch(
      prepared.map((item) => ({
        receiptId: item.receipt.receiptId,
        leafHashHex: item.leafHashHex,
        payloadJson: item.payloadJson,
        createdAt: item.receipt.issuedAt,
      })),
    );

    for (let i = 0; i < storedEntries.length; i++) {
      const storedEntry = storedEntries[i]!;
      const item = prepared[i]!;

      await stageC2spTilesForAppend(
        options.store,
        storedEntry.merkleIndex,
        item.leafHashBytes,
        tileCache,
        dirtyTiles,
        pageSize,
      );

      appended.push({
        receiptId: item.receipt.receiptId,
        merkleIndex: storedEntry.merkleIndex,
      });
      finalTreeSize = storedEntry.merkleIndex + 1;
    }
  }

  return publishStagedBatch();

  async function publishStagedBatch(): Promise<BatchMerkleAppendResult> {
    // 3. Flush all dirty C2SP tiles in a single batched write
    await options.store.putTilesBatch(
      Array.from(dirtyTiles.values(), (tile) => ({
        tilePath: tile.path,
        tileData: buildTileBytes(tile.hashes),
      })),
    );

    const rootHash = await computeSubtreeHashFromTiles(
      options.store,
      tileCache,
      finalTreeSize,
      0,
      finalTreeSize,
      pageSize,
    );
    const rootHashBase64 = bytesToBase64(rootHash);

    const signedCheckpoint = await signCheckpoint(
      {
        origin,
        treeSize: finalTreeSize,
        rootHash,
      },
      options.signingKeys.privateKey,
      options.signingKeys.keyId,
      options.signingKeys.publicJwk,
    );

    const storedCheckpoint: StoredCheckpoint = {
      origin: signedCheckpoint.origin,
      treeSize: signedCheckpoint.treeSize,
      rootHashBase64: signedCheckpoint.rootHashBase64,
      note: signedCheckpoint.note,
      updatedAt: new Date().toISOString(),
    };
    const published = await publishCheckpoint(options.store, storedCheckpoint);

    const updates: MerkleReceiptUpdate[] = appended.map((item) => ({
      receiptId: item.receiptId,
      merkleIndex: item.merkleIndex,
      merkleRoot: published.rootHashBase64,
    }));
    await options.store.markReceiptsMerklized(updates);

    let githubMirrored = false;
    if (published === storedCheckpoint && options.githubMirror?.token && options.githubMirror?.repo) {
      try {
        githubMirrored = await mirrorCheckpointToGitHub({
          token: options.githubMirror.token,
          repo: options.githubMirror.repo,
          branch: options.githubMirror.branch,
          path: options.githubMirror.path,
          checkpoint: storedCheckpoint,
          fetchFn: options.githubMirror.fetchFn,
        });
      } catch {
        githubMirrored = false;
      }
    }

    return {
      appendedCount: appended.length,
      treeSize: published.treeSize,
      rootHashBase64: published.rootHashBase64,
      checkpoint: published,
      updates,
      githubMirrored,
    };
  }
}

/**
 * Incrementally appends a single 32-byte leaf hash into level-0 (and recursively promotes
 * completed 256-hash tiles into level-1, level-2, ...) following the C2SP `tlog-tiles` spec.
 */
async function updateC2spTilesForAppend(
  store: ReceiptStore,
  merkleIndex: number,
  leafHash: Uint8Array<ArrayBuffer>,
  tileCache: Map<string, Uint8Array<ArrayBuffer>[]>,
): Promise<void> {
  let currentLevel = 0;
  let entryIndexAtLevel = merkleIndex;
  let hashToInsert: Uint8Array<ArrayBuffer> = leafHash;

  for (;;) {
    const tileIndex = Math.floor(entryIndexAtLevel / TILE_WIDTH);
    const offsetInTile = entryIndexAtLevel % TILE_WIDTH;

    let existingHashes: Uint8Array<ArrayBuffer>[] = [];
    if (offsetInTile > 0) {
      existingHashes = await reconstructTileHashes(
        store,
        tileCache,
        currentLevel,
        tileIndex,
        offsetInTile,
      );
      if (existingHashes.length !== offsetInTile) {
        throw new Error(
          `Tile width mismatch before append at level=${currentLevel}, tileIndex=${tileIndex}: expected ${offsetInTile}, got ${existingHashes.length}`,
        );
      }
    }

    existingHashes.push(hashToInsert);
    const newWidth = existingHashes.length;
    const targetPath =
      newWidth === TILE_WIDTH
        ? tilePathFor(currentLevel, tileIndex)
        : tilePathFor(currentLevel, tileIndex, newWidth);

    await store.putTile(targetPath, buildTileBytes(existingHashes));
    tileCache.set(targetPath, existingHashes);

    if (newWidth < TILE_WIDTH) {
      break;
    }

    // Completed a full 256-entry tile -> promote its subtree root into level + 1!
    hashToInsert = await computeMerkleRoot(existingHashes);
    entryIndexAtLevel = tileIndex;
    currentLevel++;
  }
}

/**
 * Optionally mirrors the signed C2SP checkpoint note to a public GitHub audit repository
 * via the GitHub Contents API when GITHUB_AUDIT_TOKEN & GITHUB_AUDIT_REPO are configured.
 */
export async function mirrorCheckpointToGitHub(params: {
  readonly token: string;
  readonly repo: string;
  readonly branch?: string;
  readonly path?: string;
  readonly checkpoint: StoredCheckpoint;
  readonly fetchFn?: FetchLike;
}): Promise<boolean> {
  const fetchFn = params.fetchFn ?? ((input, init) => globalThis.fetch(input, init));
  let cleanRepo = params.repo.trim();
  while (cleanRepo.startsWith('/')) cleanRepo = cleanRepo.slice(1);
  while (cleanRepo.endsWith('/')) cleanRepo = cleanRepo.slice(0, -1);
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(cleanRepo)) {
    throw new Error(`Invalid GITHUB_AUDIT_REPO format "${params.repo}"; expected "owner/repo"`);
  }

  const branch = params.branch?.trim() || 'main';
  let filePath = params.path?.trim() || 'checkpoints/latest.txt';
  while (filePath.startsWith('/')) filePath = filePath.slice(1);
  const apiUrl = `https://api.github.com/repos/${cleanRepo}/contents/${filePath}`;

  const headers: Record<string, string> = {
    accept: 'application/vnd.github+json',
    authorization: `Bearer ${params.token}`,
    'user-agent': 'Wireseal-Verifier/1.0',
    'x-github-api-version': '2022-11-28',
  };

  let existingSha: string | undefined;
  const deadline = Date.now() + 5_000;
  const { response: getRes, rawResponseBody } = await fetchBoundedText(
    fetchFn, `${apiUrl}?ref=${encodeURIComponent(branch)}`, { method: 'GET', headers },
    { timeoutMs: 5_000, maxBytes: 256 * 1024 },
  );
  if (getRes.status >= 300 && getRes.status < 400) return false;
  if (getRes.ok) {
    const existing = JSON.parse(rawResponseBody) as { sha?: unknown; content?: unknown } | null;
    if (typeof existing?.sha !== 'string' || !existing.sha || typeof existing.content !== 'string') return false;
    // A delayed mirror can read the SHA of a newer publication. The SHA
    // protects against concurrent writes only after this GET.
    let note: string;
    try {
      note = new TextDecoder().decode(base64ToBytes(existing.content));
    } catch {
      return false;
    }
    if (note === params.checkpoint.note) return true;
    const [origin, size, root] = note.split('\n', 3);
    if (origin !== params.checkpoint.origin || !size || !/^(?:0|[1-9]\d*)$/.test(size) ||
        !root || Number(size) >= params.checkpoint.treeSize) return false;
    existingSha = existing.sha;
  } else {
    if (getRes.status !== 404) return false;
  }

  const putBody: Record<string, unknown> = {
    message: `chore(audit): checkpoint tree_size=${params.checkpoint.treeSize} (${params.checkpoint.origin})`,
    content: bytesToBase64(utf8ToBytes(params.checkpoint.note)),
    branch,
  };
  if (existingSha) {
    putBody.sha = existingSha;
  }

  const remaining = deadline - Date.now();
  if (remaining <= 0) return false;
  const { response: putRes } = await fetchBoundedText(fetchFn, apiUrl, {
    method: 'PUT',
    headers: {
      ...headers,
      'content-type': 'application/json',
    },
    body: JSON.stringify(putBody),
  }, { timeoutMs: remaining, maxBytes: 0 });
  if (putRes.status >= 300 && putRes.status < 400) return false;
  return putRes.ok;
}

/**
 * Appends a signed WiresealReceipt (pass OR fail — zero cherry-picking) to the C2SP
 * transparency log using `canonicalReceiptPayload(corePayload)` as the canonical leaf
 * preimage (matching `wireseal-verify receipt` offline inclusion verification 100%),
 * updates affected `tlog-tiles`, signs & persists the Ed25519 checkpoint, persists the
 * receipt with Merkle coordinates attached, builds the inclusion proof, and optionally
 * mirrors the signed checkpoint to GitHub.
 */
export async function appendReceiptToMerkleLog(
  options: MerkleAppendOptions,
): Promise<AppendMerkleResult> {
  const origin = options.origin?.trim() || DEFAULT_TLOG_ORIGIN;
  const {
    signature: _signature,
    merkleIndex: _merkleIndex,
    merkleRoot: _merkleRoot,
    ...corePayload
  } = options.receipt;
  const payloadJson = canonicalReceiptPayload(corePayload);
  const leafHashBytes = await hashLeaf(payloadJson);
  const leafHashHex = bytesToHex(leafHashBytes);

  const [committedTreeSize, existingCheckpoint] = await Promise.all([
    options.store.getTreeSize(),
    options.store.getCheckpoint(origin),
  ]);
  const checkpointTreeSize = existingCheckpoint?.treeSize ?? 0;

  // Persist the signed receipt with null Merkle coordinates BEFORE appending its leaf
  // so a failed putReceipt() can never permanently leave an unsigned-only orphan log entry.
  await options.store.putReceipt(options.receipt, options.ttlSeconds);
  const tileCache = new Map<string, Uint8Array<ArrayBuffer>[]>();
  let recoveredTargetIndex: number | null = null;
  let recoveredSize = checkpointTreeSize;
  while (recoveredSize < committedTreeSize) {
    const batchLimit = Math.min(500, committedTreeSize - recoveredSize);
    let recovered;
    try {
      recovered = await appendReceiptsBatchToMerkleLog({
        store: options.store,
        signingKeys: options.signingKeys,
        origin,
        receipts: [],
        batchLimit,
      });
    } catch (error) {
      // A compactor can also win while this writer is repairing an earlier interrupted append.
      const current = await options.store.getCheckpoint(origin);
      if (!current || current.treeSize <= recoveredSize + batchLimit) throw error;
      recoveredSize = current.treeSize;
      continue;
    }
    if (recovered.treeSize <= recoveredSize) throw new Error('Merkle checkpoint recovery stalled');
    recoveredSize = recovered.treeSize;
    const target = recovered.updates.find((item) => item.receiptId === options.receipt.receiptId);
    if (target) recoveredTargetIndex = target.merkleIndex;
  }

  let targetMerkleIndex: number;
  let checkpoint: StoredCheckpoint | null = null;
  if (recoveredTargetIndex !== null) {
    targetMerkleIndex = recoveredTargetIndex;
    const entry = await options.store.getLogEntry(targetMerkleIndex);
    if (entry?.leafHashHex !== leafHashHex) throw new Error('Recovered receipt leaf mismatch');
    checkpoint = await options.store.getCheckpoint(origin);
  } else {
    let entry: StoredLogEntry;
    try {
      entry = await options.store.appendLogEntry({
        receiptId: options.receipt.receiptId,
        leafHashHex,
        payloadJson,
        createdAt: options.receipt.issuedAt,
      });
    } catch (error) {
      // A concurrent compactor can commit this receipt after putReceipt and before our append.
      if (!/unique.*receipt_id|already exists for receiptId/i.test(String(error))) throw error;
      const committed = await options.store.getLogEntryByReceiptId?.(options.receipt.receiptId);
      if (!committed || committed.leafHashHex !== leafHashHex || committed.payloadJson !== payloadJson) {
        throw error;
      }
      entry = committed;
      checkpoint = await options.store.getCheckpoint(origin);
    }
    targetMerkleIndex = entry.merkleIndex;
  }

  if (!checkpoint || checkpoint.treeSize <= targetMerkleIndex) {
    const treeSize = targetMerkleIndex + 1;
    await updateC2spTilesForAppend(options.store, targetMerkleIndex, leafHashBytes, tileCache);
    const rootHash = await computeSubtreeHashFromTiles(options.store, tileCache, treeSize, 0, treeSize);
    const signed = await signCheckpoint(
      { origin, treeSize, rootHash },
      options.signingKeys.privateKey,
      options.signingKeys.keyId,
      options.signingKeys.publicJwk,
    );
    checkpoint = {
      origin,
      treeSize,
      rootHashBase64: signed.rootHashBase64,
      note: signed.note,
      updatedAt: new Date().toISOString(),
    };
    checkpoint = await publishCheckpoint(options.store, checkpoint);
    if (checkpoint.treeSize > treeSize) tileCache.clear();
  }

  const storedCheckpoint = checkpoint;
  const { treeSize, rootHashBase64 } = storedCheckpoint;
  const rootHash = base64ToBytes(rootHashBase64);
  const proofHashes = await buildInclusionProofFromTiles(
    options.store, treeSize, targetMerkleIndex, tileCache,
  );
  if (!await verifyInclusionProof(leafHashBytes, targetMerkleIndex, treeSize, proofHashes, rootHash)) {
    throw new Error('Receipt is not included in the published checkpoint');
  }
  const updatedReceipt: WiresealReceipt = {
    ...options.receipt,
    merkleIndex: targetMerkleIndex,
    merkleRoot: rootHashBase64,
  };
  await options.store.markReceiptsMerklized([
    {
      receiptId: options.receipt.receiptId,
      merkleIndex: targetMerkleIndex,
      merkleRoot: rootHashBase64,
    },
  ]);

  let githubMirrored = false;
  if (options.githubMirror?.token && options.githubMirror?.repo) {
    try {
      githubMirrored = await mirrorCheckpointToGitHub({
        token: options.githubMirror.token,
        repo: options.githubMirror.repo,
        branch: options.githubMirror.branch,
        path: options.githubMirror.path,
        checkpoint: storedCheckpoint,
        fetchFn: options.githubMirror.fetchFn,
      });
    } catch {
      githubMirrored = false;
    }
  }

  return {
    merkleIndex: targetMerkleIndex,
    treeSize,
    leafHashHex,
    rootHash,
    rootHashBase64,
    checkpoint: storedCheckpoint,
    updatedReceipt,
    inclusionProof: {
      index: targetMerkleIndex,
      treeSize,
      leafHashHex,
      rootHashBase64,
      hashesBase64: proofHashes.map((h) => bytesToBase64(h)),
      checkpointNote: storedCheckpoint.note,
      origin,
    },
    githubMirrored,
  };
}

export function createEmptyVerifierState(nowIso = new Date().toISOString()): VerifierStateSnapshot {
  return {
    version: 1,
    cursor: 0,
    consecutiveFailuresByRoute: {},
    quarantinedRoutesByModel: {},
    historyByModel: {},
    lastUpdatedAt: nowIso,
  };
}

export async function loadVerifierState(
  kv: KVNamespaceLike | undefined,
): Promise<{
  readonly statuses: Record<string, ModelStatusSnapshot>;
  readonly state: VerifierStateSnapshot;
}> {
  if (!kv) {
    return { statuses: {}, state: createEmptyVerifierState() };
  }

  const [rawStatuses, rawState] = await Promise.all([
    withinKvDeadline(() => kv.get(KV_MODELS_STATUS_KEY, 'text')),
    withinKvDeadline(() => kv.get(KV_VERIFIER_STATE_KEY, 'text')),
  ]);

  let statuses: Record<string, ModelStatusSnapshot> = {};
  if (rawStatuses) {
    try {
      const parsed = JSON.parse(rawStatuses) as Record<string, unknown>;
      for (const [modelId, value] of Object.entries(parsed)) {
        const checked = ModelStatusSnapshotSchema.safeParse(value);
        if (checked.success) {
          statuses[modelId] = checked.data;
        }
      }
    } catch {
      statuses = {};
    }
  }

  let state: VerifierStateSnapshot = createEmptyVerifierState();
  if (rawState) {
    try {
      const parsed = JSON.parse(rawState) as Partial<VerifierStateSnapshot>;
      if (parsed && parsed.version === 1) {
        state = {
          version: 1,
          cursor: typeof parsed.cursor === 'number' && parsed.cursor >= 0 ? parsed.cursor : 0,
          consecutiveFailuresByRoute: { ...(parsed.consecutiveFailuresByRoute ?? {}) },
          quarantinedRoutesByModel: Object.fromEntries(
            Object.entries(parsed.quarantinedRoutesByModel ?? {}).map(([k, v]) => [
              k,
              Array.isArray(v) ? [...v] : [],
            ]),
          ),
          historyByModel: Object.fromEntries(
            Object.entries(parsed.historyByModel ?? {}).map(([k, v]) => [
              k,
              Array.isArray(v) ? [...v] : [],
            ]),
          ),
          lastUpdatedAt:
            typeof parsed.lastUpdatedAt === 'string'
              ? parsed.lastUpdatedAt
              : new Date().toISOString(),
        };
      }
    } catch {
      state = createEmptyVerifierState();
    }
  }

  return { statuses, state };
}

function median(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) {
    return Number(sorted[mid]!.toFixed(2));
  }
  return Number((((sorted[mid - 1]! + sorted[mid]!) / 2)).toFixed(2));
}

function routeFailureKey(modelId: string, upstreamProvider: string): string {
  return `${modelId}::${upstreamProvider}`;
}

function createEventId(prefix: string): string {
  const bytes = new Uint8Array(new ArrayBuffer(10));
  crypto.getRandomValues(bytes);
  return `${prefix}_${bytesToHex(bytes)}`;
}

export function createNeonTelemetryWriter(env: VerifierEnv): TelemetryDbWriter | null {
  const hasHyperdrive = Boolean(env.NEON_HD?.connectionString);
  const hasDatabaseUrl = Boolean(env.DATABASE_URL?.trim());
  if (!hasHyperdrive && !hasDatabaseUrl) return null;

  const openDb = (): WiresealDb =>
    hasHyperdrive
      ? createHyperdriveDb(env.NEON_HD!.connectionString, { maxConnections: 2 })
      : createNeonHttpDb(env.DATABASE_URL!.trim());

  return {
    async insertProbeRun(row) {
      const db = openDb();
      try {
        await db.insert(modelProbeRuns).values(row);
      } finally {
        await closeWiresealDb(db);
      }
    },
    async insertQuarantineEvent(row) {
      const db = openDb();
      try {
        await db.insert(modelQuarantineEvents).values(row);
      } finally {
        await closeWiresealDb(db);
      }
      // Invalidate the 6h quarantine KV cache so the next compaction/read reflects the event immediately
      const kv = env.GATEWAY_KV as { delete?: (key: string) => Promise<void> } | undefined;
      if (typeof kv?.delete === 'function') {
        await withinKvDeadline(() => kv.delete!('quarantine:incidents:v1')).catch(() => {});
      }
    },
  };
}

export interface BatchPublisherContext {
  readonly env: VerifierEnv;
  readonly store?: ReceiptStore;
  readonly signingKeys?: VerifierSigningKeyMaterial;
  readonly dbWriter?: TelemetryDbWriter | null;
  readonly fetchFn?: FetchLike;
}

/**
 * Stateful batch publisher for a single cron cycle (or live operation):
 * - Appends EVERY probe result (pass AND fail — zero cherry-picking!) to ReceiptStore & C2SP tiles
 * - Evaluates 2-consecutive-failure Auto-Quarantine circuit breaker per (modelId, upstreamProvider)
 * - Writes compact summary rows to Neon Postgres (`modelProbeRuns`, `modelQuarantineEvents`)
 * - Flushes `models:status:latest` and `verifier:state:v1` to `GATEWAY_KV` in a SINGLE batched write per key
 */
export class MerkleAuditPublisher {
  private readonly store: ReceiptStore;
  private readonly signingKeys: VerifierSigningKeyMaterial;
  private readonly dbWriter: TelemetryDbWriter | null;
  private readonly statuses: Record<string, ModelStatusSnapshot>;
  private readonly state: VerifierStateSnapshot;
  private readonly env: VerifierEnv;
  private readonly fetchFn?: FetchLike;
  private dirty = false;

  private constructor(params: {
    readonly env: VerifierEnv;
    readonly store: ReceiptStore;
    readonly signingKeys: VerifierSigningKeyMaterial;
    readonly dbWriter: TelemetryDbWriter | null;
    readonly statuses: Record<string, ModelStatusSnapshot>;
    readonly state: VerifierStateSnapshot;
    readonly fetchFn?: FetchLike;
  }) {
    this.env = params.env;
    this.store = params.store;
    this.signingKeys = params.signingKeys;
    this.dbWriter = params.dbWriter;
    this.statuses = params.statuses;
    this.state = params.state;
    this.fetchFn = params.fetchFn;
  }

  static async create(context: BatchPublisherContext): Promise<MerkleAuditPublisher> {
    const store =
      context.store ??
      createReceiptStore({
        driver: context.env.RECEIPT_STORE_DRIVER ?? 'd1',
        d1: context.env.RECEIPTS_D1,
        r2: context.env.RECEIPTS_R2,
      });
    const signingKeys =
      context.signingKeys ?? (await resolveSigningKeyMaterial(context.env));
    const dbWriter =
      context.dbWriter !== undefined ? context.dbWriter : createNeonTelemetryWriter(context.env);
    const { statuses, state } = await loadVerifierState(context.env.GATEWAY_KV);

    return new MerkleAuditPublisher({
      env: context.env,
      store,
      signingKeys,
      dbWriter,
      statuses,
      state,
      fetchFn: context.fetchFn,
    });
  }

  getCursor(): number {
    return this.state.cursor;
  }

  setCursor(nextCursor: number): void {
    (this.state as { cursor: number }).cursor = Math.max(0, nextCursor);
    this.dirty = true;
  }

  getModelStatuses(): Readonly<Record<string, ModelStatusSnapshot>> {
    return this.statuses;
  }

  getReceiptStore(): ReceiptStore {
    return this.store;
  }

  async publishProbeExecution(execution: ModelProbeExecution): Promise<PublishProbeOutcome> {
    const { probeResult, receipt, modelId, upstreamProvider } = execution;
    const key = routeFailureKey(modelId, upstreamProvider);

    // 1. Update consecutive failure counter & 2-failure Auto-Quarantine circuit breaker
    const prevConsecutive = this.state.consecutiveFailuresByRoute[key] ?? 0;
    const quarantinedList = new Set(this.state.quarantinedRoutesByModel[modelId] ?? []);
    const wasQuarantined = quarantinedList.has(upstreamProvider);

    let nextConsecutive: number;
    let quarantineTransition: QuarantineTransition | null = null;

    if (probeResult.passed) {
      nextConsecutive = 0;
      if (wasQuarantined) {
        quarantinedList.delete(upstreamProvider);
        quarantineTransition = {
          modelId,
          upstreamProvider,
          action: 'reinstated',
          reason: 'Authenticity verification probe passed; route reinstated from quarantine',
          consecutiveFailures: 0,
          triggerReceiptId: receipt.receiptId,
          occurredAt: probeResult.checkedAt,
        };
      }
    } else {
      nextConsecutive = prevConsecutive + 1;
      if (nextConsecutive >= AUTO_QUARANTINE_FAILURE_THRESHOLD && !wasQuarantined) {
        quarantinedList.add(upstreamProvider);
        quarantineTransition = {
          modelId,
          upstreamProvider,
          action: 'quarantined',
          reason:
            probeResult.failureReason ??
            `Auto-quarantined after ${nextConsecutive} consecutive authenticity failures`,
          consecutiveFailures: nextConsecutive,
          triggerReceiptId: receipt.receiptId,
          occurredAt: probeResult.checkedAt,
        };
      }
    }

    this.state.consecutiveFailuresByRoute[key] = nextConsecutive;
    const updatedQuarantinedProviders = [...quarantinedList].sort();
    this.state.quarantinedRoutesByModel[modelId] = updatedQuarantinedProviders;
    const isRouteQuarantined = quarantinedList.has(upstreamProvider);

    // 2. Append to rolling per-model probe history (24h/7d pass rates + median latency/TPS)
    const existingHistory = this.state.historyByModel[modelId] ?? [];
    const newHistoryEntry: ProbeHistoryEntry = {
      checkedAt: probeResult.checkedAt,
      passed: probeResult.passed,
      upstreamProvider,
      toolCallF1: probeResult.toolCallF1 ?? null,
      needleRecallScore: probeResult.needleRecallScore ?? null,
      silentFallbackDetected: probeResult.silentFallbackDetected,
      ttftMs: execution.ttftMs,
      tokensPerSec: execution.tokensPerSec,
    };
    const nextHistory = [...existingHistory, newHistoryEntry].slice(-MAX_HISTORY_ENTRIES_PER_MODEL);
    this.state.historyByModel[modelId] = nextHistory;

    const nowMs = Date.parse(probeResult.checkedAt);
    const dayMs = 24 * 60 * 60 * 1000;
    const weekMs = 7 * dayMs;
    const entries24h = nextHistory.filter((h) => nowMs - Date.parse(h.checkedAt) <= dayMs);
    const entries7d = nextHistory.filter((h) => nowMs - Date.parse(h.checkedAt) <= weekMs);

    const passRate24h =
      entries24h.length > 0
        ? Number((entries24h.filter((h) => h.passed).length / entries24h.length).toFixed(4))
        : probeResult.passed
          ? 1
          : 0;
    const passRate7d =
      entries7d.length > 0
        ? Number((entries7d.filter((h) => h.passed).length / entries7d.length).toFixed(4))
        : probeResult.passed
          ? 1
          : 0;

    // 3. Compute deterministic honest Trust Score (max 85 in T1; <= 49 on fail/quarantined/stale)
    const trustScore = computeProbeTrustScore({
      proofTier: 'T1-Audited',
      history: nextHistory,
      latestPassed: probeResult.passed,
      latestToolCallF1: probeResult.toolCallF1 ?? null,
      latestNeedleRecallScore: probeResult.needleRecallScore ?? null,
      silentFallbackDetected: probeResult.silentFallbackDetected,
      stalenessMinutes: 0,
      merkleLogConsistent: null,
      quarantined: isRouteQuarantined,
    });

    // 4. Commit EVERY probe result (pass AND fail — zero cherry-picking!) to C2SP Merkle Log
    const ttlSeconds = this.env.RECEIPT_TTL_SECONDS
      ? Number.parseInt(this.env.RECEIPT_TTL_SECONDS, 10)
      : undefined;
    const merkle = await appendReceiptToMerkleLog({
      store: this.store,
      receipt,
      signingKeys: this.signingKeys,
      origin: this.env.TLOG_ORIGIN ?? DEFAULT_TLOG_ORIGIN,
      ttlSeconds: Number.isFinite(ttlSeconds) ? ttlSeconds : undefined,
      githubMirror:
        this.env.GITHUB_AUDIT_TOKEN && this.env.GITHUB_AUDIT_REPO
          ? {
              token: this.env.GITHUB_AUDIT_TOKEN,
              repo: this.env.GITHUB_AUDIT_REPO,
              branch: this.env.GITHUB_AUDIT_BRANCH,
              path: this.env.GITHUB_AUDIT_PATH,
              fetchFn: this.fetchFn,
            }
          : undefined,
    });

    const enrichedProbeResult = {
      ...probeResult,
      merkleIndex: merkle.merkleIndex,
    };

    // 5. Update in-memory ModelStatusSnapshot (batched to KV in flush())
    const ttfts = entries24h
      .map((h) => h.ttftMs)
      .filter((v): v is number => v !== null && Number.isFinite(v));
    const tpsList = entries24h
      .map((h) => h.tokensPerSec)
      .filter((v): v is number => v !== null && Number.isFinite(v));

    const modelSnapshot: ModelStatusSnapshot = ModelStatusSnapshotSchema.parse({
      modelId,
      proofTier: 'T1-Audited',
      status: trustScore.status,
      trustScore,
      lastProbedAt: probeResult.checkedAt,
      passRate24h,
      passRate7d,
      consecutiveFailures: nextConsecutive,
      quarantinedProviders: updatedQuarantinedProviders,
      medianTtftMs: median(ttfts),
      medianTokensPerSec: median(tpsList),
      latestReceiptId: receipt.receiptId,
      latestMerkleIndex: merkle.merkleIndex,
    });

    this.statuses[modelId] = modelSnapshot;
    (this.state as { lastUpdatedAt: string }).lastUpdatedAt = probeResult.checkedAt;
    this.dirty = true;

    // 6. Write compact summary rows to Neon Postgres (when configured)
    if (this.dbWriter) {
      await this.dbWriter.insertProbeRun({
        id: probeResult.probeId,
        modelId,
        upstreamProvider,
        probeTrack: probeResult.probeTrack,
        passed: probeResult.passed,
        trustScore: trustScore.total,
        latencyMs: Math.round(probeResult.latencyMs),
        logprobDrift: probeResult.logprobDrift ?? null,
        behavioralScore: probeResult.behavioralScore ?? null,
        toolCallF1: probeResult.toolCallF1 ?? null,
        needleRecallScore: probeResult.needleRecallScore ?? null,
        silentFallbackDetected: probeResult.silentFallbackDetected,
        receiptId: receipt.receiptId,
        merkleIndex: merkle.merkleIndex,
        failureReason: probeResult.failureReason ?? null,
        checkedAt: new Date(probeResult.checkedAt),
      });

      if (quarantineTransition) {
        await this.dbWriter.insertQuarantineEvent({
          id: createEventId('qev'),
          modelId: quarantineTransition.modelId,
          upstreamProvider: quarantineTransition.upstreamProvider,
          action: quarantineTransition.action,
          reason: quarantineTransition.reason,
          consecutiveFailures: quarantineTransition.consecutiveFailures,
          triggerReceiptId: quarantineTransition.triggerReceiptId,
          createdAt: new Date(quarantineTransition.occurredAt),
          resolvedAt:
            quarantineTransition.action === 'reinstated'
              ? new Date(quarantineTransition.occurredAt)
              : null,
        });
      }
    }

    return {
      merkleIndex: merkle.merkleIndex,
      treeSize: merkle.treeSize,
      rootHashBase64: merkle.rootHashBase64,
      checkpointNote: merkle.checkpoint.note,
      receipt: merkle.updatedReceipt,
      probeResult: enrichedProbeResult,
      modelSnapshot,
      quarantineTransition,
      githubMirrored: merkle.githubMirrored,
    };
  }

  /**
   * Flushes `models:status:latest` and `verifier:state:v1` to `GATEWAY_KV`
   * in a single batched write per key for the entire cron cycle.
   */
  async flush(): Promise<number> {
    const kv = this.env.GATEWAY_KV;
    if (!this.dirty || !kv) {
      return 0;
    }
    const results = await Promise.all([
      withinKvDeadline(() => kv.put(KV_MODELS_STATUS_KEY, JSON.stringify(this.statuses)))
        .then(() => true)
        .catch(() => false),
      withinKvDeadline(() => kv.put(KV_VERIFIER_STATE_KEY, JSON.stringify(this.state)))
        .then(() => true)
        .catch(() => false),
    ]);
    this.dirty = false;
    return results.filter(Boolean).length;
  }
}
