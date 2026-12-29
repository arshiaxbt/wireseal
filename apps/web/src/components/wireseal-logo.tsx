// SPDX-License-Identifier: AGPL-3.0-only

import { SEAL_LEFT, SEAL_RIGHT } from '@/lib/seal-geometry';

export function WiresealLogo({
  size = 32,
  className,
  verifiedPulse = false,
}: {
  readonly size?: number;
  readonly className?: string;
  readonly verifiedPulse?: boolean;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      fill="none"
      aria-hidden="true"
      className={className ? `shrink-0 ${className}` : 'shrink-0'}
    >
      {/* L5 · Stepped Harness Seal: two precision-machined interlocking brackets */}
      <path d={SEAL_LEFT} fill="currentColor" />
      <path d={SEAL_RIGHT} fill="currentColor" />
      {/* Surgical Wireseal emerald cryptographic diamond core */}
      <rect x="28" y="28" width="8" height="8" transform="rotate(45 32 32)" fill="#10B981" />
      <rect
        className="seal-breathe"
        style={{ animationDuration: '3.4s', animationTimingFunction: 'ease-in-out' }}
        x="28"
        y="28"
        width="8"
        height="8"
        transform="rotate(45 32 32)"
        fill="#50E4B0"
      />
      {verifiedPulse && (
        <rect
          x="28"
          y="28"
          width="8"
          height="8"
          transform="rotate(45 32 32)"
          fill="#E0FFF3"
          opacity="0"
          className="motion-reduce:hidden"
        >
          <animate
            attributeName="opacity"
            values="0;1;0"
            keyTimes="0;0.25;1"
            dur="650ms"
            repeatCount="1"
          />
        </rect>
      )}
    </svg>
  );
}
