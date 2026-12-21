// SPDX-License-Identifier: AGPL-3.0-only
import { cn } from '@/lib/utils';

export function WiresealLogo({
  size = 32,
  className,
}: {
  readonly size?: number;
  readonly className?: string;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 40 40"
      fill="none"
      aria-hidden="true"
      className={cn('shrink-0', className)}
    >
      <path
        className="logo-wire"
        d="M7 33L33 7"
        stroke="currentColor"
        strokeOpacity="0.45"
        strokeWidth="2"
        strokeLinecap="round"
      />
      <path
        d="M13 13H27V27H13V13Z"
        fill="currentColor"
        fillOpacity="0.06"
        stroke="currentColor"
        strokeWidth="2.1"
        strokeLinejoin="round"
      />
      <path
        d="M15.5 24.5L24.5 15.5"
        stroke="#10B981"
        strokeWidth="2.6"
        strokeLinecap="round"
      />
      <circle className="seal-breathe" cx="20" cy="20" r="2.5" fill="#10B981" />
      <circle cx="20" cy="20" r="2.5" fill="#10B981" />
    </svg>
  );
}
