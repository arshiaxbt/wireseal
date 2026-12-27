'use client';
// SPDX-License-Identifier: AGPL-3.0-only

import * as React from 'react';
import dynamic from 'next/dynamic';
import type { AnyApiReferenceConfiguration } from '@scalar/api-reference-react';

const ENDPOINT_INDEX: ReadonlyArray<{
  readonly group: string;
  readonly routes: ReadonlyArray<{ readonly method: string; readonly path: string; readonly summary: string }>;
}> = [
  {
    group: 'Inference & Protocols',
    routes: [
      { method: 'POST', path: '/v1/chat/completions', summary: 'OpenAI-compatible Chat Completions (streaming, tools, modifiers).' },
      { method: 'POST', path: '/v1/responses', summary: 'OpenAI Responses API with structured events & tool orchestration.' },
      { method: 'POST', path: '/v1/messages', summary: 'Anthropic Messages API drop-in for Claude Code & Anthropic SDK.' },
      { method: 'POST', path: '/v1/messages/count_tokens', summary: 'Local token count estimator for Anthropic Messages payloads.' },
      { method: 'POST', path: '/mcp', summary: 'Authenticated Streamable HTTP MCP server (product tools).' },
      { method: 'POST', path: '/docs/mcp', summary: 'Zero-auth Streamable HTTP MCP server for Wireseal docs & catalog.' },
    ],
  },
  {
    group: 'Multimodal & Calibrated Decisions',
    routes: [
      { method: 'POST', path: '/v1/decisions', summary: 'Calibrated System One verdicts & probabilities.' },
      { method: 'POST', path: '/v1/embeddings', summary: 'Dense vector embeddings (float/base64).' },
      { method: 'POST', path: '/v1/rerank', summary: 'Semantic document reranking.' },
      { method: 'POST', path: '/v1/ocr', summary: 'Document OCR extraction.' },
      { method: 'POST', path: '/v1/images/generations', summary: 'Image generation & editing.' },
      { method: 'POST', path: '/v1/audio/speech', summary: 'Text-to-speech audio synthesis.' },
      { method: 'POST', path: '/v1/audio/transcriptions', summary: 'Speech-to-text transcription.' },
      { method: 'POST', path: '/v1/3d/generations', summary: '3D mesh generation (.glb binary or async 202 job).' },
      { method: 'POST', path: '/v1/videos/generations', summary: 'Video synthesis from text or frames.' },
    ],
  },
  {
    group: 'Authenticity, Status & Account',
    routes: [
      { method: 'GET', path: '/v1/receipts/{id}', summary: 'Fetch a signed Ed25519 receipt by ID.' },
      { method: 'GET', path: '/v1/transparency/checkpoint', summary: 'Latest C2SP signed-note Merkle checkpoint.' },
      { method: 'GET', path: '/v1/transparency/{tilePath}', summary: 'RFC 6962 C2SP tlog-tiles proof shards.' },
      { method: 'GET', path: '/.well-known/wireseal-jwks.json', summary: 'Public Ed25519 JWKS verification keyring.' },
      { method: 'GET', path: '/v1/status', summary: 'Live model health & provider status.' },
      { method: 'GET', path: '/v1/observatory', summary: 'Free AI Observatory identity match telemetry.' },
      { method: 'GET', path: '/v1/incidents', summary: 'Recent model identity & tool-safety incidents.' },
      { method: 'GET', path: '/v1/account/quotas', summary: 'Connected pool quota & cooldown snapshot.' },
      { method: 'GET', path: '/v1/account/telemetry', summary: 'Gateway account telemetry & active cooldowns.' },
      { method: 'GET', path: '/v1/account/pool-preferences', summary: 'Read/update saved pool routing preferences.' },
      { method: 'POST', path: '/v1/account/cooldowns/clear', summary: 'Clear active local provider cooldowns.' },
    ],
  },
];

const LazyApiReferenceReact = dynamic(
  async () => {
    const [mod] = await Promise.all([
      import('@scalar/api-reference-react'),
      import('@scalar/api-reference-react/style.css'),
    ]);
    return mod.ApiReferenceReact;
  },
  {
    ssr: false,
    loading: () => (
      <div
        role="status"
        aria-live="polite"
        className="flex min-h-[50vh] items-center justify-center border-y border-border bg-background px-6 py-16 text-xs text-muted-foreground"
      >
        Loading interactive OpenAPI 3.1 explorer…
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
 * Performance-first OpenAPI 3.1 reference surface: renders a zero-JS lightweight SSR
 * endpoint index immediately for fast mobile LCP/TBT, and lazy-loads Scalar + its CSS
 * strictly on explicit user opt-in.
 */
export function ScalarApiReference({ specUrl = '/openapi.json' }: ScalarApiReferenceProps) {
  const [interactiveEnabled, setInteractiveEnabled] = React.useState(false);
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

  if (interactiveEnabled) {
    return (
      <div data-scalar-reference="true" className="min-h-[70vh] w-full overflow-x-clip">
        <LazyApiReferenceReact configuration={configuration} />
      </div>
    );
  }

  return (
    <div data-scalar-reference="index" className="mx-auto w-full max-w-5xl space-y-8 px-5 py-8 sm:px-8">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-border pb-6">
        <div className="max-w-[60ch] space-y-1.5">
          <p className="text-sm font-medium text-foreground">
            OpenAPI 3.1 Endpoint Index
          </p>
          <p className="text-xs leading-relaxed text-muted-foreground">
            Browse every Wireseal REST, multimodal, transparency-log, and MCP route instantly, or
            launch the interactive Scalar request explorer on demand.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <a
            href={specUrl}
            aria-label="Download OpenAPI 3.1 JSON specification"
            className="inline-flex h-9 items-center rounded-full border border-border-strong px-4 font-mono text-xs text-foreground transition-colors hover:bg-surface-hover"
          >
            Download openapi.json
          </a>
          <button
            type="button"
            onClick={() => setInteractiveEnabled(true)}
            className="cta-glint inline-flex h-9 cursor-pointer items-center rounded-full bg-primary px-4 text-xs font-semibold text-primary-foreground transition-opacity hover:opacity-90 instrument-press"
          >
            Load interactive explorer
          </button>
        </div>
      </div>

      <div className="space-y-8">
        {ENDPOINT_INDEX.map((section) => (
          <section key={section.group} className="space-y-3">
            <h2 className="text-sm font-semibold text-foreground">{section.group}</h2>
            <div className="divide-y divide-border border-y border-border">
              {section.routes.map((route) => (
                <div
                  key={`${route.method}:${route.path}`}
                  className="grid grid-cols-1 gap-1 py-3 sm:grid-cols-[72px_260px_1fr] sm:items-baseline sm:gap-4"
                >
                  <span
                    dir="ltr"
                    className={
                      route.method === 'GET'
                        ? 'font-mono text-[11px] font-semibold text-verified'
                        : 'font-mono text-[11px] font-semibold text-foreground'
                    }
                  >
                    {route.method}
                  </span>
                  <code dir="ltr" className="font-mono text-xs text-foreground">
                    {route.path}
                  </code>
                  <span className="text-xs text-muted-foreground">{route.summary}</span>
                </div>
              ))}
            </div>
          </section>
        ))}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-5 text-xs text-muted-foreground">
        <span>Need help integrating?</span>
        <a
          href="mailto:support@wireseal.dev"
          aria-label="Email Wireseal developer support at support@wireseal.dev"
          className="font-mono text-foreground underline underline-offset-4 hover:text-verified"
        >
          support@wireseal.dev
        </a>
      </div>
    </div>
  );
}
