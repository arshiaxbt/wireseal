// SPDX-License-Identifier: AGPL-3.0-only
import {
  getProviderMetadata,
  PROVIDER_METADATA,
  type UpstreamProviderId,
  type WiresealModel,
} from '@wireseal/shared/models';

export function formatProviderName(provider: string): string {
  const meta = getProviderMetadata(provider);
  return meta ? meta.name : provider;
}

export function formatProviderShort(provider: string): string {
  const meta = getProviderMetadata(provider);
  return meta ? meta.shortName : provider;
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
 * 1. Prefer OpenRouter for openrouter-free models if its route is still eligible.
 * 2. Highest-priority zero-reg OAuth route (`openrouter`, `kilo-gateway`, `bazaarlink`, `orcarouter`) sorted by `priority`
 */
export function getModelDirectOAuthStart(model: WiresealModel): DirectOAuthRouteInfo | null {
  const encodedModel = encodeURIComponent(model.id);

  if (model.accessMode === 'openrouter-free' && model.routes.some(r => r.provider === 'openrouter')) {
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
  return model.routes.some((r) => ZERO_REG_OAUTH_PROVIDER_SET.has(r.provider));
}
