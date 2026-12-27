// SPDX-License-Identifier: AGPL-3.0-only
import type { FetchLike } from './upstream-client.js';

export const DEFAULT_HEARTBEAT_TIMEOUT_MS = 5_000;

/**
 * Best-effort Better Stack (or compatible dead-man's-switch) cron heartbeat ping.
 *
 * - Validates URL scheme (`https:` / `http:`).
 * - Sends `GET` with `redirect: 'manual'` (Cloudflare Workers invariant) and a 5s timeout.
 * - Never throws or fails the scheduled job.
 */
export async function sendVerifierHeartbeat(
  heartbeatUrl: string | undefined,
  fetchFn?: FetchLike,
  timeoutMs = DEFAULT_HEARTBEAT_TIMEOUT_MS,
): Promise<boolean> {
  const trimmed = heartbeatUrl?.trim();
  if (!trimmed) {
    return false;
  }

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(trimmed);
  } catch {
    return false;
  }

  if (parsedUrl.protocol !== 'https:' && parsedUrl.protocol !== 'http:') {
    return false;
  }

  const impl: FetchLike = fetchFn ?? ((input, init) => fetch(input, init));
  const controller = new AbortController();
  const boundedTimeoutMs = Math.max(1, timeoutMs);
  const timer = setTimeout(() => controller.abort(), boundedTimeoutMs);

  try {
    const response = await impl(parsedUrl.toString(), {
      method: 'GET',
      redirect: 'manual',
      signal: controller.signal,
      headers: {
        'User-Agent': 'Wireseal-Verifier-Heartbeat/1.0',
      },
    });
    if (response.status >= 300 && response.status < 400) {
      return false;
    }
    return response.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}
