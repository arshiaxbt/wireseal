// SPDX-License-Identifier: AGPL-3.0-only
import type { Metadata } from 'next';
import { cookies } from 'next/headers';
import { Geist, Geist_Mono, Vazirmatn } from 'next/font/google';
import { ALL_MODELS, UPSTREAM_PROVIDER_IDS } from '@wireseal/shared/models';
import './globals.css';
import { getWiresealDirectoryData } from '@/lib/wireseal-data';
import { getPublicApiBaseUrl, getPublicAppUrl } from '@/lib/utils';
import {
  DEFAULT_LOCALE,
  getLocaleDirection,
  isValidLocale,
  LOCALE_COOKIE_NAME,
  type Locale,
} from '@/lib/i18n';
import { getServerMessages } from '@/lib/i18n/server';
import { toSlimDirectoryPayload } from '@/lib/wireseal-data';
import { readRuntimeEnvVar } from '@/lib/runtime-env';
import { AppProviders } from '@/components/app-providers';
import { AppShell } from '@/components/app-shell';
import { LazyOverlays } from '@/components/lazy-overlays';

const geistSans = Geist({
  variable: '--font-geist',
  subsets: ['latin'],
  display: 'swap',
});

const geistMono = Geist_Mono({
  variable: '--font-geist-mono',
  subsets: ['latin'],
  display: 'swap',
});

const vazirmatn = Vazirmatn({
  variable: '--font-vazirmatn',
  subsets: ['arabic'],
  display: 'swap',
  preload: false,
});

export const dynamic = 'force-dynamic';

const appUrl = getPublicAppUrl();

const modelCount = ALL_MODELS.length;
const providerCount = UPSTREAM_PROVIDER_IDS.length;

export const metadata: Metadata = {
  metadataBase: new URL(appUrl),
  title: {
    default: `Wireseal — ${modelCount} Verified Free Frontier AI Models · Zero Silent Swaps`,
    template: '%s · Wireseal',
  },
  description: `Access ${modelCount} live-verified free frontier AI models across ${providerCount} zero-card providers via one OpenAI & Anthropic gateway — backed by Ed25519 receipts, C2SP Merkle logs, and zero silent swaps.`,
  openGraph: {
    type: 'website',
    url: appUrl,
    siteName: 'Wireseal',
    title: `Wireseal — ${modelCount} Verified Free Frontier AI Models · Zero Silent Swaps`,
    description: `Dual-protocol (OpenAI & Anthropic) Zero-KYC free AI API gateway across ${providerCount} zero-card providers with continuous Ed25519 cryptographic receipts.`,
  },
  twitter: {
    card: 'summary_large_image',
    title: `Wireseal — ${modelCount} Verified Free Frontier AI Models`,
    description: `Compare and route ${modelCount} live-verified free frontier models across ${providerCount} zero-card providers with Ed25519 receipts and zero silent swaps.`,
  },
};

const THEME_INIT_SCRIPT = `(function(){try{var p=localStorage.getItem('wireseal-theme');var pref=(p==='dark'||p==='light'||p==='system')?p:'system';var resolved=pref==='system'?(window.matchMedia&&window.matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light'):pref;document.documentElement.dataset.themePref=pref;document.documentElement.dataset.theme=resolved;}catch(e){document.documentElement.dataset.themePref='system';document.documentElement.dataset.theme='dark';}})();`;

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const [cookieStore, fullDirectory, turnstileSiteKey, runtimeApiBaseUrl, runtimeGithubUrl] =
    await Promise.all([
      cookies(),
      getWiresealDirectoryData(),
      readRuntimeEnvVar('NEXT_PUBLIC_TURNSTILE_SITE_KEY'),
      readRuntimeEnvVar('NEXT_PUBLIC_API_BASE_URL'),
      readRuntimeEnvVar('NEXT_PUBLIC_GITHUB_URL'),
    ]);
  const rawLocale = cookieStore.get(LOCALE_COOKIE_NAME)?.value;
  const locale: Locale = isValidLocale(rawLocale) ? rawLocale : DEFAULT_LOCALE;
  const dir = getLocaleDirection(locale);
  const messages = getServerMessages(locale);

  // Send compact dynamic-only directory state over RSC Flight (eliminates ~89% static/duplicate payload)
  const slimDirectory = toSlimDirectoryPayload(fullDirectory);
  const effectiveApiBaseUrl = (runtimeApiBaseUrl || getPublicApiBaseUrl()).replace(/\/+$/, '');
  const effectiveGithubUrl = (runtimeGithubUrl || 'https://github.com/wireseal/wireseal').trim();

  return (
    <html lang={locale} dir={dir} data-theme="dark" data-theme-pref="system" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
      </head>
      <body
        className={`${geistSans.variable} ${geistMono.variable} ${vazirmatn.variable} font-sans antialiased`}
      >
        <AppProviders
          slimDirectory={slimDirectory}
          initialLocale={locale}
          initialMessages={messages}
          apiBaseUrl={effectiveApiBaseUrl}
          githubRepoUrl={effectiveGithubUrl}
          turnstileSiteKey={turnstileSiteKey ?? null}
        >
          <a
            href="#main-content"
            className="sr-only focus:not-sr-only focus:fixed focus:start-2 focus:top-2 focus:z-50 focus:rounded-md focus:border focus:border-border-strong focus:bg-surface-solid focus:px-3 focus:py-2 focus:text-xs focus:font-medium focus:text-foreground"
          >
            {messages.common.skipToContent}
          </a>
          <AppShell>{children}</AppShell>
          <LazyOverlays />
        </AppProviders>
      </body>
    </html>
  );
}
