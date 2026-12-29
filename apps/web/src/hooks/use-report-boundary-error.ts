// SPDX-License-Identifier: AGPL-3.0-only
'use client';

import { useEffect, useRef } from 'react';
import { boundaryReport } from '@/lib/error-report';

export function useReportBoundaryError(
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
