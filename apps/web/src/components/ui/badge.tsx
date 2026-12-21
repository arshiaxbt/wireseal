// SPDX-License-Identifier: AGPL-3.0-only
import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@/lib/utils';

const badgeVariants = cva(
  'inline-flex items-center gap-1 rounded-[4px] border px-1.5 py-0.5 text-[11px] font-medium leading-none whitespace-nowrap',
  {
    variants: {
      variant: {
        neutral: 'border-border bg-surface text-secondary-foreground',
        outline: 'border-border bg-transparent text-muted-foreground',
        verified: 'border-verified-border bg-verified-bg text-verified',
        degraded: 'border-degraded-border bg-degraded-bg text-degraded',
        failed: 'border-failed-border bg-failed-bg text-failed',
      },
    },
    defaultVariants: {
      variant: 'neutral',
    },
  },
);

export interface BadgeProps
  extends React.HTMLAttributes<HTMLSpanElement>,
    VariantProps<typeof badgeVariants> {}

export function Badge({ className, variant, ...props }: BadgeProps) {
  return <span className={cn(badgeVariants({ variant }), className)} {...props} />;
}
