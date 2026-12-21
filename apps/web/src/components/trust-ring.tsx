import { cn } from '@/lib/utils';

export interface TrustRingProps {
  readonly score: number;
  readonly subLabel: string;
  readonly className?: string;
}

export function TrustRing({ score, subLabel, className }: TrustRingProps) {
  const radius = 20;
  const circumference = 2 * Math.PI * radius;
  const clamped = Math.max(0, Math.min(100, score));
  const offset = circumference * (1 - clamped / 100);

  return (
    <div
      className={cn('relative flex size-12 shrink-0 items-center justify-center', className)}
      title={`T1 Audited Trust Score: ${clamped}/100 (${subLabel})`}
    >
      <svg className="size-12 -rotate-90" viewBox="0 0 50 50" fill="none" aria-hidden="true">
        <circle
          cx="25"
          cy="25"
          r={radius}
          stroke="currentColor"
          strokeOpacity="0.11"
          strokeWidth="2.8"
        />
        <circle
          className="ring-progress"
          cx="25"
          cy="25"
          r={radius}
          stroke="#10B981"
          strokeWidth="2.8"
          strokeLinecap="round"
          strokeDasharray={circumference.toFixed(1)}
          strokeDashoffset={offset.toFixed(1)}
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center leading-none">
        <span className="font-mono text-[10px] font-semibold text-verified tabular-nums">✓</span>
        <span className="mt-0.5 font-mono text-[8.5px] opacity-65 tabular-nums">{subLabel}</span>
      </div>
    </div>
  );
}
