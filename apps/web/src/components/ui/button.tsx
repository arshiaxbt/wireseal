// SPDX-License-Identifier: AGPL-3.0-only
import * as React from 'react';
import { cva, type VariantProps } from 'class-variance-authority';
import { cn } from '@/lib/utils';

const buttonVariants = cva(
  'inline-flex shrink-0 cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-md text-xs font-medium tracking-[-0.01em] instrument-press select-none disabled:pointer-events-none disabled:opacity-45 [&_svg]:pointer-events-none [&_svg]:size-3.5 [&_svg]:shrink-0',
  {
    variants: {
      variant: {
        primary:
          'bg-primary text-primary-foreground border border-transparent hover:opacity-90',
        outline:
          'bg-transparent text-foreground border border-border hover:bg-surface hover:border-border-strong',
        surface:
          'bg-surface text-foreground border border-border hover:bg-surface-hover hover:border-border-strong',
        ghost:
          'bg-transparent text-muted-foreground border border-transparent hover:bg-surface hover:text-foreground',
        destructive:
          'bg-failed-bg text-failed border border-failed-border hover:opacity-90',
      },
      size: {
        xs: 'h-7 px-2 text-[11px]',
        sm: 'h-8 px-2.5 text-xs',
        md: 'h-9 px-3.5 text-xs',
        icon: 'size-8',
      },
    },
    defaultVariants: {
      variant: 'outline',
      size: 'sm',
    },
  },
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, type = 'button', ...props }, ref) => (
    <button
      ref={ref}
      type={type}
      className={cn(buttonVariants({ variant, size }), className)}
      {...props}
    />
  ),
);

Button.displayName = 'Button';
export { buttonVariants };
