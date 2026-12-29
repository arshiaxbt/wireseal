'use client';
// SPDX-License-Identifier: AGPL-3.0-only

import * as React from 'react';
import Link from 'next/link';
import { AlertTriangle, Home, RotateCcw } from 'lucide-react';

const RSC_CONNECTION_CLOSED_RE = /^Connection closed\.?$/i;
const DB_OR_SERVER_STACK_RE = /(?:neon|postgres|drizzle|pg-core|database|sql|@wireseal\/db)/i;

function shouldSuppressClientTelemetry(
  error: Error,
  documentHidden: boolean,
  pageUnloading: boolean,
): boolean {
  const stack = typeof error.stack === 'string' ? error.stack : '';
  if (DB_OR_SERVER_STACK_RE.test(stack)) return false;
  const msg = (error.message || '').trim();
  if ((error.name === '' || error.name === 'Error') && RSC_CONNECTION_CLOSED_RE.test(msg)) {
    return true;
  }
  if ((documentHidden || pageUnloading) && error.name === 'AbortError') {
    return true;
  }
  return false;
}

export default function GlobalRouteError({
  error,
  reset,
}: {
  readonly error: Error & { digest?: string };
  readonly reset: () => void;
}) {
  const reportedRef = React.useRef<string | null>(null);
  const unloadingRef = React.useRef(false);

  React.useEffect(() => {
    const markUnloading = () => {
      unloadingRef.current = true;
    };
    window.addEventListener('pagehide', markUnloading);
    window.addEventListener('beforeunload', markUnloading);
    return () => {
      window.removeEventListener('pagehide', markUnloading);
      window.removeEventListener('beforeunload', markUnloading);
    };
  }, []);

  React.useEffect(() => {
    console.error('[Wireseal Error Boundary]', error);
    const key = `${error.name}:${error.message}:${error.digest ?? ''}`;
    if (reportedRef.current === key) return;
    reportedRef.current = key;

    const documentHidden =
      typeof document !== 'undefined' && document.visibilityState === 'hidden';
    const pageUnloading = unloadingRef.current;
    if (shouldSuppressClientTelemetry(error, documentHidden, pageUnloading)) {
      return;
    }

    void fetch('/api/telemetry/error', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      keepalive: true,
      body: JSON.stringify({
        name: error.name || 'Error',
        message: error.message || 'Uncaught route error',
        stack: typeof error.stack === 'string' ? error.stack.slice(0, 3_500) : undefined,
        digest: error.digest,
        route: typeof window !== 'undefined' ? window.location.pathname : undefined,
        source: 'route-error-boundary',
        documentHidden,
        pageUnloading,
      }),
    }).catch(() => {
      // Fire-and-forget telemetry never blocks UI recovery
    });
  }, [error]);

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
            An unexpected runtime error occurred while rendering this view. Your keys and session
            remain safe.
          </p>
          {error.message && (
            <p
              dir="ltr"
              className="mt-2 truncate rounded-lg border border-border bg-inset px-3 py-1.5 font-mono text-[11px] text-failed"
              title={error.message}
            >
              {error.message}
            </p>
          )}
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
