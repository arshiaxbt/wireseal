// SPDX-License-Identifier: AGPL-3.0-only
import type { ReactNode } from 'react';
import { OpticalSilkCanvas } from './optical-silk-canvas';

export function WorkspaceHeaderStrip({
  title,
  seed,
  metadata,
  children,
}: {
  readonly title: ReactNode;
  readonly seed: number;
  readonly metadata?: ReactNode;
  readonly children?: ReactNode;
}) {
  return (
    <header
      data-workspace-strip=""
      aria-labelledby="workspace-title"
      className="@container/strip relative isolate overflow-hidden rounded-2xl border border-border bg-surface"
    >
      <OpticalSilkCanvas
        seed={seed}
        className="pointer-events-none absolute inset-0 block h-full w-full"
      />
      <div
        aria-hidden="true"
        className="silk-contrast pointer-events-none absolute inset-0 rounded-[inherit] shadow-[var(--inset-highlight)]"
      />
      <div className="relative z-10 flex min-h-[68px] min-w-0 flex-wrap items-center justify-between gap-2 px-3 @sm/strip:gap-4 @sm/strip:px-4 py-4 sm:min-h-[76px] sm:px-6 sm:py-5">
        <div className="flex min-w-0 flex-wrap items-center gap-3">
          <h1
            id="workspace-title"
            className="truncate text-xl @xs/strip:text-2xl font-semibold leading-tight tracking-[-0.025em] text-foreground sm:text-[26px]"
          >
            {title}
          </h1>
          {metadata}
        </div>
        {children && <div className="flex shrink-0 items-center gap-2.5">{children}</div>}
      </div>
    </header>
  );
}

// Keep the accessible name aligned with whichever visible label fits the strip (WCAG 2.5.3).
export function StripActionLabel({ short, children }: { short: string; children: ReactNode }) {
  return (
    <>
      <span className="@min-[26rem]/strip:hidden">{short}</span>
      <span className="hidden @min-[26rem]/strip:inline">{children}</span>
    </>
  );
}

export function ConsoleSkeleton() {
  return (
    <div aria-busy="true" className="min-h-[calc(100dvh-8rem)] space-y-6 motion-safe:animate-pulse">
      <div className="ms-auto h-4 w-44 rounded-full bg-surface-hover" />
      <div className="h-10 border-b border-border" />
      <div className="h-48 rounded-2xl border border-border bg-surface" />
    </div>
  );
}
