'use client';
// SPDX-License-Identifier: AGPL-3.0-only
import * as React from 'react';
import { Eye } from 'lucide-react';
import { motion } from 'motion/react';
import { useReducedMotion } from '@/hooks/use-reduced-motion';
import { estimateCompactSavings, previewPrompt } from '@/lib/prompt-xray';

interface PreviewProps {
  readonly draft: string;
  readonly redact: boolean;
  readonly compact: boolean;
  readonly history: readonly { readonly content: string }[];
  readonly altHeld: boolean;
}

function PreviewBody({ draft, redact, compact, history }: PreviewProps) {
  const reduce = useReducedMotion();
  const parts = React.useMemo(() => previewPrompt(draft), [draft]);
  const savings = React.useMemo(
    () => (compact ? estimateCompactSavings(history) : 0),
    [compact, history],
  );
  return (
    <motion.div
      role="region"
      data-clarity-mask="true"
      data-ph-no-capture=""
      aria-label="Local redaction preview"
      initial={reduce ? false : { opacity: 0, transform: 'translateY(4px)' }}
      animate={{ opacity: 1, transform: 'translateY(0px)' }}
      transition={{ duration: reduce ? 0 : 0.14 }}
      className="absolute inset-x-0 bottom-full z-10 mb-2 space-y-3 rounded-xl border border-border-strong bg-surface-solid p-3 text-xs shadow-xl"
    >
      <div className="flex flex-wrap justify-between gap-1">
        <strong className={redact ? 'text-foreground' : 'text-degraded'}>
          {redact ? ':redact on · Estimated upstream text' : ':redact off · Preview only'}
        </strong>
        {compact && (
          <span className="font-mono text-secondary-foreground">
            :compact · ~{savings} tokens saved in older turns
          </span>
        )}
      </div>
      <div
        dir="auto"
        tabIndex={0}
        className="max-h-[min(26vh,180px)] overflow-y-auto text-sm leading-6 wrap-anywhere whitespace-pre-wrap text-foreground"
      >
        {parts.map(
          (part, index) =>
            part ?? (
              <span
                key={index}
                className="inline-block rounded-full bg-verified-bg px-2 font-mono text-[11px] leading-5 text-verified"
              >
                [REDACTED_KEY]
              </span>
            ),
        )}
      </div>
      <p className="text-[11px] leading-relaxed text-secondary-foreground">
        Draft text only. Wireseal receives the original and masks detected secrets at the edge when
        :redact is on. This local preview can miss secrets.
      </p>
    </motion.div>
  );
}

export function PromptPreview(props: PreviewProps) {
  const [pinned, setPinned] = React.useState(false);
  const [pressed, setPressed] = React.useState(false);
  const pressedAt = React.useRef(0);
  const visible = pinned || pressed || props.altHeld;

  React.useEffect(() => {
    if (!pinned && !pressed) return;
    function close() {
      setPressed(false);
      setPinned(false);
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === 'Escape') close();
    }
    window.addEventListener('keydown', onKey);
    window.addEventListener('blur', close);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('blur', close);
    };
  }, [pinned, pressed]);

  return (
    <div className="relative flex justify-end">
      {visible && <PreviewBody {...props} />}
      <button
        type="button"
        aria-pressed={visible}
        title="Hold Alt in the composer, hold here or tap to toggle"
        onPointerDown={(event) => {
          if (!event.isPrimary || event.button !== 0) return;
          event.currentTarget.setPointerCapture(event.pointerId);
          pressedAt.current = event.timeStamp;
          setPressed(true);
        }}
        onPointerUp={(event) => {
          if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
          setPressed(false);
          if (event.timeStamp - pressedAt.current < 300) setPinned((previous) => !previous);
        }}
        onLostPointerCapture={() => setPressed(false)}
        onClick={(event) => {
          if (event.detail === 0) setPinned((previous) => !previous);
        }}
        className="instrument-press inline-flex h-7 cursor-pointer touch-manipulation items-center gap-1.5 rounded-full border border-border px-2.5 text-[11px] text-secondary-foreground select-none hover:text-foreground aria-pressed:border-verified-border aria-pressed:bg-verified-bg aria-pressed:text-verified"
      >
        <Eye className="size-3.5" aria-hidden="true" />
        See what leaves
        <kbd aria-hidden="true" className="hidden text-[10px] sm:inline">
          Alt
        </kbd>
      </button>
    </div>
  );
}
