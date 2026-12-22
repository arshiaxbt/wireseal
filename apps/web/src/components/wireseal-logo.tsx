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
      viewBox="0 0 64 64"
      fill="none"
      aria-hidden="true"
      className={cn('shrink-0', className)}
    >
      {/* L5 · Stepped Harness Seal: two precision-machined interlocking brackets */}
      <path d="M12 18C12 14.7 14.7 12 18 12H44L36.5 20.5H20.5V34.5L12 43V18Z" fill="currentColor" />
      <path d="M52 46C52 49.3 49.3 52 46 52H20L27.5 43.5H43.5V29.5L52 21V46Z" fill="currentColor" />
      {/* Surgical Wireseal emerald cryptographic diamond core */}
      <rect x="28" y="28" width="8" height="8" transform="rotate(45 32 32)" fill="#10B981" />
      <rect
        className="seal-breathe"
        x="28"
        y="28"
        width="8"
        height="8"
        transform="rotate(45 32 32)"
        fill="#34D399"
      />
    </svg>
  );
}
