'use client';
// SPDX-License-Identifier: AGPL-3.0-only

import * as React from 'react';
import { usePathname } from 'next/navigation';
import { isAnalyticsEnabled, stripUrlQueryAndHash, trackFunnelEvent } from '@/lib/analytics';

export interface PostHogTrackerProps {
  readonly apiKey?: string;
  readonly host?: string;
}

/**
 * Lightweight, zero-cookie PostHog pageview tracker (`persistence: 'memory'`).
 * Activates automatically whenever `NEXT_PUBLIC_POSTHOG_KEY` (or `apiKey`) is configured
 * and cleanly no-ops when unset. Strips query strings and hashes before dispatch.
 */
export function PostHogTracker({ apiKey, host }: PostHogTrackerProps = {}) {
  const pathname = usePathname();
  const lastTrackedPathRef = React.useRef<string | null>(null);

  React.useEffect(() => {
    if (typeof window === 'undefined') return;
    if (!isAnalyticsEnabled({ apiKey, host })) return;

    const cleanPathname = stripUrlQueryAndHash(pathname || window.location.pathname || '/');
    if (!cleanPathname || lastTrackedPathRef.current === cleanPathname) {
      return;
    }
    lastTrackedPathRef.current = cleanPathname;

    const currentUrl = `${window.location.origin}${cleanPathname}`;
    void trackFunnelEvent(
      '$pageview',
      {
        $pathname: cleanPathname,
        $current_url: currentUrl,
      },
      { apiKey, host },
    );
  }, [pathname, apiKey, host]);

  return null;
}
