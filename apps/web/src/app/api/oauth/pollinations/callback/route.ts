// SPDX-License-Identifier: AGPL-3.0-only
import { NextResponse } from 'next/server';
import { resolveBaseUrl } from '@/lib/auth';

/**
 * Legacy retired OAuth callback: leaves pending flows untouched and redirects (302)
 * to `/keys?notice=zero_dollar_only`.
 */
export async function GET(request: Request) {
  const rawUrl = new URL(request.url);
  const baseOrigin = await resolveBaseUrl(rawUrl);
  const target = new URL('/keys?notice=zero_dollar_only', baseOrigin);
  const response = NextResponse.redirect(target, { status: 302 });
  response.headers.set('Cache-Control', 'no-store');
  return response;
}
