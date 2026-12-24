// SPDX-License-Identifier: AGPL-3.0-only
import { NextResponse } from 'next/server';
import { getGatewayServiceBinding } from '@/lib/runtime-env';
import { getPublicApiBaseUrl } from '@/lib/utils';

export const dynamic = 'force-dynamic';

export async function GET() {
  const apiBase = getPublicApiBaseUrl().replace(/\/+$/, '');
  const gatewayService = await getGatewayServiceBinding();
  const targetUrl = `${apiBase}/v1/observatory`;

  try {
    const res = gatewayService
      ? await gatewayService.fetch(targetUrl, {
          method: 'GET',
          headers: { Accept: 'application/json' },
          signal: AbortSignal.timeout(8_000),
        })
      : await fetch(targetUrl, {
          method: 'GET',
          headers: { Accept: 'application/json' },
          cache: 'no-store',
          signal: AbortSignal.timeout(8_000),
        });

    if (!res.ok) {
      return NextResponse.json(
        { error: `Observatory upstream returned HTTP ${res.status}` },
        { status: res.status || 502 },
      );
    }

    const body = await res.text();
    return new NextResponse(body, {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'public, max-age=30, s-maxage=60, stale-while-revalidate=120',
      },
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Unable to fetch observatory telemetry.' },
      { status: 502, headers: { 'Cache-Control': 'no-store' } },
    );
  }
}
