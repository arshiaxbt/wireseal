// SPDX-License-Identifier: AGPL-3.0-only
import type { MetadataRoute } from 'next';
import { headers } from 'next/headers';
import { readRuntimeEnvVar } from '@/lib/runtime-env';

export const dynamic = 'force-dynamic';

const PRODUCTION_APP_URL = 'https://wireseal.dev';

const EXPLICIT_AI_AND_SEARCH_CRAWLERS = [
  'Googlebot',
  'Bingbot',
  'OAI-SearchBot',
  'ChatGPT-User',
  'GPTBot',
  'ClaudeBot',
  'Claude-SearchBot',
  'Claude-User',
  'anthropic-ai',
  'PerplexityBot',
  'Perplexity-User',
  'meta-webindexer',
  'meta-externalfetcher',
  'Google-Extended',
  'Applebot-Extended',
  'DuckAssistBot',
] as const;

const DISALLOWED_PATHS = ['/api/', '/oauth/'];

export default async function robots(): Promise<MetadataRoute.Robots> {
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
    return {
      rules: [
        {
          userAgent: '*',
          disallow: '/',
        },
      ],
    };
  }

  let bareHost = 'wireseal.dev';
  try {
    bareHost = new URL(rawAppUrl).host;
  } catch {
    bareHost = 'wireseal.dev';
  }

  return {
    rules: [
      {
        userAgent: '*',
        allow: '/',
        disallow: DISALLOWED_PATHS,
      },
      ...EXPLICIT_AI_AND_SEARCH_CRAWLERS.map((userAgent) => ({
        userAgent,
        allow: '/',
        disallow: DISALLOWED_PATHS,
      })),
    ],
    sitemap: `${rawAppUrl}/sitemap.xml`,
    host: bareHost,
  };
}
