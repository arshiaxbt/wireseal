// SPDX-License-Identifier: AGPL-3.0-only
import { NextResponse } from 'next/server';
import { resolveBaseUrl } from '@/lib/auth';

/**
 * Legacy retired OAuth endpoint: redirects cleanly (302) to `/keys?notice=zero_dollar_only`
 * so stale bookmarks land gracefully on Wireseal's 100% truly $0.00 recurring key vault.
 */
export async function GET(request: Request) {
  const baseOrigin = await resolveBaseUrl(new URL(request.url));
  const target = new URL('/keys?notice=zero_dollar_only', baseOrigin);
  const response = NextResponse.redirect(target, { status: 302 });
  response.headers.set('Cache-Control', 'no-store');
  return response;
}
