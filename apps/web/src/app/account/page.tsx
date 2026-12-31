// SPDX-License-Identifier: AGPL-3.0-only
import type { Metadata } from 'next';
import { getAccountCopy } from '@/lib/i18n/account-copy';
import { AccountPageContent } from './account-page-content';

export const dynamic = 'force-dynamic';

const copy = getAccountCopy('en');

export const metadata: Metadata = {
  title: copy.metaTitle,
  description: copy.metaDescription,
  robots: {
    index: false,
    follow: false,
    nocache: true,
  },
};

export default async function AccountPage() {
  return <AccountPageContent locale="en" />;
}
