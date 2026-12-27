// SPDX-License-Identifier: AGPL-3.0-only
import Link from 'next/link';
import { localizePath } from '@/lib/i18n/routing';
import { getServerPagesCopy } from '@/lib/i18n/pages';
import type { Locale } from '@/lib/i18n/types';

const SANDBOX_TEST_TOKEN = 'wsl_test_sandbox';

export function SandboxPageContent({ locale = 'en' }: { readonly locale?: Locale }) {
  const s = getServerPagesCopy(locale).sandbox;
  const homePath = localizePath('/', locale);
  const sandboxPath = localizePath('/sandbox', locale);
  const homeUrl = homePath === '/' ? 'https://wireseal.dev/' : `https://wireseal.dev${homePath}`;
  const sandboxUrl = `https://wireseal.dev${sandboxPath}`;

  const breadcrumbJsonLd = JSON.stringify({
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'Wireseal', item: homeUrl },
      { '@type': 'ListItem', position: 2, name: s.h1, item: sandboxUrl },
    ],
  }).replace(/</g, '\\u003c');

  const endpoints = [
    {
      protocol: s.protoOpenAi,
      url: 'POST https://sandbox.wireseal.dev/v1/chat/completions',
      auth: 'Bearer wsl_test_sandbox',
    },
    {
      protocol: s.protoAnthropic,
      url: 'POST https://sandbox.wireseal.dev/v1/messages',
      auth: 'x-api-key: wsl_test_sandbox',
    },
    {
      protocol: s.protoResponses,
      url: 'POST https://sandbox.wireseal.dev/v1/responses',
      auth: 'Bearer wsl_test_sandbox',
    },
    {
      protocol: s.protoCatalog,
      url: 'GET https://sandbox.wireseal.dev/v1/models',
      auth: s.authNone,
    },
  ] as const;

  return (
    <div className="mx-auto w-full max-w-[1360px] space-y-9 px-5 py-6 pb-16 sm:px-8 lg:px-10">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: breadcrumbJsonLd }} />

      <header className="space-y-1.5 border-b border-border pb-5">
        <h1 className="text-2xl font-semibold tracking-[-0.025em] text-foreground sm:text-[28px]">
          {s.h1}
        </h1>
        <p className="max-w-2xl text-xs text-muted-foreground sm:text-sm">
          {s.subtitleBeforeUrl}
          <code dir="ltr" className="font-mono text-foreground">https://sandbox.wireseal.dev</code>
          {s.subtitleAfterUrl}
        </p>
      </header>

      <section className="space-y-3">
        <h2 className="text-sm font-semibold text-foreground">{s.endpointsHeading}</h2>
        <div
          role="region"
          aria-label={s.endpointsHeading}
          className="divide-y divide-border/70 border-y border-border sm:hidden"
        >
          {endpoints.map((row) => (
            <div key={row.url} className="space-y-1 py-3 text-xs">
              <div className="font-medium text-foreground">{row.protocol}</div>
              <div dir="ltr" className="break-all font-mono text-[11px] text-verified">
                {row.url}
              </div>
              <div dir="ltr" className="font-mono text-[10.5px] text-muted-foreground">
                {row.auth}
              </div>
            </div>
          ))}
        </div>
        <div
          tabIndex={0}
          role="region"
          aria-label={s.endpointsHeading}
          className="hidden overflow-x-auto border-y border-border sm:block"
        >
          <table className="w-full min-w-[620px] border-collapse text-start text-xs">
            <thead>
              <tr className="border-b border-border text-[11px] text-muted-foreground">
                <th className="py-2.5 pe-4 font-medium">{s.colProtocol}</th>
                <th className="px-4 py-2.5 font-medium">{s.colUrl}</th>
                <th className="py-2.5 ps-4 font-medium">{s.colTestKey}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/70 font-mono text-[11.5px]">
              {endpoints.map((row) => (
                <tr key={row.url}>
                  <td className="py-2.5 pe-4 font-sans text-foreground">{row.protocol}</td>
                  <td dir="ltr" className="px-4 py-2.5 text-verified">
                    {row.url}
                  </td>
                  <td dir="ltr" className="py-2.5 ps-4 text-muted-foreground">
                    {row.auth}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="space-y-4">
        <div className="space-y-1">
          <h2 className="text-sm font-semibold text-foreground">{s.quickTestHeading}</h2>
          <p className="text-xs text-muted-foreground">{s.quickTestBodyTemplate}</p>
        </div>

        <div className="grid max-w-3xl grid-cols-1 gap-4">
          <div className="overflow-hidden rounded-xl border border-border bg-inset">
            <div className="border-b border-border bg-surface px-3.5 py-2 font-mono text-[11px] font-medium text-foreground">
              {s.curlHeader}
            </div>
            <pre
              dir="ltr"
              tabIndex={0}
              aria-label={s.curlHeader}
              className="overflow-x-auto p-3.5 font-mono text-[11px] leading-relaxed text-foreground"
            >
{`curl -i https://sandbox.wireseal.dev/v1/chat/completions \\
  -H "Authorization: Bearer ${SANDBOX_TEST_TOKEN}" \\
  -H "Content-Type: application/json" \\
  -d '{
    "model": "wireseal/sandbox-echo:zdr:redact",
    "messages": [{"role": "user", "content": "Verify sandbox receipt"}]
  }'`}
            </pre>
          </div>
        </div>
      </section>

      <nav aria-label="Next steps" className="flex flex-wrap items-center gap-4 border-t border-border pt-5 text-xs text-secondary-foreground">
        <Link href="/developers" className="hover:text-verified">
          {s.navDevelopers}
        </Link>
        <Link href={localizePath('/keys', locale)} className="hover:text-verified">
          {s.navMintKey}
        </Link>
        <Link href={localizePath('/verify', locale)} className="hover:text-verified">
          {s.navVerify}
        </Link>
        <a dir="ltr" href="/openapi.json" className="font-mono hover:text-verified">
          /openapi.json
        </a>
      </nav>
    </div>
  );
}
