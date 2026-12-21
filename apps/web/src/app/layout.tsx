import type { Metadata } from 'next';
import { Geist, Geist_Mono } from 'next/font/google';
import './globals.css';
import { getWiresealDirectoryData } from '@/lib/wireseal-data';
import { getPublicAppUrl } from '@/lib/utils';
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

export const dynamic = 'force-dynamic';

const appUrl = getPublicAppUrl();

export const metadata: Metadata = {
  metadataBase: new URL(appUrl),
  title: {
    default: 'Wireseal — 26 Verified Free Frontier AI Models · Zero Silent Swaps',
    template: '%s · Wireseal',
  },
  description:
    'Access 26 live-verified free frontier AI models across 7 zero-card providers via one OpenAI & Anthropic gateway — backed by Ed25519 receipts, C2SP Merkle logs, and zero silent swaps.',
  openGraph: {
    type: 'website',
    url: appUrl,
    siteName: 'Wireseal',
    title: 'Wireseal — 26 Verified Free Frontier AI Models · Zero Silent Swaps',
    description:
      'Dual-protocol (OpenAI & Anthropic) Zero-KYC free AI API gateway across 7 zero-card providers with continuous Ed25519 cryptographic receipts.',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'Wireseal — 26 Verified Free Frontier AI Models',
    description:
      'Compare and route 26 live-verified free frontier models across 7 zero-card providers with Ed25519 receipts and zero silent swaps.',
  },
};

const THEME_INIT_SCRIPT = `(function(){try{var p=localStorage.getItem('wireseal-theme');var pref=(p==='dark'||p==='light'||p==='system')?p:'system';var resolved=pref==='system'?(window.matchMedia&&window.matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light'):pref;document.documentElement.dataset.themePref=pref;document.documentElement.dataset.theme=resolved;}catch(e){document.documentElement.dataset.themePref='system';document.documentElement.dataset.theme='dark';}})();`;

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const fullDirectory = await getWiresealDirectoryData();
  // Trim up to 60 full JSON receipts from RootLayout Flight payload (passed directly in /verify/page.tsx)
  const directory = {
    ...fullDirectory,
    recentReceipts: [] as const,
  };

  return (
    <html lang="en" data-theme="dark" data-theme-pref="system" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
      </head>
      <body className={`${geistSans.variable} ${geistMono.variable} font-sans antialiased`}>
        <AppProviders directory={directory}>
          <a
            href="#main-content"
            className="sr-only focus:not-sr-only focus:fixed focus:start-2 focus:top-2 focus:z-50 focus:rounded-md focus:border focus:border-border-strong focus:bg-surface-solid focus:px-3 focus:py-2 focus:text-xs focus:font-medium focus:text-foreground"
          >
            Skip to main content
          </a>
          <AppShell>{children}</AppShell>
          <LazyOverlays />
        </AppProviders>
      </body>
    </html>
  );
}
