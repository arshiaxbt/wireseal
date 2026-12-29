// SPDX-License-Identifier: AGPL-3.0-only
import type { ProviderBalanceSummary } from '@/app/api/credentials/balances/route';
import type { AccountQuotaSnapshot } from './model-quota';

export interface DailyRequestCounter {
  readonly limit: number;
  readonly remaining: number;
  readonly used: number;
  readonly observedAtMs: number;
}

// OpenRouter's USD spending cap and payment history do not describe the :free
// request tier. Only use its UTC daily counter, including usage outside Wireseal.
export function readDailyRequestCounter(value: unknown, observedAtMs: number): DailyRequestCounter | null {
  if (!value || typeof value !== 'object' || !Number.isSafeInteger(observedAtMs)) return null;
  const { limit, used, remaining } = value as DailyRequestCounter;
  if (!Number.isSafeInteger(limit) || limit <= 0 || !Number.isSafeInteger(used) || used < 0 ||
      !Number.isSafeInteger(remaining) || remaining !== Math.max(0, limit - used)) return null;
  return { limit, used, remaining, observedAtMs };
}

export function currentDailyCounter(balance: ProviderBalanceSummary | undefined, nowMs: number) {
  const counter = balance?.ok && balance.freeModelDailyRequests;
  if (!counter || Math.floor(counter.observedAtMs / 86_400_000) !== Math.floor(nowMs / 86_400_000)) return null;
  return readDailyRequestCounter(counter, counter.observedAtMs);
}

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
        (value.catalogOnly !== undefined && (value.catalogOnly !== true || !value.ok ||
          value.limitRemaining !== null || value.usageDaily !== null || value.freeModelDailyRequests)) ||
        (value.limitRemaining !== null && !Number.isFinite(value.limitRemaining)) ||
        (value.usageDaily !== null && !Number.isFinite(value.usageDaily))) return null;
    if (value.freeModelDailyRequests && !currentDailyCounter(value, Date.now())) continue;
    balances[provider] = value;
  }
  return balances;
}
