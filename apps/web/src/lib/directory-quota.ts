// SPDX-License-Identifier: AGPL-3.0-only
import { ZERO_SIGNUP_CLOUD_PROVIDER_SET, type UpstreamProviderId, type WiresealModel } from '@wireseal/shared/models';
import type { QuotaSource, WiresealReceipt } from '@wireseal/shared/headers';

const oauthByProvider: Partial<Record<UpstreamProviderId, QuotaSource>> = {
  openrouter: 'oauth-openrouter',
  bazaarlink: 'oauth-bazaarlink',
  orcarouter: 'oauth-orcarouter',
  'kilo-gateway': 'oauth-kilo',
  'cloudflare-workers-ai': 'oauth-cloudflare',
  kado: 'oauth-kado',
};

/** Only a receipt for this route can override its default access method. */
export function deriveQuotaInfo(
  model: WiresealModel,
  provider?: UpstreamProviderId,
  receipt?: WiresealReceipt | null,
): {
  readonly activeProvider: UpstreamProviderId;
  readonly quotaBadge: 'PKCE' | 'BYOK' | 'Free Cloud';
  readonly quotaSource: QuotaSource;
} {
  const activeProvider = provider && model.routes.some(route => route.provider === provider)
    ? provider : model.routes[0]?.provider ?? 'openrouter';
  const actual = receipt?.upstreamProvider === activeProvider && receipt.modelServed === model.id
    ? receipt.quotaSource : null;
  if (actual === 'byok' || actual === 'playground-byok') {
    return { activeProvider, quotaBadge: 'BYOK', quotaSource: actual };
  }
  const oauth = oauthByProvider[activeProvider];
  if (oauth && (actual === oauth || activeProvider === 'openrouter' ||
      activeProvider === 'bazaarlink' || activeProvider === 'orcarouter')) {
    return { activeProvider, quotaBadge: 'PKCE', quotaSource: oauth };
  }
  if (ZERO_SIGNUP_CLOUD_PROVIDER_SET.has(activeProvider)) {
    return { activeProvider, quotaBadge: 'Free Cloud', quotaSource: 'zero-signup-cloud' };
  }
  return { activeProvider, quotaBadge: 'BYOK', quotaSource: 'byok' };
}
