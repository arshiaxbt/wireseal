// SPDX-License-Identifier: AGPL-3.0-only
'use client';

import { useEffect, useRef, useSyncExternalStore } from 'react';
import { boundaryReport, isStaleDeployChunkError } from '@/lib/error-report';
import { BOUNDARY_COPY, RELOAD_PAGE } from '@/lib/i18n/recovery';
import { localizePath, parseLocalizedPathname } from '@/lib/i18n/routing';
import { DEFAULT_LOCALE, getLocaleDirection } from '@/lib/i18n/types';

const subscribe = () => () => {};
const currentLocale = () => parseLocalizedPathname(window.location.pathname).locale;

// Neither the root layout nor its locale provider is guaranteed to have mounted.
export function useBoundaryRecovery(
  error: Error & { digest?: string },
  source: 'global-error-boundary' | 'route-error-boundary',
  reset: () => void,
) {
  useReportBoundaryError(error, source);
  const locale = useSyncExternalStore(subscribe, currentLocale, () => DEFAULT_LOCALE);
  const [title, detail, chunk, retry, back] = BOUNDARY_COPY[locale];
  let reload = false;
  try {
    reload = isStaleDeployChunkError(error.name, error.message, error.stack);
  } catch {
    // Preserve the ordinary retry even for a throwing error getter.
  }
  return {
    locale, dir: getLocaleDirection(locale), title, back, href: localizePath('/models', locale),
    message: reload ? chunk : detail,
    label: reload ? RELOAD_PAGE[locale] : retry,
    onRetry: reload ? () => window.location.reload() : reset,
  };
}

function useReportBoundaryError(
  error: Error & { digest?: string },
  source: 'global-error-boundary' | 'route-error-boundary',
) {
  const lastReport = useRef<string | null>(null);
  const unloading = useRef(false);

  useEffect(() => {
    const hide = () => { unloading.current = true; };
    const show = () => { unloading.current = false; };
    window.addEventListener('pagehide', hide);
    window.addEventListener('pageshow', show);
    window.addEventListener('beforeunload', hide);
    return () => {
      window.removeEventListener('pagehide', hide);
      window.removeEventListener('pageshow', show);
      window.removeEventListener('beforeunload', hide);
    };
  }, []);

  useEffect(() => {
    try {
      const report = boundaryReport({
        name: error.name || 'Error', message: error.message, digest: error.digest, stack: error.stack,
        source, route: window.location.pathname,
        documentHidden: document.visibilityState === 'hidden', pageUnloading: unloading.current,
      });
      if (!report) return;
      const body = JSON.stringify(report);
      if (body === lastReport.current) return;
      lastReport.current = body;
      void fetch('/api/telemetry/error', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        keepalive: true,
        credentials: 'omit',
        referrerPolicy: 'no-referrer',
        redirect: 'manual',
        body,
      }).then((response) => {
        if (response.status >= 300 && response.status < 400) return;
        return response.body?.cancel();
      }).catch(() => {});
    } catch {
      // Error getters and optional telemetry must never break the recovery UI.
    }
  }, [error, source]);
}
