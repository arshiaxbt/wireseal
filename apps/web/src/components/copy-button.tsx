'use client';
// SPDX-License-Identifier: AGPL-3.0-only

import * as React from 'react';
import { motion, useReducedMotion } from 'motion/react';
import { AlertCircle, Check, Copy } from 'lucide-react';
import { useClipboardFeedback } from '@/hooks/use-clipboard-feedback';
import { useI18n } from '@/lib/i18n/context';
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
  label: customLabel,
  copiedLabel: customCopiedLabel,
  className,
  iconOnly = false,
  ariaLabel,
  variant = 'default',
  onCopied,
}: CopyButtonProps) {
  const reduceMotion = useReducedMotion();
  const { t } = useI18n();
  const { status, copy } = useClipboardFeedback(value);
  const label = customLabel ?? t.common.copy;
  const copiedLabel = customCopiedLabel ?? t.common.copied;
  async function handleCopy(event: React.MouseEvent<HTMLButtonElement>) {
    event.stopPropagation();
    if (await copy(value)) onCopied?.();
  }

  const copied = status === 'copied';
  const failed = status === 'failed';
  const isPrimary = variant === 'primary';
  const failedLabel = t.workspace.copyError;
  const liveAnnouncement = copied ? copiedLabel : failed ? failedLabel : '';

  return (
    <button
      type="button"
      onClick={(e) => void handleCopy(e)}
      aria-label={ariaLabel ?? (copied ? copiedLabel : failed ? failedLabel : label)}
      title={failed ? failedLabel : undefined}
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
      <span
        className="relative inline-flex size-3.5 items-center justify-center"
        aria-hidden="true"
      >
        <motion.span
          initial={false}
          animate={{
            opacity: copied || failed ? 0 : 1,
            transform: copied || failed ? 'scale(0.72)' : 'scale(1)',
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
            transform: copied ? 'scale(1)' : 'scale(0.72)',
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
            transform: failed ? 'scale(1)' : 'scale(0.72)',
          }}
          transition={reduceMotion ? { duration: 0.01 } : SPRING_CONTROL}
          className="absolute inline-flex text-degraded"
        >
          <AlertCircle className="size-3.5" />
        </motion.span>
      </span>
      {!iconOnly && (
        <span className="relative grid min-w-0">
          <span
            dir="auto"
            className={cn('col-start-1 row-start-1 truncate', (copied || failed) && 'invisible')}
          >
            {label}
          </span>
          <span
            aria-hidden="true"
            className={cn('col-start-1 row-start-1 truncate', !copied && 'invisible')}
          >
            {copiedLabel}
          </span>
          {failed && <span className="absolute inset-0 truncate">{failedLabel}</span>}
        </span>
      )}
      <span className="sr-only" aria-live="polite">
        {liveAnnouncement}
      </span>
    </button>
  );
}
