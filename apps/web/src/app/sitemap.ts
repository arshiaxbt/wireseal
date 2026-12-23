// SPDX-License-Identifier: AGPL-3.0-only
import type { MetadataRoute } from 'next';
import { headers } from 'next/headers';
import { getAllCanonicalModelPaths } from '@/lib/model-slugs';
import { readRuntimeEnvVar } from '@/lib/runtime-env';

export const dynamic = 'force-dynamic';

const PRODUCTION_APP_URL = 'https://wireseal.dev';

const ROUTES: ReadonlyArray<{
  readonly path: string;
  readonly changeFrequency: MetadataRoute.Sitemap[number]['changeFrequency'];
  readonly priority: number;
}> = [
  { path: '/', changeFrequency: 'hourly', priority: 1.0 },
  { path: '/models', changeFrequency: 'daily', priority: 0.95 },
  { path: '/status', changeFrequency: 'hourly', priority: 0.9 },
  { path: '/verify', changeFrequency: 'daily', priority: 0.9 },
  { path: '/keys', changeFrequency: 'daily', priority: 0.85 },
  { path: '/connect', changeFrequency: 'weekly', priority: 0.85 },
  { path: '/playground', changeFrequency: 'weekly', priority: 0.8 },
  { path: '/llms.txt', changeFrequency: 'daily', priority: 0.7 },
  { path: '/llms-full.txt', changeFrequency: 'daily', priority: 0.7 },
  { path: '/openapi.json', changeFrequency: 'weekly', priority: 0.7 },
  { path: '/security', changeFrequency: 'monthly', priority: 0.6 },
  { path: '/privacy', changeFrequency: 'monthly', priority: 0.5 },
  { path: '/terms', changeFrequency: 'monthly', priority: 0.5 },
];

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
  const reqHost = (reqHeaders.get('x-forwarded-host') || reqHeaders.get('host') || '').toLowerCase();

  const isStaging =
    (envName ?? process.env.ENVIRONMENT ?? '').trim().toLowerCase() === 'staging' ||
    rawAppUrl.toLowerCase().includes('.workers.dev') ||
    reqHost.includes('.workers.dev');

  if (isStaging) {
    return [];
  }

  const now = new Date();

  const coreEntries: MetadataRoute.Sitemap = ROUTES.map(({ path, changeFrequency, priority }) => ({
    url: `${rawAppUrl}${path === '/' ? '' : path}`,
    lastModified: now,
    changeFrequency,
    priority,
  }));

  const modelEntries: MetadataRoute.Sitemap = getAllCanonicalModelPaths().map((entry) => ({
    url: `${rawAppUrl}${entry.path}`,
    lastModified: parseModelLastModified(entry.releasedAt, now),
    changeFrequency: 'weekly',
    priority: entry.isFlagship ? 0.85 : 0.75,
  }));

  return [...coreEntries, ...modelEntries];
}
