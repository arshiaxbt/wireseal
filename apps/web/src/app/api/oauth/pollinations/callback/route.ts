// SPDX-License-Identifier: AGPL-3.0-only
import { NextResponse } from 'next/server';
import { buildPkceClearCookieHeader } from '@/lib/oauth-pkce';

/**
 * Legacy retired OAuth callback: clears any stale PKCE cookie and redirects cleanly (302)
 * to `/keys?notice=zero_dollar_only`.
 */
export async function GET(request: Request) {
  const requestUrl = new URL(request.url);
  const target = new URL('/keys?notice=zero_dollar_only', requestUrl.origin);
  const response = NextResponse.redirect(target, { status: 302 });
  response.headers.set('Cache-Control', 'no-store');
  response.headers.append('Set-Cookie', buildPkceClearCookieHeader(requestUrl));
  return response;
}
