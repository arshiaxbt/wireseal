import { Suspense } from 'react';
import type { Metadata } from 'next';
import { ConnectGuide } from '@/components/connect-guide';

export const metadata: Metadata = {
  title: 'Connect Guide',
  description:
    'Drop-in Wireseal setup guides for Python, JavaScript, Cursor, Claude Code (Anthropic Messages API), and cURL.',
};

export default function ConnectPage() {
  return (
    <Suspense
      fallback={
        <div className="p-8 text-xs text-muted-foreground">Loading Connect Guide...</div>
      }
    >
      <ConnectGuide />
    </Suspense>
  );
}
