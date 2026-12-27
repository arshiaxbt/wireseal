'use client';
// SPDX-License-Identifier: AGPL-3.0-only

import * as React from 'react';
import { Check, Copy } from 'lucide-react';
import { cn } from '@/lib/utils';

export interface CopyButtonProps {
  readonly value: string;
  readonly label?: string;
  readonly copiedLabel?: string;
  readonly className?: string;
  readonly iconOnly?: boolean;
  readonly ariaLabel?: string;
  readonly variant?: 'default' | 'primary';
  readonly onCopied?: () => void;
}

export function CopyButton({
  value,
  label = 'Copy',
  copiedLabel = 'Copied',
  className,
  iconOnly = false,
  ariaLabel,
  variant = 'default',
  onCopied,
}: CopyButtonProps) {
  const [copied, setCopied] = React.useState(false);
  const timerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  React.useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  async function handleCopy(event: React.MouseEvent<HTMLButtonElement>) {
    event.stopPropagation();
    try {
      await navigator.clipboard.writeText(value);
      setCopied(true);
      onCopied?.();
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => setCopied(false), 1500);
    } catch {
      // Fallback copy for restricted clipboards
      const textarea = document.createElement('textarea');
      textarea.value = value;
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand('copy');
      document.body.removeChild(textarea);
      setCopied(true);
      onCopied?.();
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => setCopied(false), 1500);
    }
  }

  const isPrimary = variant === 'primary';

  return (
    <button
      type="button"
      onClick={handleCopy}
      aria-label={ariaLabel ?? (copied ? copiedLabel : label)}
      className={cn(
        'inline-flex shrink-0 cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-md border px-2 py-1 text-[11px] font-medium instrument-press',
        isPrimary
          ? 'border-transparent bg-primary text-primary-foreground hover:opacity-90'
          : 'border-border bg-transparent text-muted-foreground hover:border-border-strong hover:bg-surface hover:text-foreground',
        !isPrimary && copied && 'border-verified-border text-verified',
        iconOnly && 'size-7 p-0',
        className,
      )}
    >
      <span className="relative inline-flex size-3.5 items-center justify-center" aria-hidden="true">
        <Copy
          className={cn(
            'absolute size-3.5 transition-[transform,opacity] duration-150 motion-reduce:transition-none',
            copied ? 'scale-75 opacity-0' : 'scale-100 opacity-100',
          )}
        />
        <Check
          className={cn(
            'absolute size-3.5 transition-[transform,opacity] duration-150 motion-reduce:transition-none',
            isPrimary ? 'text-current' : 'text-verified',
            copied ? 'scale-100 opacity-100' : 'scale-75 opacity-0',
          )}
        />
      </span>
      {!iconOnly && <span>{copied ? copiedLabel : label}</span>}
      <span className="sr-only" aria-live="polite">
        {copied ? copiedLabel : ''}
      </span>
    </button>
  );
}
