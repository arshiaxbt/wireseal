// SPDX-License-Identifier: AGPL-3.0-only
import { NextResponse } from 'next/server';
import { resolvePublicPortalUrls } from '@/lib/ard-catalog';
import { buildMcpServerCard } from '@/lib/mcp-server-card';

export const dynamic = 'force-dynamic';

const SERVER_CARD_HEADERS = {
  'Content-Type': 'application/mcp-server-card+json; charset=utf-8',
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
    headers: SERVER_CARD_HEADERS,
  });
}

export async function GET() {
  const urls = await resolvePublicPortalUrls();
  const card = buildMcpServerCard(urls);

  return new NextResponse(JSON.stringify(card, null, 2), {
    status: 200,
    headers: SERVER_CARD_HEADERS,
  });
}
