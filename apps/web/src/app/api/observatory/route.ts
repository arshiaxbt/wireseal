// SPDX-License-Identifier: AGPL-3.0-only
import { isObservatorySnapshot } from '@/lib/observatory-snapshot';
import { NextResponse } from 'next/server';
import { getGatewayServiceBinding } from '@/lib/runtime-env';
import { getPublicApiBaseUrl } from '@/lib/utils';
import { getObservatoryIntegrityRoutes } from '@/lib/wireseal-data';

export const dynamic = 'force-dynamic';

export async function GET() {
  const apiBase = getPublicApiBaseUrl().replace(/\/+$/, '');
  const targetUrl = `${apiBase}/v1/observatory`;

  try {
    const gatewayService = await getGatewayServiceBinding();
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
      void res.body?.cancel().catch(() => {});
      return NextResponse.json(
        { error: 'Observatory upstream returned an unexpected redirect.' },
        { status: 502, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    if (!res.ok) {
      void res.body?.cancel().catch(() => {});
      return NextResponse.json(
        { error: `Observatory upstream returned HTTP ${res.status}` },
        { status: res.status || 502, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    const snapshot = { ...(await res.json()), integrity_routes };
    if (!isObservatorySnapshot(snapshot)) {
      return NextResponse.json(
        { error: 'Invalid observatory snapshot.' },
        { status: 502, headers: { 'Cache-Control': 'no-store' } },
      );
    }
    return NextResponse.json(
      snapshot,
      {
        headers: {
          'Cache-Control': 'public, max-age=30, s-maxage=60, stale-while-revalidate=120',
        },
      },
    );
  } catch {
    return NextResponse.json(
      { error: 'Unable to fetch observatory telemetry.' },
      { status: 502, headers: { 'Cache-Control': 'no-store' } },
    );
  }
}
