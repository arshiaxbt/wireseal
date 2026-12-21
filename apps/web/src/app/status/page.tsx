// SPDX-License-Identifier: AGPL-3.0-only
import type { Metadata } from 'next';
import { ALL_MODELS, UPSTREAM_PROVIDER_IDS } from '@wireseal/shared/models';
import { StatusRegistry } from '@/components/status-registry';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
  title: 'Live Free LLM Registry & Status',
  description: `Live executable registry of ${ALL_MODELS.length} curated free frontier LLM models across ${UPSTREAM_PROVIDER_IDS.length} zero-card providers: live online/offline status, verification state, p50 TTFT, quantization, ZDR policy, free limits, and reset schedules.`,
};

export default function StatusPage() {
  return <StatusRegistry />;
}
