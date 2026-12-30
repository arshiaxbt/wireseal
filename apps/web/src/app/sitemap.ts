// SPDX-License-Identifier: AGPL-3.0-only
import type { MetadataRoute } from 'next';
import { headers } from 'next/headers';
import { PROVIDER_METADATA, UPSTREAM_PROVIDER_IDS } from '@wireseal/shared/models';
import { getAllCanonicalModelPaths } from '@/lib/model-slugs';
import { readRuntimeEnvVar } from '@/lib/runtime-env';
import { BUILD_UPDATED_DATE } from '@/lib/seo-constants';
import {
  buildSitemapLanguages,
  isLocalizedBaseRoute,
  localizePath,
  NON_DEFAULT_LOCALES,
  SITEMAP_LOCALIZED_ROUTES,
} from '@/lib/i18n/routing';
import { ALL_COMPARE_PAGES } from './compare/compare-catalog';
import { ALL_GUIDE_PAGES } from './guides/guides-catalog';
import { MULTIMODAL_HUB_LIST } from './free/modality-hub';
import { MODEL_FAMILY_HUBS } from './free/family-catalog';

export const dynamic = 'force-dynamic';

const PRODUCTION_APP_URL = 'https://wireseal.dev';
const SITE_LAST_UPDATED = BUILD_UPDATED_DATE;
const CORE_LAST_UPDATED = new Date('2026-12-27T00:00:00Z');
const LEGAL_LAST_UPDATED = new Date('2026-12-27T00:00:00Z');
const COMPARE_LAST_UPDATED = new Date('2026-12-27T00:00:00Z');
const GUIDES_LAST_UPDATED = new Date('2026-12-27T00:00:00Z');
const HUBS_LAST_UPDATED = new Date('2026-12-26T00:00:00Z');
const PROVIDERS_LAST_UPDATED = new Date('2026-12-26T00:00:00Z');

const LEGAL_PATHS = new Set(['/privacy', '/terms', '/security']);

const CORE_ROUTES: ReadonlyArray<{
  readonly path: string;
  readonly changeFrequency: MetadataRoute.Sitemap[number]['changeFrequency'];
  readonly priority: number;
}> = [
  { path: '/', changeFrequency: 'daily', priority: 1.0 },
  { path: '/free-ai-api', changeFrequency: 'weekly', priority: 0.95 },
  { path: '/pricing', changeFrequency: 'weekly', priority: 0.9 },
  { path: '/models', changeFrequency: 'daily', priority: 0.95 },
  { path: '/chat', changeFrequency: 'weekly', priority: 0.9 },
  { path: '/developers', changeFrequency: 'weekly', priority: 0.9 },
  { path: '/developers/reference', changeFrequency: 'weekly', priority: 0.85 },
  { path: '/sandbox', changeFrequency: 'weekly', priority: 0.85 },
  { path: '/providers', changeFrequency: 'weekly', priority: 0.9 },
  { path: '/compare', changeFrequency: 'weekly', priority: 0.9 },
  { path: '/guides', changeFrequency: 'weekly', priority: 0.9 },
  { path: '/connect', changeFrequency: 'weekly', priority: 0.85 },
  { path: '/kyoto', changeFrequency: 'monthly', priority: 0.8 },
  { path: '/verify', changeFrequency: 'daily', priority: 0.85 },
  { path: '/observatory', changeFrequency: 'hourly', priority: 0.9 },
  { path: '/status', changeFrequency: 'hourly', priority: 0.85 },
  { path: '/about', changeFrequency: 'monthly', priority: 0.7 },
  { path: '/contact', changeFrequency: 'monthly', priority: 0.65 },
  { path: '/security', changeFrequency: 'monthly', priority: 0.6 },
  { path: '/privacy', changeFrequency: 'monthly', priority: 0.5 },
  { path: '/terms', changeFrequency: 'monthly', priority: 0.5 },
];

const COMPARISON_ROUTES: readonly string[] = ALL_COMPARE_PAGES.map(
  (page) => `/compare/${page.slug}`,
);

const GUIDE_ROUTES: readonly string[] = ALL_GUIDE_PAGES.map(
  (guide) => `/guides/${guide.slug}`,
);

const MULTIMODAL_HUB_ROUTES: readonly string[] = MULTIMODAL_HUB_LIST.map(
  (hub) => `/${hub.slug}`,
);

const FAMILY_HUB_ROUTES: readonly string[] = MODEL_FAMILY_HUBS.map(
  (hub) => `/free/${hub.family}`,
);

function parseModelLastModified(releasedAt: string, fallback: Date): Date {
  const parsed = new Date(`${releasedAt}T00:00:00Z`);
  return Number.isNaN(parsed.getTime()) ? fallback : parsed;
}

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const [envName, runtimeAppUrl, reqHeaders] = await Promise.all([
    readRuntimeEnvVar('ENVIRONMENT'),
    readRuntimeEnvVar('NEXT_PUBLIC_APP_URL'),
    headers(),
  ]);

  const rawAppUrl = (
    runtimeAppUrl ||
    process.env.NEXT_PUBLIC_APP_URL ||
    PRODUCTION_APP_URL
  ).replace(/\/+$/, '');
  // Strictly read trusted Host header (never untrusted client X-Forwarded-Host -> prevents cache poisoning)
  const reqHost = (reqHeaders.get('host') || '').trim().toLowerCase();

  const isStaging =
    (envName ?? process.env.ENVIRONMENT ?? '').trim().toLowerCase() === 'staging' ||
    rawAppUrl.toLowerCase().includes('.workers.dev') ||
    reqHost.includes('.workers.dev');

  if (isStaging) {
    return [];
  }

  const coreEntries: MetadataRoute.Sitemap = CORE_ROUTES.map(({ path, changeFrequency, priority }) => ({
    url: `${rawAppUrl}${path === '/' ? '' : path}`,
    lastModified: LEGAL_PATHS.has(path)
      ? LEGAL_LAST_UPDATED
      : path === '/' || path === '/models' || path === '/status' || path === '/observatory'
        ? SITE_LAST_UPDATED
        : CORE_LAST_UPDATED,
    changeFrequency,
    priority,
    ...(isLocalizedBaseRoute(path)
      ? { alternates: { languages: buildSitemapLanguages(path, rawAppUrl) } }
      : {}),
  }));

  const coreRouteMap = new Map(CORE_ROUTES.map((r) => [r.path, r]));
  const localizedEntries: MetadataRoute.Sitemap = SITEMAP_LOCALIZED_ROUTES.flatMap((route) => {
    const meta = coreRouteMap.get(route);
    const languages = buildSitemapLanguages(route, rawAppUrl);
    return NON_DEFAULT_LOCALES.map((locale) => ({
      url: `${rawAppUrl}${localizePath(route, locale)}`,
      lastModified: LEGAL_PATHS.has(route) ? LEGAL_LAST_UPDATED : CORE_LAST_UPDATED,
      changeFrequency: meta?.changeFrequency ?? 'weekly',
      priority: meta?.priority ?? 0.85,
      alternates: { languages },
    }));
  });

  const comparisonEntries: MetadataRoute.Sitemap = COMPARISON_ROUTES.map((path) => ({
    url: `${rawAppUrl}${path}`,
    lastModified: COMPARE_LAST_UPDATED,
    changeFrequency: 'weekly',
    priority: 0.85,
  }));

  const guideEntries: MetadataRoute.Sitemap = GUIDE_ROUTES.map((path) => ({
    url: `${rawAppUrl}${path}`,
    lastModified: GUIDES_LAST_UPDATED,
    changeFrequency: 'weekly',
    priority: 0.85,
  }));

  const multimodalEntries: MetadataRoute.Sitemap = MULTIMODAL_HUB_ROUTES.map((path) => ({
    url: `${rawAppUrl}${path}`,
    lastModified: HUBS_LAST_UPDATED,
    changeFrequency: 'weekly',
    priority: 0.9,
  }));

  const familyEntries: MetadataRoute.Sitemap = FAMILY_HUB_ROUTES.map((path) => ({
    url: `${rawAppUrl}${path}`,
    lastModified: HUBS_LAST_UPDATED,
    changeFrequency: 'weekly',
    priority: 0.9,
  }));

  const providerEntries: MetadataRoute.Sitemap = UPSTREAM_PROVIDER_IDS.filter(
    (id) => !PROVIDER_METADATA[id].suspendedReason,
  ).map((id) => ({
    url: `${rawAppUrl}/providers/${id}`,
    lastModified: PROVIDERS_LAST_UPDATED,
    changeFrequency: 'weekly',
    priority: 0.75,
  }));

  const modelEntries: MetadataRoute.Sitemap = getAllCanonicalModelPaths().map((entry) => ({
    url: `${rawAppUrl}${entry.path}`,
    lastModified: parseModelLastModified(entry.releasedAt, SITE_LAST_UPDATED),
    changeFrequency: 'weekly',
    priority: entry.isFlagship ? 0.85 : 0.75,
  }));

  return [
    ...coreEntries,
    ...localizedEntries,
    ...multimodalEntries,
    ...familyEntries,
    ...comparisonEntries,
    ...guideEntries,
    ...providerEntries,
    ...modelEntries,
  ];
}
