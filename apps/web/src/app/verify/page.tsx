import type { Metadata } from 'next';
import { VerifyLedger } from '@/components/verify-ledger';

export const metadata: Metadata = {
  title: 'Verify & Audit Ledger',
  description:
    'Public 24h/7d authenticity heartbeats, searchable C2SP Merkle transparency log, transparent 0-100 Trust Score formula, and public Ed25519 JWKS.',
};

export default function VerifyPage() {
  return <VerifyLedger />;
}
