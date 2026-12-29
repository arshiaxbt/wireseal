// SPDX-License-Identifier: AGPL-3.0-only
import { fetchBoundedText } from '@wireseal/shared/bounded-fetch';

export async function readAccountJson<T>(path: string, headers: HeadersInit, signal: AbortSignal) {
  try {
    const { response, rawResponseBody } = await fetchBoundedText(fetch, path, {
      headers, signal, credentials: 'same-origin', cache: 'no-store',
    }, { timeoutMs: 12_000, maxBytes: 2 * 1024 * 1024 });
    return response.ok ? JSON.parse(rawResponseBody) as T : null;
  } catch {
    return null;
  }
}
