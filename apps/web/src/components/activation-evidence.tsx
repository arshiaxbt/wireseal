// SPDX-License-Identifier: AGPL-3.0-only
'use client';

import * as React from 'react';
import { Check } from 'lucide-react';
import type { WiresealJwks } from '@wireseal/shared/crypto/receipt';
import type { ActivationProof } from '@/lib/activation-proof';
import { useI18n } from '@/lib/i18n/context';

/** Only this small subtree rerenders while the non-streaming response is in flight. */
export function ActivationWait({ onCancel }: { onCancel: () => void }) {
  const { t } = useI18n();
  const [seconds, setSeconds] = React.useState(0);
  React.useEffect(() => {
    const start = performance.now();
    const timer = setInterval(() => setSeconds(Math.floor((performance.now() - start) / 1000)), 1000);
    return () => clearInterval(timer);
  }, []);
  return (
    <span className="inline-flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
      <span role="timer" dir="ltr" className="w-[3ch] text-end font-mono tabular-nums">{`${seconds}s`}</span>
      <button type="button" className="instrument-press min-h-8 px-1 text-foreground hover:underline" onClick={onCancel}>
        {t.common.cancel}
      </button>
      <span className={seconds < 5 ? 'invisible' : undefined}>{t.extras.activation.waiting}</span>
    </span>
  );
}

interface EvidenceProps {
  readonly responseLabel?: string;
  readonly latencyMs?: number;
  readonly receiptId?: string | null;
  readonly proof?: ActivationProof;
  readonly jwks: WiresealJwks;
  readonly apiBaseUrl: string;
}

export function ActivationEvidence({ responseLabel, latencyMs, receiptId, proof, jwks, apiBaseUrl }: EvidenceProps) {
  const { t } = useI18n();
  const copy = t.extras.activation;
  const receipt = proof?.state === 'verified' ? proof.receipt : null;
  const subject = React.useMemo(() => ({ receipt, jwks, apiBaseUrl }), [receipt, jwks, apiBaseUrl]);
  const [log, setLog] = React.useState<{ subject: typeof subject; included: boolean } | null>(null);
  React.useEffect(() => {
    const { receipt, jwks, apiBaseUrl } = subject;
    if (receipt?.merkleIndex == null) return;
    const controller = new AbortController();
    const publish = (included: boolean) => {
      if (!controller.signal.aborted) setLog({ subject, included });
    };
    void import('@/lib/verify-client').then(async ({ verifyReceiptMerkleInclusionInBrowser }) => {
      if (controller.signal.aborted) return;
      const result = await verifyReceiptMerkleInclusionInBrowser(
        receipt, jwks, undefined, apiBaseUrl, undefined, controller.signal,
      );
      if (result.status === 'verified' || result.status === 'failed') publish(result.status === 'verified');
    }).catch(() => publish(false));
    return () => controller.abort();
  }, [subject]);

  const included = log?.subject === subject ? log.included : undefined;
  const confirmed = (text: string) => (
    <span className="inline-flex items-center gap-1 text-verified">
      <Check aria-hidden="true" className="size-3 shrink-0" />
      <span>{text}</span>
    </span>
  );
  return (
    <div role="status" aria-atomic="true" className="min-w-0 space-y-1 text-xs text-secondary-foreground">
      <div className="flex flex-wrap items-baseline gap-x-2">
        <span className="font-medium text-foreground">{responseLabel ?? copy.received}</span>
        {latencyMs !== undefined && (
          <span dir="ltr" className="font-mono text-[11px] tabular-nums">
            {latencyMs >= 1000 ? `${(latencyMs / 1000).toFixed(1)}s` : `${Math.round(latencyMs)}ms`}
          </span>
        )}
      </div>
      {receipt ? (
        <div className="panel-enter flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px]">
          {confirmed(copy.route)}
          {confirmed(copy.signature)}
          {included ? confirmed(copy.included) : (
            <span className={included === false ? 'text-degraded' : undefined}>
              {included === false ? copy.unverified : copy.logPending}
            </span>
          )}
        </div>
      ) : proof?.state === 'failed' ? (
        <span className="text-failed">{proof.code === 'missingZdr' ? t.extras.connect.missingZdr
          : proof.code === 'receiptMismatch' || proof.code === 'mismatch' || proof.code === 'silentSwap'
            ? t.extras.connect.receiptMismatch : t.proofDrawer[proof.code]}</span>
      ) : (
        <span>{!receiptId || proof?.state === 'unavailable' ? copy.unavailable : copy.pending}</span>
      )}
    </div>
  );
}
