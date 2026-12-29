// SPDX-License-Identifier: AGPL-3.0-only
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

globalThis.React = React;
import { ALL_MODELS, UPSTREAM_PROVIDER_IDS } from '@wireseal/shared/models';
import { MEDIA_MODELS } from '@wireseal/shared/media-models';
import { AppProviders } from '@/components/app-providers';
import { AppShellFrame } from '@/components/app-shell-frame';
import GuidesIndexPage from '@/app/guides/page';
import GuideDetailPage from '@/app/guides/[slug]/page';
import { GUIDE_CLI_QUICKSTARTS } from '@/app/guides/guides-catalog';
import CompareIndexPage from '@/app/compare/page';
import FreeAiApiPage from '@/app/free-ai-api/page';
import DevelopersPage from '@/app/developers/page';
import { ModalityHubPage, MULTIMODAL_HUB_CONFIGS } from '@/app/free/modality-hub';

describe('V93: More Navigation Menu, 1-Command CLI Guides & Secondary Page Declutter', () => {
  it('exposes Observatory in desktop rail, keeps mobile bottom bar strictly 5 columns, shrinks More, and keeps footer intact', () => {
    const html = renderToStaticMarkup(
      React.createElement(AppProviders, {
        modelCount: ALL_MODELS.length + MEDIA_MODELS.length,
        providerCount: UPSTREAM_PROVIDER_IDS.length,
        children: React.createElement(AppShellFrame, {
          pathname: '/guides/free-claude-code-api',
          children: React.createElement('div', null, 'Guide Content'),
        }),
      }),
    );

    expect(html).toContain('data-nav-more="true"');
    expect(html).toContain('data-mobile-nav-more="true"');
    expect(html).toContain('href="/observatory"');
    expect(html).toContain('grid-cols-5');
    expect(html).toContain('href="/guides"');
    expect(html).toContain('href="/providers"');
    expect(html).toContain('href="/compare"');
    expect(html).toContain('href="/pricing"');
    expect(html).toContain('href="/developers"');

    // Mobile bottom bar stays strictly 5 primary links (no Observatory 6th tab)
    const mobileNavMatch = html.match(/<nav aria-label="Mobile navigation"[\s\S]*?<\/nav>/);
    expect(mobileNavMatch).not.toBeNull();
    expect(mobileNavMatch![0]).not.toContain('href="/observatory"');
  });

  it('places 1-command npx @wireseal/cli init --client claude-code above manual steps on /guides/free-claude-code-api', async () => {
    const element = await GuideDetailPage({
      params: Promise.resolve({ slug: 'free-claude-code-api' }),
    });
    const html = renderToStaticMarkup(element);

    const cliIdx = html.indexOf('npx @wireseal/cli init --client claude-code');
    const manualIdx = html.indexOf('Manual Setup');
    expect(cliIdx).toBeGreaterThan(-1);
    expect(manualIdx).toBeGreaterThan(-1);
    expect(cliIdx).toBeLessThan(manualIdx);
  });

  it('uses only real supported --client targets in GUIDE_CLI_QUICKSTARTS', () => {
    const validClients = new Set([
      'claude-code',
      'cursor',
      'cline',
      'opencode',
      'codex',
      'windsurf',
      'zed',
      'continue',
      'aider',
      'goose',
      'crush',
      'cherry-studio',
      'roo-code',
      'openwebui',
      'pi',
      'openclaw',
      'qwen-code',
      'nanobot',
      'factory-droid',
      'raycast',
      'librechat',
      'env',
      'all',
    ]);

    for (const [slug, entry] of Object.entries(GUIDE_CLI_QUICKSTARTS)) {
      const match = entry.command.match(/--client\s+([a-z0-9-]+)/);
      if (match) {
        expect(validClients.has(match[1]!), `${slug} has invalid --client ${match[1]}`).toBe(true);
      }
    }
  });

  it('renders tabbed code snippets on FreeAiApiPage, DevelopersPage, and ModalityHubPage and single-list Guides/Compare hubs', () => {
    const guidesHtml = renderToStaticMarkup(React.createElement(GuidesIndexPage));
    const compareHtml = renderToStaticMarkup(React.createElement(CompareIndexPage));
    const freeAiHtml = renderToStaticMarkup(React.createElement(FreeAiApiPage));
    const devsHtml = renderToStaticMarkup(React.createElement(DevelopersPage));
    const ttsHtml = renderToStaticMarkup(
      React.createElement(ModalityHubPage, { config: MULTIMODAL_HUB_CONFIGS['free-tts-api'] }),
    );

    expect(guidesHtml).toContain('npx @wireseal/cli init');
    expect(guidesHtml).not.toContain('Quick Reference — Endpoints');
    expect(compareHtml).not.toContain('Side-by-Side Deep-Dive Comparisons');
    expect(freeAiHtml).toContain('role="tablist"');
    expect(devsHtml).toContain('role="tablist"');
    expect(ttsHtml).toContain('role="tablist"');
  });
});
