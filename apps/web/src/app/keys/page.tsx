// SPDX-License-Identifier: AGPL-3.0-only
import type { Metadata } from 'next';
import { buildLocalizedRouteMetadata } from '@/lib/i18n/route-metadata';
import { KeysPageContent } from './keys-page-content';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = buildLocalizedRouteMetadata('/keys', 'en');

export default async function KeysPage() {
  return <KeysPageContent locale="en" />;
}
