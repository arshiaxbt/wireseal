// SPDX-License-Identifier: AGPL-3.0-only
import type { Metadata } from 'next';
import Link from 'next/link';
import { OG_IMAGE_URL } from '@/lib/seo-constants';
import { ScalarApiReference } from '@/components/scalar-api-reference';

const REF_TITLE = 'Interactive API Reference';
const REF_DESCRIPTION =
  'Interactive OpenAPI 3.1 reference for Wireseal: inspect and test OpenAI, Anthropic (/v1/messages), Responses, Decisions, and MCP routes.';

const REFERENCE_JSON_LD = JSON.stringify({
  '@context': 'https://schema.org',
  '@type': 'BreadcrumbList',
  itemListElement: [
    { '@type': 'ListItem', position: 1, name: 'Home', item: 'https://wireseal.dev/' },
    {
      '@type': 'ListItem',
      position: 2,
      name: 'Developers',
      item: 'https://wireseal.dev/developers',
    },
    {
      '@type': 'ListItem',
      position: 3,
      name: 'Interactive API Reference',
      item: 'https://wireseal.dev/developers/reference',
    },
  ],
}).replace(/</g, '\\u003c');

export const metadata: Metadata = {
  title: REF_TITLE,
  description: REF_DESCRIPTION,
  alternates: { canonical: '/developers/reference' },
  openGraph: {
    type: 'website',
    url: '/developers/reference',
    siteName: 'Wireseal',
    title: `${REF_TITLE} · Wireseal`,
    description: REF_DESCRIPTION,
    images: [
      { url: OG_IMAGE_URL, width: 1200, height: 630, alt: 'Wireseal Interactive API Reference' },
    ],
  },
  twitter: {
    card: 'summary_large_image',
    site: '@Wireseal',
    creator: '@Wireseal',
    title: `${REF_TITLE} · Wireseal`,
    description: REF_DESCRIPTION,
    images: [OG_IMAGE_URL],
  },
};

export default function DevelopersReferencePage() {
  return (
    <div className="mx-auto w-full max-w-[1440px] pb-16">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: REFERENCE_JSON_LD }} />

      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-4 sm:px-8">
        <div className="space-y-0.5">
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <Link href="/developers" className="transition-colors hover:text-foreground">
              ← Developers
            </Link>
            <span aria-hidden="true">/</span>
            <span className="text-foreground">Reference</span>
          </div>
          <h1 className="text-lg font-semibold tracking-[-0.02em] text-foreground sm:text-xl">
            Interactive API Reference
          </h1>
        </div>

        <nav
          aria-label="API reference utilities"
          className="flex flex-wrap items-center gap-4 font-mono text-xs text-muted-foreground"
        >
          <a href="/openapi.json" className="transition-colors hover:text-verified">
            openapi.json
          </a>
          <Link href="/sandbox" className="transition-colors hover:text-verified">
            /sandbox
          </Link>
          <Link href="/keys" className="transition-colors hover:text-verified">
            API Keys →
          </Link>
        </nav>
      </header>

      <ScalarApiReference specUrl="/openapi.json" />
    </div>
  );
}
