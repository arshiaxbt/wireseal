'use client';
// SPDX-License-Identifier: AGPL-3.0-only

import * as React from 'react';
import { usePathname } from 'next/navigation';

declare global {
  interface Window {
    clarity?: ((...args: unknown[]) => void) & { q?: unknown[][] };
  }
}

const DEFAULT_CLARITY_PROJECT_ID = 'zxsqx9ilvs';

function isClarityExcludedPathname(pathname: string | null): boolean {
  if (!pathname) return false;
  return (
    pathname === '/keys' ||
    pathname.startsWith('/keys/') ||
    pathname === '/chat' ||
    pathname.startsWith('/chat/')
  );
}

function isProductionPublicHostname(hostname: string): boolean {
  const normalized = hostname.trim().toLowerCase();
  return normalized === 'wireseal.dev' || normalized === 'www.wireseal.dev';
}

export function ClarityTracker({
  isProdPublicHost,
  projectId = DEFAULT_CLARITY_PROJECT_ID,
}: {
  readonly isProdPublicHost: boolean;
  readonly projectId?: string;
}) {
  const pathname = usePathname();

  React.useEffect(() => {
    if (typeof window === 'undefined' || !projectId) return;
    if (!isProdPublicHost || !isProductionPublicHostname(window.location.hostname)) {
      return;
    }

    if (isClarityExcludedPathname(pathname)) {
      try {
        window.clarity?.('consent', false);
      } catch {
        // Ignore Clarity teardown errors on excluded routes
      }
      return;
    }

    let cancelled = false;
    let idleId: number | null = null;
    let timerId: ReturnType<typeof setTimeout> | null = null;
    let loadHandler: (() => void) | null = null;

    function injectClarityScript() {
      if (cancelled || isClarityExcludedPathname(window.location.pathname)) {
        return;
      }
      if (document.querySelector('script[src*="clarity.ms/tag/"]')) {
        return;
      }
      window.clarity =
        window.clarity ||
        function (...args: unknown[]) {
          (window.clarity!.q = window.clarity!.q || []).push(args);
        };
      const script = document.createElement('script');
      script.async = true;
      script.src = `https://www.clarity.ms/tag/${encodeURIComponent(projectId)}?ref=bwt`;
      document.head.appendChild(script);
    }

    if (document.querySelector('script[src*="clarity.ms/tag/"]')) {
      return;
    }

    if (typeof window.requestIdleCallback === 'function') {
      idleId = window.requestIdleCallback(injectClarityScript, { timeout: 3500 });
    } else if (document.readyState === 'complete') {
      timerId = setTimeout(injectClarityScript, 1500);
    } else {
      loadHandler = () => {
        timerId = setTimeout(injectClarityScript, 1500);
      };
      window.addEventListener('load', loadHandler, { once: true });
    }

    return () => {
      cancelled = true;
      if (idleId !== null && typeof window.cancelIdleCallback === 'function') {
        window.cancelIdleCallback(idleId);
      }
      if (timerId !== null) {
        clearTimeout(timerId);
      }
      if (loadHandler !== null) {
        window.removeEventListener('load', loadHandler);
      }
    };
  }, [isProdPublicHost, projectId, pathname]);

  return null;
}
