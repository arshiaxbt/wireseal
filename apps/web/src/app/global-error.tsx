'use client';
// SPDX-License-Identifier: AGPL-3.0-only

import './globals.css';
import * as React from 'react';
import { AlertTriangle, Home, RotateCcw } from 'lucide-react';
import { useReportBoundaryError } from '@/hooks/use-report-boundary-error';

const GLOBAL_ERROR_THEME_SCRIPT = `(function(){try{var p=localStorage.getItem('wireseal-theme');var pref=(p==='dark'||p==='light'||p==='system')?p:'system';var resolved=pref==='system'?(window.matchMedia&&window.matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light'):pref;document.documentElement.dataset.themePref=pref;document.documentElement.dataset.theme=resolved;}catch(e){}})();`;

export default function GlobalError({
  error,
  reset,
}: {
  readonly error: Error & { digest?: string };
  readonly reset: () => void;
}) {
  useReportBoundaryError(error, 'global-error-boundary');

  React.useEffect(() => {
    try {
      const stored = localStorage.getItem('wireseal-theme');
      const pref = stored === 'dark' || stored === 'light' || stored === 'system' ? stored : 'system';
      const resolved =
        pref === 'system'
          ? window.matchMedia?.('(prefers-color-scheme: dark)').matches
            ? 'dark'
            : 'light'
          : pref;
      document.documentElement.dataset.themePref = pref;
      document.documentElement.dataset.theme = resolved;
    } catch {
      // Fall back to default CSS theme tokens
    }
  }, []);

  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: GLOBAL_ERROR_THEME_SCRIPT }} />
      </head>
      <body className="min-h-dvh bg-background font-sans text-foreground antialiased">
        <main className="mx-auto flex min-h-dvh w-full max-w-lg flex-col items-center justify-center p-6 text-center">
          <div className="w-full space-y-4 rounded-2xl border border-failed-border bg-surface p-6">
            <div className="mx-auto flex size-11 items-center justify-center rounded-xl border border-failed-border bg-failed-bg text-failed">
              <AlertTriangle className="size-5" />
            </div>

            <div className="space-y-1.5">
              <h1 className="text-xl font-semibold tracking-[-0.025em] text-foreground">
                Wireseal hit an unexpected error
              </h1>
              <p className="text-xs leading-relaxed text-muted-foreground">
                This page couldn’t load. Try again or return to Models.
              </p>
            </div>

            <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
              <button
                type="button"
                onClick={reset}
                className="instrument-press inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-full bg-primary px-4 text-xs font-semibold text-primary-foreground hover:opacity-90"
              >
                <RotateCcw className="size-3.5" />
                <span>Try Again</span>
              </button>
              <a
                href="/models"
                className="instrument-press inline-flex h-9 items-center gap-1.5 rounded-full border border-border-strong bg-inset px-4 text-xs font-medium text-foreground hover:bg-surface-hover"
              >
                <Home className="size-3.5" />
                <span>Back to Models</span>
              </a>
            </div>
          </div>
        </main>
      </body>
    </html>
  );
}
