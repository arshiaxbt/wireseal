// SPDX-License-Identifier: AGPL-3.0-only
import type { VerifierServiceBinding } from './runtime-env';
import { publicSigningKeys } from './public-jwks';

// A binding may outlive its request signal. Bound both dispatch and body reads
// so a stalled verifier cannot hold up key discovery or an unsigned fallback.
export async function fetchVerifierJson(binding: VerifierServiceBinding, request: Request): Promise<unknown> {
  if (!binding.fetch) return null;
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const response = binding.fetch(new Request(request, { signal: controller.signal, redirect: 'manual' }));
    return await Promise.race([
      response.then(res => res.ok ? res.json() : null),
      new Promise<null>(resolve => {
        timer = setTimeout(() => {
          controller.abort();
          resolve(null);
        }, 1800);
      }),
    ]);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchVerifierSigningKeys(binding: VerifierServiceBinding) {
  const raw = await fetchVerifierJson(
    binding,
    new Request('https://verifier.internal/.well-known/wireseal-jwks.json', {
      headers: { Accept: 'application/json' },
      redirect: 'manual',
    }),
  );
  return publicSigningKeys(raw);
}
