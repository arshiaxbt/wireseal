'use client';
// SPDX-License-Identifier: AGPL-3.0-only

import * as React from 'react';
import dynamic from 'next/dynamic';
import type { AnyApiReferenceConfiguration } from '@scalar/api-reference-react';
import '@scalar/api-reference-react/style.css';

const LazyApiReferenceReact = dynamic(
  () => import('@scalar/api-reference-react').then((mod) => mod.ApiReferenceReact),
  {
    ssr: false,
    loading: () => (
      <div
        role="status"
        aria-live="polite"
        className="flex min-h-[60vh] items-center justify-center border-y border-border bg-background px-6 py-16 text-xs text-muted-foreground"
      >
        Loading interactive OpenAPI 3.1 reference…
      </div>
    ),
  },
);

function readActiveTheme(): 'dark' | 'light' {
  if (typeof document === 'undefined') return 'dark';
  return document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark';
}

export interface ScalarApiReferenceProps {
  readonly specUrl?: string;
}

/**
 * Self-hosted, client-only Scalar OpenAPI 3.1 interactive explorer.
 * Loaded dynamically with `ssr: false` so `@scalar/api-reference-react` stays
 * strictly in browser static assets (`.open-next/assets/_next/static`) with
 * zero Worker JS bundle overhead and zero external CDN / font CSP dependencies.
 */
export function ScalarApiReference({ specUrl = '/openapi.json' }: ScalarApiReferenceProps) {
  const [themeMode, setThemeMode] = React.useState<'dark' | 'light'>('dark');

  React.useEffect(() => {
    setThemeMode(readActiveTheme());
    const root = document.documentElement;
    const observer = new MutationObserver(() => {
      setThemeMode(readActiveTheme());
    });
    observer.observe(root, { attributes: true, attributeFilter: ['data-theme'] });
    return () => observer.disconnect();
  }, []);

  const configuration = React.useMemo<AnyApiReferenceConfiguration>(
    () => ({
      url: specUrl,
      layout: 'modern',
      theme: 'default',
      darkMode: themeMode === 'dark',
      forceDarkModeState: themeMode,
      hideDarkModeToggle: true,
      withDefaultFonts: false,
      telemetry: false,
      hideClientButton: true,
      showDeveloperTools: 'never',
      persistAuth: false,
      documentDownloadType: 'json',
      customCss: [
        '.scalar-app {',
        '  --scalar-font: var(--font-geist), ui-sans-serif, system-ui, -apple-system, sans-serif;',
        '  --scalar-font-code: var(--font-geist-mono), ui-monospace, SFMono-Regular, Menlo, monospace;',
        '}',
      ].join('\n'),
    }),
    [specUrl, themeMode],
  );

  return (
    <div data-scalar-reference="true" className="min-h-[70vh] w-full overflow-x-clip">
      <LazyApiReferenceReact configuration={configuration} />
    </div>
  );
}
