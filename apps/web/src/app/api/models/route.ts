import { NextResponse } from 'next/server';
import { getWiresealDirectoryData } from '@/lib/wireseal-data';

export async function GET() {
  const data = await getWiresealDirectoryData();
  return NextResponse.json(data, {
    headers: {
      'Cache-Control': 'public, s-maxage=30, stale-while-revalidate=60',
    },
  });
}
