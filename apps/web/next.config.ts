import type { NextConfig } from 'next';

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
        { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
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
