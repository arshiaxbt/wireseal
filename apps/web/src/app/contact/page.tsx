// SPDX-License-Identifier: AGPL-3.0-only
import type { Metadata } from 'next';
import Link from 'next/link';
import { OG_IMAGE_URL } from '@/lib/seo-constants';

const CONTACT_TITLE = 'Contact & Support — Wireseal';
const CONTACT_DESCRIPTION =
  'Contact Wireseal via support@wireseal.dev, GitHub Issues, private Security Advisories, or X (@Wireseal). Open-source self-serve support, zero sales walls.';

const BREADCRUMB_JSON_LD = JSON.stringify({
  '@context': 'https://schema.org',
  '@type': 'BreadcrumbList',
  itemListElement: [
    { '@type': 'ListItem', position: 1, name: 'Home', item: 'https://wireseal.dev/' },
    { '@type': 'ListItem', position: 2, name: 'Contact', item: 'https://wireseal.dev/contact' },
  ],
}).replace(/</g, '\\u003c');

export const metadata: Metadata = {
  title: { absolute: CONTACT_TITLE },
  description: CONTACT_DESCRIPTION,
  alternates: { canonical: '/contact' },
  openGraph: {
    type: 'website',
    url: '/contact',
    siteName: 'Wireseal',
    title: CONTACT_TITLE,
    description: CONTACT_DESCRIPTION,
    images: [{ url: OG_IMAGE_URL, width: 1200, height: 630, alt: 'Contact Wireseal' }],
  },
  twitter: {
    card: 'summary_large_image',
    site: '@Wireseal',
    creator: '@Wireseal',
    title: CONTACT_TITLE,
    description: CONTACT_DESCRIPTION,
    images: [OG_IMAGE_URL],
  },
};

export default function ContactPage() {
  return (
    <div className="mx-auto w-full max-w-4xl space-y-6 px-5 py-8 pb-16 sm:px-8">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: BREADCRUMB_JSON_LD }}
      />

      <header className="space-y-1.5 border-b border-border pb-5">
        <h1 className="text-2xl font-semibold tracking-[-0.025em] text-foreground sm:text-[28px]">
          Contact &amp; Support
        </h1>
        <p className="text-xs text-muted-foreground">
          Direct open-source support, provider proposals, and security disclosures.
        </p>
      </header>

      <article className="divide-y divide-border">
        <section className="flex flex-wrap items-baseline justify-between gap-2 py-4 first:pt-0 text-xs">
          <div>
            <h2 className="text-sm font-semibold text-foreground">Email</h2>
            <p className="mt-0.5 text-muted-foreground">Account help, grants, OAuth, or sponsorships</p>
          </div>
          <a href="mailto:support@wireseal.dev" className="font-mono text-verified underline underline-offset-4">
            support@wireseal.dev
          </a>
        </section>

        <section className="flex flex-wrap items-baseline justify-between gap-2 py-4 text-xs">
          <div>
            <h2 className="text-sm font-semibold text-foreground">Bugs &amp; Provider Proposals</h2>
            <p className="mt-0.5 text-muted-foreground">Public issue tracker and community Q&amp;A</p>
          </div>
          <div className="flex items-center gap-3">
            <a href="https://github.com/arshiaxbt/wireseal/issues" target="_blank" rel="noopener noreferrer" className="text-foreground underline underline-offset-4">
              GitHub Issues
            </a>
            <a href="https://github.com/arshiaxbt/wireseal/discussions" target="_blank" rel="noopener noreferrer" className="text-foreground underline underline-offset-4">
              Discussions
            </a>
          </div>
        </section>

        <section className="flex flex-wrap items-baseline justify-between gap-2 py-4 text-xs">
          <div>
            <h2 className="text-sm font-semibold text-foreground">Security Disclosure</h2>
            <p className="mt-0.5 text-muted-foreground">Private reporting for cryptographic or vault bugs</p>
          </div>
          <div className="flex items-center gap-3">
            <a href="https://github.com/arshiaxbt/wireseal/security/advisories/new" target="_blank" rel="noopener noreferrer" className="text-foreground underline underline-offset-4">
              Security Advisories
            </a>
            <Link href="/security" className="text-muted-foreground hover:text-foreground">
              /security
            </Link>
          </div>
        </section>

        <section className="flex flex-wrap items-baseline justify-between gap-2 py-4 text-xs">
          <div>
            <h2 className="text-sm font-semibold text-foreground">Updates &amp; Status</h2>
            <p className="mt-0.5 text-muted-foreground">Release notes and live uptime telemetry</p>
          </div>
          <div className="flex items-center gap-3">
            <a href="https://github.com/arshiaxbt/wireseal/releases" target="_blank" rel="noopener noreferrer" className="text-foreground underline underline-offset-4">
              GitHub Releases
            </a>
            <Link href="/status" className="text-muted-foreground hover:text-foreground">
              /status
            </Link>
          </div>
        </section>
      </article>
    </div>
  );
}
