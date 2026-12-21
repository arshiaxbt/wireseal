import type { Metadata } from 'next';
import { StatusRegistry } from '@/components/status-registry';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Live Free LLM Registry & Status',
  description:
    'Live executable registry of 26 curated free frontier LLM models across 7 zero-card providers: live online/offline status, verification state, p50 TTFT, quantization, ZDR policy, free limits, and reset schedules.',
};

export default function StatusPage() {
  return <StatusRegistry />;
}
