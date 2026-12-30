'use client';
// SPDX-License-Identifier: AGPL-3.0-only
import * as React from 'react';
import { Plus } from 'lucide-react';

const cx = (...parts: Array<string | false | null | undefined>) => parts.filter(Boolean).join(' ');

type DisclosureProps = Omit<React.ComponentPropsWithoutRef<'details'>, 'title'> & {
  title: React.ReactNode;
  meta?: React.ReactNode;
  headingId?: string;
  bodyId?: string;
  card?: boolean;
  compact?: boolean;
  summaryClassName?: string;
};

export function MinimalDisclosure({
  title,
  meta,
  children,
  headingId,
  bodyId,
  card,
  compact,
  className,
  summaryClassName,
  ...details
}: DisclosureProps) {
  const rootRef = React.useRef<HTMLDetailsElement>(null);
  const panel = React.useRef<HTMLDivElement>(null);
  const transition = React.useRef<Animation | null>(null);

  React.useEffect(() => {
    if (typeof window === 'undefined' || (!bodyId && !headingId)) return;
    function syncFromHash() {
      const root = rootRef.current;
      if (!root) return;
      const rawHash = window.location.hash.replace(/^#/, '');
      if (!rawHash) return;
      let targetId = rawHash;
      try {
        targetId = decodeURIComponent(rawHash);
      } catch {
        // Keep rawHash when percent-decoding fails
      }
      const matchesDirect = targetId === bodyId || targetId === headingId;
      const targetEl = document.getElementById(targetId);
      const matchesNested = Boolean(targetEl && root.contains(targetEl));
      if (!matchesDirect && !matchesNested) return;

      if (!root.open) {
        root.open = true;
      }
      const scrollTarget = targetEl ?? root;
      const prefersReduced =
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      requestAnimationFrame(() => {
        scrollTarget.scrollIntoView({
          behavior: prefersReduced ? 'auto' : 'smooth',
          block: 'start',
        });
      });
    }

    syncFromHash();
    window.addEventListener('hashchange', syncFromHash);
    return () => window.removeEventListener('hashchange', syncFromHash);
  }, [bodyId, headingId]);

  function toggle(event: React.MouseEvent<HTMLElement>) {
    const body = panel.current;
    const root = body?.parentElement;
    if (
      !body ||
      !(root instanceof HTMLDetailsElement) ||
      !body.animate ||
      matchMedia('(prefers-reduced-motion: reduce)').matches ||
      CSS.supports(
        '(interpolate-size: allow-keywords) and selector(details::details-content) and (transition-behavior: allow-discrete)',
      )
    )
      return;

    // Older engines hide descendants as soon as open is removed. Keep it until
    // the final frame and reverse the same timeline on rapid activation.
    event.preventDefault();
    const running = transition.current;
    if (running) {
      running.reverse();
      return;
    }
    const opening = !root.open;
    root.open = true;
    const animation = body.animate(
      [
        { height: '0px', opacity: 0, transform: 'translateY(-4px)', overflow: 'clip' },
        {
          height: body.offsetHeight + 'px',
          opacity: 1,
          transform: 'translateY(0px)',
          overflow: 'clip',
        },
      ],
      {
        duration: opening ? 220 : 160,
        direction: opening ? 'normal' : 'reverse',
        easing: 'cubic-bezier(0.32,0.72,0,1)',
      },
    );
    transition.current = animation;
    animation.onfinish = () => {
      root.open = animation.playbackRate > 0 === opening;
      transition.current = null;
    };
  }
  const indicator = (
    <Plus
      aria-hidden="true"
      className="ms-auto size-4 shrink-0 text-muted-foreground transition-transform duration-[180ms] group-open/row:rotate-45 motion-reduce:transition-none"
    />
  );
  const extraSummary = summaryClassName ?? '';
  const hasSummaryText = /(?:^|\s)text-(?:foreground|muted-foreground|secondary-foreground|primary-foreground|verified|degraded|failed|current|white|black)\b/.test(extraSummary);
  const hasSummaryHoverText = /(?:^|\s)hover:text-/.test(extraSummary);
  return (
    <details
      ref={rootRef}
      {...details}
      className={cx(
        'ws-disclosure group/row min-w-0',
        !compact &&
          (card ? 'rounded-2xl border border-border bg-surface px-5' : 'border-b border-border'),
        className,
      )}
    >
      <summary
        onClick={toggle}
        className={cx(
          'cursor-pointer list-none rounded-lg transition-colors focus-visible:outline-2 focus-visible:outline-offset-2',
          !hasSummaryText && 'text-foreground',
          !hasSummaryHoverText && 'hover:text-verified',
          summaryClassName,
        )}
      >
        {compact ? (
          <>
            {title}
            {indicator}
          </>
        ) : (
          <h2
            id={headingId}
            className="flex min-h-14 items-center gap-3 py-3.5 text-sm font-medium"
          >
            <span
              className={cx(
                'flex min-w-0 flex-1',
                card
                  ? 'flex-col items-start gap-1.5 py-1'
                  : 'flex-wrap items-center gap-x-3 gap-y-1',
              )}
            >
              {title}
              {meta != null && (
                <span className="font-mono text-xs font-normal text-secondary-foreground tabular-nums">
                  {meta}
                </span>
              )}
            </span>
            {indicator}
          </h2>
        )}
      </summary>
      <div ref={panel} className="ws-disclosure-body min-w-0 flow-root">
        {compact ? (
          children
        ) : (
          <div
            id={bodyId}
            className="min-w-0 scroll-mt-36 space-y-3 pb-5 text-xs leading-relaxed text-secondary-foreground"
          >
            {children}
          </div>
        )}
      </div>
    </details>
  );
}
