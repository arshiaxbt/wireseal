// SPDX-License-Identifier: AGPL-3.0-only
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  ALL_MODELS, PROVIDER_LIST, SEMANTIC_ALIASES, ZERO_SIGNUP_CLOUD_PROVIDER_SET, parseModelSlugModifiers,
} from '@wireseal/shared/models';
import { MEDIA_MODELS, MEDIA_SEMANTIC_ALIASES } from '@wireseal/shared/media-models';
import { ALL_COMPARE_PAGES } from '@/app/compare/compare-catalog';
import { MODEL_FAMILY_HUBS } from '@/app/free/family-catalog';
import { ModalityHubPage, MULTIMODAL_HUB_LIST } from '@/app/free/modality-hub';
import { ALL_GUIDE_PAGES } from '@/app/guides/guides-catalog';
import { GET as llms } from '@/app/llms.txt/route';
import { GET as llmsFull } from '@/app/llms-full.txt/route';
import { GET as modelIndex } from '@/app/models/llms.txt/route';
import { AppProviders } from '@/components/app-providers';
import { FreeAiApiPageContent } from '@/app/free-ai-api/free-ai-api-page-content';
import GuideDetailPage from '@/app/guides/[slug]/page';
import ModelDetailPage, { generateMetadata } from '@/app/models/[...slug]/page';
import { SUPPORTED_LOCALES } from '../i18n';
import { getServerPagesCopy } from '../i18n/pages';
import { getModelPageHref, modelIdToSlugSegments } from '../model-slugs';
import { buildSearchCorpus } from '../site-search-corpus';
import PrivacyPage from '@/app/privacy/page';
import TermsPage from '@/app/terms/page';
import { renderRouteMarkdown } from '../markdown-pages';
import { getLiveCatalogStats, getProviderAccessLabel } from '../seo-guides-data';

globalThis.React = React;

describe('catalog policy in public examples', () => {
  it('only uses strict model IDs with a configured route or an eligible alias target', () => {
    const models = [...ALL_MODELS, ...MEDIA_MODELS];
    const aliases = [...SEMANTIC_ALIASES, ...MEDIA_SEMANTIC_ALIASES];
    const invalid = new Set<string>();
    const corpus = JSON.stringify([ALL_COMPARE_PAGES, ALL_GUIDE_PAGES, MODEL_FAMILY_HUBS, MULTIMODAL_HUB_LIST]).replaceAll('\\n', '\n');
    for (const [slug] of corpus.matchAll(/\b[a-z0-9-]+\/[a-z0-9._-]+(?::[a-z0-9-]+)*:zdr(?::[a-z0-9-]+)*\b/gi)) {
      const { baseModelId } = parseModelSlugModifiers(slug);
      const alias = aliases.find(a => a.id === baseModelId);
      const ids = alias ? [alias.targetModelId, ...alias.fallbackModelIds] : [baseModelId];
      if (!models.some(m => ids.includes(m.id) && m.routes.some(r => r.privacyPolicy === 'zdr'))) {
        invalid.add(slug);
      }
    }
    expect([...invalid]).toEqual([]);
  });

  it.each([
    ['comparison pages', ALL_COMPARE_PAGES],
    ['setup guides', ALL_GUIDE_PAGES],
    ['families', MODEL_FAMILY_HUBS],
    ['modalities', MULTIMODAL_HUB_LIST],
  ] as const)('avoids offering account-dependent providers as strict routes in %s', (_, pages) => {
    const stale = JSON.stringify(pages).match(/Groq(?: Free)? (?:in )?ZDR|OpenRouter(?: Free OAuth)? \(?ZDR|Groq Free \([^)]*ZDR|daily ZDR requests|ZDR providers? \(such as (?:Groq|OpenRouter)|verify Groq Data Controls|ZDR (?:on|across) Groq/gi);
    expect(stale).toBeNull();
  });

  it('keeps strict provider lists consistent across Terms, Privacy, the setup guide and discovery text', async () => {
    const terms = renderToStaticMarkup(React.createElement(TermsPage)).replace(/<[^>]*>/g, '');
    const privacy = renderToStaticMarkup(React.createElement(PrivacyPage)).replace(/<[^>]*>/g, '');
    const guide = renderRouteMarkdown('/guides/zero-data-retention-free-llm-api').markdown;
    const full = await (await llmsFull()).text();
    const eligible = PROVIDER_LIST.filter(p => p.privacyPolicy === 'zdr');
    expect(terms.includes(eligible.map(p => p.shortName).join(', '))).toBe(true);
    const summary = await (await llms()).text();
    const privacyMd = renderRouteMarkdown('/privacy').markdown;
    const termsMd = renderRouteMarkdown('/terms').markdown;
    for (const [source, text] of Object.entries({ terms, privacy, guide, full, summary, privacyMd, termsMd })) {
      expect(text.includes('Groq and OpenRouter'), source).toBe(true);
      expect(text.includes(':zdr')).toBe(true);
      expect(text.includes('Groq Free ZDR')).toBe(false);
    }
    expect(guide.toLowerCase().includes('verify zero-retention')).toBe(false);
  });

  it('recommends only models with eligible routes in the strict routing guide', () => {
    const tutorial = ALL_GUIDE_PAGES.find(page => page.slug === 'zero-data-retention-free-llm-api')!;
    expect(tutorial.recommendedModelIds.length).toBeGreaterThan(0);
    for (const id of tutorial.recommendedModelIds) {
      expect(ALL_MODELS.find(m => m.id === id)?.routes.some(r => r.privacyPolicy === 'zdr'), id).toBe(true);
    }
  });

  it('shares zero-signup membership across catalog counts and provider access labels', () => {
    const providers = getLiveCatalogStats().zeroSignupProviders;
    expect(new Set(providers.map(p => p.id))).toEqual(ZERO_SIGNUP_CLOUD_PROVIDER_SET);
    for (const provider of providers) expect(getProviderAccessLabel(provider)).toContain('Zero-Signup');
  });
});

describe('per-route privacy in generated model listings', () => {
  const mixed = [...ALL_MODELS, ...MEDIA_MODELS].filter(model =>
    model.routes.some(r => r.privacyPolicy === 'zdr') && model.routes.some(r => r.privacyPolicy !== 'zdr'));
  const listed = (text: string, id: string) => text.split('\n').find(line => line.startsWith('- [') && line.includes('`' + id + '`'));

  function mixedRows(html: string) {
    return html.split('<tr ').slice(1).map(row => row.split('</tr>')[0]!).filter(row =>
      mixed.some(m => row.includes(`href="${getModelPageHref(m.id)}"`)));
  }

  it.each(SUPPORTED_LOCALES)('names the strict suffix on mixed /free-ai-api rows (%s)', locale => {
    const rows = mixedRows(renderToStaticMarkup(React.createElement(FreeAiApiPageContent, { locale })));
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) {
      expect(row.includes('dir="ltr">:zdr<')).toBe(true);
      const label = getServerPagesCopy(locale).freeAiApi.useZdr;
      expect(row.replace(/<[^>]*>/g, '').includes(label)).toBe(true);
    }
  });

  it('labels mixed routes in guide recommendations', async () => {
    const { slug } = ALL_GUIDE_PAGES.find(page => page.recommendedModelIds.some(id => mixed.some(m => m.id === id)))!;
    const rows = mixedRows(renderToStaticMarkup(await GuideDetailPage({ params: Promise.resolve({ slug }) })));
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every(row => row.includes('Use :zdr'))).toBe(true);
  });

  it('qualifies model badges and descriptions when strict routing needs a modifier', async () => {
    for (const { id } of mixed) {
      const props = { params: Promise.resolve({ slug: modelIdToSlugSegments(id) }) };
      const { description } = await generateMetadata(props);
      expect.soft(description?.includes('. ZDR,'), id).toBe(false);
      const html = renderToStaticMarkup(React.createElement(AppProviders, { children: await ModelDetailPage(props) }));
      const header = html.split('<header ')[1]?.split('</header>')[0];
      expect.soft(header?.includes('dir="ltr">Use :zdr</span>'), id).toBe(true);
    }
  });

  it('distinguishes mixed routes in model indexes and search', async () => {
    const index = await (await modelIndex()).text();
    const full = await (await llmsFull()).text();
    const corpus = buildSearchCorpus();
    for (const { id } of mixed) {
      expect.soft(listed(index, id), id).toContain('ZDR-capable (use :zdr)');
      expect.soft(listed(full, id), id).toContain('privacy=zdr-capable(use :zdr)');
      const result = corpus.find(d => d.url.endsWith(getModelPageHref(id)));
      expect.soft(result?.summary.toLowerCase(), id).toContain('zdr-capable');
      expect.soft(result?.keywords.toLowerCase(), id).toContain(':zdr');
    }
  });

  it('marks mixed models in Markdown and never recommends an unavailable strict route', () => {
    const directory = renderRouteMarkdown('/models').markdown;
    for (const { id } of mixed) {
      expect.soft(listed(directory, id), id).toContain('ZDR-capable (use :zdr)');
      expect.soft(renderRouteMarkdown(getModelPageHref(id)).markdown.includes('ZDR-capable (use :zdr)'), id).toBe(true);
    }
    const invalid = ALL_MODELS.filter(m => !m.routes.some(r => r.privacyPolicy === 'zdr') &&
      renderRouteMarkdown(getModelPageHref(m.id)).markdown.includes(m.id + ':zdr'));
    expect(invalid.map(m => m.id)).toEqual([]);
  });

  it('keeps strict selection explicit on mixed media hub rows', () => {
    for (const config of MULTIMODAL_HUB_LIST) {
      const models = MEDIA_MODELS.filter(m => config.modalities.includes(m.modality) && mixed.some(x => x.id === m.id));
      if (!models.length) continue;
      const markdown = renderRouteMarkdown('/' + config.slug).markdown;
      const html = renderToStaticMarkup(React.createElement(ModalityHubPage, { config }));
      for (const model of models) {
        expect.soft(listed(markdown, model.id), model.id).toContain('ZDR-capable (use :zdr)');
        const row = html.split('<tr ').slice(1).find(r => r.split('</tr>')[0]?.includes('>' + model.id + '<'));
        expect.soft(row?.split('</tr>')[0]?.includes(':zdr'), model.id).toBe(true);
      }
    }
  });
});
