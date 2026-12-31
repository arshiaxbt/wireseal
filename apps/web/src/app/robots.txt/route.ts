// SPDX-License-Identifier: AGPL-3.0-only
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

const ALLOWED_PUBLIC_SUBPATHS = [
  '/api/og/',
  '/api/status',
  '/api/incidents',
  '/api/jwks',
  '/api/badge/',
  '/oauth/kilo-client.json',
  '/oauth/authorize',
] as const;

const DISALLOWED_PATHS = ['/api/', '/oauth/'] as const;

export async function GET(): Promise<Response> {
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
    return new Response('User-Agent: *\nDisallow: /\n', {
      status: 200,
      headers: {
        'Content-Type': 'text/plain; charset=utf-8',
        'Cache-Control': 'no-store',
        'Cross-Origin-Resource-Policy': 'cross-origin',
      },
    });
  }

  let bareHost = 'wireseal.dev';
  try {
    bareHost = new URL(rawAppUrl).host;
  } catch {
    bareHost = 'wireseal.dev';
  }

  const sections: string[] = [
    [
      'User-Agent: *',
      'Content-Signal: ai-train=yes, search=yes, ai-input=yes',
      'Allow: /',
      ...ALLOWED_PUBLIC_SUBPATHS.map((p) => `Allow: ${p}`),
      ...DISALLOWED_PATHS.map((p) => `Disallow: ${p}`),
    ].join('\n'),
  ];

  for (const userAgent of EXPLICIT_AI_AND_SEARCH_CRAWLERS) {
    sections.push(
      [
        `User-Agent: ${userAgent}`,
        'Content-Signal: ai-train=yes, search=yes, ai-input=yes',
        'Allow: /',
        ...ALLOWED_PUBLIC_SUBPATHS.map((p) => `Allow: ${p}`),
        ...DISALLOWED_PATHS.map((p) => `Disallow: ${p}`),
      ].join('\n'),
    );
  }

  sections.push(
    [
      `Host: ${bareHost}`,
      `Sitemap: ${rawAppUrl}/sitemap.xml`,
      `Schemamap: ${rawAppUrl}/schemamap.xml`,
    ].join('\n'),
  );

  return new Response(`${sections.join('\n\n')}\n`, {
    status: 200,
    headers: {
      'Content-Type': 'text/plain; charset=utf-8',
      'Cache-Control': 'public, max-age=300, s-maxage=3600',
      'Access-Control-Allow-Origin': '*',
      'Cross-Origin-Resource-Policy': 'cross-origin',
    },
  });
}
