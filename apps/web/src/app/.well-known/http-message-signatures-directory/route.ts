// SPDX-License-Identifier: AGPL-3.0-only
import { NextResponse } from 'next/server';
import { fetchPublicJwks } from '@/lib/wireseal-data';

export const dynamic = 'force-dynamic';

/**
 * Canonical Wireseal MCP Registry Ed25519 public key (base64url of `p=l8yJV+4Z8hB1gDlCNGiHXIWvLYaPufK17Y0i5IuruQg=`)
 * used as a deterministic fallback when offline or when upstream JWKS is empty, ensuring RFC 9421 Web Bot Auth
 * directory responses always expose at least one valid Ed25519 JWK with `nbf` and `exp`.
 */
const CANONICAL_FALLBACK_ED25519_JWK = {
  kty: 'OKP',
  crv: 'Ed25519',
  alg: 'EdDSA',
  use: 'sig',
  kid: 'wireseal-ed25519-registry-v1',
  x: 'l8yJV-4Z8hB1gDlCNGiHXIWvLYaPufK17Y0i5IuruQg',
} as const;

// 2025-01-01T00:00:00Z .. 2028-01-01T00:00:00Z
const DEFAULT_KEY_NBF_UNIX = 1735689600;
const DEFAULT_KEY_EXP_UNIX = 1830297600;

const DIRECTORY_HEADERS = {
  'Content-Type': 'application/http-message-signatures-directory+json; charset=utf-8',
  'Cache-Control': 'public, max-age=300, s-maxage=3600, stale-while-revalidate=86400',
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
  'Access-Control-Allow-Headers': 'Accept, Content-Type',
  'Cross-Origin-Resource-Policy': 'cross-origin',
  'X-Robots-Tag': 'noindex, follow',
} as const;

export function OPTIONS() {
  return new NextResponse(null, {
    status: 204,
    headers: DIRECTORY_HEADERS,
  });
}

export async function GET() {
  const liveJwks = await fetchPublicJwks().catch(() => ({ keys: [] }));
  const sourceKeys =
    liveJwks.keys.length > 0 ? liveJwks.keys : [CANONICAL_FALLBACK_ED25519_JWK];

  const keys = sourceKeys.map((key) => {
    const raw = key as unknown as Record<string, unknown>;
    const nbf =
      typeof raw.nbf === 'number' && Number.isFinite(raw.nbf)
        ? Math.floor(raw.nbf)
        : DEFAULT_KEY_NBF_UNIX;
    const exp =
      typeof raw.exp === 'number' && Number.isFinite(raw.exp)
        ? Math.floor(raw.exp)
        : DEFAULT_KEY_EXP_UNIX;

    return {
      kty: 'OKP' as const,
      crv: 'Ed25519' as const,
      alg: 'EdDSA' as const,
      use: 'sig' as const,
      kid: key.kid,
      x: key.x,
      nbf,
      exp,
    };
  });

  return new NextResponse(JSON.stringify({ keys }, null, 2), {
    status: 200,
    headers: DIRECTORY_HEADERS,
  });
}
