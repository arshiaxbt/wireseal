// SPDX-License-Identifier: AGPL-3.0-only
import {
  ALL_MODELS, MEDIA_MODELS, PROVIDER_LIST, SEMANTIC_ALIASES, type WiresealMediaModel,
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

async function gateway(connected = true) {
  const kv = new MockKVNamespace();
  const key = 'wsl_live_' + 't'.repeat(20);
  await seedApiKeyInKv(kv, key);
  // A non-retryable response records the attempted provider without invoking a live upstream.
  const fetchImpl = vi.fn(async () => new Response('fixture', { status: 400 }));
  const app = createGatewayApp({
    now: () => nowMs, fetchImpl, resolveUserCredentials: async () => connected ? credentials : [],
  });
  const env = createBaseTestEnv({ GATEWAY_KV: kv, USER_BYOK_RPM: '10000' });
  return { app, env, fetchImpl, authorization: `Bearer ${key}` };
}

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

  it('fails closed for disconnected all-ZDR chains and presets', async () => {
    const models = ALL_MODELS.filter(m => m.routes.every(r => r.privacyPolicy === 'zdr')).slice(0, 2);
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
