// SPDX-License-Identifier: AGPL-3.0-only
import {
  ALL_MODELS, MEDIA_MODELS, MEDIA_SEMANTIC_ALIASES, PROVIDER_LIST, SEMANTIC_ALIASES,
  ZERO_SIGNUP_CLOUD_PROVIDER_SET, type UserRoutingPreset, type WiresealMediaModel,
} from '@wireseal/shared';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createGatewayApp } from '../index.js';
import { resetFallbackQuotaLimiterForTests, setProviderCooldown } from '../lib/quota-do.js';
import { parseProviderRoutingPreferences, planRouteExecution, type RoutePlan } from '../lib/router.js';
import { createBaseTestEnv, MockKVNamespace, seedApiKeyInKv } from './helpers.js';

const nowMs = Date.parse('2026-01-01T00:00:00Z');
const principal = {
  userId: 'test-user', apiKeyId: 'test-key', isPlayground: false, isLiveProof: false, zdrOnly: false,
};
const credentials = PROVIDER_LIST.map(({ id }) => ({
  provider: id,
  apiKey: id === 'cloudflare-workers-ai' ? 'a'.repeat(32) + ':test-only' : 'fixture',
  quotaSource: 'byok' as const,
}));
const options = {
  principal, nowMs, env: createBaseTestEnv(), allowFallback: false,
  resolveUserCredentials: async () => credentials,
};
const providers = PROVIDER_LIST.map(({ id }) => ({
  id, providerPrefs: parseProviderRoutingPreferences({ only: [id] }, new Headers()),
}));

function assertZdrPlan(plan: RoutePlan) {
  expect(plan.zdrOnly).toBe(true);
  expect(plan.candidates.length).toBeGreaterThan(0);
  for (const { model, route } of plan.candidates) {
    expect(route.privacyPolicy, `${model.id} via ${route.provider}`).toBe('zdr');
  }
}

async function gateway(connected = true, combos: UserRoutingPreset[] = []) {
  const kv = new MockKVNamespace();
  const key = 'wsl_live_' + 't'.repeat(20);
  await seedApiKeyInKv(kv, key);
  // A non-retryable response records the attempted provider without invoking a live upstream.
  const fetchImpl = vi.fn(async () => new Response('fixture', { status: 400 }));
  const app = createGatewayApp({
    now: () => nowMs, fetchImpl, resolveUserCredentials: async () => connected ? credentials : [],
    resolveUserCombos: async () => combos,
  });
  const env = createBaseTestEnv({ GATEWAY_KV: kv, USER_BYOK_RPM: '10000' });
  return { app, env, fetchImpl, authorization: `Bearer ${key}` };
}

interface ModelListing {
  readonly id: string;
  readonly x_zdr: boolean;
  readonly x_zdr_capable: boolean;
  readonly x_zdr_requires_modifier: boolean;
  readonly x_privacy: { readonly policy: string };
  readonly routes?: readonly { provider: string; requires_user_credential: boolean; credential_mode: string }[];
}

async function listing(combos: UserRoutingPreset[], query = '') {
  const { app, env, authorization } = await gateway(true, combos);
  const response = await app.request(
    '/v1/models?include_offline=true&include_media=true&connected_only=false' + query,
    { headers: { authorization } }, env,
  );
  expect(response.status).toBe(200);
  const { data } = await response.json() as { data: ModelListing[] };
  return new Map(data.map((m) => [m.id, m]));
}

describe('model listing matches routing policy', () => {
  const blocked = ALL_MODELS.find((m) => m.routes.every((r) => r.privacyPolicy !== 'zdr'))!;
  const mixed = ALL_MODELS.find((m) => m.routes.some((r) => r.privacyPolicy === 'zdr') &&
    m.routes.some((r) => r.privacyPolicy !== 'zdr'))!;
  const allowedProvider = mixed.routes.find((r) => r.privacyPolicy === 'zdr')!.provider;
  const blockedProvider = mixed.routes.find((r) => r.privacyPolicy !== 'zdr')!.provider;
  const timestamp = new Date(nowMs).toISOString();
  const combo = (slug: string, steps: UserRoutingPreset['steps'], zdrOnly = false) => ({
    slug, id: slug, name: slug, steps, zdrOnly, createdAt: timestamp, updatedAt: timestamp,
  });
  const steps = [{ modelId: blocked.id }, { modelId: mixed.id, provider: allowedProvider }];

  it('distinguishes ZDR-capable presets from inherently strict presets', async () => {
    const models = await listing([
      combo('mixed', steps), combo('strict', steps, true),
      combo('pinned', [{ modelId: mixed.id, provider: allowedProvider }]),
      combo('ordinary', [{ modelId: mixed.id, provider: blockedProvider }]),
      combo('unavailable', [{ modelId: blocked.id }], true),
    ]);
    expect(models.get('wireseal/combo/mixed')).toMatchObject({
      x_zdr: false, x_zdr_capable: true, x_zdr_requires_modifier: true,
      x_privacy: { policy: 'zdr-capable', zdr: false, all_routes_zdr: false },
    });
    for (const id of ['strict', 'pinned']) {
      expect(models.get('wireseal/combo/' + id)).toMatchObject({
        x_zdr: true, x_zdr_capable: true, x_zdr_requires_modifier: false,
        x_privacy: { policy: 'zdr', zdr: true, all_routes_zdr: true },
        target_model_id: mixed.id,
      });
    }
    const ordinary = models.get('wireseal/combo/ordinary');
    expect(ordinary).toMatchObject({ x_zdr: false, x_zdr_capable: false, x_zdr_requires_modifier: false });
    expect(ordinary?.x_privacy.policy).not.toBe('zdr');
    expect(models.has('wireseal/combo/unavailable')).toBe(false);
  });

  it('intersects pinned provider and ZDR constraints even with offline routes included', async () => {
    const combos = [combo('mixed', [
      { modelId: mixed.id, provider: blockedProvider }, { modelId: mixed.id, provider: allowedProvider },
    ])];
    const visible = await listing(combos, '&zdr=true&provider=' + allowedProvider);
    expect(visible.get('wireseal/combo/mixed')).toMatchObject({
      x_zdr: false, x_zdr_capable: true, x_zdr_requires_modifier: true,
    });
    const filtered = await listing(combos, '&zdr=true&provider=' + blockedProvider);
    expect(filtered.has('wireseal/combo/mixed')).toBe(false);
  });

  it('uses the entire compatible routing pool for semantic alias privacy', async () => {
    const models = await listing([]);
    for (const alias of SEMANTIC_ALIASES) {
      const routes = ALL_MODELS.filter((m) => alias.id !== 'wireseal/vision' || m.supportsVision)
        .flatMap((m) => m.routes);
      expect(models.get(alias.id), alias.id).toMatchObject({
        x_zdr: routes.every((r) => r.privacyPolicy === 'zdr'),
        x_zdr_capable: routes.some((r) => r.privacyPolicy === 'zdr'),
      });
    }
  });

  it('reports the same privacy and credential semantics for media as for chat', async () => {
    const models = await listing([]);
    for (const media of [...MEDIA_MODELS, ...MEDIA_SEMANTIC_ALIASES]) {
      const row = models.get(media.id);
      const routes = 'routes' in media ? media.routes : MEDIA_MODELS.filter((model) =>
        [media.targetModelId, ...media.fallbackModelIds].includes(model.id)).flatMap((m) => m.routes);
      const strict = routes.every((r) => r.privacyPolicy === 'zdr');
      const capable = routes.some((r) => r.privacyPolicy === 'zdr');
      expect(row, media.id).toMatchObject({
        x_zdr: strict, x_zdr_capable: capable, x_zdr_requires_modifier: capable && !strict,
      });
      if ('routes' in media) {
        for (const route of routes) {
          const advertised = row?.routes?.find((r) => r.provider === route.provider);
          const keyless = ZERO_SIGNUP_CLOUD_PROVIDER_SET.has(route.provider);
          expect(advertised?.requires_user_credential).toBe(!keyless);
          expect(advertised?.credential_mode === 'zero-signup').toBe(keyless);
        }
      }
    }
  });
});

function mediaBody(model: WiresealMediaModel) {
  const slug = model.id + ':zdr';
  if (model.modality === 'audio-stt') {
    const data = new FormData();
    data.append('model', slug);
    data.append('file', new Blob(['test'], { type: 'audio/wav' }), 'test.wav');
    return data;
  }
  return JSON.stringify({
    model: slug, input: 'text', prompt: 'text', query: 'text', documents: ['text'],
    image_url: 'https://example.test/image.png', questions: { a: { type: 'boolean' } },
  });
}

describe(':zdr across the shared catalog', () => {
  beforeEach(resetFallbackQuotaLimiterForTests);

  it('classifies a connected cooled ZDR route independently of non-ZDR peers', async () => {
    const mixed = ALL_MODELS.find(model => model.routes.some(r => r.privacyPolicy === 'zdr') &&
      model.routes.some(r => r.privacyPolicy !== 'zdr'))!;
    const provider = mixed.routes.find(r => r.privacyPolicy === 'zdr')!.provider;
    const other = ALL_MODELS.find(model => model.routes.every(r => r.privacyPolicy !== 'zdr'))!;
    await setProviderCooldown(options.env, {
      userId: principal.userId, provider, keyLabel: 'primary', durationSeconds: 60, reason: 'upstream_429', nowMs,
    });
    for (const requestedModel of [mixed.id, other.id + ',' + mixed.id, 'wireseal/auto']) {
      await expect(planRouteExecution({
        ...options, requestedModel: requestedModel + ':zdr',
        resolveUserCredentials: async () => credentials.filter(cred => cred.provider === provider),
      })).rejects.toMatchObject({ status: 429, retryAfterSeconds: 60 });
    }
  });

  it.each(ALL_MODELS)('plans only ZDR routes for $id across every provider', async model => {
    for (const { id, providerPrefs } of providers) {
      const label = `${model.id} via ${id}`;
      const routes = model.routes.filter(r => r.provider === id && r.privacyPolicy === 'zdr');
      const result = planRouteExecution({ ...options, requestedModel: model.id + ':zdr', providerPrefs });
      if (routes.length === 0) {
        await expect(result, label).rejects.toMatchObject({ status: 422, code: 'zdr_route_unavailable' });
      } else {
        const plan = await result;
        assertZdrPlan(plan);
        expect(plan.candidates.map(c => c.route), label).toEqual(routes);
      }
    }
  });

  it('returns HTTP 422 before any upstream call for every non-ZDR chat route', async () => {
    const { app, env, fetchImpl, authorization } = await gateway();
    for (const model of ALL_MODELS) {
      for (const { provider } of model.routes) {
        if (model.routes.some(r => r.provider === provider && r.privacyPolicy === 'zdr')) continue;
        const response = await app.request('/v1/chat/completions', {
          method: 'POST', headers: { authorization, 'content-type': 'application/json' },
          body: JSON.stringify({
            model: model.id + ':zdr', provider: { only: [provider] }, messages: [{ role: 'user', content: 'hi' }],
          }),
        }, env);
        expect(response.status, `${model.id} via ${provider}`).toBe(422);
        expect(await response.json()).toMatchObject({ error: { code: 'zdr_route_unavailable' } });
        expect(fetchImpl).not.toHaveBeenCalled();
      }
    }
  });

  it('returns 422 with an empty vault even if all catalog routes support ZDR', async () => {
    const { app, env, fetchImpl, authorization } = await gateway(false);
    for (const model of [...ALL_MODELS, ...MEDIA_MODELS]) {
      const media = 'endpoint' in model;
      const body = media ? mediaBody(model) : JSON.stringify({
        model: model.id + ':zdr', messages: [{ role: 'user', content: 'hi' }],
      });
      const response = await app.request(media ? model.endpoint : '/v1/chat/completions', {
        method: 'POST',
        headers: { authorization, ...(typeof body === 'string' ? { 'content-type': 'application/json' } : {}) },
        body,
      }, env);
      expect(response.status, model.id).toBe(422);
      expect(await response.json()).toMatchObject({ error: { code: 'zdr_route_unavailable' } });
    }
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('keeps every candidate ZDR during failover, aliases, inline chains and combos', async () => {
    for (const model of ALL_MODELS) {
      assertZdrPlan(await planRouteExecution({ ...options, requestedModel: model.id + ':never-stop:ZDR:fast' }));
    }
    for (const alias of SEMANTIC_ALIASES) {
      assertZdrPlan(await planRouteExecution({ ...options, requestedModel: alias.id + ':zdr' }));
    }
    const blocked = ALL_MODELS.find(m => m.routes.every(r => r.privacyPolicy !== 'zdr'))!;
    const allowed = ALL_MODELS.find(m => m.routes.some(r => r.privacyPolicy === 'zdr'))!;
    const steps = [blocked, allowed].map(m => ({ modelId: m.id }));
    const timestamp = new Date(nowMs).toISOString();
    for (const requestedModel of [`${blocked.id},${allowed.id}:zdr`, 'wireseal/combo/test:zdr']) {
      const plan = await planRouteExecution({
        ...options, requestedModel,
        resolveUserCombos: async () => [{
          slug: 'test', id: 'test', name: 'test', steps, zdrOnly: false, createdAt: timestamp, updatedAt: timestamp,
        }],
      });
      assertZdrPlan(plan);
      expect(plan.candidates.every(c => c.model.id === allowed.id)).toBe(true);
    }
    await expect(planRouteExecution({
      ...options, principal: { ...principal, zdrOnly: true }, requestedModel: blocked.id,
    })).rejects.toMatchObject({ status: 422, code: 'zdr_route_unavailable' });
  });

  it('fails closed for disconnected ZDR chains and presets', async () => {
    const models = ALL_MODELS.filter(m => m.routes.some(r => r.privacyPolicy === 'zdr')).slice(0, 2);
    expect(models.length).toBeGreaterThanOrEqual(2);
    const steps = models.map(m => ({ modelId: m.id }));
    const timestamp = new Date(nowMs).toISOString();
    for (const requestedModel of [models.map(m => m.id).join(',') + ':zdr', 'wireseal/combo/private']) {
      await expect(planRouteExecution({
        ...options, requestedModel, resolveUserCredentials: async () => [],
        resolveUserCombos: async () => [{
          slug: 'private', id: 'test', name: 'test', steps, zdrOnly: true, createdAt: timestamp, updatedAt: timestamp,
        }],
      })).rejects.toMatchObject({ status: 422, code: 'zdr_route_unavailable' });
    }
  });

  it.each(MEDIA_MODELS)('checks every provider through the real media endpoint for $id', async model => {
    const { app, env, fetchImpl, authorization } = await gateway();
    const body = mediaBody(model);
    for (const { id } of providers) {
      fetchImpl.mockClear();
      const response = await app.request(model.endpoint, {
        method: 'POST',
        headers: {
          authorization, 'x-wireseal-provider': id,
          ...(typeof body === 'string' ? { 'content-type': 'application/json' } : {}),
        },
        body,
      }, env);
      const label = `${model.id} via ${id}`;
      const result = await response.json();
      if (model.routes.some(r => r.provider === id && r.privacyPolicy === 'zdr')) {
        expect(fetchImpl, label).toHaveBeenCalledTimes(1);
        expect(result, label).toMatchObject({ error: { attempted_providers: [id] } });
      } else {
        expect(fetchImpl, label).not.toHaveBeenCalled();
        expect(response.status, label).toBe(422);
        expect(result, label).toMatchObject({ error: { code: 'zdr_route_unavailable' } });
      }
    }
  });
});
