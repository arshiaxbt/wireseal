import { NextResponse } from 'next/server';
import { getWiresealDirectoryData } from '@/lib/wireseal-data';

export async function GET() {
  const data = await getWiresealDirectoryData();
  return NextResponse.json(data.jwks, {
    headers: {
      'Cache-Control': 'public, s-maxage=300, stale-while-revalidate=600',
    },
  });
}
