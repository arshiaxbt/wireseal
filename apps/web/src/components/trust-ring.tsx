// SPDX-License-Identifier: AGPL-3.0-only
import type { VerificationState } from '@wireseal/shared/trust-score';
import { cn } from '@/lib/utils';

export interface TrustRingProps {
  readonly score: number | null;
  readonly subLabel: string;
  readonly verificationState?: VerificationState;
  readonly liveAvailable?: boolean;
  readonly className?: string;
}

export function TrustRing({
  score,
  subLabel,
  verificationState,
  liveAvailable = true,
  className,
}: TrustRingProps) {
  const radius = 20;
  const circumference = 2 * Math.PI * radius;
  const isOffline = !liveAvailable || verificationState === 'offline';
  const hasScore = score !== null && Number.isFinite(score) && !isOffline;
  const clamped = hasScore ? Math.max(0, Math.min(100, Math.round(score))) : 0;
  const offset = hasScore ? circumference * (1 - clamped / 100) : circumference;

  const strokeColor = isOffline
    ? '#EF4444'
    : hasScore
      ? clamped >= 65
        ? '#10B981'
        : '#EAB308'
      : verificationState === 'traffic-observed'
        ? '#10B981'
        : 'currentColor';

  const titleText = isOffline
    ? `Upstream currently offline (${subLabel})`
    : hasScore
      ? `Challenge-Verified Trust Score: ${clamped}/100 (${subLabel})`
      : verificationState === 'traffic-observed'
        ? `Traffic-Observed Live Model (${subLabel})`
        : `Catalog-Live Free Model (${subLabel})`;

  return (
    <div
      className={cn('relative flex size-12 shrink-0 items-center justify-center', className)}
      title={titleText}
    >
      <svg className="size-full -rotate-90" viewBox="0 0 50 50" fill="none" aria-hidden="true">
        <circle
          cx="25"
          cy="25"
          r={radius}
          stroke="currentColor"
          strokeOpacity="0.11"
          strokeWidth="2.6"
        />
        {hasScore ? (
          <circle
            className="ring-progress"
            cx="25"
            cy="25"
            r={radius}
            stroke={strokeColor}
            strokeWidth="2.8"
            strokeLinecap="round"
            strokeDasharray={circumference.toFixed(1)}
            strokeDashoffset={offset.toFixed(1)}
          />
        ) : isOffline ? (
          <circle
            cx="25"
            cy="25"
            r={radius}
            stroke="#EF4444"
            strokeOpacity="0.45"
            strokeWidth="2.4"
            strokeDasharray="4 5"
          />
        ) : (
          <circle
            cx="25"
            cy="25"
            r={radius}
            stroke={verificationState === 'traffic-observed' ? '#10B981' : 'currentColor'}
            strokeOpacity={verificationState === 'traffic-observed' ? '0.65' : '0.32'}
            strokeWidth="2.2"
            strokeDasharray={verificationState === 'traffic-observed' ? 'none' : '5 4'}
          />
        )}
      </svg>
      <div
        className={cn(
          'absolute inset-0 flex flex-col items-center justify-center leading-none',
          score === null && 'px-1.5',
        )}
      >
        <span
          className={cn(
            'font-mono font-semibold leading-none tracking-tight tabular-nums',
            score === null ? 'text-[8.5px]' : 'text-[9.5px]',
            isOffline
              ? 'text-failed'
              : hasScore
                ? clamped >= 65
                  ? 'text-verified'
                  : 'text-degraded'
                : verificationState === 'traffic-observed'
                  ? 'text-verified'
                  : 'text-foreground/85',
          )}
        >
          {isOffline ? 'OFF' : hasScore ? `${clamped}` : 'LIVE'}
        </span>
        <span
          dir="ltr"
          className={cn(
            'mt-0.5 truncate font-mono leading-none tracking-tight opacity-65 tabular-nums',
            score === null ? 'max-w-[32px] text-[7px]' : 'max-w-[36px] text-[7.5px]',
          )}
        >
          {subLabel}
        </span>
      </div>
    </div>
  );
}
