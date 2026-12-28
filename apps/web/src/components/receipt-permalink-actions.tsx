'use client';
// SPDX-License-Identifier: AGPL-3.0-only

import { motion } from 'motion/react';
import * as React from 'react';
import { AlertTriangle, CheckCircle2, Loader2, ShieldCheck } from 'lucide-react';
import type { WiresealJwks } from '@wireseal/shared/crypto/receipt';
import type { WiresealReceipt } from '@wireseal/shared/headers';
import {
  verifyReceiptInBrowser,
  verifyReceiptMerkleInclusionInBrowser,
  type BrowserMerkleVerifyResult,
} from '@/lib/verify-client';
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
  | {
      readonly status: 'valid';
      readonly durationMs: number;
      readonly kid: string;
      readonly merkle: BrowserMerkleVerifyResult;
    }
  | {
      readonly status: 'signed-mismatch';
      readonly durationMs?: number;
      readonly kid?: string;
      readonly reason: string;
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
  locale = 'en',
}: ReceiptPermalinkActionsProps) {
  const copy = getReceiptPermalinkCopy(locale);
  const [check, setCheck] = React.useState<BrowserCheckState>({ status: 'idle' });

  async function runClientVerification() {
    setCheck({ status: 'running' });
    try {
      const [sig, merkle] = await Promise.all([
        verifyReceiptInBrowser(receipt, jwks),
        verifyReceiptMerkleInclusionInBrowser(receipt, jwks, undefined, apiBaseUrl),
      ]);
      if (!sig.ok) {
        if (sig.signatureValid) {
          setCheck({
            status: 'signed-mismatch',
            durationMs: sig.durationMs,
            kid: sig.kid,
            reason: sig.reason,
            merkle,
          });
          return;
        }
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
      setCheck({ status: 'invalid', reason: copy.browserSigInvalid });
    }
  }

  function renderMerkleStatus(merkle: BrowserMerkleVerifyResult) {
    if (merkle.status === 'verified') {
      return (
        <span className="font-mono text-[11px] text-verified">
          {copy.merkleVerified}{' '}
          <bdi dir="ltr">
            (#{merkle.merkleIndex}/{merkle.treeSize})
          </bdi>
        </span>
      );
    }
    if (merkle.status === 'pending') {
      return (
        <span className="font-mono text-[11px] text-muted-foreground">{copy.merklePendingLag}</span>
      );
    }
    if (merkle.status === 'uncompacted') {
      return (
        <span className="font-mono text-[11px] text-muted-foreground">
          {copy.merklePendingCompaction}
        </span>
      );
    }
    return (
      <span className="font-mono text-[11px] text-failed">
        {merkle.reason || copy.verifyOfflineFailed}
      </span>
    );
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

      <div role="status" className="min-h-6">
        <motion.div
          key={check.status}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ duration: 0.12 }}
        >
          {check.status === 'valid' && (
            <div
              role="status"
              className="flex flex-wrap items-center justify-between gap-2 border-s-2 border-verified ps-3 py-1 text-xs"
            >
              <span className="inline-flex items-center gap-1.5 font-medium text-verified">
                <CheckCircle2 className="size-3.5 shrink-0" aria-hidden="true" />
                <span>{copy.browserSigValid}</span>
                <bdi dir="ltr" className="font-mono text-[11px] tabular-nums opacity-85">
                  ({check.durationMs}ms · {check.kid})
                </bdi>
              </span>
              {renderMerkleStatus(check.merkle)}
            </div>
          )}

          {check.status === 'signed-mismatch' && (
            <div role="status" className="space-y-1 border-s-2 border-failed ps-3 py-1 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 font-medium text-failed">
                  <AlertTriangle className="size-3.5 shrink-0" aria-hidden="true" />
                  <span>{copy.browserSigValidModelMismatch}</span>
                  {check.durationMs !== undefined && check.kid && (
                    <bdi dir="ltr" className="font-mono text-[11px] text-verified tabular-nums">
                      ({check.durationMs}ms · {check.kid})
                    </bdi>
                  )}
                </span>
                {renderMerkleStatus(check.merkle)}
              </div>
              <p dir="ltr" className="font-mono text-[11px] text-muted-foreground">
                {check.reason}
              </p>
            </div>
          )}

          {check.status === 'invalid' && (
            <div
              role="alert"
              className="flex items-center gap-2 border-s-2 border-failed ps-3 py-1 text-xs text-failed"
            >
              <AlertTriangle className="size-3.5 shrink-0" aria-hidden="true" />
              <span dir="auto">{check.reason}</span>
            </div>
          )}
        </motion.div>
      </div>
    </div>
  );
}
