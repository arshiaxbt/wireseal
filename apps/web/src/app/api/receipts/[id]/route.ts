import { NextResponse } from 'next/server';
import { findReceiptById } from '@/lib/wireseal-data';

export async function GET(
  _request: Request,
  context: { params: Promise<{ id: string }> },
) {
  const { id } = await context.params;
  if (!id || !/^rcpt_[A-Za-z0-9_-]{8,64}$/.test(id)) {
    return NextResponse.json(
      { error: 'Invalid Wireseal receipt identifier.' },
      { status: 400 },
    );
  }

  // Try live gateway first if configured
  const apiBase = process.env.NEXT_PUBLIC_API_BASE_URL?.trim();
  if (apiBase && apiBase !== 'https://api.wireseal.dev' && process.env.WIRESEAL_OFFLINE_DEMO !== 'true') {
    try {
      const upstream = await fetch(
        `${apiBase.replace(/\/+$/, '')}/v1/receipts/${encodeURIComponent(id)}`,
        { signal: AbortSignal.timeout(2500) },
      );
      if (upstream.ok) {
        const body = await upstream.json();
        return NextResponse.json(body, {
          headers: { 'Cache-Control': 'public, s-maxage=300' },
        });
      }
    } catch {
      // Fall through cleanly to local signed receipt store
    }
  }

  const receipt = await findReceiptById(id);
  if (!receipt) {
    return NextResponse.json(
      { error: `Receipt ${id} not found in ReceiptStore.` },
      { status: 404 },
    );
  }

  return NextResponse.json(receipt, {
    headers: { 'Cache-Control': 'public, s-maxage=60' },
  });
}
