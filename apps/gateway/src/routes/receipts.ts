// SPDX-License-Identifier: AGPL-3.0-only
import { RECEIPT_ID_REGEX } from '@wireseal/shared';
import { Hono } from 'hono';
import {
  cloneMutableResponse,
  getEdgeCache,
  resolveReceiptStore,
  safeWaitUntil,
  type AppEnv,
} from '../env.js';

const RECEIPT_CACHE_CONTROL = 'public, max-age=3600, s-maxage=86400, immutable';

// The edge cache is optional on all public receipt and status reads. Catch
// both synchronous binding failures and rejected Cache API promises.
export async function readPublicCache(key: Request): Promise<Response | undefined> {
  try {
    const cached = await getEdgeCache()?.match(key);
    if (cached) return cloneMutableResponse(cached);
  } catch {
    // Continue to the authoritative source.
  }
}

export async function writePublicCache(key: Request, response: Response): Promise<void> {
  try {
    await getEdgeCache()?.put(key, response.clone());
  } catch {
    // Cache availability must not affect the response or waitUntil.
  }
}

export const receiptsRoute = new Hono<AppEnv>().get('/v1/receipts/:id', async (c) => {
  const receiptId = c.req.param('id').trim();
  if (!RECEIPT_ID_REGEX.test(receiptId)) {
    return c.json(
      {
        error: {
          message: 'Invalid Wireseal receipt ID format.',
          type: 'invalid_request_error',
          code: 'invalid_receipt_id',
        },
      },
      400,
    );
  }

  const cacheKey = new Request(c.req.url, { method: 'GET' });
  const cached = await readPublicCache(cacheKey);
  if (cached) return cached;

  const store = resolveReceiptStore(c.env, c.get('runtime').receiptStore);
  if (!store) {
    return c.json(
      {
        error: {
          message: 'Receipt store binding is not configured.',
          type: 'server_error',
          code: 'receipt_store_unavailable',
        },
      },
      503,
    );
  }

  const receipt = await store.getReceipt(receiptId);
  if (!receipt) {
    return c.json(
      {
        error: {
          message: `Receipt "${receiptId}" was not found or has expired. Wireseal signs every response statelessly by default; send X-Wireseal-Persist-Receipt: true on inference requests to persist receipts for later lookup and Merkle inclusion.`,
          type: 'not_found_error',
          code: 'receipt_not_found',
        },
      },
      404,
    );
  }

  if (receipt.receiptId !== receiptId) {
    return c.json({
      error: {
        message: 'Receipt store returned an inconsistent receipt ID.',
        type: 'server_error',
        code: 'receipt_id_mismatch',
      },
    }, 503, { 'Cache-Control': 'no-store' });
  }

  const isCompacted = typeof receipt.merkleIndex === 'number';
  const response = new Response(JSON.stringify(receipt), {
    status: 200,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': isCompacted ? RECEIPT_CACHE_CONTROL : 'no-store',
    },
  });

  if (isCompacted) {
    safeWaitUntil(c, writePublicCache(cacheKey, response));
  }

  return response;
});
