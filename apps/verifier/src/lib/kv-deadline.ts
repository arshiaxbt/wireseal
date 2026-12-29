// SPDX-License-Identifier: AGPL-3.0-only
import type { KVNamespaceLike } from '../types.js';

// KV cannot cancel an in-flight operation. Bound the wait and count only
// acknowledged writes. A timed-out put can still reach the cache later.
export async function withinKvDeadline<T>(operation: () => Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      operation(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error('KV deadline exceeded')), 1_500);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/** null is a cache miss. An unavailable binding read is a distinct result. */
export async function readKvText(
  kv: KVNamespaceLike | undefined,
  key: string,
): Promise<string | null | undefined> {
  if (!kv) return null;
  try {
    return await withinKvDeadline(() => kv.get(key, 'text'));
  } catch {
    return undefined;
  }
}
