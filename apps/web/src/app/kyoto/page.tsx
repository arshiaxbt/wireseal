// SPDX-License-Identifier: AGPL-3.0-only
import type { Metadata } from 'next';
import { KyotoLab } from '@/components/kyoto-lab';

export const metadata: Metadata = {
  title: 'The Kyoto Test',
  description:
    'Replay parallel SSE tool calls one UTF-8 byte at a time. Download the Apache-2.0 fixture and test your decoder offline.',
  alternates: { canonical: '/kyoto' },
};

export default function KyotoPage() {
  return <KyotoLab />;
}
