'use client';
// SPDX-License-Identifier: AGPL-3.0-only

import * as React from 'react';
import { AlertTriangle, Home, RotateCcw } from 'lucide-react';
import { useBoundaryRecovery } from '@/hooks/use-report-boundary-error';

export default function GlobalRouteError({
  error,
  reset,
}: {
  readonly error: Error & { digest?: string };
  readonly reset: () => void;
}) {
  const recovery = useBoundaryRecovery(error, 'route-error-boundary', reset);

  return (
    <div lang={recovery.locale} dir={recovery.dir} className="mx-auto flex min-h-[70dvh] w-full max-w-lg flex-col items-center justify-center p-6 text-center">
      <div className="w-full space-y-4 rounded-2xl border border-failed-border bg-surface p-6 backdrop-blur-xl">
        <div className="mx-auto flex size-11 items-center justify-center rounded-xl border border-failed-border bg-failed-bg text-failed">
          <AlertTriangle className="size-5" />
        </div>

        <div className="space-y-1.5">
          <h1 className="text-xl font-semibold tracking-[-0.025em] text-foreground">
            {recovery.title}
          </h1>
          <p className="text-xs leading-relaxed text-muted-foreground">
            {recovery.message}
          </p>
        </div>

        <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
          <button
            type="button"
            onClick={recovery.onRetry}
            className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full bg-primary px-4 text-xs font-semibold text-primary-foreground hover:opacity-90 instrument-press"
          >
            <RotateCcw className="size-3.5" />
            <span>{recovery.label}</span>
          </button>
          <a
            href={recovery.href}
            className="inline-flex h-9 items-center gap-1.5 rounded-full border border-border-strong bg-inset px-4 text-xs font-medium text-foreground hover:bg-surface-hover instrument-press"
          >
            <Home className="size-3.5" />
            <span>{recovery.back}</span>
          </a>
        </div>
      </div>
    </div>
  );
}
