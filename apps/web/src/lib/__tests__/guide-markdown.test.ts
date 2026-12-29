// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vitest';
import { ALL_COMPARE_PAGES } from '@/app/compare/compare-catalog';
import { ALL_GUIDE_PAGES, GUIDE_CLI_QUICKSTARTS } from '@/app/guides/guides-catalog';
import { getLiveCatalogStats, resolveModelsByIds } from '../seo-guides-data';
import { renderRouteMarkdown } from '../markdown-pages';
import { getModelPageHref } from '../model-slugs';

describe('guide and comparison mirrors', () => {
  it('carries every setup step, snippet, model link, safety note and FAQ across', () => {
    const incomplete: string[] = [];
    for (const guide of ALL_GUIDE_PAGES) {
      const { markdown, status } = renderRouteMarkdown('/guides/' + guide.slug);
      const quickstart = GUIDE_CLI_QUICKSTARTS[guide.slug];
      const required = [
        guide.headline, guide.tldr,
        ...(quickstart ? [quickstart.command, quickstart.note] : []),
        ...guide.quickSpecs.flatMap(spec => [spec.label, spec.value, spec.detail]),
        ...guide.steps.flatMap(step => [
          step.title, step.description, step.code, step.codeTitle,
          ...(step.codeBlocks ?? []).flatMap(block => [block.title, block.code]),
        ]),
        ...resolveModelsByIds(guide.recommendedModelIds).map(m => getModelPageHref(m.id)),
        ...(guide.showZdrProvidersTable ? getLiveCatalogStats().zdrProviders.map(p => '/providers/' + p.id) : []),
        ...guide.safetyTips.flatMap(tip => [tip.modifier, tip.title, tip.detail]),
        ...guide.faqs.flatMap(faq => [faq.question, faq.answer]),
      ];
      if (status !== 200 || required.some(item => item && !markdown.includes(item))) incomplete.push(guide.slug);
    }
    expect(incomplete).toEqual([]);
  });

  it('gives both sides of each comparison, with the original migration and FAQ', () => {
    const incomplete: string[] = [];
    for (const page of ALL_COMPARE_PAGES) {
      const { markdown, status } = renderRouteMarkdown('/compare/' + page.slug);
      const required = [
        ...page.whenChooseCompetitor, ...page.whenChooseWireseal,
        page.migrationTitle, page.migrationNote, page.migrationBeforeCode, page.migrationAfterCode,
        ...page.faqs.flatMap(faq => [faq.question, faq.answer]),
      ];
      if (status !== 200 || required.some(item => !markdown.includes(item))) incomplete.push(page.slug);
    }
    expect(incomplete).toEqual([]);
  });

  it('makes strict routing explicit and distinguishes manual setup from file updates', () => {
    for (const [slug, { command, note }] of Object.entries(GUIDE_CLI_QUICKSTARTS)) {
      if (/\bzdr\b/i.test(note)) expect.soft(command, slug).toContain('--zdr');
      if (slug === 'free-claude-code-api') expect.soft(command, slug).toContain('--redact');
      if (/--client (?:cursor|cline|windsurf)\b/.test(command)) {
        expect.soft(note, slug).toMatch(/paste|enter/i);
        expect.soft(note, slug).not.toMatch(/MCP|automatic/i);
      }
    }
  });

  it('uses the receipt lookup and checkpoint commands supported by the CLI', () => {
    const examples = [
      ...Object.values(GUIDE_CLI_QUICKSTARTS).map(entry => entry.command),
      ...ALL_GUIDE_PAGES.flatMap(g => g.steps.flatMap(s => [s.code, ...(s.codeBlocks ?? []).map(b => b.code)])),
    ];
    expect(examples.some(code => code && /wireseal-verify (?:receipt (?:--file|<)|log-verify --checkpoint)/.test(code))).toBe(false);
    const lookup = GUIDE_CLI_QUICKSTARTS['verify-ai-model-authenticity-ed25519']!;
    expect(lookup.note).not.toMatch(/offline/i);
    expect(lookup.note).toMatch(/fetch|look up/i);
  });
});
