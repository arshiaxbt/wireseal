// SPDX-License-Identifier: AGPL-3.0-only
'use client';

import * as React from 'react';
import { fetchBoundedText } from '@wireseal/shared/bounded-fetch';
import { nextPublicationChange, readPublicationStatus, type PublicationSnapshot } from '@wireseal/shared/publication';
import { useI18n } from '@/lib/i18n/context';
import { useWiresealCore } from './app-providers';

const CLIENT_CLOCK_SKEW_MS = 5_000;

function usePublication(apiBaseUrl: string) {
  const [last, setLast] = React.useState<{ source: string; sample: PublicationSnapshot } | null>(null);
  React.useEffect(() => {
    let controller: AbortController | undefined;
    let timer: ReturnType<typeof setTimeout>;
    let refresh: ReturnType<typeof setInterval>;
    let latest: PublicationSnapshot | null = null;

    function observe(data: unknown) {
      clearTimeout(timer);
      const now = Date.now();
      const rawObservedMs =
        data && typeof data === 'object' && typeof (data as { observedAt?: unknown }).observedAt === 'string'
          ? Date.parse((data as { observedAt: string }).observedAt)
          : NaN;
      const effectiveNow =
        Number.isFinite(rawObservedMs) && rawObservedMs > now && rawObservedMs - now <= CLIENT_CLOCK_SKEW_MS
          ? rawObservedMs
          : now;
      const sample = readPublicationStatus(data, effectiveNow);
      // A different edge can still have an older cached view of this append-only log.
      if (!sample || (latest && (sample.observedAt < latest.observedAt ||
          (sample.checkpoint?.treeSize ?? -1) < (latest.checkpoint?.treeSize ?? -1)))) {
        setLast(null);
        return;
      }
      latest = sample;
      setLast({ source: apiBaseUrl, sample });
      timer = setTimeout(() => observe(sample), Math.max(0, nextPublicationChange(sample, effectiveNow) - now));
    }

    async function read() {
      controller?.abort();
      controller = new AbortController();
      const { signal } = controller;
      try {
        const { response, rawResponseBody } = await fetchBoundedText(fetch,
          `${apiBaseUrl}/v1/transparency/publication`,
          { signal, credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer' },
          { timeoutMs: 4500, maxBytes: 8192 });
        if (!signal.aborted) observe(response.status === 200 ? JSON.parse(rawResponseBody) : null);
      } catch {
        if (!signal.aborted) observe(null);
      }
    }

    function stop() {
      controller?.abort();
      clearTimeout(timer);
      clearInterval(refresh);
    }

    function resume() {
      stop();
      if (document.hidden) {
        setLast(null);
        return;
      }
      void read();
      refresh = setInterval(read, 60_000);
    }

    resume();
    document.addEventListener('visibilitychange', resume);
    return () => {
      stop();
      document.removeEventListener('visibilitychange', resume);
    };
  }, [apiBaseUrl]);
  return last?.source === apiBaseUrl ? last.sample : null;
}

function timestamp(iso: string) {
  return <time dir="ltr" dateTime={iso} title={iso}>{iso.slice(0, 16).replace('T', ' ')} UTC</time>;
}

export function LogPublication() {
  const { t } = useI18n();
  const copy = t.extras.publication;
  const { apiBaseUrl } = useWiresealCore();
  const sample = usePublication(apiBaseUrl);
  const head = sample?.checkpoint;
  const state = sample?.status ?? 'unknown';
  const tone = state === 'current' ? 'text-verified'
    : state === 'overdue' || state === 'stale' ? 'text-degraded' : 'text-foreground';
  return (
    <div data-publication={state} className="@container rounded-xl border border-border bg-surface px-4 py-3 text-xs">
      <dl className="grid gap-x-4 gap-y-2.5 @xl:grid-cols-[1.55fr_1.1fr_1fr]">
        <div>
          <dt className="text-muted-foreground">{copy.checkpoint}</dt>
          <dd className="mt-1 flex flex-wrap items-baseline gap-x-2 font-mono text-[11px] tabular-nums">
            {head ? (
              <>
                <bdi dir="ltr" className="font-semibold">{`#${head.treeSize}`}</bdi>
                <span><span className="sr-only">{copy.stored} </span>{timestamp(head.storedAt)}</span>
              </>
            ) : '—'}
          </dd>
        </div>
        <div>
          <dt className="text-muted-foreground">{copy.oldest}</dt>
          <dd className="mt-1 font-mono text-[11px] tabular-nums">
            {sample?.oldestPendingAt ? timestamp(sample.oldestPendingAt) : sample?.pendingKnown ? copy.none : '—'}
          </dd>
        </div>
        <div>
          <dt className="text-muted-foreground">{copy.status}</dt>
          <dd className={`mt-1 font-semibold ${tone}`}><span role="status">{copy[state]}</span></dd>
        </div>
      </dl>
    </div>
  );
}
