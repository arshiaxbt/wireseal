// SPDX-License-Identifier: AGPL-3.0-only
import { NextResponse } from 'next/server';
import { buildAiCatalogManifest, resolvePublicPortalUrls } from '@/lib/ard-catalog';

export const dynamic = 'force-dynamic';

const AI_CATALOG_HEADERS = {
  'Content-Type': 'application/ai-catalog+json',
  'Cache-Control': 'public, s-maxage=3600, stale-while-revalidate=86400',
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, HEAD, OPTIONS',
  'Access-Control-Allow-Headers': 'Accept, Content-Type',
  'Cross-Origin-Resource-Policy': 'cross-origin',
  'X-Robots-Tag': 'noindex, follow',
} as const;

export function OPTIONS() {
  return new NextResponse(null, {
    status: 204,
    headers: AI_CATALOG_HEADERS,
  });
}

export async function GET() {
  const urls = await resolvePublicPortalUrls();
  const catalog = buildAiCatalogManifest(urls);

  return NextResponse.json(catalog, {
    status: 200,
    headers: AI_CATALOG_HEADERS,
  });
}
