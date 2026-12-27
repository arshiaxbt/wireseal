// SPDX-License-Identifier: AGPL-3.0-only
import type { Metadata } from 'next';
import { ObservatoryPageContent } from './observatory-page-content';
import { buildLocalizedRouteMetadata } from '@/lib/i18n/route-metadata';

export const revalidate = 60;

export const metadata: Metadata = {
  ...buildLocalizedRouteMetadata('/observatory', 'en'),
  keywords: [
    'free AI speed benchmark',
    'free LLM TTFT leaderboard',
    'zero-card AI provider reliability',
    'free AI API latency observatory',
    'Wireseal observatory',
  ],
};

export default async function ObservatoryPage() {
  return <ObservatoryPageContent locale="en" />;
}
