// SPDX-License-Identifier: AGPL-3.0-only
import type { Metadata } from 'next';
import { AboutPageContent } from './about-page-content';
import { buildLocalizedRouteMetadata } from '@/lib/i18n/route-metadata';

export const metadata: Metadata = buildLocalizedRouteMetadata('/about', 'en');

export default function AboutPage() {
  return <AboutPageContent locale="en" />;
}
