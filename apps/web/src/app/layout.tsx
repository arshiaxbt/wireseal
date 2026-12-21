import type { Metadata } from 'next';
import { Geist, Geist_Mono } from 'next/font/google';
import './globals.css';
import { getWiresealDirectoryData } from '@/lib/wireseal-data';
import { AppProviders } from '@/components/app-providers';
import { AppShell } from '@/components/app-shell';
import { GetKeyModal } from '@/components/get-key-modal';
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
    default: 'Wireseal — Curated Free AI Models · Cryptographically Verified',
    template: '%s · Wireseal',
  },
  description:
    'Dual-protocol (OpenAI & Anthropic) Zero-KYC free AI API gateway with continuous T1 Audited verification, Ed25519 receipts, and zero silent swaps.',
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
      <body className={`${geistSans.variable} ${geistMono.variable} font-sans antialiased`}>
        <AppProviders directory={directory}>
          <a
            href="#main-content"
            className="sr-only focus:not-sr-only focus:fixed focus:start-2 focus:top-2 focus:z-50 focus:rounded-md focus:border focus:border-border-strong focus:bg-surface-solid focus:px-3 focus:py-2 focus:text-xs focus:font-medium focus:text-foreground"
          >
            Skip to main content
          </a>
          <AppShell>{children}</AppShell>
          <GetKeyModal />
          <ProofDrawer />
          <CommandPalette />
        </AppProviders>
      </body>
    </html>
  );
}
