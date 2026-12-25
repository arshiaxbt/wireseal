// SPDX-License-Identifier: AGPL-3.0-only
import { NextResponse } from 'next/server';
import {
  buildAuthorizationServerMetadata,
  buildMcpOAuthCorsHeaders,
  resolveMcpOAuthOrigins,
} from '@/lib/mcp-oauth';

const CORS_HEADERS = buildMcpOAuthCorsHeaders('GET, OPTIONS');

export async function OPTIONS() {
  return new NextResponse(null, {
    status: 204,
    headers: {
      ...CORS_HEADERS,
      'Cross-Origin-Resource-Policy': 'cross-origin',
    },
  });
}

export async function GET(request: Request) {
  const requestUrl = new URL(request.url);
  const { webOrigin } = await resolveMcpOAuthOrigins(requestUrl);
  const metadata = buildAuthorizationServerMetadata(webOrigin);
  const origin = metadata.issuer;

  return NextResponse.json(
    {
      ...metadata,
      agent_auth: {
        skill: `${origin}/auth.md`,
        identity_endpoint: `${origin}/api/account/identities`,
        claim_endpoint: `${origin}/oauth/authorize`,
        events_endpoint: `${origin}/api/keys/telemetry`,
        register_uri: `${origin}/api/oauth/mcp/register`,
        claim_uri: `${origin}/oauth/authorize`,
        revocation_uri: `${origin}/api/keys`,
      },
    },
    {
      status: 200,
      headers: {
        ...CORS_HEADERS,
        'Cache-Control': 'public, max-age=300',
        'Cross-Origin-Resource-Policy': 'cross-origin',
        'X-Robots-Tag': 'noindex, follow',
      },
    },
  );
}
