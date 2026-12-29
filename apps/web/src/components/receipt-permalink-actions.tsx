'use client';
// SPDX-License-Identifier: AGPL-3.0-only

import * as React from 'react';
import { Loader2, ShieldCheck } from 'lucide-react';
import type { WiresealJwks } from '@wireseal/shared/crypto/receipt';
import type { WiresealReceipt } from '@wireseal/shared/headers';
import { verifyReceiptProofInBrowser, type BrowserProof } from '@/lib/verify-client';
import { ReceiptSeal } from './receipt-seal';
import { getReceiptPermalinkCopy } from '@/lib/receipt-permalink-i18n';
import type { Locale } from '@/lib/i18n/types';
import { CopyButton } from './copy-button';

export interface ReceiptPermalinkActionsProps {
  readonly receipt: WiresealReceipt;
  readonly permalinkUrl: string;
  readonly badgeMarkdown: string;
  readonly cliCommand: string;
  readonly jwks: WiresealJwks;
  readonly apiBaseUrl: string;
  readonly locale?: Locale;
}

type BrowserCheckState =
  | { readonly status: 'idle' }
  | { readonly status: 'running' }
  | { readonly status: 'complete'; readonly proof: BrowserProof }
  | { readonly status: 'error' };

export function ReceiptPermalinkActions({
  receipt,
  permalinkUrl,
  badgeMarkdown,
  cliCommand,
  jwks,
  apiBaseUrl,
  locale = 'en',
}: ReceiptPermalinkActionsProps) {
  const copy = getReceiptPermalinkCopy(locale);
  const [check, setCheck] = React.useState<BrowserCheckState>({ status: 'idle' });

  async function runClientVerification() {
    setCheck({ status: 'running' });
    try {
      const proof = await verifyReceiptProofInBrowser(receipt, jwks, apiBaseUrl);
      setCheck({ status: 'complete', proof });
    } catch {
      setCheck({ status: 'error' });
    }
  }

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => void runClientVerification()}
          disabled={check.status === 'running'}
          className="cta-glint inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full bg-primary px-3.5 text-xs font-semibold text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-50 instrument-press"
        >
          {check.status === 'running' ? (
            <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
          ) : (
            <ShieldCheck className="size-3.5" aria-hidden="true" />
          )}
          <span>{copy.verifyInBrowser}</span>
        </button>

        <CopyButton
          value={permalinkUrl}
          label={copy.copyPermalink}
          copiedLabel={copy.copied}
          className="h-8 rounded-full px-3"
        />
        <CopyButton
          value={badgeMarkdown}
          label={copy.copyInspectLink}
          copiedLabel={copy.copied}
          className="h-8 rounded-full px-3"
        />
        <CopyButton
          value={cliCommand}
          label={copy.copyCli}
          copiedLabel={copy.copied}
          className="h-8 rounded-full px-3"
        />
      </div>

      <div role="status" aria-busy={check.status === 'running'}>
        {check.status === 'complete' && <ReceiptSeal proof={check.proof} locale={locale} />}
        {check.status === 'error' && (
          <p className="text-xs text-failed">{copy.browserSigInvalid}</p>
        )}
      </div>
    </div>
  );
}
