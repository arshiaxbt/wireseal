// SPDX-License-Identifier: AGPL-3.0-only
import type { Metadata } from 'next';
import Link from 'next/link';
import { ALL_MODELS } from '@wireseal/shared/models';
import { MEDIA_MODELS } from '@wireseal/shared/media-models';
import { BeamSplitModels } from '@/components/beam-split-models';
import { ServerDirectoryProvider } from '@/components/server-directory-provider';
import { getModelPageHref } from '@/lib/model-slugs';

export const dynamic = 'force-dynamic';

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
      <ServerDirectoryProvider>
        <BeamSplitModels />
      </ServerDirectoryProvider>

      {/* Server-Rendered Full Catalog Index: collapsible 3C hairline ledger preserving 100% SSR SEO discovery without a 94-card gray wall */}
      <section
        aria-label="Verified Model & Provider Directory"
        className="mx-auto w-full max-w-[1360px] px-5 pb-12 sm:px-8 lg:px-10"
      >
        <div className="space-y-4 border-t border-border/70 pt-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <nav aria-label="Wireseal SEO hubs" className="flex flex-wrap gap-1.5">
              {HUB_DIRECTORY_LINKS.map((item) => (
                <Link
                  key={item.href}
                  href={item.href}
                  prefetch={false}
                  className="inline-flex items-center rounded-full border border-border/80 px-2.5 py-1 text-[11px] font-medium text-muted-foreground transition-colors hover:border-verified/40 hover:text-foreground"
                >
                  {item.label}
                </Link>
              ))}
            </nav>

            <div className="flex flex-wrap items-center gap-1.5">
              <span className="font-mono text-[10.5px] uppercase tracking-wider text-muted-foreground">
                Top Providers
              </span>
              {TOP_PROVIDER_LINKS.map((provider) => (
                <Link
                  key={provider.href}
                  href={provider.href}
                  prefetch={false}
                  className="rounded-md border border-border/70 px-2 py-0.5 font-mono text-[11px] text-secondary-foreground transition-colors hover:border-verified/40 hover:text-foreground"
                >
                  {provider.label}
                </Link>
              ))}
            </div>
          </div>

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
        </div>
      </section>
    </>
  );
}
