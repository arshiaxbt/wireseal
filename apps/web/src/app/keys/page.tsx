import { Suspense } from 'react';
import type { Metadata } from 'next';
import {
  isDatabaseConfigured,
  isGithubOAuthConfigured,
  isMagicLinkEmailConfigured,
} from '@/lib/auth';
import { KeysConsole } from '@/components/keys-console';

export const metadata: Metadata = {
  title: 'API Keys & Provider Hub',
  description:
    'Mint wsl_live_ API keys with Zero-KYC GitHub OAuth or Email Magic Link, connect 1-Click OpenRouter & Pollinations OAuth 2.1 PKCE, and test & encrypt free BYOK keys across 9 zero-card providers.',
};

export default function KeysPage() {
  return (
    <Suspense
      fallback={
        <div className="py-12 text-xs text-muted-foreground">Loading API Keys Console...</div>
      }
    >
      <KeysConsole
        isDatabaseConfigured={isDatabaseConfigured}
        isGithubOAuthConfigured={isGithubOAuthConfigured}
        isMagicLinkEmailConfigured={isMagicLinkEmailConfigured}
      />
    </Suspense>
  );
}
