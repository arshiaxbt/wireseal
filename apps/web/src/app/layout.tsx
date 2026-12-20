import type { Metadata } from 'next';
import Link from 'next/link';
import { Geist, Geist_Mono } from 'next/font/google';
import './globals.css';
import { getWiresealDirectoryData } from '@/lib/wireseal-data';
import { AppProviders } from '@/components/app-providers';
import { SiteHeader } from '@/components/site-header';
import { ProofDrawer } from '@/components/proof-drawer';
import { CommandPalette } from '@/components/command-palette';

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

export const metadata: Metadata = {
  title: {
    default: 'Wireseal — Verified Curated Free AI API Gateway',
    template: '%s · Wireseal',
  },
  description:
    'Dual-protocol (OpenAI & Anthropic Messages) Zero-KYC free AI API gateway with continuous T1 Audited verification, Ed25519 receipts, and C2SP Merkle transparency logs.',
};

const THEME_INIT_SCRIPT = `(function(){try{var t=localStorage.getItem('wireseal-theme');if(t==='light'||t==='dark'){document.documentElement.dataset.theme=t;}else{document.documentElement.dataset.theme='dark';}}catch(e){document.documentElement.dataset.theme='dark';}})();`;

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const directory = await getWiresealDirectoryData();

  return (
    <html lang="en" data-theme="dark" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
      </head>
      <body
        className={`${geistSans.variable} ${geistMono.variable} flex min-h-dvh flex-col font-sans antialiased`}
      >
        <AppProviders directory={directory}>
          <a
            href="#main-content"
            className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:start-2 focus:z-50 focus:rounded-md focus:border focus:border-border-strong focus:bg-background focus:px-3 focus:py-2 focus:text-xs focus:font-medium focus:text-foreground"
          >
            Skip to main content
          </a>
          <SiteHeader />
          <main id="main-content" className="mx-auto w-full max-w-5xl flex-1 px-4 py-8 sm:px-6">
            {children}
          </main>
          <footer className="border-t border-border">
            <div className="mx-auto flex max-w-5xl flex-wrap items-center justify-between gap-4 px-4 py-5 text-xs text-muted-foreground sm:px-6">
              <div className="flex items-center gap-3">
                <span className="font-medium text-foreground">Wireseal</span>
                <span>Zero-KYC · Zero-Silent-Fallback · T1 Audited</span>
              </div>
              <div className="flex flex-wrap items-center gap-4 font-mono text-[11px]">
                <Link href="/verify" className="hover:text-foreground">
                  Audit Ledger
                </Link>
                <a href="/api/jwks" className="hover:text-foreground">
                  JWKS
                </a>
                <a href="/llms.txt" className="hover:text-foreground">
                  /llms.txt
                </a>
                <a href="/openapi.json" className="hover:text-foreground">
                  /openapi.json
                </a>
              </div>
            </div>
          </footer>
          <ProofDrawer />
          <CommandPalette />
        </AppProviders>
      </body>
    </html>
  );
}
