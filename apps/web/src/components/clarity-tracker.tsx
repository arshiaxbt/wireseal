'use client';
// SPDX-License-Identifier: AGPL-3.0-only

import * as React from 'react';
import { usePathname } from 'next/navigation';
import { stripLocalePrefix } from '@/lib/i18n/routing';
import { isPrivacySignalEnabled, isProductionPublicHostname } from '@/lib/analytics';

declare global {
  interface Window {
    clarity?: ((...args: unknown[]) => void) & { q?: Array<IArguments | unknown[]> };
  }
}

const DEFAULT_CLARITY_PROJECT_ID = 'zxsqx9ilvs';
const CLARITY_IDLE_DELAY_MS = 2500;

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

    if (isPrivacySignalEnabled()) {
      try {
        window.clarity?.('consent', false);
        window.clarity?.('stop');
      } catch {
        // Ignore Clarity teardown errors when DNT/GPC is enabled
      }
      return;
    }

    if (isClarityExcludedPathname(pathname)) {
      try {
        window.clarity?.('stop');
      } catch {
        // Ignore Clarity stop errors on excluded routes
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
        function () {
          // Clarity's loader expects the native `arguments` object pushed onto `clarity.q`
          // eslint-disable-next-line prefer-rest-params
          (window.clarity!.q = window.clarity!.q || []).push(arguments);
        };
      const script = document.createElement('script');
      script.async = true;
      script.src = `https://www.clarity.ms/tag/${encodeURIComponent(projectId)}?ref=bwt`;
      script.onerror = () => {
        script.remove();
        injected = false;
      };
      document.head.appendChild(script);
    }

    function triggerOnInteraction() {
      injectClarityScript();
    }

    if (document.querySelector('script[src*="clarity.ms/tag/"]')) {
      return;
    }

    // Load Clarity on first real user interaction or after 2.5s idle so initial TBT stays 0ms
    for (const evt of interactionEvents) {
      window.addEventListener(evt, triggerOnInteraction, { passive: true, once: true });
    }
    timerId = setTimeout(injectClarityScript, CLARITY_IDLE_DELAY_MS);

    return () => {
      cancelled = true;
      cleanupListeners();
    };
  }, [isProdPublicHost, projectId, pathname]);

  return null;
}
