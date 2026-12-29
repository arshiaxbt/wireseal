'use client';
// SPDX-License-Identifier: AGPL-3.0-only

import * as React from 'react';
import Link from 'next/link';
import { AlertTriangle, Home, RotateCcw } from 'lucide-react';
import { useReportBoundaryError } from '@/hooks/use-report-boundary-error';

export default function GlobalRouteError({
  error,
  reset,
}: {
  readonly error: Error & { digest?: string };
  readonly reset: () => void;
}) {
  useReportBoundaryError(error, 'route-error-boundary');

  return (
    <div className="mx-auto flex min-h-[70dvh] w-full max-w-lg flex-col items-center justify-center p-6 text-center">
      <div className="w-full space-y-4 rounded-2xl border border-failed-border bg-surface p-6 backdrop-blur-xl">
        <div className="mx-auto flex size-11 items-center justify-center rounded-xl border border-failed-border bg-failed-bg text-failed">
          <AlertTriangle className="size-5" />
        </div>

        <div className="space-y-1.5">
          <h1 className="text-xl font-semibold tracking-[-0.025em] text-foreground">
            Something went wrong
          </h1>
          <p className="text-xs leading-relaxed text-muted-foreground">
            This page couldn’t load. Try again or return to Models.
          </p>
        </div>

        <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
          <button
            type="button"
            onClick={reset}
            className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full bg-primary px-4 text-xs font-semibold text-primary-foreground hover:opacity-90 instrument-press"
          >
            <RotateCcw className="size-3.5" />
            <span>Try Again</span>
          </button>
          <Link
            href="/models"
            className="inline-flex h-9 items-center gap-1.5 rounded-full border border-border-strong bg-inset px-4 text-xs font-medium text-foreground hover:bg-surface-hover instrument-press"
          >
            <Home className="size-3.5" />
            <span>Back to Models</span>
          </Link>
        </div>
      </div>
    </div>
  );
}
