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
    <div className="mx-auto w-full max-w-4xl space-y-6 p-5 sm:p-8">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: BREADCRUMB_JSON_LD }}
      />

      <header className="space-y-2">
        <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-verified">
          Wireseal V5.0 · Developer Portal
        </p>
        <h1 className="text-2xl font-semibold tracking-tight text-foreground sm:text-3xl">
          Wireseal API &amp; Developer Portal
        </h1>
        <p className="max-w-[70ch] text-xs leading-relaxed text-secondary-foreground sm:text-sm">
          Drop-in OpenAI, Anthropic (<code className="font-mono text-foreground">/v1/messages</code>),
          Responses, Calibrated Decision (<code className="font-mono text-foreground">/v1/decisions</code>),
          and Streamable HTTP MCP gateway unifying {PROVIDER_COUNT} recurring $0.00 zero-card providers
          and {TOTAL_MODELS} verified 2026 models with 0% BYOK markup and Ed25519 receipts.
        </p>
      </header>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Link
          href="/keys"
          className="rounded-xl border border-border bg-surface p-4 transition-colors hover:border-verified/50"
        >
          <p className="font-mono text-[10.5px] uppercase tracking-wider text-verified">Self-Serve</p>
          <p className="mt-1 text-sm font-medium text-foreground">API Keys &amp; BYOK</p>
          <p className="mt-1 text-xs text-muted-foreground">
            Mint Scoped Virtual Keys, 1-Click OAuth &amp; 30d usage.
          </p>
        </Link>
        <Link
          href="/connect"
          className="rounded-xl border border-border bg-surface p-4 transition-colors hover:border-verified/50"
        >
          <p className="font-mono text-[10.5px] uppercase tracking-wider text-verified">Quickstart</p>
          <p className="mt-1 text-sm font-medium text-foreground">SDKs, IDEs &amp; MCP</p>
          <p className="mt-1 text-xs text-muted-foreground">
            Claude Code, Cursor, Cline, @wireseal/sdk &amp; Python.
          </p>
        </Link>
        <Link
          href="/playground"
          className="rounded-xl border border-border bg-surface p-4 transition-colors hover:border-verified/50"
        >
          <p className="font-mono text-[10.5px] uppercase tracking-wider text-verified">Sandbox</p>
          <p className="mt-1 text-sm font-medium text-foreground">Live Model Arena</p>
          <p className="mt-1 text-xs text-muted-foreground">
            Stream 2–3 models side by side with signed receipts.
          </p>
        </Link>
        <a
          href="/openapi.json"
          className="rounded-xl border border-border bg-surface p-4 transition-colors hover:border-verified/50"
        >
          <p className="font-mono text-[10.5px] uppercase tracking-wider text-verified">OpenAPI 3.1</p>
          <p className="mt-1 text-sm font-medium text-foreground">openapi.json</p>
          <p className="mt-1 text-xs text-muted-foreground">
            Typed schemas, operationIds, OAuth scopes &amp; errors.
          </p>
        </a>
      </div>

      <article className="divide-y divide-border rounded-2xl border border-border bg-surface backdrop-blur-xl">
        <section className="space-y-3 p-5">
          <h2 className="text-sm font-semibold text-foreground">1. Base URLs &amp; Authentication</h2>
          <div className="overflow-x-auto rounded-xl border border-border/70">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-border/70 bg-surface-solid font-mono text-[10.5px] uppercase tracking-wider text-muted-foreground">
                  <th className="px-3.5 py-2">Surface</th>
                  <th className="px-3.5 py-2">Endpoint</th>
                  <th className="px-3.5 py-2">Auth Header</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/60 font-mono text-[11.5px]">
                <tr>
                  <td className="px-3.5 py-2 font-sans text-foreground">OpenAI Chat / Responses</td>
                  <td className="px-3.5 py-2 text-verified">https://api.wireseal.dev/v1</td>
                  <td className="px-3.5 py-2 text-muted-foreground">Authorization: Bearer wsl_live_...</td>
                </tr>
                <tr>
                  <td className="px-3.5 py-2 font-sans text-foreground">Anthropic Messages</td>
                  <td className="px-3.5 py-2 text-verified">https://api.wireseal.dev/v1/messages</td>
                  <td className="px-3.5 py-2 text-muted-foreground">x-api-key: wsl_live_...</td>
                </tr>
                <tr>
                  <td className="px-3.5 py-2 font-sans text-foreground">Streamable HTTP MCP</td>
                  <td className="px-3.5 py-2 text-verified">https://api.wireseal.dev/mcp</td>
                  <td className="px-3.5 py-2 text-muted-foreground">OAuth 2.1 PKCE / Bearer</td>
                </tr>
                <tr>
                  <td className="px-3.5 py-2 font-sans text-foreground">Calibrated Decisions ({DECISION_MODELS.length})</td>
                  <td className="px-3.5 py-2 text-verified">https://api.wireseal.dev/v1/decisions</td>
                  <td className="px-3.5 py-2 text-muted-foreground">Authorization: Bearer wsl_live_...</td>
                </tr>
                <tr>
                  <td className="px-3.5 py-2 font-sans text-foreground">Public Catalog &amp; JWKS</td>
                  <td className="px-3.5 py-2 text-verified">https://api.wireseal.dev/v1/models</td>
                  <td className="px-3.5 py-2 text-muted-foreground">None (public zero-auth)</td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>

        <section className="space-y-2.5 p-5">
          <h2 className="text-sm font-semibold text-foreground">2. First Verified Request</h2>
          <pre className="overflow-x-auto rounded-xl border border-border/70 bg-surface-solid p-3.5 font-mono text-[11.5px] leading-relaxed text-foreground">
{`curl https://api.wireseal.dev/v1/chat/completions \\
  -H "Authorization: Bearer wsl_live_YOUR_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{
    "model": "wireseal/never-stop:redact:compact",
    "messages": [{"role": "user", "content": "Explain RFC 6962 Merkle proofs in 2 lines."}]
  }'`}
          </pre>
        </section>

        <section className="space-y-2 p-5">
          <h2 className="text-sm font-semibold text-foreground">
            3. Rate Limits, Scoped Keys &amp; RFC 8594 Versioning Policy
          </h2>
          <p className="max-w-[70ch] text-xs leading-relaxed text-secondary-foreground">
            Gateway responses emit standard{' '}
            <code className="font-mono text-foreground">RateLimit-Policy</code>,{' '}
            <code className="font-mono text-foreground">RateLimit-Limit</code>,{' '}
            <code className="font-mono text-foreground">RateLimit-Remaining</code>, and{' '}
            <code className="font-mono text-foreground">RateLimit-Reset</code> headers (plus{' '}
            <code className="font-mono text-foreground">Retry-After</code> on HTTP 429) so SDKs
            and autonomous agents can self-throttle cleanly. Scoped Virtual Keys enforce per-key
            expiry, 1–120 RPM limits, and named scopes (
            <code className="font-mono text-foreground">models:read</code>,{' '}
            <code className="font-mono text-foreground">inference:write</code>,{' '}
            <code className="font-mono text-foreground">receipts:read</code>,{' '}
            <code className="font-mono text-foreground">keys:manage</code>,{' '}
            <code className="font-mono text-foreground">mcp:read</code>, and{' '}
            <code className="font-mono text-foreground">mcp:inference</code>).
          </p>
          <p className="max-w-[70ch] text-xs leading-relaxed text-secondary-foreground">
            <strong>Versioning &amp; Sunset Guarantee:</strong> All public Gateway REST routes are
            URL-versioned under <code className="font-mono text-foreground">/v1/</code> (while web
            portal session endpoints live under <code className="font-mono text-foreground">/api/</code>
            {' '}and Streamable HTTP MCP lives at <code className="font-mono text-foreground">/mcp</code>).
            Breaking changes or endpoint retirements always emit RFC 8594{' '}
            <code className="font-mono text-foreground">Deprecation</code> and{' '}
            <code className="font-mono text-foreground">Sunset</code> HTTP headers at least{' '}
            <strong>90 calendar days</strong> before removal.
          </p>
        </section>

        <section className="space-y-2.5 p-5">
          <h2 className="text-sm font-semibold text-foreground">
            4. Machine-Readable Specs &amp; Official SDKs
          </h2>
          <div className="flex flex-wrap gap-2 text-xs">
            <a href="/openapi.json" className="rounded-lg border border-border bg-surface-solid px-3 py-1.5 font-mono text-foreground hover:border-verified/50">
              /openapi.json
            </a>
            <a href="/server.json" className="rounded-lg border border-border bg-surface-solid px-3 py-1.5 font-mono text-foreground hover:border-verified/50">
              /server.json
            </a>
            <a href="/llms.txt" className="rounded-lg border border-border bg-surface-solid px-3 py-1.5 font-mono text-foreground hover:border-verified/50">
              /llms.txt
            </a>
            <a href="/llms-full.txt" className="rounded-lg border border-border bg-surface-solid px-3 py-1.5 font-mono text-foreground hover:border-verified/50">
              /llms-full.txt
            </a>
            <a href="/pricing.md" className="rounded-lg border border-border bg-surface-solid px-3 py-1.5 font-mono text-foreground hover:border-verified/50">
              /pricing.md
            </a>
            <a href="/SKILL.md" className="rounded-lg border border-border bg-surface-solid px-3 py-1.5 font-mono text-foreground hover:border-verified/50">
              /SKILL.md
            </a>
            <a href="/.well-known/ai-catalog.json" className="rounded-lg border border-border bg-surface-solid px-3 py-1.5 font-mono text-foreground hover:border-verified/50">
              /.well-known/ai-catalog.json
            </a>
            <a href="/.well-known/search?q=claude+code" className="rounded-lg border border-border bg-surface-solid px-3 py-1.5 font-mono text-foreground hover:border-verified/50">
              /.well-known/search
            </a>
            <a href="/.well-known/agent-card.json" className="rounded-lg border border-border bg-surface-solid px-3 py-1.5 font-mono text-foreground hover:border-verified/50">
              /.well-known/agent-card.json
            </a>
            <a
              href="https://glama.ai/mcp/connectors/dev.wireseal/gateway"
              target="_blank"
              rel="noopener noreferrer"
              className="rounded-lg border border-border bg-surface-solid px-3 py-1.5 font-mono text-foreground hover:border-verified/50"
            >
              Glama MCP Connector ↗
            </a>
          </div>
          <p className="text-xs text-muted-foreground">
            All public HTML pages also support Markdown content negotiation via{' '}
            <code className="font-mono text-foreground">Accept: text/markdown</code>. Explore{' '}
            <Link href="/compare" className="text-foreground underline underline-offset-4">
              gateway comparisons
            </Link>
            ,{' '}
            <Link
              href="/guides/free-claude-code-api"
              className="text-foreground underline underline-offset-4"
            >
              Claude Code free API setup
            </Link>
            ,{' '}
            <Link href="/about" className="text-foreground underline underline-offset-4">
              about Wireseal
            </Link>
            , or{' '}
            <Link href="/contact" className="text-foreground underline underline-offset-4">
              direct support
            </Link>
            .
          </p>
        </section>
      </article>
    </div>
  );
}
