// SPDX-License-Identifier: AGPL-3.0-only
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { requireAdminPageSession } from '@/lib/admin-auth';
import { AdminConsole } from '@/components/admin-console';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Admin Console',
  robots: { index: false, follow: false },
};

export default async function AdminPage() {
  const admin = await requireAdminPageSession();
  if (!admin) {
    notFound();
  }

  return (
    <AdminConsole
      admin={{
        userId: admin.userId,
        email: admin.email,
        name: admin.name,
      }}
    />
  );
}
