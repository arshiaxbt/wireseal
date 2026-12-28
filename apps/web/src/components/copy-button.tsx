'use client';
// SPDX-License-Identifier: AGPL-3.0-only

import * as React from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { AlertCircle, Check, Copy } from 'lucide-react';
import { copyTextReliable } from '@/lib/clipboard';
import { SPRING_CONTROL } from '@/lib/motion';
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
  const reduceMotion = useReducedMotion();
  const [status, setStatus] = React.useState<'idle' | 'copied' | 'failed'>('idle');
  const timerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  React.useEffect(() => {
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, []);

  async function handleCopy(event: React.MouseEvent<HTMLButtonElement>) {
    event.stopPropagation();
    const res = await copyTextReliable(value);
    if (timerRef.current) clearTimeout(timerRef.current);

    if (res.ok) {
      setStatus('copied');
      onCopied?.();
      timerRef.current = setTimeout(() => setStatus('idle'), 1600);
      return;
    }

    setStatus('failed');
    timerRef.current = setTimeout(() => setStatus('idle'), 2600);
  }

  const copied = status === 'copied';
  const failed = status === 'failed';
  const isPrimary = variant === 'primary';
  const failedLabel = 'Select & copy';
  const liveAnnouncement = copied ? copiedLabel : failed ? 'Copy blocked — select text manually' : '';

  return (
    <button
      type="button"
      onClick={(e) => void handleCopy(e)}
      aria-label={ariaLabel ?? (copied ? copiedLabel : failed ? failedLabel : label)}
      title={failed ? 'Clipboard unavailable — select and copy manually' : undefined}
      className={cn(
        'inline-flex shrink-0 cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-md border px-2 py-1 text-[11px] font-medium instrument-press',
        isPrimary
          ? 'border-transparent bg-primary text-primary-foreground hover:opacity-90'
          : 'border-border bg-transparent text-muted-foreground hover:border-border-strong hover:bg-surface hover:text-foreground',
        !isPrimary && copied && 'border-verified-border text-verified',
        !isPrimary && failed && 'border-degraded-border text-degraded',
        iconOnly && 'size-7 p-0',
        className,
      )}
    >
      <span className="relative inline-flex size-3.5 items-center justify-center" aria-hidden="true">
        <motion.span
          initial={false}
          animate={{
            opacity: copied || failed ? 0 : 1,
            scale: copied || failed ? 0.72 : 1,
          }}
          transition={reduceMotion ? { duration: 0.01 } : SPRING_CONTROL}
          className="absolute inline-flex"
        >
          <Copy className="size-3.5" />
        </motion.span>
        <motion.span
          initial={false}
          animate={{
            opacity: copied ? 1 : 0,
            scale: copied ? 1 : 0.72,
          }}
          transition={reduceMotion ? { duration: 0.01 } : SPRING_CONTROL}
          className={cn('absolute inline-flex', isPrimary ? 'text-current' : 'text-verified')}
        >
          <Check className="size-3.5" />
        </motion.span>
        <motion.span
          initial={false}
          animate={{
            opacity: failed ? 1 : 0,
            scale: failed ? 1 : 0.72,
          }}
          transition={reduceMotion ? { duration: 0.01 } : SPRING_CONTROL}
          className="absolute inline-flex text-degraded"
        >
          <AlertCircle className="size-3.5" />
        </motion.span>
      </span>
      {!iconOnly && <span>{copied ? copiedLabel : failed ? failedLabel : label}</span>}
      <span className="sr-only" aria-live="polite">
        {liveAnnouncement}
      </span>
    </button>
  );
}
