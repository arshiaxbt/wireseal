// SPDX-License-Identifier: AGPL-3.0-only
import { readWebRequest } from '@/lib/read-web-request';
import { NextResponse, type NextRequest } from 'next/server';
import { ALL_MODELS, PROVIDER_LIST } from '@wireseal/shared/models';
import { MEDIA_MODELS } from '@wireseal/shared/media-models';
import {
  runSiteSearch,
  sanitizeSearchQuery,
  SITE_SEARCH_CORPUS,
  SITE_SEARCH_ORIGIN,
  type ScoredSearchDoc,
} from '@/lib/site-search-corpus';

const MAX_SEARCH_POST_BODY_BYTES = 8 * 1024; // 8 KiB

function formatMarkdownResults(query: string, results: readonly ScoredSearchDoc[]): string {
  const safeTitleQuery = sanitizeSearchQuery(query)
    .replace(/[\r\n]+/g, ' ')
    .replace(/"/g, "'")
    .replace(/([[\]()<>`])/g, '\\$1')
    .trim();
  const heading = safeTitleQuery
    ? `# Search Results for "${safeTitleQuery}"`
    : '# Search Results — Wireseal Index';

  const lines: string[] = [
    '---',
    'agent:',
    '  instructions: "Use this search API to find relevant content across wireseal.dev with keywords or natural-language queries. Results are returned in Markdown."',
    '  endpoint: "https://wireseal.dev/.well-known/search?q={query}"',
    '  method: "GET"',
    '  documentation: "https://wireseal.dev/developers"',
    '---',
    '',
    heading,
    '',
    `Found ${results.length} matching resources across Wireseal (${ALL_MODELS.length + MEDIA_MODELS.length} verified models, ${PROVIDER_LIST.length} zero-card providers, docs, guides & comparisons).`,
    '',
  ];

  for (const item of results) {
    lines.push(`## [${item.title}](${item.url})`);
    lines.push(`- **URL:** ${item.url}`);
    lines.push(`- **Category:** ${item.category} · **Relevance:** ${item.score}`);
    lines.push('');
    lines.push(item.summary);
    lines.push('');
  }

  return `${lines.join('\n').trim()}\n`;
}

function prefersJsonSearchResponse(acceptHeader: string | null): boolean {
  if (!acceptHeader) return false;
  const parts = acceptHeader.toLowerCase().split(',');
  let jsonQ = -1;
  let jsonIdx = -1;
  let mdQ = -1;
  let mdIdx = -1;
  let htmlQ = -1;
  let htmlIdx = -1;

  for (let i = 0; i < parts.length; i++) {
    const raw = parts[i]?.trim();
    if (!raw) continue;
    const pieces = raw.split(';').map((s) => s.trim());
    const type = pieces[0] ?? '';
    let q = 1;
    for (const p of pieces.slice(1)) {
      if (p.startsWith('q=')) {
        const parsed = Number.parseFloat(p.slice(2));
        if (Number.isFinite(parsed)) q = parsed;
      }
    }
    if (type === 'application/json' && q > jsonQ) {
      jsonQ = q;
      jsonIdx = i;
    } else if (type === 'text/markdown' && q > mdQ) {
      mdQ = q;
      mdIdx = i;
    } else if ((type === 'text/html' || type === 'application/xhtml+xml') && q > htmlQ) {
      htmlQ = q;
      htmlIdx = i;
    }
  }

  if (jsonQ <= 0) return false;
  if (mdQ > jsonQ || (mdQ === jsonQ && mdIdx >= 0 && mdIdx < jsonIdx)) return false;
  if (htmlQ > jsonQ || (htmlQ === jsonQ && htmlIdx >= 0 && htmlIdx < jsonIdx)) return false;
  return true;
}

const SHARED_SEARCH_HEADERS = {
  'Cache-Control': 'public, max-age=300',
  Vary: 'Accept',
  'Accept-Query': 'q',
  'Access-Control-Allow-Origin': '*',
  'Cross-Origin-Resource-Policy': 'cross-origin',
  'X-Robots-Tag': 'noindex, follow',
} as const;

function buildSearchResponse(request: NextRequest, rawQuery: string, rawLimit: string | null) {
  const cleanQuery = sanitizeSearchQuery(rawQuery);
  const parsedLimit = Number.parseInt(rawLimit ?? '8', 10);
  const limit = Number.isFinite(parsedLimit) ? Math.min(20, Math.max(1, parsedLimit)) : 8;
  const results = runSiteSearch(cleanQuery, limit);

  if (prefersJsonSearchResponse(request.headers.get('accept'))) {
    return NextResponse.json(
      {
        query: cleanQuery,
        endpoint: `${SITE_SEARCH_ORIGIN}/.well-known/search?q={query}`,
        total_indexed: SITE_SEARCH_CORPUS.length,
        results,
      },
      {
        status: 200,
        headers: SHARED_SEARCH_HEADERS,
      },
    );
  }

  return new NextResponse(formatMarkdownResults(cleanQuery, results), {
    status: 200,
    headers: {
      'Content-Type': 'text/markdown; charset=utf-8',
      ...SHARED_SEARCH_HEADERS,
    },
  });
}

export function GET(request: NextRequest) {
  const q = sanitizeSearchQuery(request.nextUrl.searchParams.get('q') ?? '');
  const limit = request.nextUrl.searchParams.get('limit');
  return buildSearchResponse(request, q, limit);
}

export async function POST(request: NextRequest) {
  const bodyRead = await readWebRequest(request, MAX_SEARCH_POST_BODY_BYTES);
  if (!bodyRead.ok) {
    const oversized = bodyRead.reason === 'too_large';
    return NextResponse.json(
      {
        type: 'error',
        error: {
          message: oversized ? `Request body exceeds maximum size of ${MAX_SEARCH_POST_BODY_BYTES} bytes (8 KiB).` : 'Request body was interrupted or unreadable.',
          type: 'invalid_request_error',
          code: oversized ? 'payload_too_large' : 'invalid_body',
        },
      },
      {
        status: oversized ? 413 : 400,
        headers: {
          ...SHARED_SEARCH_HEADERS,
          'Cache-Control': 'no-store',
        },
      },
    );
  }

  let q = request.nextUrl.searchParams.get('q') ?? '';
  const ct = (request.headers.get('content-type') ?? '').toLowerCase();
  if (!q && bodyRead.text.trim().length > 0) {
    try {
      if (ct.includes('application/json')) {
        const body = JSON.parse(bodyRead.text) as { q?: unknown; query?: unknown };
        const rawCandidate = body.q ?? body.query;
        q = typeof rawCandidate === 'string' ? rawCandidate : '';
      } else {
        q = bodyRead.text;
      }
    } catch {
      q = '';
    }
  }
  return buildSearchResponse(request, sanitizeSearchQuery(q), request.nextUrl.searchParams.get('limit'));
}

export function OPTIONS() {
  return new NextResponse(null, {
    status: 204,
    headers: {
      'Accept-Query': 'q',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Accept',
      'Cross-Origin-Resource-Policy': 'cross-origin',
    },
  });
}
