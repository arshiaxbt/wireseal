// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, describe, expect, it, vi } from 'vitest';
import { POST as testCredential } from '@/app/api/credentials/test/route';
import { GET as getBalances } from '@/app/api/credentials/balances/route';
import { SUPPORTED_LOCALES } from '@/lib/i18n';
import { getServerMessages } from '@/lib/i18n/server';
import { getAllGuidePageBySlug } from '@/app/guides/guides-catalog';
import { getAllComparePageBySlug } from '@/app/compare/compare-catalog';
import { computeProviderQuotaStatus, createEmptyAccountQuotaSnapshot } from '@/lib/model-quota';

const { rows, resolveSlot } = vi.hoisted(() => ({
  rows: vi.fn(), resolveSlot: vi.fn(async () => String(crypto.randomUUID())),
}));
vi.mock('next/headers', () => ({ headers: async () => new Headers() }));
vi.mock('@wireseal/db', async (original) => ({
  ...await original<typeof import('@wireseal/db')>(),
  createNeonHttpDb: () => ({ select: () => ({ from: () => ({ where: rows }) }) }),
}));
vi.mock('@/lib/credentials-store', () => ({
  resolveCredentialActor: async () => ({ isDemo: false, userId: crypto.randomUUID() }),
  getVaultMasterKey: async () => crypto.randomUUID(),
  readRuntimeEnvVar: async () => 'test',
  resolveBalanceCredential: resolveSlot,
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

describe('credential probes', () => {
  function probe(provider: string, signal?: AbortSignal) {
    return testCredential(new Request('https://wireseal.test/api/credentials/test', {
      method: 'POST', signal,
      body: JSON.stringify({ provider, apiKey: crypto.randomUUID() }),
      headers: { 'Content-Type': 'application/json', origin: 'https://wireseal.test' },
    }));
  }

  it.each(['coarena', 'waterfall', 'llmtr'])('does not claim a static number of available models after checking %s', async (provider) => {
    vi.stubGlobal('fetch', async () => Response.json({ data: [] }));
    const result = await (await probe(provider)).json();
    expect(result.valid).toBe(true);
    expect(result.detail).not.toMatch(/\d+ .*models/i);
  });

  it.each([200, 404, 405])('keeps Fish Audio on its free API without inventing a credit balance (wallet HTTP %i)', async (status) => {
    const models: Array<string | null> = [];
    vi.stubGlobal('fetch', async (_url: string, init?: RequestInit) => {
      models.push(new Headers(init?.headers).get('model'));
      return new Response(null, { status: models.length === 1 ? status : 200 });
    });
    const result = await (await probe('fish-audio')).json();
    expect(result.valid).toBe(true);
    expect(result.detail).not.toMatch(/credit|monthly|\/mo/i);
    expect(models).toEqual(status === 200 ? [null] : [null, 's3-pro-free']);
  });

  it.each([200, 401, 429])('releases status-only response bodies immediately (HTTP %i)', async (status) => {
    const cancel = vi.fn();
    vi.stubGlobal('fetch', async () => new Response(new ReadableStream({ cancel }), { status }));
    const response = await probe('groq');
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ valid: status !== 401 });
    expect(cancel).toHaveBeenCalledOnce();
  });

  it('does not continue a multi-step probe after its caller leaves', async () => {
    const caller = new AbortController();
    const cancel = vi.fn();
    const send = vi.fn(async () => {
      caller.abort();
      return new Response(new ReadableStream({ cancel }), { status: 404 });
    });
    vi.stubGlobal('fetch', send);
    const response = await probe('kilo-gateway', caller.signal);
    expect(response.status).toBe(200);
    expect((await response.json()).valid).toBe(false);
    expect(send.mock.calls.length).toBe(1);
    expect(cancel).toHaveBeenCalledOnce();
  });

  it('ends a credential check when the optional metadata body stalls', async () => {
    vi.useFakeTimers();
    const cancel = vi.fn();
    vi.stubGlobal('fetch', async () => new Response(new ReadableStream({ cancel })));
    const pending = probe('openrouter');
    await vi.advanceTimersByTimeAsync(5001);
    expect(cancel).toHaveBeenCalledOnce();
    expect((await (await pending).json()).valid).toBe(false);
  });

  it.each(['openrouter', 'elevenlabs', 'aihorde', 'cartesia'])(
    'ends a stalled %s balance read without waiting on cancel cleanup', async (provider) => {
      vi.useFakeTimers();
      const cancel = vi.fn(() => new Promise<void>(() => {}));
      const pending = balances(new Response(new ReadableStream({ cancel })), provider);
      await vi.advanceTimersByTimeAsync(3001);
      expect(cancel).toHaveBeenCalledOnce();
      expect((await pending)[provider].ok).toBe(false);
    },
  );

  it('does not block a balance check on redirect cancellation', async () => {
    vi.useFakeTimers();
    const cancel = vi.fn(() => new Promise<void>(() => {}));
    const reply = new Response(new ReadableStream({ cancel }), { status: 307 });
    const data = await Promise.race([balances(reply), vi.advanceTimersByTimeAsync(50).then(() => null)]);
    expect(data?.openrouter).toMatchObject({ ok: false, label: 'Redirect blocked' });
    expect(cancel).toHaveBeenCalledOnce();
  });

  it.each(['openrouter', 'elevenlabs', 'aihorde', 'cartesia'])(
    'discards %s balance errors before returning', async (provider) => {
      const cancel = vi.fn();
      const data = await balances(new Response(new ReadableStream({ cancel }), { status: 403 }), provider);
      expect(data[provider].ok).toBe(false);
      expect(cancel).toHaveBeenCalledOnce();
    },
  );

  it('reports an invalid balance document as unavailable, without inventing a timeout', async () => {
    const data = await balances(new Response('<html></html>'));
    expect(data.openrouter).toMatchObject({ ok: false, label: 'Unavailable' });
  });

  it('rejects an oversized balance response instead of reporting live quota', async () => {
    const data = await balances(Response.json({
      data: { is_free_tier: true }, filler: 'x'.repeat(512 * 1024),
    }));
    expect(data.openrouter).toMatchObject({ ok: false, label: 'Unavailable' });
  });

  it('releases pending balance reads on cancellation', async () => {
    const started = Promise.withResolvers<void>();
    const controller = new AbortController();
    const cancel = vi.fn();
    rows.mockResolvedValue([{ provider: 'openrouter', keyLabel: 'primary' }]);
    vi.stubGlobal('fetch', async () => {
      started.resolve();
      return new Response(new ReadableStream({ cancel }));
    });
    const pending = getBalances(new Request('https://wireseal.test/api/credentials/balances', {
      signal: controller.signal,
    }));
    await started.promise;
    controller.abort();
    await pending;
    expect(cancel).toHaveBeenCalledOnce();
  });

  it.each(['kilo-gateway', 'bazaarlink', 'orcarouter', 'cartesia'] as const)(
    'reports %s catalog reachability without treating arbitrary list metadata as credits', async provider => {
      const result = await balances(Response.json({ data: [], credits: 12, remaining: 100 }), provider);
      expect(result[provider]).toMatchObject({ ok: true, catalogOnly: true, limitRemaining: null, usageDaily: null });
      const quota = computeProviderQuotaStatus(provider, {
        ...createEmptyAccountQuotaSnapshot(0), signedIn: true, balances: result,
        credentialCounts: { [provider]: 1 }, credentialModes: { [provider]: 'byok' },
      }, Date.now());
      expect(quota.source).not.toBe('live-balance');
      expect(quota.balanceLabel).not.toBe(result[provider].label);
    },
  );

  it.each([{}, { data: [], error: { message: 'denied' } }, { success: false, data: [] }])(
    'never reports a 200 error or malformed catalog as active (%#)', async payload => {
      const result = await balances(Response.json(payload), 'cartesia');
      expect(result.cartesia).toMatchObject({ ok: false, limitRemaining: null });
    },
  );

  it.each([true, false])('does not present a Workers AI model search as unspent neurons (success=%s)', async success => {
    resolveSlot.mockResolvedValueOnce(crypto.randomUUID().replaceAll('-', '') + ':' + crypto.randomUUID());
    const result = await balances(Response.json({ success, result: [] }), 'cloudflare-workers-ai');
    const cf = result['cloudflare-workers-ai'];
    expect(cf).toMatchObject({ ok: success, limitRemaining: null });
    expect(cf.label).not.toContain('10,000');
    if (success) expect(cf.catalogOnly).toBe(true);
  });

  it('never invents a full ElevenLabs quota on a malformed 200', async () => {
    const data = await balances(Response.json({}), 'elevenlabs');
    expect(data.elevenlabs.ok).toBe(false);
  });

  it('does not interpret missing personal AI Horde kudos as a live anonymous pool', async () => {
    const data = await balances(Response.json({}), 'aihorde');
    expect(data.aihorde.ok).toBe(false);
  });
});

describe('OpenRouter free request counters', () => {
  it.each(SUPPORTED_LOCALES)('explains the daily reset without a balance requirement in %s', (locale) => {
    const tip = getServerMessages(locale).keys.openrouterTip;
    expect(tip).toContain(':free');
    expect(tip).toContain('UTC');
    expect(tip).not.toContain('$10');
  });

  it('distinguishes credits purchased from current balance in the guide and comparison', () => {
    const guide = getAllGuidePageBySlug('openrouter-50-requests-per-day-limit');
    const page = getAllComparePageBySlug('openrouter-vs-wireseal');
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
