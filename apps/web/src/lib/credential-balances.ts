// SPDX-License-Identifier: AGPL-3.0-only
import type { ProviderBalanceSummary } from '@/app/api/credentials/balances/route';
import type { AccountQuotaSnapshot } from './model-quota';

export const BALANCE_PROVIDERS = [
  'openrouter',
  'kilo-gateway',
  'bazaarlink',
  'orcarouter',
  'elevenlabs',
  'cartesia',
  'aihorde',
  'cloudflare-workers-ai',
] as const;

export function hasPersonalBalance(snapshot: AccountQuotaSnapshot, provider: string) {
  return snapshot.signedIn && (snapshot.credentialCounts[provider] ?? 0) > 0 &&
    snapshot.credentialModes[provider] !== 'zero-signup-cloud';
}

export function balanceTargetsChanged(a: AccountQuotaSnapshot, b: AccountQuotaSnapshot) {
  return !b.signedIn || BALANCE_PROVIDERS.some((provider) =>
    a.credentialCounts[provider] !== b.credentialCounts[provider] ||
    a.credentialModes[provider] !== b.credentialModes[provider]);
}

export function parseBalances(raw: unknown, snapshot: AccountQuotaSnapshot) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const balances: Record<string, ProviderBalanceSummary> = {};
  for (const provider of BALANCE_PROVIDERS) {
    if (!hasPersonalBalance(snapshot, provider) || !Object.hasOwn(raw, provider)) continue;
    const value = (raw as Record<string, ProviderBalanceSummary>)[provider];
    if (!value || typeof value.label !== 'string' || typeof value.ok !== 'boolean' ||
        typeof value.isFreeTier !== 'boolean' ||
        (value.limitRemaining !== null && !Number.isFinite(value.limitRemaining)) ||
        (value.usageDaily !== null && !Number.isFinite(value.usageDaily))) return null;
    balances[provider] = value;
  }
  return balances;
}
