// SPDX-License-Identifier: AGPL-3.0-only
import { proseLayout, pageTitle, pageSubtitle } from '@/lib/page-layout';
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
    <div className={proseLayout}>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: BREADCRUMB_JSON_LD }} />
      <header className="space-y-1.5 border-b border-border pb-5">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h1 className={pageTitle}>Privacy Policy</h1>
          <span className="font-mono text-[11px] text-muted-foreground">
            Effective Date: December 27, 2026
          </span>
        </div>
        <p className={pageSubtitle}>
          Zero server-side prompt logging, ciphertext-only credential storage, digest-only receipts,
          and explicit opt-in edge/local storage boundaries.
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
              <strong className="font-medium text-foreground">Optional <code className="font-mono">:cache</code> Edge Caching:</strong> When you explicitly enable <code className="font-mono text-foreground">:cache</code> or <code className="font-mono text-foreground">X-Wireseal-Cache: true|auto</code>, exact-match deterministic non-streaming responses may be cached in the Cloudflare Edge Cache (30s–3600s TTL, default 300s), keyed per user. Caching is intended to be bypassed (<code className="font-mono text-foreground">X-Wireseal-Cache: BYPASS</code>) whenever <code className="font-mono text-foreground">:zdr</code>, <code className="font-mono text-foreground">:redact</code>, <code className="font-mono text-foreground">stream: true</code>, <code className="font-mono text-foreground">no-store</code>, or active redactions are present.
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
          <h2 className="text-sm font-semibold text-foreground">Digest-Only Receipts, Edge Cache &amp; Transparency Log Retention</h2>
          <p className="max-w-[68ch] text-xs leading-relaxed text-secondary-foreground">
            Persisted receipts store only SHA-256 request/response hashes, model/origin metadata, latency, and an Ed25519 signature — zero plaintext prompts or completions. Separate retention tiers apply:
          </p>
          <ul className="max-w-[68ch] list-disc space-y-1.5 ps-5 text-xs leading-relaxed text-secondary-foreground">
            <li><strong className="font-medium text-foreground">Primary receipt records (7-day TTL):</strong> Individual lookup records in D1 expire and are pruned after 7 days.</li>
            <li><strong className="font-medium text-foreground">Public HTTP edge cache:</strong> Successfully retrieved receipts may remain cached briefly in CDN/browser caches beyond expiry according to their <code className="font-mono text-foreground">Cache-Control</code> header.</li>
            <li><strong className="font-medium text-foreground">Append-only C2SP Merkle transparency log:</strong> Compacted leaf entries retain canonical receipt digests and public verification metadata (no prompt or completion text) so historical inclusion proofs remain mathematically verifiable.</li>
          </ul>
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
          <h2 className="text-sm font-semibold text-foreground">Analytics (Microsoft Clarity &amp; Cookieless PostHog), Retention &amp; Opt-Out Controls</h2>
          <p className="max-w-[68ch] text-xs leading-relaxed text-secondary-foreground">
            On public production documentation and catalog pages, Wireseal uses two privacy-bounded analytics systems strictly for aggregate UX, onboarding funnel, and performance diagnostics:
          </p>
          <ul className="max-w-[68ch] list-disc space-y-1.5 ps-5 text-xs leading-relaxed text-secondary-foreground">
            <li>
              <strong className="font-medium text-foreground">Microsoft Clarity (pre-injection DNT/GPC opt-out &amp; sensitive-route isolation):</strong> The Clarity tag is never injected on <Link href="/keys" className="text-foreground underline underline-offset-4">/keys</Link>, <Link href="/chat" className="text-foreground underline underline-offset-4">/chat</Link>, or <code className="font-mono text-foreground">/admin</code>, and is skipped entirely before script injection whenever your browser signals Do Not Track (<code className="font-mono text-foreground">DNT: 1</code>) or Global Privacy Control (<code className="font-mono text-foreground">GPC</code>). Note that if Clarity loads on a public marketing page and you subsequently navigate to an excluded route in the same SPA session, Microsoft&apos;s script remains loaded in the tab with consent revoked until a full page reload.
            </li>
            <li>
              <strong className="font-medium text-foreground">Cookieless PostHog Funnel Analytics (US / EU endpoints):</strong> When configured in production, Wireseal emits query-stripped, cookieless events (<code className="font-mono text-foreground">$pageview</code>, <code className="font-mono text-foreground">wireseal_oauth_started</code>, <code className="font-mono text-foreground">wireseal_key_minted</code>, <code className="font-mono text-foreground">wireseal_connect_copied</code>, <code className="font-mono text-foreground">wireseal_receipt_verified</code>) directly to PostHog (<code className="font-mono text-foreground">us.i.posthog.com</code> or <code className="font-mono text-foreground">eu.i.posthog.com</code>) using RAM-only ephemeral IDs, <code className="font-mono text-foreground">$process_person_profile: false</code>, <code className="font-mono text-foreground">$ip: null</code>, and <code className="font-mono text-foreground">credentials: &apos;omit&apos;</code>.
            </li>
            <li>
              <strong className="font-medium text-foreground">Retention &amp; Opt-Out:</strong> Clarity session data is governed by Microsoft&apos;s retention schedule (up to 13 months for aggregated telemetry, 30 days for session replays). You may opt out via DNT/GPC headers, script/cookie blockers, or{' '}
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
          <h2 className="text-sm font-semibold text-foreground">Account, Session &amp; Error Telemetry</h2>
          <p className="max-w-[68ch] text-xs leading-relaxed text-secondary-foreground">
            Sign-in stores your email / OAuth subject identifier, SHA-256 virtual key hashes, and active Better Auth session security metadata — specifically session expiry timestamps, client <strong className="font-medium text-foreground">IP address</strong>, and <strong className="font-medium text-foreground">User-Agent</strong> string — to protect against session hijacking and abuse.
          </p>
          <p className="max-w-[68ch] text-xs leading-relaxed text-secondary-foreground">
            Loops or Resend may process your email address and one-time link to deliver sign-in and verification messages.
            When Loops contact sync is configured, account updates also send your verified email and first name, if available.
            New Loops contacts are subscribed by default. Profile updates preserve existing opt-outs.
          </p>
          <p className="max-w-[68ch] text-xs leading-relaxed text-secondary-foreground">
            When Sentry is configured, the browser can report the error class, page section, numeric error reference
            and code positions in generated bundles. The report omits exception text and the full page address.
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
