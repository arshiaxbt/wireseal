// SPDX-License-Identifier: AGPL-3.0-only
import { NextResponse } from 'next/server';
import { buildArdManifest, resolvePublicPortalUrls } from '@/lib/ard-catalog';

export const dynamic = 'force-dynamic';

const ARD_HEADERS = {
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
    headers: ARD_HEADERS,
  });
}

export async function GET() {
  const urls = await resolvePublicPortalUrls();
  const manifest = buildArdManifest(urls);

  return NextResponse.json(manifest, {
    status: 200,
    headers: ARD_HEADERS,
  });
}
