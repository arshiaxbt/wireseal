import type { NextConfig } from 'next';

const API_ORIGIN = (() => {
  try {
    return new URL(process.env.NEXT_PUBLIC_API_BASE_URL || 'https://api.wireseal.dev').origin;
  } catch {
    return 'https://api.wireseal.dev';
  }
})();

const NON_HTML_CSP_HEADER =
  "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'; object-src 'none'";

const HTML_CSP_HEADER = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline' https://challenges.cloudflare.com https://static.cloudflareinsights.com https://www.clarity.ms https://scripts.clarity.ms",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https:",
  "font-src 'self' data:",
  `connect-src 'self' ${Array.from(new Set(['https://api.wireseal.dev', 'https://sandbox.wireseal.dev', API_ORIGIN])).join(' ')} https://challenges.cloudflare.com https://cloudflareinsights.com https://static.cloudflareinsights.com https://*.clarity.ms https://c.bing.com https://us.i.posthog.com https://eu.i.posthog.com`,
  "frame-src 'self' https://challenges.cloudflare.com",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "object-src 'none'",
].join('; ');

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
      source: '/.well-known/:path*',
      headers: [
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
      headers: [{ key: 'Cross-Origin-Opener-Policy', value: 'unsafe-none' }],
    },
    {
      source: '/oauth/:path*',
      headers: [{ key: 'Cross-Origin-Opener-Policy', value: 'unsafe-none' }],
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
        '/:file(openapi\\.json|server\\.json|manifest\\.webmanifest|icon\\.svg|icon-192\\.png|icon-512\\.png|icon-maskable-512\\.png|apple-touch-icon\\.png|og-image\\.png|favicon\\.ico|llms\\.txt|llms-full\\.txt|pricing\\.md|SKILL\\.md|auth\\.md|index\\.md|robots\\.txt|sitemap\\.xml|schemamap\\.xml|ask)',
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
      source: '/models/openai/gpt-6.2-astra',
      destination: '/models/openai/gpt-6.2-sol',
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
