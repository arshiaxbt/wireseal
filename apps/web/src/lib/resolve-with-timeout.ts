// SPDX-License-Identifier: AGPL-3.0-only

/** Bound waits on bindings that have no cancellation primitive. */
export async function resolveWithTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  fallback: T,
  signal?: AbortSignal,
): Promise<T> {
  let timerId: ReturnType<typeof setTimeout> | undefined;
  let onAbort: (() => void) | undefined;
  try {
    return await Promise.race([
      promise.catch(() => fallback),
      new Promise<T>((resolve) => {
        onAbort = () => resolve(fallback);
        if (signal?.aborted) return onAbort();
        signal?.addEventListener('abort', onAbort, { once: true });
        timerId = setTimeout(onAbort, timeoutMs);
      }),
    ]);
  } catch {
    return fallback;
  } finally {
    if (timerId !== undefined) clearTimeout(timerId);
    if (onAbort) signal?.removeEventListener('abort', onAbort);
  }
}
