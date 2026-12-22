// SPDX-License-Identifier: AGPL-3.0-only
import type { Metadata } from 'next';
import { cookies, headers } from 'next/headers';
import { Geist, Geist_Mono, Vazirmatn } from 'next/font/google';
import { ALL_MODELS, PROVIDER_LIST } from '@wireseal/shared/models';
import { DECISION_MODELS, MEDIA_MODELS } from '@wireseal/shared/media-models';
import './globals.css';
import { getWiresealDirectoryData, toSlimDirectoryPayload } from '@/lib/wireseal-data';
import { getPublicApiBaseUrl, getPublicAppUrl } from '@/lib/utils';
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
  const reqHost = reqHeaders.get('x-forwarded-host') || reqHeaders.get('host') || '';
  const staging = isStagingEnvironment(envName ?? '', rawAppUrl, reqHost);

  const canonicalBase = staging ? rawAppUrl : rawAppUrl || PRODUCTION_APP_URL;
  const totalModels = ALL_MODELS.length + MEDIA_MODELS.length;
  const providerCount = PROVIDER_LIST.length;

  const defaultTitle = `Wireseal — Free Verified AI API Gateway · ${totalModels} Models`;
  const description = `Free OpenAI, Anthropic & MCP AI API gateway: ${totalModels} Ed25519-verified LLMs, Image, Audio, Decision, 3D & RAG models across ${providerCount} zero-card providers. 0% BYOK markup.`;

  return {
    metadataBase: new URL(canonicalBase),
    applicationName: 'Wireseal',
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
    alternates: {
      canonical: '/',
    },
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
      description: `Unified OpenAI, Anthropic, Responses & MCP gateway across ${providerCount} zero-card providers (${totalModels} verified LLMs, Image, Audio, Decision, 3D & RAG models) with Ed25519 receipts, C2SP Merkle logs & 0% BYOK markup.`,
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

function buildStructuredDataGraph(appUrl: string, apiBaseUrl: string): string {
  const totalModels = ALL_MODELS.length + MEDIA_MODELS.length;
  const llmCount = ALL_MODELS.length;
  const mediaCount = MEDIA_MODELS.length;
  const decisionCount = DECISION_MODELS.length;
  const providerCount = PROVIDER_LIST.length;

  const graph = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'Organization',
        '@id': `${appUrl}/#organization`,
        name: 'Wireseal',
        url: appUrl,
        logo: {
          '@type': 'ImageObject',
          url: `${appUrl}/icon.svg`,
          width: 64,
          height: 64,
        },
        sameAs: ['https://x.com/Wireseal', 'https://github.com/arshiaxbt/wireseal'],
      },
      {
        '@type': 'SoftwareApplication',
        '@id': `${appUrl}/#application`,
        name: 'Wireseal',
        applicationCategory: 'DeveloperApplication',
        applicationSubCategory: 'WebApplication',
        operatingSystem: 'Web, Linux, macOS, Windows',
        softwareVersion: '3.5',
        url: appUrl,
        image: `${appUrl}/og-image.png`,
        license: 'https://github.com/arshiaxbt/wireseal/blob/main/LICENSE',
        isAccessibleForFree: true,
        description: `Open-source OpenAI, Anthropic, Responses, MCP, Decision (/v1/decisions), and multimodal AI API gateway serving ${totalModels} live-verified free models (${llmCount} LLMs and ${mediaCount} Multimodal & Decision models, including ${decisionCount} calibrated Decision models) across ${providerCount} zero-card providers with Ed25519 receipts, RFC 6962 C2SP Merkle logs, Anti-StealC tool firewall, and 0% BYOK markup.`,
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
          'Inline comma-separated auto-switch model chains and saved wireseal/combo/<slug> presets with 402/429 failover',
          'Anti-StealC tool-call JSON schema firewall and fail-closed :zdr Zero-Data-Retention routing',
          'AES-256-GCM multi-key BYOK vault rotation (up to 54 slots) with 0% BYOK markup forever',
          'Zero-dependency Apache-2.0 offline verifier CLI (npx wireseal-verify)',
        ],
      },
      {
        '@type': 'WebAPI',
        '@id': `${appUrl}/#api`,
        name: 'Wireseal AI Gateway API',
        description: `Unified OpenAI, Anthropic, MCP, and multimodal edge gateway serving ${totalModels} Ed25519-verified free models across ${providerCount} zero-card providers.`,
        url: `${apiBaseUrl}/v1`,
        documentation: `${appUrl}/openapi.json`,
        termsOfService: `${appUrl}/terms`,
        provider: {
          '@id': `${appUrl}/#organization`,
        },
      },
      {
        '@type': 'FAQPage',
        '@id': `${appUrl}/#faq`,
        mainEntity: [
          {
            '@type': 'Question',
            name: 'What is Wireseal and how is it free without a credit card?',
            acceptedAnswer: {
              '@type': 'Answer',
              text: `Wireseal is an open-source, Zero-Operator-AI-Spend gateway that unifies your own free-tier OAuth PKCE sessions (OpenRouter Free, Pollinations BYOP) and zero-card BYOK API keys across ${providerCount} upstream providers into one OpenAI, Anthropic, Responses, MCP, and multimodal API with 0% BYOK markup forever.`,
            },
          },
          {
            '@type': 'Question',
            name: 'How does Wireseal cryptographically prove models are not silently swapped?',
            acceptedAnswer: {
              '@type': 'Answer',
              text: 'Every gateway response is sealed with a canonical Ed25519 signature binding the requested model, served model, upstream provider, token counts, latency, and SHA-256 request/response digests. Receipts compact every 15 minutes into an append-only RFC 6962 C2SP tlog-tiles Merkle transparency log and can be verified offline with zero runtime dependencies using npx wireseal-verify or at https://wireseal.dev/verify.',
            },
          },
          {
            '@type': 'Question',
            name: 'Does Wireseal work with Claude Code, Cursor, OpenAI SDKs, and MCP agents?',
            acceptedAnswer: {
              '@type': 'Answer',
              text: 'Yes. Wireseal supports OpenAI Chat Completions (/v1/chat/completions), OpenAI Responses (/v1/responses), Anthropic Messages (/v1/messages for Claude Code), Streamable HTTP MCP (/mcp), Calibrated Decisions (/v1/decisions), and 8 multimodal endpoints (Image, Audio TTS/STT, Embeddings, Rerank, OCR, 3D, Video). Run npx --package=wireseal-verify wireseal init --client claude-code to auto-configure in seconds.',
            },
          },
          {
            '@type': 'Question',
            name: 'How do inline auto-switch model chains and 402/429 failover work?',
            acceptedAnswer: {
              '@type': 'Answer',
              text: 'Pass comma-separated models in the model parameter (such as openai/gpt-6.2-astra,openai/gpt-6.1-sol,moonshotai/kimi-k3.1-pro) or save reusable wireseal/combo/<slug> presets. On HTTP 402 or 429, Wireseal applies a cooldown and fails over transparently, while single-model requests enforce strict Zero-Silent-Fallback unless :fallback is explicitly enabled.',
            },
          },
          {
            '@type': 'Question',
            name: 'Does Wireseal log prompts or store plaintext BYOK keys?',
            acceptedAnswer: {
              '@type': 'Answer',
              text: 'No. Wireseal never logs prompts or completions, and receipts store only SHA-256 digests. Vault credentials are encrypted with AES-256-GCM (up to 54 multi-key rotation slots) and decrypted only in Worker RAM per request, or bypassed completely with the stateless X-Provider-Key header. Append :zdr to any model slug to enforce fail-closed Zero-Data-Retention routing.',
            },
          },
        ],
      },
    ],
  };

  return JSON.stringify(graph).replace(/</g, '\\u003c');
}

const THEME_INIT_SCRIPT = `(function(){try{var p=localStorage.getItem('wireseal-theme');var pref=(p==='dark'||p==='light'||p==='system')?p:'system';var resolved=pref==='system'?(window.matchMedia&&window.matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light'):pref;document.documentElement.dataset.themePref=pref;document.documentElement.dataset.theme=resolved;}catch(e){document.documentElement.dataset.themePref='system';document.documentElement.dataset.theme='dark';}})();`;

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const [
    cookieStore,
    fullDirectory,
    turnstileSiteKey,
    runtimeApiBaseUrl,
    runtimeAppUrl,
    runtimeGithubUrl,
  ] = await Promise.all([
    cookies(),
    getWiresealDirectoryData(),
    readRuntimeEnvVar('NEXT_PUBLIC_TURNSTILE_SITE_KEY'),
    readRuntimeEnvVar('NEXT_PUBLIC_API_BASE_URL'),
    readRuntimeEnvVar('NEXT_PUBLIC_APP_URL'),
    readRuntimeEnvVar('NEXT_PUBLIC_GITHUB_URL'),
  ]);
  const rawLocale = cookieStore.get(LOCALE_COOKIE_NAME)?.value;
  const locale: Locale = isValidLocale(rawLocale) ? rawLocale : DEFAULT_LOCALE;
  const dir = getLocaleDirection(locale);
  const messages = getServerMessages(locale);

  // Send compact dynamic-only directory state over RSC Flight (eliminates ~89% static/duplicate payload)
  const slimDirectory = toSlimDirectoryPayload(fullDirectory);
  const effectiveApiBaseUrl = (runtimeApiBaseUrl || getPublicApiBaseUrl()).replace(/\/+$/, '');
  const effectiveGithubUrl = (runtimeGithubUrl || 'https://github.com/arshiaxbt/wireseal').trim();

  const rawAppUrl = (runtimeAppUrl || getPublicAppUrl()).replace(/\/+$/, '');
  const jsonLdAppUrl = rawAppUrl.includes('.workers.dev') ? PRODUCTION_APP_URL : rawAppUrl;
  const jsonLdApiUrl = effectiveApiBaseUrl.includes('.workers.dev')
    ? PRODUCTION_API_URL
    : effectiveApiBaseUrl;
  const structuredDataJson = buildStructuredDataGraph(jsonLdAppUrl, jsonLdApiUrl);

  return (
    <html lang={locale} dir={dir} data-theme="dark" data-theme-pref="system" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: structuredDataJson }}
        />
      </head>
      <body
        className={`${geistSans.variable} ${geistMono.variable} ${vazirmatn.variable} font-sans antialiased`}
      >
        <AppProviders
          slimDirectory={slimDirectory}
          initialLocale={locale}
          initialMessages={messages}
          apiBaseUrl={effectiveApiBaseUrl}
          githubRepoUrl={effectiveGithubUrl}
          turnstileSiteKey={turnstileSiteKey ?? null}
        >
          <a
            href="#main-content"
            className="sr-only focus:not-sr-only focus:fixed focus:start-2 focus:top-2 focus:z-50 focus:rounded-md focus:border focus:border-border-strong focus:bg-surface-solid focus:px-3 focus:py-2 focus:text-xs focus:font-medium focus:text-foreground"
          >
            {messages.common.skipToContent}
          </a>
          <AppShell>{children}</AppShell>
          <LazyOverlays />
        </AppProviders>
      </body>
    </html>
  );
}
