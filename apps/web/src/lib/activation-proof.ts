// SPDX-License-Identifier: AGPL-3.0-only
'use client';

import { fetchBoundedText } from '@wireseal/shared/bounded-fetch';
import type { WiresealJwks } from '@wireseal/shared/crypto/receipt';
import type { WiresealReceipt } from '@wireseal/shared/headers';
import type { verifyGatewayExchangeInBrowser } from './verify-client';

async function readTestReceipt(base: string, id: string, signal: AbortSignal) {
  const encoded = encodeURIComponent(id);
  let unavailable = false;
  for (const url of [`${base}/v1/receipts/${encoded}`, `/api/receipts/${encoded}`]) {
    signal.throwIfAborted();
    try {
      const { response, rawResponseBody } = await fetchBoundedText(fetch, url,
        { signal, cache: 'no-store' }, { timeoutMs: 3_000, maxBytes: 128 * 1024 });
      if (response.status === 404 || response.status === 202) continue;
      if (response.status === 200 && rawResponseBody) return JSON.parse(rawResponseBody) as WiresealReceipt;
    } catch {
      // Still try the other store. An outage alone is not evidence of a pending write.
    }
    unavailable = true;
  }
  return unavailable ? undefined : null;
}

/** Never promote a successful reply to verified on the strength of a header alone. */
export async function inspectActivation(
  exchange: Parameters<typeof verifyGatewayExchangeInBrowser>[2],
  jwks: WiresealJwks,
  apiBase: string,
  signal: AbortSignal,
  supplied?: WiresealReceipt,
) {
  try {
    const receipt = supplied ?? await readTestReceipt(apiBase, exchange.receiptId, signal);
    if (receipt === undefined) return { state: 'unavailable' as const };
    if (!receipt || signal.aborted) return { state: 'pending' as const };
    const { verifyGatewayExchangeInBrowser } = await import('./verify-client');
    const check = await verifyGatewayExchangeInBrowser(receipt, jwks, exchange);
    return check.ok
      ? { state: 'verified' as const, receipt, webCryptoMs: check.durationMs }
      : { state: 'failed' as const, code: check.code };
  } catch {
    return { state: 'unavailable' as const };
  }
}

export type ActivationProof = Awaited<ReturnType<typeof inspectActivation>>;
