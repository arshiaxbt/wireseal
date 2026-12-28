'use client';
// SPDX-License-Identifier: AGPL-3.0-only

import { AnimatePresence, motion } from 'motion/react';
import { SPRING_CONTROL, fadeMotion } from '@/lib/motion';
import { useReducedMotion } from '@/hooks/use-reduced-motion';
import * as React from 'react';
import { CopyButton } from './copy-button';
import { cn } from '@/lib/utils';

export function navigateSnippetTabs(event: React.KeyboardEvent<HTMLButtonElement>) {
  const button = event.currentTarget;
  const tabs = Array.from(
    button.closest('[role=tablist]')?.querySelectorAll<HTMLButtonElement>('[role=tab]') ?? [],
  );
  const index = tabs.indexOf(button);
  if (index < 0) return;
  const step = getComputedStyle(button).direction === 'rtl' ? -1 : 1;
  let next;
  switch (event.key) {
    case 'Home':
      next = 0;
      break;
    case 'End':
      next = tabs.length - 1;
      break;
    case 'ArrowLeft':
      next = (index - step + tabs.length) % tabs.length;
      break;
    case 'ArrowRight':
      next = (index + step + tabs.length) % tabs.length;
      break;
    default:
      return;
  }
  event.preventDefault();
  tabs[next]?.focus();
  tabs[next]?.click();
}

export interface CodeSnippetTab {
  readonly id: string;
  readonly label: string;
  readonly code: string;
  readonly caption?: string;
}

export function CodeSnippetTabs({
  tabs,
  ariaLabel = 'Code examples',
  className,
}: {
  readonly tabs: readonly CodeSnippetTab[];
  readonly ariaLabel?: string;
  readonly className?: string;
}) {
  const id = React.useId();
  const reduced = useReducedMotion();
  const [activeId, setActiveId] = React.useState(tabs[0]?.id ?? '');
  const activeTab = tabs.find((tab) => tab.id === activeId) ?? tabs[0];

  if (!activeTab) return null;

  return (
    <div
      className={cn('min-w-0 overflow-hidden rounded-xl border border-border bg-inset', className)}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-surface px-3 py-1.5">
        <div role="tablist" aria-label={ariaLabel} className="flex flex-wrap items-center gap-1">
          {tabs.map((tab) => {
            const isSelected = tab.id === activeTab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={isSelected}
                tabIndex={isSelected ? 0 : -1}
                onKeyDown={navigateSnippetTabs}
                id={`${id}-${tab.id}`}
                aria-controls={id}
                onClick={() => setActiveId(tab.id)}
                className={cn(
                  'instrument-press relative isolate cursor-pointer rounded-md px-2.5 py-1 font-mono text-[11px] transition-colors',
                  isSelected ? 'text-foreground' : 'text-muted-foreground hover:text-foreground',
                )}
              >
                {isSelected && (
                  <motion.span
                    layoutId={id}
                    transition={SPRING_CONTROL}
                    className="absolute inset-0 -z-10 rounded-md bg-background shadow-xs ring-1 ring-border"
                  />
                )}
                {tab.label}
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-2">
          {activeTab.caption && (
            <span
              dir="ltr"
              className="hidden font-mono text-[10px] text-muted-foreground sm:inline"
            >
              {activeTab.caption}
            </span>
          )}
          <CopyButton value={activeTab.code} />
        </div>
      </div>

      <div id={id} role="tabpanel" aria-labelledby={`${id}-${activeTab.id}`}>
        <AnimatePresence mode="wait" initial={false}>
          <motion.pre
            key={activeTab.id}
            {...fadeMotion(reduced)}
            dir="ltr"
            tabIndex={0}
            aria-label={`${activeTab.label} code snippet`}
            className="overflow-x-auto p-4 font-mono text-[11.5px] leading-relaxed text-secondary-foreground"
          >
            <code>{activeTab.code}</code>
          </motion.pre>
        </AnimatePresence>
      </div>
    </div>
  );
}
