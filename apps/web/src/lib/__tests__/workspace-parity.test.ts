// SPDX-License-Identifier: AGPL-3.0-only
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { ALL_MODELS, PROVIDER_METADATA } from '@wireseal/shared/models';
import { MEDIA_MODELS } from '@wireseal/shared/media-models';
import ChatPage from '@/app/chat/page';
import LocalizedChatPage from '@/app/[locale]/chat/page';
import { VerifyLedger } from '@/components/verify-ledger';
import { AppProviders } from '@/components/app-providers';
import { ServerDirectoryProvider } from '@/components/server-directory-provider';
import { BeamSplitModels } from '@/components/beam-split-models';
import { StatusRegistry } from '@/components/status-registry';
import { Sparkline24h } from '@/components/sparkline-24h';
import { I18nProvider } from '@/lib/i18n/context';
import { ObservatoryView } from '@/components/observatory-view';
import { WorkspaceHeaderStrip } from '@/components/workspace-header-strip';
import { getServerMessages } from '@/lib/i18n/server';
import { SUPPORTED_LOCALES } from '@/lib/i18n/types';

globalThis.React = React;

const feed = vi.hoisted(() => ({ incidentsLoaded: false, incidentFeedFailed: false }));
vi.mock('@/components/directory-provider', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/components/directory-provider')>()),
  useDirectory: () => feed,
}));
vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  useSearchParams: () => new URLSearchParams(),
  useRouter: () => ({ push: vi.fn() }),
}));

function render(child: React.ReactNode) {
  return renderToStaticMarkup(React.createElement(AppProviders, null, child));
}

describe('Server workspace parity', () => {
  it('uses the same logical widths and direction for sort controls and model metrics', () => {
    const html = render(
      React.createElement(ServerDirectoryProvider, null, React.createElement(BeamSplitModels)),
    );
    const controls = html.slice(
      html.indexOf('data-sort-col="name"'),
      html.indexOf('data-model-row='),
    );
    expect(controls).not.toContain('dir="ltr"');
    expect(controls).toContain('aria-label="Context · Ctx"');
    // Listing the models must not require hydration to reveal the first groups.
    expect(html.match(/<section\b[^>]*style="[^"]*opacity:\s*0[;"]/g)).toBeNull();
    const row = html.split('data-model-row=')[1]?.split('</button>')[0] ?? '';
    expect(row).toMatch(/<button[^>]*><div class="[^"]*min-w-0 flex-1/);
    for (const [key, width, breakpoint] of [
      ['pools', 'w-20', 'lg:inline'],
      ['context', 'w-12', 'sm:w-16'],
      ['speed', 'w-14', 'sm:w-20'],
    ] as const) {
      const control = controls.split(`data-sort-col="${key}"`)[1]?.split('>')[0];
      expect(control).toContain(width);
      expect(control).toContain(breakpoint);
      expect(row).toMatch(new RegExp(`<span class="[^"]*${width} text-end[^"]*${breakpoint}`));
    }
  });

  it.each(SUPPORTED_LOCALES)(
    'uses the localized catalog count in the %s Chat shell and JSON-LD',
    async (locale) => {
      const page =
        locale === 'en'
          ? ChatPage()
          : await LocalizedChatPage({ params: Promise.resolve({ locale }) });
      const [schema, boundary] = page.props.children;
      const graph = JSON.parse(schema.props.dangerouslySetInnerHTML.__html)['@graph'];
      const html = renderToStaticMarkup(boundary.props.fallback);
      const count = new Intl.NumberFormat(locale).format(ALL_MODELS.length + MEDIA_MODELS.length);
      const expected = getServerMessages(locale).chat.subtitle.replace('{models}', count);
      expect(expected).toContain(count);
      expect(
        graph.find((item: { '@type': string }) => item['@type'] === 'WebApplication').description,
      ).toBe(expected);
      expect(html).toContain(expected);
      expect(html).toContain('<h1');
      expect(html).not.toContain('{models}');
    },
  );

  it.each(['loading', 'error', 'ready'])(
    'only claims zero swaps for a loaded feed (%s)',
    (state) => {
      feed.incidentsLoaded = state === 'ready';
      feed.incidentFeedFailed = state === 'error';
      const html = render(React.createElement(VerifyLedger));
      expect(html).toContain(`data-incident-state="${state}"`);
      expect(html.includes(getServerMessages('en').verify.noSwaps24h)).toBe(state === 'ready');
    },
  );

  it('does not present static Verify rows as live or as confirmed ZDR routes', () => {
    const html = render(React.createElement(ServerDirectoryProvider, null, React.createElement(VerifyLedger)));
    expect(html.match(/role="img" aria-label="Unknown"/g)?.length ?? 0).toBe(ALL_MODELS.length);
    expect(html.includes('<span>ZDR</span>')).toBe(false);
  });

  it.each(SUPPORTED_LOCALES)('describes receipt evidence without making a live claim in %s', locale => {
    const t = getServerMessages(locale);
    const html = render(React.createElement(I18nProvider, { initialLocale: locale, initialMessages: t },
      React.createElement(VerifyLedger)));
    const guide = html.split('data-receipt-lifecycle="true"')[1]!.split('</details>')[0]!;
    expect(guide).not.toMatch(/100[%％]|%100|۱۰۰٪|١٠٠٪/);
    const [summary, explanation] = guide.split('</summary>');
    expect(summary).toContain(renderToStaticMarkup(t.extras.verify.receiptGuide));
    expect(summary).not.toContain('Catalog Live');
    for (const point of ['Ed25519', 'SSE', 'X-Wireseal-Persist-Receipt: true']) {
      expect(explanation).toContain(point);
    }
    expect(t.proofDrawer.noSavedBody).not.toContain('Ed25519');
  });

  it('prerenders the public log observation as unknown on all three workspaces', () => {
    for (const component of [
      React.createElement(VerifyLedger),
      React.createElement(ServerDirectoryProvider, null, React.createElement(StatusRegistry)),
      React.createElement(ObservatoryView, { initialData: null }),
    ]) {
      const html = render(component);
      expect(html.includes('data-publication="unknown"')).toBe(true);
      for (const label of ['Latest signed checkpoint', 'Oldest pending receipt', 'Publication status']) {
        expect(html.includes(label)).toBe(true);
      }
    }
  });

  it('keeps the silk background, heading and action in one accessible header', () => {
    const html = render(
      React.createElement(
        WorkspaceHeaderStrip,
        { seed: 1.2, title: 'Catalog' },
        React.createElement('button', null, 'Get key'),
      ),
    );
    expect(html.match(/<canvas\b/g)).toHaveLength(1);
    expect(html).toMatch(/class="[^"]*items-center[^"]*gap-3[^"]*"><h1/);
    expect(html).toMatch(
      /<header[^>]*aria-labelledby="workspace-title".*<h1 id="workspace-title".*>Catalog<\/h1>.*<button>Get key<\/button>.*<\/header>/s,
    );
  });

  it('pins quiet hours to the directory timestamp and rejects unavailable telemetry', () => {
    const row = { hourUtc: '2025-01-02T03:00:00Z', calls: 1, okCalls: 1, okRate: 1,
      p50TtftMs: 214, p50TokPerSec: null };
    const chart = (buckets: readonly typeof row[]) => render(React.createElement(Sparkline24h, {
      modelName: 'Fixture', observedAt: '2025-01-02T05:34:00Z', buckets,
    }));
    const html = chart([row]);
    expect(html.split('fill-opacity="0.78"')[1]?.match(/<rect/g)).toHaveLength(2);
    expect(html).toContain(getServerMessages('en').proofDrawer.oneCall);
    const unusable = chart([
      { ...row, hourUtc: '2025-01-01T05:00:00Z' },
      { ...row, hourUtc: '2025-01-02T06:00:00Z' },
      { ...row, hourUtc: 'unknown' },
      { ...row, okCalls: 3 },
    ]);
    expect(unusable).toContain(getServerMessages('en').status.catalogLive);
  });

  it('uses the midpoint of two hourly medians and ignores empty hours in the trend', () => {
    const buckets = [100, 0, 300].map((p50TtftMs, hour) => ({
      hourUtc: `2025-01-02T0${hour}:00:00Z`, calls: hour === 1 ? 0 : 1,
      okCalls: hour === 1 ? 0 : 1, okRate: 1, p50TtftMs, p50TokPerSec: null,
    }));
    const html = render(React.createElement(Sparkline24h, { modelName: 'Fixture', observedAt: '2025-01-02T03:00:00Z', buckets }));
    const trend = html.match(/<path d="([^"]+)"/)?.[1];
    expect(trend?.match(/M/g)).toHaveLength(2);
    expect(trend).not.toContain('L');
    expect(html).toContain(getServerMessages('en').observatory.kpiMedianTtftTemplate.replace('{ms}', '200'));
  });

  it.each(SUPPORTED_LOCALES)('labels measured and idle status charts in %s', (locale) => {
    const t = getServerMessages(locale);
    const chart = (buckets: React.ComponentProps<typeof Sparkline24h>['buckets'], liveAvailable = true) =>
      renderToStaticMarkup(React.createElement(I18nProvider, { initialLocale: locale, initialMessages: t },
        React.createElement(Sparkline24h, { modelName: 'Fixture', observedAt: '2025-01-02T03:00:00Z', buckets, liveAvailable })));
    const idle = chart([]);
    expect(idle).toContain(renderToStaticMarkup(t.status.catalogLive));
    expect(idle).toContain(renderToStaticMarkup(t.proofDrawer.calls.replace('{count}', '0')));
    expect(chart([], false)).toContain(renderToStaticMarkup(t.common.offline));
    const measured = chart([{
      hourUtc: '2025-01-02T03:00:00Z', calls: 4, okCalls: 3, okRate: 0.75,
      p50TtftMs: 214, p50TokPerSec: null,
    }]);
    expect(measured).toContain(renderToStaticMarkup(t.proofDrawer.calls.replace('{count}', '4')));
    expect(measured).toContain(renderToStaticMarkup(t.workspace.success));
    expect(measured).toContain('75%');
    expect(measured).toContain(renderToStaticMarkup(t.observatory.kpiMedianTtftTemplate.replace('{ms}', '214')));
  });

  it('does not present a static catalog as live observations before a route feed arrives', () => {
    const html = render(
      React.createElement(ServerDirectoryProvider, null, React.createElement(StatusRegistry)),
    );
    const copy = getServerMessages('en');
    expect(html.includes(`${ALL_MODELS.length}/${ALL_MODELS.length} LLMs`)).toBe(false);
    expect(html.includes(`>${copy.common.online}</span>`)).toBe(false);
    expect(html.includes('catalog live, awaiting observed calls')).toBe(false);
    expect(html.includes(copy.status.liveChecking)).toBe(true);
    expect(html.includes(ALL_MODELS[0]!.name)).toBe(true);
  });

  it('uses the catalog base allowance and marks typical speed as an estimate on both layouts', () => {
    const html = render(
      React.createElement(ServerDirectoryProvider, null, React.createElement(StatusRegistry)),
    );
    const provider = PROVIDER_METADATA.openrouter;
    const quota = `${provider.shortName} · ${provider.estimatedDailyRequests} RPD`;
    const models = ALL_MODELS.filter(m => m.routes[0]?.provider === provider.id);
    expect(models.length).toBeGreaterThan(0);
    expect(html.split(quota)).toHaveLength(2 * models.length + 1);
    expect(html).not.toContain('50–1,000 req/d');
    expect(html.match(/≈\d+ t\/s/g)).toHaveLength(2 * ALL_MODELS.length);
    expect(html).toContain(getServerMessages('en').workspace.routes);
  });

  it('renders the status summary at full contrast before hydration', () => {
    const html = render(
      React.createElement(ServerDirectoryProvider, null, React.createElement(StatusRegistry)),
    );
    const section = html.split('data-incident-state=')[0]!.split('<section').pop();
    expect(section).toContain(getServerMessages('en').extras.status.onlineModels);
    expect(section).not.toMatch(/<div\b[^>]*style="[^"]*opacity:\s*0[;"]/);
  });

  it('puts Refresh inside the Observatory strip and the subtitle below it', () => {
    const html = render(React.createElement(ObservatoryView, { initialData: null }));
    expect(html).not.toMatch(/<tbody\b[^>]*style="[^"]*opacity:\s*0[;"]/);
    const [header, body] = html.split('</header>');
    const t = getServerMessages('en');
    expect(header).toContain('data-workspace-strip');
    expect(header).toContain(`>${t.nav.observatory}<`);
    expect(header).toContain(t.observatory.refresh);
    expect(body).toContain(':fast');
  });

  it.each([false, true])('withholds Observatory denominators without a snapshot (offline=%s)', offlineDemo => {
    const html = render(React.createElement(ObservatoryView, { initialData: null, offlineDemo }));
    const kpis = html.split('Observed Calls (24h)')[1]!.split('</section>')[0]!;
    expect(kpis.includes('Provider Coverage')).toBe(true);
    expect(kpis.includes('0/0')).toBe(false);
    expect(kpis.includes('Below threshold')).toBe(false);
    expect(kpis.includes('min samples')).toBe(false);
    expect(kpis).toContain('Unknown');
    expect(html.includes('motion-safe:animate-spin')).toBe(!offlineDemo);
  });

  it('distinguishes live checks from receipt lookup in every locale', () => {
    for (const locale of SUPPORTED_LOCALES) {
      const { verify, proofDrawer } = getServerMessages(locale);
      expect(proofDrawer.runLiveShort.trim(), locale).not.toBe('');
      expect(proofDrawer.runLiveShort, locale).not.toBe(verify.lookupButton);
    }
  });

  it.each(['silent-swap', 'upstream-offline'] as const)(
    'shows a compact %s summary and keeps receipt lookup separate from live checks',
    (type) => {
      feed.incidentsLoaded = true;
      feed.incidentFeedFailed = false;
      const incidents = ['a', 'b'].map((id) => ({
        id,
        type,
        provider: 'nvidia-nim',
        modelId: 'example/model',
        detail: 'Example',
        createdAt: new Date().toISOString(),
      }));
      const html = render(
        React.createElement(ServerDirectoryProvider, { slimDirectory: {
            source: 'gateway-live',
            generatedAt: '',
            keyId: null,
            jwks: { keys: [] },
            checkpoint: null,
            modelStates: [],
            offlineProviders: [],
            incidents,
          } }, React.createElement(VerifyLedger)),
      );
      const header = html.split('</header>')[0]!;
      expect(header).toContain(
        type === 'silent-swap' ? '2 swaps · 2 incidents' : '0 swaps · 2 incidents',
      );
      expect(header).toContain(type === 'silent-swap' ? 'bg-failed' : 'bg-degraded');
      expect(header.includes('border-failed/30')).toBe(type === 'silent-swap');
      expect(header).toContain('backdrop-blur-md');
      expect(header).toContain('>Live check<');
      expect(header).not.toContain('>Check<');
      expect(html).toMatch(
        /<div dir="ltr"[^>]*><svg[^>]*shield-check.*?<\/svg><input[^>]*placeholder="rcpt_\.\.\."/,
      );
      expect(html).toContain('><bdi dir="ltr">NVIDIA NIM</bdi><span aria-hidden="true">·</span>');
    },
  );
});
