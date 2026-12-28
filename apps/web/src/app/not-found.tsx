// SPDX-License-Identifier: AGPL-3.0-only
import Link from 'next/link';
import { WiresealLogo } from '@/components/wireseal-logo';

export default function NotFound() {
  return (
    <div
      role="region"
      aria-label="Page not found"
      className="mx-auto flex min-h-[70dvh] w-full max-w-lg items-center justify-center p-6"
    >
      <div className="panel-enter w-full rounded-2xl border border-border bg-surface p-6 text-center backdrop-blur-xl">
        <div className="mx-auto mb-5 flex w-fit items-center justify-center">
          <WiresealLogo size={40} className="text-foreground" />
        </div>

        <p className="font-mono text-xs font-medium uppercase tracking-[0.18em] text-muted-foreground tabular-nums">
          <span className="me-2 inline-block h-1.5 w-1.5 rounded-full bg-verified align-middle" />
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
            className="instrument-press inline-flex h-9 items-center justify-center rounded-full bg-primary px-4 text-xs font-semibold text-primary-foreground hover:opacity-90"
          >
            Back to Models
          </Link>
        </div>
      </div>
    </div>
  );
}
