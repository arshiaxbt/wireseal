'use client';
// SPDX-License-Identifier: AGPL-3.0-only

import * as React from 'react';
import { usePathname } from 'next/navigation';
import { stripLocalePrefix } from '@/lib/i18n/routing';
import { isPrivacySignalEnabled } from '@/lib/routing-prefs';

declare global {
  interface Window {
    clarity?: ((...args: unknown[]) => void) & { q?: unknown[][] };
  }
}

const DEFAULT_CLARITY_PROJECT_ID = 'zxsqx9ilvs';

function isClarityExcludedPathname(rawPathname: string | null): boolean {
  if (!rawPathname) return false;
  const pathname = stripLocalePrefix(rawPathname);
  return (
    pathname === '/keys' ||
    pathname.startsWith('/keys/') ||
    pathname === '/chat' ||
    pathname.startsWith('/chat/') ||
    pathname === '/admin' ||
    pathname.startsWith('/admin/')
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

    if (isClarityExcludedPathname(pathname) || isPrivacySignalEnabled()) {
      try {
        window.clarity?.('consent', false);
      } catch {
        // Ignore Clarity teardown errors on excluded routes
      }
      return;
    }

    let cancelled = false;
    let injected = false;
    let timerId: ReturnType<typeof setTimeout> | null = null;
    const interactionEvents: ReadonlyArray<keyof WindowEventMap> = [
      'pointerdown',
      'keydown',
      'touchstart',
      'scroll',
    ];

    function cleanupListeners() {
      for (const evt of interactionEvents) {
        window.removeEventListener(evt, triggerOnInteraction);
      }
      if (timerId !== null) {
        clearTimeout(timerId);
        timerId = null;
      }
    }

    function injectClarityScript() {
      if (
        cancelled ||
        injected ||
        isClarityExcludedPathname(window.location.pathname) ||
        isPrivacySignalEnabled()
      ) {
        return;
      }
      injected = true;
      cleanupListeners();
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

    function triggerOnInteraction() {
      injectClarityScript();
    }

    if (document.querySelector('script[src*="clarity.ms/tag/"]')) {
      return;
    }

    // Load Clarity on first real user interaction or after 7.5s idle so initial TBT stays 0ms
    for (const evt of interactionEvents) {
      window.addEventListener(evt, triggerOnInteraction, { passive: true, once: true });
    }
    timerId = setTimeout(injectClarityScript, 7500);

    return () => {
      cancelled = true;
      cleanupListeners();
    };
  }, [isProdPublicHost, projectId, pathname]);

  return null;
}
