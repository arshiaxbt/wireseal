// SPDX-License-Identifier: AGPL-3.0-only
import { loadObservatorySnapshot } from '@/lib/observatory-server';
import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';

export async function GET(request?: Request) {
  const { status, snapshot } = await loadObservatorySnapshot({ timeoutMs: 8_000, signal: request?.signal });
  if (!snapshot) {
    const upstreamError = status >= 400 && status < 600;
    const error = status >= 300 && status < 400
      ? 'Observatory upstream returned an unexpected redirect.'
      : upstreamError
        ? `Observatory upstream returned HTTP ${status}`
        : status ? 'Invalid observatory snapshot.' : 'Unable to fetch observatory telemetry.';
    return NextResponse.json(
      { error },
      { status: upstreamError ? status : 502, headers: { 'Cache-Control': 'no-store' } },
    );
  }
  return NextResponse.json(snapshot, {
    headers: { 'Cache-Control': 'public, max-age=30, s-maxage=60, stale-while-revalidate=120' },
  });
}
