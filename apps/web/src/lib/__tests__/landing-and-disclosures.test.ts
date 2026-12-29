// SPDX-License-Identifier: AGPL-3.0-only
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { MinimalDisclosure } from '@/components/minimal-disclosure';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { ALL_MODELS, PROVIDER_LIST } from '@wireseal/shared/models';
import { MEDIA_MODELS } from '@wireseal/shared/media-models';
import { getFailoverState } from '@/components/landing-lusion-flow';
import HomePage from '@/app/page';
import LocalizedHomePage from '@/app/[locale]/page';
import { WiresealLogo } from '@/components/wireseal-logo';
import { AppProviders } from '@/components/app-providers';
import { getModelPageHref } from '@/lib/model-slugs';
import DevelopersPage from '@/app/developers/page';
import ProvidersPage from '@/app/providers/page';
import GuidesPage from '@/app/guides/page';
import { PricingPageContent } from '@/app/pricing/pricing-page-content';

globalThis.React = React;

vi.mock('next/navigation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('next/navigation')>()),
  useRouter: () => ({ push: vi.fn() }),
}));

describe('Landing motion and live links', () => {
  it('rests before a failure, compresses, detours and recovers before changing lanes', () => {
    const rest = getFailoverState(0.5);
    expect(rest).toMatchObject({ strength: 0, compression: 0, detour: 0 });
    expect(getFailoverState(1.2)).toMatchObject({ strength: 1, compression: 1, detour: 0 });
    const recovery = getFailoverState(3);
    expect(recovery).toMatchObject({ strength: 1, compression: 0, detour: 1 });
    expect(recovery.recovery).toBeGreaterThan(0);
    expect(recovery.recovery).toBeLessThan(1);
    expect(getFailoverState(5).strength).toBe(0);
    expect(getFailoverState(5.3).strength).toBe(0);
    expect(getFailoverState(5.3).failedLane).not.toBe(rest.failedLane);
  });

  it('adds just one diamond flash while keeping both bracket paths fixed', () => {
    const idle = renderToStaticMarkup(React.createElement(WiresealLogo));
    const verified = renderToStaticMarkup(
      React.createElement(WiresealLogo, { verifiedPulse: true }),
    );
    expect(idle).toContain('3.4s');
    expect(idle).not.toContain('<animate');
    expect(verified.match(/<animate\b/g)).toHaveLength(1);
    expect(verified).toContain('repeatCount="1"');
    expect(verified.match(/<path[^>]+>/g)).toEqual(idle.match(/<path[^>]+>/g));
  });

  it('keeps the catalog out of the landing client and passes only ranked link data', async () => {
    const expected = ALL_MODELS
      .filter(model => model.isFlagship && model.routes.some(route => route.complianceGate !== 'data-sale-optin'))
      .sort((a, b) => a.popularityRank - b.popularityRank)
      .map(({ id, name }) => ({ id, name, href: getModelPageHref(id) }));
    const localized = await LocalizedHomePage({ params: Promise.resolve({ locale: 'fa' }) });
    for (const page of [HomePage(), localized]) {
      expect(page.props.flagshipCandidates).toEqual(expected);
    }
    const client = readFileSync(join(process.cwd(), 'src/components/landing-lusion-flow.tsx'), 'utf8');
    expect(client).not.toContain("from '@wireseal/shared/models'");
    expect(client).not.toContain("from '@/lib/model-slugs'");
  });

  it('uses the server-selected key translations in the console and dialogs', () => {
    for (const file of ['keys-console', 'keys-console/key-edit-modal', 'keys-console/env-import-modal']) {
      const component = readFileSync(join(process.cwd(), 'src/components', file + '.tsx'), 'utf8');
      expect(component, file).not.toContain('keys-console-locales/en');
    }
  });

  it('server-renders canonical links only to eligible shared flagship models', () => {
    const html = renderToStaticMarkup(
      React.createElement(AppProviders, {
        children: React.createElement(HomePage),
      }),
    );
    const eligible = ALL_MODELS.filter(
      (model) =>
        model.isFlagship &&
        model.routes.some((route) => route.complianceGate !== 'data-sale-optin'),
    );
    const paths = [...html.matchAll(/href="(\/models\/[^"]+)"/g)].map((m) => m[1]);
    expect(paths.length).toBeGreaterThan(0);
    for (const path of paths) {
      expect(eligible.some((model) => getModelPageHref(model.id) === path)).toBe(true);
    }
  });
});

describe('Server-rendered disclosures', () => {
  it('keeps native semantics and renders a single indicator in compact and full variants', () => {
    for (const compact of [false, true]) {
      const html = renderToStaticMarkup(
        React.createElement(MinimalDisclosure, {
          compact,
          card: true,
          open: true,
          title: 'Details',
          headingId: 'title',
          bodyId: 'notes',
          children: 'Readable on the server',
        }),
      );
      expect(html).toMatch(/<details[^>]* open/);
      expect(html.match(/<svg\b/g)).toHaveLength(1);
      expect(html).toContain('Readable on the server');
      expect(html.includes('<h2 id="title"')).toBe(!compact);
      if (!compact) expect(html).toContain('id="notes"');
    }
  });

  it('uses the same two-way disclosure on every page, including the measured fallback', () => {
    const src = join(process.cwd(), 'src');
    for (const file of readdirSync(src, { recursive: true, encoding: 'utf8' })) {
      if (!file.endsWith('.tsx') || file.endsWith('minimal-disclosure.tsx')) continue;
      expect(readFileSync(join(src, file), 'utf8'), file).not.toMatch(/<(details|summary)\b/);
    }
    const css = readFileSync(join(src, 'app/globals.css'), 'utf8');
    expect(css).toContain('content-visibility 160ms allow-discrete');
    expect(css).toContain('transition-duration: 220ms');
    expect(readFileSync(join(src, 'components/minimal-disclosure.tsx'), 'utf8')).toContain(
      'running.reverse()',
    );
  });

  it.each([
    [GuidesPage, '/guides/free-opencode-api', 'FAQPage'],
    [DevelopersPage, 'https://api.wireseal.dev/v1/messages', 'FAQPage'],
    [ProvidersPage, 'tier-zdr-byok', 'ItemList'],
    [PricingPageContent, '/pricing.md', 'SoftwareApplication'],
  ] as const)('keeps the full %s markup available without JavaScript', (Page, text, schema) => {
    const html = renderToStaticMarkup(React.createElement(Page));
    expect(html).toContain('<details');
    expect(html).not.toMatch(/<details[^>]* open/);
    expect(html).toContain('<summary');
    expect(html).toContain(text);
    expect(html).toContain('application/ld+json');
    expect(html).toContain(schema);
  });

  it('renders the inactive developer samples for clients without JavaScript', () => {
    const html = renderToStaticMarkup(React.createElement(DevelopersPage));
    const fallback = html.match(/<noscript>(.*?)<\/noscript>/s)?.[1];
    expect(fallback).toContain('curl -i');
    expect(fallback).toContain('createWiresealClient');
    expect(fallback).toContain('from wireseal import Wireseal');
  });

  it('keeps localized pricing counts, support links and commands in the HTML', () => {
    const html = renderToStaticMarkup(React.createElement(PricingPageContent, { locale: 'fa' }));
    expect(html).toContain(`${ALL_MODELS.length + MEDIA_MODELS.length}`);
    expect(html).toContain(String(PROVIDER_LIST.length));
    expect(html).toContain('https://wireseal.dev/fa/pricing');
    expect(html).toContain('<bdi dir="ltr">npx wireseal-verify</bdi>');
    expect(html).toContain('id="support"');
  });
});
