// SPDX-License-Identifier: AGPL-3.0-only
import type { Ed25519PublicJwk, WiresealJwks } from '@wireseal/shared/crypto/receipt';

// Use the same public projection for the HTTP proxy, browser cache and
// server-rendered directory. One malformed entry must not hide a retained key.
export function publicSigningKeys(raw: unknown): WiresealJwks {
  const keys: Ed25519PublicJwk[] = [];
  if (!raw || typeof raw !== 'object' || !('keys' in raw) || !Array.isArray(raw.keys)) return { keys };
  for (const item of raw.keys) {
    if (!item || typeof item !== 'object') continue;
    const { kty, crv, x, kid, use, alg } = item;
    if (kty !== 'OKP' || crv !== 'Ed25519' || typeof x !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(x) ||
        typeof kid !== 'string' || !kid.trim() || kid.length > 128 ||
        (use !== undefined && use !== 'sig') || (alg !== undefined && alg !== 'EdDSA')) continue;
    keys.push({ kty, crv, kid, x, use: 'sig', alg: 'EdDSA' });
  }
  return { keys };
}
