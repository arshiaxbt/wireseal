// SPDX-License-Identifier: AGPL-3.0-only
import { NextResponse } from 'next/server';
import { getGatewayServiceBinding } from '@/lib/runtime-env';
import { getPublicApiBaseUrl } from '@/lib/utils';
import { getObservatoryIntegrityRoutes } from '@/lib/wireseal-data';

export const dynamic = 'force-dynamic';

export async function GET() {
  const apiBase = getPublicApiBaseUrl().replace(/\/+$/, '');
  const gatewayService = await getGatewayServiceBinding();
  const targetUrl = `${apiBase}/v1/observatory`;

  try {
    const request = new Request(targetUrl, {
      headers: { Accept: 'application/json' },
      redirect: 'manual',
      signal: AbortSignal.timeout(8_000),
    });
    const [res, integrity_routes] = await Promise.all([
      gatewayService
        ? gatewayService.fetch(request)
        : fetch(request, { cache: 'no-store', redirect: 'manual' }),
      getObservatoryIntegrityRoutes().catch(() => []),
    ]);

    if (res.status >= 300 && res.status < 400) {
      await res.body?.cancel().catch(() => {});
      return NextResponse.json(
        { error: 'Observatory upstream returned an unexpected redirect.' },
        { status: 502, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    if (!res.ok) {
      return NextResponse.json(
        { error: `Observatory upstream returned HTTP ${res.status}` },
        { status: res.status || 502 },
      );
    }

    const snapshot = await res.json();
    return NextResponse.json(
      { ...snapshot, integrity_routes },
      {
        headers: {
          'Cache-Control': 'public, max-age=30, s-maxage=60, stale-while-revalidate=120',
        },
      },
    );
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Unable to fetch observatory telemetry.' },
      { status: 502, headers: { 'Cache-Control': 'no-store' } },
    );
  }
}
