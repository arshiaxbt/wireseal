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
      <rect
        x="2.5"
        y="2.5"
        width="35"
        height="35"
        rx="10"
        stroke="currentColor"
        strokeOpacity="0.22"
        strokeWidth="1.35"
      />
      <path
        className="logo-wire"
        d="M10 15.5L15.4 27.5L20 18.2L24.6 27.5L30 15.5"
        stroke="currentColor"
        strokeWidth="2.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle className="seal-breathe" cx="20" cy="11" r="2.3" fill="#10B981" />
      <circle cx="20" cy="11" r="2.2" fill="#10B981" />
    </svg>
  );
}
