// SPDX-License-Identifier: AGPL-3.0-only
import type { Metadata } from 'next';
import Link from 'next/link';
import {
  ALL_MODELS,
  PROVIDER_LIST,
  ZERO_SIGNUP_CLOUD_PROVIDER_IDS,
} from '@wireseal/shared/models';
import { DECISION_MODELS, MEDIA_MODELS } from '@wireseal/shared/media-models';
import { OG_IMAGE_URL } from '@/lib/seo-constants';
import { BeamSplitModels } from '@/components/beam-split-models';
import { ServerDirectoryProvider } from '@/components/server-directory-provider';
import { getModelPageHref } from '@/lib/model-slugs';
import { getWiresealDirectoryData, toSlimDirectoryPayload } from '@/lib/wireseal-data';

export const revalidate = 60;

const MODELS_TITLE = 'Verified Free AI Models — LLMs & Media';
const MODELS_DESCRIPTION =
  'Browse and compare live-verified free AI models across zero-card providers: LLMs, Decision, Image, Audio, 3D, and RAG with Ed25519 receipts.';

const HUB_DIRECTORY_LINKS = [
  { href: '/free-ai-api', label: 'Free AI API Overview' },
  { href: '/providers', label: 'Zero-Card Providers' },
  { href: '/compare/openrouter-vs-wireseal', label: 'OpenRouter vs Wireseal' },
  { href: '/guides/free-claude-code-api', label: 'Free Claude Code API Guide' },
] as const;

const TOP_PROVIDER_LINKS = [
  { href: '/providers/openrouter', label: 'OpenRouter' },
  { href: '/providers/groq', label: 'Groq' },
  { href: '/providers/google-ai-studio', label: 'Google AI Studio' },
  { href: '/providers/cloudflare-workers-ai', label: 'Cloudflare Workers AI' },
  { href: '/providers/nvidia-nim', label: 'NVIDIA NIM' },
] as const;

const MODELS_TOTAL_COUNT = ALL_MODELS.length + MEDIA_MODELS.length;
const MODELS_ZDR_PROVIDER_COUNT = PROVIDER_LIST.filter((p) => p.privacyPolicy === 'zdr').length;

const MODELS_JSON_LD = JSON.stringify({
  '@context': 'https://schema.org',
  '@graph': [
    {
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Home', item: 'https://wireseal.dev/' },
        { '@type': 'ListItem', position: 2, name: 'Models', item: 'https://wireseal.dev/models' },
      ],
    },
    {
      '@type': 'FAQPage',
      mainEntity: [
        {
          '@type': 'Question',
          name: 'How many verified free AI models are available on Wireseal?',
          acceptedAnswer: {
            '@type': 'Answer',
            text: `Wireseal currently indexes ${MODELS_TOTAL_COUNT} live-verified models (${ALL_MODELS.length} language models and ${MEDIA_MODELS.length} multimodal and calibrated decision models, including ${DECISION_MODELS.length} Decision models) across ${PROVIDER_LIST.length} strictly recurring $0.00 zero-card providers.`,
          },
        },
        {
          '@type': 'Question',
          name: 'Which free models work without creating an upstream API key?',
          acceptedAnswer: {
            '@type': 'Answer',
            text: `Models routed through Wireseal's ${ZERO_SIGNUP_CLOUD_PROVIDER_IDS.length} default-on zero-signup remote cloud pools (${ZERO_SIGNUP_CLOUD_PROVIDER_IDS.join(', ')}) work without upstream signup (non-ZDR, auto-blocked under :zdr). For higher daily quotas and strict Zero Data Retention, connect free 1-Click OAuth or BYOK keys in /keys at 0% markup.`,
          },
        },
        {
          '@type': 'Question',
          name: 'How can I filter for Zero Data Retention (ZDR) free models?',
          acceptedAnswer: {
            '@type': 'Answer',
            text: `Enable the ZDR filter on /models or append :zdr to any model slug. Wireseal verifies ${MODELS_ZDR_PROVIDER_COUNT} ZDR zero-card providers and fails closed with HTTP 422 (zdr_route_unavailable) rather than silently routing private prompts to non-ZDR training pools.`,
          },
        },
      ],
    },
  ],
}).replace(/</g, '\\u003c');

export const metadata: Metadata = {
  title: MODELS_TITLE,
  description: MODELS_DESCRIPTION,
  alternates: {
    canonical: '/models',
  },
  openGraph: {
    type: 'website',
    url: '/models',
    siteName: 'Wireseal',
    title: `${MODELS_TITLE} · Wireseal`,
    description: MODELS_DESCRIPTION,
    images: [
      {
        url: OG_IMAGE_URL,
        width: 1200,
        height: 630,
        alt: 'Wireseal — Verified Free AI Models',
      },
    ],
  },
  twitter: {
    card: 'summary_large_image',
    site: '@Wireseal',
    creator: '@Wireseal',
    title: `${MODELS_TITLE} · Wireseal`,
    description: MODELS_DESCRIPTION,
    images: [OG_IMAGE_URL],
  },
};

export default async function ModelsPage() {
  const initialSlimDirectory = toSlimDirectoryPayload(await getWiresealDirectoryData());
  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: MODELS_JSON_LD }}
      />
      <ServerDirectoryProvider slimDirectory={initialSlimDirectory}>
        <BeamSplitModels />
      </ServerDirectoryProvider>

      {/* Server-Rendered Full Catalog Index: collapsible 3C hairline ledger preserving 100% SSR SEO discovery */}
      <section
        aria-label="Verified Model & Provider Directory"
        className="mx-auto w-full max-w-[1360px] px-4 pb-8 sm:px-8 lg:px-10"
      >
        <details className="group border-y border-border/70">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-3 py-3 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground">
            <span>
              Complete specification index ({ALL_MODELS.length} language models &middot;{' '}
              {MEDIA_MODELS.length} decision &amp; media models)
            </span>
            <span className="font-mono text-[10.5px] text-muted-foreground group-open:hidden">
              Expand index
            </span>
            <span className="hidden font-mono text-[10.5px] text-muted-foreground group-open:inline">
              Collapse index
            </span>
          </summary>

          <div className="space-y-6 border-t border-border/60 py-5">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border/50 pb-4">
              <nav aria-label="Wireseal SEO hubs" className="flex flex-wrap gap-3 text-xs text-muted-foreground">
                {HUB_DIRECTORY_LINKS.map((item) => (
                  <Link
                    key={item.href}
                    href={item.href}
                    prefetch={false}
                    className="transition-colors hover:text-foreground"
                  >
                    {item.label}
                  </Link>
                ))}
              </nav>

              <div className="flex flex-wrap items-center gap-2.5 text-xs text-secondary-foreground">
                <span className="font-mono text-[10.5px] uppercase tracking-wider text-muted-foreground">
                  Top Providers:
                </span>
                {TOP_PROVIDER_LINKS.map((provider) => (
                  <Link
                    key={provider.href}
                    href={provider.href}
                    prefetch={false}
                    className="font-mono text-[11px] transition-colors hover:text-verified"
                  >
                    {provider.label}
                  </Link>
                ))}
              </div>
            </div>

            <div className="space-y-2.5">
              <h2 className="font-mono text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                Language Models
              </h2>
              <ul className="grid grid-cols-1 gap-x-6 gap-y-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4">
                {ALL_MODELS.map((model) => (
                  <li key={model.id} className="border-b border-border/40">
                    <Link
                      href={getModelPageHref(model.id)}
                      prefetch={false}
                      className="group/item flex items-baseline justify-between gap-2 py-1.5 transition-colors"
                    >
                      <span className="truncate text-xs font-medium text-foreground/90 group-hover/item:text-verified">
                        {model.name}
                      </span>
                      <span className="shrink-0 font-mono text-[10px] text-muted-foreground tabular-nums">
                        {model.routes.length} {model.routes.length === 1 ? 'pool' : 'pools'}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            </div>

            <div className="space-y-2.5">
              <h2 className="font-mono text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                Decision &amp; Multimodal Models
              </h2>
              <ul className="grid grid-cols-1 gap-x-6 gap-y-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4">
                {MEDIA_MODELS.map((media) => (
                  <li key={media.id} className="border-b border-border/40">
                    <Link
                      href={getModelPageHref(media.id)}
                      prefetch={false}
                      className="group/item flex items-baseline justify-between gap-2 py-1.5 transition-colors"
                    >
                      <span className="truncate text-xs font-medium text-foreground/90 group-hover/item:text-verified">
                        {media.name}
                      </span>
                      <span className="shrink-0 font-mono text-[10px] uppercase text-muted-foreground">
                        {media.modality}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </details>
      </section>
    </>
  );
}
