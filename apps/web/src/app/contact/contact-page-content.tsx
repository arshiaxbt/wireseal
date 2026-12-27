// SPDX-License-Identifier: AGPL-3.0-only
import Link from 'next/link';
import { localizePath } from '@/lib/i18n/routing';
import { getServerPagesCopy } from '@/lib/i18n/pages';
import type { Locale } from '@/lib/i18n/types';

export function ContactPageContent({ locale = 'en' }: { readonly locale?: Locale }) {
  const c = getServerPagesCopy(locale).contact;
  const homePath = localizePath('/', locale);
  const contactPath = localizePath('/contact', locale);
  const homeUrl = homePath === '/' ? 'https://wireseal.dev/' : `https://wireseal.dev${homePath}`;
  const contactUrl = `https://wireseal.dev${contactPath}`;

  const breadcrumbJsonLd = JSON.stringify({
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'Wireseal', item: homeUrl },
      { '@type': 'ListItem', position: 2, name: c.h1, item: contactUrl },
    ],
  }).replace(/</g, '\\u003c');

  return (
    <div className="mx-auto w-full max-w-4xl space-y-6 px-5 py-8 pb-16 sm:px-8">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: breadcrumbJsonLd }} />

      <header className="space-y-1.5 border-b border-border pb-5">
        <h1 className="text-2xl font-semibold tracking-[-0.025em] text-foreground sm:text-[28px]">
          {c.h1}
        </h1>
        <p className="text-xs text-muted-foreground">{c.subtitle}</p>
      </header>

      <article className="divide-y divide-border">
        <section className="flex flex-wrap items-baseline justify-between gap-2 py-4 first:pt-0 text-xs">
          <div>
            <h2 className="text-sm font-semibold text-foreground">{c.emailTitle}</h2>
            <p className="mt-0.5 text-muted-foreground">{c.emailSub}</p>
          </div>
          <a dir="ltr" href="mailto:support@wireseal.dev" className="font-mono text-verified underline underline-offset-4">
            support@wireseal.dev
          </a>
        </section>

        <section className="flex flex-wrap items-baseline justify-between gap-2 py-4 text-xs">
          <div>
            <h2 className="text-sm font-semibold text-foreground">{c.bugsTitle}</h2>
            <p className="mt-0.5 text-muted-foreground">{c.bugsSub}</p>
          </div>
          <div dir="ltr" className="flex items-center gap-3">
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
            <h2 className="text-sm font-semibold text-foreground">{c.securityTitle}</h2>
            <p className="mt-0.5 text-muted-foreground">{c.securitySub}</p>
          </div>
          <div dir="ltr" className="flex items-center gap-3">
            <a href="https://github.com/arshiaxbt/wireseal/security/advisories/new" target="_blank" rel="noopener noreferrer" className="text-foreground underline underline-offset-4">
              Security Advisories
            </a>
            <Link href={localizePath('/security', locale)} className="text-muted-foreground hover:text-foreground">
              {localizePath('/security', locale)}
            </Link>
          </div>
        </section>

        <section className="flex flex-wrap items-baseline justify-between gap-2 py-4 text-xs">
          <div>
            <h2 className="text-sm font-semibold text-foreground">{c.updatesTitle}</h2>
            <p className="mt-0.5 text-muted-foreground">{c.updatesSub}</p>
          </div>
          <div dir="ltr" className="flex items-center gap-3">
            <a href="https://github.com/arshiaxbt/wireseal/releases" target="_blank" rel="noopener noreferrer" className="text-foreground underline underline-offset-4">
              GitHub Releases
            </a>
            <Link href={localizePath('/status', locale)} className="text-muted-foreground hover:text-foreground">
              {localizePath('/status', locale)}
            </Link>
          </div>
        </section>
      </article>
    </div>
  );
}
