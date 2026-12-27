// SPDX-License-Identifier: AGPL-3.0-only
import Link from 'next/link';
import {
  ALL_MODELS,
  MAX_ACTIVE_KEYS_PER_USER,
  MAX_COMBO_STEPS,
  MAX_CREDENTIALS_PER_USER,
  MAX_KEYS_MINTED_PER_HOUR,
  MAX_USER_ROUTING_PRESETS,
  PROVIDER_LIST,
} from '@wireseal/shared/models';
import { DECISION_MODELS, MEDIA_MODELS } from '@wireseal/shared/media-models';
import { formatMessage } from '@/lib/i18n';
import { localizePath } from '@/lib/i18n/routing';
import { getServerPagesCopy } from '@/lib/i18n/pages';
import type { Locale } from '@/lib/i18n/types';

const TOTAL_MODELS = ALL_MODELS.length + MEDIA_MODELS.length;
const PROVIDER_COUNT = PROVIDER_LIST.length;

export function PricingPageContent({ locale = 'en' }: { readonly locale?: Locale }) {
  const p = getServerPagesCopy(locale).pricing;
  const homePath = localizePath('/', locale);
  const pricingPath = localizePath('/pricing', locale);
  const homeUrl = homePath === '/' ? 'https://wireseal.dev/' : `https://wireseal.dev${homePath}`;
  const pricingUrl = `https://wireseal.dev${pricingPath}`;

  const jsonLd = JSON.stringify({
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: 'Wireseal', item: homeUrl },
          { '@type': 'ListItem', position: 2, name: p.h1, item: pricingUrl },
        ],
      },
      {
        '@type': 'SoftwareApplication',
        name: 'Wireseal Free AI API Gateway',
        inLanguage: locale,
        applicationCategory: 'DeveloperApplication',
        operatingSystem: 'Web, Linux, macOS, Windows',
        url: pricingUrl,
        isAccessibleForFree: true,
        offers: {
          '@type': 'Offer',
          price: '0',
          priceCurrency: 'USD',
          availability: 'https://schema.org/InStock',
        },
      },
    ],
  }).replace(/</g, '\\u003c');

  return (
    <div className="mx-auto w-full max-w-4xl space-y-6 px-5 py-8 pb-16 sm:px-8">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLd }} />

      <header className="space-y-2 border-b border-border pb-5">
        <h1 className="text-2xl font-semibold tracking-[-0.025em] text-foreground sm:text-[28px]">
          {p.h1}
        </h1>
        <p className="max-w-[68ch] text-xs leading-relaxed text-muted-foreground sm:text-sm">
          {p.subtitleBeforePrice}
          <strong className="text-foreground">{p.subtitlePrice}</strong>
          {p.subtitleMiddle}
          <strong className="text-verified">{p.subtitleMarkup}</strong>
          {p.subtitleAfterMarkup}
        </p>
        <div className="flex flex-wrap items-center gap-3 pt-1 text-xs">
          <Link
            href={localizePath('/keys', locale)}
            prefetch={false}
            className="inline-flex min-h-9 items-center rounded-full bg-primary px-4 font-semibold text-primary-foreground transition-opacity hover:opacity-90"
          >
            {p.ctaMintKey}
          </Link>
          <Link
            href={localizePath('/models', locale)}
            prefetch={false}
            className="inline-flex min-h-9 items-center rounded-full border border-border px-4 font-medium text-foreground transition-colors hover:border-border-strong"
          >
            {p.ctaBrowseModels}
          </Link>
        </div>
      </header>

      <section className="grid gap-4 sm:grid-cols-2" aria-label="Wireseal plans">
        <article className="space-y-3 rounded-xl border border-border bg-surface p-5">
          <div className="flex items-baseline justify-between gap-2">
            <h2 className="text-base font-semibold text-foreground">{p.hostedTitle}</h2>
            <span dir="ltr" className="font-mono text-sm font-semibold text-verified">
              {p.hostedPrice}
            </span>
          </div>
          <p className="text-xs leading-relaxed text-secondary-foreground">
            {formatMessage(p.hostedDescBeforeHeader, { maxCreds: MAX_CREDENTIALS_PER_USER })}
            <code dir="ltr" className="font-mono text-foreground">X-Provider-Key</code>
            {p.hostedDescAfterHeader}
          </p>
          <ul className="space-y-1.5 text-xs text-secondary-foreground">
            <li>
              • <strong className="text-foreground">{p.hostedBullet1Strong}</strong>
              {p.hostedBullet1Rest}
            </li>
            <li>
              •{' '}
              {formatMessage(p.hostedBullet2Template, {
                total: TOTAL_MODELS,
                llms: ALL_MODELS.length,
                media: MEDIA_MODELS.length - DECISION_MODELS.length,
                decisions: DECISION_MODELS.length,
                providers: PROVIDER_COUNT,
              })}
            </li>
            <li>
              •{' '}
              {formatMessage(p.hostedBullet3Template, {
                maxKeys: MAX_ACTIVE_KEYS_PER_USER,
                maxPerHour: MAX_KEYS_MINTED_PER_HOUR,
                maxPresets: MAX_USER_ROUTING_PRESETS,
                maxSteps: MAX_COMBO_STEPS,
              })}
            </li>
            <li>
              • {p.hostedBullet4Prefix}
              <code dir="ltr" className="font-mono">:zdr</code>,{' '}
              <code dir="ltr" className="font-mono">:redact</code>,{' '}
              <code dir="ltr" className="font-mono">:online</code>,{' '}
              <code dir="ltr" className="font-mono">:cache</code>
            </li>
          </ul>
        </article>

        <article className="space-y-3 rounded-xl border border-border bg-surface p-5">
          <div className="flex items-baseline justify-between gap-2">
            <h2 className="text-base font-semibold text-foreground">{p.selfHostedTitle}</h2>
            <span dir="ltr" className="font-mono text-sm font-semibold text-foreground">
              AGPL-3.0 / Apache-2.0
            </span>
          </div>
          <p className="text-xs leading-relaxed text-secondary-foreground">{p.selfHostedDesc}</p>
          <ul className="space-y-1.5 text-xs text-secondary-foreground">
            <li>
              • {p.selfHostedBullet1Label}
              <strong dir="ltr" className="text-foreground">AGPL-3.0-only</strong>
            </li>
            <li>
              • {p.selfHostedBullet2Label}
              <strong dir="ltr" className="text-foreground">Apache-2.0</strong>
            </li>
            <li>• {p.selfHostedBullet3}</li>
            <li>
              • {p.selfHostedBullet4Prefix}
              <code dir="ltr" className="font-mono">npx wireseal-verify</code>
            </li>
          </ul>
        </article>
      </section>

      <section className="space-y-3 border-t border-border pt-6">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-sm font-semibold text-foreground">{p.comparisonTitle}</h2>
          <Link
            href="/compare"
            prefetch={false}
            className="text-xs text-muted-foreground underline underline-offset-4 hover:text-foreground"
          >
            {p.comparisonAllLink}
          </Link>
        </div>
        <div
          className="overflow-x-auto rounded-lg border border-border"
          tabIndex={0}
          role="region"
          aria-label={p.comparisonTitle}
        >
          <table className="w-full min-w-[520px] border-collapse text-start text-xs">
            <thead>
              <tr className="border-b border-border bg-surface font-mono text-[10.5px] uppercase tracking-wider text-muted-foreground">
                <th className="px-4 py-2.5 text-start font-medium">{p.colCapability}</th>
                <th className="px-4 py-2.5 text-start font-semibold text-verified">Wireseal</th>
                <th className="px-4 py-2.5 text-start font-medium">OpenRouter</th>
                <th className="px-4 py-2.5 text-start font-medium">LiteLLM</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/70">
              <tr>
                <th scope="row" className="px-4 py-2.5 text-start font-medium text-foreground">
                  {p.rowByokMarkup}
                </th>
                <td className="px-4 py-2.5 font-medium text-verified">{p.rowByokWireseal}</td>
                <td className="px-4 py-2.5 text-muted-foreground">{p.rowByokOpenRouter}</td>
                <td className="px-4 py-2.5 text-muted-foreground">{p.rowByokLiteLlm}</td>
              </tr>
              <tr>
                <th scope="row" className="px-4 py-2.5 text-start font-medium text-foreground">
                  {p.rowOnline} (<code dir="ltr" className="font-mono">:online</code>)
                </th>
                <td className="px-4 py-2.5 font-medium text-verified">{p.rowOnlineWireseal}</td>
                <td className="px-4 py-2.5 text-muted-foreground">{p.rowOnlineOpenRouter}</td>
                <td className="px-4 py-2.5 text-muted-foreground">{p.rowOnlineLiteLlm}</td>
              </tr>
              <tr>
                <th scope="row" className="px-4 py-2.5 text-start font-medium text-foreground">
                  {p.rowProviders}
                </th>
                <td className="px-4 py-2.5 font-medium text-verified">
                  {formatMessage(p.rowProvidersWiresealTemplate, { providers: PROVIDER_COUNT })}
                </td>
                <td className="px-4 py-2.5 text-muted-foreground">{p.rowProvidersOpenRouter}</td>
                <td className="px-4 py-2.5 text-muted-foreground">{p.rowProvidersLiteLlm}</td>
              </tr>
              <tr>
                <th scope="row" className="px-4 py-2.5 text-start font-medium text-foreground">
                  {p.rowProof}
                </th>
                <td className="px-4 py-2.5 font-medium text-verified">{p.rowProofWireseal}</td>
                <td className="px-4 py-2.5 text-muted-foreground">{p.rowProofNone}</td>
                <td className="px-4 py-2.5 text-muted-foreground">{p.rowProofNone}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      <section className="space-y-2 border-t border-border pt-6 text-xs text-secondary-foreground">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-sm font-semibold text-foreground">{p.policyTitle}</h2>
          <a
            dir="ltr"
            href="/pricing.md"
            className="font-mono text-[11px] text-muted-foreground hover:text-foreground hover:underline"
          >
            /pricing.md →
          </a>
        </div>
        <p className="max-w-[68ch] leading-relaxed">
          {p.policyBodyBeforeTerms}
          <Link href="/terms" prefetch={false} className="text-foreground underline underline-offset-4">
            {p.policyTerms}
          </Link>
          {p.policyAnd}
          <Link href="/privacy" prefetch={false} className="text-foreground underline underline-offset-4">
            {p.policyPrivacy}
          </Link>
          {p.policyAfterPrivacy}
        </p>
      </section>

      <section
        id="support"
        className="space-y-2 border-t border-border pt-6 text-xs text-secondary-foreground"
      >
        <h2 className="text-sm font-semibold text-foreground">{p.supportTitle}</h2>
        <p className="max-w-[68ch] leading-relaxed">
          {p.supportLicenseBeforeCode}
          <code dir="ltr" className="font-mono text-foreground">AGPL-3.0-only</code>
          {p.supportLicenseAfterCode}
          <a
            dir="ltr"
            href="mailto:support@wireseal.dev"
            className="text-foreground underline underline-offset-4"
          >
            support@wireseal.dev
          </a>
          .
        </p>
        <p className="max-w-[68ch] leading-relaxed">
          {p.supportCryptoPrefix}
          <code dir="ltr" className="font-mono text-foreground">0xarshia.eth</code>{' '}
          <span dir="ltr" className="font-mono text-[11px] text-muted-foreground break-all">
            (0xcd0b67a61e5e8f4616c19e421e929813b6d947df)
          </span>
        </p>
      </section>
    </div>
  );
}
