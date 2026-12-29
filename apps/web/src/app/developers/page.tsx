// SPDX-License-Identifier: AGPL-3.0-only
import { MCP_APPS } from '@/lib/mcp-server-card';
import { directoryLayout, pageTitle, pageSubtitle } from '@/lib/page-layout';
import type { Metadata } from 'next';
import Link from 'next/link';
import { MinimalDisclosure } from '@/components/minimal-disclosure';
import { ALL_MODELS, MAX_CREDENTIALS_PER_USER, PROVIDER_LIST } from '@wireseal/shared/models';
import { DECISION_MODELS, MEDIA_MODELS } from '@wireseal/shared/media-models';
import { OG_IMAGE_URL } from '@/lib/seo-constants';
import { CodeSnippetTabs } from '@/components/code-snippet-tabs';

const DEV_TITLE = 'Wireseal API Docs — OpenAI, Anthropic & MCP';
const DEV_DESCRIPTION =
  'Wireseal API docs: OpenAI, Anthropic (/v1/messages), Responses, sandbox & MCP gateway over free zero-card providers with OpenAPI 3.1 & SDKs.';

const DEV_TOTAL_MODELS = ALL_MODELS.length + MEDIA_MODELS.length;
const DEV_PROVIDER_COUNT = PROVIDER_LIST.length;

const DEVELOPERS_JSON_LD = JSON.stringify({
  '@context': 'https://schema.org',
  '@graph': [
    {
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
    },
    {
      '@type': 'FAQPage',
      mainEntity: [
        {
          '@type': 'Question',
          name: 'Which API formats and protocols does Wireseal support?',
          acceptedAnswer: {
            '@type': 'Answer',
            text: `Wireseal provides drop-in OpenAI Chat Completions (/v1/chat/completions), OpenAI Responses (/v1/responses), native Anthropic Messages (/v1/messages for Claude Code), Calibrated Decisions (/v1/decisions across ${DECISION_MODELS.length} models), multimodal endpoints, and Streamable HTTP MCP (/mcp) with OAuth 2.1 PKCE across ${DEV_TOTAL_MODELS} verified models and ${DEV_PROVIDER_COUNT} zero-card providers.`,
          },
        },
        {
          '@type': 'Question',
          name: 'How do I authenticate and test Wireseal without spending money?',
          acceptedAnswer: {
            '@type': 'Answer',
            text: `Call the zero-auth deterministic sandbox at https://sandbox.wireseal.dev (optional Bearer wsl_test_sandbox) or mint a free wsl_live_ scoped virtual key at https://wireseal.dev/keys with zero credit card and 0% BYOK markup. Your AES-256-GCM vault stores up to ${MAX_CREDENTIALS_PER_USER} user-owned free-tier credential slots, or pass X-Provider-Key statelessly per request.`,
          },
        },
        {
          '@type': 'Question',
          name: 'How does cryptographic verification work on Wireseal responses?',
          acceptedAnswer: {
            '@type': 'Answer',
            text: 'Every inference response includes Ed25519 signature headers (X-Wireseal-Signature and X-Wireseal-Receipt-Id). Receipts are persisted to D1 on incidents, 1% sampling, or X-Wireseal-Persist-Receipt: true, and compacted every 15 minutes into an RFC 6962 C2SP Merkle transparency log verifiable offline with wireseal-verify or https://wireseal.dev/verify.',
          },
        },
        {
          '@type': 'Question',
          name: 'How do :zdr, :redact, and :never-stop modifiers behave in the API?',
          acceptedAnswer: {
            '@type': 'Answer',
            text: 'Append :never-stop to automatically fail over across healthy connected pools on HTTP 402/429. Append :zdr for fail-closed Zero Data Retention routing that returns HTTP 422 (zdr_route_unavailable) if no ZDR route exists. Append :redact for reversible in-RAM secret and PII scrubbing before upstream egress.',
          },
        },
      ],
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
    images: [{ url: OG_IMAGE_URL, width: 1200, height: 630, alt: 'Wireseal API Developer Portal' }],
  },
  twitter: {
    card: 'summary_large_image',
    site: '@Wireseal',
    creator: '@Wireseal',
    title: `${DEV_TITLE} · Wireseal`,
    description: DEV_DESCRIPTION,
    images: [OG_IMAGE_URL],
  },
};

const quickstart = [
  {
    id: 'cli',
    label: 'CLI',
    caption: 'Auto-setup coding tools',
    code: `npx @wireseal/cli init`,
  },
  {
    id: 'curl',
    label: 'cURL',
    caption: '-i shows X-Wireseal-* & RateLimit-*',
    code: `curl -i https://api.wireseal.dev/v1/chat/completions \\
  -H "Authorization: Bearer $WIRESEAL_API_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{
    "model": "wireseal/never-stop:redact:compact",
    "messages": [{"role": "user", "content": "Hello"}]
  }'`,
  },
  {
    id: 'ts',
    label: 'TypeScript',
    caption: '@wireseal/sdk',
    code: `import { createWiresealClient } from "@wireseal/sdk";

const client = createWiresealClient({
  apiKey: process.env.WIRESEAL_API_KEY!,
});
const { data, meta } = await client.chat.completions.create({
  model: "wireseal/never-stop:redact:compact",
  messages: [{ role: "user", content: "Hello" }],
});
console.log(data.choices[0]?.message.content, meta.receiptId);`,
  },
  {
    id: 'python',
    label: 'Python',
    caption: 'pip install wireseal',
    code: `import os
from wireseal import Wireseal

client = Wireseal(api_key=os.environ["WIRESEAL_API_KEY"])
res = client.chat_completions(
    model="wireseal/never-stop:redact:compact",
    messages=[{"role": "user", "content": "Hello"}],
)
print(res.data["choices"][0]["message"]["content"], res.meta.receipt_id)`,
  },
];

const discoveryLinks = [
  '/.well-known/ard.json',
  '/.well-known/api-catalog',
  '/.well-known/mcp/server-card.json',
  '/.well-known/ai-catalog.json',
  '/.well-known/agent-card.json',
  '/auth.md',
  '/ask',
  '/server.json',
  '/llms-full.txt',
  '/pricing.md',
  '/SKILL.md',
] as const;

export default function DevelopersPage() {
  return (
    <div className={directoryLayout}>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: DEVELOPERS_JSON_LD }} />

      <header className="space-y-1.5 border-b border-border pb-5">
        <h1 className={pageTitle}>API &amp; Developer Portal</h1>
        <p className={pageSubtitle}>
          OpenAI, Anthropic (
          <code className="font-mono text-foreground">
            <bdi dir="ltr">/v1/messages</bdi>
          </code>
          ), Responses, Decisions, and MCP endpoints across zero-card free providers.
        </p>
      </header>

      {/* Hairline Quick-Nav Strip (crisp 1px seams, zero boxed 4-card grid) */}
      <nav
        aria-label="Developer shortcuts"
        className="grid grid-cols-2 gap-px border-y border-border bg-border lg:grid-cols-5"
      >
        <Link href="/keys" className="group bg-background px-3.5 py-3.5">
          <p className="text-sm font-semibold text-foreground group-hover:text-verified">
            API Keys &amp; BYOK →
          </p>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Scoped keys, 1-Click OAuth &amp; usage
          </p>
        </Link>
        <Link href="/connect" className="group bg-background px-3.5 py-3.5">
          <p className="text-sm font-semibold text-foreground group-hover:text-verified">
            SDKs, IDEs &amp; MCP →
          </p>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Claude Code, Cursor, TS &amp; Python
          </p>
        </Link>
        <Link href="/verify" className="group bg-background px-3.5 py-3.5">
          <p className="text-sm font-semibold text-foreground group-hover:text-verified">
            Verify Receipts →
          </p>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Offline Ed25519 &amp; Merkle proofs
          </p>
        </Link>
        <a href="/openapi.json" className="group bg-background px-3.5 py-3.5">
          <p className="font-mono text-sm font-semibold text-foreground group-hover:text-verified">
            openapi.json →
          </p>
          <p className="mt-0.5 text-xs text-muted-foreground">OpenAPI 3.1 typed schemas</p>
        </a>
        <Link href="/kyoto" className="group col-span-2 bg-background px-3.5 py-3.5 lg:col-span-1">
          <p className="text-sm font-semibold text-foreground group-hover:text-verified">
            The Kyoto Test →
          </p>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Replay UTF-8 tool calls byte by byte
          </p>
        </Link>
      </nav>

      <div className="border-t border-border">
        <MinimalDisclosure title="Endpoints &amp; Auth">
          <Link
            href="/developers/reference"
            className="inline-flex text-xs text-verified hover:underline"
          >
            Interactive API Reference →
          </Link>
          <div
            tabIndex={0}
            role="region"
            aria-label="Wireseal API endpoints and authentication"
            className="overflow-x-auto border-y border-border"
          >
            <table className="w-full min-w-[620px] border-collapse text-start text-xs">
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
                  <td className="px-4 py-2.5 text-verified">
                    <bdi dir="ltr">https://api.wireseal.dev/v1</bdi>
                  </td>
                  <td className="py-2.5 ps-4 text-muted-foreground">
                    <bdi dir="ltr">Authorization: Bearer wsl_live_...</bdi>
                  </td>
                </tr>
                <tr>
                  <td className="py-2.5 pe-4 font-sans text-foreground">Anthropic Messages</td>
                  <td className="px-4 py-2.5 text-verified">
                    <bdi dir="ltr">https://api.wireseal.dev/v1/messages</bdi>
                  </td>
                  <td className="py-2.5 ps-4 text-muted-foreground">
                    <bdi dir="ltr">x-api-key: wsl_live_...</bdi>
                  </td>
                </tr>
                <tr>
                  <td className="py-2.5 pe-4 font-sans text-foreground">Streamable HTTP MCP</td>
                  <td className="px-4 py-2.5 text-verified">
                    <bdi dir="ltr">https://api.wireseal.dev/mcp</bdi>
                  </td>
                  <td className="py-2.5 ps-4 text-muted-foreground">OAuth 2.1 PKCE / Bearer</td>
                </tr>
                <tr>
                  <td className="py-2.5 pe-4 font-sans text-foreground">
                    Calibrated Decisions ({DECISION_MODELS.length})
                  </td>
                  <td className="px-4 py-2.5 text-verified">
                    <bdi dir="ltr">https://api.wireseal.dev/v1/decisions</bdi>
                  </td>
                  <td className="py-2.5 ps-4 text-muted-foreground">
                    <bdi dir="ltr">Authorization: Bearer wsl_live_...</bdi>
                  </td>
                </tr>
                <tr>
                  <td className="py-2.5 pe-4 font-sans text-foreground">
                    <Link
                      href="/sandbox"
                      className="underline-offset-4 hover:text-verified hover:underline"
                    >
                      Zero-Spend Sandbox
                    </Link>
                  </td>
                  <td className="px-4 py-2.5 text-verified">
                    <bdi dir="ltr">https://sandbox.wireseal.dev/v1</bdi>
                  </td>
                  <td className="py-2.5 ps-4 text-muted-foreground">
                    None / Bearer wsl_test_sandbox
                  </td>
                </tr>
                <tr>
                  <td className="py-2.5 pe-4 font-sans text-foreground">
                    Public Catalog &amp; JWKS
                  </td>
                  <td className="px-4 py-2.5 text-verified">
                    <bdi dir="ltr">https://api.wireseal.dev/v1/models</bdi>
                  </td>
                  <td className="py-2.5 ps-4 text-muted-foreground">None (public)</td>
                </tr>
              </tbody>
            </table>
          </div>
        </MinimalDisclosure>
        <MinimalDisclosure title="MCP Apps" meta={MCP_APPS.specification}>
          <p>
            On <code>/mcp</code> and zero-auth <code>/docs/mcp</code>, call{' '}
            <code>{MCP_APPS.preflight}</code> to check whether a request can run before inference.
            Chat hosts supporting <code>{MCP_APPS.extension}</code> can display these interactive
            widgets.
          </p>
          <ul className="space-y-1.5 font-mono text-foreground">
            {MCP_APPS.resources.map((uri) => (
              <li key={uri}>{uri}</li>
            ))}
          </ul>
        </MinimalDisclosure>
        <MinimalDisclosure title="Quickstart &amp; Header Inspection">
          <Link href="/guides" className="inline-flex text-xs text-verified hover:underline">
            IDE &amp; CLI Setup Guides →
          </Link>
          <CodeSnippetTabs ariaLabel="API quickstart examples" tabs={quickstart} />
          <noscript>
            {quickstart.slice(1).map((sample) => (
              <div key={sample.id}>
                <h3 className="mt-4 font-medium">
                  {sample.label} · {sample.caption}
                </h3>
                <pre className="overflow-x-auto py-2">
                  <bdi dir="ltr">{sample.code}</bdi>
                </pre>
              </div>
            ))}
          </noscript>
        </MinimalDisclosure>
        <MinimalDisclosure title="Multimodal samples: OCR &amp; Whisper STT">
          <div className="space-y-4">
            <p className="text-xs text-muted-foreground">
              Test{' '}
              <code className="font-mono text-foreground">
                <bdi dir="ltr">/v1/ocr</bdi>
              </code>{' '}
              and{' '}
              <code className="font-mono text-foreground">
                <bdi dir="ltr">/v1/audio/transcriptions</bdi>
              </code>{' '}
              with hosted sample assets (
              <a
                href="/samples/invoice-sample.png"
                className="font-mono text-foreground underline underline-offset-4"
              >
                /samples/invoice-sample.png
              </a>{' '}
              and{' '}
              <a
                href="/samples/speech-sample.wav"
                className="font-mono text-foreground underline underline-offset-4"
              >
                /samples/speech-sample.wav
              </a>
              ).
            </p>

            <div className="grid grid-cols-1 gap-4">
              <div className="overflow-hidden rounded-xl border border-border bg-inset">
                <div className="border-b border-border bg-surface px-3.5 py-2 font-mono text-[11px] font-medium text-foreground">
                  cURL — OCR (/samples/invoice-sample.png)
                </div>
                <pre
                  dir="ltr"
                  tabIndex={0}
                  aria-label="OCR cURL example"
                  className="overflow-x-auto p-3.5 font-mono text-[11px] leading-relaxed text-foreground"
                >
                  <bdi dir="ltr">{`curl -i https://api.wireseal.dev/v1/ocr \\
  -H "Authorization: Bearer wsl_live_YOUR_KEY" \\
  -H "Content-Type: application/json" \\
  -d '{
    "model": "wireseal/ocr:zdr",
    "image_url": "https://wireseal.dev/samples/invoice-sample.png"
  }'`}</bdi>
                </pre>
              </div>

              <div className="overflow-hidden rounded-xl border border-border bg-inset">
                <div className="border-b border-border bg-surface px-3.5 py-2 font-mono text-[11px] font-medium text-foreground">
                  cURL — Whisper STT (/samples/speech-sample.wav)
                </div>
                <pre
                  dir="ltr"
                  tabIndex={0}
                  aria-label="Whisper STT cURL example"
                  className="overflow-x-auto p-3.5 font-mono text-[11px] leading-relaxed text-foreground"
                >
                  <bdi dir="ltr">{`curl -sL https://wireseal.dev/samples/speech-sample.wav -o speech-sample.wav && \\
curl -i https://api.wireseal.dev/v1/audio/transcriptions \\
  -H "Authorization: Bearer wsl_live_YOUR_KEY" \\
  -F "model=openai/whisper-large-v3-turbo:zdr" \\
  -F "file=@speech-sample.wav"`}</bdi>
                </pre>
              </div>
            </div>
          </div>
        </MinimalDisclosure>
        <MinimalDisclosure title="Failover: Never-Stop vs. Custom Chains">
          <p className="leading-relaxed text-secondary-foreground">
            Preview your eligible providers with <code>GET /v1/route/explain?model=wireseal/never-stop:fast</code>.
            Use your chat credentials. You can also POST a model and optional messages to{' '}
            <code>/v1/route/explain</code> without running inference. On chat requests, <code>:fast</code>{' '}
            can start a second route while the first is still waiting for a response. Both attempts
            may consume upstream quota. Wireseal cancels the slower request and signs the winning route.
          </p>
          <p className="leading-relaxed text-secondary-foreground">
            <code className="font-mono text-foreground">
              <bdi dir="ltr">wireseal/never-stop</bdi>
            </code>{' '}
            is a curated 8-model cross-provider flagship cascade. Appending{' '}
            <code className="font-mono text-foreground">
              <bdi dir="ltr">:never-stop</bdi>
            </code>{' '}
            to any specific model ID builds a 4-model distinct-provider peer chain, while{' '}
            <code className="font-mono text-foreground">
              <bdi dir="ltr">wireseal/combo/&lt;slug&gt;</bdi>
            </code>{' '}
            executes your saved up to 8-step custom chains.
          </p>
        </MinimalDisclosure>
        <MinimalDisclosure title="Rate Limits &amp; Scopes">
          <p className="leading-relaxed text-secondary-foreground">
            Standard{' '}
            <code className="font-mono text-foreground">
              <bdi dir="ltr">RateLimit-*</bdi>
            </code>{' '}
            and{' '}
            <code className="font-mono text-foreground">
              <bdi dir="ltr">Retry-After</bdi>
            </code>{' '}
            headers on every call. Scoped keys enforce expiry, 1–120 RPM limits, and named scopes (
            <code className="font-mono text-foreground">
              <bdi dir="ltr">models:read</bdi>
            </code>
            ,{' '}
            <code className="font-mono text-foreground">
              <bdi dir="ltr">inference:write</bdi>
            </code>
            ,{' '}
            <code className="font-mono text-foreground">
              <bdi dir="ltr">receipts:read</bdi>
            </code>
            ,{' '}
            <code className="font-mono text-foreground">
              <bdi dir="ltr">mcp:inference</bdi>
            </code>
            ).
          </p>
        </MinimalDisclosure>
        <MinimalDisclosure title="RFC 8594 Versioning">
          <p className="leading-relaxed text-secondary-foreground">
            Public Gateway routes are versioned under{' '}
            <code className="font-mono text-foreground">
              <bdi dir="ltr">/v1/</bdi>
            </code>
            . Breaking changes always emit{' '}
            <code className="font-mono text-foreground">
              <bdi dir="ltr">Deprecation</bdi>
            </code>{' '}
            and{' '}
            <code className="font-mono text-foreground">
              <bdi dir="ltr">Sunset</bdi>
            </code>{' '}
            headers at least 90 days before removal.
          </p>
        </MinimalDisclosure>
        <MinimalDisclosure title="Self-Host in 1 Click">
          <Link
            href="/guides/deploy-on-railway"
            className="text-xs font-medium text-muted-foreground underline-offset-4 transition-colors hover:text-foreground hover:underline"
          >
            Railway, Render &amp; Docker guide →
          </Link>
          <p className="max-w-2xl text-xs leading-relaxed text-secondary-foreground">
            Run the open-source gateway image (
            <code className="font-mono text-foreground">
              <bdi dir="ltr">ghcr.io/arshiaxbt/wireseal:latest</bdi>
            </code>
            ) with automatic health checks and generated{' '}
            <code className="font-mono text-foreground">
              <bdi dir="ltr">WIRESEAL_SELFHOST_API_KEY</bdi>
            </code>{' '}
            auth.
          </p>
          <div className="flex flex-wrap items-center gap-3 pt-1">
            <a
              href="https://railway.com/deploy/xEMd_h"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex rounded-md transition-opacity hover:opacity-90"
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src="https://railway.com/button.svg"
                alt="Deploy on Railway"
                width={185}
                height={36}
                className="h-9 w-auto"
              />
            </a>
            <a
              href="https://render.com/deploy?repo=https://github.com/arshiaxbt/wireseal"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex rounded-md transition-opacity hover:opacity-90"
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src="https://render.com/images/deploy-to-render-button.svg"
                alt="Deploy to Render"
                width={165}
                height={36}
                className="h-9 w-auto"
              />
            </a>
          </div>
        </MinimalDisclosure>
      </div>
      <section className="space-y-3">
        <h2 className="text-sm font-semibold text-foreground">
          Machine-Readable Specs &amp; Open Source
        </h2>
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2 font-mono text-xs text-secondary-foreground">
          <Link
            href="/developers/reference"
            className="font-medium text-foreground hover:text-verified"
          >
            <bdi dir="ltr">/developers/reference</bdi>
          </Link>
          <a href="/openapi.json" className="font-medium text-foreground hover:text-verified">
            <bdi dir="ltr">/openapi.json</bdi>
          </a>
          <a href="/llms.txt" className="font-medium text-foreground hover:text-verified">
            <bdi dir="ltr">/llms.txt</bdi>
          </a>
          <Link href="/sandbox" className="font-medium text-foreground hover:text-verified">
            <bdi dir="ltr">/sandbox</bdi>
          </Link>
          <a
            href="https://github.com/arshiaxbt/wireseal"
            target="_blank"
            rel="noopener noreferrer"
            className="font-medium text-foreground hover:text-verified"
          >
            GitHub ↗
          </a>
          <a
            href="https://glama.ai/mcp/connectors/dev.wireseal/gateway"
            target="_blank"
            rel="noopener noreferrer"
            className="font-medium text-foreground hover:text-verified"
          >
            Glama MCP ↗
          </a>
        </div>

        <MinimalDisclosure title="Agent &amp; discovery manifests" meta={discoveryLinks.length}>
          <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-2 font-mono text-[11.5px] text-secondary-foreground">
            {discoveryLinks.map((href) => (
              <a key={href} href={href} className="hover:text-verified">
                <bdi dir="ltr">{href}</bdi>
              </a>
            ))}
          </div>
        </MinimalDisclosure>
      </section>
    </div>
  );
}
