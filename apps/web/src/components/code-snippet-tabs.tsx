'use client';
// SPDX-License-Identifier: AGPL-3.0-only

import * as React from 'react';
import { CopyButton } from './copy-button';
import { cn } from '@/lib/utils';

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
  const [activeId, setActiveId] = React.useState(tabs[0]?.id ?? '');
  const activeTab = tabs.find((tab) => tab.id === activeId) ?? tabs[0];

  if (!activeTab) return null;

  return (
    <div
      className={cn(
        'min-w-0 overflow-hidden rounded-xl border border-border bg-inset',
        className,
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-surface px-3 py-1.5">
        <div
          role="tablist"
          aria-label={ariaLabel}
          className="flex flex-wrap items-center gap-1"
        >
          {tabs.map((tab) => {
            const isSelected = tab.id === activeTab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={isSelected}
                onClick={() => setActiveId(tab.id)}
                className={cn(
                  'cursor-pointer rounded-md px-2.5 py-1 font-mono text-[11px] transition-colors',
                  isSelected
                    ? 'bg-background font-semibold text-foreground shadow-xs ring-1 ring-border'
                    : 'text-muted-foreground hover:text-foreground',
                )}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-2">
          {activeTab.caption && (
            <span dir="ltr" className="hidden font-mono text-[10px] text-muted-foreground sm:inline">
              {activeTab.caption}
            </span>
          )}
          <CopyButton value={activeTab.code} label="Copy" copiedLabel="Copied" />
        </div>
      </div>

      <pre
        dir="ltr"
        tabIndex={0}
        aria-label={`${activeTab.label} code snippet`}
        className="overflow-x-auto p-4 font-mono text-[11.5px] leading-relaxed text-secondary-foreground"
      >
        <code>{activeTab.code}</code>
      </pre>
    </div>
  );
}
