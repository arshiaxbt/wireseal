// SPDX-License-Identifier: AGPL-3.0-only
import type { Metadata } from 'next';
import Link from 'next/link';
import { ALL_MODELS, PROVIDER_LIST } from '@wireseal/shared/models';
import { DECISION_MODELS, MEDIA_MODELS } from '@wireseal/shared/media-models';

const TOTAL_MODELS = ALL_MODELS.length + MEDIA_MODELS.length;
const PROVIDER_COUNT = PROVIDER_LIST.length;

const DEV_TITLE = 'Wireseal API & Developer Portal — OpenAI & MCP';
const DEV_DESCRIPTION = `Wireseal API docs: OpenAI, Anthropic (/v1/messages), Responses & MCP gateway across ${TOTAL_MODELS} free models with OpenAPI 3.1, rate limits & SDKs.`;

const BREADCRUMB_JSON_LD = JSON.stringify({
  '@context': 'https://schema.org',
  '@type': 'BreadcrumbList',
  itemListElement: [
    { '@type': 'ListItem', position: 1, name: 'Home', item: 'https://wireseal.dev/' },
    {
      '@type': 'ListItem',
      position: 2,
      name: 'Developers',
      item: 'https://wireseal.dev/developers',
    },
  ],
}).replace(/</g, '\\u003c');

export const metadata: Metadata = {
  title: { absolute: `${DEV_TITLE} · Wireseal` },
  description: DEV_DESCRIPTION,
  alternates: { canonical: '/developers' },
  openGraph: {
    type: 'website',
    url: '/developers',
    siteName: 'Wireseal',
    title: `${DEV_TITLE} · Wireseal`,
    description: DEV_DESCRIPTION,
    images: [{ url: '/og-image.png', width: 1200, height: 630, alt: 'Wireseal API Developer Portal' }],
  },
  twitter: {
    card: 'summary_large_image',
    site: '@Wireseal',
    creator: '@Wireseal',
    title: `${DEV_TITLE} · Wireseal`,
    description: DEV_DESCRIPTION,
    images: ['/og-image.png'],
  },
};

export default function DevelopersPage() {
  return (
    <div className="mx-auto w-full max-w-[1360px] space-y-9 px-5 py-6 pb-16 sm:px-8 lg:px-10">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: BREADCRUMB_JSON_LD }}
      />

      <header className="space-y-1.5 border-b border-border pb-5">
        <h1 className="text-2xl font-semibold tracking-[-0.025em] text-foreground sm:text-[28px]">
          API &amp; Developer Portal
        </h1>
        <p className="max-w-2xl text-xs text-muted-foreground sm:text-sm">
          OpenAI, Anthropic (<code className="font-mono text-foreground">/v1/messages</code>), Responses, Decisions, and MCP endpoints across {PROVIDER_COUNT} zero-card providers ({TOTAL_MODELS} models).
        </p>
      </header>

      {/* Hairline Quick-Nav Strip (zero boxed 4-card grid) */}
      <nav aria-label="Developer shortcuts" className="grid grid-cols-2 divide-y divide-border border-b border-border pb-6 sm:grid-cols-4 sm:divide-x sm:divide-y-0">
        <Link href="/keys" className="group py-2 pe-4">
          <p className="text-sm font-semibold text-foreground group-hover:text-verified">API Keys &amp; BYOK →</p>
          <p className="mt-0.5 text-xs text-muted-foreground">Scoped keys, 1-Click OAuth &amp; usage</p>
        </Link>
        <Link href="/connect" className="group py-2 sm:px-4">
          <p className="text-sm font-semibold text-foreground group-hover:text-verified">SDKs, IDEs &amp; MCP →</p>
          <p className="mt-0.5 text-xs text-muted-foreground">Claude Code, Cursor, TS &amp; Python</p>
        </Link>
        <Link href="/playground" className="group py-2 pe-4 sm:px-4">
          <p className="text-sm font-semibold text-foreground group-hover:text-verified">Live Arena →</p>
          <p className="mt-0.5 text-xs text-muted-foreground">Stream 2–3 models side by side</p>
        </Link>
        <a href="/openapi.json" className="group py-2 sm:ps-4">
          <p className="font-mono text-sm font-semibold text-foreground group-hover:text-verified">openapi.json →</p>
          <p className="mt-0.5 text-xs text-muted-foreground">OpenAPI 3.1 typed schemas</p>
        </a>
      </nav>

      {/* Base URLs & Auth */}
      <section className="space-y-3">
        <h2 className="text-sm font-semibold text-foreground">Endpoints &amp; Auth</h2>
        <div className="overflow-x-auto border-y border-border">
          <table className="w-full min-w-[620px] border-collapse text-left text-xs">
            <thead>
              <tr className="border-b border-border text-[11px] text-muted-foreground">
                <th className="py-2.5 pe-4 font-medium">Surface</th>
                <th className="px-4 py-2.5 font-medium">Endpoint</th>
                <th className="py-2.5 ps-4 font-medium">Auth Header</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border/70 font-mono text-[11.5px]">
              <tr>
                <td className="py-2.5 pe-4 font-sans text-foreground">OpenAI Chat / Responses</td>
                <td className="px-4 py-2.5 text-verified">https://api.wireseal.dev/v1</td>
                <td className="py-2.5 ps-4 text-muted-foreground">Authorization: Bearer wsl_live_...</td>
              </tr>
              <tr>
                <td className="py-2.5 pe-4 font-sans text-foreground">Anthropic Messages</td>
                <td className="px-4 py-2.5 text-verified">https://api.wireseal.dev/v1/messages</td>
                <td className="py-2.5 ps-4 text-muted-foreground">x-api-key: wsl_live_...</td>
              </tr>
              <tr>
                <td className="py-2.5 pe-4 font-sans text-foreground">Streamable HTTP MCP</td>
                <td className="px-4 py-2.5 text-verified">https://api.wireseal.dev/mcp</td>
                <td className="py-2.5 ps-4 text-muted-foreground">OAuth 2.1 PKCE / Bearer</td>
              </tr>
              <tr>
                <td className="py-2.5 pe-4 font-sans text-foreground">Calibrated Decisions ({DECISION_MODELS.length})</td>
                <td className="px-4 py-2.5 text-verified">https://api.wireseal.dev/v1/decisions</td>
                <td className="py-2.5 ps-4 text-muted-foreground">Authorization: Bearer wsl_live_...</td>
              </tr>
              <tr>
                <td className="py-2.5 pe-4 font-sans text-foreground">Public Catalog &amp; JWKS</td>
                <td className="px-4 py-2.5 text-verified">https://api.wireseal.dev/v1/models</td>
                <td className="py-2.5 ps-4 text-muted-foreground">None (public)</td>
              </tr>
            </tbody>
          </table>
        </div>
      </section>

      {/* First Verified Request */}
      <section className="space-y-2.5">
        <h2 className="text-sm font-semibold text-foreground">First Verified Request</h2>
        <pre className="overflow-x-auto rounded-xl border border-border bg-inset p-4 font-mono text-[11.5px] leading-relaxed text-foreground">
{`curl https://api.wireseal.dev/v1/chat/completions \\
  -H "Authorization: Bearer wsl_live_YOUR_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{
    "model": "wireseal/never-stop:redact:compact",
    "messages": [{"role": "user", "content": "Hello"}]
  }'`}
        </pre>
      </section>

      {/* Rate Limits & Versioning */}
      <section className="grid gap-6 border-y border-border py-5 text-xs md:grid-cols-2">
        <div className="space-y-1.5">
          <h2 className="text-sm font-semibold text-foreground">Rate Limits &amp; Scopes</h2>
          <p className="leading-relaxed text-secondary-foreground">
            Standard <code className="font-mono text-foreground">RateLimit-*</code> and{' '}
            <code className="font-mono text-foreground">Retry-After</code> headers on every call. Scoped keys enforce expiry, 1–120 RPM limits, and named scopes (<code className="font-mono text-foreground">models:read</code>, <code className="font-mono text-foreground">inference:write</code>, <code className="font-mono text-foreground">receipts:read</code>, <code className="font-mono text-foreground">mcp:inference</code>).
          </p>
        </div>
        <div className="space-y-1.5">
          <h2 className="text-sm font-semibold text-foreground">RFC 8594 Versioning</h2>
          <p className="leading-relaxed text-secondary-foreground">
            Public Gateway routes are versioned under <code className="font-mono text-foreground">/v1/</code>. Breaking changes always emit{' '}
            <code className="font-mono text-foreground">Deprecation</code> and{' '}
            <code className="font-mono text-foreground">Sunset</code> headers at least 90 days before removal.
          </p>
        </div>
      </section>

      {/* Machine-Readable Specs */}
      <section className="space-y-2.5">
        <h2 className="text-sm font-semibold text-foreground">Machine-Readable Specs</h2>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 font-mono text-xs text-secondary-foreground">
          <a href="/openapi.json" className="hover:text-verified">/openapi.json</a>
          <a href="/server.json" className="hover:text-verified">/server.json</a>
          <a href="/llms.txt" className="hover:text-verified">/llms.txt</a>
          <a href="/llms-full.txt" className="hover:text-verified">/llms-full.txt</a>
          <a href="/pricing.md" className="hover:text-verified">/pricing.md</a>
          <a href="/SKILL.md" className="hover:text-verified">/SKILL.md</a>
          <a href="/.well-known/ai-catalog.json" className="hover:text-verified">/.well-known/ai-catalog.json</a>
          <a href="/.well-known/agent-card.json" className="hover:text-verified">/.well-known/agent-card.json</a>
          <a href="https://glama.ai/mcp/connectors/dev.wireseal/gateway" target="_blank" rel="noopener noreferrer" className="hover:text-verified">
            Glama MCP ↗
          </a>
        </div>
      </section>
    </div>
  );
}
