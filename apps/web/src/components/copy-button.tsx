'use client';
// SPDX-License-Identifier: AGPL-3.0-only

import * as React from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { Check, Copy } from 'lucide-react';
import { EASE_OUT } from '@/lib/motion';
import { cn } from '@/lib/utils';

export interface CopyButtonProps {
  readonly value: string;
  readonly label?: string;
  readonly copiedLabel?: string;
  readonly className?: string;
  readonly iconOnly?: boolean;
  readonly ariaLabel?: string;
}

export function CopyButton({
  value,
  label = 'Copy',
  copiedLabel = 'Copied',
  className,
  iconOnly = false,
  ariaLabel,
}: CopyButtonProps) {
  const [copied, setCopied] = React.useState(false);
  const timerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const reduceMotion = useReducedMotion();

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
      if (timerRef.current) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => setCopied(false), 1500);
    }
  }

  return (
    <button
      type="button"
      onClick={handleCopy}
      aria-label={ariaLabel ?? (copied ? copiedLabel : label)}
      className={cn(
        'inline-flex shrink-0 cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-md border border-border bg-transparent px-2 py-1 text-[11px] font-medium text-muted-foreground hover:border-border-strong hover:bg-surface hover:text-foreground instrument-press',
        copied && 'border-verified-border text-verified',
        iconOnly && 'size-7 p-0',
        className,
      )}
    >
      <span className="relative inline-flex size-3.5 items-center justify-center">
        <AnimatePresence mode="popLayout" initial={false}>
          {copied ? (
            <motion.span
              key="check"
              initial={
                reduceMotion
                  ? { opacity: 0 }
                  : {
                      opacity: 0,
                      transform: 'rotate(-20deg) scale(0.8)',
                      filter: 'blur(1.5px)',
                    }
              }
              animate={{
                opacity: 1,
                transform: 'rotate(0deg) scale(1)',
                filter: 'blur(0px)',
                transition: { duration: reduceMotion ? 0.08 : 0.16, ease: EASE_OUT },
              }}
              exit={
                reduceMotion
                  ? { opacity: 0, transition: { duration: 0.06 } }
                  : {
                      opacity: 0,
                      transform: 'rotate(16deg) scale(0.82)',
                      filter: 'blur(1.5px)',
                      transition: { duration: 0.12, ease: EASE_OUT },
                    }
              }
              className="inline-flex items-center justify-center text-verified"
            >
              <Check className="size-3.5" />
            </motion.span>
          ) : (
            <motion.span
              key="copy"
              initial={
                reduceMotion
                  ? { opacity: 0 }
                  : {
                      opacity: 0,
                      transform: 'scale(0.84)',
                      filter: 'blur(1.5px)',
                    }
              }
              animate={{
                opacity: 1,
                transform: 'scale(1)',
                filter: 'blur(0px)',
                transition: { duration: reduceMotion ? 0.08 : 0.16, ease: EASE_OUT },
              }}
              exit={
                reduceMotion
                  ? { opacity: 0, transition: { duration: 0.06 } }
                  : {
                      opacity: 0,
                      transform: 'scale(0.84)',
                      filter: 'blur(1.5px)',
                      transition: { duration: 0.12, ease: EASE_OUT },
                    }
              }
              className="inline-flex items-center justify-center"
            >
              <Copy className="size-3.5" />
            </motion.span>
          )}
        </AnimatePresence>
      </span>
      {!iconOnly && (
        <span className="relative inline-flex items-center">
          <AnimatePresence mode="popLayout" initial={false}>
            <motion.span
              key={copied ? 'copied' : 'copy'}
              initial={
                reduceMotion
                  ? { opacity: 0 }
                  : { opacity: 0, transform: 'translateY(2px)', filter: 'blur(1.5px)' }
              }
              animate={{
                opacity: 1,
                transform: 'translateY(0px)',
                filter: 'blur(0px)',
                transition: { duration: reduceMotion ? 0.08 : 0.16, ease: EASE_OUT },
              }}
              exit={
                reduceMotion
                  ? { opacity: 0, transition: { duration: 0.06 } }
                  : {
                      opacity: 0,
                      transform: 'translateY(-2px)',
                      filter: 'blur(1.5px)',
                      transition: { duration: 0.11, ease: EASE_OUT },
                    }
              }
            >
              {copied ? copiedLabel : label}
            </motion.span>
          </AnimatePresence>
        </span>
      )}
    </button>
  );
}
