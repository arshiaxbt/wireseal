'use client';
// SPDX-License-Identifier: AGPL-3.0-only

import * as React from 'react';
import { Check, Copy } from 'lucide-react';
import { useClipboardFeedback } from '@/hooks/use-clipboard-feedback';
import { cn } from '@/lib/utils';

export interface CopyInlineCodeProps {
  readonly value: string;
  readonly className?: string;
  readonly ariaLabel?: string;
}

/**
 * Click-to-copy inline monospace identifier chip. Eliminates dead clicks on
 * model slugs, aliases, and upstream route IDs that visually read as interactive.
 */
export function CopyInlineCode({ value, className, ariaLabel }: CopyInlineCodeProps) {
  const { status, copy } = useClipboardFeedback(value);
  const copied = status === 'copied';
  const failed = status === 'failed';

  return (
    <button
      type="button"
      dir="ltr"
      onClick={() => void copy(value)}
      title={copied ? 'Copied' : failed ? 'Select and copy manually' : `Click to copy ${value}`}
      aria-label={ariaLabel ?? (copied ? `Copied ${value}` : `Copy ${value}`)}
      className={cn(
        'group/copy inline-flex max-w-full cursor-pointer items-center gap-1.5 rounded border px-1.5 py-0.5 text-start font-mono transition-colors instrument-press',
        copied
          ? 'border-verified-border bg-verified-bg/60 text-verified'
          : failed
            ? 'border-degraded-border bg-degraded-bg/50 text-degraded'
            : 'border-border bg-inset text-foreground hover:border-border-strong hover:bg-surface-hover',
        className,
      )}
    >
      <span className="min-w-0 wrap-anywhere">{value}</span>
      {copied ? (
        <Check className="size-3 shrink-0 text-verified" aria-hidden="true" />
      ) : (
        <Copy
          className="size-3 shrink-0 text-muted-foreground opacity-60 transition-opacity group-hover/copy:opacity-100"
          aria-hidden="true"
        />
      )}
      <span className="sr-only" aria-live="polite">
        {copied ? 'Copied' : failed ? 'Copy failed' : ''}
      </span>
    </button>
  );
}
