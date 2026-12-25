// SPDX-License-Identifier: AGPL-3.0-only
'use client';

import * as React from 'react';
import Link from 'next/link';
import { AlertTriangle, CheckCircle2, RefreshCw, XCircle } from 'lucide-react';
import { getModelById, PROVIDER_METADATA, type UpstreamProviderId } from '@wireseal/shared/models';
import { getMediaModelById } from '@wireseal/shared/media-models';
import type { EnrichedModelEntry } from '@/lib/wireseal-data';
import {
  evaluateLlmModelAvailability,
  evaluateMediaModelAvailability,
  formatCheckedUtcTimestamp,
  type LiveModelAvailability,
} from '@/lib/live-availability';
import { formatProviderShort } from '@/lib/catalog-utils';
import { cn } from '@/lib/utils';

interface ApiModelsLivePayload {
  readonly generatedAt?: string;
  readonly models?: readonly EnrichedModelEntry[];
  readonly offlineProviders?: readonly UpstreamProviderId[];
}

export interface ModelLiveAvailabilityProps {
  readonly modelId: string;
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
      const res = await fetch('/api/models?include_offline=true', {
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

      if (kind === 'llm') {
        const llm = getModelById(modelId);
        const entry = payload.models?.find(
          (item) => item.model?.id === modelId || item.id === modelId || item.modelId === modelId,
        );
        if (llm) {
          setAvailability(
            evaluateLlmModelAvailability(llm, {
              entry: entry ?? null,
              offlineProviders,
            }),
          );
        } else if (entry?.model) {
          setAvailability(
            evaluateLlmModelAvailability(entry.model, {
              entry,
              offlineProviders,
            }),
          );
        }
      } else {
        const media = getMediaModelById(modelId);
        if (media) {
          setAvailability(
            evaluateMediaModelAvailability(media, {
              offlineProviders,
            }),
          );
        }
      }

      setCheckedAtLabel(formatCheckedUtcTimestamp(Date.now()));
    } catch {
      setAvailability(null);
      setCheckedAtLabel(formatCheckedUtcTimestamp(Date.now()));
      setErrorMessage('Live availability feed is unreachable. Static model specs remain available below.');
    } finally {
      clearTimeout(timeout);
      setLoading(false);
    }
  }, [kind, modelId]);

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
        'flex flex-col gap-3 rounded-xl border px-4 py-3 text-xs sm:flex-row sm:items-center sm:justify-between',
        errorMessage
          ? 'border-degraded-border bg-degraded-bg/50'
          : availability && !availability.liveAvailable
            ? 'border-failed-border bg-failed-bg/40'
            : 'border-border bg-surface',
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
            <RefreshCw className="size-3.5 shrink-0 animate-spin text-muted-foreground" aria-hidden="true" />
          )}

          <span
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
            <span dir="ltr" className="font-mono text-[11px] text-secondary-foreground tabular-nums">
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
            <Link href="/status" className="font-medium text-foreground underline underline-offset-2">
              Open Live Status
            </Link>
          </p>
        ) : availability && !availability.liveAvailable ? (
          <p className="text-[11px] leading-relaxed text-secondary-foreground">
            {availability.prunedReason ??
              'All configured upstream routes for this model are currently offline or pruned.'}{' '}
            <Link href="/models" className="font-medium text-foreground underline underline-offset-2">
              Browse live alternatives
            </Link>
          </p>
        ) : availability && availability.liveProviders.length > 0 ? (
          <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
            <span>Live routes:</span>
            {availability.liveProviders.map((provId) => (
              <Link
                key={provId}
                href={`/providers/${provId}`}
                prefetch={false}
                className="rounded border border-verified-border bg-verified-bg px-1.5 py-0.5 font-mono text-[10px] text-verified hover:opacity-90"
              >
                {PROVIDER_METADATA[provId]?.shortName ?? formatProviderShort(provId)}
              </Link>
            ))}
            {availability.offlineProviders.map((provId) => (
              <Link
                key={`off-${provId}`}
                href={`/providers/${provId}`}
                prefetch={false}
                className="rounded border border-failed-border bg-failed-bg px-1.5 py-0.5 font-mono text-[10px] text-failed hover:opacity-90"
              >
                {PROVIDER_METADATA[provId]?.shortName ?? formatProviderShort(provId)} (offline)
              </Link>
            ))}
          </div>
        ) : null}
      </div>

      <div className="flex shrink-0 items-center gap-2">
        <button
          type="button"
          onClick={() => void checkLive()}
          disabled={loading}
          aria-label="Retry live availability check"
          className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-border bg-background px-3 text-[11px] font-medium text-foreground transition-colors hover:border-border-strong hover:bg-surface-hover disabled:opacity-50"
        >
          <RefreshCw className={cn('size-3', loading && 'animate-spin')} aria-hidden="true" />
          <span>Retry</span>
        </button>
      </div>
    </section>
  );
}
