// SPDX-License-Identifier: AGPL-3.0-only
import type { Metadata } from 'next';
import { SecurityPageContent } from './security-page-content';
import { buildLocalizedRouteMetadata } from '@/lib/i18n/route-metadata';

export const metadata: Metadata = buildLocalizedRouteMetadata('/security', 'en');

export default function SecurityPage() {
  return <SecurityPageContent locale="en" />;
}
