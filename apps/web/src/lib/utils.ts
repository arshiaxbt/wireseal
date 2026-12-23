// SPDX-License-Identifier: AGPL-3.0-only
import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';
import {
  getProviderMetadata,
  PROVIDER_METADATA,
  type UpstreamProviderId,
  type WiresealModel,
} from '@wireseal/shared/models';
import type { PrivacyPolicy } from '@wireseal/shared/headers';

export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}

export function formatContextLength(tokens: number): string {
  if (tokens >= 1_000_000) {
    if (Math.abs(tokens - 4_194_304) <= 262_144 || Math.abs(tokens - 4_000_000) <= 262_144) {
      return '4M';
    }
    if (Math.abs(tokens - 2_097_152) <= 131_072 || Math.abs(tokens - 2_000_000) <= 131_072) {
      return '2M';
    }
    if (Math.abs(tokens - 1_048_576) <= 65_536 || Math.abs(tokens - 1_000_000) <= 65_536) {
      return '1M';
    }
    const roundedMillions = Math.round((tokens / 1_000_000) * 10) / 10;
    return Number.isInteger(roundedMillions)
      ? `${roundedMillions}M`
      : `${roundedMillions.toFixed(1)}M`;
  }
  if (tokens >= 1_000) {
    if (Math.abs(tokens - 524_288) <= 8_192) return '512K';
    if (Math.abs(tokens - 500_000) <= 8_192) return '500K';
    if (Math.abs(tokens - 400_000) <= 8_192) return '400K';
    if (Math.abs(tokens - 262_144) <= 8_192 || Math.abs(tokens - 256_000) <= 8_192) {
      return '256K';
    }
    if (Math.abs(tokens - 200_000) <= 4_096) return '200K';
    if (Math.abs(tokens - 131_072) <= 4_096 || Math.abs(tokens - 128_000) <= 4_096) {
      return '128K';
    }
    if (Math.abs(tokens - 65_536) <= 2_048) return '64K';
    if (Math.abs(tokens - 32_768) <= 1_024) return '32K';
    if (Math.abs(tokens - 16_384) <= 512) return '16K';
    if (Math.abs(tokens - 8_192) <= 256) return '8K';
    return `${Math.round(tokens / 1_024)}K`;
  }
  return String(tokens);
}

export function formatRelativeTime(isoTimestamp: string | null | undefined): string {
  if (!isoTimestamp) return 'pending';
  const deltaMs = Date.now() - new Date(isoTimestamp).getTime();
  if (!Number.isFinite(deltaMs) || deltaMs < 0) return 'just now';
  const seconds = Math.floor(deltaMs / 1000);
  if (seconds < 45) return `${Math.max(1, seconds)}s ago`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  return `${days}d ago`;
}

export function truncateMiddle(value: string, head = 10, tail = 6): string {
  if (value.length <= head + tail + 3) return value;
  return `${value.slice(0, head)}...${value.slice(-tail)}`;
}

export const RETIRED_PROVIDER_IDS = [
  'pollinations-byop',
  'sambanova',
  'z-ai',
  'tripo3d',
  'assemblyai',
  'jina',
] as const;

export type RetiredProviderId = (typeof RETIRED_PROVIDER_IDS)[number];

const RETIRED_PROVIDER_SET = new Set<string>(RETIRED_PROVIDER_IDS);

export function isRetiredProvider(provider: string): provider is RetiredProviderId {
  return RETIRED_PROVIDER_SET.has(provider);
}

export function formatProviderName(provider: string): string {
  const meta = getProviderMetadata(provider);
  return meta ? meta.name : provider;
}

export function formatProviderShort(provider: string): string {
  const meta = getProviderMetadata(provider);
  return meta ? meta.shortName : provider;
}

export function formatModelMaker(model: Pick<WiresealModel, 'id'>): string {
  const prefix = model.id.split('/')[0]?.toLowerCase() ?? '';
  switch (prefix) {
    case 'prime-intellect':
      return 'Prime Intellect';
    case 'nvidia':
      return 'NVIDIA';
    case 'z-ai':
      return 'Z.ai';
    case 'google':
      return 'Google';
    case 'openai':
      return 'OpenAI';
    case 'xiaomi':
      return 'Xiaomi';
    case 'merkium':
      return 'Merkium';
    case 'opentyphoon':
      return 'OpenTyphoon';
    case 'fish-audio':
      return 'Fish Audio';
    case 'vaaya':
      return 'Vaaya AI';
    case 'kokoro':
      return 'Kokoro';
    case 'coarena':
      return 'CoArena';
    case 'kado':
      return 'Kado';
    case 'aihorde':
      return 'AI Horde';
    case 'blockrun':
      return 'BlockRun';
    case 'munito':
      return 'Munito';
    case 'tokenrouter':
      return 'TokenRouter';
    case 'dl-new':
      return 'DL.new';
    case 'kitani':
      return 'Kitani';
    case 'tokenharbor':
      return 'TokenHarbor';
    case 'zro':
      return 'Zro';
    case 'waterfall':
      return 'Waterfall';
    case 'llmtr':
      return 'LLMTR';
    case 'gonka':
      return 'Gonka';
    case 'runcrate':
      return 'Runcrate';
    case 'routeway':
      return 'Routeway';
    case 'plugsky':
      return 'Plugsky';
    case 'malibu':
      return 'Malibu';
    case 'synap402':
      return 'Synap402';
    case 'x-ai':
      return 'xAI';
    case 'mistralai':
      return 'Mistral AI';
    case 'meta':
      return 'Meta';
    case 'deepseek':
      return 'DeepSeek';
    case 'minimax':
    case 'minimaxai':
      return 'MiniMax';
    case 'moonshotai':
      return 'Moonshot AI';
    case 'stepfun-ai':
      return 'StepFun';
    case 'qwen':
      return 'Qwen';
    case 'reflection':
      return 'Reflection AI';
    case 'recursive':
      return 'Recursive';
    case 'cohere':
      return 'Cohere';
    case 'upstage':
      return 'Upstage';
    case 'microsoft':
      return 'Microsoft';
    case 'tencent':
      return 'Tencent';
    case 'scaledown':
      return 'ScaleDown';
    case 'particle-ai':
      return 'Particle AI';
    case 'liquid':
      return 'Liquid AI';
    case 'thinkingmachines':
      return 'Thinking Machines';
    case 'poolside':
      return 'Poolside';
    case 'moondream':
      return 'Moondream';
    case 'deepgram':
      return 'Deepgram';
    case 'canopylabs':
      return 'Canopy Labs';
    case 'baai':
      return 'BAAI';
    case 'black-forest-labs':
      return 'Black Forest Labs';
    case 'elevenlabs':
      return 'ElevenLabs';
    case 'cartesia':
      return 'Cartesia';
    case 'inworld':
      return 'Inworld AI';
    case 'cloudflare':
      return 'Cloudflare';
    case 'perplexity':
      return 'Perplexity';
    case 'langchain':
      return 'LangChain';
    case 'respan':
      return 'Respan';
    case 'antdigital':
      return 'Ant Digital';
    default:
      return prefix ? prefix.charAt(0).toUpperCase() + prefix.slice(1) : 'Open Weights';
  }
}

export interface PrivacyPolicyBadgeInfo {
  readonly policy: PrivacyPolicy;
  readonly label: string;
  readonly shortLabel: string;
  readonly detail: string;
  readonly tone: 'verified' | 'neutral' | 'warning';
}

export function formatPrivacyPolicyBadge(policy: PrivacyPolicy): PrivacyPolicyBadgeInfo {
  switch (policy) {
    case 'zdr':
      return {
        policy: 'zdr',
        label: 'Zero Data Retention',
        shortLabel: 'ZDR',
        detail: 'Supports fail-closed :zdr (zero training & zero retention)',
        tone: 'verified',
      };
    case 'upstream-logs-no-train':
      return {
        policy: 'upstream-logs-no-train',
        label: 'Logs · No Train',
        shortLabel: 'Logs · No Train',
        detail: 'Upstream logs prompts without training (auto-blocked by :zdr)',
        tone: 'neutral',
      };
    case 'upstream-trains':
      return {
        policy: 'upstream-trains',
        label: 'Non-ZDR / Trains',
        shortLabel: 'Trains / Logs',
        detail: 'Upstream free tier may log or train on prompts (auto-blocked by :zdr)',
        tone: 'warning',
      };
  }
}

export function formatModalitiesLabel(model: WiresealModel): string {
  const mods = model.inputModalities;
  if (mods.includes('audio') && mods.includes('video') && mods.includes('image')) {
    return 'Omni (T·I·V·A)';
  }
  if (mods.includes('video') && mods.includes('image')) {
    return 'Text · Image · Video';
  }
  if (mods.includes('image')) {
    return 'Text · Image';
  }
  return model.supportsTools ? 'Text · Tools' : 'Text · Code';
}

export function formatModalitiesCompact(model: WiresealModel): string {
  const mods = model.inputModalities;
  if (mods.includes('audio') && mods.includes('video')) return 'Omni';
  if (mods.includes('video')) return 'Vision+';
  if (mods.includes('image')) return 'Vision';
  return model.supportsTools ? 'Text+' : 'Text';
}

/**
 * Compact access-tier badge label shown in model rows and inspector headers.
 */
export function formatModelPrimaryAccessBadge(model: WiresealModel): string {
  const routeCount = model.routes.length;
  const primaryProvider = model.routes[0]?.provider;

  if (routeCount >= 3) {
    return `${routeCount} Free Routes · Auto-Failover`;
  }
  if (model.accessMode === 'openrouter-free') {
    return routeCount > 1 ? `OpenRouter Free · ${routeCount} Routes` : 'OpenRouter Free';
  }
  if (primaryProvider) {
    const short = PROVIDER_METADATA[primaryProvider]?.shortName ?? primaryProvider;
    return routeCount > 1 ? `${short} · ${routeCount} Routes` : `Free ${short} Key`;
  }
  return 'Free BYOK';
}

export type ZeroRegOAuthProvider = 'openrouter' | 'kilo-gateway' | 'bazaarlink' | 'orcarouter';

const ZERO_REG_OAUTH_PROVIDER_SET = new Set<UpstreamProviderId>([
  'openrouter',
  'kilo-gateway',
  'bazaarlink',
  'orcarouter',
]);

/**
 * Concise micro-tag for rows in the curated model list (`OAuth`, `OAuth · BYOK`, or primary provider short name).
 */
export function formatModelRowTag(model: WiresealModel): {
  readonly label: string;
  readonly isOAuth: boolean;
} {
  if (model.accessMode === 'openrouter-free') {
    return { label: 'OAuth', isOAuth: true };
  }
  if (model.routes.some((r) => ZERO_REG_OAUTH_PROVIDER_SET.has(r.provider))) {
    return { label: 'OAuth · BYOK', isOAuth: true };
  }
  const primary = model.routes[0]?.provider;
  return {
    label: primary ? formatProviderShort(primary) : 'BYOK',
    isOAuth: false,
  };
}

export interface DirectOAuthRouteInfo {
  readonly provider: ZeroRegOAuthProvider;
  readonly providerName: string;
  readonly ctaLabel: string;
  readonly startPath: string;
}

const ZERO_REG_OAUTH_ROUTES: Readonly<
  Record<
    ZeroRegOAuthProvider,
    { readonly providerName: string; readonly pathPrefix: string }
  >
> = {
  openrouter: { providerName: 'OpenRouter', pathPrefix: '/api/oauth/openrouter/start' },
  'kilo-gateway': { providerName: 'Kilo Gateway', pathPrefix: '/api/oauth/kilo/start' },
  bazaarlink: { providerName: 'BazaarLink', pathPrefix: '/api/oauth/bazaarlink/start' },
  orcarouter: { providerName: 'OrcaRouter', pathPrefix: '/api/oauth/orcarouter/start' },
};

function buildDirectOAuthRouteInfo(
  provider: ZeroRegOAuthProvider,
  encodedModel: string,
): DirectOAuthRouteInfo {
  const meta = ZERO_REG_OAUTH_ROUTES[provider];
  return {
    provider,
    providerName: meta.providerName,
    ctaLabel: `Get Free API Key (1-Click via ${meta.providerName})`,
    startPath: `${meta.pathPrefix}?model=${encodedModel}`,
  };
}

/**
 * Resolves the primary zero-registration 1-click OAuth start route for a model when available.
 * Precedence:
 * 1. `model.accessMode === 'openrouter-free'` -> OpenRouter 1-Click
 * 2. Highest-priority zero-reg OAuth route (`openrouter`, `kilo-gateway`, `bazaarlink`, `orcarouter`) sorted by `priority`
 */
export function getModelDirectOAuthStart(model: WiresealModel): DirectOAuthRouteInfo | null {
  const encodedModel = encodeURIComponent(model.id);

  if (model.accessMode === 'openrouter-free') {
    return buildDirectOAuthRouteInfo('openrouter', encodedModel);
  }

  const sortedRoutes = [...model.routes].sort((a, b) => a.priority - b.priority);
  for (const route of sortedRoutes) {
    if (ZERO_REG_OAUTH_PROVIDER_SET.has(route.provider)) {
      return buildDirectOAuthRouteInfo(route.provider as ZeroRegOAuthProvider, encodedModel);
    }
  }

  return null;
}

/**
 * Friendly free-access summary shown in GetKeyModal & ConnectGuide.
 */
export function formatModelUnlockHint(model: WiresealModel): {
  readonly headline: string;
  readonly detail: string;
  readonly isOAuth: boolean;
  readonly primaryProvider: UpstreamProviderId;
} {
  const primaryProvider: UpstreamProviderId = model.routes[0]?.provider ?? 'openrouter';
  const primaryMeta = PROVIDER_METADATA[primaryProvider];

  if (model.accessMode === 'openrouter-free') {
    return {
      headline: '1-Click Free via OpenRouter',
      detail:
        model.routes.length > 1
          ? `Instant account + wsl_live_ key in 1 click (zero card). Auto-failover across ${model.routes.length} free routes.`
          : 'Instant account + wsl_live_ key in 1 click (zero card, 20 RPM / 50–1,000 RPD).',
      isOAuth: true,
      primaryProvider: 'openrouter',
    };
  }

  const directOAuth = getModelDirectOAuthStart(model);
  if (directOAuth) {
    return {
      headline: `1-Click Free via ${directOAuth.providerName}`,
      detail: `Instant account + wsl_live_ key in 1 click (zero card), or add a free ${primaryMeta?.name ?? formatProviderName(primaryProvider)} key in /keys.`,
      isOAuth: true,
      primaryProvider: directOAuth.provider,
    };
  }

  return {
    headline: `Free ${primaryMeta?.name ?? formatProviderName(primaryProvider)} Key · Zero Card`,
    detail:
      model.routes.length > 1
        ? `Add a free key once in /keys (${model.routes.map((r) => formatProviderShort(r.provider)).join(' · ')}) or pass X-Provider-Key.`
        : `Add your free ${primaryMeta?.name ?? formatProviderName(primaryProvider)} key once in /keys (AES-256-GCM) or pass X-Provider-Key.`,
    isOAuth: false,
    primaryProvider,
  };
}

export function isModelOAuthAccessible(model: WiresealModel): boolean {
  return (
    model.accessMode === 'openrouter-free' ||
    model.routes.some((r) => ZERO_REG_OAUTH_PROVIDER_SET.has(r.provider))
  );
}

export function getPublicApiBaseUrl(): string {
  const configured = process.env.NEXT_PUBLIC_API_BASE_URL?.trim();
  if (configured && configured.length > 0) {
    return configured.replace(/\/+$/, '');
  }
  return 'https://api.wireseal.dev';
}

export function getPublicApiHostDisplay(): string {
  return getPublicApiBaseUrl().replace(/^https?:\/\//, '');
}

export function getPublicAppUrl(): string {
  const configured = process.env.NEXT_PUBLIC_APP_URL?.trim();
  if (configured && configured.length > 0) {
    return configured.replace(/\/+$/, '');
  }
  return 'https://wireseal.dev';
}
