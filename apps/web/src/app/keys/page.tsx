import { Suspense } from 'react';
import type { Metadata } from 'next';
import {
  isDatabaseConfigured,
  isGithubOAuthConfigured,
  isMagicLinkEmailConfigured,
} from '@/lib/auth';
import { KeysConsole } from '@/components/keys-console';

export const metadata: Metadata = {
  title: 'API Keys',
  description:
    'Mint wsl_live_ API keys with Zero-KYC GitHub OAuth or Resend Email Magic Link, plus optional 1-click OpenRouter PKCE and AES-256-GCM BYOK.',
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
