// SPDX-License-Identifier: AGPL-3.0-only
import { Suspense } from 'react';
import type { Metadata } from 'next';
import { ALL_MODELS } from '@wireseal/shared/models';
import { MEDIA_MODELS } from '@wireseal/shared/media-models';
import { ConnectGuide } from '@/components/connect-guide';

const TOTAL_MODELS = ALL_MODELS.length + MEDIA_MODELS.length;

export const metadata: Metadata = {
  title: 'Connect Guide — SDKs, Claude Code & MCP',
  description: `Drop-in Wireseal setup guides for OpenAI SDKs, Anthropic SDKs, Claude Code, Cursor, Cline, Kilo Code, OpenWebUI, n8n, Streamable HTTP MCP, and cURL across ${TOTAL_MODELS} verified free models.`,
  alternates: {
    canonical: '/connect',
  },
  openGraph: {
    type: 'website',
    url: '/connect',
    siteName: 'Wireseal',
    title: 'Connect Guide — SDKs, Claude Code & MCP · Wireseal',
    description: `Connect Claude Code, Cursor, Cline, Python/TS SDKs, and MCP agents to ${TOTAL_MODELS} verified free AI models with inline auto-switch chains and Ed25519 receipts.`,
    images: [
      {
        url: '/og-image.png',
        width: 1200,
        height: 630,
        alt: 'Wireseal Connect Guide for OpenAI, Anthropic, Claude Code & MCP',
      },
    ],
  },
  twitter: {
    card: 'summary_large_image',
    site: '@Wireseal',
    creator: '@Wireseal',
    title: 'Connect Guide — SDKs, Claude Code & MCP · Wireseal',
    description: `Drop-in setup for OpenAI SDKs, Claude Code, Cursor, Cline, MCP, and cURL across ${TOTAL_MODELS} verified free AI models.`,
    images: ['/og-image.png'],
  },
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
