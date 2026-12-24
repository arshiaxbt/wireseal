// SPDX-License-Identifier: AGPL-3.0-only
import Link from 'next/link';
import { WiresealLogo } from '@/components/wireseal-logo';

export default function NotFound() {
  return (
    <div
      role="region"
      aria-label="Page not found"
      className="flex min-h-[72dvh] w-full items-center justify-center px-6 py-16"
    >
      <div className="panel-enter w-full max-w-md rounded-2xl border border-border bg-surface p-8 text-center backdrop-blur-xl">
        <div className="mx-auto mb-5 flex w-fit items-center justify-center">
          <WiresealLogo size={40} className="text-foreground" />
        </div>

        <p className="font-mono text-xs font-medium uppercase tracking-[0.18em] text-muted-foreground tabular-nums">
          <span className="mr-2 inline-block h-1.5 w-1.5 rounded-full bg-verified align-middle" />
          404 · Not Found
        </p>

        <h1 className="mt-3 text-xl font-semibold tracking-tight text-foreground">
          This route does not exist
        </h1>

        <p className="mt-2 text-sm leading-relaxed text-muted-foreground">
          The page you requested may have moved or been removed.
        </p>

        <div className="mt-7 flex justify-center">
          <Link
            href="/models"
            className="instrument-press inline-flex items-center justify-center rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:opacity-90"
          >
            Back to Models →
          </Link>
        </div>
      </div>
    </div>
  );
}
