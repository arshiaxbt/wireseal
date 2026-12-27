// SPDX-License-Identifier: AGPL-3.0-only
import type { Metadata } from 'next';
import { PricingPageContent } from './pricing-page-content';
import { buildLocalizedRouteMetadata } from '@/lib/i18n/route-metadata';

export const metadata: Metadata = buildLocalizedRouteMetadata('/pricing', 'en');

export default function PricingPage() {
  return <PricingPageContent locale="en" />;
}
