// SPDX-License-Identifier: AGPL-3.0-only
import type { MetadataRoute } from 'next';

const BASE_URL = (process.env.NEXT_PUBLIC_APP_URL || 'https://wireseal.dev').replace(/\/+$/, '');

const ROUTES: Array<{
  path: string;
  changeFrequency: MetadataRoute.Sitemap[number]['changeFrequency'];
  priority: number;
}> = [
  { path: '/', changeFrequency: 'hourly', priority: 1.0 },
  { path: '/status', changeFrequency: 'hourly', priority: 0.9 },
  { path: '/verify', changeFrequency: 'daily', priority: 0.9 },
  { path: '/keys', changeFrequency: 'daily', priority: 0.8 },
  { path: '/connect', changeFrequency: 'weekly', priority: 0.8 },
  { path: '/playground', changeFrequency: 'weekly', priority: 0.7 },
  { path: '/privacy', changeFrequency: 'monthly', priority: 0.4 },
  { path: '/terms', changeFrequency: 'monthly', priority: 0.4 },
  { path: '/security', changeFrequency: 'monthly', priority: 0.5 },
  { path: '/llms.txt', changeFrequency: 'daily', priority: 0.6 },
  { path: '/openapi.json', changeFrequency: 'weekly', priority: 0.6 },
];

export default function sitemap(): MetadataRoute.Sitemap {
  const lastModified = new Date();

  return ROUTES.map(({ path, changeFrequency, priority }) => ({
    url: `${BASE_URL}${path}`,
    lastModified,
    changeFrequency,
    priority,
  }));
}
