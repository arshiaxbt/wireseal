'use client';
// SPDX-License-Identifier: AGPL-3.0-only

import * as React from 'react';
import { AlertTriangle, CheckCircle2, Loader2, ShieldCheck } from 'lucide-react';
import type { WiresealJwks } from '@wireseal/shared/crypto/receipt';
import type { WiresealReceipt } from '@wireseal/shared/headers';
import {
  verifyReceiptInBrowser,
  verifyReceiptMerkleInclusionInBrowser,
  type BrowserMerkleVerifyResult,
} from '@/lib/verify-client';
import { CopyButton } from './copy-button';

export interface ReceiptPermalinkActionsProps {
  readonly receipt: WiresealReceipt;
  readonly permalinkUrl: string;
  readonly badgeMarkdown: string;
  readonly cliCommand: string;
  readonly jwks: WiresealJwks;
  readonly apiBaseUrl: string;
}

type BrowserCheckState =
  | { readonly status: 'idle' }
  | { readonly status: 'running' }
  | {
      readonly status: 'valid';
      readonly durationMs: number;
      readonly kid: string;
      readonly merkle: BrowserMerkleVerifyResult;
    }
  | { readonly status: 'invalid'; readonly reason: string };

export function ReceiptPermalinkActions({
  receipt,
  permalinkUrl,
  badgeMarkdown,
  cliCommand,
  jwks,
  apiBaseUrl,
}: ReceiptPermalinkActionsProps) {
  const [check, setCheck] = React.useState<BrowserCheckState>({ status: 'idle' });

  async function runClientVerification() {
    setCheck({ status: 'running' });
    try {
      const [sig, merkle] = await Promise.all([
        verifyReceiptInBrowser(receipt, jwks),
        verifyReceiptMerkleInclusionInBrowser(receipt, jwks, undefined, apiBaseUrl),
      ]);
      if (!sig.ok) {
        setCheck({ status: 'invalid', reason: sig.reason });
        return;
      }
      setCheck({
        status: 'valid',
        durationMs: sig.durationMs,
        kid: sig.kid,
        merkle,
      });
    } catch {
      setCheck({ status: 'invalid', reason: 'Browser cryptographic verification failed.' });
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
          <span>Verify in browser</span>
        </button>

        <CopyButton value={permalinkUrl} label="Copy Permalink" copiedLabel="Copied" className="h-8 rounded-full px-3" />
        <CopyButton
          value={badgeMarkdown}
          label="Copy README Badge"
          copiedLabel="Copied"
          className="h-8 rounded-full px-3"
        />
        <CopyButton
          value={cliCommand}
          label="Copy CLI"
          copiedLabel="Copied"
          className="h-8 rounded-full px-3"
        />
      </div>

      {check.status === 'valid' && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-2 border-s-2 border-verified ps-3 py-1 text-xs text-verified"
        >
          <span className="inline-flex items-center gap-1.5 font-medium">
            <CheckCircle2 className="size-3.5 shrink-0" aria-hidden="true" />
            Browser Ed25519 signature valid ({check.durationMs}ms · {check.kid})
          </span>
          <span className="font-mono text-[11px] opacity-90">
            {check.merkle.status === 'verified'
              ? `Merkle proof verified (#${check.merkle.merkleIndex}/${check.merkle.treeSize})`
              : check.merkle.status === 'pending'
                ? 'Checkpoint lagging — retry shortly'
                : check.merkle.status === 'uncompacted'
                  ? 'Pending 15m C2SP compaction'
                  : check.merkle.reason}
          </span>
        </div>
      )}

      {check.status === 'invalid' && (
        <div
          role="alert"
          className="flex items-center gap-2 border-s-2 border-failed ps-3 py-1 text-xs text-failed"
        >
          <AlertTriangle className="size-3.5 shrink-0" aria-hidden="true" />
          <span>{check.reason}</span>
        </div>
      )}
    </div>
  );
}
