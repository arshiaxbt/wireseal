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
      {/* Sculptural 3-tone isometric faceted hexagon (Emerald-Core Seal Prism) */}
      <polygon points="32,6 55,19 32,32 9,19" fill="currentColor" fillOpacity="0.16" />
      <polygon points="9,19 32,32 32,58 9,45" fill="currentColor" fillOpacity="0.44" />
      <polygon points="55,19 55,45 32,58 32,32" fill="currentColor" fillOpacity="0.16" />
      {/* Forward interlocking folded prism silhouette */}
      <polygon points="9,19 22,11.5 32,32 42,11.5 55,19 32,58" fill="currentColor" />
      {/* Surgical Wireseal emerald cryptographic interior seal facets */}
      <polygon points="32,32 19,24.5 32,17" fill="#059669" fillOpacity="0.88" />
      <polygon points="32,32 45,24.5 32,48" fill="#10B981" />
      <polygon className="seal-breathe" points="32,32 45,24.5 32,48" fill="#34D399" />
    </svg>
  );
}
