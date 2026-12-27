// SPDX-License-Identifier: AGPL-3.0-only
import type { Metadata } from 'next';
import { ContactPageContent } from './contact-page-content';
import { buildLocalizedRouteMetadata } from '@/lib/i18n/route-metadata';

export const metadata: Metadata = buildLocalizedRouteMetadata('/contact', 'en');

export default function ContactPage() {
  return <ContactPageContent locale="en" />;
}
