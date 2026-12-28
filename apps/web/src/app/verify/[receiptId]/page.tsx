// SPDX-License-Identifier: AGPL-3.0-only
import type { Metadata } from 'next';
import { ReceiptPermalinkView } from '@/components/receipt-permalink-view';
import { buildReceiptPermalinkMetadata } from '@/lib/trust-badges';

export const dynamic = 'force-dynamic';

export async function generateMetadata({
  params,
}: {
  readonly params: Promise<{ readonly receiptId: string }>;
}): Promise<Metadata> {
  const { receiptId } = await params;
  return buildReceiptPermalinkMetadata(receiptId, 'en');
}

export default async function ReceiptPermalinkPage({
  params,
}: {
  readonly params: Promise<{ readonly receiptId: string }>;
}) {
  const { receiptId } = await params;
  return <ReceiptPermalinkView receiptId={receiptId} locale="en" />;
}
