// SPDX-License-Identifier: AGPL-3.0-only
import { readBoundedText } from '@wireseal/shared';

/** Small portal requests share an upload deadline and a caller-specific byte limit. */
export async function readWebRequest(request: Request, maxBytes: number) {
  const controller = new AbortController();
  const cancel = () => controller.abort();
  if (request.signal.aborted) cancel();
  request.signal.addEventListener('abort', cancel, { once: true });
  const timer = setTimeout(cancel, 5_000);
  try {
    const { rawResponseBody } = await readBoundedText(request, {
      maxBytes, signal: controller.signal,
    });
    return { ok: true, text: rawResponseBody } as const;
  } catch (error) {
    return { ok: false, reason: error instanceof RangeError ? 'too_large' : 'read_error' } as const;
  } finally {
    clearTimeout(timer);
    request.signal.removeEventListener('abort', cancel);
  }
}
