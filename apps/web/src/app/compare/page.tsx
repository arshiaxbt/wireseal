// SPDX-License-Identifier: AGPL-3.0-only
import { directoryLayout, pageHeader, pageTitle, pageSubtitle } from '@/lib/page-layout';
import { MinimalDisclosure } from '@/components/minimal-disclosure';
import type { Metadata } from 'next';
import Link from 'next/link';
import { ArrowUpRight, ChevronRight, KeyRound } from 'lucide-react';
import {
  buildArticleGraphJsonLd,
  buildSeoMetadata,
  SEO_UPDATED_LABEL,
  type SeoFaqItem,
} from '@/lib/seo-guides-data';
import { ALL_COMPARE_PAGES } from './compare-catalog';

const COMPARE_INDEX_TITLE = 'AI Gateway Comparisons — OpenRouter, LiteLLM & More';
const COMPARE_INDEX_DESCRIPTION =
  'Compare Wireseal vs 10 AI gateways: OpenRouter, LiteLLM, Cloudflare, Vercel AI Gateway, Helicone, Kilo, Requesty, Portkey, One API & Bifrost.';

export const metadata: Metadata = buildSeoMetadata({
  title: COMPARE_INDEX_TITLE,
  description: COMPARE_INDEX_DESCRIPTION,
  canonicalPath: '/compare',
  ogImageAlt: 'Wireseal AI Gateway Comparisons — 10 Gateways Compared',
  keywords: [
    'OpenRouter alternative',
    'LiteLLM alternative',
    'Cloudflare AI Gateway vs Wireseal',
    'Vercel AI Gateway alternative',
    'Helicone vs Wireseal',
    'Kilo Gateway vs Wireseal',
    'One API alternative',
    'Bifrost vs Wireseal',
    'Requesty vs Wireseal',
    'Portkey alternative',
    'free AI API gateway comparison',
  ],
});

const COMPARE_INDEX_FAQS: readonly SeoFaqItem[] = [
  {
    question: 'What makes Wireseal different from other AI gateways?',
    answer:
      'Wireseal is an open-source edge gateway built specifically for recurring zero-card free-tier stacking at 0% BYOK markup, signing every response with Ed25519 receipts compacted every 15 min into an RFC 6962 C2SP Merkle log, plus fail-closed :zdr (HTTP 422) and RAM-only :redact secret scrubbing.',
  },
  {
    question: 'When should I choose a competitor instead of Wireseal?',
    answer:
      'Choose OpenRouter, Vercel AI Gateway, Kilo, or Requesty for prepaid wallets across commercial paid models; choose LiteLLM, One API, or Bifrost for self-hosted VPC/Kubernetes proxies with custom billing; choose Helicone, Portkey, or Cloudflare AI Gateway for persistent prompt logging and enterprise compliance contracts.',
  },
  {
    question: 'Can I use OpenRouter, Cloudflare Workers AI, Kilo Gateway, or Requesty inside Wireseal?',
    answer:
      'Yes. Wireseal integrates OpenRouter, Cloudflare Workers AI, and Kilo Gateway via 1-Click OAuth and Requesty Free via AES-256-GCM BYOK in /keys, allowing all of them to stack alongside other zero-card providers under :never-stop failover.',
  },
];

export default function CompareIndexPage() {
  const jsonLd = buildArticleGraphJsonLd({
    canonicalPath: '/compare',
    breadcrumbs: [
      { name: 'Home', path: '/' },
      { name: 'Compare', path: '/compare' },
    ],
    headline: COMPARE_INDEX_TITLE,
    description: COMPARE_INDEX_DESCRIPTION,
    faqs: COMPARE_INDEX_FAQS,
  });

  return (
    <div className={directoryLayout}>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd }} />

      {/* Breadcrumb */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3 text-xs">
        <nav aria-label="Breadcrumb" className="flex items-center gap-1.5 text-muted-foreground">
          <Link href="/" className="hover:text-foreground">
            Home
          </Link>
          <ChevronRight className="size-3.5 opacity-50 rtl:rotate-180" aria-hidden="true" />
          <span className="font-medium text-foreground" aria-current="page">
            Compare
          </span>
        </nav>

        <span className="font-mono text-[11px] text-muted-foreground">
          Updated {SEO_UPDATED_LABEL}
        </span>
      </div>

      {/* Calm Header */}
      <header className={pageHeader}>
        <div className="min-w-0 space-y-1.5">
          <h1 className={pageTitle}>AI Gateway Comparisons</h1>
          <p className={pageSubtitle}>
            Honest side-by-side audits against {ALL_COMPARE_PAGES.length} gateways on BYOK fees,
            zero-card free pools, and verification.
          </p>
        </div>

        <Link
          href="/keys"
          className="cta-glint instrument-press inline-flex h-9 shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-full bg-primary px-4 text-xs font-semibold text-primary-foreground hover:opacity-95"
        >
          <KeyRound className="size-3.5" aria-hidden="true" />
          <span>Get Free Key</span>
        </Link>
      </header>

      {/* Single Clean Comparison Table (every row clicks straight into its full comparison) */}
      <section aria-labelledby="master-table-heading" className="space-y-3">
        <h2 id="master-table-heading" className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
          At a Glance
        </h2>

        <div
          className="overflow-x-auto border-y border-border"
          tabIndex={0}
          role="region"
          aria-label="Gateway comparison matrix"
        >
          <table className="w-full min-w-[740px] border-collapse text-start text-xs">
            <thead>
              <tr className="border-b border-border text-[11px] text-muted-foreground">
                <th className="py-2.5 pe-3 text-start font-medium">Gateway</th>
                <th className="px-3 py-2.5 text-start font-medium">BYOK Fee</th>
                <th className="px-3 py-2.5 text-start font-medium">$0 Free Tier</th>
                <th className="px-3 py-2.5 text-start font-medium">Receipts</th>
                <th className="py-2.5 ps-3 text-start font-medium">Best Fit</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/80">
              <tr className="bg-verified-bg/25">
                <td className="whitespace-nowrap py-3 pe-3 font-semibold text-foreground">
                  Wireseal
                </td>
                <td className="whitespace-nowrap px-3 py-3 font-mono font-semibold text-verified">
                  0%
                </td>
                <td className="px-3 py-3 text-foreground">
                  Zero-card recurring pools + failover
                </td>
                <td className="whitespace-nowrap px-3 py-3 font-mono text-verified">
                  Ed25519 + C2SP
                </td>
                <td className="py-3 ps-3 text-secondary-foreground">
                  Free-tier stacking, 0% BYOK &amp; verifiable edge routing
                </td>
              </tr>

              {ALL_COMPARE_PAGES.map((comp) => (
                <tr key={comp.slug} className="transition-colors hover:bg-surface">
                  <td className="whitespace-nowrap py-3 pe-3">
                    <Link
                      href={`/compare/${comp.slug}`}
                      className="group inline-flex items-center gap-1 font-medium text-foreground hover:text-verified"
                    >
                      <span>{comp.competitor}</span>
                      <ArrowUpRight className="size-3 text-muted-foreground group-hover:text-verified" aria-hidden="true" />
                    </Link>
                  </td>
                  <td className="px-3 py-3 text-secondary-foreground">
                    {comp.masterSummary.byokFee}
                  </td>
                  <td className="px-3 py-3 text-secondary-foreground">
                    {comp.masterSummary.freeTierCeiling}
                  </td>
                  <td className="whitespace-nowrap px-3 py-3 font-mono text-muted-foreground">
                    {comp.masterSummary.cryptoReceipts}
                  </td>
                  <td className="py-3 ps-3 text-muted-foreground">
                    {comp.masterSummary.bestFor}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {/* Collapsible FAQ & Sources */}
      <section aria-labelledby="compare-faq-heading" className="space-y-2.5">
        <h2 id="compare-faq-heading" className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
          FAQ &amp; Sources
        </h2>
        <div className="divide-y divide-border border-y border-border">
          {COMPARE_INDEX_FAQS.map((faq) => (
            <MinimalDisclosure
              compact
              key={faq.question}
              className="group py-3"
              summaryClassName="flex cursor-pointer list-none items-center justify-between gap-3 text-xs font-medium text-foreground"
              title={
                <>
                  <span>{faq.question}</span>
                </>
              }
            >
              <p className="mt-2 max-w-[68ch] text-xs leading-relaxed text-secondary-foreground">
                {faq.answer}
              </p>
            </MinimalDisclosure>
          ))}

          <MinimalDisclosure
            compact
            className="group py-3"
            summaryClassName="flex cursor-pointer list-none items-center justify-between gap-3 text-xs font-medium text-muted-foreground hover:text-foreground"
            title={
              <>
                <span>Pricing &amp; specification sources</span>
              </>
            }
          >
            <p className="mt-2 text-[11px] leading-relaxed text-muted-foreground">
              <a
                href="https://openrouter.ai/docs/faq#credits-and-fees"
                target="_blank"
                rel="noopener noreferrer"
                className="underline underline-offset-4 hover:text-foreground"
              >
                OpenRouter FAQ
              </a>
              {' · '}
              <a href="https://docs.litellm.ai/docs/proxy/quick_start" target="_blank" rel="noopener noreferrer" className="underline underline-offset-4 hover:text-foreground">LiteLLM Docs</a>
              {' · '}
              <a href="https://docs.requesty.ai/" target="_blank" rel="noopener noreferrer" className="underline underline-offset-4 hover:text-foreground">Requesty Docs</a>
              {' · '}
              <a href="https://portkey.ai/docs" target="_blank" rel="noopener noreferrer" className="underline underline-offset-4 hover:text-foreground">Portkey Docs</a>
              {' · '}
              <a href="https://github.com/arshiaxbt/wireseal/blob/main/LICENSE" target="_blank" rel="noopener noreferrer" className="underline underline-offset-4 hover:text-foreground">Wireseal License</a>
              {' · '}
              <a href="https://datatracker.ietf.org/doc/html/rfc6962" target="_blank" rel="noopener noreferrer" className="underline underline-offset-4 hover:text-foreground">RFC 6962</a>
              {' · '}
              <a
                href="https://c2sp.org/tlog-checkpoint"
                target="_blank"
                rel="noopener noreferrer"
                className="underline underline-offset-4 hover:text-foreground"
              >
                C2SP Checkpoint
              </a>
            </p>
          </MinimalDisclosure>
        </div>
      </section>
    </div>
  );
}
