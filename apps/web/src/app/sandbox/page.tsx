// SPDX-License-Identifier: AGPL-3.0-only
import type { Metadata } from 'next';
import { SandboxPageContent } from './sandbox-page-content';
import { buildLocalizedRouteMetadata } from '@/lib/i18n/route-metadata';

export const metadata: Metadata = buildLocalizedRouteMetadata('/sandbox', 'en');

export default function SandboxPage() {
  return <SandboxPageContent locale="en" />;
}
