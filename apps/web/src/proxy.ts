// SPDX-License-Identifier: AGPL-3.0-only
import { NextResponse, type NextRequest } from 'next/server';

const SKIP_EXACT_PATHS = new Set([
  '/robots.txt',
  '/sitemap.xml',
  '/llms.txt',
  '/llms-full.txt',
  '/openapi.json',
  '/server.json',
  '/pricing.md',
  '/SKILL.md',
  '/manifest.webmanifest',
  '/favicon.ico',
  '/icon.svg',
  '/apple-touch-icon.png',
  '/og-image.png',
  '/896207be313aed937143c5d1ecf8a6a8.txt',
]);

const SKIP_PREFIXES = ['/_next/', '/api/', '/.well-known/', '/oauth/'];

export function prefersMarkdownResponse(acceptHeader: string | null): boolean {
  if (!acceptHeader) return false;
  const lower = acceptHeader.toLowerCase();
  if (!lower.includes('text/markdown')) return false;

  let mdQuality = -1;
  let mdIndex = -1;
  let htmlQuality = -1;
  let htmlIndex = -1;

  const parts = lower.split(',');
  for (let i = 0; i < parts.length; i++) {
    const rawPart = parts[i]?.trim();
    if (!rawPart) continue;
    const [mediaTypeRaw, ...params] = rawPart.split(';').map((s) => s.trim());
    const mediaType = mediaTypeRaw ?? '';
    let q = 1;
    for (const p of params) {
      if (p.startsWith('q=')) {
        const parsed = Number.parseFloat(p.slice(2));
        if (Number.isFinite(parsed)) {
          q = parsed;
        }
      }
    }
    if (mediaType === 'text/markdown' && q > mdQuality) {
      mdQuality = q;
      mdIndex = i;
    } else if ((mediaType === 'text/html' || mediaType === 'application/xhtml+xml') && q > htmlQuality) {
      htmlQuality = q;
      htmlIndex = i;
    }
  }

  if (mdQuality <= 0) return false;
  if (htmlQuality < 0) return true;
  if (mdQuality > htmlQuality) return true;
  if (mdQuality === htmlQuality && mdIndex < htmlIndex) return true;
  return false;
}

function appendVaryAccept(headers: Headers): void {
  const existing = headers.get('vary');
  if (!existing) {
    headers.set('Vary', 'Accept');
    return;
  }
  const tokens = existing
    .split(',')
    .map((t) => t.trim())
    .filter(Boolean);
  if (!tokens.some((t) => t.toLowerCase() === 'accept')) {
    tokens.push('Accept');
    headers.set('Vary', tokens.join(', '));
  }
}

export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;

  if (
    SKIP_EXACT_PATHS.has(pathname) ||
    SKIP_PREFIXES.some((prefix) => pathname.startsWith(prefix))
  ) {
    return NextResponse.next();
  }

  if (
    (request.method === 'GET' || request.method === 'HEAD') &&
    prefersMarkdownResponse(request.headers.get('accept'))
  ) {
    const rewriteUrl = request.nextUrl.clone();
    rewriteUrl.pathname = pathname === '/' ? '/api/markdown' : `/api/markdown${pathname}`;
    rewriteUrl.search = '';
    const response = NextResponse.rewrite(rewriteUrl);
    appendVaryAccept(response.headers);
    return response;
  }

  const response = NextResponse.next();
  appendVaryAccept(response.headers);
  return response;
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon\\.ico).*)'],
};
