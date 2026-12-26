// SPDX-License-Identifier: Apache-2.0
import {
  buildInclusionProofFromTiles,
  computeMerkleRoot,
  hashNode,
  parseTileBytes,
  tilePathFor,
  TILE_WIDTH,
} from '@wireseal/shared';
import { normalizeApiBaseUrl, type FetchLike } from './http.js';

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
  private readonly cache = new Map<string, Uint8Array<ArrayBuffer>[]>();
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

    const cached = this.cache.get(primaryPath);
    if (cached) {
      return cached;
    }

    let res = await this.fetchFn(`${this.baseUrl}/v1/transparency/${primaryPath}`, {
      method: 'GET',
      headers: { Accept: 'application/octet-stream' },
      ...(this.signal ? { signal: this.signal } : {}),
    });

    // Per C2SP tlog-tiles, a server may serve the full tile even when a partial tile is requested.
    if (!res.ok && partialWidth !== undefined) {
      const fullPath = tilePathFor(level, index);
      const cachedFull = this.cache.get(fullPath);
      if (cachedFull && cachedFull.length >= expectedWidth) {
        return cachedFull.slice(0, expectedWidth);
      }
      const fallbackRes = await this.fetchFn(`${this.baseUrl}/v1/transparency/${fullPath}`, {
        method: 'GET',
        headers: { Accept: 'application/octet-stream' },
        ...(this.signal ? { signal: this.signal } : {}),
      });
      if (fallbackRes.ok) {
        res = fallbackRes;
      }
    }

    if (!res.ok) {
      throw new Error(
        `Failed to fetch C2SP tile ${primaryPath}: HTTP ${res.status}`,
      );
    }

    const bytes = new Uint8Array(await res.arrayBuffer());
    const hashes = parseTileBytes(bytes);
    if (hashes.length < expectedWidth) {
      throw new Error(
        `C2SP tile ${primaryPath} returned ${hashes.length} hashes, expected at least ${expectedWidth}`,
      );
    }

    this.fetchedTileCount++;
    const slice = hashes.slice(0, expectedWidth);
    this.cache.set(primaryPath, slice);
    return slice;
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

      const tileHashes = await this.fetchTile(level, tileIndex, treeSize);
      const segment = tileHashes.slice(offsetInTile, offsetInTile + nodeCount);
      if (segment.length !== nodeCount) {
        throw new Error(
          `Incomplete tile segment at level ${level}, tile ${tileIndex} (got ${segment.length}/${nodeCount})`,
        );
      }
      return computeMerkleRoot(segment);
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
    return buildInclusionProofFromTiles(leafIndex, treeSize, async (tilePath) => {
      const res = await this.fetchFn(`${this.baseUrl}/v1/transparency/${tilePath}`, {
        method: 'GET',
        headers: { Accept: 'application/octet-stream' },
        ...(this.signal ? { signal: this.signal } : {}),
      });
      if (!res.ok) {
        return null;
      }
      this.fetchedTileCount++;
      return new Uint8Array(await res.arrayBuffer());
    });
  }

  /**
   * Builds an RFC 6962 / C2SP consistency proof from `firstTreeSize` to `secondTreeSize`
   * by fetching only the required C2SP tiles.
   */
  async buildConsistencyProof(
    firstTreeSize: number,
    secondTreeSize: number,
  ): Promise<Uint8Array<ArrayBuffer>[]> {
    assertTreeRange(0, firstTreeSize, secondTreeSize);
    if (firstTreeSize === 0 || firstTreeSize === secondTreeSize) {
      return [];
    }
    return this.consistencySubproof(firstTreeSize, 0, secondTreeSize, true, secondTreeSize);
  }

  private async consistencySubproof(
    firstSize: number,
    start: number,
    end: number,
    isCompleteSubtree: boolean,
    treeSize: number,
  ): Promise<Uint8Array<ArrayBuffer>[]> {
    const length = end - start;
    if (firstSize === length) {
      if (isCompleteSubtree) {
        return [];
      }
      return [await this.computeSubtreeHash(start, end, treeSize)];
    }
    const split = largestPowerOfTwoLessThan(length);
    if (firstSize <= split) {
      const [sub, rightHash] = await Promise.all([
        this.consistencySubproof(firstSize, start, start + split, isCompleteSubtree, treeSize),
        this.computeSubtreeHash(start + split, end, treeSize),
      ]);
      return [...sub, rightHash];
    }
    const [sub, leftHash] = await Promise.all([
      this.consistencySubproof(firstSize - split, start + split, end, false, treeSize),
      this.computeSubtreeHash(start, start + split, treeSize),
    ]);
    return [...sub, leftHash];
  }
}
