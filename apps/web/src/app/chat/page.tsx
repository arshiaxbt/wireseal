// SPDX-License-Identifier: AGPL-3.0-only
import { Suspense } from 'react';
import type { Metadata } from 'next';
import { ALL_MODELS, UPSTREAM_PROVIDER_IDS } from '@wireseal/shared/models';
import { MEDIA_MODELS } from '@wireseal/shared/media-models';
import { ChatWorkspace } from '@/components/chat-workspace';
import { ServerDirectoryProvider } from '@/components/server-directory-provider';

export const dynamic = 'force-dynamic';

const TOTAL_MODELS = ALL_MODELS.length + MEDIA_MODELS.length;
const CHAT_TITLE = 'AI Chat — Direct Ed25519-Verified Streaming';
const CHAT_DESCRIPTION = `Chat directly from your browser with ${TOTAL_MODELS} free AI models across ${UPSTREAM_PROVIDER_IDS.length} zero-card providers. 100% local IndexedDB history, Vision, OCR, /imagine, live :online citations, and Ed25519 signed receipts.`;

export const metadata: Metadata = {
  title: CHAT_TITLE,
  description: CHAT_DESCRIPTION,
  alternates: {
    canonical: '/chat',
  },
  openGraph: {
    type: 'website',
    url: '/chat',
    siteName: 'Wireseal',
    title: `${CHAT_TITLE} · Wireseal`,
    description: CHAT_DESCRIPTION,
    images: [
      {
        url: '/og-image.png',
        width: 1200,
        height: 630,
        alt: 'Wireseal AI Chat Workspace',
      },
    ],
  },
  twitter: {
    card: 'summary_large_image',
    site: '@Wireseal',
    creator: '@Wireseal',
    title: `${CHAT_TITLE} · Wireseal`,
    description: CHAT_DESCRIPTION,
    images: ['/og-image.png'],
  },
};

export default function ChatPage() {
  return (
    <ServerDirectoryProvider>
      <Suspense
        fallback={
          <div className="flex h-full items-center justify-center p-6 text-xs text-muted-foreground">
            Loading Wireseal Chat...
          </div>
        }
      >
        <ChatWorkspace />
      </Suspense>
    </ServerDirectoryProvider>
  );
}
