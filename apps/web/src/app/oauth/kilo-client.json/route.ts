// SPDX-License-Identifier: AGPL-3.0-only
import { NextResponse } from 'next/server';
import { resolveBaseUrl } from '@/lib/auth';

/**
 * OAuth 2.1 Client ID Metadata Document (CIMD) for zero-registration Kilo Gateway OAuth.
 * Resolves origin strictly via `resolveBaseUrl` so forged `Host` headers can never poison cached metadata.
 */
export async function GET(request: Request) {
  const origin = await resolveBaseUrl(new URL(request.url));

  const metadata = {
    client_id: `${origin}/oauth/kilo-client.json`,
    client_name: 'Wireseal',
    client_uri: origin,
    redirect_uris: [`${origin}/api/oauth/kilo/callback`],
    grant_types: ['authorization_code', 'refresh_token'],
    response_types: ['code'],
    token_endpoint_auth_method: 'none',
  };

  return NextResponse.json(metadata, {
    status: 200,
    headers: {
      'Content-Type': 'application/json',
      'Cache-Control': 'public, max-age=3600',
      'X-Robots-Tag': 'noindex, nofollow',
    },
  });
}
