// SPDX-License-Identifier: AGPL-3.0-only
import {
  buildMarkdownHttpResponse,
  formatMarkdownDocument,
  MARKDOWN_CONTENT_SIGNAL,
  renderHomeMarkdown,
} from '@/lib/markdown-pages';

export const dynamic = 'force-dynamic';

const INDEX_MD_EXTRA_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Content-Language': 'en',
  'Cross-Origin-Resource-Policy': 'cross-origin',
  'X-Robots-Tag': 'noindex, follow',
} as const;

export function GET() {
  return buildMarkdownHttpResponse(renderHomeMarkdown(), 200, INDEX_MD_EXTRA_HEADERS);
}

export function HEAD() {
  const content = formatMarkdownDocument(renderHomeMarkdown());
  return new Response(null, {
    status: 200,
    headers: {
      'Content-Type': 'text/markdown; charset=utf-8',
      'Content-Signal': MARKDOWN_CONTENT_SIGNAL,
      'x-markdown-tokens': String(Math.ceil(content.length / 4)),
      'Cache-Control': 'public, s-maxage=300, stale-while-revalidate=86400',
      ...INDEX_MD_EXTRA_HEADERS,
    },
  });
}
