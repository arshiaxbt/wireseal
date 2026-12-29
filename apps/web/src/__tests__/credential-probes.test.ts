// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GET as getBalances } from '@/app/api/credentials/balances/route';
import { SUPPORTED_LOCALES } from '@/lib/i18n';
import { getServerMessages } from '@/lib/i18n/server';
import { getAllGuidePageBySlug } from '@/app/guides/guides-catalog';
import { getComparePageBySlug } from '@/lib/seo-guides-data';
import { computeProviderQuotaStatus, createEmptyAccountQuotaSnapshot } from '@/lib/model-quota';

const { rows } = vi.hoisted(() => ({ rows: vi.fn() }));
vi.mock('next/headers', () => ({ headers: async () => new Headers() }));
vi.mock('@wireseal/db', async (original) => ({
  ...await original<typeof import('@wireseal/db')>(),
  createNeonHttpDb: () => ({ select: () => ({ from: () => ({ where: rows }) }) }),
}));
vi.mock('@/lib/credentials-store', () => ({
  resolveCredentialActor: async () => ({ isDemo: false, userId: crypto.randomUUID() }),
  getVaultMasterKey: async () => crypto.randomUUID(),
  readRuntimeEnvVar: async () => 'test',
  resolveVaultCredential: async () => ({ apiKey: crypto.randomUUID(), credentialType: 'byok' }),
  normalizeKeyLabel: (value: string) => value,
}));
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function balances(reply: Response, provider = 'openrouter') {
  rows.mockResolvedValue([{ provider, keyLabel: 'primary' }]);
  vi.stubGlobal('fetch', async () => reply);
  const response = await getBalances(new Request('https://wireseal.test/api/credentials/balances'));
  expect(response.status).toBe(200);
  return (await response.json()).balances;
}

describe('OpenRouter free request counters', () => {
  it.each(SUPPORTED_LOCALES)('explains the daily reset without a balance requirement in %s', (locale) => {
    const tip = getServerMessages(locale).keys.openrouterTip;
    expect(tip).toContain(':free');
    expect(tip).toContain('UTC');
    expect(tip).not.toContain('$10');
  });

  it('distinguishes credits purchased from current balance in the guide and comparison', () => {
    const guide = getAllGuidePageBySlug('openrouter-50-requests-per-day-limit');
    const page = getComparePageBySlug('openrouter-vs-wireseal');
    expect(guide?.tldr).toContain('free_model_daily_requests');
    expect(page?.masterSummary?.freeTierCeiling).toContain('credits purchased');
  });

  const snapshot = {
    ...createEmptyAccountQuotaSnapshot(Date.now()), signedIn: true,
    credentialCounts: { openrouter: 2 }, credentialModes: { openrouter: 'oauth' as const },
    byProvider: { openrouter: 2 },
  };

  it.each([
    { limit: 50, used: 41, remaining: 9 },
    { limit: 1000, used: 1004, remaining: 0 },
    { limit: 250, used: 17, remaining: 233 },
  ])('uses the upstream counter once across multiple slots (limit $limit)', async (counter) => {
    const data = await balances(Response.json({ data: {
      is_free_tier: false, limit_remaining: 24.5, usage_daily: 1.5, free_model_daily_requests: counter,
    } }));
    const quota = computeProviderQuotaStatus('openrouter', { ...snapshot, balances: data }, Date.now());
    expect(quota).toMatchObject({
      remaining: counter.remaining, usedToday: counter.used, limit: counter.limit, source: 'live-balance',
      isEstimate: false, keyCount: 2,
    });
    expect(data.openrouter).toMatchObject({
      usageDaily: 1.5, limitRemaining: 24.5, freeModelDailyRequests: counter,
    });
    expect(data.openrouter.label).toContain(String(counter.remaining));
    expect(data.openrouter.label).not.toContain('$');
  });

  it.each([undefined, null, {}, { limit: -1, used: 0, remaining: 10 },
    { limit: 50, used: 2.5, remaining: 47.5 }, { limit: 50, used: 50, remaining: 90 }])(
    'does not infer an upgraded ceiling from payment history or USD when the counter is unusable (%#)',
    async (counter) => {
      const data = await balances(Response.json({ data: {
        is_free_tier: false, limit_remaining: 300, free_model_daily_requests: counter,
      } }));
      expect(data.openrouter.freeModelDailyRequests).toBeUndefined();
      expect(data.openrouter.label).not.toMatch(/unlocked|1,?000/i);
      const quota = computeProviderQuotaStatus('openrouter', { ...snapshot, balances: data }, Date.now());
      expect(quota).toMatchObject({
        source: 'tracked-daily', limit: 50, remaining: 48, isEstimate: true,
      });
    },
  );

  it('does not carry yesterday’s live counter into the next UTC day', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2025-01-02T23:59:50Z'));
    const data = await balances(Response.json({ data: {
      is_free_tier: false, free_model_daily_requests: { limit: 50, used: 50, remaining: 0 },
    } }));
    const quota = computeProviderQuotaStatus('openrouter', { ...snapshot, balances: data }, Date.now() + 20_000);
    expect(quota.source).toBe('tracked-daily');
    expect(quota.balanceLabel).toBeNull();
  });

  it('does not present malformed key metadata as an unlocked tier', async () => {
    const data = await balances(Response.json({}));
    expect(data.openrouter.ok).toBe(false);
  });
});
