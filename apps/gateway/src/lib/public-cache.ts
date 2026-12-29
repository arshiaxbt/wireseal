// SPDX-License-Identifier: AGPL-3.0-only
import { cloneMutableResponse, getEdgeCache } from '../env.js';

// The edge cache is optional on public reads. Catch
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
