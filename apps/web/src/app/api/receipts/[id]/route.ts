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

  const receipt = await findReceiptById(id);
  if (!receipt) {
    return NextResponse.json(
      { error: `Receipt ${id} not found in ReceiptStore.` },
      { status: 404 },
    );
  }

  return NextResponse.json(receipt, {
    headers: { 'Cache-Control': 'public, s-maxage=300' },
  });
}
