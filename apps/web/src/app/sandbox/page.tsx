// SPDX-License-Identifier: AGPL-3.0-only
import type { Metadata } from 'next';
import Link from 'next/link';
import { OG_IMAGE_URL } from '@/lib/seo-constants';

const SANDBOX_TITLE = 'Wireseal Sandbox — Zero-Spend Test Environment';
const SANDBOX_DESCRIPTION =
  'Test OpenAI, Anthropic (/v1/messages), Responses, SSE streaming, :redact scrubbing, and Ed25519 receipts deterministically at sandbox.wireseal.dev with zero credentials.';

const BREADCRUMB_JSON_LD = JSON.stringify({
  '@context': 'https://schema.org',
  '@type': 'BreadcrumbList',
  itemListElement: [
    { '@type': 'ListItem', position: 1, name: 'Home', item: 'https://wireseal.dev/' },
    { '@type': 'ListItem', position: 2, name: 'Developers', item: 'https://wireseal.dev/developers' },
    { '@type': 'ListItem', position: 3, name: 'Sandbox', item: 'https://wireseal.dev/sandbox' },
  ],
}).replace(/</g, '\\u003c');

export const metadata: Metadata = {
  title: { absolute: `${SANDBOX_TITLE} · Wireseal` },
  description: SANDBOX_DESCRIPTION,
  alternates: { canonical: '/sandbox' },
  openGraph: {
    type: 'website',
    url: '/sandbox',
    siteName: 'Wireseal',
    title: `${SANDBOX_TITLE} · Wireseal`,
    description: SANDBOX_DESCRIPTION,
    images: [{ url: OG_IMAGE_URL, width: 1200, height: 630, alt: 'Wireseal Zero-Spend API Sandbox' }],
  },
  twitter: {
    card: 'summary_large_image',
    site: '@Wireseal',
    creator: '@Wireseal',
    title: `${SANDBOX_TITLE} · Wireseal`,
    description: SANDBOX_DESCRIPTION,
    images: [OG_IMAGE_URL],
  },
};

export default function SandboxPage() {
  return (
    <div className="mx-auto w-full max-w-[1360px] space-y-9 px-5 py-6 pb-16 sm:px-8 lg:px-10">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: BREADCRUMB_JSON_LD }}
      />

      <header className="space-y-1.5 border-b border-border pb-5">
        <h1 className="text-2xl font-semibold tracking-[-0.025em] text-foreground sm:text-[28px]">
          Zero-Spend API Sandbox
        </h1>
        <p className="max-w-2xl text-xs text-muted-foreground sm:text-sm">
          Deterministic test environment at{' '}
          <code className="font-mono text-foreground">https://sandbox.wireseal.dev</code>. No API
          key, credit card, or production account state is required or modified.
        </p>
      </header>

      <section className="space-y-3">
        <h2 className="text-sm font-semibold text-foreground">Sandbox Endpoints</h2>
        <div
          role="region"
          aria-label="Wireseal sandbox endpoints"
          className="divide-y divide-border/70 border-y border-border sm:hidden"
        >
          {[
            {
              protocol: 'OpenAI Chat Completions',
              url: 'POST https://sandbox.wireseal.dev/v1/chat/completions',
              auth: 'Bearer wsl_test_sandbox',
            },
            {
              protocol: 'Anthropic Messages',
              url: 'POST https://sandbox.wireseal.dev/v1/messages',
              auth: 'x-api-key: wsl_test_sandbox',
            },
            {
              protocol: 'OpenAI Responses',
              url: 'POST https://sandbox.wireseal.dev/v1/responses',
              auth: 'Bearer wsl_test_sandbox',
            },
            {
              protocol: 'Sandbox Model Catalog',
              url: 'GET https://sandbox.wireseal.dev/v1/models',
              auth: 'None (public)',
            },
          ].map((row) => (
            <div key={row.protocol} className="space-y-1 py-3 text-xs">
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
          aria-label="Wireseal sandbox endpoints table"
          className="hidden overflow-x-auto border-y border-border sm:block"
        >
          <table className="w-full min-w-[620px] border-collapse text-start text-xs">
            <thead>
              <tr className="border-b border-border text-[11px] text-muted-foreground">
                <th className="py-2.5 pe-4 font-medium">Protocol</th>
                <th className="px-4 py-2.5 font-medium">Sandbox URL</th>
                <th className="py-2.5 ps-4 font-medium">Test Key (Optional)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/70 font-mono text-[11.5px]">
              <tr>
                <td className="py-2.5 pe-4 font-sans text-foreground">OpenAI Chat Completions</td>
                <td className="px-4 py-2.5 text-verified">
                  POST https://sandbox.wireseal.dev/v1/chat/completions
                </td>
                <td className="py-2.5 ps-4 text-muted-foreground">Bearer wsl_test_sandbox</td>
              </tr>
              <tr>
                <td className="py-2.5 pe-4 font-sans text-foreground">Anthropic Messages</td>
                <td className="px-4 py-2.5 text-verified">
                  POST https://sandbox.wireseal.dev/v1/messages
                </td>
                <td className="py-2.5 ps-4 text-muted-foreground">x-api-key: wsl_test_sandbox</td>
              </tr>
              <tr>
                <td className="py-2.5 pe-4 font-sans text-foreground">OpenAI Responses</td>
                <td className="px-4 py-2.5 text-verified">
                  POST https://sandbox.wireseal.dev/v1/responses
                </td>
                <td className="py-2.5 ps-4 text-muted-foreground">Bearer wsl_test_sandbox</td>
              </tr>
              <tr>
                <td className="py-2.5 pe-4 font-sans text-foreground">Sandbox Model Catalog</td>
                <td className="px-4 py-2.5 text-verified">
                  GET https://sandbox.wireseal.dev/v1/models
                </td>
                <td className="py-2.5 ps-4 text-muted-foreground">None (public)</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      <section className="space-y-4">
        <div className="space-y-1">
          <h2 className="text-sm font-semibold text-foreground">Quick Test (JSON, SSE &amp; Ed25519 Receipts)</h2>
          <p className="text-xs text-muted-foreground">
            Every sandbox response sets <code className="font-mono text-foreground">X-Wireseal-Sandbox: true</code>,
            executes real <code className="font-mono text-foreground">:redact</code> secret scrubbing,
            and signs a verifiable Ed25519 receipt (<code className="font-mono text-foreground">X-Wireseal-Signature</code>).
          </p>
        </div>

        <div className="grid max-w-3xl grid-cols-1 gap-4">
          <div className="overflow-hidden rounded-xl border border-border bg-inset">
            <div className="border-b border-border bg-surface px-3.5 py-2 font-mono text-[11px] font-medium text-foreground">
              cURL — OpenAI Sandbox Completion
            </div>
            <pre
              tabIndex={0}
              aria-label="Sandbox cURL quickstart"
              className="overflow-x-auto p-3.5 font-mono text-[11px] leading-relaxed text-foreground"
            >
{`curl -i https://sandbox.wireseal.dev/v1/chat/completions \\
  -H "Authorization: Bearer wsl_test_sandbox" \\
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
          ← API &amp; Developer Portal
        </Link>
        <Link href="/keys" className="hover:text-verified">
          Mint Production Key →
        </Link>
        <Link href="/verify" className="hover:text-verified">
          Verify Ed25519 Receipt →
        </Link>
        <a href="/openapi.json" className="font-mono hover:text-verified">
          /openapi.json
        </a>
      </nav>
    </div>
  );
}
