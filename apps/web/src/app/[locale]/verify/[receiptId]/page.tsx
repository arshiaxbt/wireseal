// SPDX-License-Identifier: AGPL-3.0-only
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { ReceiptPermalinkView } from '@/components/receipt-permalink-view';
import { buildReceiptPermalinkMetadata } from '@/lib/trust-badges';
import { isNonDefaultLocale } from '@/lib/i18n/routing';

export const dynamic = 'force-dynamic';

export async function generateMetadata({
  params,
}: {
  readonly params: Promise<{ readonly locale: string; readonly receiptId: string }>;
}): Promise<Metadata> {
  const { locale, receiptId } = await params;
  if (!isNonDefaultLocale(locale)) {
    notFound();
  }
  return buildReceiptPermalinkMetadata(receiptId, locale);
}

export default async function LocalizedReceiptPermalinkPage({
  params,
}: {
  readonly params: Promise<{ readonly locale: string; readonly receiptId: string }>;
}) {
  const { locale, receiptId } = await params;
  if (!isNonDefaultLocale(locale)) {
    notFound();
  }
  return <ReceiptPermalinkView receiptId={receiptId} locale={locale} />;
}
