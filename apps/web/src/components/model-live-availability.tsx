// SPDX-License-Identifier: AGPL-3.0-only
'use client';

import { motion } from 'motion/react';
import * as React from 'react';
import Link from 'next/link';
import { AlertTriangle, CheckCircle2, RefreshCw, XCircle } from 'lucide-react';
import type { UpstreamProviderId } from '@wireseal/shared/models';
import type { EnrichedModelEntry } from '@/lib/wireseal-data';
import {
  evaluateLlmModelAvailability,
  evaluateMediaModelAvailability,
  formatCheckedUtcTimestamp,
  type EvaluableRoute,
  type LiveModelAvailability,
} from '@/lib/model-availability';
import { cn } from '@/lib/utils';

interface ApiModelsLivePayload {
  readonly generatedAt?: string;
  readonly models?: readonly EnrichedModelEntry[];
  readonly offlineProviders?: readonly UpstreamProviderId[];
}

export interface ModelLiveAvailabilityProps {
  readonly modelId: string;
  readonly routes: readonly EvaluableRoute[];
  readonly kind: 'llm' | 'media';
  readonly initialAvailability?: LiveModelAvailability | null;
  readonly initialCheckedAt?: string | null;
}

function getStatusLabel(availability: LiveModelAvailability): string {
  if (!availability.liveAvailable) {
    return 'Pruned / Offline';
  }
  switch (availability.verificationState) {
    case 'challenge-verified':
      return 'Challenge Verified';
    case 'traffic-observed':
      return 'Live Verified';
    case 'catalog-live':
      return 'Catalog Live';
    default:
      return 'Catalog Live';
  }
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
  const [loading, setLoading] = React.useState<boolean>(true);
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null);

  const checkLive = React.useCallback(async () => {
    setLoading(true);
    setErrorMessage(null);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 6_000);

    try {
      // The filtered feed retains offline providers (also used for media models).
      const res = await fetch(`/api/models?include_offline=true&q=${encodeURIComponent(modelId)}`, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        cache: 'no-store',
        signal: controller.signal,
      });

      if (!res.ok) {
        setAvailability(null);
        setCheckedAtLabel(formatCheckedUtcTimestamp(Date.now()));
        setErrorMessage(`Live availability check failed (HTTP ${res.status}).`);
        return;
      }

      const payload = (await res.json()) as ApiModelsLivePayload;
      const offlineProviders = payload.offlineProviders ?? [];

      const model = { id: modelId, routes };
      if (kind === 'llm') {
        const entry = payload.models?.find(
          (item) => item.model?.id === modelId || item.id === modelId || item.modelId === modelId,
        );
        setAvailability(evaluateLlmModelAvailability(model, { entry, offlineProviders }));
      } else {
        setAvailability(evaluateMediaModelAvailability(model, { offlineProviders }));
      }

      setCheckedAtLabel(formatCheckedUtcTimestamp(Date.now()));
    } catch {
      setAvailability(null);
      setCheckedAtLabel(formatCheckedUtcTimestamp(Date.now()));
      setErrorMessage(
        'Live availability feed is unreachable. Static model specs remain available below.',
      );
    } finally {
      clearTimeout(timeout);
      setLoading(false);
    }
  }, [kind, modelId, routes]);

  React.useEffect(() => {
    void checkLive();
  }, [checkLive]);

  const statusText = errorMessage
    ? 'Live status unavailable'
    : availability
      ? getStatusLabel(availability)
      : loading
        ? 'Checking live routes...'
        : 'Live status unavailable';

  return (
    <section
      aria-label="Live route availability"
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
              className="size-3.5 shrink-0 animate-spin text-muted-foreground"
              aria-hidden="true"
            />
          )}

          <motion.span
            role="status"
            key={statusText}
            initial={{ opacity: 0.6 }}
            animate={{ opacity: 1 }}
            transition={{ duration: 0.12 }}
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
          </motion.span>

          {availability && !errorMessage && (
            <span
              dir="ltr"
              className="font-mono text-[11px] text-secondary-foreground tabular-nums"
            >
              · {availability.healthyRoutes}/{availability.totalRoutes}{' '}
              {availability.totalRoutes === 1 ? 'route' : 'routes'} live
            </span>
          )}

          {checkedAtLabel && (
            <span dir="ltr" className="font-mono text-[11px] text-muted-foreground tabular-nums">
              · Last checked {checkedAtLabel}
            </span>
          )}
        </div>

        {errorMessage ? (
          <p className="text-[11px] leading-relaxed text-secondary-foreground">
            {errorMessage}{' '}
            <Link
              href="/status"
              className="font-medium text-foreground underline underline-offset-2"
            >
              Open Live Status
            </Link>
          </p>
        ) : availability && !availability.liveAvailable ? (
          <p className="text-[11px] leading-relaxed text-secondary-foreground">
            {availability.prunedReason ??
              'All configured upstream routes for this model are currently offline or pruned.'}{' '}
            <Link
              href="/models"
              prefetch={false}
              className="font-medium text-foreground underline underline-offset-2"
            >
              Browse live alternatives
            </Link>
          </p>
        ) : null}
      </div>

      <div className="flex shrink-0 items-center">
        <button
          type="button"
          onClick={() => void checkLive()}
          disabled={loading}
          aria-label="Retry live availability check"
          className="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-md border border-border bg-transparent px-2.5 text-[11px] font-medium text-muted-foreground transition-colors hover:border-border-strong hover:text-foreground disabled:opacity-50"
        >
          <RefreshCw className={cn('size-3', loading && 'animate-spin')} aria-hidden="true" />
          <span>Retry</span>
        </button>
      </div>
    </section>
  );
}
