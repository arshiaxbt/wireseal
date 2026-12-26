import type { NextConfig } from 'next';

const CSP_HEADER =
  "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'; object-src 'none'";

const nextConfig: NextConfig = {
  reactStrictMode: true,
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
        { key: 'Content-Security-Policy', value: CSP_HEADER },
      ],
    },
    {
      source: '/.well-known/:path*',
      headers: [{ key: 'Cross-Origin-Resource-Policy', value: 'cross-origin' }],
    },
    {
      source: '/:path*.md',
      headers: [{ key: 'Cross-Origin-Resource-Policy', value: 'cross-origin' }],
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
      headers: [{ key: 'Cross-Origin-Resource-Policy', value: 'cross-origin' }],
    },
    {
      source: '/:section(models|guides|developers)/llms.txt',
      headers: [{ key: 'Cross-Origin-Resource-Policy', value: 'cross-origin' }],
    },
    {
      source:
        '/:file(openapi\\.json|server\\.json|manifest\\.webmanifest|icon\\.svg|icon-192\\.png|icon-512\\.png|icon-maskable-512\\.png|apple-touch-icon\\.png|og-image\\.png|favicon\\.ico|llms\\.txt|llms-full\\.txt|pricing\\.md|SKILL\\.md|auth\\.md|index\\.md|robots\\.txt|sitemap\\.xml|schemamap\\.xml|ask)',
      headers: [{ key: 'Cross-Origin-Resource-Policy', value: 'cross-origin' }],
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
