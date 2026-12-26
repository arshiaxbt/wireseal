// SPDX-License-Identifier: AGPL-3.0-only
import { NextResponse } from 'next/server';
import { resolveBaseUrl } from './auth';
import { isSameOriginRequest } from './mcp-oauth';

function hasRealSessionCookie(reqHeaders: Headers): boolean {
  const cookieHeader = reqHeaders.get('cookie') ?? '';
  if (!cookieHeader) return false;
  return (
    cookieHeader.includes('session_token') ||
    cookieHeader.includes('session_data') ||
    cookieHeader.includes('better-auth')
  );
}

/**
 * Enforces same-origin CSRF validation (and JSON Content-Type) on cookie-authenticated mutations.
 * - Real browser session cookies always trigger strict `Origin`/`Referer` checking against the
 *   canonical resolved origin (never trusting `X-Forwarded-Host`).
 * - Requests carrying `Origin` or `Referer` headers are always checked even without session cookies.
 * - Non-cookie callers without `Origin`/`Referer` (e.g. direct server/unit calls) pass through to auth.
 */
export async function checkCookieMutationCsrf(
  request: Request,
  reqHeaders: Headers,
  requestUrl: URL,
): Promise<NextResponse | null> {
  const hasSessionCookie = hasRealSessionCookie(reqHeaders);
  const hasOriginOrReferer = Boolean(reqHeaders.get('origin') || reqHeaders.get('referer'));

  if (!hasSessionCookie && !hasOriginOrReferer) {
    return null;
  }

  const canonicalOrigin = await resolveBaseUrl(requestUrl);
  const allowedOrigins = new Set<string>([canonicalOrigin]);
  if (canonicalOrigin === 'https://wireseal.dev') {
    allowedOrigins.add('https://www.wireseal.dev');
  }

  if (!isSameOriginRequest(reqHeaders, Array.from(allowedOrigins))) {
    return NextResponse.json(
      { error: 'Cross-origin mutation request rejected.', code: 'csrf_rejected' },
      { status: 403, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  if (hasSessionCookie && request.method !== 'GET' && request.method !== 'HEAD') {
    const contentType = (request.headers.get('content-type') ?? '').toLowerCase();
    if (!contentType.includes('application/json')) {
      return NextResponse.json(
        { error: 'Content-Type must be application/json.', code: 'unsupported_media_type' },
        { status: 415, headers: { 'Cache-Control': 'no-store' } },
      );
    }
  }

  return null;
}
