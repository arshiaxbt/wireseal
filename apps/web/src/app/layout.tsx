// SPDX-License-Identifier: AGPL-3.0-only
import type { Metadata } from 'next';
import { Geist, Geist_Mono, Vazirmatn } from 'next/font/google';
import { ALL_MODELS, MAX_CREDENTIALS_PER_USER, PROVIDER_LIST } from '@wireseal/shared/models';
import { MEDIA_MODELS } from '@wireseal/shared/media-models';
import './globals.css';
import { getPublicApiBaseUrl, getPublicAppUrl } from '@/lib/public-env';
import { RELOAD_PAGE } from '@/lib/i18n/recovery';
import { DEFAULT_LOCALE, getDefaultMessages } from '@/lib/i18n';
import { OG_IMAGE_URL } from '@/lib/seo-constants';
import { WIRESEAL_LINKEDIN_URL, WIRESEAL_X_URL } from '@/lib/social-links';
import { AppProviders } from '@/components/app-providers';
import { AppShell } from '@/components/app-shell';
import { ClarityTracker } from '@/components/clarity-tracker';
import { PostHogTracker } from '@/components/posthog-tracker';
import { LazyOverlays } from '@/components/lazy-overlays';
import { WebMcpBridge } from '@/components/webmcp-loader';

// Keep the first painted metrics when a web font misses the initial render.
const geistSans = Geist({
  variable: '--font-geist',
  subsets: ['latin'],
  display: 'optional',
});

const geistMono = Geist_Mono({
  variable: '--font-geist-mono',
  subsets: ['latin'],
  display: 'optional',
  // Use the system monospace stack for code if Geist Mono is late.
  adjustFontFallback: false,
});

const vazirmatn = Vazirmatn({
  variable: '--font-vazirmatn',
  subsets: ['arabic'],
  display: 'optional',
  preload: false,
});

const PRODUCTION_APP_URL = 'https://wireseal.dev';
const PRODUCTION_API_URL = 'https://api.wireseal.dev';

function isStagingEnvironment(envName: string, appUrl: string): boolean {
  const normalizedEnv = envName.trim().toLowerCase();
  const normalizedUrl = appUrl.trim().toLowerCase();
  return normalizedEnv === 'staging' || normalizedUrl.includes('.workers.dev');
}

function buildRootMetadata(): Metadata {
  const envName = process.env.ENVIRONMENT ?? '';
  const rawAppUrl = (
    process.env.NEXT_PUBLIC_APP_URL?.trim() ||
    getPublicAppUrl() ||
    PRODUCTION_APP_URL
  ).replace(/\/+$/, '');
  const staging = isStagingEnvironment(envName, rawAppUrl);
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
          url: OG_IMAGE_URL,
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
      images: [OG_IMAGE_URL],
    },
  };
}

export const metadata: Metadata = buildRootMetadata();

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
            availableLanguage: [
              'English',
              'Persian',
              'Chinese',
              'Spanish',
              'Japanese',
              'Korean',
              'German',
              'French',
              'Portuguese',
              'Russian',
              'Arabic',
              'Turkish',
            ],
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
          WIRESEAL_X_URL,
          WIRESEAL_LINKEDIN_URL,
        ],
      },
      {
        '@type': 'SoftwareSourceCode',
        '@id': `${appUrl}/#source`,
        name: 'Wireseal Open-Core Gateway',
        codeRepository: 'https://github.com/arshiaxbt/wireseal',
        programmingLanguage: ['TypeScript', 'Python'],
        license: 'https://www.gnu.org/licenses/agpl-3.0.en.html',
        version: '5.5.0',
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
        softwareVersion: '5.5.0',
        url: appUrl,
        image: `${appUrl}${OG_IMAGE_URL}`,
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

const THEME_INIT_SCRIPT = `(function(){try{if(localStorage.getItem('wireseal-sidebar-expanded')==='1')document.documentElement.dataset.sidebar='expanded';var p=localStorage.getItem('wireseal-theme');var pref=(p==='dark'||p==='light'||p==='system')?p:'system';var resolved=pref==='system'?(window.matchMedia&&window.matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light'):pref;document.documentElement.dataset.themePref=pref;document.documentElement.dataset.theme=resolved;}catch(e){document.documentElement.dataset.themePref='system';document.documentElement.dataset.theme='dark';}})();`;

const LOCALE_INIT_SCRIPT = `(function(){try{var p=window.location.pathname||'/';var pm=p.match(/^\\/(fa|zh|es|ja|ko|de|fr|pt|ru|ar|tr)(?:\\/|$)/);var l=null;if(pm&&pm[1]){l=pm[1];}else if(p==='/'||/^\\/(models|chat|keys|verify|connect|status|observatory|pricing|free-ai-api|sandbox|about|contact|security)\\/?$/.test(p)||/^\\/verify\\/rcpt_[A-Za-z0-9_-]{8,64}\\/?$/.test(p)){l='en';}else{var m=document.cookie.match(/(?:^|;\\s*)wireseal-lang=(en|fa|zh|es|ja|ko|de|fr|pt|ru|ar|tr)(?:;|$)/);if(m&&m[1]){l=m[1];}else{var s=localStorage.getItem('wireseal-lang');if(/^(en|fa|zh|es|ja|ko|de|fr|pt|ru|ar|tr)$/.test(s||'')){l=s;}}}if(l){document.documentElement.lang=l;document.documentElement.dir=(l==='fa'||l==='ar'?'rtl':'ltr');}}catch(e){}})();`;

// A failed bootstrap script can leave the static page inert before React
// mounts an error boundary. Never reload automatically or watch late imports.
const CHUNK_RECOVERY_SCRIPT = `(function(){
  function stop(){window.removeEventListener('error',failed,true)}
  function show(){
    var labels=${JSON.stringify(RELOAD_PAGE).replace(/</g, '\\u003c')};
    var note=document.createElement('div'),button=document.createElement('button');
    note.setAttribute('role','alert');
    note.className='fixed inset-x-0 bottom-20 z-[100] flex justify-center pointer-events-none';
    button.className='pointer-events-auto cursor-pointer rounded-full border border-border-strong bg-primary px-5 py-3 text-sm font-semibold text-primary-foreground shadow-lg';
    button.type='button';
    button.textContent=labels[document.documentElement.lang]||labels.en;
    window.addEventListener('click',function retry(e){
      if(!button.isConnected)window.removeEventListener('click',retry,true);
      else if(e.target===button)window.location.reload();
    },true);
    note.appendChild(button);
    document.body.appendChild(note);
  }
  function failed(e){
    var s=e.target;
    if(!s||s.tagName!=='SCRIPT'||!s.src.startsWith(location.origin+'/_next/static/chunks/'))return;
    stop();
    if(document.body)show();else document.addEventListener('DOMContentLoaded',show,{once:true});
  }
  window.addEventListener('error',failed,true);
  window.addEventListener('load',stop,{once:true});
})();`;

const CLARITY_PROJECT_ID = 'zxsqx9ilvs';

const TOTAL_MODEL_COUNT = ALL_MODELS.length + MEDIA_MODELS.length;
const TOTAL_PROVIDER_COUNT = PROVIDER_LIST.length;
const DEFAULT_FLAGSHIP_MODEL_ID =
  ALL_MODELS.find((m) => m.accessMode === 'openrouter-free')?.id ?? 'z-ai/glm-5.3:free';

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const turnstileSiteKey = process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY?.trim() || null;
  const effectiveApiBaseUrl = (
    process.env.NEXT_PUBLIC_API_BASE_URL?.trim() || getPublicApiBaseUrl()
  ).replace(/\/+$/, '');
  const effectiveGithubUrl = (
    process.env.NEXT_PUBLIC_GITHUB_URL?.trim() || 'https://github.com/arshiaxbt/wireseal'
  ).trim();
  const rawAppUrl = (process.env.NEXT_PUBLIC_APP_URL?.trim() || getPublicAppUrl()).replace(
    /\/+$/,
    '',
  );
  const envName = process.env.ENVIRONMENT ?? '';
  const staging = isStagingEnvironment(envName, rawAppUrl);
  const isProdPublicHost = !staging && rawAppUrl.toLowerCase() === PRODUCTION_APP_URL;

  const jsonLdAppUrl = rawAppUrl.includes('.workers.dev') ? PRODUCTION_APP_URL : rawAppUrl;
  const jsonLdApiUrl = effectiveApiBaseUrl.includes('.workers.dev')
    ? PRODUCTION_API_URL
    : effectiveApiBaseUrl;
  const structuredDataJson = buildStructuredDataGraph(jsonLdAppUrl, jsonLdApiUrl);
  const defaultMessages = getDefaultMessages();

  return (
    <html lang="en" dir="ltr" data-theme="dark" data-theme-pref="system" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT_SCRIPT }} />
        <script dangerouslySetInnerHTML={{ __html: LOCALE_INIT_SCRIPT }} />
        <script dangerouslySetInnerHTML={{ __html: CHUNK_RECOVERY_SCRIPT }} />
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
        <link rel="describedby" type="application/openapi+json" href="/openapi.json" />
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: structuredDataJson }}
        />
      </head>
      <body
        className={`${geistSans.variable} ${geistMono.variable} ${vazirmatn.variable} font-sans antialiased`}
      >
        <AppProviders
          initialLocale={DEFAULT_LOCALE}
          apiBaseUrl={effectiveApiBaseUrl}
          githubRepoUrl={effectiveGithubUrl}
          turnstileSiteKey={turnstileSiteKey}
          modelCount={TOTAL_MODEL_COUNT}
          providerCount={TOTAL_PROVIDER_COUNT}
          defaultModelId={DEFAULT_FLAGSHIP_MODEL_ID}
        >
          <a
            href="#main-content"
            className="sr-only focus:not-sr-only focus:fixed focus:start-2 focus:top-2 focus:z-50 focus:rounded-md focus:border focus:border-border-strong focus:bg-surface-solid focus:px-3 focus:py-2 focus:text-xs focus:font-medium focus:text-foreground"
          >
            {defaultMessages.common.skipToContent}
          </a>
          <AppShell>{children}</AppShell>
          <LazyOverlays />
          <WebMcpBridge apiBaseUrl={effectiveApiBaseUrl} />
          <ClarityTracker isProdPublicHost={isProdPublicHost} projectId={CLARITY_PROJECT_ID} />
          {isProdPublicHost ? <PostHogTracker /> : null}
        </AppProviders>
      </body>
    </html>
  );
}
