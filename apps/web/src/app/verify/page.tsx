// SPDX-License-Identifier: AGPL-3.0-only
import { Suspense } from 'react';
import type { Metadata } from 'next';
import { ALL_MODELS } from '@wireseal/shared/models';
import { getWiresealDirectoryData } from '@/lib/wireseal-data';
import { VerifyLedger } from '@/components/verify-ledger';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Authenticity Center',
  description: `True browser WebCrypto Ed25519 + RFC 6962 C2SP Merkle tile inclusion verification, live cryptographic drift & tool-hijack radar, and public JWKS across ${ALL_MODELS.length} free models.`,
};

export default async function VerifyPage() {
  const directory = await getWiresealDirectoryData();

  return (
    <Suspense
      fallback={
        <div className="p-8 text-xs text-muted-foreground">Loading Authenticity Center...</div>
      }
    >
      <VerifyLedger initialRecentReceipts={directory.recentReceipts} />
    </Suspense>
  );
}
