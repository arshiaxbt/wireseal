// SPDX-License-Identifier: AGPL-3.0-only
import Link from 'next/link';
import { ALL_MODELS } from '@wireseal/shared/models';
import { MEDIA_MODELS } from '@wireseal/shared/media-models';
import { BeamSplitModels } from '@/components/beam-split-models';
import { ServerDirectoryProvider } from '@/components/server-directory-provider';
import { getModelPageHref } from '@/lib/model-slugs';
import { formatMessage } from '@/lib/i18n';
import { localizePath } from '@/lib/i18n/routing';
import { getServerMessages } from '@/lib/i18n/server';
import type { Locale } from '@/lib/i18n/types';
import type { toSlimDirectoryPayload } from '@/lib/wireseal-data';

type SlimDirectoryPayload = ReturnType<typeof toSlimDirectoryPayload>;

const TOP_PROVIDER_LINKS = [
  { href: '/providers/openrouter', label: 'OpenRouter' },
  { href: '/providers/groq', label: 'Groq' },
  { href: '/providers/google-ai-studio', label: 'Google AI Studio' },
  { href: '/providers/cloudflare-workers-ai', label: 'Cloudflare Workers AI' },
  { href: '/providers/nvidia-nim', label: 'NVIDIA NIM' },
] as const;

export function ModelsCatalogView({
  initialSlimDirectory,
  jsonLd,
  locale = 'en',
}: {
  readonly initialSlimDirectory: SlimDirectoryPayload;
  readonly jsonLd: string;
  readonly locale?: Locale;
}) {
  const idx = getServerMessages(locale).extras.modelsIndex;
  const hubLinks = [
    { href: localizePath('/free-ai-api', locale), label: idx.hubFreeApi },
    { href: '/providers', label: idx.hubProviders },
    { href: '/compare/openrouter-vs-wireseal', label: idx.hubCompareOpenRouter },
    { href: '/guides/free-claude-code-api', label: idx.hubClaudeGuide },
  ] as const;

  return (
    <>
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: jsonLd }}
      />
      <ServerDirectoryProvider slimDirectory={initialSlimDirectory}>
        <BeamSplitModels />
      </ServerDirectoryProvider>

      {/* Server-Rendered Full Catalog Index: collapsible 3C hairline ledger preserving 100% SSR SEO discovery */}
      <section
        aria-label={idx.languageModels}
        className="mx-auto w-full max-w-[1360px] px-4 pb-8 sm:px-8 lg:px-10"
      >
        <details className="group border-y border-border/70">
          <summary className="flex cursor-pointer list-none items-center justify-between gap-3 py-3 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground">
            <span>
              {formatMessage(idx.summaryTemplate, {
                llms: ALL_MODELS.length,
                media: MEDIA_MODELS.length,
              })}
            </span>
            <span className="font-mono text-[10.5px] text-muted-foreground group-open:hidden">
              {idx.expand}
            </span>
            <span className="hidden font-mono text-[10.5px] text-muted-foreground group-open:inline">
              {idx.collapse}
            </span>
          </summary>

          <div className="space-y-6 border-t border-border/60 py-5">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border/50 pb-4">
              <nav aria-label="Wireseal hubs" className="flex flex-wrap gap-3 text-xs text-muted-foreground">
                {hubLinks.map((item) => (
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
                  {idx.topProviders}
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
                {idx.languageModels}
              </h2>
              <ul className="grid grid-cols-1 gap-x-6 gap-y-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4">
                {ALL_MODELS.map((model) => (
                  <li key={model.id} className="border-b border-border/40">
                    <Link
                      href={getModelPageHref(model.id)}
                      prefetch={false}
                      className="group/item flex items-baseline justify-between gap-2 py-1.5 transition-colors"
                    >
                      <span dir="ltr" className="truncate text-xs font-medium text-foreground/90 group-hover/item:text-verified">
                        {model.name}
                      </span>
                      <span className="shrink-0 font-mono text-[10px] text-muted-foreground tabular-nums">
                        {model.routes.length} {model.routes.length === 1 ? idx.poolSingular : idx.poolPlural}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            </div>

            <div className="space-y-2.5">
              <h2 className="font-mono text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                {idx.decisionMediaModels}
              </h2>
              <ul className="grid grid-cols-1 gap-x-6 gap-y-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4">
                {MEDIA_MODELS.map((media) => (
                  <li key={media.id} className="border-b border-border/40">
                    <Link
                      href={getModelPageHref(media.id)}
                      prefetch={false}
                      className="group/item flex items-baseline justify-between gap-2 py-1.5 transition-colors"
                    >
                      <span dir="ltr" className="truncate text-xs font-medium text-foreground/90 group-hover/item:text-verified">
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
