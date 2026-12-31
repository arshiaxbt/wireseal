// SPDX-License-Identifier: AGPL-3.0-only
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Provide global React for Next.js RSC components compiled with classic JSX under Vitest Node
globalThis.React = React;
import {
  ALL_MODELS,
  PROVIDER_METADATA,
  UPSTREAM_PROVIDER_IDS,
  type UpstreamProviderId,
} from '@wireseal/shared/models';
import { MEDIA_MODELS } from '@wireseal/shared/media-models';
import { stripHtmlTags } from './strip-html-tags';
import type { MaskedApiKeyRecord } from '@/lib/credentials-store';

const WEB_ROOT = resolve(import.meta.dirname, '../../..');
const REPO_ROOT = resolve(WEB_ROOT, '../..');

const { mockHeaders } = vi.hoisted(() => ({
  mockHeaders: { current: new Headers({ host: 'localhost:3000' }) },
}));

vi.mock('next/headers', () => ({
  headers: async () => mockHeaders.current,
}));

// Private API route handlers (all 14 endpoints)
import { GET as authGet, HEAD as authHead } from '@/app/api/auth/[...all]/route';
import {
  DELETE as keysDelete,
  GET as keysGet,
  HEAD as keysHead,
  PATCH as keysPatch,
  POST as keysPost,
} from '@/app/api/keys/route';
import { GET as keysTelemetryGet, HEAD as keysTelemetryHead } from '@/app/api/keys/telemetry/route';
import {
  HEAD as keysRevealHead,
  POST as keysRevealPost,
} from '@/app/api/keys/consume-reveal/route';
import { GET as credsGet, HEAD as credsHead } from '@/app/api/credentials/route';
import { GET as balancesGet, HEAD as balancesHead } from '@/app/api/credentials/balances/route';
import { HEAD as credsTestHead, POST as credsTestPost } from '@/app/api/credentials/test/route';
import { GET as quotasGet, HEAD as quotasHead } from '@/app/api/account/model-quotas/route';
import { GET as identitiesGet, HEAD as identitiesHead } from '@/app/api/account/identities/route';
import { HEAD as linkEmailHead, POST as linkEmailPost } from '@/app/api/account/link-email/route';
import {
  GET as linkVerifyGet,
  HEAD as linkVerifyHead,
} from '@/app/api/account/link-email/verify/route';
import {
  GET as poolPrefsGet,
  HEAD as poolPrefsHead,
} from '@/app/api/account/pool-preferences/route';
import {
  HEAD as cooldownClearHead,
  POST as cooldownClearPost,
} from '@/app/api/account/cooldowns/clear/route';
import { GET as combosGet, HEAD as combosHead } from '@/app/api/combos/route';

// Wave 1 components, libraries & pages
import { OG_IMAGE_URL } from '@/lib/seo-constants';
import {
  countLiveCatalogModels,
  evaluateLlmModelAvailability,
  evaluateMediaModelAvailability,
  evaluateProviderLiveStatus,
} from '@/lib/live-availability';
import { estimateDailyCapacity } from '@/lib/quota-estimates';
import { buildProviderCodeSnippets, formatDailyEstimate, getProviderAccessSummary, getProviderModels } from '@/lib/seo-providers';
import { ModelLiveAvailability } from '@/components/model-live-availability';
import { KeyEditModal } from '@/components/keys-console/key-edit-modal';
import { EnvImportModal } from '@/components/keys-console/env-import-modal';
import { EN_KEYS_UI } from '@/components/keys-console-locales/en';
import { ES_KEYS_UI } from '@/components/keys-console-locales/es';
import { ZH_KEYS_UI } from '@/components/keys-console-locales/zh';
import { FA_KEYS_UI } from '@/components/keys-console-locales/fa';
import {
  getWiresealDirectoryData,
  resetWiresealDirectoryCacheForTests,
} from '@/lib/wireseal-data';
import PrivacyPage from '@/app/privacy/page';
import FreeAiApiPage from '@/app/free-ai-api/page';
import GuidesIndexPage from '@/app/guides/page';
import GuideDetailPage from '@/app/guides/[slug]/page';
import ModelFamilyHubPage from '@/app/free/[family]/page';
import { getFamilyModels, MODEL_FAMILY_HUBS } from '@/app/free/family-catalog';
import { MULTIMODAL_HUB_CONFIGS, MULTIMODAL_HUB_LIST } from '@/app/free/modality-hub';
import { GET as getLlmsFullTxt } from '@/app/llms-full.txt/route';
import { GET as getLlmsTxt } from '@/app/llms.txt/route';
import { renderRouteMarkdown } from '@/lib/markdown-pages';
import PricingPage from '@/app/pricing/page';
import sitemap from '@/app/sitemap';
import {
  buildMediaSnippet,
  buildUniversalSnippet,
  getTrendingRank,
  groupMediaByBrand,
  groupModelsByBrand,
  isTrendingModelId,
  LLM_CATEGORIES,
  modelMatchesSingleRouteFilters,
  SECONDARY_MEDIA_MODEL_IDS,
  SECONDARY_MODEL_IDS,
  TRENDING_MODEL_ORDER,
  VALID_TAB_PARAMS,
} from '@/components/beam-split-models/catalog-helpers';
import { getServerMessages } from '@/lib/i18n/server';
import {
  getLocaleDirection,
  isRtlLocale,
  LOCALE_META,
} from '@/lib/i18n';
import { en as enMessages } from '@/lib/i18n/locales/en';

const PRIVATE_CACHE_CONTROL = 'private, no-store, no-cache, must-revalidate';

function expectPrivateNoStoreHeaders(res: Response, label: string) {
  expect(res.headers.get('cache-control'), `${label} Cache-Control`).toBe(PRIVATE_CACHE_CONTROL);
  const varyTokens = (res.headers.get('vary') ?? '')
    .split(',')
    .map((t) => t.trim().toLowerCase())
    .filter(Boolean);
  expect(varyTokens, `${label} Vary Cookie`).toContain('cookie');
  expect(varyTokens, `${label} Vary Authorization`).toContain('authorization');
}

describe('V8.2 Audit Remediation Acceptance & Regression Suite (Wave 1: R1, R3, R4, R5)', () => {
  const originalEnv = { ...process.env };
  const tempDirs: string[] = [];

  beforeEach(() => {
    process.env = { ...originalEnv };
    delete process.env.DATABASE_URL;
    mockHeaders.current = new Headers({ host: 'localhost:3000' });
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    resetWiresealDirectoryCacheForTests();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  afterAll(() => {
    for (const dir of tempDirs) {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  describe('R1: Edge Caching Wrapper, Root Layout Static Shell, Private API Cache Safety & Model Live Availability', () => {
    it('executes generated wrap-open-next-edge-cache worker to enforce private /keys & /chat, staging noindex, and public allowlist caching', async () => {
      const { buildWrapperSource } = (await import(
        pathToFileURL(resolve(WEB_ROOT, 'scripts/wrap-open-next-edge-cache.mjs')).href
      )) as {
        buildWrapperSource: (cacheVersion: string, prerendered: string[]) => string;
      };

      const tempDir = mkdtempSync(join(tmpdir(), 'wireseal-edge-wrap-'));
      tempDirs.push(tempDir);

      const innerFetchCalls: string[] = [];
      writeFileSync(
        join(tempDir, 'worker-inner.js'),
        `
        export const DOQueueHandler = class {};
        export const DOShardedTagCache = class {};
        export const BucketCachePurge = class {};
        export default {
          async fetch(request) {
            const url = new URL(request.url);
            globalThis.__v82InnerCalls.push(request.method + ' ' + url.pathname);
            return new Response('<html><body>ok:' + url.pathname + '</body></html>', {
              status: 200,
              headers: { 'Content-Type': 'text/html; charset=utf-8' },
            });
          }
        };
        `,
        'utf8',
      );
      writeFileSync(join(tempDir, 'worker.js'), buildWrapperSource('v82-test', ['/pricing']), 'utf8');

      const cacheStore = new Map<string, Response>();
      (globalThis as Record<string, unknown>).__v82InnerCalls = innerFetchCalls;
      vi.stubGlobal('caches', {
        default: {
          match: async (req: Request) => cacheStore.get(req.url)?.clone() ?? undefined,
          put: async (req: Request, res: Response) => {
            cacheStore.set(req.url, res.clone());
          },
        },
      });

      try {
        const workerMod = (await import(pathToFileURL(join(tempDir, 'worker.js')).href)) as {
          default: {
            fetch: (
              req: Request,
              env: Record<string, unknown>,
              ctx: { waitUntil: (p: Promise<unknown>) => void },
            ) => Promise<Response>;
          };
        };
        const pendingWaits: Promise<unknown>[] = [];
        const ctx = { waitUntil: (p: Promise<unknown>) => void pendingWaits.push(p) };

        // 1. HEAD /keys & HEAD /chat -> private, no-store, Vary: Cookie, Authorization (zero inner SSR)
        for (const privPath of ['/keys', '/chat']) {
          const headRes = await workerMod.default.fetch(
            new Request(`https://wireseal.dev${privPath}`, { method: 'HEAD' }),
            {},
            ctx,
          );
          expect(headRes.status).toBe(200);
          expect(headRes.headers.get('x-wireseal-edge-cache')).toBe('HEAD-PRIVATE');
          expectPrivateNoStoreHeaders(headRes, `HEAD ${privPath}`);

          const getRes = await workerMod.default.fetch(
            new Request(`https://wireseal.dev${privPath}`, { method: 'GET' }),
            {},
            ctx,
          );
          expect(getRes.status).toBe(200);
          expectPrivateNoStoreHeaders(getRes, `GET ${privPath}`);
          expect(getRes.headers.get('x-wireseal-edge-cache')).toBeNull();
        }
        // 1b. Uppercase HEAD /KEYS & HEAD /CHAT also enforce private, no-store, no-cache, must-revalidate
        for (const upperPath of ['/KEYS', '/CHAT']) {
          const upperHead = await workerMod.default.fetch(
            new Request(`https://wireseal.dev${upperPath}`, { method: 'HEAD' }),
            {},
            ctx,
          );
          expect(upperHead.status).toBe(200);
          expect(upperHead.headers.get('x-wireseal-edge-cache')).toBe('HEAD-PRIVATE');
          expectPrivateNoStoreHeaders(upperHead, `HEAD ${upperPath}`);
        }
        // Neither /keys nor /chat was ever written to caches.default
        expect([...cacheStore.keys()].some((k) => k.includes('/keys') || k.includes('/chat'))).toBe(
          false,
        );

        // 2. Staging / .workers.dev sets X-Robots-Tag: noindex
        const stagingHead = await workerMod.default.fetch(
          new Request('https://wireseal-web-staging.arshia.workers.dev/', { method: 'HEAD' }),
          { ENVIRONMENT: 'staging' },
          ctx,
        );
        expect(stagingHead.headers.get('x-robots-tag')).toContain('noindex');

        const stagingGet = await workerMod.default.fetch(
          new Request('https://wireseal-web-staging.arshia.workers.dev/pricing', { method: 'GET' }),
          {},
          ctx,
        );
        expect(stagingGet.headers.get('x-robots-tag')).toContain('noindex');

        // A staged page skips both the response cache and SSR. A missing asset must
        // still fall back to the versioned cache, isolated by locale, ignoring tracking.
        const assetFetch = vi.fn(async () => new Response('<html>static</html>'));
        const env = { ASSETS: { fetch: assetFetch } };
        const localized = (query: string) =>
          new Request(`https://wireseal.dev/pricing${query}`, { headers: { cookie: 'wireseal-lang=fa' } });
        const beforeStatic = innerFetchCalls.length;
        const asset = await workerMod.default.fetch(localized('?utm_source=test'), env, ctx);
        expect(asset.headers.get('x-wireseal-edge-cache')).toBe('STATIC-ASSET');
        expect(await asset.text()).toContain('static');
        expect(innerFetchCalls).toHaveLength(beforeStatic);
        expect(cacheStore.size).toBe(0);

        assetFetch.mockResolvedValue(new Response(null, { status: 404 }));
        const fallback = await workerMod.default.fetch(localized('?ref=test'), env, ctx);
        expect(fallback.headers.get('x-wireseal-edge-cache')).toBe('MISS');
        await Promise.all(pendingWaits.splice(0));
        const cached = await workerMod.default.fetch(localized('?utm_campaign=test'), env, ctx);
        expect(cached.headers.get('x-wireseal-edge-cache')).toBe('HIT');
        expect(innerFetchCalls).toHaveLength(beforeStatic + 1);
        expect([...cacheStore.keys()]).toEqual([
          'https://wireseal.dev/pricing?__ws_fmt=html&__ws_lang=fa&__ws_v=v82-test',
        ]);

        // 3. Public allowlist includes /pricing, /free/*, /free-*-api, /compare/*, /guides/*
        const publicAllowlistedRoutes = [
          '/pricing',
          '/free/deepseek-api',
          '/free/gpt-6-api',
          '/free-tts-api',
          '/compare/openrouter-vs-wireseal',
          '/guides/free-claude-code-api',
        ];
        for (const pubPath of publicAllowlistedRoutes) {
          const miss = await workerMod.default.fetch(
            new Request(`https://wireseal.dev${pubPath}`, { method: 'GET' }),
            {},
            ctx,
          );
          expect(miss.status).toBe(200);
          expect(miss.headers.get('x-wireseal-edge-cache')).toBe('MISS');
          await Promise.all(pendingWaits.splice(0));

          const hit = await workerMod.default.fetch(
            new Request(`https://wireseal.dev${pubPath}`, { method: 'GET' }),
            {},
            ctx,
          );
          expect(hit.status).toBe(200);
          expect(hit.headers.get('x-wireseal-edge-cache')).toBe('HIT');
        }
      } finally {
        delete (globalThis as Record<string, unknown>).__v82InnerCalls;
      }
    });

    it('keeps root layout static-capable without force-dynamic, cookies(), headers(), or async readRuntimeEnvVar', () => {
      const layoutSrc = readFileSync(resolve(WEB_ROOT, 'src/app/layout.tsx'), 'utf8');
      expect(layoutSrc).not.toContain('force-dynamic');
      expect(layoutSrc).not.toContain('cookies(');
      expect(layoutSrc).not.toContain('headers(');
      expect(layoutSrc).not.toContain('readRuntimeEnvVar');
      expect(layoutSrc).toContain('LOCALE_INIT_SCRIPT');
      expect(layoutSrc).toContain('ClarityTracker');
      expect(layoutSrc).toContain('OG_IMAGE_URL');
    });

    it('enforces Cache-Control: private, no-store, no-cache, must-revalidate + Vary: Cookie, Authorization across all 14 private API routes', async () => {
      const unauthChecks: Array<{ readonly label: string; readonly run: () => Promise<Response> }> = [
        { label: 'HEAD /api/auth/[...all]', run: () => authHead() },
        {
          label: 'GET /api/auth/get-session',
          run: () => authGet(new Request('https://wireseal.dev/api/auth/get-session')),
        },
        { label: 'HEAD /api/keys', run: async () => keysHead() },
        {
          label: 'GET /api/keys (401)',
          run: () => keysGet(new Request('https://wireseal.dev/api/keys')),
        },
        {
          label: 'POST /api/keys (401)',
          run: () =>
            keysPost(
              new Request('https://wireseal.dev/api/keys', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ name: 'test' }),
              }),
            ),
        },
        {
          label: 'PATCH /api/keys (401)',
          run: () =>
            keysPatch(
              new Request('https://wireseal.dev/api/keys', {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ id: 'k1', action: 'rotate' }),
              }),
            ),
        },
        {
          label: 'DELETE /api/keys (401)',
          run: () =>
            keysDelete(
              new Request('https://wireseal.dev/api/keys', {
                method: 'DELETE',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ id: 'k1' }),
              }),
            ),
        },
        { label: 'HEAD /api/keys/telemetry', run: async () => keysTelemetryHead() },
        {
          label: 'GET /api/keys/telemetry (401)',
          run: () => keysTelemetryGet(new Request('https://wireseal.dev/api/keys/telemetry')),
        },
        { label: 'HEAD /api/keys/consume-reveal', run: async () => keysRevealHead() },
        {
          label: 'POST /api/keys/consume-reveal (401)',
          run: () =>
            keysRevealPost(
              new Request('https://wireseal.dev/api/keys/consume-reveal', {
                method: 'POST',
                body: JSON.stringify({ keyId: 'k1' }),
              }),
            ),
        },
        { label: 'HEAD /api/credentials', run: async () => credsHead() },
        {
          label: 'GET /api/credentials (401)',
          run: () => credsGet(new Request('https://wireseal.dev/api/credentials')),
        },
        { label: 'HEAD /api/credentials/balances', run: async () => balancesHead() },
        {
          label: 'GET /api/credentials/balances (401)',
          run: () => balancesGet(new Request('https://wireseal.dev/api/credentials/balances')),
        },
        { label: 'HEAD /api/credentials/test', run: async () => credsTestHead() },
        {
          label: 'POST /api/credentials/test (401)',
          run: () =>
            credsTestPost(
              new Request('https://wireseal.dev/api/credentials/test', {
                method: 'POST',
                body: JSON.stringify({ provider: 'openrouter' }),
              }),
            ),
        },
        { label: 'HEAD /api/account/model-quotas', run: async () => quotasHead() },
        {
          label: 'GET /api/account/model-quotas (200 anon)',
          run: () => quotasGet(new Request('https://wireseal.dev/api/account/model-quotas')),
        },
        { label: 'HEAD /api/account/identities', run: async () => identitiesHead() },
        {
          label: 'GET /api/account/identities (401)',
          run: () => identitiesGet(new Request('https://wireseal.dev/api/account/identities')),
        },
        { label: 'HEAD /api/account/link-email', run: async () => linkEmailHead() },
        {
          label: 'POST /api/account/link-email (401)',
          run: () =>
            linkEmailPost(
              new Request('https://wireseal.dev/api/account/link-email', {
                method: 'POST',
                body: JSON.stringify({ email: 'a@example.com' }),
              }),
            ),
        },
        { label: 'HEAD /api/account/link-email/verify', run: () => linkVerifyHead() },
        {
          label: 'GET /api/account/link-email/verify (303 missing token)',
          run: () =>
            linkVerifyGet(new Request('https://wireseal.dev/api/account/link-email/verify')),
        },
        { label: 'HEAD /api/account/pool-preferences', run: async () => poolPrefsHead() },
        {
          label: 'GET /api/account/pool-preferences (401)',
          run: () => poolPrefsGet(new Request('https://wireseal.dev/api/account/pool-preferences')),
        },
        { label: 'HEAD /api/account/cooldowns/clear', run: async () => cooldownClearHead() },
        {
          label: 'POST /api/account/cooldowns/clear (401)',
          run: () =>
            cooldownClearPost(
              new Request('https://wireseal.dev/api/account/cooldowns/clear', { method: 'POST' }),
            ),
        },
        { label: 'HEAD /api/combos', run: async () => combosHead() },
        {
          label: 'GET /api/combos (401)',
          run: () => combosGet(new Request('https://wireseal.dev/api/combos')),
        },
      ];

      for (const check of unauthChecks) {
        const res = await check.run();
        expectPrivateNoStoreHeaders(res, check.label);
      }

      // Also verify /api/keys validation 400 error paths under demo session
      mockHeaders.current = new Headers({
        host: 'localhost:3000',
        'x-wireseal-demo-session': '1',
      });
      const badPostRes = await keysPost(
        new Request('http://localhost:3000/api/keys', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-wireseal-demo-session': '1' },
          body: JSON.stringify({ rateLimitMax: 99_999 }),
        }),
      );
      expect(badPostRes.status).toBe(400);
      expectPrivateNoStoreHeaders(badPostRes, 'POST /api/keys validation error');

      const badPatchRes = await keysPatch(
        new Request('http://localhost:3000/api/keys', {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json', 'x-wireseal-demo-session': '1' },
          body: JSON.stringify({ id: '', action: 'invalid' }),
        }),
      );
      expect(badPatchRes.status).toBe(400);
      expectPrivateNoStoreHeaders(badPatchRes, 'PATCH /api/keys validation error');
    });

    it('uses ISR revalidate=300 on models/[...slug] and ModelLiveAvailability with timestamp, Retry, and explicit error fallback', async () => {
      const modelPageMod = await import('@/app/models/[...slug]/page');
      expect(modelPageMod.revalidate).toBe(300);

      const modelPageSrc = readFileSync(
        resolve(WEB_ROOT, 'src/app/models/[...slug]/page.tsx'),
        'utf8',
      );
      expect(modelPageSrc).not.toContain('force-dynamic');
      expect(modelPageSrc).toContain('ModelLiveAvailability');

      const offlineHtml = renderToStaticMarkup(
        React.createElement(ModelLiveAvailability, {
          modelId: 'openai/gpt-6-mini',
          kind: 'llm',
          routes: [],
          initialCheckedAt: '2026-12-25T12:34:56.000Z',
          initialAvailability: {
            modelId: 'openai/gpt-6-mini',
            kind: 'llm',
            liveAvailable: false,
            healthyRoutes: 0,
            totalRoutes: 2,
            activeProvider: null,
            liveProviders: [],
            offlineProviders: ['coarena', 'bazaarlink'],
            hasLiveZdrRoute: false,
            routes: [],
            verificationState: 'offline',
            prunedReason: 'All upstream routes offline.',
            offerAvailability: 'https://schema.org/OutOfStock',
          },
        }),
      );
      expect(offlineHtml).toContain('Pruned / Offline');
      expect(offlineHtml).toContain('0/2 routes live');
      expect(offlineHtml).toContain('Last checked 12:34:56 UTC');
      expect(offlineHtml).toContain('Retry');

      const { status } = getServerMessages('en');
      expect(status.liveUnavailable).toBe('Live status unavailable');
      expect(status.liveFeedError).toContain('No current route data');
    });
  });

  describe('R3: Unified Live Availability, /free/gpt-6-api Offline Guard, Provider Snippets, Quotas & CoArena', () => {
    it('evaluates both LLMs and all 51 MEDIA_MODELS in live-availability.ts with OutOfStock when offline', () => {
      expect(MEDIA_MODELS).toHaveLength(51);

      const sampleLlm = ALL_MODELS[0]!;
      const llmOfflineSet = new Set<UpstreamProviderId>(sampleLlm.routes.map((r) => r.provider));
      const llmOffline = evaluateLlmModelAvailability(sampleLlm, {
        offlineProviders: llmOfflineSet,
      });
      expect(llmOffline.liveAvailable).toBe(false);
      expect(llmOffline.healthyRoutes).toBe(0);
      expect(llmOffline.offerAvailability).toBe('https://schema.org/OutOfStock');

      const sampleMedia = MEDIA_MODELS[0]!;
      const mediaOfflineSet = new Set<UpstreamProviderId>(
        sampleMedia.routes.map((r) => r.provider),
      );
      const mediaOffline = evaluateMediaModelAvailability(sampleMedia, {
        offlineProviders: mediaOfflineSet,
      });
      expect(mediaOffline.liveAvailable).toBe(false);
      expect(mediaOffline.offerAvailability).toBe('https://schema.org/OutOfStock');

      const countsAllLive = countLiveCatalogModels([], []);
      expect(countsAllLive.totalLlms).toBe(ALL_MODELS.length);
      expect(countsAllLive.totalMedia).toBe(MEDIA_MODELS.length);
      expect(countsAllLive.totalCatalog).toBe(ALL_MODELS.length + MEDIA_MODELS.length);
      expect(countsAllLive.liveMedia).toBe(MEDIA_MODELS.length);

      // Marking all providers offline drives both liveLlms and liveMedia to 0
      const countsAllDown = countLiveCatalogModels([], UPSTREAM_PROVIDER_IDS);
      expect(countsAllDown.liveLlms).toBe(0);
      expect(countsAllDown.liveMedia).toBe(0);
      expect(countsAllDown.liveTotal).toBe(0);
    });

    it.each([true, false])('keeps /free routes, policy badges and quickstart consistent after partial pruning (strict remaining: %s)', async strict => {
      vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(null, { status: 503 }));
      resetWiresealDirectoryCacheForTests();
      const directory = await getWiresealDirectoryData();
      const hub = MODEL_FAMILY_HUBS.find(h => h.family === 'qwen-api')!;
      const models = getFamilyModels(hub);
      const mixed = models.filter(m => m.routes.some(r => r.privacyPolicy === 'zdr') &&
        m.routes.some(r => r.privacyPolicy !== 'zdr'));
      const pruned = mixed[0]!;
      const sample = strict ? (mixed[1] ?? mixed[0]!) : models[0]!;
      const remaining = pruned.routes.find(r => r.privacyPolicy !== 'zdr')!;
      globalThis.__wiresealDirectoryCache = {
        fetchedAt: Date.now(),
        data: {
          ...directory,
          offlineProviders: [],
          models: directory.models.map(entry => {
            const routes = entry.model.routes.filter(r =>
              entry.id === pruned.id && (!strict || sample.id !== pruned.id)
                ? r.provider !== remaining.provider || r.upstreamModelId !== remaining.upstreamModelId
                : r.privacyPolicy === 'zdr' && (!strict || entry.id !== sample.id));
            return {
              ...entry, liveAvailable: true, healthState: 'healthy' as const, verificationState: 'catalog-live' as const,
              healthyRoutes: entry.model.routes.length - routes.length,
              offlineRouteKeys: routes.map(r => `${r.provider}:${r.upstreamModelId}`),
            };
          }),
        },
      };
      const page = await ModelFamilyHubPage({ params: Promise.resolve({ family: hub.family }) });
      const html = renderToStaticMarkup(page);
      if (!strict || sample.id !== pruned.id) {
        const row = html.split('<tr').find(s => s.includes(pruned.id + '</code>'))?.split('</tr>')[0] ?? '';
        expect(row.includes(`href="/providers/${remaining.provider}"`)).toBe(true);
        expect(row.includes('>ZDR</span>')).toBe(false);
        expect(row.match(/href="\/providers\//g)).toHaveLength(1);
      }
      if (strict) {
        const sampleRow = html.split('<tr').find(s => s.includes(sample.id + '</code>'))?.split('</tr>')[0] ?? '';
        expect(sampleRow.includes('Use :zdr')).toBe(true);
      } else {
        expect(html.includes('Use :redact')).toBe(false);
      }
      expect(html.includes(`href="/connect?model=${encodeURIComponent(sample.id)}"`)).toBe(true);
      const example = stripHtmlTags(html.split('id="family-snippets-heading"')[1]!.split('</section>')[0]!);
      expect(example.includes(sample.id + (strict ? ':zdr' : '') + ':never-stop:redact')).toBe(true);
    });

    it('labels family Markdown as configured inventory and links to live availability', () => {
      const hub = MODEL_FAMILY_HUBS[0]!;
      const md = renderRouteMarkdown(`/free/${hub.family}`).markdown;
      expect(md).toContain(`Configured ${hub.familyLabel} LLMs`);
      expect(md).toContain('/api/models');
    });

    it('renders /free/gpt-6-api honestly when routes are offline without staticFamilyModels fallback and emits OutOfStock JSON-LD', async () => {
      vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(null, { status: 503 }));
      const gpt6Hub = MODEL_FAMILY_HUBS.find((h) => h.family === 'gpt-6-api');
      expect(gpt6Hub).toBeDefined();

      resetWiresealDirectoryCacheForTests();
      const baseDirectory = await getWiresealDirectoryData();
      (globalThis as Record<string, unknown>).__wiresealDirectoryCache = {
        fetchedAt: Date.now(),
        data: {
          ...baseDirectory,
          offlineProviders: [...UPSTREAM_PROVIDER_IDS],
          models: baseDirectory.models.map((entry) => ({
            ...entry,
            liveAvailable: false,
            healthyRoutes: 0,
            healthState: 'pruned' as const,
          })),
        },
      };

      const element = await ModelFamilyHubPage({
        params: Promise.resolve({ family: 'gpt-6-api' }),
      });
      const html = renderToStaticMarkup(element);

      expect(html).toContain('Currently Offline (0/');
      expect(html.includes('id="family-snippets-heading"')).toBe(false);
      expect(html).toContain('https://schema.org/OutOfStock');
      expect(html).not.toContain('https://schema.org/InStock');
      expect(html).toContain('/free/deepseek-api');
    });

    it('builds live-eligible provider code snippets, accurate non-TTS media endpoints, and valid createWiresealClient SDK usage', () => {
      for (const providerId of UPSTREAM_PROVIDER_IDS) {
        const provider = PROVIDER_METADATA[providerId];
        const summary = getProviderModels(providerId);
        const liveStatus = evaluateProviderLiveStatus(providerId);
        const snippets = buildProviderCodeSnippets(
          provider,
          summary,
          'https://api.wireseal.dev',
          liveStatus,
        );

        expect(snippets.sdkSnippet).toContain('createWiresealClient');
        expect(snippets.curlSnippet).not.toContain('example.com/invoice.png');
        expect(snippets.sdkSnippet).not.toContain('example.com/invoice.png');
      }

      // Non-TTS media-only provider (e.g. moondream OCR) must map to /v1/ocr, not /v1/audio/speech
      const moondream = PROVIDER_METADATA.moondream;
      const moondreamSnippets = buildProviderCodeSnippets(
        moondream,
        getProviderModels('moondream'),
        'https://api.wireseal.dev',
        evaluateProviderLiveStatus('moondream'),
      );
      expect(moondreamSnippets.endpoint).toBe('/v1/ocr');
      expect(moondreamSnippets.curlSnippet).toContain('/v1/ocr');
      expect(moondreamSnippets.curlSnippet).toContain('/samples/invoice-sample.png');
      expect(moondreamSnippets.sdkSnippet).toContain('client.ocr.create');
    });

    it.each([true, false])('keeps cURL and SDK routing policies aligned during provider outages (offline: %s)', offline => {
      for (const id of UPSTREAM_PROVIDER_IDS) {
        const provider = PROVIDER_METADATA[id];
        const live = evaluateProviderLiveStatus(id, { offlineProviders: offline ? [id] : [] });
        const snippet = buildProviderCodeSnippets(provider, getProviderModels(id), 'https://gateway.test', live);
        const policy = provider.privacyPolicy === 'zdr' ? 'zdr' : 'redact';
        const expected = snippet.allOffline ? 'wireseal/never-stop' : snippet.primaryModelId;
        expect(snippet.curlSnippet.includes(`${expected}:${policy}`), id).toBe(true);
        expect(snippet.sdkSnippet.includes(`${policy}: true`), id).toBe(true);
        if (snippet.allOffline) {
          expect(snippet.primaryModelId, id).toBe('wireseal/never-stop');
          expect(snippet.curlSnippet.includes('X-Wireseal-Provider-Only'), id).toBe(false);
        } else {
          const primary = [...live.liveLlms, ...live.liveMedia].find(model => model.id === expected);
          if (!primary) {
            // Search tool providers (openalex, tavily) ground :online / MCP wireseal_web_search rather than owning model routes.
            expect(snippet.primaryModelId, id).toBe('wireseal/never-stop:online');
            continue;
          }
          const allowed = primary.routes.filter(r => policy !== 'zdr' || r.privacyPolicy === 'zdr');
          const order = JSON.parse(snippet.sdkSnippet.match(/order: (\[[^\]]+\])/)![1]!) as string[];
          expect(order[0], id).toBe(id);
          expect(order.every(p => allowed.some(r => r.provider === p)), id).toBe(true);
          expect(snippet.failoverPeers.every(p => allowed.some(r => r.provider === p)), id).toBe(true);
        }
      }
    });

    it('applies the same explicit policy on every media-only provider example, including multipart uploads', () => {
      for (const model of MEDIA_MODELS) {
        for (const route of model.routes) {
          const provider = PROVIDER_METADATA[route.provider];
          const snippet = buildProviderCodeSnippets(provider, {
            ...getProviderModels(route.provider), llms: [], media: [model],
          }, 'https://gateway.test');
          const policy = route.privacyPolicy === 'zdr' ? 'zdr' : 'redact';
          expect(snippet.curlSnippet.includes(`${model.id}:${policy}`), model.id).toBe(true);
          expect(snippet.curlSnippet.includes(`X-Wireseal-Provider-Only: ${provider.id}`), model.id).toBe(true);
          expect(snippet.sdkSnippet.includes(`${policy}: true`), model.id).toBe(true);
        }
      }
    });

    it('handles pending image jobs and sends the expected embedding and audio arguments', () => {
      const hub = MULTIMODAL_HUB_CONFIGS;
      expect(hub['free-image-api'].sdkTsCode).toContain('"job" in res');
      expect(hub['free-image-api'].pythonCode).toContain('if res.job');
      expect(hub['free-embeddings-rerank-api'].pythonCode).toContain('input_data=');
      expect(hub['free-embeddings-rerank-api'].pythonCode).not.toContain('ranked.data["results"][0]');
      expect(hub['free-stt-whisper-api'].pythonCode).toContain('content_type="audio/wav"');
      const image = MEDIA_MODELS.find(m => m.endpoint === '/v1/images/generations')!;
      const provider = image.routes[0]!.provider;
      const examples = buildProviderCodeSnippets(PROVIDER_METADATA[provider], {
        ...getProviderModels(provider), llms: [], media: [image],
      }, 'https://gateway.test');
      expect(examples.sdkSnippet).toContain('"job" in res');
    });

    it('shows fair use instead of a fixed daily quota or app credits for S3 Pro Free', () => {
      const fish = PROVIDER_METADATA['fish-audio'];
      expect(formatDailyEstimate(fish)).toBe('Fair use');
      const summary = getProviderAccessSummary(fish);
      expect(summary.complianceNote).toContain('422');
      expect(summary.complianceNote).not.toMatch(/credits|monthly|\/mo/i);
    });

    it('sets accurate Groq Free daily limits (100 req / 200_000 tok) and dynamic provider denominators in quota calculator, status & observatory', () => {
      expect(PROVIDER_METADATA.groq.estimatedDailyRequests).toBe(100);
      expect(PROVIDER_METADATA.groq.estimatedDailyTokens).toBe(200_000);
      expect(PROVIDER_METADATA.groq.freeLimits).toContain('100 RPD');
      expect(PROVIDER_METADATA.groq.freeLimits).toContain('200,000 TPD');

      const quotaCalcSrc = readFileSync(
        resolve(WEB_ROOT, 'src/components/quota-calculator.tsx'),
        'utf8',
      );
      expect(quotaCalcSrc).toContain('PROVIDER_LIST.length');
      expect(quotaCalcSrc).toContain('Per-model');
      expect(quotaCalcSrc).toContain('Shared pool');
      expect(quotaCalcSrc).toContain('baselineDailyRequests');
      const baseline = estimateDailyCapacity([PROVIDER_METADATA.groq], 1);
      const ceiling = estimateDailyCapacity([PROVIDER_METADATA.groq], 2);
      expect(ceiling.dailyRequests).toBe(baseline.dailyRequests * 2);

      const observatorySrc = readFileSync(
        resolve(WEB_ROOT, 'src/components/observatory-view.tsx'),
        'utf8',
      );
      expect(observatorySrc).toContain('observedProviders}/{totalProviders}');
      expect(observatorySrc).toContain('MIN_GLOBAL_OBSERVATORY_SAMPLES');
      expect(observatorySrc).toContain('kpiBelowThresholdTemplate');
      const enLocaleSrc = readFileSync(
        resolve(WEB_ROOT, 'src/lib/i18n/locales/en.ts'),
        'utf8',
      );
      expect(enLocaleSrc).toContain('Below threshold');

      const statusSrc = readFileSync(
        resolve(WEB_ROOT, 'src/components/status-registry.tsx'),
        'utf8',
      );
      expect(statusSrc).toContain('summary.online}/{totalLlmDenominator} LLMs');
      expect(statusSrc).toContain('catalogCounts.liveTotal}/{catalogCounts.totalCatalog}');
      expect(statusSrc).toContain('t.workspace.total');
      expect(statusSrc).toContain('t.workspace.incidents');
      expect(enLocaleSrc).toContain('Incidents · 24h');
    });

    it('surfaces CoArena non-ZDR data-licensing warning visibly before enabling/selecting CoArena', () => {
      const keysSrc = readFileSync(resolve(WEB_ROOT, 'src/components/keys-console.tsx'), 'utf8');
      expect(keysSrc).toContain('CoArenaDataLicensingNotice');
      expect(keysSrc).toContain('coarenaPreSelectWarning');
      for (const ui of [EN_KEYS_UI, ES_KEYS_UI, ZH_KEYS_UI, FA_KEYS_UI]) {
        expect(ui.coarenaPreSelectWarning.length).toBeGreaterThan(20);
      }
    });
  });

  describe('R4: Privacy & Clarity Disclosures, Real Sample Assets, Claim Hygiene & Receipt Copy', () => {
    it('discloses Microsoft Clarity, :cache, IndexedDB, Dec 25 2026 effective date, privacy@wireseal.dev & deletion steps on /privacy', () => {
      const html = renderToStaticMarkup(React.createElement(PrivacyPage));
      expect(html).toContain('December 27, 2026');
      expect(html).toContain('Microsoft Clarity');
      expect(html).toContain('/keys');
      expect(html).toContain('/chat');
      expect(html).toContain(':cache');
      expect(html).toContain('wireseal_chat_v1');
      expect(html).toContain('privacy@wireseal.dev');
      expect(html).toContain('Account Deletion');
    });

    it('describes account email and diagnostic data consistently on public mirrors', async () => {
      const privacy = renderToStaticMarkup(React.createElement(PrivacyPage));
      const markdown = renderRouteMarkdown('/privacy').markdown;
      for (const body of [privacy, markdown, await (await getLlmsTxt()).text(), await (await getLlmsFullTxt()).text()]) {
        expect([body.includes('Loops'), body.includes('Resend'), body.includes('Sentry')]).toEqual([true, true, true]);
      }
      for (const body of [privacy, markdown]) {
        expect(body).toContain('subscribed by default');
        expect(body).toContain('first name');
      }
    });

    it('excludes /keys and /chat in ClarityTracker', () => {
      const claritySrc = readFileSync(
        resolve(WEB_ROOT, 'src/components/clarity-tracker.tsx'),
        'utf8',
      );
      expect(claritySrc).toContain("pathname === '/keys'");
      expect(claritySrc).toContain("pathname.startsWith('/keys/')");
      expect(claritySrc).toContain("pathname === '/chat'");
      expect(claritySrc).toContain("pathname.startsWith('/chat/')");
      expect(claritySrc).toContain('isClarityExcludedPathname');
    });

    it('ships valid /samples/invoice-sample.png & /samples/speech-sample.wav and removes example.com placeholders', () => {
      const png = readFileSync(resolve(WEB_ROOT, 'public/samples/invoice-sample.png'));
      expect(png.byteLength).toBeGreaterThan(100);
      expect(png.subarray(0, 4)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47]));

      const wav = readFileSync(resolve(WEB_ROOT, 'public/samples/speech-sample.wav'));
      expect(wav.byteLength).toBeGreaterThan(44);
      expect(wav.subarray(0, 4).toString('ascii')).toBe('RIFF');
      expect(wav.subarray(8, 12).toString('ascii')).toBe('WAVE');

      for (const relPath of [
        'src/lib/seo-providers.ts',
        'src/app/developers/page.tsx',
        'src/app/guides/guides-catalog.ts',
        'src/app/free/modality-hub.tsx',
      ]) {
        const content = readFileSync(resolve(WEB_ROOT, relPath), 'utf8');
        expect(content, `${relPath} must not reference example.com/invoice.png`).not.toContain(
          'example.com/invoice.png',
        );
        expect(content, `${relPath} must not reference example.com/audio.mp3`).not.toContain(
          'example.com/audio.mp3',
        );
      }
    });

    it('eliminates 0% Swap, Exact original weights, and pricing forever overclaims across Wave 1 files while keeping README OSS pledge', () => {
      const noZeroSwapFiles = [
        'src/components/keys-console.tsx',
        'src/components/chat-workspace.tsx',
        'src/components/verify-ledger.tsx',
        'src/components/proof-drawer.tsx',
      ];
      for (const relPath of noZeroSwapFiles) {
        const content = readFileSync(resolve(WEB_ROOT, relPath), 'utf8');
        expect(content, `${relPath} must not claim 0% Swap`).not.toMatch(/0%\s*Swap/i);
      }

      for (const relPath of ['src/components/verify-ledger.tsx', 'src/components/proof-drawer.tsx']) {
        const content = readFileSync(resolve(WEB_ROOT, relPath), 'utf8');
        expect(content, `${relPath} must not claim Exact original weights`).not.toMatch(
          /Exact original weights/i,
        );
      }

      const noForeverPricingFiles = [
        'src/app/keys/page.tsx',
        'src/app/models/[...slug]/page.tsx',
        'src/app/compare/page.tsx',
        'src/app/compare/compare-catalog.ts',
        'src/app/guides/guides-catalog.ts',
        'src/lib/seo-guides-data.ts',
        'src/app/pricing.md/route.ts',
        'src/app/llms.txt/route.ts',
        'src/app/llms-full.txt/route.ts',
        'src/lib/markdown-pages.ts',
        'src/lib/site-search-corpus.ts',
      ];
      for (const relPath of noForeverPricingFiles) {
        const content = readFileSync(resolve(WEB_ROOT, relPath), 'utf8');
        expect(content, `${relPath} must not contain pricing forever claims`).not.toMatch(
          /\bforever\b/i,
        );
      }

      const readme = readFileSync(resolve(REPO_ROOT, 'README.md'), 'utf8');
      expect(readme).toContain('remain open source forever');
    });

    it('separates route availability, signature delivery and receipt retention in the guide', () => {
      const copy = enMessages.extras.verify;
      expect(copy.catalogAvailability).toBe('Catalog availability');
      expect(copy.signedResponse).toBe('Signed response');
      expect(copy.signedDescription).toContain('headers');
      expect(copy.signedDescription).toContain('SSE comment');
      expect(copy.savedReceipt).toBe('Saved receipt (7 days)');
      expect(copy.savedDescription).toContain('1%');
      expect(copy.savedDescription).toContain('inclusion');
      expect(enMessages.proofDrawer.noSavedBody).not.toContain('Every API response');
    });
  });

  describe('R5: Mobile Layout, Accessibility, Hub Linking, Modal i18n, SSR Fallbacks, OG & Version Alignment', () => {
    it('gives StatusRegistry a stacked <768px layout and keyboard-accessible tabIndex={0} scroll containers', () => {
      const statusSrc = readFileSync(
        resolve(WEB_ROOT, 'src/components/status-registry.tsx'),
        'utf8',
      );
      expect(statusSrc).toContain('md:hidden');
      expect(statusSrc).toContain('hidden md:block');
      expect(statusSrc).toContain('tabIndex={0}');

      const observatorySrc = readFileSync(
        resolve(WEB_ROOT, 'src/components/observatory-view.tsx'),
        'utf8',
      );
      expect(observatorySrc).toContain('tabIndex={0}');
    });

    it('renders valid <dl> markup in guides/[slug]/page.tsx with no <p> inside <dl>', async () => {
      const element = await GuideDetailPage({
        params: Promise.resolve({ slug: 'free-claude-code-api' }),
      });
      const html = renderToStaticMarkup(element);
      const dlMatch = html.match(/<dl[\s\S]*?<\/dl>/g) ?? [];
      expect(dlMatch.length).toBeGreaterThan(0);
      for (const dl of dlMatch) {
        expect(dl).not.toMatch(/<p[\s>]/);
      }
    });

    it('links all 10 /free/* family and /free-* multimodal hubs from /free-ai-api and /guides', async () => {
      expect(MODEL_FAMILY_HUBS.length + MULTIMODAL_HUB_LIST.length).toBe(10);

      const expectedHubPaths = [
        ...MODEL_FAMILY_HUBS.map((h) => `/free/${h.family}`),
        ...MULTIMODAL_HUB_LIST.map((h) => `/${h.slug}`),
      ];

      const freeAiHtml = renderToStaticMarkup(React.createElement(FreeAiApiPage));
      const guidesHtml = renderToStaticMarkup(React.createElement(GuidesIndexPage));

      for (const hubPath of expectedHubPaths) {
        expect(freeAiHtml, `/free-ai-api missing ${hubPath}`).toContain(`href="${hubPath}"`);
        expect(guidesHtml, `/guides missing ${hubPath}`).toContain(`href="${hubPath}"`);
      }
    });

    it('localizes KeyEditModal and EnvImportModal across en, es, zh, and fa', () => {
      const sampleKey: MaskedApiKeyRecord = {
        id: 'key_v82_1',
        name: 'CI Agent Key',
        start: 'wsl_live_abcdef',
        prefix: 'wsl_live_',
        enabled: true,
        createdAt: '2026-12-25T00:00:00.000Z',
        lastRequest: null,
        requestCount: 0,
        expiresAt: null,
        rateLimitMax: 60,
        rateLimitRpd: null,
        rateLimitTpd: null,
        zdrOnly: false,
        scopePreset: 'all',
        allowedModels: [],
        redactSecrets: false,
        compactContext: false,
        cacheEnabled: false,
      };

      const locales = [EN_KEYS_UI, ES_KEYS_UI, ZH_KEYS_UI, FA_KEYS_UI];
      const editTitles = new Set<string>();
      const importTitles = new Set<string>();

      for (const ui of locales) {
        const editHtml = renderToStaticMarkup(
          React.createElement(KeyEditModal, {
            apiKeyRecord: sampleKey,
            onClose: () => {},
            onUpdated: () => {},
            ui,
          }),
        );
        expect(editHtml).toContain(ui.editModalTitlePrefix);
        expect(editHtml).toContain(ui.editModalSaveBtn);
        editTitles.add(ui.editModalTitlePrefix);

        const importHtml = renderToStaticMarkup(
          React.createElement(EnvImportModal, {
            open: true,
            onClose: () => {},
            onImported: () => {},
            ui,
          }),
        );
        expect(importHtml).toContain(ui.envImportTitle);
        expect(importHtml).toContain(ui.envImportCancelBtn);
        importTitles.add(ui.envImportTitle);
      }

      expect(editTitles.size).toBe(4);
      expect(importTitles.size).toBe(4);
    });

    it('replaces bare Loading... Suspense fallbacks in /verify, /chat, and /connect with meaningful SSR shells', () => {
      for (const relPath of [
        'src/app/verify/page.tsx',
        'src/app/chat/page.tsx',
        'src/app/connect/page.tsx',
      ]) {
        const src = readFileSync(resolve(WEB_ROOT, relPath), 'utf8');
        expect(src, `${relPath} must not have bare Loading... fallback`).not.toContain(
          'Loading...',
        );
        expect(src).toMatch(/fallback=\{\s*<(Verify|Chat|Connect)Skeleton\b/);
      }
    });

    it('aligns README wireseal-verify version, llms-full.txt 5.5.0, and OG_IMAGE_URL /og-image.png?v=53', async () => {
      const verifyCliPkg = JSON.parse(
        readFileSync(resolve(REPO_ROOT, 'packages/verify-cli/package.json'), 'utf8'),
      ) as { version: string };
      const readme = readFileSync(resolve(REPO_ROOT, 'README.md'), 'utf8');
      const verifyRow = readme
        .split('\n')
        .find((line) => line.includes('[`wireseal-verify`](packages/verify-cli)'));
      const cliRow = readme
        .split('\n')
        .find((line) => line.includes('[`@wireseal/cli`](packages/cli)'));
      expect(verifyRow).toBeDefined();
      expect(cliRow).toBeDefined();
      expect(verifyRow).toContain(`\`${verifyCliPkg.version}\``);
      expect(cliRow).toContain(`\`${verifyCliPkg.version}\``);

      const llmsFullRes = await getLlmsFullTxt();
      expect(llmsFullRes.status).toBe(200);
      const llmsFull = await llmsFullRes.text();
      expect(llmsFull).toContain('v5.5.0');

      expect(OG_IMAGE_URL).toBe('/og-image.png?v=53');

      const ogPng = readFileSync(resolve(WEB_ROOT, 'public/og-image.png'));
      expect(ogPng.byteLength).toBeGreaterThan(1000);
      expect(ogPng.subarray(0, 4)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    });

    it('enforces Persian (fa) RTL metadata, scoped globals.css LTR overrides, and LandingLusionFlow CPU pause guards', () => {
      expect(LOCALE_META.fa.dir).toBe('rtl');
      expect(isRtlLocale('fa')).toBe(true);
      expect(getLocaleDirection('fa')).toBe('rtl');
      for (const ltrLocale of ['en', 'es', 'zh'] as const) {
        expect(LOCALE_META[ltrLocale].dir).toBe('ltr');
        expect(isRtlLocale(ltrLocale)).toBe(false);
        expect(getLocaleDirection(ltrLocale)).toBe('ltr');
      }

      const css = readFileSync(resolve(WEB_ROOT, 'src/app/globals.css'), 'utf8');
      expect(css).toContain('html[lang="fa"] body .font-mono:not([dir="ltr"]):not(body [dir="ltr"] *)');
      // Only explicit [dir="ltr"] inputs/textareas force text-align: left; no blanket fa text-align: left
      const leftMatches = css.match(/text-align:\s*left/g) ?? [];
      expect(leftMatches.length).toBeLessThanOrEqual(1);
      if (leftMatches.length === 1) {
        expect(css).toContain('html[lang="fa"] :is(input, textarea)[dir="ltr"]');
      }

      const landingSrc = readFileSync(
        resolve(WEB_ROOT, 'src/components/landing-lusion-flow.tsx'),
        'utf8',
      );
      expect(landingSrc).toContain('IntersectionObserver');
      expect(landingSrc).toContain('visibilitychange');
      expect(landingSrc).toContain('prefers-reduced-motion: reduce');
    });
  });

  describe('Wave 2 (M2 & M6): R2 ZDR/Models/Connect + R4 Proposals 5a/5b', () => {
    it('evaluates modelMatchesSingleRouteFilters strictly on a single live route (never split across two routes)', () => {
      const splitRoutes = [
        {
          provider: 'aihorde' as const,
          upstreamModelId: 'model-a',
          privacyPolicy: 'upstream-trains' as const,
          priority: 1,
        },
        {
          provider: 'nvidia-nim' as const,
          upstreamModelId: 'model-b',
          privacyPolicy: 'zdr' as const,
          priority: 2,
        },
      ];

      // Zero-signup is on route A (non-ZDR), ZDR is on route B (api-key) -> BOTH active MUST be false!
      expect(
        modelMatchesSingleRouteFilters(splitRoutes, {
          accessFilter: 'no-signup',
          zdrOnly: true,
          requireLiveRoute: true,
        }),
      ).toBe(false);

      // Individually they match
      expect(
        modelMatchesSingleRouteFilters(splitRoutes, {
          accessFilter: 'no-signup',
          zdrOnly: false,
          requireLiveRoute: true,
        }),
      ).toBe(true);
      expect(
        modelMatchesSingleRouteFilters(splitRoutes, {
          accessFilter: 'api-key',
          zdrOnly: true,
          requireLiveRoute: true,
        }),
      ).toBe(true);

      // Offline ZDR provider causes api-key + zdrOnly + requireLiveRoute to return false
      expect(
        modelMatchesSingleRouteFilters(splitRoutes, {
          accessFilter: 'api-key',
          zdrOnly: true,
          requireLiveRoute: true,
          offlineProviders: ['nvidia-nim'],
        }),
      ).toBe(false);

      // Single route satisfying both zero-signup and zdr returns true ONLY when live
      const unifiedRoutes = [
        {
          provider: 'kilo-gateway' as const,
          upstreamModelId: 'kilo-zdr-model',
          privacyPolicy: 'zdr' as const,
          priority: 1,
        },
      ];
      expect(
        modelMatchesSingleRouteFilters(unifiedRoutes, {
          accessFilter: 'no-signup',
          zdrOnly: true,
          requireLiveRoute: true,
        }),
      ).toBe(true);
      expect(
        modelMatchesSingleRouteFilters(unifiedRoutes, {
          accessFilter: 'no-signup',
          zdrOnly: true,
          requireLiveRoute: true,
          offlineProviders: ['kilo-gateway'],
        }),
      ).toBe(false);
    });

    it('persists ZDR in AppProviders and enforces GetKeyModal ZDR badges, :zdr/.env/422 blocking, :online conflict, and 4-locale copy', () => {
      const providersSrc = readFileSync(
        resolve(WEB_ROOT, 'src/components/app-providers.tsx'),
        'utf8',
      );
      const routingPrefsSrc = readFileSync(
        resolve(WEB_ROOT, 'src/lib/routing-prefs.ts'),
        'utf8',
      );
      expect(providersSrc).toContain('readRoutingPrefs');
      expect(providersSrc).toContain('writeRoutingPrefs');
      expect(routingPrefsSrc).toContain("LEGACY_ZDR_STORAGE_KEY = 'wireseal:zdr-only'");
      expect(routingPrefsSrc).toContain("params.get('zdr')");
      expect(routingPrefsSrc).toContain('storage.setItem(ROUTING_PREFS_STORAGE_KEY');

      const modalSrc = readFileSync(resolve(WEB_ROOT, 'src/components/get-key-modal.tsx'), 'utf8');
      expect(modalSrc).toContain('zdrBlockedOnModel');
      expect(modalSrc).toContain('WIRESEAL_ZDR_ONLY=');
      expect(modalSrc).toContain('WIRESEAL_MODEL=${effectiveModelId}');
      expect(modalSrc).toContain('data-modal-zdr-toggle="true"');
      expect(modalSrc).toContain('effectiveModelId');

      const titles = new Set<string>();
      for (const loc of ['en', 'es', 'zh', 'fa'] as const) {
        const { getKeyModal: copy, common } = getServerMessages(loc);
        expect(copy.zdrUnavailableTitle.length).toBeGreaterThan(5);
        expect(common.zdrOnly.length).toBeGreaterThan(3);
        titles.add(copy.createKeyBtn);
      }
      expect(titles.size).toBe(4);
    });

    it('verifies BeamSplitModels singular grammar, ZDR empty state, URL sync, hidden offline banner, and :zdr snippets without never-stop', () => {
      expect(enMessages.extras.modelsUi.modelSingular).toBe('Model');
      expect(enMessages.extras.modelsUi.modelPlural).toBe('Models');

      const zdrSnippet = buildUniversalSnippet(
        'deepseek/deepseek-v4.1-flash-1214',
        'curl',
        'https://api.wireseal.dev/v1',
        'wsl_live_test',
        [],
        true,
      );
      expect(zdrSnippet).toContain('deepseek/deepseek-v4.1-flash-1214:zdr');
      expect(zdrSnippet).toContain('X-Wireseal-Zdr-Only: true');
      expect(zdrSnippet).not.toContain(':never-stop');

      const beamSrc = readFileSync(
        resolve(WEB_ROOT, 'src/components/beam-split-models.tsx'),
        'utf8',
      );
      expect(beamSrc).toContain('heroModelCount === 1 ? ui.modelSingular : ui.modelPlural');
      expect(beamSrc).toContain('data-no-signup-zdr-empty="true"');
      expect(beamSrc).toContain('data-hidden-offline-banner="true"');
      expect(beamSrc).toContain("url.searchParams.set('zdr', '1')");
      expect(beamSrc).toContain("url.searchParams.set('access'");
      expect(beamSrc).toContain("url.searchParams.set('ready'");
      expect(beamSrc).toContain("url.searchParams.set('tab'");
      expect(beamSrc).toContain("url.searchParams.set('q'");
    });

    it('verifies ConnectGuide supports all 48 non-chat MEDIA_MODELS endpoints, offline stop, SDK-before-MCP order, and failover clarity', () => {
      const expectedMediaEndpoints = new Set([
        '/v1/decisions',
        '/v1/images/generations',
        '/v1/audio/speech',
        '/v1/audio/transcriptions',
        '/v1/embeddings',
        '/v1/rerank',
        '/v1/ocr',
        '/v1/3d/generations',
        '/v1/videos/generations',
      ]);

      expect(MEDIA_MODELS).toHaveLength(51);
      for (const media of MEDIA_MODELS) {
        expect(expectedMediaEndpoints.has(media.endpoint), media.id).toBe(true);
        const curlSnippet = buildMediaSnippet(
          media,
          'curl',
          'https://api.wireseal.dev/v1',
          'wsl_live_test',
          true,
        );
        expect(curlSnippet, media.id).toContain(media.endpoint);
        expect(curlSnippet, media.id).toContain(`${media.id}:zdr`);
      }

      const connectSrc = readFileSync(
        resolve(WEB_ROOT, 'src/components/connect-guide.tsx'),
        'utf8',
      );
      for (const ep of expectedMediaEndpoints) {
        expect(connectSrc).toContain(`case '${ep}':`);
      }
      expect(connectSrc).toContain('data-connect-offline-warning="true"');
      expect(connectSrc).toContain('offlineAlternatives');
      expect(connectSrc).toContain('data-failover-clarity="true"');
      expect(connectSrc).toContain('wireseal/never-stop');
      expect(connectSrc).toContain('wireseal/combo/');
      expect(connectSrc).toContain('HTTP 422 (zdr_online_conflict)');
      // Direct SDK/Python/cURL section appears BEFORE McpConnectShowcase
      const directIdx = connectSrc.indexOf('directSectionTitle');
      const mcpIdx = connectSrc.indexOf('<McpConnectShowcase');
      expect(directIdx).toBeGreaterThan(-1);
      expect(mcpIdx).toBeGreaterThan(directIdx);
    });

    it('renders clean /pricing HTML page, includes /pricing in sitemap.ts, and keeps LandingLusionFlow & /models free of duplicate clutter', async () => {
      const pricingHtml = renderToStaticMarkup(React.createElement(PricingPage));
      expect(pricingHtml).toContain('$0.00');
      expect(pricingHtml).toContain('0% BYOK markup');
      expect(pricingHtml).toContain('href="/pricing.md"');
      expect(pricingHtml).not.toMatch(/\bforever\b/i);

      const entries = await sitemap();
      expect(entries.some((e) => e.url.endsWith('/pricing'))).toBe(true);

      expect(enMessages.landing.ch1Line1).toBe('One key for');
      expect(enMessages.landing.ch3Line2).toBe('One endpoint');

      const landingSrc = readFileSync(
        resolve(WEB_ROOT, 'src/components/landing-lusion-flow.tsx'),
        'utf8',
      );
      expect(landingSrc).not.toContain('data-hero-429-demo="true"');
      expect(landingSrc).toContain('data-footer-x="true"');
      expect(landingSrc).toContain('lusion-star-pill');
      expect(landingSrc).not.toContain('gpt-6.2-sol');
      expect(landingSrc).not.toMatch(/Exact original weights/i);
      expect(landingSrc).not.toMatch(/0%\s*Swap/i);
      expect(landingSrc).not.toMatch(/\bforever\b/i);

      const modelsSrc = readFileSync(
        resolve(WEB_ROOT, 'src/components/beam-split-models.tsx'),
        'utf8',
      );
      expect(modelsSrc).not.toContain('data-trending-strip="true"');
    });
  });

  describe('Gate 1 & Gate 2 Permanent Regression Guards', () => {
    it('serves 200 text/markdown for /pricing from markdown-pages.ts (matching sitemap.ts)', () => {
      const result = renderRouteMarkdown('/pricing');
      expect(result.status).toBe(200);
      expect(result.markdown).toContain('$0.00');
      expect(result.markdown).toContain('0% BYOK Markup');
      expect(result.markdown).not.toMatch(/\bforever\b/i);
    });

    it('handles ?sample=1 in VerifyLedger with ILLUSTRATIVE_SAMPLE_RECEIPT and data-receipt-sample="true"', () => {
      const verifySrc = readFileSync(
        resolve(WEB_ROOT, 'src/components/verify-ledger.tsx'),
        'utf8',
      );
      expect(verifySrc).toContain('ILLUSTRATIVE_SAMPLE_RECEIPT');
      expect(verifySrc).toContain("sampleParam === '1'");
      expect(verifySrc).toContain("data-receipt-sample={lookupState.status === 'sample' ? 'true' : undefined}");
      expect(verifySrc).toContain('fallbackToSample');
    });

    it('produces valid JSON.parse()-able cURL -d payloads across all active LLM-capable providers and drops X-Wireseal-Provider-Only when allOffline is true', () => {
      const llmProviders = UPSTREAM_PROVIDER_IDS.filter(
        (id) => !PROVIDER_METADATA[id].suspendedReason && getProviderModels(id).llms.length > 0,
      );
      expect(llmProviders.length).toBeGreaterThanOrEqual(35);

      for (const providerId of llmProviders) {
        const provider = PROVIDER_METADATA[providerId];
        const summary = getProviderModels(providerId);
        const liveStatus = evaluateProviderLiveStatus(providerId);
        const snippets = buildProviderCodeSnippets(
          provider,
          summary,
          'https://api.wireseal.dev',
          liveStatus,
        );
        const dMatch = snippets.curlSnippet.match(/-d '([\s\S]*?)'$/m);
        expect(dMatch, `${providerId} missing -d JSON`).not.toBeNull();
        expect(dMatch![1]).toContain('"content":');
        expect(() => JSON.parse(dMatch![1]!)).not.toThrow();
      }

      for (const providerId of [
        'groq',
        'openrouter',
        'nvidia-nim',
        'moondream',
        'elevenlabs',
      ] as const) {
        const provider = PROVIDER_METADATA[providerId];
        const summary = getProviderModels(providerId);
        const offlineStatus = evaluateProviderLiveStatus(providerId, {
          offlineProviders: UPSTREAM_PROVIDER_IDS,
        });
        const snippets = buildProviderCodeSnippets(
          provider,
          summary,
          'https://api.wireseal.dev',
          offlineStatus,
        );
        expect(snippets.allOffline).toBe(true);
        expect(snippets.curlSnippet, `${providerId} offline must drop X-Wireseal-Provider-Only`).not.toContain(
          'X-Wireseal-Provider-Only',
        );
        if (providerId !== 'elevenlabs') {
          expect(snippets.curlSnippet, `${providerId} offline must route via wireseal/never-stop`).toContain(
            'wireseal/never-stop',
          );
        }
      }
    });

    it('uses real /samples/* assets and useWireseal().zdrOnly in model-detail-snippets.tsx', () => {
      const snippetsSrc = readFileSync(
        resolve(WEB_ROOT, 'src/components/model-detail-snippets.tsx'),
        'utf8',
      );
      expect(snippetsSrc).toContain('/samples/invoice-sample.png');
      expect(snippetsSrc).toContain('speech-sample.wav');
      expect(snippetsSrc).not.toContain('example.com/invoice.png');
      expect(snippetsSrc).not.toContain('example.com/audio.mp3');
      expect(snippetsSrc).toContain('useWireseal()');
      expect(snippetsSrc).toContain('zdrOnly');
    });

    it('keeps README.md free of pricing forever claims outside the OSS pledge and aligns llms.txt & layout.tsx at 5.5.0', async () => {
      const readme = readFileSync(resolve(REPO_ROOT, 'README.md'), 'utf8');
      const foreverLines = readme
        .split(/\r?\n/)
        .filter((line) => /\bforever\b/i.test(line));
      expect(foreverLines.length).toBeGreaterThan(0);
      for (const line of foreverLines) {
        expect(line).toContain('open source forever');
      }

      const llmsText = await (await getLlmsTxt()).text();
      expect(llmsText).toContain('5.5.0');

      const layoutSrc = readFileSync(resolve(WEB_ROOT, 'src/app/layout.tsx'), 'utf8');
      expect(layoutSrc).toContain("version: '5.5.0'");
      expect(layoutSrc).toContain("softwareVersion: '5.5.0'");
      expect(layoutSrc).not.toContain("version: '5.0.0'");
      expect(layoutSrc).not.toContain("softwareVersion: '5.0.0'");
    });

    it('tucks older/superseded/tiny models behind Show More and ranks Trending models first', () => {
      // Every legacy/superseded/tiny LLM variant is inside SECONDARY_MODEL_IDS
      for (const secondaryId of [
        'google/gemini-3.6-flash',
        'google/gemini-3.5-flash-lite',
        'google/gemma-4-31b-it:free',
        'google/gemma-4-26b-a4b-it:free',
        'google/gemma-4-e4b',
        'deepseek/deepseek-v4.1-flash-1017',
        'qwen/qwen3.5-2b',
        'qwen/qwen3.8-27b',
        'qwen/qwen3.8-flash-next',
        'nvidia/nemotron-3.5-lightning:free',
        'nvidia/nemotron-3.5-bolt-e4b',
        'openai/gpt-6-luna',
        'z-ai/glm-4.7-flash',
        'z-ai/glm-4.6v-flash',
      ]) {
        expect(SECONDARY_MODEL_IDS.has(secondaryId), `${secondaryId} must be tucked in Show More`).toBe(
          true,
        );
      }

      // Flagship/current Google, DeepSeek, Qwen models remain visible primary rows
      for (const primaryId of [
        'google/gemini-helium',
        'google/gemini-4-hydrogen',
        'google/gemini-3.8-flash',
        'deepseek/deepseek-v4.1-flash-1214',
        'deepseek/deepseek-v4-pro',
        'qwen/qwen4-35b-a3b',
        'qwen/qwen3.5-397b-a17b',
        'z-ai/glm-5.3:free',
      ]) {
        expect(SECONDARY_MODEL_IDS.has(primaryId), `${primaryId} must stay primary`).toBe(false);
      }

      // Trending tab & ranked order are wired cleanly
      expect(VALID_TAB_PARAMS.has('trending')).toBe(true);
      expect(LLM_CATEGORIES.some((c) => c.id === 'trending')).toBe(true);
      expect(TRENDING_MODEL_ORDER.length).toBeGreaterThanOrEqual(10);
      expect(isTrendingModelId('google/gemini-helium')).toBe(true);
      expect(getTrendingRank('google/gemini-helium')).toBeLessThan(
        getTrendingRank('deepseek/deepseek-v4-pro'),
      );

      // Within-brand grouping puts trending primary models before older/secondary models
      const entries = ALL_MODELS.map((model) => ({
        model,
        liveAvailable: true,
        latestReceipt: null,
        avgLatencyMs: null,
        uptime24h: null,
        sampleCount24h: 0,
      })) as unknown as Parameters<typeof groupModelsByBrand>[0];
      const groups = groupModelsByBrand(entries);
      const googleGroup = groups.find((g) => g.brandKey === 'google');
      expect(googleGroup?.models[0]?.model.id).toBe('google/gemini-helium');
      expect(googleGroup?.models[1]?.model.id).toBe('google/gemini-4-hydrogen');
      const deepseekGroup = groups.find((g) => g.brandKey === 'deepseek');
      expect(deepseekGroup?.models[0]?.model.id).toBe('deepseek/deepseek-v4.1-flash-1214');
      expect(deepseekGroup?.models.at(-1)?.model.id).toBe('deepseek/deepseek-v4.1-flash-1017');
      const qwenGroup = groups.find((g) => g.brandKey === 'qwen');
      expect(qwenGroup?.models[0]?.model.id).toBe('qwen/qwen4-35b-a3b');

      // Official Arena brand ordering: all Arena-ranked labs strictly precede unranked labs,
      // sorted strictly by each lab's best official Arena compositeElo descending.
      const bestArenaElo = (g: (typeof groups)[number]) => {
        const elos = g.models
          .filter((e) => e.model.benchmark?.status === 'ranked' && e.model.benchmark.compositeElo !== null)
          .map((e) => e.model.benchmark!.compositeElo!);
        return elos.length > 0 ? Math.max(...elos) : null;
      };
      let seenUnrankedBrand = false;
      let prevElo = Infinity;
      for (const g of groups) {
        const elo = bestArenaElo(g);
        if (elo === null) {
          seenUnrankedBrand = true;
        } else {
          expect(seenUnrankedBrand, `${g.brandKey} (ranked) must precede unranked labs`).toBe(false);
          expect(elo).toBeLessThanOrEqual(prevElo);
          prevElo = elo;
        }
      }

      // Verify official Arena top-15 brand hierarchy: Google #1, DeepSeek #2, Z.ai #3 ... Thinking Machines #12, OpenAI #13
      expect(groups.slice(0, 15).map((g) => g.brandKey)).toEqual([
        'google',
        'deepseek',
        'z-ai',
        'moonshotai',
        'qwen',
        'xiaomi',
        'tencent',
        'minimax',
        'stepfun-ai',
        'nvidia',
        'reflection',
        'thinkingmachines',
        'openai',
        'mistralai',
        'meta',
      ]);

      // Dynamic reactivity: if OpenAI receives a higher Arena compositeElo, it rises to #1 automatically
      const boosted = entries.map((e) =>
        e.model.id === 'openai/gpt-6-luna' && e.model.benchmark
          ? {
              ...e,
              model: {
                ...e.model,
                benchmark: { ...e.model.benchmark, status: 'ranked' as const, compositeElo: 1650 },
              },
            }
          : e,
      );
      expect(groupModelsByBrand(boosted)[0]?.brandKey).toBe('openai');

      // Media brands rank dynamically by active model rank + flagship/route depth (no hardcoded openai pin)
      const imageGroups = groupMediaByBrand(MEDIA_MODELS.filter((m) => m.tabGroup === 'image'));
      expect(imageGroups[0]?.brandKey).toBe('bfl');

      // Older/fast media variants are tucked behind per-brand Show More
      for (const secondaryMediaId of [
        'cloudflare/clef',
        'cloudflare/clef-flash',
        'google/gemini-decision-1',
        'google/gemini-3.8-flash-lite-tts',
        'cohere/embed-v5.0-fast',
        'nvidia/nemotron-3.5-embed-1b:free',
      ]) {
        expect(SECONDARY_MEDIA_MODEL_IDS.has(secondaryMediaId)).toBe(true);
      }
    });
  });
});
