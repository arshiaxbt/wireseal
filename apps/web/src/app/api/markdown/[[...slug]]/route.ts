// SPDX-License-Identifier: AGPL-3.0-only
import type { NextRequest } from 'next/server';
import { buildMarkdownHttpResponse, renderRouteMarkdown } from '@/lib/markdown-pages';

export async function GET(
  request: NextRequest,
  context: { params: Promise<{ slug?: string[] }> },
) {
  const { slug } = await context.params;
  const pathFromSlug =
    Array.isArray(slug) && slug.length > 0 ? `/${slug.join('/')}` : null;
  const path = pathFromSlug ?? request.nextUrl.searchParams.get('path') ?? '/';
  const result = renderRouteMarkdown(path);
  return buildMarkdownHttpResponse(
    result.markdown,
    result.status,
    result.locale ? { 'Content-Language': result.locale } : undefined,
  );
}
