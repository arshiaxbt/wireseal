// SPDX-License-Identifier: AGPL-3.0-only
import { NextResponse, type NextRequest } from 'next/server';
import {
  runSiteSearch,
  sanitizeSearchQuery,
  type ScoredSearchDoc,
} from '@/lib/site-search-corpus';

const MAX_ASK_POST_BODY_BYTES = 8 * 1024; // 8 KiB

async function readBoundedRequestText(
  request: Request,
  maxBytes = MAX_ASK_POST_BODY_BYTES,
): Promise<{ readonly ok: true; readonly text: string } | { readonly ok: false }> {
  const contentLengthHeader = request.headers.get('content-length');
  if (contentLengthHeader !== null) {
    const declaredLength = Number.parseInt(contentLengthHeader, 10);
    if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
      return { ok: false };
    }
  }

  if (!request.body) {
    return { ok: true, text: '' };
  }

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        totalBytes += value.byteLength;
        if (totalBytes > maxBytes) {
          await reader.cancel().catch(() => {});
          return { ok: false };
        }
        chunks.push(value);
      }
    }
  } finally {
    reader.releaseLock();
  }

  if (chunks.length === 0) {
    return { ok: true, text: '' };
  }
  const merged = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return { ok: true, text: new TextDecoder().decode(merged) };
}

export interface NlWebResultItem {
  readonly '@type': 'WebPage';
  readonly url: string;
  readonly name: string;
  readonly description: string;
  readonly score: number;
  readonly schema_object: {
    readonly '@context': 'https://schema.org';
    readonly '@type': 'WebPage';
    readonly url: string;
    readonly name: string;
    readonly description: string;
    readonly about: string;
  };
}

function toNlWebResult(item: ScoredSearchDoc): NlWebResultItem {
  return {
    '@type': 'WebPage',
    url: item.url,
    name: item.title,
    description: item.summary,
    score: item.score,
    schema_object: {
      '@context': 'https://schema.org',
      '@type': 'WebPage',
      url: item.url,
      name: item.title,
      description: item.summary,
      about: item.category,
    },
  };
}

function buildNlWebResponse(rawQueryText: string, limit: number, streaming: boolean): Response {
  const queryText = sanitizeSearchQuery(rawQueryText);
  const results = runSiteSearch(queryText, limit).map(toNlWebResult);
  const meta = {
    response_type: 'answer' as const,
    version: '0.55' as const,
  };

  if (streaming) {
    const chunks: string[] = [
      `event: start\ndata: ${JSON.stringify({ _meta: meta, query: queryText })}\n\n`,
    ];
    for (const result of results) {
      chunks.push(`event: result\ndata: ${JSON.stringify(result)}\n\n`);
    }
    chunks.push(
      `event: complete\ndata: ${JSON.stringify({ _meta: meta, count: results.length })}\n\n`,
    );

    return new NextResponse(chunks.join(''), {
      status: 200,
      headers: {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        'Access-Control-Allow-Origin': '*',
        'Cross-Origin-Resource-Policy': 'cross-origin',
        'X-Robots-Tag': 'noindex, follow',
      },
    });
  }

  return NextResponse.json(
    {
      _meta: meta,
      query: queryText,
      results,
    },
    {
      status: 200,
      headers: {
        'Cache-Control': 'public, max-age=300',
        'Access-Control-Allow-Origin': '*',
        'Cross-Origin-Resource-Policy': 'cross-origin',
        'X-Robots-Tag': 'noindex, follow',
      },
    },
  );
}

export function OPTIONS() {
  return new NextResponse(null, {
    status: 204,
    headers: {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Accept',
      'Cross-Origin-Resource-Policy': 'cross-origin',
    },
  });
}

export function GET(request: NextRequest) {
  const sp = request.nextUrl.searchParams;
  const queryText = sanitizeSearchQuery(sp.get('query') ?? sp.get('q') ?? '');
  const parsedLimit = Number.parseInt(sp.get('limit') ?? '8', 10);
  const limit = Number.isFinite(parsedLimit) ? Math.min(20, Math.max(1, parsedLimit)) : 8;
  const accept = (request.headers.get('accept') ?? '').toLowerCase();
  const streaming =
    sp.get('streaming') === 'true' ||
    sp.get('streaming') === '1' ||
    accept.includes('text/event-stream');

  return buildNlWebResponse(queryText, limit, streaming);
}

export async function POST(request: NextRequest) {
  const bodyRead = await readBoundedRequestText(request, MAX_ASK_POST_BODY_BYTES);
  if (!bodyRead.ok) {
    return NextResponse.json(
      {
        type: 'error',
        error: {
          message: `Request body exceeds maximum size of ${MAX_ASK_POST_BODY_BYTES} bytes (8 KiB).`,
          type: 'invalid_request_error',
          code: 'payload_too_large',
        },
      },
      {
        status: 413,
        headers: {
          'Cache-Control': 'no-store',
          'Access-Control-Allow-Origin': '*',
          'Cross-Origin-Resource-Policy': 'cross-origin',
          'X-Robots-Tag': 'noindex, follow',
        },
      },
    );
  }

  const sp = request.nextUrl.searchParams;
  let queryText = sanitizeSearchQuery(sp.get('query') ?? sp.get('q') ?? '');
  let limit = Number.parseInt(sp.get('limit') ?? '8', 10);
  let streaming =
    sp.get('streaming') === 'true' ||
    (request.headers.get('accept') ?? '').toLowerCase().includes('text/event-stream');

  if (bodyRead.text.trim().length > 0) {
    try {
      const body = JSON.parse(bodyRead.text) as {
        query?: { text?: unknown } | string;
        q?: unknown;
        limit?: unknown;
        streaming?: unknown;
        prefer?: { streaming?: unknown };
      };

      if (typeof body.query === 'string') {
        queryText = sanitizeSearchQuery(body.query);
      } else if (
        body.query &&
        typeof body.query === 'object' &&
        typeof body.query.text === 'string'
      ) {
        queryText = sanitizeSearchQuery(body.query.text);
      } else if (typeof body.q === 'string') {
        queryText = sanitizeSearchQuery(body.q);
      }

      if (typeof body.limit === 'number' && Number.isFinite(body.limit)) {
        limit = body.limit;
      }

      if (body.prefer?.streaming === true || body.streaming === true) {
        streaming = true;
      } else if (body.prefer?.streaming === false || body.streaming === false) {
        streaming = false;
      }
    } catch {
      // Fallback to URL query params or empty default index query
    }
  }

  const safeLimit = Number.isFinite(limit) ? Math.min(20, Math.max(1, Math.floor(limit))) : 8;
  return buildNlWebResponse(queryText, safeLimit, streaming);
}
