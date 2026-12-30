// SPDX-License-Identifier: AGPL-3.0-only
import { proseLayout, pageTitle, pageSubtitle } from '@/lib/page-layout';
import Link from 'next/link';
import { localizePath } from '@/lib/i18n/routing';
import { getServerPagesCopy } from '@/lib/i18n/pages';
import type { Locale } from '@/lib/i18n/types';

export function AboutPageContent({ locale = 'en' }: { readonly locale?: Locale }) {
  const a = getServerPagesCopy(locale).about;
  const homePath = localizePath('/', locale);
  const aboutPath = localizePath('/about', locale);
  const homeUrl = homePath === '/' ? 'https://wireseal.dev/' : `https://wireseal.dev${homePath}`;
  const aboutUrl = `https://wireseal.dev${aboutPath}`;

  const breadcrumbJsonLd = JSON.stringify({
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'Wireseal', item: homeUrl },
      { '@type': 'ListItem', position: 2, name: a.h1, item: aboutUrl },
    ],
  }).replace(/</g, '\\u003c');

  return (
    <div className={proseLayout}>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: breadcrumbJsonLd }} />

      <header className="space-y-1.5 border-b border-border pb-5">
        <h1 className={pageTitle}>{a.h1}</h1>
        <p className={pageSubtitle}>{a.subtitle}</p>
      </header>

      <article className="divide-y divide-border">
        <section className="space-y-1.5 py-5 first:pt-0">
          <h2 className="text-sm font-semibold text-foreground">{a.whyTitle}</h2>
          <p className="max-w-[68ch] text-xs leading-relaxed text-secondary-foreground">
            {a.whyBody}
          </p>
        </section>

        <section className="space-y-1.5 py-5">
          <h2 className="text-sm font-semibold text-foreground">{a.quotasTitle}</h2>
          <p className="max-w-[68ch] text-xs leading-relaxed text-secondary-foreground">
            {a.quotasBody}
          </p>
        </section>

        <section className="space-y-1.5 py-5">
          <h2 className="text-sm font-semibold text-foreground">{a.verifyTitle}</h2>
          <p className="max-w-[68ch] text-xs leading-relaxed text-secondary-foreground">
            {a.verifyBodyBeforeLink}
            <Link
              href={localizePath('/verify', locale)}
              className="text-foreground underline underline-offset-4"
            >
              {localizePath('/verify', locale)}
            </Link>
            {a.verifyBodyBetween}
            <code dir="ltr" className="font-mono text-foreground">wireseal-verify</code>.
          </p>
        </section>

        <section className="space-y-1.5 py-5">
          <h2 className="text-sm font-semibold text-foreground">{a.licenseTitle}</h2>
          <p className="max-w-[68ch] text-xs leading-relaxed text-secondary-foreground">
            {a.licenseBodyBeforeAgpl}
            <strong dir="ltr" className="text-foreground">AGPL-3.0-only</strong>
            {a.licenseBodyBetween}
            <strong dir="ltr" className="text-foreground">Apache-2.0</strong>
            {a.licenseBodyAfterApache}
            <a
              dir="ltr"
              href="https://github.com/arshiaxbt/wireseal"
              target="_blank"
              rel="noopener"
              className="text-foreground underline underline-offset-4"
            >
              github.com/arshiaxbt/wireseal
            </a>
            .
          </p>
        </section>

        <section className="space-y-1.5 py-5">
          <h2 className="text-sm font-semibold text-foreground">Open-source supporters</h2>
          <p className="max-w-[68ch] text-xs leading-relaxed text-secondary-foreground">
            Playwright visual regression testing across locales and themes is sponsored by{' '}
            <a
              dir="ltr"
              href="https://argos-ci.com"
              target="_blank"
              rel="noopener"
              className="text-foreground underline underline-offset-4"
            >
              Argos
            </a>
            .
          </p>
        </section>
      </article>

      <div className="flex flex-wrap gap-4 border-t border-border pt-5 text-xs">
        <Link href="/developers" className="text-verified hover:underline">
          {a.linkDevelopers}
        </Link>
        <Link
          href={localizePath('/security', locale)}
          className="text-secondary-foreground hover:text-foreground hover:underline"
        >
          {a.linkSecurity}
        </Link>
        <Link
          href={localizePath('/contact', locale)}
          className="text-secondary-foreground hover:text-foreground hover:underline"
        >
          {a.linkContact}
        </Link>
      </div>
    </div>
  );
}
