// SPDX-License-Identifier: AGPL-3.0-only
import type { Metadata } from 'next';
import { cookies, headers } from 'next/headers';
import { Geist, Geist_Mono, Vazirmatn } from 'next/font/google';
import { ALL_MODELS, MAX_CREDENTIALS_PER_USER, PROVIDER_LIST } from '@wireseal/shared/models';
import { MEDIA_MODELS } from '@wireseal/shared/media-models';
import './globals.css';
import { getPublicApiBaseUrl, getPublicAppUrl } from '@/lib/public-env';
import {
  DEFAULT_LOCALE,
  getLocaleDirection,
  isValidLocale,
  LOCALE_COOKIE_NAME,
  type Locale,
} from '@/lib/i18n';
import { getServerMessages } from '@/lib/i18n/server';
import { readRuntimeEnvVar } from '@/lib/runtime-env';
import { AppProviders } from '@/components/app-providers';
import { AppShell } from '@/components/app-shell';
import { LazyOverlays } from '@/components/lazy-overlays';
import { WebMcpBridge } from '@/components/webmcp-bridge';

const geistSans = Geist({
  variable: '--font-geist',
  subsets: ['latin'],
  display: 'swap',
});

const geistMono = Geist_Mono({
  variable: '--font-geist-mono',
  subsets: ['latin'],
  display: 'swap',
});

const vazirmatn = Vazirmatn({
  variable: '--font-vazirmatn',
  subsets: ['arabic'],
  display: 'swap',
  preload: false,
});

export const dynamic = 'force-dynamic';

const PRODUCTION_APP_URL = 'https://wireseal.dev';
const PRODUCTION_API_URL = 'https://api.wireseal.dev';

function isStagingEnvironment(envName: string, appUrl: string, requestHost: string): boolean {
  const normalizedEnv = envName.trim().toLowerCase();
  const normalizedUrl = appUrl.trim().toLowerCase();
  const normalizedHost = requestHost.trim().toLowerCase();
  return (
    normalizedEnv === 'staging' ||
    normalizedUrl.includes('.workers.dev') ||
    normalizedHost.includes('.workers.dev')
  );
}

export async function generateMetadata(): Promise<Metadata> {
  const [envName, runtimeAppUrl, reqHeaders] = await Promise.all([
    readRuntimeEnvVar('ENVIRONMENT'),
    readRuntimeEnvVar('NEXT_PUBLIC_APP_URL'),
    headers(),
  ]);

  const rawAppUrl = (runtimeAppUrl || getPublicAppUrl() || PRODUCTION_APP_URL).replace(/\/+$/, '');
  // Strictly read trusted Host header (never untrusted client X-Forwarded-Host -> prevents cache poisoning)
  const reqHost = reqHeaders.get('host') || '';
  const staging = isStagingEnvironment(envName ?? '', rawAppUrl, reqHost);

  const canonicalBase = staging ? rawAppUrl : rawAppUrl || PRODUCTION_APP_URL;

  const defaultTitle = 'Wireseal — Open-Source Verified Free AI Gateway';
  const description =
    'Open-source OpenAI, Anthropic, and MCP gateway unifying zero-card free AI providers with 1-Click OAuth, Ed25519 receipts, and 0% BYOK markup.';

  return {
    metadataBase: new URL(canonicalBase),
    applicationName: 'Wireseal',
    manifest: '/manifest.webmanifest',
    icons: {
      icon: [
        { url: '/icon.svg', type: 'image/svg+xml' },
        { url: '/favicon.ico', sizes: 'any' },
      ],
      apple: [{ url: '/apple-touch-icon.png', sizes: '180x180', type: 'image/png' }],
    },
    title: {
      default: defaultTitle,
      template: '%s · Wireseal',
    },
    description,
    keywords: [
      'free AI API',
      'OpenAI compatible gateway',
      'Anthropic compatible API',
      'Claude Code free API',
      'Ed25519 verified AI',
      'C2SP Merkle transparency log',
      'BYOK AI gateway',
      'zero-card free LLM API',
      'free multimodal AI API',
      'MCP server',
      'AI model failover',
      'ZDR AI routing',
    ],
    authors: [{ name: 'Wireseal', url: PRODUCTION_APP_URL }],
    creator: 'Wireseal',
    publisher: 'Wireseal',
    category: 'technology',
    robots: staging
      ? {
          index: false,
          follow: false,
          nocache: true,
          googleBot: {
            index: false,
            follow: false,
            noimageindex: true,
          },
        }
      : {
          index: true,
          follow: true,
          googleBot: {
            index: true,
            follow: true,
            'max-video-preview': -1,
            'max-image-preview': 'large',
            'max-snippet': -1,
          },
        },
    openGraph: {
      type: 'website',
      url: canonicalBase,
      siteName: 'Wireseal',
      locale: 'en_US',
      title: defaultTitle,
      description:
        'Unified OpenAI, Anthropic, Responses, and MCP gateway across zero-card free AI providers with 1-Click OAuth, Ed25519 receipts, C2SP Merkle logs, and 0% BYOK markup.',
      images: [
        {
          url: '/og-image.png',
          width: 1200,
          height: 630,
          alt: 'Wireseal — Cryptographically verified free AI API gateway with Ed25519 receipts and 0% BYOK markup',
        },
      ],
    },
    twitter: {
      card: 'summary_large_image',
      site: '@Wireseal',
      creator: '@Wireseal',
      title: defaultTitle,
      description,
      images: ['/og-image.png'],
    },
  };
}

const STRUCTURED_DATA_CACHE = new Map<string, string>();

function buildStructuredDataGraph(appUrl: string, apiBaseUrl: string): string {
  const cacheKey = `${appUrl}|${apiBaseUrl}`;
  const cached = STRUCTURED_DATA_CACHE.get(cacheKey);
  if (cached) return cached;

  const graph = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'Organization',
        '@id': `${appUrl}/#organization`,
        name: 'Wireseal',
        url: appUrl,
        description:
          'Open-source verified free AI API gateway unifying recurring zero-card AI providers behind OpenAI, Anthropic, Responses, and Streamable HTTP MCP endpoints with Ed25519 cryptographic receipts and 0% BYOK markup.',
        foundingDate: '2025',
        email: 'support@wireseal.dev',
        logo: {
          '@type': 'ImageObject',
          url: `${appUrl}/apple-touch-icon.png`,
          width: 180,
          height: 180,
        },
        address: {
          '@type': 'PostalAddress',
          addressCountry: 'US',
        },
        contactPoint: [
          {
            '@type': 'ContactPoint',
            contactType: 'technical support',
            email: 'support@wireseal.dev',
            url: `${appUrl}/contact`,
            availableLanguage: ['English', 'Persian', 'Chinese', 'Spanish'],
          },
        ],
        knowsAbout: [
          'Free AI API',
          'OpenAI compatible gateway',
          'Anthropic Messages API',
          'Model Context Protocol (MCP)',
          'Ed25519 cryptographic receipts',
          'RFC 6962 C2SP Merkle transparency logs',
          'Zero Data Retention AI routing',
        ],
        sameAs: [
          'https://github.com/arshiaxbt/wireseal',
          'https://www.npmjs.com/org/wireseal',
          'https://pypi.org/project/wireseal/',
          'https://glama.ai/mcp/connectors/dev.wireseal/gateway',
          'https://x.com/Wireseal',
        ],
      },
      {
        '@type': 'SoftwareSourceCode',
        '@id': `${appUrl}/#source`,
        name: 'Wireseal Open-Core Gateway',
        codeRepository: 'https://github.com/arshiaxbt/wireseal',
        programmingLanguage: ['TypeScript', 'Python'],
        license: 'https://www.gnu.org/licenses/agpl-3.0.en.html',
        version: '5.0.0',
        author: {
          '@id': `${appUrl}/#organization`,
        },
      },
      {
        '@type': 'WebSite',
        '@id': `${appUrl}/#website`,
        name: 'Wireseal',
        url: appUrl,
        publisher: {
          '@id': `${appUrl}/#organization`,
        },
        potentialAction: {
          '@type': 'SearchAction',
          target: {
            '@type': 'EntryPoint',
            urlTemplate: `${appUrl}/models?q={search_term_string}`,
          },
          'query-input': 'required name=search_term_string',
        },
      },
      {
        '@type': 'SoftwareApplication',
        '@id': `${appUrl}/#application`,
        name: 'Wireseal',
        applicationCategory: 'DeveloperApplication',
        applicationSubCategory: 'WebApplication',
        operatingSystem: 'Web, Linux, macOS, Windows',
        softwareVersion: '5.0.0',
        url: appUrl,
        image: `${appUrl}/og-image.png`,
        license: 'https://github.com/arshiaxbt/wireseal/blob/main/LICENSE',
        isAccessibleForFree: true,
        description:
          'Open-source OpenAI, Anthropic, Responses, MCP, Decision (/v1/decisions), and multimodal AI API gateway routing zero-card recurring free tiers with 1-Click OAuth, Ed25519 receipts, RFC 6962 C2SP Merkle logs, reversible :redact secret scrubbing, :compact, :cache, :online web search, Scoped Virtual Keys, and 0% BYOK markup.',
        offers: {
          '@type': 'Offer',
          price: '0',
          priceCurrency: 'USD',
        },
        publisher: {
          '@id': `${appUrl}/#organization`,
        },
        featureList: [
          'OpenAI Chat Completions, OpenAI Responses, Anthropic Messages (/v1/messages), Streamable HTTP MCP, and Calibrated Decisions (/v1/decisions)',
          'Per-response Ed25519 cryptographic receipts and 15-minute RFC 6962 C2SP tlog-tiles Merkle log',
          'Composable V5.0 modifiers (:zdr, :fast, :fallback, :never-stop, :redact reversible secret shield, :compact context compactor, :online web search, :cache $0 edge cache)',
          'Session-sticky provider affinity, prompt-cache analytics, strict json_schema auto-repair, and granular provider: { order, ignore, only, sort } routing',
          'Scoped Virtual Keys (expiry, 1..120 RPM caps, model presets/allowlists, auto-modifiers) and 7d/30d Usage Analytics Dashboard',
          'Anti-StealC tool-call JSON schema firewall and fail-closed :zdr Zero-Data-Retention routing',
          `1-Click OAuth (OpenRouter, Kilo Gateway CIMD, BazaarLink, OrcaRouter, Cloudflare Workers AI, Kado) + AES-256-GCM multi-key BYOK vault rotation (up to ${MAX_CREDENTIALS_PER_USER} slots across zero-card recurring free providers) with 0% BYOK markup`,
          'Zero-dependency Apache-2.0 TypeScript (@wireseal/sdk + @wireseal/sdk/ai-sdk), Python (wireseal), and offline verifier CLI (npx wireseal-verify)',
        ],
      },
      {
        '@type': 'WebAPI',
        '@id': `${appUrl}/#api`,
        name: 'Wireseal AI Gateway API',
        description:
          'Unified OpenAI, Anthropic, MCP, and multimodal edge gateway serving Ed25519-verified free models across zero-card providers.',
        url: `${apiBaseUrl}/v1`,
        documentation: `${appUrl}/openapi.json`,
        termsOfService: `${appUrl}/terms`,
        provider: {
          '@id': `${appUrl}/#organization`,
        },
      },
    ],
  };

  const serialized = JSON.stringify(graph).replace(/</g, '\\u003c');
  STRUCTURED_DATA_CACHE.set(cacheKey, serialized);
  return serialized;
}

const THEME_INIT_SCRIPT = `(function(){try{var p=localStorage.getItem('wireseal-theme');var pref=(p==='dark'||p==='light'||p==='system')?p:'system';var resolved=pref==='system'?(window.matchMedia&&window.matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light'):pref;document.documentElement.dataset.themePref=pref;document.documentElement.dataset.theme=resolved;}catch(e){document.documentElement.dataset.themePref='system';document.documentElement.dataset.theme='dark';}})();`;

const CLARITY_PROJECT_ID = 'zxsqx9ilvs';
const CLARITY_DEFERRED_SCRIPT = `(function(){var loaded=false;function load(){if(loaded)return;loaded=true;window.clarity=window.clarity||function(){(window.clarity.q=window.clarity.q||[]).push(arguments);};var s=document.createElement('script');s.async=true;s.src='https://www.clarity.ms/tag/${CLARITY_PROJECT_ID}?ref=bwt';document.head.appendChild(s);}if('requestIdleCallback' in window){window.requestIdleCallback(load,{timeout:3500});}else{window.addEventListener('load',function(){setTimeout(load,1500);},{once:true});}})();`;

const TOTAL_MODEL_COUNT = ALL_MODELS.length + MEDIA_MODELS.length;
const TOTAL_PROVIDER_COUNT = PROVIDER_LIST.length;
const DEFAULT_FLAGSHIP_MODEL_ID =
  ALL_MODELS.find((m) => m.accessMode === 'openrouter-free')?.id ?? 'z-ai/glm-5.3:free';

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const [
    cookieStore,
    turnstileSiteKey,
    runtimeApiBaseUrl,
    runtimeAppUrl,
    runtimeGithubUrl,
    envName,
    reqHeaders,
  ] = await Promise.all([
    cookies(),
    readRuntimeEnvVar('NEXT_PUBLIC_TURNSTILE_SITE_KEY'),
    readRuntimeEnvVar('NEXT_PUBLIC_API_BASE_URL'),
    readRuntimeEnvVar('NEXT_PUBLIC_APP_URL'),
    readRuntimeEnvVar('NEXT_PUBLIC_GITHUB_URL'),
    readRuntimeEnvVar('ENVIRONMENT'),
    headers(),
  ]);
  const rawLocale = cookieStore.get(LOCALE_COOKIE_NAME)?.value;
  const locale: Locale = isValidLocale(rawLocale) ? rawLocale : DEFAULT_LOCALE;
  const dir = getLocaleDirection(locale);
  const messages = getServerMessages(locale);

  const effectiveApiBaseUrl = (runtimeApiBaseUrl || getPublicApiBaseUrl()).replace(/\/+$/, '');
  const effectiveGithubUrl = (runtimeGithubUrl || 'https://github.com/arshiaxbt/wireseal').trim();

  const rawAppUrl = (runtimeAppUrl || getPublicAppUrl()).replace(/\/+$/, '');
  // Strictly read trusted Host header (never untrusted client X-Forwarded-Host -> prevents cache poisoning)
  const reqHost = reqHeaders.get('host') || '';
  const isProdPublicHost =
    !isStagingEnvironment(envName ?? '', rawAppUrl, reqHost) &&
    (rawAppUrl === PRODUCTION_APP_URL || reqHost.toLowerCase() === 'wireseal.dev');
  const jsonLdAppUrl = rawAppUrl.includes('.workers.dev') ? PRODUCTION_APP_URL : rawAppUrl;
  const jsonLdApiUrl = effectiveApiBaseUrl.includes('.workers.dev')
    ? PRODUCTION_API_URL
    : effectiveApiBaseUrl;
  const structuredDataJson = buildStructuredDataGraph(jsonLdAppUrl, jsonLdApiUrl);

  return (
    <html lang={locale} dir={dir} data-theme="dark" data-theme-pref="system" suppressHydrationWarning>
      <head>
        <meta
          name="agent:instructions"
          content="Use this search API to find relevant content across this site with keywords or natural-language queries, instead of crawling individual pages. Results are returned in Markdown."
        />
        <meta name="agent:endpoint" content="https://wireseal.dev/.well-known/search?q={query}" />
        <meta name="agent:method" content="GET" />
        <meta name="agent:documentation" content="https://wireseal.dev/developers" />
        <link rel="ard" href="https://wireseal.dev/.well-known/ard.json" />
        <link rel="ai-catalog" href="https://wireseal.dev/.well-known/ai-catalog.json" />
        <link
          rel="describedby"
          href="https://wireseal.dev/llms.txt"
          type="text/markdown"
        />
        <link
          rel="api-catalog"
          href="https://wireseal.dev/.well-known/api-catalog"
          type="application/linkset+json"
        />
        <link
          rel="mcp-server-card"
          href="https://wireseal.dev/.well-known/mcp/server-card.json"
          type="application/mcp-server-card+json"
        />
        <link
          rel="alternate"
          type="text/markdown"
          href="/llms.txt"
          title="Wireseal AI Index (llms.txt)"
        />
        <link
          rel="alternate"
          type="application/rss+xml"
          href="/api/incidents?format=rss"
          title="Wireseal Drift & Tool-Hijack Incidents RSS"
        />
        <link rel="describedby" type="application/openapi+json" href="/openapi.json" />
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: structuredDataJson }}
        />
      </head>
      <body
        className={`${geistSans.variable} ${geistMono.variable} ${vazirmatn.variable} font-sans antialiased`}
      >
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
        <AppProviders
          initialLocale={locale}
          initialMessages={locale === 'en' ? undefined : messages}
          apiBaseUrl={effectiveApiBaseUrl}
          githubRepoUrl={effectiveGithubUrl}
          turnstileSiteKey={turnstileSiteKey ?? null}
          modelCount={TOTAL_MODEL_COUNT}
          providerCount={TOTAL_PROVIDER_COUNT}
          defaultModelId={DEFAULT_FLAGSHIP_MODEL_ID}
        >
          <a
            href="#main-content"
            className="sr-only focus:not-sr-only focus:fixed focus:start-2 focus:top-2 focus:z-50 focus:rounded-md focus:border focus:border-border-strong focus:bg-surface-solid focus:px-3 focus:py-2 focus:text-xs focus:font-medium focus:text-foreground"
          >
            {messages.common.skipToContent}
          </a>
          <AppShell>{children}</AppShell>
          <LazyOverlays />
          <WebMcpBridge apiBaseUrl={effectiveApiBaseUrl} />
        </AppProviders>
        {isProdPublicHost && (
          <script dangerouslySetInnerHTML={{ __html: CLARITY_DEFERRED_SCRIPT }} />
        )}
      </body>
    </html>
  );
}
