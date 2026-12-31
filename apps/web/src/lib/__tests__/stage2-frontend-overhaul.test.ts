// SPDX-License-Identifier: AGPL-3.0-only
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

globalThis.React = React;
import { ALL_MODELS, UPSTREAM_PROVIDER_IDS } from '@wireseal/shared/models';
import { MEDIA_MODELS } from '@wireseal/shared/media-models';
import { GUIDE_SLUGS } from '@wireseal/shared/discovery';
import { AppProviders } from '@/components/app-providers';
import { AppShellFrame } from '@/components/app-shell-frame';
import { KyotoLab } from '@/components/kyoto-lab';
import { RedactDemo } from '@/components/kyoto/redact-demo';
import { MerkleDemo } from '@/components/kyoto/merkle-demo';
import { RouteReplay } from '@/components/kyoto/route-replay';
import { renderRouteMarkdown } from '@/lib/markdown-pages';
import { ALL_GUIDE_PAGES, GUIDE_CLI_QUICKSTARTS } from '@/app/guides/guides-catalog';
import { GITHUB_OUTBOUND_SOURCES, WIRESEAL_FUNNEL_EVENTS } from '@/lib/analytics';

const WEB_ROOT = resolve(import.meta.dirname, '../../..');

describe('Stage 2 frontend overhaul', () => {
  it('places Recent alerts below the curated model table on /verify to prevent CLS', () => {
    const src = readFileSync(resolve(WEB_ROOT, 'src/components/verify-ledger.tsx'), 'utf8');
    const tableIdx = src.indexOf('Curated Models Verification List');
    const alertsIdx = src.indexOf('data-verify-recent-alerts="true"');
    expect(tableIdx).toBeGreaterThan(-1);
    expect(alertsIdx).toBeGreaterThan(tableIdx);
  });

  it('implements tool-neutral First Verified Request with no Claude Code button', () => {
    const src = readFileSync(resolve(WEB_ROOT, 'src/components/keys-console.tsx'), 'utf8');
    const enMain = readFileSync(resolve(WEB_ROOT, 'src/lib/i18n/locales/en.ts'), 'utf8');
    const panelStart = src.indexOf('data-first-verified-request="true"');
    expect(panelStart).toBeGreaterThan(-1);
    const panel = src.slice(panelStart, src.indexOf('</section>', panelStart));
    expect(panel).toContain('activation.run');
    expect(panel).toContain('activation.connect');
    expect(panel).toContain('activation.inspect');
    expect(panel).toContain('<ActivationEvidence');
    expect(panel).toContain('t.common.starOnGithub');
    expect(panel).toContain('rel="noopener noreferrer"');
    expect(panel).not.toMatch(/Use in Claude Code/i);
    expect(enMain).toContain("run: 'Run my first request'");
    expect(enMain).toContain("connect: 'Open Connect'");
    expect(enMain).toContain("inspect: 'Inspect proof'");
    expect(enMain).toContain("signature: 'Receipt signature verified'");
    expect(enMain).toContain("starOnGithub: 'Useful? Star Wireseal on GitHub.'");
  });

  it('uses rel="noopener" on public marketing pages and preserves noreferrer on private routes', () => {
    for (const relPath of [
      'src/components/landing-lusion-flow.tsx',
      'src/app/developers/page.tsx',
      'src/app/about/about-page-content.tsx',
      'src/app/compare/page.tsx',
      'src/app/compare/[slug]/page.tsx',
      'src/app/free/[family]/page.tsx',
    ]) {
      const src = readFileSync(resolve(WEB_ROOT, relPath), 'utf8');
      expect(src, relPath).toContain('rel="noopener"');
    }

    const wrap = (pathname: string) =>
      renderToStaticMarkup(
        React.createElement(AppProviders, { modelCount: ALL_MODELS.length + MEDIA_MODELS.length, providerCount: UPSTREAM_PROVIDER_IDS.length }, React.createElement(AppShellFrame, { pathname }, React.createElement('div', null, 'x'))),
      );

    expect(wrap('/developers')).toMatch(/rel="noopener"[^>]*data-footer-github="true"/);
    expect(wrap('/keys')).toMatch(/rel="noopener noreferrer"[^>]*data-footer-github="true"/);
    expect(wrap('/account')).toMatch(/rel="noopener noreferrer"[^>]*data-footer-github="true"/);
    expect(wrap('/admin')).toMatch(/rel="noopener noreferrer"[^>]*data-footer-github="true"/);
    expect(wrap('/verify/rcpt_demo12345678')).toMatch(/rel="noopener noreferrer"[^>]*data-footer-github="true"/);
    const shellSrc = readFileSync(resolve(WEB_ROOT, 'src/components/app-shell-frame.tsx'), 'utf8');
    expect(shellSrc).toContain('/^\\/(?:keys|chat|account|admin|oauth)(?:\\/|$)|^\\/verify\\/rcpt_/i');
  });

  it('renders Route Replay and all 3 interactive Kyoto Lab demos cleanly', () => {
    const labHtml = renderToStaticMarkup(
      React.createElement(AppProviders, { modelCount: ALL_MODELS.length + MEDIA_MODELS.length, providerCount: UPSTREAM_PROVIDER_IDS.length }, React.createElement(KyotoLab)),
    );
    expect(labHtml).toContain('Route Replay');
    expect(labHtml).toContain('A · :redact Slider');
    expect(labHtml).toContain('B · Chunk Breaker');
    expect(labHtml).toContain('C · Merkle Tree');
    expect(labHtml).toContain('Deterministic demo replay');

    const replayHtml = renderToStaticMarkup(React.createElement(RouteReplay));
    expect(replayHtml).toContain('Provider A');
    expect(replayHtml).toContain('429');
    expect(replayHtml).toContain('Provider C');
    expect(replayHtml).toContain('Signed Receipt');

    const redactHtml = renderToStaticMarkup(React.createElement(RedactDemo));
    expect(redactHtml).toContain('Stays local');
    expect(redactHtml).toContain('Provider-visible');

    const merkleHtml = renderToStaticMarkup(React.createElement(MerkleDemo));
    expect(merkleHtml).toContain('Published Root');
    expect(merkleHtml).toContain('merkle-demo.json');
  });

  it('starts the compatibility guide offline and keeps the Markdown evidence contract in sync', () => {
    const quickstart = GUIDE_CLI_QUICKSTARTS['claude-code-gateway']!;
    expect(quickstart.command).toContain('--report');
    expect(quickstart.command).not.toContain('--live');
    const mirror = renderRouteMarkdown('/guides/claude-code-gateway')!.markdown;
    expect(mirror).toContain(quickstart.command);
    expect(mirror).toContain('verification.receipt');
    expect(mirror).toContain('zdr_refused');
    expect(mirror).not.toMatch(/Offline mode verifies|3s timeout|3-second timeout/);
  });

  it('registers claude-code-gateway and litellm-to-wireseal guides and Roo Code archival note', () => {
    expect(GUIDE_SLUGS).toContain('claude-code-gateway');
    expect(GUIDE_SLUGS).toContain('litellm-to-wireseal');
    expect(GUIDE_CLI_QUICKSTARTS['claude-code-gateway']?.command).toContain('doctor --client claude-code');
    expect(GUIDE_CLI_QUICKSTARTS['litellm-to-wireseal']?.command).toContain('migrate --from litellm');
    expect(ALL_GUIDE_PAGES.find((g) => g.slug === 'claude-code-gateway')?.metaDescription).toContain('ANTHROPIC_API_KEY');
    expect(ALL_GUIDE_PAGES.find((g) => g.slug === 'litellm-to-wireseal')?.metaDescription).toContain('migrate --from litellm');
    expect(ALL_GUIDE_PAGES.find((g) => g.slug === 'free-cline-roo-code-api')?.tldr).toMatch(/May 2026/);
  });

  it('exposes the coarse GitHub outbound allowlist and first-request funnel events', () => {
    expect(WIRESEAL_FUNNEL_EVENTS).toContain('wireseal_github_outbound');
    expect(WIRESEAL_FUNNEL_EVENTS).toContain('wireseal_first_test_started');
    expect(WIRESEAL_FUNNEL_EVENTS).toContain('wireseal_first_gateway_completed');
    expect(GITHUB_OUTBOUND_SOURCES).toEqual([
      'landing',
      'developers',
      'guide',
      'free_hub',
      'verified_receipt',
      'keys_console',
      'cli',
      'kyoto',
    ]);
  });
});
