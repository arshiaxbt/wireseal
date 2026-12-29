// SPDX-License-Identifier: AGPL-3.0-only
import { NextResponse, type NextRequest } from 'next/server';
import { LOCALE_COOKIE_NAME } from '@/lib/i18n/types';
import { parseLocalizedPathname } from '@/lib/i18n/routing';

const SKIP_EXACT_PATHS = new Set([
  '/robots.txt',
  '/sitemap.xml',
  '/schemamap.xml',
  '/llms.txt',
  '/llms-full.txt',
  '/models/llms.txt',
  '/guides/llms.txt',
  '/developers/llms.txt',
  '/openapi.json',
  '/server.json',
  '/pricing.md',
  '/SKILL.md',
  '/auth.md',
  '/index.md',
  '/ask',
  '/manifest.webmanifest',
  '/favicon.ico',
  '/icon.svg',
  '/apple-touch-icon.png',
  '/og-image.png',
  '/896207be313aed937143c5d1ecf8a6a8.txt',
]);

const SKIP_PREFIXES = ['/_next/', '/api/', '/.well-known/', '/oauth/'];

const PUBLIC_CONTENT_EXACT_PATHS = new Set([
  '/',
  '/pricing',
  '/models',
  '/guides',
  '/compare',
  '/about',
  '/connect',
  '/developers',
  '/developers/reference',
  '/sandbox',
  '/security',
  '/kyoto',
  '/verify',
  '/status',
  '/providers',
  '/free-ai-api',
  '/observatory',
  '/contact',
  '/privacy',
  '/terms',
  '/free-tts-api',
  '/free-stt-whisper-api',
  '/free-ocr-api',
  '/free-image-api',
  '/free-embeddings-rerank-api',
]);

const PUBLIC_CONTENT_PREFIXES = ['/models/', '/guides/', '/compare/', '/providers/', '/free/'];

const AGENT_BOT_UA_RE = /(?:Claude-User|Perplexity-User|ChatGPT-User)/i;

export function isAgentBotUserAgent(userAgent: string | null): boolean {
  if (!userAgent) return false;
  return AGENT_BOT_UA_RE.test(userAgent);
}

export function isPublicContentPath(pathname: string): boolean {
  const clean = pathname.length > 1 && pathname.endsWith('/') ? pathname.slice(0, -1) : pathname;
  const parsed = parseLocalizedPathname(clean);
  if (parsed.hasPrefix && !parsed.hasEnglishPrefix && parsed.isLocalizedRoute) {
    return PUBLIC_CONTENT_EXACT_PATHS.has(parsed.basePath);
  }
  return (
    PUBLIC_CONTENT_EXACT_PATHS.has(clean) ||
    PUBLIC_CONTENT_PREFIXES.some((prefix) => clean.startsWith(prefix))
  );
}

// Match the edge worker's cache format and fast HEAD handling. A more
// specific range (including q=0) takes precedence over a bot's wildcard.
function parseAcceptMetrics(acceptHeader: string | null) {
  let mdQ = -1;
  let mdIdx = -1;
  let htmlQ = -1;
  let htmlIdx = -1;
  let textQ = -1;
  let anyQ = -1;
  for (const [i, part] of (acceptHeader ?? '').toLowerCase().split(',').entries()) {
    const [type, ...params] = part.split(';').map(s => s.trim());
    let q = 1;
    for (const param of params) {
      if (!param.startsWith('q=')) continue;
      const parsed = Number(param.slice(2));
      q = parsed >= 0 && parsed <= 1 ? parsed : 0;
    }
    if (type === 'text/markdown' && q > mdQ) {
      mdQ = q;
      mdIdx = i;
    } else if ((type === 'text/html' || type === 'application/xhtml+xml') && q > htmlQ) {
      htmlQ = q;
      htmlIdx = i;
    } else if (type === 'text/*') {
      textQ = Math.max(textQ, q);
    } else if (type === '*/*') {
      anyQ = Math.max(anyQ, q);
    }
  }
  return { mdQ, mdIdx, htmlQ, htmlIdx, textQ, anyQ };
}

export function acceptExplicitlyIncludesHtml(acceptHeader: string | null): boolean {
  return parseAcceptMetrics(acceptHeader).htmlQ > 0;
}

export function prefersMarkdownResponse(acceptHeader: string | null, bot = false): boolean {
  if (!acceptHeader?.trim()) return bot;
  if (!bot && !acceptHeader.toLowerCase().includes('text/markdown')) return false;
  const { mdQ, mdIdx, htmlQ, htmlIdx, textQ, anyQ } = parseAcceptMetrics(acceptHeader);
  if (mdQ < 0) return bot && htmlQ <= 0 && (textQ >= 0 ? textQ : anyQ) > 0;
  return mdQ > 0 && (mdQ > htmlQ || (mdQ === htmlQ && mdIdx < htmlIdx));
}

function appendVaryTokens(headers: Headers, requiredTokens: readonly string[]): void {
  const existing = headers.get('vary');
  const tokens = existing
    ? existing
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean)
    : [];
  for (const req of requiredTokens) {
    if (!tokens.some((t) => t.toLowerCase() === req.toLowerCase())) {
      tokens.push(req);
    }
  }
  if (tokens.length > 0) {
    headers.set('Vary', tokens.join(', '));
  }
}

export function buildAgentDiscoveryLinkHeader(pathname: string): string {
  const clean = pathname.length > 1 && pathname.endsWith('/') ? pathname.slice(0, -1) : pathname;
  const mdTwin = clean === '/' || clean === '' ? '/index.md' : `${clean}.md`;
  return [
    '</.well-known/api-catalog>; rel="api-catalog"',
    '</.well-known/ard.json>; rel="ard"',
    '</llms.txt>; rel="describedby"; type="text/markdown"',
    `<${mdTwin}>; rel="alternate"; type="text/markdown"`,
    '</sitemap.xml>; rel="sitemap"; type="application/xml"',
    '</openapi.json>; rel="service-desc"; type="application/openapi+json"',
    '</.well-known/mcp/server-card.json>; rel="mcp-server-card"',
  ].join(', ');
}

function isStagingOrWorkersDevRequest(request: NextRequest): boolean {
  const envName = (process.env.ENVIRONMENT || '').trim().toLowerCase();
  if (envName === 'staging') return true;
  // Strictly inspect trusted Host / request hostname (never untrusted X-Forwarded-Host)
  const host = (request.headers.get('host') || request.nextUrl.hostname || '')
    .trim()
    .toLowerCase();
  const hostname = host.split(':')[0] ?? '';
  return hostname.endsWith('.workers.dev') || hostname === 'workers.dev';
}

function withStagingRobotsTag(
  response: NextResponse,
  isStaging: boolean,
): NextResponse {
  if (isStaging) {
    response.headers.set('X-Robots-Tag', 'noindex, nofollow, noarchive');
  }
  return response;
}

export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const isStaging = isStagingOrWorkersDevRequest(request);
  const isGetOrHead = request.method === 'GET' || request.method === 'HEAD';

  if (isGetOrHead && pathname === '/skill.md') {
    const rewriteUrl = request.nextUrl.clone();
    rewriteUrl.pathname = '/SKILL.md';
    rewriteUrl.search = '';
    const response = NextResponse.rewrite(rewriteUrl);
    response.headers.set('Cross-Origin-Resource-Policy', 'cross-origin');
    return withStagingRobotsTag(response, isStaging);
  }

  if (
    SKIP_EXACT_PATHS.has(pathname) ||
    SKIP_PREFIXES.some((prefix) => pathname.startsWith(prefix))
  ) {
    return withStagingRobotsTag(NextResponse.next(), isStaging);
  }

  // 0. Subfolder i18n canonicalization:
  //    - /en and /en/... -> 308 to unprefixed canonical English route
  //    - /(fa|zh|es)/<non-localized-route> -> 308 to unprefixed English route (preserving UI locale cookie)
  //    - Never auto-redirect by IP or Accept-Language (Google Search Central guidance)
  if (isGetOrHead) {
    const isMdRequest = pathname.endsWith('.md') && pathname.length > 3;
    const probePath = isMdRequest ? pathname.slice(0, -3) : pathname;
    const parsedPath = parseLocalizedPathname(probePath);

    if (parsedPath.hasEnglishPrefix) {
      const redirectUrl = request.nextUrl.clone();
      redirectUrl.pathname = isMdRequest
        ? parsedPath.basePath === '/'
          ? '/index.md'
          : `${parsedPath.basePath}.md`
        : parsedPath.basePath;
      return withStagingRobotsTag(NextResponse.redirect(redirectUrl, 308), isStaging);
    }

    if (parsedPath.hasPrefix && !parsedPath.isLocalizedRoute) {
      const redirectUrl = request.nextUrl.clone();
      redirectUrl.pathname = isMdRequest
        ? parsedPath.basePath === '/'
          ? '/index.md'
          : `${parsedPath.basePath}.md`
        : parsedPath.basePath;
      const redirectRes = NextResponse.redirect(redirectUrl, 308);
      redirectRes.cookies.set(LOCALE_COOKIE_NAME, parsedPath.locale, {
        path: '/',
        maxAge: 31536000,
        sameSite: 'lax',
      });
      return withStagingRobotsTag(redirectRes, isStaging);
    }
  }

  const parsedCurrent = parseLocalizedPathname(pathname);

  // 1. Markdown URL Twins (e.g. /models.md -> /api/markdown/models, /fa/models.md -> /api/markdown/fa/models)
  if (isGetOrHead && pathname.endsWith('.md') && pathname.length > 3) {
    const targetSlug = pathname.slice(0, -3);
    const rewriteUrl = request.nextUrl.clone();
    rewriteUrl.pathname =
      targetSlug === '' || targetSlug === '/index' ? '/api/markdown' : `/api/markdown${targetSlug}`;
    rewriteUrl.search = '';
    const response = NextResponse.rewrite(rewriteUrl);
    response.headers.set(
      'X-Robots-Tag',
      isStaging ? 'noindex, nofollow, noarchive' : 'noindex, follow',
    );
    response.headers.set('Cross-Origin-Resource-Policy', 'cross-origin');
    response.headers.set('Content-Language', 'en');
    appendVaryTokens(response.headers, ['Accept', 'User-Agent']);
    return response;
  }

  const acceptHeader = request.headers.get('accept');
  const userAgent = request.headers.get('user-agent');
  const bot = isAgentBotUserAgent(userAgent) && isPublicContentPath(pathname);

  // 2. Negotiate the representation before applying the bot default.
  if (isGetOrHead && prefersMarkdownResponse(acceptHeader, bot)) {
    const cleanPath =
      pathname.length > 1 && pathname.endsWith('/') ? pathname.slice(0, -1) : pathname;
    const rewriteUrl = request.nextUrl.clone();
    rewriteUrl.pathname =
      cleanPath === '/pricing'
        ? '/pricing.md'
        : cleanPath === '/'
          ? '/api/markdown'
          : `/api/markdown${cleanPath}`;
    rewriteUrl.search = '';
    const response = NextResponse.rewrite(rewriteUrl);
    response.headers.set('Content-Language', 'en');
    appendVaryTokens(response.headers, ['Accept', 'User-Agent']);
    return withStagingRobotsTag(response, isStaging);
  }

  const response = NextResponse.next();
  if (parsedCurrent.isLocalizedRoute) {
    response.headers.set('Content-Language', parsedCurrent.locale);
  }
  return withStagingRobotsTag(response, isStaging);
}

export const config = {
  matcher: ['/((?!_next/static|_next/image|favicon\\.ico).*)'],
};
