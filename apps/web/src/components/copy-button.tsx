'use client';
// SPDX-License-Identifier: AGPL-3.0-only

import * as React from 'react';
import { AlertCircle, Check, Copy } from 'lucide-react';
import { useClipboardFeedback } from '@/hooks/use-clipboard-feedback';
import { useI18n } from '@/lib/i18n/context';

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

const cx = (...parts: Array<string | false | null | undefined>) => parts.filter(Boolean).join(' ');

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
  const extra = className ?? '';

  const hasRounded = /\brounded-/.test(extra);
  const hasBorderColor = /\bborder-(?!\d)/.test(extra);
  const hasBg = /\bbg-/.test(extra);
  const hasTextColor = /\btext-(?:foreground|muted-foreground|secondary-foreground|primary-foreground|verified|degraded|failed|current|white|black)\b/.test(extra);
  const hasPadding = /\bp[xy]?-\d/.test(extra);
  const hasSize = /\bsize-\d/.test(extra);
  const hasTextSize = /\btext-\[|\btext-(?:xs|sm|base|lg)\b/.test(extra);

  const toneClass = isPrimary
    ? cx(!hasBg && 'bg-primary hover:opacity-90', !hasBorderColor && 'border-transparent', !hasTextColor && 'text-primary-foreground')
    : cx(
        !hasBorderColor && (copied ? 'border-verified-border' : failed ? 'border-degraded-border' : 'border-border hover:border-border-strong'),
        !hasBg && 'bg-transparent hover:bg-surface',
        !hasTextColor && (copied ? 'text-verified' : failed ? 'text-degraded' : 'text-muted-foreground hover:text-foreground'),
      );

  return (
    <button
      type="button"
      onClick={(e) => void handleCopy(e)}
      aria-label={ariaLabel ?? (copied ? copiedLabel : failed ? failedLabel : label)}
      title={failed ? failedLabel : undefined}
      className={cx(
        'inline-flex shrink-0 cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap border font-medium instrument-press',
        !hasRounded && 'rounded-md',
        !hasTextSize && 'text-[11px]',
        iconOnly ? cx(!hasSize && 'size-7', 'p-0') : !hasPadding && 'px-2 py-1',
        toneClass,
        extra,
      )}
    >
      <span
        className="relative inline-flex size-3.5 items-center justify-center"
        aria-hidden="true"
      >
        <span
          className={cx(
            'absolute inline-flex transition-[opacity,transform] duration-150 ease-out motion-reduce:transition-none',
            copied || failed ? 'scale-[0.72] opacity-0' : 'scale-100 opacity-100',
          )}
        >
          <Copy className="size-3.5" />
        </span>
        <span
          className={cx(
            'absolute inline-flex transition-[opacity,transform] duration-150 ease-out motion-reduce:transition-none',
            isPrimary ? 'text-current' : 'text-verified',
            copied ? 'scale-100 opacity-100' : 'scale-[0.72] opacity-0',
          )}
        >
          <Check className="size-3.5" />
        </span>
        <span
          className={cx(
            'absolute inline-flex text-degraded transition-[opacity,transform] duration-150 ease-out motion-reduce:transition-none',
            failed ? 'scale-100 opacity-100' : 'scale-[0.72] opacity-0',
          )}
        >
          <AlertCircle className="size-3.5" />
        </span>
      </span>
      {!iconOnly && (
        <span className="relative grid min-w-0">
          <span
            dir="auto"
            className={cx('col-start-1 row-start-1 truncate', (copied || failed) && 'invisible')}
          >
            {label}
          </span>
          <span
            aria-hidden="true"
            className={cx('col-start-1 row-start-1 truncate', !copied && 'invisible')}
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
