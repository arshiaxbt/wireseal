import type { Metadata } from 'next';
import { VerifyLedger } from '@/components/verify-ledger';

export const metadata: Metadata = {
  title: 'Authenticity Center',
  description:
    'Instant local browser WebCrypto Ed25519 checks across 45 verified free models, receipt lookup by ID, C2SP Merkle transparency log, and public Ed25519 JWKS.',
};

export default function VerifyPage() {
  return <VerifyLedger />;
}
