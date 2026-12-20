import { Suspense } from 'react';
import type { Metadata } from 'next';
import { PlaygroundConsole } from '@/components/playground-console';

export const metadata: Metadata = {
  title: 'Playground',
  description:
    'Live zero-signup streaming playground for Elite 8 models with OpenAI and Anthropic Messages protocol switching and Ed25519 receipt inspection.',
};

export default function PlaygroundPage() {
  return (
    <Suspense
      fallback={
        <div className="py-12 text-xs text-muted-foreground">Loading Wireseal Playground...</div>
      }
    >
      <PlaygroundConsole />
    </Suspense>
  );
}
