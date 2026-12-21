// SPDX-License-Identifier: AGPL-3.0-only
import { NextResponse } from 'next/server';
import { fetchPublicJwks } from '@/lib/wireseal-data';

export async function GET() {
  const jwks = await fetchPublicJwks();
  return NextResponse.json(jwks, {
    headers: {
      'Cache-Control': 'public, s-maxage=300, stale-while-revalidate=600',
    },
  });
}
