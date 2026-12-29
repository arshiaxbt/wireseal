'use client';
// SPDX-License-Identifier: AGPL-3.0-only

import Link from 'next/link';
import { cn } from '@/lib/utils';

export interface ViewModeTabItem {
  readonly href: string;
  readonly label: string;
  readonly active: boolean;
}

/**
 * Minimalist Swiss hairline 2-tab switcher backed by real `<Link>` navigation so
 * paired routes (Status ↔ Observatory, Verify ↔ Kyoto) stay distinct HTTP 200 URLs.
 */
export function ViewModeTabs({
  ariaLabel,
  items,
  className,
}: {
  readonly ariaLabel: string;
  readonly items: readonly ViewModeTabItem[];
  readonly className?: string;
}) {
  return (
    <nav
      aria-label={ariaLabel}
      className={cn(
        'inline-flex w-fit max-w-full items-center gap-0.5 rounded-full border border-border bg-inset p-0.5 text-xs',
        className,
      )}
    >
      {items.map((item) => (
        <Link
          key={item.href}
          href={item.href}
          prefetch={false}
          aria-current={item.active ? 'page' : undefined}
          className={cn(
            'inline-flex h-8 shrink-0 items-center whitespace-nowrap rounded-full px-3.5 font-medium transition-colors instrument-press',
            item.active
              ? 'bg-background text-foreground shadow-xs ring-1 ring-border'
              : 'text-muted-foreground hover:text-foreground',
          )}
        >
          {item.label}
        </Link>
      ))}
    </nav>
  );
}
