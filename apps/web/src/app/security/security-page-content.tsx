// SPDX-License-Identifier: AGPL-3.0-only
import Link from 'next/link';
import { localizePath } from '@/lib/i18n/routing';
import { getServerPagesCopy } from '@/lib/i18n/pages';
import type { Locale } from '@/lib/i18n/types';

export function SecurityPageContent({ locale = 'en' }: { readonly locale?: Locale }) {
  const s = getServerPagesCopy(locale).security;
  const homePath = localizePath('/', locale);
  const secPath = localizePath('/security', locale);
  const homeUrl = homePath === '/' ? 'https://wireseal.dev/' : `https://wireseal.dev${homePath}`;
  const secUrl = `https://wireseal.dev${secPath}`;

  const breadcrumbJsonLd = JSON.stringify({
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'Wireseal', item: homeUrl },
      { '@type': 'ListItem', position: 2, name: s.h1, item: secUrl },
    ],
  }).replace(/</g, '\\u003c');

  return (
    <div className="mx-auto w-full max-w-4xl space-y-6 px-5 py-8 pb-16 sm:px-8">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: breadcrumbJsonLd }} />

      <header className="space-y-1.5 border-b border-border pb-5">
        <h1 className="text-2xl font-semibold tracking-[-0.025em] text-foreground sm:text-[28px]">
          {s.h1}
        </h1>
        <p className="text-xs text-muted-foreground">{s.subtitle}</p>
      </header>

      <article className="divide-y divide-border">
        <section className="space-y-1.5 py-5 first:pt-0">
          <h2 className="text-sm font-semibold text-foreground">{s.receiptsTitle}</h2>
          <p className="max-w-[68ch] text-xs leading-relaxed text-secondary-foreground">
            {s.receiptsBodyBeforeJwks}
            <a
              dir="ltr"
              href="/api/jwks"
              rel="nofollow"
              className="font-mono text-foreground underline underline-offset-4"
            >
              /api/jwks
            </a>
            {s.receiptsBodyAnd}
            <a
              dir="ltr"
              href="/.well-known/wireseal-jwks.json"
              className="font-mono text-foreground underline underline-offset-4"
            >
              /.well-known/wireseal-jwks.json
            </a>
            {s.receiptsBodyMid}
            <Link
              href={localizePath('/verify', locale)}
              className="text-foreground underline underline-offset-4"
            >
              {localizePath('/verify', locale)}
            </Link>
            {s.receiptsBodyOr}
            <code dir="ltr" className="font-mono text-foreground">npx wireseal-verify</code>.
          </p>
        </section>

        <section className="space-y-1.5 py-5">
          <h2 className="text-sm font-semibold text-foreground">{s.firewallTitle}</h2>
          <p className="max-w-[68ch] text-xs leading-relaxed text-secondary-foreground">
            {s.firewallBody}
          </p>
        </section>

        <section className="space-y-1.5 py-5">
          <h2 className="text-sm font-semibold text-foreground">{s.ssrfTitle}</h2>
          <p className="max-w-[68ch] text-xs leading-relaxed text-secondary-foreground">
            {s.ssrfBody}
          </p>
        </section>

        <section className="space-y-1.5 py-5">
          <h2 className="text-sm font-semibold text-foreground">{s.vaultTitle}</h2>
          <p className="max-w-[68ch] text-xs leading-relaxed text-secondary-foreground">
            {s.vaultBodyBeforeCode}
            <code dir="ltr" className="font-mono text-foreground">wsl_live_...</code>
            {s.vaultBodyAfterCode}
          </p>
        </section>

        <section className="space-y-1.5 py-5">
          <h2 className="text-sm font-semibold text-foreground">{s.reportTitle}</h2>
          <p className="max-w-[68ch] text-xs leading-relaxed text-secondary-foreground">
            {s.reportBodyBeforeEmail}
            <a
              dir="ltr"
              href="mailto:security@wireseal.dev"
              className="font-mono text-verified underline underline-offset-4"
            >
              security@wireseal.dev
            </a>
            {s.reportBodyAfterEmail}
          </p>
        </section>
      </article>
    </div>
  );
}
