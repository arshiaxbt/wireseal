// SPDX-License-Identifier: AGPL-3.0-only
import { fetchBoundedText } from '@wireseal/shared/bounded-fetch';
import { getGatewayServiceBinding } from '@/lib/runtime-env';
import { getPublicApiBaseUrl } from '@/lib/utils';

export interface GatewayReadOptions {
  timeoutMs?: number;
  revalidate?: number;
  signal?: AbortSignal;
}

/** One deadline covers binding lookup, headers and the entire telemetry body. */
export async function fetchGatewayJson(
  path: string,
  { timeoutMs = 4_000, revalidate, signal }: GatewayReadOptions = {},
): Promise<{ ok: boolean; status: number; data: Record<string, unknown> | null }> {
  let status = 0;
  try {
    const { response, rawResponseBody } = await fetchBoundedText(
      async (url, init) => {
        const gateway = await getGatewayServiceBinding();
        init?.signal?.throwIfAborted();
        if (gateway) return gateway.fetch(new Request(url, init));
        return fetch(url, {
          ...init,
          redirect: 'manual',
          ...(revalidate ? { next: { revalidate } } : { cache: 'no-store' }),
        });
      },
      getPublicApiBaseUrl().replace(/\/+$/, '') + path,
      { headers: { Accept: 'application/json' }, signal },
      { timeoutMs, maxBytes: 2 * 1024 * 1024 },
    );
    status = response.status;
    if ((status >= 300 && status < 400) || !response.ok) return { ok: false, status, data: null };
    const data = JSON.parse(rawResponseBody);
    if (!data || typeof data !== 'object' || Array.isArray(data)) return { ok: false, status, data: null };
    return { ok: true, status, data };
  } catch {
    return { ok: false, status, data: null };
  }
}
