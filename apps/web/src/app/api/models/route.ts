// SPDX-License-Identifier: AGPL-3.0-only
import { NextResponse } from 'next/server';
import { getWiresealDirectoryData } from '@/lib/wireseal-data';

export async function GET(request: Request) {
  const data = await getWiresealDirectoryData();
  const url = new URL(request.url);
  const category = url.searchParams.get('category')?.trim();
  const accessMode = url.searchParams.get('accessMode')?.trim();
  const provider = url.searchParams.get('provider')?.trim();
  const flagship = url.searchParams.get('flagship')?.trim();
  const q = url.searchParams.get('q')?.trim().toLowerCase();

  if (!category && !accessMode && !provider && !flagship && !q) {
    return NextResponse.json(data, {
      headers: {
        'Cache-Control': 'public, s-maxage=30, stale-while-revalidate=60',
      },
    });
  }

  const filtered = data.models.filter((entry) => {
    if (category && entry.model.category !== category) return false;
    if (accessMode && entry.model.accessMode !== accessMode) return false;
    if (flagship === 'true' && !entry.model.isFlagship) return false;
    if (provider && !entry.model.routes.some((r) => r.provider === provider)) return false;
    if (q) {
      const hit =
        entry.model.id.toLowerCase().includes(q) ||
        entry.model.name.toLowerCase().includes(q) ||
        entry.model.bestFor.toLowerCase().includes(q) ||
        entry.model.routes.some((r) => r.provider.toLowerCase().includes(q));
      if (!hit) return false;
    }
    return true;
  });

  return NextResponse.json(
    {
      ...data,
      models: filtered,
    },
    {
      headers: {
        'Cache-Control': 'public, s-maxage=30, stale-while-revalidate=60',
      },
    },
  );
}
