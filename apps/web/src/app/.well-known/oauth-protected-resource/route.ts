// SPDX-License-Identifier: AGPL-3.0-only
import { NextResponse } from 'next/server';
import {
  buildMcpOAuthCorsHeaders,
  buildProtectedResourceMetadata,
  resolveMcpOAuthOrigins,
} from '@/lib/mcp-oauth';

const CORS_HEADERS = buildMcpOAuthCorsHeaders('GET, OPTIONS');

export async function OPTIONS() {
  return new NextResponse(null, {
    status: 204,
    headers: CORS_HEADERS,
  });
}

export async function GET(request: Request) {
  const requestUrl = new URL(request.url);
  const { webOrigin, mcpResource } = await resolveMcpOAuthOrigins(requestUrl);
  const metadata = buildProtectedResourceMetadata(webOrigin, mcpResource);

  return NextResponse.json(metadata, {
    status: 200,
    headers: {
      ...CORS_HEADERS,
      'Cache-Control': 'public, max-age=300',
      'X-Robots-Tag': 'noindex, follow',
    },
  });
}
