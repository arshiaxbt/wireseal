// SPDX-License-Identifier: AGPL-3.0-only
'use client';

import * as React from 'react';
import Link from 'next/link';
import { AlertTriangle, CheckCircle2, RefreshCw, XCircle } from 'lucide-react';
import { feedModelId, readLiveModelFeed } from '@/lib/live-model-feed';
import { formatMessage } from '@/lib/i18n';
import type { Messages } from '@/lib/i18n/types';
import { useI18n } from '@/lib/i18n/context';
import { localizePath } from '@/lib/i18n/routing';
import {
  evaluateLlmModelAvailability,
  evaluateMediaModelAvailability,
  formatCheckedUtcTimestamp,
  type EvaluableRoute,
  type LiveModelAvailability,
} from '@/lib/model-availability';
import { cn } from '@/lib/utils';

export interface ModelLiveAvailabilityProps {
  readonly modelId: string;
  readonly routes: readonly EvaluableRoute[];
  readonly kind: 'llm' | 'media';
  readonly initialAvailability?: LiveModelAvailability | null;
  readonly initialCheckedAt?: string | null;
}

function getStatusLabel(availability: LiveModelAvailability, copy: Messages['status']): string {
  if (!availability.liveAvailable) return copy.prunedOffline;
  if (availability.verificationState === 'challenge-verified') return copy.challengeVerified;
  if (availability.verificationState === 'traffic-observed') return copy.trafficObserved;
  return copy.catalogLive;
}

export function ModelLiveAvailability({
  modelId,
  routes,
  kind,
  initialAvailability = null,
  initialCheckedAt = null,
}: ModelLiveAvailabilityProps) {
  const [availability, setAvailability] = React.useState<LiveModelAvailability | null>(
    initialAvailability,
  );
  const [checkedAtLabel, setCheckedAtLabel] = React.useState<string | null>(() =>
    initialCheckedAt ? formatCheckedUtcTimestamp(initialCheckedAt) : null,
  );
  const { t, locale } = useI18n();
  const copy = t.status;
  const [loading, setLoading] = React.useState(true);
  const [failure, setFailure] = React.useState<number | null>(null);
  const pending = React.useRef<AbortController | null>(null);
  const checkLive = React.useCallback(async () => {
    pending.current?.abort();
    const controller = new AbortController();
    pending.current = controller;
    setLoading(true);
    setFailure(null);
    const fail = (status = 0) => {
      if (controller.signal.aborted) return;
      setAvailability(null);
      setCheckedAtLabel(null);
      setFailure(status);
      setLoading(false);
    };
    const timeout = setTimeout(() => {
      fail();
      controller.abort();
    }, 6_000);
    const clearTimer = () => clearTimeout(timeout);
    controller.signal.addEventListener('abort', clearTimer, { once: true });

    try {
      const res = await fetch(`/api/models?include_offline=true&view=availability&q=${encodeURIComponent(modelId)}`, {
        headers: { Accept: 'application/json' },
        cache: 'no-store',
        redirect: 'manual',
        signal: controller.signal,
      });
      if (!res.ok) return fail(res.status);
      const payload = readLiveModelFeed(await res.json());
      if (controller.signal.aborted) return;
      if (!payload) return fail();
      const model = { id: modelId, routes };
      const { offlineProviders } = payload;
      if (kind === 'llm') {
        const entry = payload.models.find((item) => feedModelId(item) === modelId);
        if (!entry) return fail();
        setAvailability(evaluateLlmModelAvailability(model, { entry, offlineProviders }));
      } else {
        setAvailability(evaluateMediaModelAvailability(model, { offlineProviders }));
      }
      setCheckedAtLabel(formatCheckedUtcTimestamp(payload.generatedAt));
      setLoading(false);
    } catch {
      fail();
    } finally {
      clearTimer();
      controller.signal.removeEventListener('abort', clearTimer);
      if (pending.current === controller) pending.current = null;
    }
  }, [kind, modelId, routes]);

  const initKey = `${modelId}|${initialCheckedAt ?? ''}`;
  const [prevInitKey, setPrevInitKey] = React.useState(initKey);
  if (prevInitKey !== initKey) {
    setPrevInitKey(initKey);
    setAvailability(initialAvailability);
    setCheckedAtLabel(initialCheckedAt ? formatCheckedUtcTimestamp(initialCheckedAt) : null);
    setLoading(true);
    setFailure(null);
  }

  React.useEffect(() => {
    const controller = new AbortController();
    pending.current?.abort();
    pending.current = controller;
    const fail = (status = 0) => {
      if (controller.signal.aborted) return;
      setAvailability(null);
      setCheckedAtLabel(null);
      setFailure(status);
      setLoading(false);
    };
    const timeout = setTimeout(() => {
      fail();
      controller.abort();
    }, 6_000);
    const clearTimer = () => clearTimeout(timeout);
    controller.signal.addEventListener('abort', clearTimer, { once: true });

    void (async () => {
      try {
        const res = await fetch(`/api/models?include_offline=true&view=availability&q=${encodeURIComponent(modelId)}`, {
          headers: { Accept: 'application/json' },
          cache: 'no-store',
          redirect: 'manual',
          signal: controller.signal,
        });
        if (!res.ok) return fail(res.status);
        const payload = readLiveModelFeed(await res.json());
        if (controller.signal.aborted) return;
        if (!payload) return fail();
        const model = { id: modelId, routes };
        const { offlineProviders } = payload;
        if (kind === 'llm') {
          const entry = payload.models.find((item) => feedModelId(item) === modelId);
          if (!entry) return fail();
          setAvailability(evaluateLlmModelAvailability(model, { entry, offlineProviders }));
        } else {
          setAvailability(evaluateMediaModelAvailability(model, { offlineProviders }));
        }
        setCheckedAtLabel(formatCheckedUtcTimestamp(payload.generatedAt));
        setLoading(false);
      } catch {
        fail();
      } finally {
        clearTimer();
        controller.signal.removeEventListener('abort', clearTimer);
        if (pending.current === controller) pending.current = null;
      }
    })();
    return () => pending.current?.abort();
  }, [kind, modelId, routes]);

  const errorMessage = failure === null ? null
    : failure ? `${copy.liveFeedError} (HTTP ${failure})` : copy.liveFeedError;
  const statusText = availability
    ? getStatusLabel(availability, copy)
    : loading ? copy.liveChecking : copy.liveUnavailable;

  return (
    <section
      aria-label={copy.routeAvailability}
      className={cn(
        'flex min-h-20 flex-col gap-2 border-y py-2.5 text-xs sm:flex-row sm:items-center sm:justify-between',
        errorMessage
          ? 'border-degraded-border'
          : availability && !availability.liveAvailable
            ? 'border-failed-border'
            : 'border-border',
      )}
    >
      <div className="min-w-0 space-y-1">
        <div className="flex flex-wrap items-center gap-2">
          {errorMessage ? (
            <AlertTriangle className="size-3.5 shrink-0 text-degraded" aria-hidden="true" />
          ) : availability ? (
            availability.liveAvailable ? (
              <CheckCircle2 className="size-3.5 shrink-0 text-verified" aria-hidden="true" />
            ) : (
              <XCircle className="size-3.5 shrink-0 text-failed" aria-hidden="true" />
            )
          ) : (
            <RefreshCw
              className="size-3.5 shrink-0 motion-safe:animate-spin text-muted-foreground"
              aria-hidden="true"
            />
          )}

          <span
            role="status"
            className={cn(
              'font-semibold',
              errorMessage
                ? 'text-degraded'
                : availability
                  ? availability.liveAvailable
                    ? 'text-verified'
                    : 'text-failed'
                  : 'text-foreground',
            )}
          >
            {statusText}
          </span>

          {availability && !errorMessage && (
            <span className="font-mono text-[11px] text-secondary-foreground tabular-nums">
              · {formatMessage(availability.totalRoutes === 1 ? copy.liveRouteOne : copy.liveRouteMany, {
                count: `${availability.healthyRoutes}/${availability.totalRoutes}`,
              })}
            </span>
          )}

          {checkedAtLabel && (
            <span className="font-mono text-[11px] text-muted-foreground tabular-nums">
              · {formatMessage(copy.liveChecked, { time: checkedAtLabel })}
            </span>
          )}
        </div>

        {errorMessage ? (
          <p className="text-[11px] leading-relaxed text-secondary-foreground">
            {errorMessage}{' '}
            <Link
              href={localizePath('/status', locale)}
              className="font-medium text-foreground underline underline-offset-2"
            >
              {copy.title}
            </Link>
          </p>
        ) : availability && !availability.liveAvailable ? (
          <p className="text-[11px] leading-relaxed text-secondary-foreground">
            {locale === 'en' && availability.prunedReason ? availability.prunedReason : t.compareDrawer.noRoutes}{' '}
            <Link
              href={localizePath('/models', locale)}
              prefetch={false}
              className="font-medium text-foreground underline underline-offset-2"
            >
              {copy.liveAlternatives}
            </Link>
          </p>
        ) : null}
      </div>

      <div className="flex shrink-0 items-center">
        <button
          type="button"
          onClick={() => void checkLive()}
          disabled={loading}
          aria-label={copy.liveRetry}
          className="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-md border border-border bg-transparent px-2.5 text-[11px] font-medium text-muted-foreground transition-colors hover:border-border-strong hover:text-foreground disabled:opacity-50"
        >
          <RefreshCw className={cn('size-3', loading && 'motion-safe:animate-spin')} aria-hidden="true" />
          <span>{t.extras.modelsUi.retryFeedBtn}</span>
        </button>
      </div>
    </section>
  );
}
