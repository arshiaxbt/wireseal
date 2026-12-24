// SPDX-License-Identifier: AGPL-3.0-only
import type { Metadata } from 'next';
import Link from 'next/link';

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
    images: [{ url: '/og-image.png', width: 1200, height: 630, alt: 'Contact Wireseal' }],
  },
  twitter: {
    card: 'summary_large_image',
    site: '@Wireseal',
    creator: '@Wireseal',
    title: CONTACT_TITLE,
    description: CONTACT_DESCRIPTION,
    images: ['/og-image.png'],
  },
};

export default function ContactPage() {
  return (
    <div className="mx-auto w-full max-w-3xl space-y-6 p-5 sm:p-8">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: BREADCRUMB_JSON_LD }}
      />

      <header className="space-y-1.5">
        <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-verified">
          Direct Channels · Zero Sales Walls
        </p>
        <h1 className="text-2xl font-semibold tracking-tight text-foreground sm:text-3xl">
          Contact &amp; Support
        </h1>
        <p className="text-xs leading-relaxed text-muted-foreground">
          Wireseal is 100% self-serve and open-source. Use the channels below for technical support,
          new zero-card provider proposals, security disclosures, or sponsorships.
        </p>
      </header>

      <article className="divide-y divide-border rounded-2xl border border-border bg-surface backdrop-blur-xl">
        <section className="space-y-1.5 p-5">
          <h2 className="text-sm font-semibold text-foreground">Direct Email</h2>
          <p className="text-xs leading-relaxed text-secondary-foreground">
            For account help, grant inquiries, OAuth integrations, or provider sponsorships, write to{' '}
            <a
              href="mailto:support@wireseal.dev"
              className="font-mono text-verified underline underline-offset-4"
            >
              support@wireseal.dev
            </a>
            .
          </p>
        </section>

        <section className="space-y-1.5 p-5">
          <h2 className="text-sm font-semibold text-foreground">
            Bug Reports, Provider Additions &amp; Feature Requests
          </h2>
          <p className="text-xs leading-relaxed text-secondary-foreground">
            Track public bugs, upstream free-tier quota changes, or pull requests on{' '}
            <a
              href="https://github.com/arshiaxbt/wireseal/issues"
              target="_blank"
              rel="noopener noreferrer"
              className="text-foreground underline underline-offset-4"
            >
              GitHub Issues
            </a>{' '}
            and community Q&amp;A in{' '}
            <a
              href="https://github.com/arshiaxbt/wireseal/discussions"
              target="_blank"
              rel="noopener noreferrer"
              className="text-foreground underline underline-offset-4"
            >
              GitHub Discussions
            </a>
            .
          </p>
        </section>

        <section className="space-y-1.5 p-5">
          <h2 className="text-sm font-semibold text-foreground">
            Private Security Vulnerability Disclosure
          </h2>
          <p className="text-xs leading-relaxed text-secondary-foreground">
            Report cryptographic, SSRF, OAuth, or vault vulnerabilities privately via{' '}
            <a
              href="https://github.com/arshiaxbt/wireseal/security/advisories/new"
              target="_blank"
              rel="noopener noreferrer"
              className="text-foreground underline underline-offset-4"
            >
              GitHub Security Advisories
            </a>{' '}
            or email <code className="font-mono text-foreground">support@wireseal.dev</code>. See{' '}
            <Link href="/security" className="text-foreground underline underline-offset-4">
              /security
            </Link>{' '}
            for scope and threat model details.
          </p>
        </section>

        <section className="space-y-1.5 p-5">
          <h2 className="text-sm font-semibold text-foreground">Updates &amp; Live Status</h2>
          <p className="text-xs leading-relaxed text-secondary-foreground">
            Follow release announcements on X at{' '}
            <a
              href="https://x.com/Wireseal"
              target="_blank"
              rel="noopener noreferrer"
              className="text-foreground underline underline-offset-4"
            >
              https://x.com/Wireseal
            </a>{' '}
            and inspect real-time model uptime, quantization telemetry, and incident logs on{' '}
            <Link href="/status" className="text-foreground underline underline-offset-4">
              /status
            </Link>
            . For architecture, API docs, and benchmarks see{' '}
            <Link href="/about" className="text-foreground underline underline-offset-4">
              /about
            </Link>
            ,{' '}
            <Link href="/developers" className="text-foreground underline underline-offset-4">
              /developers
            </Link>
            ,{' '}
            <Link href="/free-ai-api" className="text-foreground underline underline-offset-4">
              /free-ai-api
            </Link>
            , and{' '}
            <Link href="/compare" className="text-foreground underline underline-offset-4">
              /compare
            </Link>
            .
          </p>
        </section>
      </article>
    </div>
  );
}
