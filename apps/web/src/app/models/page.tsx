// SPDX-License-Identifier: AGPL-3.0-only
import type { Metadata } from 'next';
import Link from 'next/link';
import { ALL_MODELS, UPSTREAM_PROVIDER_IDS } from '@wireseal/shared/models';
import { MEDIA_MODELS } from '@wireseal/shared/media-models';
import { BeamSplitModels } from '@/components/beam-split-models';
import { getModelPageHref } from '@/lib/model-slugs';

export const dynamic = 'force-dynamic';

const TOTAL_MODELS = ALL_MODELS.length + MEDIA_MODELS.length;
const PROVIDER_COUNT = UPSTREAM_PROVIDER_IDS.length;

const MODELS_TITLE = `${TOTAL_MODELS} Verified Free AI Models — LLMs & Media`;
const MODELS_DESCRIPTION = `Browse and compare ${TOTAL_MODELS} live-verified free AI models across ${PROVIDER_COUNT} zero-card providers: LLMs, Decision, Image, Audio, 3D & RAG with Ed25519 receipts.`;

const HUB_DIRECTORY_LINKS = [
  { href: '/free-ai-api', label: 'Free AI API Overview' },
  { href: '/providers', label: `All ${PROVIDER_COUNT} Zero-Card Providers` },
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

const BREADCRUMB_JSON_LD = JSON.stringify({
  '@context': 'https://schema.org',
  '@type': 'BreadcrumbList',
  itemListElement: [
    { '@type': 'ListItem', position: 1, name: 'Home', item: 'https://wireseal.dev/' },
    { '@type': 'ListItem', position: 2, name: 'Models', item: 'https://wireseal.dev/models' },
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
        url: '/og-image.png',
        width: 1200,
        height: 630,
        alt: `Wireseal — ${TOTAL_MODELS} Verified Free AI Models`,
      },
    ],
  },
  twitter: {
    card: 'summary_large_image',
    site: '@Wireseal',
    creator: '@Wireseal',
    title: `${MODELS_TITLE} · Wireseal`,
    description: MODELS_DESCRIPTION,
    images: ['/og-image.png'],
  },
};

export default function ModelsPage() {
  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: BREADCRUMB_JSON_LD }}
      />
      <BeamSplitModels />

      {/* Server-Rendered Full Catalog Index: ensures zero-JS crawlers discover all 94 model pages & hub routes */}
      <section
        aria-label="Verified Model & Provider Directory"
        className="mx-auto w-full max-w-[1360px] px-5 pb-12 sm:px-8 lg:px-10"
      >
        <div className="space-y-8 border-t border-border/70 pt-8">
          <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
            <div>
              <h2 className="text-sm font-semibold tracking-tight text-foreground">
                Verified Model &amp; Provider Directory ({TOTAL_MODELS} Models · {PROVIDER_COUNT}{' '}
                Providers)
              </h2>
              <p className="mt-1 max-w-2xl text-xs leading-relaxed text-muted-foreground">
                Direct index to every canonical $0.00 recurring LLM, Decision, Image, Audio, 3D, and
                RAG specification page with Ed25519 receipt verification and zero-card provider
                routing.
              </p>
            </div>

            <nav aria-label="Wireseal SEO hubs" className="flex flex-wrap gap-1.5">
              {HUB_DIRECTORY_LINKS.map((item) => (
                <Link
                  key={item.href}
                  href={item.href}
                  className="inline-flex items-center rounded-full border border-border/80 bg-surface px-2.5 py-1 text-[11px] font-medium text-muted-foreground transition-colors hover:border-verified/40 hover:text-foreground"
                >
                  {item.label}
                </Link>
              ))}
            </nav>
          </div>

          <div className="flex flex-wrap items-center gap-2 border-y border-border/60 py-3">
            <span className="font-mono text-[10.5px] uppercase tracking-wider text-muted-foreground">
              Top Providers
            </span>
            {TOP_PROVIDER_LINKS.map((provider) => (
              <Link
                key={provider.href}
                href={provider.href}
                className="rounded-md border border-border/70 bg-surface px-2 py-0.5 font-mono text-[11px] text-secondary-foreground transition-colors hover:border-verified/40 hover:text-foreground"
              >
                {provider.label}
              </Link>
            ))}
          </div>

          <div className="space-y-3">
            <h3 className="font-mono text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
              Verified Free Language Models ({ALL_MODELS.length})
            </h3>
            <ul className="grid grid-cols-1 gap-1.5 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4">
              {ALL_MODELS.map((model) => (
                <li key={model.id}>
                  <Link
                    href={getModelPageHref(model.id)}
                    className="group flex items-baseline justify-between gap-2 rounded-lg border border-border/60 bg-surface/60 px-2.5 py-1.5 transition-colors hover:border-verified/40 hover:bg-surface-hover"
                  >
                    <span className="truncate text-xs font-medium text-foreground/90 group-hover:text-foreground">
                      {model.name}
                    </span>
                    <span className="shrink-0 font-mono text-[10px] text-muted-foreground">
                      {model.routes.length}p
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          </div>

          <div className="space-y-3">
            <h3 className="font-mono text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
              Verified Decision &amp; Multimodal Models ({MEDIA_MODELS.length})
            </h3>
            <ul className="grid grid-cols-1 gap-1.5 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4">
              {MEDIA_MODELS.map((media) => (
                <li key={media.id}>
                  <Link
                    href={getModelPageHref(media.id)}
                    className="group flex items-baseline justify-between gap-2 rounded-lg border border-border/60 bg-surface/60 px-2.5 py-1.5 transition-colors hover:border-verified/40 hover:bg-surface-hover"
                  >
                    <span className="truncate text-xs font-medium text-foreground/90 group-hover:text-foreground">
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
      </section>
    </>
  );
}
