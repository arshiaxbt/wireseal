// SPDX-License-Identifier: AGPL-3.0-only
import type { ProviderMetadata, UpstreamProviderId } from '@wireseal/shared/models';

/** The calculator models independent project pools. OpenRouter pools keys per account. */
export function quotaMultiplier(provider: UpstreamProviderId, keys: number) {
  return provider === 'openrouter' ? 1 : Math.max(1, keys);
}

export function estimateDailyCapacity(providers: readonly ProviderMetadata[], keys: number) {
  let dailyRequests = 0;
  let dailyTokens = 0;
  let zdrDailyRequests = 0;
  let zdrProviderCount = 0;
  for (const provider of providers) {
    const multiplier = quotaMultiplier(provider.id, keys);
    const requests = provider.estimatedDailyRequests * multiplier;
    dailyRequests += requests;
    dailyTokens += provider.estimatedDailyTokens * multiplier;
    if (provider.privacyPolicy === 'zdr') {
      zdrDailyRequests += requests;
      zdrProviderCount++;
    }
  }
  return {
    dailyRequests,
    dailyTokens,
    zdrProviderCount,
    zdrSharePct: dailyRequests > 0 ? Math.round((zdrDailyRequests / dailyRequests) * 100) : 0,
  };
}
