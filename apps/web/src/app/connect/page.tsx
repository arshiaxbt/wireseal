// SPDX-License-Identifier: AGPL-3.0-only
import { Suspense } from 'react';
import type { Metadata } from 'next';
import { ALL_MODELS } from '@wireseal/shared/models';
import { ConnectGuide } from '@/components/connect-guide';

export const metadata: Metadata = {
  title: 'Connect Hub',
  description: `Drop-in Wireseal setup guides for Python, JavaScript, Cursor, Claude Code, Cline, Kilo Code, OpenWebUI, n8n, and cURL across ${ALL_MODELS.length} verified free models, plus direct own-key gateway testing.`,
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
