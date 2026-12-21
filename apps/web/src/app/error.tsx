'use client';

import Link from 'next/link';
import { useEffect } from 'react';
import { WiresealLogo } from '@/components/wireseal-logo';

export default function ErrorBoundary({
  error,
  reset,
}: {
  readonly error: Error & { digest?: string };
  readonly reset: () => void;
}) {
  useEffect(() => {
    // Log minimal digest for operator diagnostics without exposing stack traces in UI
    if (error.digest) {
      console.error('Wireseal route error:', error.digest);
    }
  }, [error]);

  return (
    <main className="flex min-h-[72dvh] w-full items-center justify-center px-6 py-16">
      <div className="panel-enter w-full max-w-md rounded-2xl border border-border bg-surface p-8 text-center backdrop-blur-xl">
        <div className="mx-auto mb-5 flex w-fit items-center justify-center">
          <WiresealLogo size={40} className="text-foreground" />
        </div>

        <p className="font-mono text-xs font-medium uppercase tracking-[0.18em] text-muted-foreground">
          <span className="mr-2 inline-block h-1.5 w-1.5 rounded-full bg-verified align-middle" />
          Runtime Error
        </p>

        <h1 className="mt-3 text-xl font-semibold tracking-tight text-foreground">
          Something went wrong
        </h1>

        <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
          An unexpected error interrupted this view. Please try again.
        </p>

        {error.digest ? (
          <p className="mt-3 font-mono text-[11px] text-muted-foreground tabular-nums">
            Ref: {error.digest}
          </p>
        ) : null}

        <div className="mt-7 flex flex-wrap items-center justify-center gap-3">
          <button
            type="button"
            onClick={reset}
            className="instrument-press inline-flex cursor-pointer items-center justify-center rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:opacity-90"
          >
            Try Again
          </button>

          <Link
            href="/"
            className="instrument-press inline-flex items-center justify-center rounded-lg border border-border bg-transparent px-4 py-2 text-sm font-medium text-foreground hover:border-border-strong hover:bg-surface-hover"
          >
            Back to Models →
          </Link>
        </div>
      </div>
    </main>
  );
}
