// SPDX-License-Identifier: AGPL-3.0-only
import { NextResponse } from 'next/server';

/**
 * OAuth 2.1 Client ID Metadata Document (CIMD) for zero-registration Kilo Gateway OAuth.
 * Dynamically uses the incoming request origin so both `https://wireseal.dev` and staging work.
 */
export async function GET(request: Request) {
  const origin = new URL(request.url).origin;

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
    },
  });
}
