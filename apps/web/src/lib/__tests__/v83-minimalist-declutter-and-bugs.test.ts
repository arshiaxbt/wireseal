// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ALL_GUIDE_PAGES } from '@/app/guides/guides-catalog';
import { SUPPORTED_LOCALES } from '@/lib/i18n';
import { getServerMessages } from '@/lib/i18n/server';

const WEB_ROOT = resolve(import.meta.dirname, '../../..');

function readWeb(relPath: string): string {
  return readFileSync(resolve(WEB_ROOT, relPath), 'utf8');
}

describe('V83 Minimalist Declutter & Hidden Bug Regression Guards', () => {
  it.each(SUPPORTED_LOCALES)('names the strict ZDR control consistently in %s', (locale) => {
    const t = getServerMessages(locale);
    expect(t.extras.chat.modZdr).toContain('ZDR');
    const policy = t.extras.chat.modZdr.replace(' (ZDR)', '').toLowerCase();
    expect(t.wizard.enforceZdrLabel.toLowerCase()).toContain(policy);
    expect(t.connect.slugModifiersDesc).toContain(':zdr');
    expect(t.connect.slugModifiersDesc.toLowerCase()).toContain(policy);
    expect(JSON.stringify(t)).not.toMatch(/بدون آموزش \(ZDR\)|ZDR 零训练/);
    // Peer availability depends on the model, eligible routes and account.
    expect(t.home.neverStopHint).not.toMatch(/[3۳٣]/);
    expect(t.extras.connect.peerFailoverDesc).not.toMatch(/[3۳٣]/);
  });

  it('reserves the retention claim for opt-in ZDR routes in guides', () => {
    expect(JSON.stringify(ALL_GUIDE_PAGES)).not.toMatch(/strict no-training rout|Zero prompt logs/i);
  });

  it('shares strip geometry while keeping one live canvas per workspace', () => {
    const strip = readWeb('src/components/workspace-header-strip.tsx');
    expect(strip).toContain('<OpticalSilkCanvas');
    expect(strip).not.toContain('key={seed}');
    expect(strip).toContain('min-h-[68px]');
    expect(strip).toContain('sm:min-h-[76px]');
    for (const [component, seed] of [
      ['beam-split-models', '1.2'],
      ['keys-console', '2.4'],
      ['observatory-view', '3.6'],
      ['connect-guide', 'studioSeed(effectiveModelId, target)'],
      ['verify-ledger', '4.8'],
    ]) {
      const source = readWeb(`src/components/${component}.tsx`);
      expect(source).toContain('<WorkspaceHeaderStrip');
      expect(source).toContain(`seed={${seed}}`);
      expect(source).not.toContain('<OpticalSilkCanvas');
    }
  });

  it('opens a fresh key editor per selection without reinitializing drafts or rotation on refresh', () => {
    const parent = readWeb('src/components/keys-console.tsx');
    const edit = readWeb('src/components/keys-console/key-edit-modal.tsx');
    expect(parent).toContain('key={editingKey.id}');
    expect(parent).toContain('apiKeyRecord={editingKey}');
    expect(edit).toContain('React.useState(apiKeyRecord.name)');
    expect(edit).not.toContain('setRotatedKey(null)');
    expect(edit).not.toContain('}, [apiKeyRecord])');
  });

  it('removes per-row Needs/Free Cloud quota pills and raw {provider} fallback from /models', () => {
    const modelsSrc = readWeb('src/components/beam-split-models.tsx');
    expect(modelsSrc).not.toContain('data-model-quota-state');
    expect(modelsSrc).not.toContain('data-unlocked-indicator');
    expect(modelsSrc).not.toContain('t.chat.quotaNeedsSetup');
    expect(modelsSrc).toContain('<WorkspaceHeaderStrip');
    // RTL logical utilities fixed
    expect(modelsSrc).toContain('rtl:bg-gradient-to-r');
    expect(modelsSrc).toContain('lg:border-s');
    expect(modelsSrc).not.toContain('lg:border-l lg:pl-6');
  });

  it('removes per-row Needs/Free Cloud pills, Free Cloud tautology, and Star nag from /chat', () => {
    const chatSrc = readWeb('src/components/chat-workspace.tsx');
    const composerSrc = readWeb('src/components/chat/chat-composer.tsx');
    const turnSrc = readWeb('src/components/chat/chat-turn.tsx');

    expect(chatSrc).not.toContain('formatModelQuotaBadge');
    expect(chatSrc).not.toContain('formatVirtualRouterQuotaBadge');
    expect(chatSrc).not.toContain('readyExplainBanner');
    expect(chatSrc).not.toContain('quotaPopoverOpen');
    expect(chatSrc).toContain("e.healthState !== 'pruned'");

    expect(composerSrc).not.toContain('/imagine <prompt>');
    expect(composerSrc).toContain('role="alert"');
    expect(composerSrc).toContain('Math.max(36, el.scrollHeight)');
    expect(composerSrc).toContain('py-[7px] text-sm leading-[22px]');

    expect(turnSrc).not.toContain('showStarLink');
    expect(turnSrc).not.toContain('t.chat.starCta');
  });

  it('removes duplicate Kilo card, UnlockedModelsInspector, false ping Verified, and RTL switch bugs from /keys', () => {
    const keysSrc = readWeb('src/components/keys-console.tsx');
    const badgesSrc = readWeb('src/components/keys-console/provider-badges.tsx');
    const editSrc = readWeb('src/components/keys-console/key-edit-modal.tsx');
    const usageSrc = readWeb('src/components/usage-dashboard.tsx');

    expect(keysSrc).not.toContain('UnlockedModelsInspector');
    expect(keysSrc).toContain('<WorkspaceHeaderStrip');
    expect(keysSrc).toMatch(
      /label=\{baseEndpoint\}[^>]*border-border-strong\/75 bg-background\/72[^>]*backdrop-blur-md/,
    );
    expect(keysSrc).not.toContain('pingReceiptNote');
    expect(keysSrc).not.toContain('byokMode');
    expect(keysSrc).toContain('dir="ltr"');
    expect(keysSrc).toContain('rtl:rotate-180');

    // Non-ZDR orange pills silenced on provider rows
    expect(badgesSrc).not.toContain('Non-ZDR / Trains');
    // KeyEditModal clamps 0 RPM to 1 instead of resetting to 120
    expect(editSrc).toContain('Math.max(1, Math.min(120');
    // Usage dashboard removes duplicate Zero-PII badges & unused ?id= param
    expect(usageSrc).not.toContain('Zero-PII Metadata');
    expect(usageSrc).not.toContain('/verify?id=');
  });

  it('syncs /verify incidents, enforces 24h incident cutoff, and fixes /status non-green incidents & live-first sort', () => {
    const dataSrc = readWeb('src/lib/wireseal-data.ts');
    const verifySrc = readWeb('src/components/verify-ledger.tsx');
    const statusSrc = readWeb('src/components/status-registry.tsx');
    const dirSrc = readWeb('src/components/directory-provider.tsx');
    const proofSrc = readWeb('src/components/proof-drawer.tsx');

    expect(dataSrc).toContain('gte(table.createdAt');
    expect(verifySrc).toContain('directory.incidents');
    expect(verifySrc).toContain('incidentsLoaded');
    expect(verifySrc).not.toContain('Saved receipt (D1 · 7d)');
    expect(verifySrc).not.toContain('Non-ZDR / Trains');
    expect(statusSrc).not.toContain('Non-ZDR / Trains');
    expect(statusSrc).not.toContain('0 samples');
    expect(statusSrc).toContain("entry.healthState === 'pruned'");
    expect(statusSrc).toContain('rtl:rotate-180');
    expect(dirSrc).toContain('buildFallbackUnknownEntry');
    expect(proofSrc).not.toContain('Saved receipt (7d D1)');
    expect(proofSrc).not.toContain('Track A');
  });

  it('fixes /connect Vercel AI SDK media install mismatch, Claude Stdio mode, RTL dropdown, and 0-deps spam', () => {
    const connectSrc = readWeb('src/components/connect-guide.tsx');
    const mcpSrc = readWeb('src/components/mcp-connect-showcase.tsx');

    expect(connectSrc).toContain('<WorkspaceHeaderStrip');
    expect(connectSrc).not.toContain('0 deps · Apache-2.0');
    expect(connectSrc).not.toContain("transformOrigin: 'top left'");
    expect(connectSrc).toContain('start-0');
    expect(mcpSrc).toContain('claude_desktop_config.json');
  });

  it('keeps /providers, model detail, and drawers free of duplicate columns, stale dates, and offline scatter points', () => {
    const providersSrc = readWeb('src/app/providers/page.tsx');
    const modelPageSrc = readWeb('src/app/models/[...slug]/page.tsx');
    const chainSrc = readWeb('src/components/chain-drawer.tsx');
    const compareSrc = readWeb('src/components/compare-drawer.tsx');
    const modalSrc = readWeb('src/components/get-key-modal.tsx');

    expect(providersSrc).not.toContain('Updated {SEO_LAST_UPDATED_LABEL}');
    expect(providersSrc).not.toContain('<th className="px-4 py-2.5 font-medium">Access</th>');
    expect(modelPageSrc).not.toContain("idx > 0 ? ', ' : ''");
    const enLocale = readWeb('src/lib/i18n/locales/en.ts');
    expect(chainSrc).not.toContain('Non-ZDR');
    expect(chainSrc).not.toContain("'openai/gpt-6.2-sol'");
    expect(chainSrc).toContain('t.extras.chainDrawer.loadTopZdr');
    expect(enLocale).toContain("loadTopZdr: 'Load top ZDR chain'");
    expect(compareSrc).not.toContain('Pareto Frontier');
    expect(compareSrc).not.toContain('Track A');
    expect(modalSrc).not.toContain('directOAuthStartPath');
  });

  it('prevents landing fast-scroll canvas freeze and keeps chat popover labels human-readable', () => {
    const landingSrc = readWeb('src/components/landing-lusion-flow.tsx');
    const landingCss = readWeb('src/components/landing-lusion-flow.css');
    const compareSrc = readWeb('src/components/compare-drawer.tsx');
    const composerSrc = readWeb('src/components/chat/chat-composer.tsx');
    const chatSrc = readWeb('src/components/chat-workspace.tsx');
    const enLocale = readWeb('src/lib/i18n/locales/en.ts');

    // Footer intersection must never freeze the canvas unless truly full-viewport
    expect(landingSrc).not.toContain('entry.intersectionRatio > 0.75');
    expect(landingSrc).toContain('entry.boundingClientRect.bottom >= window.innerHeight - 4');
    expect(landingSrc).toContain('stillCatchingUp');
    expect(landingSrc).toContain('computeMorphWeights(scrollProgress, chapterCenters)');
    expect(landingSrc).toContain('cachedFooterTop');
    expect(landingSrc).toContain("setAttrIfChanged(topbarRef.current, 'data-scrolled'");
    expect(landingCss).toContain('.lusion-topbar[data-scrolled="true"]::before');

    // CompareDrawer scatter plot matches live p50TokPerSec shown on cards
    expect(compareSrc).toContain('entry.passive.p50TokPerSec ?? entry.model.typicalTokPerSec');

    // Chat options popover shows localized human labels alongside modifier tags, and placeholder fits 1 line on mobile
    expect(composerSrc).toContain('t.extras.chat.modZdr');
    expect(enLocale).toContain("modZdr: 'Zero data retention (ZDR)'");
    expect(enLocale).toContain("composerPlaceholder: 'Message Wireseal...'");

    // Dark-mode Usable | All toggle in Model Picker uses high-contrast active pill
    expect(chatSrc).toContain('layoutId="chat-picker-scope"');
    expect(chatSrc).toContain('border border-border-strong bg-surface-hover');
  });
});
