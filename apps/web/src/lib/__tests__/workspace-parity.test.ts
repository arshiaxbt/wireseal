// SPDX-License-Identifier: AGPL-3.0-only
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { ALL_MODELS } from '@wireseal/shared/models';
import { MEDIA_MODELS } from '@wireseal/shared/media-models';
import ChatPage from '@/app/chat/page';
import LocalizedChatPage from '@/app/[locale]/chat/page';
import { VerifyLedger } from '@/components/verify-ledger';
import { AppProviders } from '@/components/app-providers';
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
  return renderToStaticMarkup(React.createElement(AppProviders, { children: child }));
}

describe('Server workspace parity', () => {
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

  it('keeps the silk background, heading and action in one accessible header', () => {
    const html = render(
      React.createElement(WorkspaceHeaderStrip, {
        seed: 1.2,
        title: 'Catalog',
        children: React.createElement('button', null, 'Get key'),
      }),
    );
    expect(html.match(/<canvas\b/g)).toHaveLength(1);
    expect(html).toMatch(
      /<header[^>]*aria-labelledby="workspace-title".*<h1 id="workspace-title".*>Catalog<\/h1>.*<button>Get key<\/button>.*<\/header>/s,
    );
  });
});
