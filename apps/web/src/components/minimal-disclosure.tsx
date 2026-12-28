// SPDX-License-Identifier: AGPL-3.0-only
import type { ReactNode } from 'react';
import { Plus } from 'lucide-react';

// React hoists and deduplicates this scoped stylesheet across the server-rendered rows.
const styles = `
  .ws-disclosure > summary::-webkit-details-marker { display: none; }
  @media (prefers-reduced-motion: no-preference) {
    .ws-disclosure[open] > .ws-disclosure-body {
      animation: ws-reveal 180ms var(--ease-out);
    }
    @keyframes ws-reveal {
      from { opacity: 0; transform: translateY(-4px); }
      to { opacity: 1; transform: translateY(0); }
    }
    @supports (interpolate-size: allow-keywords) and selector(details::details-content) {
      .ws-disclosure::details-content {
        interpolate-size: allow-keywords;
        block-size: 0;
        overflow: clip;
        transition: block-size 220ms var(--ease-out), content-visibility 220ms allow-discrete;
      }
      .ws-disclosure[open]::details-content { block-size: auto; }
    }
  }
`;

export function MinimalDisclosure({
  title,
  meta,
  children,
  headingId,
  bodyId,
  card = false,
}: {
  readonly title: ReactNode;
  readonly meta?: ReactNode;
  readonly children: ReactNode;
  readonly headingId?: string;
  readonly bodyId?: string;
  readonly card?: boolean;
}) {
  return (
    <>
      <style href="wireseal-disclosure" precedence="default">
        {styles}
      </style>
      <details
        className={
          card
            ? 'ws-disclosure group/row min-w-0 rounded-2xl border border-border bg-surface px-5'
            : 'ws-disclosure group/row min-w-0 border-b border-border'
        }
      >
        <summary className="cursor-pointer list-none rounded-lg text-foreground transition-colors hover:text-verified focus-visible:outline-2 focus-visible:outline-offset-2">
          <h2
            id={headingId}
            className="flex min-h-14 items-center gap-3 py-3.5 text-sm font-medium"
          >
            <span
              className={
                card
                  ? 'flex min-w-0 flex-1 flex-col items-start gap-1.5 py-1'
                  : 'flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1'
              }
            >
              {title}
              {meta && (
                <span className="font-mono text-xs font-normal text-secondary-foreground tabular-nums">
                  {meta}
                </span>
              )}
            </span>
            <Plus
              aria-hidden="true"
              className="size-4 shrink-0 text-muted-foreground transition-transform duration-200 group-open/row:rotate-45 motion-reduce:transition-none"
            />
          </h2>
        </summary>
        <div
          id={bodyId}
          className="ws-disclosure-body min-w-0 scroll-mt-36 space-y-3 pb-5 text-xs leading-relaxed text-secondary-foreground"
        >
          {children}
        </div>
      </details>
    </>
  );
}
