// SPDX-License-Identifier: AGPL-3.0-only
import type { Metadata } from 'next';
import { ModelArena } from '@/components/model-arena';

export const metadata: Metadata = {
  title: 'Live Model Arena',
  description:
    'Stream 2 or 3 verified free frontier AI models side by side directly from your browser using your own wsl_live_ key with live TTFT, tok/s, Blind A/B voting, and Ed25519 receipts.',
};

export default function PlaygroundPage() {
  return <ModelArena />;
}
