// SPDX-License-Identifier: Apache-2.0
import {
  buildConsistencyProofFromTiles,
  buildInclusionProofFromTiles,
  computeMerkleRoot,
  hashNode,
  parseTileBytes,
  tilePathFor,
  TILE_WIDTH,
} from '@wireseal/shared';
import { normalizeApiBaseUrl, type FetchLike } from './http.js';

class MissingTileError extends Error {}

function largestPowerOfTwoLessThan(n: number): number {
  let k = 1;
  while (k * 2 < n) {
    k *= 2;
  }
  return k;
}

function isPowerOfTwo(n: number): boolean {
  const value = BigInt(n);
  return value > 0n && (value & (value - 1n)) === 0n;
}

function assertTreeRange(start: number, end: number, treeSize: number): void {
  if (
    !Number.isSafeInteger(start) || !Number.isSafeInteger(end) || !Number.isSafeInteger(treeSize) ||
    start < 0 || start > end || end > treeSize
  ) {
    throw new RangeError(`Invalid subtree [${start}, ${end}) for tree size ${treeSize}`);
  }
}

function log2PowerOfTwo(n: number): number {
  let k = 0;
  let v = n;
  while (v > 1) {
    v /= 2;
    k++;
  }
  return k;
}

export class TileFetcher {
  private readonly baseUrl: string;
  private readonly fetchFn: FetchLike;
  private readonly signal: AbortSignal | undefined;
  private readonly cache = new Map<string, Promise<Uint8Array<ArrayBuffer> | null>>();
  private fetchedTileCount = 0;

  constructor(
    apiBaseUrl: string,
    fetchFn: FetchLike = globalThis.fetch,
    signal?: AbortSignal,
  ) {
    this.baseUrl = normalizeApiBaseUrl(apiBaseUrl);
    this.fetchFn = fetchFn;
    this.signal = signal;
  }

  get tilesFetched(): number {
    return this.fetchedTileCount;
  }

  private readTile(path: string): Promise<Uint8Array<ArrayBuffer> | null> {
    let pending = this.cache.get(path);
    if (!pending) {
      pending = this.downloadTile(path);
      this.cache.set(path, pending);
    }
    return pending;
  }

  private async downloadTile(path: string): Promise<Uint8Array<ArrayBuffer> | null> {
    const res = await this.fetchFn(`${this.baseUrl}/v1/transparency/${path}`, {
      method: 'GET',
      headers: { Accept: 'application/octet-stream' },
      ...(this.signal ? { signal: this.signal } : {}),
    });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`Failed to fetch C2SP tile ${path}: HTTP ${res.status}`);
    const bytes = new Uint8Array(await res.arrayBuffer());
    this.fetchedTileCount++;
    return bytes;
  }

  /**
   * Fetches a C2SP tlog-tile at (level, index) for a tree of size `treeSize`.
   * Automatically computes partial width when the tile is incomplete and falls back
   * to the full tile path if a server serves the complete tile.
   */
  async fetchTile(
    level: number,
    index: number,
    treeSize: number,
  ): Promise<Uint8Array<ArrayBuffer>[]> {
    if (!Number.isSafeInteger(treeSize) || treeSize <= 0) {
      throw new RangeError(`Invalid tile tree size ${treeSize}`);
    }
    const levelSpan = Math.pow(TILE_WIDTH, level);
    const totalNodesAtLevel = Math.floor(treeSize / levelSpan);
    const remaining = totalNodesAtLevel - index * TILE_WIDTH;
    if (remaining <= 0) {
      throw new RangeError(
        `Tile (${level}, ${index}) is out of range for treeSize ${treeSize}`,
      );
    }

    const expectedWidth = Math.min(TILE_WIDTH, remaining);
    const partialWidth = expectedWidth < TILE_WIDTH ? expectedWidth : undefined;
    const primaryPath = tilePathFor(level, index, partialWidth);

    let bytes = await this.readTile(primaryPath);
    if (bytes === null && partialWidth !== undefined) {
      bytes = await this.readTile(tilePathFor(level, index));
    }
    if (bytes === null) throw new MissingTileError(`Missing C2SP tile ${primaryPath}: HTTP 404`);
    const hashes = parseTileBytes(bytes);
    if (hashes.length < expectedWidth) {
      throw new Error(
        `C2SP tile ${primaryPath} returned ${hashes.length} hashes, expected at least ${expectedWidth}`,
      );
    }
    return hashes.slice(0, expectedWidth);
  }

  /**
   * Computes the RFC 6962 / C2SP Merkle subtree hash for leaf range [start, end)
   * using O(log N) C2SP tile fetches.
   */
  async computeSubtreeHash(
    start: number,
    end: number,
    treeSize: number,
  ): Promise<Uint8Array<ArrayBuffer>> {
    assertTreeRange(start, end, treeSize);
    const length = end - start;
    if (length === 0) {
      return computeMerkleRoot([]);
    }

    if (isPowerOfTwo(length) && start % length === 0) {
      const k = log2PowerOfTwo(length);
      const level = Math.floor(k / 8);
      const remBits = k % 8;
      const levelSpan = Math.pow(TILE_WIDTH, level);
      const startNode = start / levelSpan;
      const nodeCount = 1 << remBits;
      const tileIndex = Math.floor(startNode / TILE_WIDTH);
      const offsetInTile = startNode % TILE_WIDTH;

      try {
        const tileHashes = await this.fetchTile(level, tileIndex, treeSize);
        const segment = tileHashes.slice(offsetInTile, offsetInTile + nodeCount);
        if (segment.length !== nodeCount) {
          throw new Error(
            `Incomplete tile segment at level ${level}, tile ${tileIndex} (got ${segment.length}/${nodeCount})`,
          );
        }
        return computeMerkleRoot(segment);
      } catch (error) {
        // As in the shared proof builder, split unmaterialized upper levels only.
        if (level === 0 || !(error instanceof MissingTileError)) throw error;
      }
    }

    const split = largestPowerOfTwoLessThan(length);
    const [left, right] = await Promise.all([
      this.computeSubtreeHash(start, start + split, treeSize),
      this.computeSubtreeHash(start + split, end, treeSize),
    ]);
    return hashNode(left, right);
  }

  /**
   * Builds an RFC 6962 / C2SP inclusion proof for `leafIndex` in a tree of size `treeSize`
   * using C2SP tiles fetched from this API base URL.
   */
  async buildInclusionProof(
    leafIndex: number,
    treeSize: number,
  ): Promise<Uint8Array<ArrayBuffer>[]> {
    return buildInclusionProofFromTiles(leafIndex, treeSize, (path) => this.readTile(path));
  }

  /**
   * Builds an RFC 6962 / C2SP consistency proof from `firstTreeSize` to `secondTreeSize`
   * by fetching only the required C2SP tiles.
   */
  async buildConsistencyProof(
    firstTreeSize: number,
    secondTreeSize: number,
  ): Promise<Uint8Array<ArrayBuffer>[]> {
    return buildConsistencyProofFromTiles(firstTreeSize, secondTreeSize, (path) => this.readTile(path));
  }
}
