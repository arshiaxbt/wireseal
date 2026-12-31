import fs from 'node:fs';
import path from 'node:path';
import type { NextConfig } from 'next';
import { buildHtmlCspHeader, NON_HTML_CSP_HEADER } from './src/lib/csp-config';

function isNonPlaceholderEnv(value: string | undefined): value is string {
  return typeof value === 'string' && value.trim().length > 0 && !/^REPLACE_WITH_/i.test(value.trim());
}

function stripJsonc(raw: string): string {
  let out = '';
  let inString = false;
  let escaped = false;
  let inLineComment = false;
  let inBlockComment = false;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    const next = raw[i + 1];
    if (inLineComment) {
      if (ch === '\n') {
        inLineComment = false;
        out += ch;
      }
      continue;
    }
    if (inBlockComment) {
      if (ch === '*' && next === '/') {
        inBlockComment = false;
        i += 1;
      }
      continue;
    }
    if (inString) {
      out += ch;
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') {
      inString = true;
      out += ch;
      continue;
    }
    if (ch === '/' && next === '/') {
      inLineComment = true;
      i += 1;
      continue;
    }
    if (ch === '/' && next === '*') {
      inBlockComment = true;
      i += 1;
      continue;
    }
    out += ch;
  }
  return out.replace(/,\s*([}\]])/g, '$1');
}

function readLocalWranglerPublicVars(): Record<string, string> {
  if (process.env.VITEST || process.env.NODE_ENV === 'test') return {};
  const targetEnv = process.env.WIRESEAL_WRANGLER_ENV === 'staging' ? 'staging' : 'production';
  const localPath = path.join(process.cwd(), `wrangler.${targetEnv}.local.jsonc`);
  if (!fs.existsSync(localPath)) return {};
  try {
    const parsed = JSON.parse(stripJsonc(fs.readFileSync(localPath, 'utf8'))) as {
      vars?: Record<string, unknown>;
      env?: Record<string, { vars?: Record<string, unknown> }>;
    };
    const merged = { ...parsed.vars, ...parsed.env?.[targetEnv]?.vars };
    const result: Record<string, string> = {};
    for (const [k, v] of Object.entries(merged)) {
      if (k.startsWith('NEXT_PUBLIC_') && typeof v === 'string' && isNonPlaceholderEnv(v)) {
        result[k] = v.trim();
      }
    }
    return result;
  } catch {
    return {};
  }
}

const LOCAL_PUBLIC_VARS = readLocalWranglerPublicVars();

function resolvePublicBuildVar(
  primaryKey: string,
  fallbackKey?: string,
): string | undefined {
  const fromPrimary = process.env[primaryKey];
  if (isNonPlaceholderEnv(fromPrimary)) return fromPrimary.trim();
  if (fallbackKey) {
    const fromFallback = process.env[fallbackKey];
    if (isNonPlaceholderEnv(fromFallback)) return fromFallback.trim();
  }
  const fromWrangler = LOCAL_PUBLIC_VARS[primaryKey];
  if (isNonPlaceholderEnv(fromWrangler)) return fromWrangler.trim();
  return undefined;
}

const RESOLVED_TURNSTILE_SITE_KEY = resolvePublicBuildVar(
  'NEXT_PUBLIC_TURNSTILE_SITE_KEY',
  'TURNSTILE_SITE_KEY',
);
const RESOLVED_POSTHOG_KEY = resolvePublicBuildVar('NEXT_PUBLIC_POSTHOG_KEY');
const RESOLVED_POSTHOG_HOST = resolvePublicBuildVar('NEXT_PUBLIC_POSTHOG_HOST');

const HTML_CSP_HEADER = buildHtmlCspHeader({
  env: {
    NEXT_PUBLIC_API_BASE_URL:
      resolvePublicBuildVar('NEXT_PUBLIC_API_BASE_URL') ?? process.env.NEXT_PUBLIC_API_BASE_URL,
    NEXT_PUBLIC_POSTHOG_HOST: RESOLVED_POSTHOG_HOST,
  },
});

const BUILD_DATE_ISO = (() => {
  const override = process.env.NEXT_PUBLIC_BUILD_DATE?.trim();
  if (override && /^\d{4}-\d{2}-\d{2}$/.test(override)) {
    return override;
  }
  const now = new Date();
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()))
    .toISOString()
    .slice(0, 10);
})();

const nextConfig: NextConfig = {
  reactStrictMode: true,
  productionBrowserSourceMaps: process.env.SENTRY_UPLOAD_SOURCEMAPS === '1',
  env: {
    NEXT_PUBLIC_BUILD_DATE: BUILD_DATE_ISO,
    NEXT_PUBLIC_TLOG_ORIGIN: resolvePublicBuildVar('NEXT_PUBLIC_TLOG_ORIGIN') ??
      (process.env.WIRESEAL_WRANGLER_ENV === 'staging'
        ? 'staging.wireseal.dev/transparency/v1'
        : 'wireseal.dev/transparency/v1'),
    ...(RESOLVED_TURNSTILE_SITE_KEY
      ? { NEXT_PUBLIC_TURNSTILE_SITE_KEY: RESOLVED_TURNSTILE_SITE_KEY }
      : {}),
    ...(RESOLVED_POSTHOG_KEY ? { NEXT_PUBLIC_POSTHOG_KEY: RESOLVED_POSTHOG_KEY } : {}),
    ...(RESOLVED_POSTHOG_HOST ? { NEXT_PUBLIC_POSTHOG_HOST: RESOLVED_POSTHOG_HOST } : {}),
  },
  transpilePackages: ['@wireseal/shared', '@wireseal/db'],
  poweredByHeader: false,
  experimental: {
    optimizePackageImports: ['lucide-react', 'motion'],
  },
  headers: async () => [
    {
      source: '/(.*)',
      headers: [
        { key: 'X-Content-Type-Options', value: 'nosniff' },
        { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
        { key: 'X-Frame-Options', value: 'DENY' },
        { key: 'Strict-Transport-Security', value: 'max-age=31536000; includeSubDomains; preload' },
        {
          key: 'Permissions-Policy',
          value: 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
        },
        { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' },
        { key: 'Cross-Origin-Resource-Policy', value: 'same-site' },
        { key: 'Content-Security-Policy', value: HTML_CSP_HEADER },
      ],
    },
    {
      source: '/api/:path*',
      headers: [{ key: 'Content-Security-Policy', value: NON_HTML_CSP_HEADER }],
    },
    {
      source: '/api/:path((?!og(?:/|$)).*)',
      headers: [{ key: 'X-Robots-Tag', value: 'noindex, nofollow' }],
    },
    {
      source: '/admin',
      headers: [
        { key: 'X-Robots-Tag', value: 'noindex, nofollow' },
        { key: 'Cache-Control', value: 'private, no-store, max-age=0' },
      ],
    },
    {
      source: '/admin/:path*',
      headers: [
        { key: 'X-Robots-Tag', value: 'noindex, nofollow' },
        { key: 'Cache-Control', value: 'private, no-store, max-age=0' },
      ],
    },
    {
      source: '/account',
      headers: [
        { key: 'X-Robots-Tag', value: 'noindex, nofollow' },
        { key: 'Cache-Control', value: 'private, no-store, max-age=0' },
      ],
    },
    {
      source: '/account/:path*',
      headers: [
        { key: 'X-Robots-Tag', value: 'noindex, nofollow' },
        { key: 'Cache-Control', value: 'private, no-store, max-age=0' },
      ],
    },
    {
      source: '/:locale(fa|zh|es|ja|ko|de|fr|pt|ru|ar|tr)/account',
      headers: [
        { key: 'X-Robots-Tag', value: 'noindex, nofollow' },
        { key: 'Cache-Control', value: 'private, no-store, max-age=0' },
      ],
    },
    {
      source: '/:locale(fa|zh|es|ja|ko|de|fr|pt|ru|ar|tr)/account/:path*',
      headers: [
        { key: 'X-Robots-Tag', value: 'noindex, nofollow' },
        { key: 'Cache-Control', value: 'private, no-store, max-age=0' },
      ],
    },
    {
      source: '/api/admin/:path*',
      headers: [
        { key: 'X-Robots-Tag', value: 'noindex, nofollow' },
        { key: 'Cache-Control', value: 'private, no-store, max-age=0' },
      ],
    },
    {
      source: '/api/badge/:path*',
      headers: [
        { key: 'Cross-Origin-Resource-Policy', value: 'cross-origin' },
        { key: 'Content-Security-Policy', value: "default-src 'none'; style-src 'unsafe-inline'" },
      ],
    },
    {
      source: '/.well-known/:path*',
      headers: [
        { key: 'Cross-Origin-Resource-Policy', value: 'cross-origin' },
        { key: 'Content-Security-Policy', value: NON_HTML_CSP_HEADER },
      ],
    },
    {
      source: '/.well-known/funding-manifest-urls',
      headers: [
        { key: 'Content-Type', value: 'text/plain; charset=utf-8' },
        { key: 'X-Robots-Tag', value: 'noindex, follow' },
        { key: 'Access-Control-Allow-Origin', value: '*' },
        { key: 'Cross-Origin-Resource-Policy', value: 'cross-origin' },
        { key: 'Content-Security-Policy', value: NON_HTML_CSP_HEADER },
      ],
    },
    {
      source: '/:path*.md',
      headers: [
        { key: 'Cross-Origin-Resource-Policy', value: 'cross-origin' },
        { key: 'Content-Security-Policy', value: NON_HTML_CSP_HEADER },
      ],
    },
    {
      source: '/oauth/authorize',
      headers: [
        { key: 'Cross-Origin-Opener-Policy', value: 'unsafe-none' },
        { key: 'X-Robots-Tag', value: 'noindex, nofollow' },
      ],
    },
    {
      source: '/oauth/:path*',
      headers: [
        { key: 'Cross-Origin-Opener-Policy', value: 'unsafe-none' },
        { key: 'X-Robots-Tag', value: 'noindex, nofollow' },
      ],
    },
    {
      source: '/oauth/kilo-client.json',
      headers: [
        { key: 'Cross-Origin-Resource-Policy', value: 'cross-origin' },
        { key: 'Content-Security-Policy', value: NON_HTML_CSP_HEADER },
      ],
    },
    {
      source: '/:section(models|guides|developers)/llms.txt',
      headers: [
        { key: 'Cross-Origin-Resource-Policy', value: 'cross-origin' },
        { key: 'Content-Security-Policy', value: NON_HTML_CSP_HEADER },
      ],
    },
    {
      source:
        '/:file(openapi\\.json|server\\.json|funding\\.json|manifest\\.webmanifest|icon\\.svg|icon-192\\.png|icon-512\\.png|icon-maskable-512\\.png|apple-touch-icon\\.png|og-image\\.png|favicon\\.ico|llms\\.txt|llms-full\\.txt|pricing\\.md|SKILL\\.md|skill\\.md|auth\\.md|index\\.md|robots\\.txt|sitemap\\.xml|schemamap\\.xml|ask)',
      headers: [
        { key: 'Cross-Origin-Resource-Policy', value: 'cross-origin' },
        { key: 'Content-Security-Policy', value: NON_HTML_CSP_HEADER },
      ],
    },
  ],
  redirects: async () => [
    {
      source: '/:path*',
      has: [{ type: 'host', value: 'www.wireseal.dev' }],
      destination: 'https://wireseal.dev/:path*',
      statusCode: 301,
    },
    {
      source: '/:path*',
      has: [
        { type: 'host', value: 'wireseal.dev' },
        { type: 'header', key: 'x-forwarded-proto', value: 'http' },
      ],
      destination: 'https://wireseal.dev/:path*',
      statusCode: 301,
    },
    {
      source: '/playground',
      destination: '/chat',
      statusCode: 301,
    },
    {
      source: '/login',
      destination: '/keys',
      statusCode: 301,
    },
    {
      source: '/:locale(fa|zh|es|ja|ko|de|fr|pt|ru|ar|tr)/login',
      destination: '/:locale/keys',
      statusCode: 301,
    },
    {
      source: '/providers/inferaft',
      destination: '/providers',
      statusCode: 301,
    },
    {
      source: '/models/openai/gpt-6.2-astra',
      destination: '/models',
      statusCode: 301,
    },
    {
      source: '/models/openai/gpt-6.2-sol',
      destination: '/models',
      statusCode: 301,
    },
    {
      source: '/models/openai/gpt-6.1-sol',
      destination: '/models',
      statusCode: 301,
    },
    {
      source: '/models/openai/gpt-6.1-terra',
      destination: '/models',
      statusCode: 301,
    },
    {
      source: '/models/meta/muse-glimmer-30b',
      destination: '/models',
      statusCode: 301,
    },
    {
      source: '/models/meta/muse-spark-open',
      destination: '/models',
      statusCode: 301,
    },
    {
      source: '/models/mistralai/devstral-2-123b',
      destination: '/models',
      statusCode: 301,
    },
    {
      source: '/models/xiaomi/mimo-v2.6-pro',
      destination: '/models',
      statusCode: 301,
    },
    {
      source: '/alternatives/openrouter',
      destination: '/compare/openrouter-vs-wireseal',
      statusCode: 301,
    },
    {
      source: '/alternatives/litellm',
      destination: '/compare/litellm-vs-wireseal',
      statusCode: 301,
    },
    {
      source: '/alternatives/requesty',
      destination: '/compare/requesty-vs-wireseal',
      statusCode: 301,
    },
    {
      source: '/alternatives/portkey',
      destination: '/compare/portkey-vs-wireseal',
      statusCode: 301,
    },
  ],
};

export default nextConfig;
