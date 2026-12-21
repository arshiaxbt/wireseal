// SPDX-License-Identifier: AGPL-3.0-only
import { NextResponse } from 'next/server';
import { headers } from 'next/headers';
import { resolveCredentialActor } from '@/lib/credentials-store';
import {
  buildNewKeyClearCookieHeader,
  verifyNewKeyRevealCookie,
} from '@/lib/oauth-session';

/**
 * Single-use reveal endpoint for a freshly auto-minted `wsl_live_...` key sealed during
 * 1-Click OAuth Login. Requires a valid authenticated session matching the encrypted cookie's
 * `userId` (AAD `new-key:<userId>`), and ALWAYS expires the cookie on exit.
 */
export async function POST(request: Request) {
  const requestUrl = new URL(request.url);
  const reqHeaders = await headers();
  const clearHeader = buildNewKeyClearCookieHeader(requestUrl);
  const actor = await resolveCredentialActor(reqHeaders, { requestUrl });

  if (!actor) {
    const response = NextResponse.json(
      { error: 'Authentication required.' },
      { status: 401, headers: { 'Cache-Control': 'no-store' } },
    );
    response.headers.append('Set-Cookie', clearHeader);
    return response;
  }

  const revealed = await verifyNewKeyRevealCookie({
    requestUrl,
    cookieHeader: request.headers.get('cookie') ?? reqHeaders.get('cookie'),
    userId: actor.userId,
    isDemo: actor.isDemo,
  });

  const response = NextResponse.json(
    revealed
      ? { key: revealed.key, model: revealed.model, provider: revealed.provider }
      : { key: null, model: null, provider: null },
    { status: 200, headers: { 'Cache-Control': 'no-store' } },
  );
  response.headers.append('Set-Cookie', clearHeader);
  return response;
}
