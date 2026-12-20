'use client';

import type { ModelHealthStatus, ProofTier } from '@wireseal/shared';
import { cn } from '@/lib/utils';

export interface TrustPillProps {
  readonly status: ModelHealthStatus;
  readonly proofTier: ProofTier;
  readonly score: number;
  readonly onClick?: () => void;
  readonly className?: string;
}

export function TrustPill({
  status,
  proofTier,
  score,
  onClick,
  className,
}: TrustPillProps) {
  const tierShort =
    proofTier === 'T1-Audited'
      ? 'T1 Audited'
      : proofTier === 'T2-Proven'
        ? 'T2 Proven'
        : 'T3 Attested';

  const statusText =
    status === 'verified'
      ? tierShort
      : status === 'quarantined'
        ? 'Quarantined'
        : status === 'stale'
          ? 'Stale'
          : 'Drift';

  const colorClasses =
    status === 'verified'
      ? 'border-verified-border bg-verified-bg text-verified hover:border-verified'
      : status === 'quarantined'
        ? 'border-failed-border bg-failed-bg text-failed hover:border-failed'
        : 'border-degraded-border bg-degraded-bg text-degraded hover:border-degraded';

  const dotColor =
    status === 'verified'
      ? 'bg-verified'
      : status === 'quarantined'
        ? 'bg-failed'
        : 'bg-degraded';

  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        'inline-flex cursor-pointer items-center gap-1.5 rounded-[5px] border px-2 py-1 text-[11px] font-medium leading-none instrument-press',
        colorClasses,
        className,
      )}
      title="Open cryptographic receipt and live proof verifier"
    >
      <span className={cn('size-1.5 rounded-full shrink-0', dotColor)} aria-hidden="true" />
      <span>{statusText}</span>
      <span className="opacity-40" aria-hidden="true">
        ·
      </span>
      <span className="font-mono tabular-nums">{score}/100</span>
    </button>
  );
}
