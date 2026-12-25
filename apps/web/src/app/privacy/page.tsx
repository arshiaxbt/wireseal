// SPDX-License-Identifier: AGPL-3.0-only
import type { Metadata } from 'next';
import Link from 'next/link';
import { OG_IMAGE_URL } from '@/lib/seo-constants';

const PRIVACY_TITLE = 'Privacy Policy — Zero Prompt Logging';
const PRIVACY_DESCRIPTION =
  'Zero prompt logging, AES-256-GCM BYOK vault, optional :cache scope, local IndexedDB chat, Microsoft Clarity disclosure & fail-closed :zdr.';

const BREADCRUMB_JSON_LD = JSON.stringify({
  '@context': 'https://schema.org',
  '@type': 'BreadcrumbList',
  itemListElement: [
    { '@type': 'ListItem', position: 1, name: 'Home', item: 'https://wireseal.dev/' },
    {
      '@type': 'ListItem',
      position: 2,
      name: 'Privacy Policy',
      item: 'https://wireseal.dev/privacy',
    },
  ],
}).replace(/</g, '\\u003c');

export const metadata: Metadata = {
  title: PRIVACY_TITLE,
  description: PRIVACY_DESCRIPTION,
  alternates: {
    canonical: '/privacy',
  },
  openGraph: {
    type: 'website',
    url: '/privacy',
    siteName: 'Wireseal',
    title: `${PRIVACY_TITLE} · Wireseal`,
    description: PRIVACY_DESCRIPTION,
    images: [
      {
        url: OG_IMAGE_URL,
        width: 1200,
        height: 630,
        alt: 'Wireseal Privacy Policy',
      },
    ],
  },
  twitter: {
    card: 'summary_large_image',
    site: '@Wireseal',
    creator: '@Wireseal',
    title: `${PRIVACY_TITLE} · Wireseal`,
    description: PRIVACY_DESCRIPTION,
    images: [OG_IMAGE_URL],
  },
};

export default function PrivacyPage() {
  return (
    <div className="mx-auto w-full max-w-4xl space-y-6 px-5 py-8 pb-16 sm:px-8">
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: BREADCRUMB_JSON_LD }}
      />
      <header className="space-y-1.5 border-b border-border pb-5">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h1 className="text-2xl font-semibold tracking-[-0.025em] text-foreground sm:text-[28px]">
            Privacy Policy
          </h1>
          <span className="font-mono text-[11px] text-muted-foreground">
            Effective Date: December 25, 2026
          </span>
        </div>
        <p className="text-xs text-muted-foreground">
          Zero server-side prompt logging, ciphertext-only credential storage, digest-only receipts, and explicit opt-in edge/local storage boundaries.
        </p>
      </header>

      <article className="divide-y divide-border">
        <section className="space-y-1.5 py-5 first:pt-0">
          <h2 className="text-sm font-semibold text-foreground">Zero Server-Side Prompt &amp; Completion Logging</h2>
          <p className="max-w-[68ch] text-xs leading-relaxed text-secondary-foreground">
            By default, Wireseal never logs or persists prompts, tool arguments, or completions on its origin servers. Requests stream through Cloudflare Workers directly to your chosen upstream provider and are discarded from Worker memory immediately upon response completion.
          </p>
        </section>

        <section className="space-y-2 py-5">
          <h2 className="text-sm font-semibold text-foreground">Optional Edge Cache (<code className="font-mono text-foreground">:cache</code>) &amp; Local Browser Chat Storage</h2>
          <p className="max-w-[68ch] text-xs leading-relaxed text-secondary-foreground">
            Two user-controlled storage mechanisms operate strictly outside server prompt logs:
          </p>
          <ul className="max-w-[68ch] list-disc space-y-1.5 ps-5 text-xs leading-relaxed text-secondary-foreground">
            <li>
              <strong className="font-medium text-foreground">Optional <code className="font-mono">:cache</code> Edge Caching:</strong> When you explicitly enable <code className="font-mono text-foreground">:cache</code> or <code className="font-mono text-foreground">X-Wireseal-Cache: true|auto</code>, exact-match deterministic non-streaming responses are cached in the Cloudflare Edge Cache (30s–3600s TTL, default 300s), keyed per user. Caching is strictly bypassed (<code className="font-mono text-foreground">X-Wireseal-Cache: BYPASS</code>) whenever <code className="font-mono text-foreground">:zdr</code>, <code className="font-mono text-foreground">:redact</code>, <code className="font-mono text-foreground">stream: true</code>, <code className="font-mono text-foreground">no-store</code>, or active redactions are present.
            </li>
            <li>
              <strong className="font-medium text-foreground">Browser-Local IndexedDB Chat History (<code className="font-mono">/chat</code>):</strong> Conversations, system prompts, and uploaded image/OCR attachments in the <Link href="/chat" className="text-foreground underline underline-offset-4">/chat</Link> workspace are stored locally inside your browser&apos;s IndexedDB (<code className="font-mono text-foreground">wireseal_chat_v1</code>) on your device and are never uploaded to Wireseal&apos;s database.
            </li>
          </ul>
        </section>

        <section className="space-y-1.5 py-5">
          <h2 className="text-sm font-semibold text-foreground">Encrypted BYOK Vault &amp; Instant Revocation</h2>
          <p className="max-w-[68ch] text-xs leading-relaxed text-secondary-foreground">
            OAuth tokens and free keys in <Link href="/keys" className="text-foreground underline underline-offset-4">/keys</Link> are encrypted with AES-256-GCM before storage and cached as ciphertext only. Deleting a slot or revoking a key purges edge cache immediately. You can also skip storage using <code className="font-mono text-foreground">X-Provider-Key</code> per request.
          </p>
        </section>

        <section className="space-y-1.5 py-5">
          <h2 className="text-sm font-semibold text-foreground">Digest-Only Receipts (7-Day TTL)</h2>
          <p className="max-w-[68ch] text-xs leading-relaxed text-secondary-foreground">
            Persisted receipts store only SHA-256 request/response hashes, model/origin metadata, latency, and an Ed25519 signature — zero plaintext — and expire after 7 days.
          </p>
        </section>

        <section className="space-y-1.5 py-5">
          <h2 className="text-sm font-semibold text-foreground">Upstream ZDR vs. Non-ZDR Tiers</h2>
          <p className="max-w-[68ch] text-xs leading-relaxed text-secondary-foreground">
            Providers are labeled <span className="font-mono text-verified">ZDR</span> (no training/retention), <span className="font-mono text-foreground">Logs · No Train</span> (may log or route via remote workers without training), or <span className="font-mono text-degraded">Non-ZDR / Trains</span> (may archive or train on free traffic). Pass <code className="font-mono text-foreground">:zdr</code> or <code className="font-mono text-foreground">X-Wireseal-Zdr-Only: true</code> to fail closed (<code className="font-mono text-foreground">HTTP 422</code>) before touching any non-ZDR route. Note for Groq Free: verify that data logging is disabled in your{' '}
            <a
              href="https://console.groq.com/settings/data-controls"
              target="_blank"
              rel="noopener noreferrer"
              className="text-foreground underline underline-offset-4"
            >
              Groq Data Controls
            </a>{' '}
            settings so upstream ZDR matches your account policy.
          </p>
        </section>

        <section className="space-y-2 py-5">
          <h2 className="text-sm font-semibold text-foreground">Microsoft Clarity Analytics, Retention &amp; Opt-Out Controls</h2>
          <p className="max-w-[68ch] text-xs leading-relaxed text-secondary-foreground">
            On public production documentation and catalog pages, Wireseal uses Microsoft Clarity strictly for aggregate UX and performance analytics (page navigation, interaction heatmaps, and Core Web Vitals diagnostics).
          </p>
          <ul className="max-w-[68ch] list-disc space-y-1.5 ps-5 text-xs leading-relaxed text-secondary-foreground">
            <li>
              <strong className="font-medium text-foreground">Scope &amp; Sensitive Route Exclusion/Masking:</strong> Sensitive inputs, virtual keys, BYOK secrets, and interactive workspaces on <Link href="/keys" className="text-foreground underline underline-offset-4">/keys</Link> and <Link href="/chat" className="text-foreground underline underline-offset-4">/chat</Link> are masked/excluded from Clarity capture; prompts and API keys are never intentionally collected.
            </li>
            <li>
              <strong className="font-medium text-foreground">Retention &amp; Opt-Out:</strong> Clarity session data is governed by Microsoft&apos;s retention schedule (up to 13 months for aggregated telemetry, 30 days for session replays). You may opt out via browser Do Not Track (DNT) / Global Privacy Control (GPC) preferences, third-party script/cookie blockers, or{' '}
              <a
                href="https://clarity.microsoft.com/terms"
                target="_blank"
                rel="noopener noreferrer"
                className="text-foreground underline underline-offset-4"
              >
                Microsoft Clarity privacy controls
              </a>.
            </li>
          </ul>
        </section>

        <section className="space-y-1.5 py-5">
          <h2 className="text-sm font-semibold text-foreground">Account &amp; Error Telemetry</h2>
          <p className="max-w-[68ch] text-xs leading-relaxed text-secondary-foreground">
            Sign-in stores only your email/OAuth subject and SHA-256 key hashes. Uncaught UI crashes send sanitized stack traces only — never keys, cookies, or prompts.
          </p>
        </section>

        <section className="space-y-2 py-5">
          <h2 className="text-sm font-semibold text-foreground">Account Deletion &amp; Privacy Contact</h2>
          <p className="max-w-[68ch] text-xs leading-relaxed text-secondary-foreground">
            You can revoke virtual keys and delete encrypted provider vault slots immediately inside <Link href="/keys" className="text-foreground underline underline-offset-4">/keys</Link>, and clear local chat history by clearing site data / IndexedDB (<code className="font-mono text-foreground">wireseal_chat_v1</code>) in your browser.
          </p>
          <p className="max-w-[68ch] text-xs leading-relaxed text-secondary-foreground">
            To request full deletion of your sign-in account record or exercise privacy rights, email{' '}
            <a href="mailto:privacy@wireseal.dev" className="font-mono text-foreground underline underline-offset-4">
              privacy@wireseal.dev
            </a>{' '}
            or{' '}
            <a href="mailto:support@wireseal.dev" className="font-mono text-foreground underline underline-offset-4">
              support@wireseal.dev
            </a>{' '}
            from your registered account address (processed within 7 days).
          </p>
        </section>
      </article>
    </div>
  );
}
