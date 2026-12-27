// SPDX-License-Identifier: AGPL-3.0-only
import { NextResponse } from 'next/server';
import { fetchPublicJwks } from '@/lib/wireseal-data';

export const dynamic = 'force-dynamic';

const DID_ID = 'did:web:wireseal.dev';
const DID_CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
  'Access-Control-Allow-Headers': 'Accept',
  'Cross-Origin-Resource-Policy': 'cross-origin',
  'Cache-Control': 'public, s-maxage=3600, stale-while-revalidate=86400',
  'X-Robots-Tag': 'noindex, follow',
} as const;

export function buildDidDocument(
  keys: ReadonlyArray<{
    readonly kty: 'OKP';
    readonly crv: 'Ed25519';
    readonly x: string;
    readonly kid: string;
    readonly use?: string;
    readonly alg?: string;
  }>,
) {
  const verificationMethod = keys.map((jwk) => {
    const id = `${DID_ID}#${jwk.kid}`;
    return {
      id,
      type: 'JsonWebKey2020',
      controller: DID_ID,
      publicKeyJwk: {
        kty: jwk.kty,
        crv: jwk.crv,
        x: jwk.x,
        kid: jwk.kid,
        use: jwk.use ?? 'sig',
        alg: jwk.alg ?? 'EdDSA',
      },
    };
  });
  const keyRefs = verificationMethod.map((vm) => vm.id);

  return {
    '@context': [
      'https://www.w3.org/ns/did/v1',
      'https://w3id.org/security/suites/jws-2020/v1',
    ],
    id: DID_ID,
    controller: DID_ID,
    alsoKnownAs: ['https://wireseal.dev', 'https://api.wireseal.dev'],
    verificationMethod,
    authentication: keyRefs,
    assertionMethod: keyRefs,
    service: [
      {
        id: `${DID_ID}#gateway`,
        type: 'WiresealAIGateway',
        serviceEndpoint: 'https://api.wireseal.dev/v1',
      },
      {
        id: `${DID_ID}#mcp`,
        type: 'ModelContextProtocol',
        serviceEndpoint: 'https://api.wireseal.dev/mcp',
      },
      {
        id: `${DID_ID}#jwks`,
        type: 'JsonWebKeySet',
        serviceEndpoint: 'https://api.wireseal.dev/.well-known/wireseal-jwks.json',
      },
      {
        id: `${DID_ID}#transparency-log`,
        type: 'C2SPTransparencyLog',
        serviceEndpoint: 'https://api.wireseal.dev/v1/transparency/checkpoint',
      },
    ],
  };
}

export async function OPTIONS() {
  return new NextResponse(null, {
    status: 204,
    headers: DID_CORS_HEADERS,
  });
}

export async function HEAD() {
  return new NextResponse(null, {
    status: 200,
    headers: {
      ...DID_CORS_HEADERS,
      'Content-Type': 'application/did+json; charset=utf-8',
    },
  });
}

export async function GET() {
  const jwks = await fetchPublicJwks();
  const doc = buildDidDocument(jwks.keys);
  return new NextResponse(JSON.stringify(doc, null, 2), {
    status: 200,
    headers: {
      ...DID_CORS_HEADERS,
      'Content-Type': 'application/did+json; charset=utf-8',
    },
  });
}
