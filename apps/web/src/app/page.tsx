// SPDX-License-Identifier: AGPL-3.0-only
import type { Metadata } from 'next';
import { LandingLusionFlow } from '@/components/landing-lusion-flow';
import { buildLocalizedRouteMetadata } from '@/lib/i18n/route-metadata';

export const metadata: Metadata = buildLocalizedRouteMetadata('/', 'en');

export default function HomePage() {
  return <LandingLusionFlow />;
}
