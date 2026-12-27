// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ALL_MODELS,
  COMBO_MODEL_PREFIX,
  ZERO_SIGNUP_CLOUD_PROVIDER_SET,
  type UserRoutingPreset,
  type WiresealModel,
} from '@wireseal/shared/models';
import { MEDIA_MODELS } from '@wireseal/shared/media-models';
import { GET as getOpenApi } from '@/app/openapi.json/route';
import { computeModelsAccountAccess } from '@/components/beam-split-models';
import {
  computeChatPickerQuotaMaps,
  filterChatPickerByScope,
  resolveComboCandidateModels,
  SHOW_LOCKED_SENTINEL,
  type VirtualRouterOption,
} from '@/components/chat-workspace';
import { formatMessage, SUPPORTED_LOCALES } from '../i18n';
import { getServerMessages } from '../i18n/server';
import {
  computeModelQuotaStatus,
  createEmptyAccountQuotaSnapshot,
  filterUsableModels,
  isModelUsableForAccount,
  isQuotaStatusUsable,
  isVirtualRouterUsableForAccount,
  type AccountQuotaSnapshot,
} from '../model-quota';

describe('V8.0 Usable-Only /chat Model Picker Default, /models Ready Now Filter & OpenAPI Docs', () => {
  const nowMs = 1_800_000_000_000;

  describe('1. Pure Account Usability Helpers (isModelUsableForAccount & filterUsableModels)', () => {
    it('1) Signed-out user: Free Cloud models are usable while Google AI / Groq / OpenRouter-only models are excluded', () => {
      const signedOutSnap = createEmptyAccountQuotaSnapshot(nowMs);
      const usableLlms = filterUsableModels(ALL_MODELS, signedOutSnap, { nowMs });

      expect(usableLlms.length).toBeGreaterThan(0);
      expect(usableLlms.length).toBeLessThan(ALL_MODELS.length);

      // Every usable model for a signed-out visitor MUST have at least 1 default-on Zero-Signup Cloud route
      for (const model of usableLlms) {
        expect(
          model.routes.some((r) => ZERO_SIGNUP_CLOUD_PROVIDER_SET.has(r.provider)),
          `Expected ${model.id} to have a Free Cloud route`,
        ).toBe(true);
      }

      // Every model without a Free Cloud route (e.g. Google AI Studio / Groq / OpenRouter / NVIDIA NIM only) MUST be excluded
      const nonCloudModels = ALL_MODELS.filter(
        (m) => !m.routes.some((r) => ZERO_SIGNUP_CLOUD_PROVIDER_SET.has(r.provider)),
      );
      expect(nonCloudModels.length).toBeGreaterThan(0);
      for (const lockedModel of nonCloudModels) {
        expect(isModelUsableForAccount(lockedModel, signedOutSnap, { nowMs })).toBe(false);
      }

      // Virtual routers with Free Cloud candidate coverage are usable when signed out
      expect(
        isVirtualRouterUsableForAccount('wireseal/never-stop', ALL_MODELS, signedOutSnap, {
          nowMs,
        }),
      ).toBe(true);

      // Also works across Multimodal & Decision models
      const usableMedia = filterUsableModels(MEDIA_MODELS, signedOutSnap, { nowMs });
      for (const media of usableMedia) {
        expect(media.routes.some((r) => ZERO_SIGNUP_CLOUD_PROVIDER_SET.has(r.provider))).toBe(true);
      }
    });

    it('2) Signed-in user who connects Google AI Studio: Gemini models immediately enter Usable', () => {
      const signedOutSnap = createEmptyAccountQuotaSnapshot(nowMs);
      const geminiOnlyModels = ALL_MODELS.filter(
        (m) =>
          m.routes.some((r) => r.provider === 'google-ai-studio') &&
          !m.routes.some((r) => ZERO_SIGNUP_CLOUD_PROVIDER_SET.has(r.provider)),
      );
      expect(geminiOnlyModels.length).toBeGreaterThan(0);

      for (const gemini of geminiOnlyModels) {
        expect(isModelUsableForAccount(gemini, signedOutSnap, { nowMs })).toBe(false);
      }

      const googleConnectedSnap: AccountQuotaSnapshot = {
        ...signedOutSnap,
        signedIn: true,
        credentialCounts: { 'google-ai-studio': 1 },
        credentialModes: { 'google-ai-studio': 'byok' },
      };

      const usableAfterConnect = filterUsableModels(ALL_MODELS, googleConnectedSnap, { nowMs });
      for (const gemini of geminiOnlyModels) {
        expect(isModelUsableForAccount(gemini, googleConnectedSnap, { nowMs })).toBe(true);
        expect(usableAfterConnect.some((m) => m.id === gemini.id)).toBe(true);
      }
    });

    it('3) Signed-in user who opts out of kilo-gateway: Kilo-only models are excluded from Usable', () => {
      const kiloExclusiveModel: Pick<WiresealModel, 'id' | 'resetSchedule' | 'routes'> =
        ALL_MODELS.find(
          (m) =>
            m.routes.some((r) => r.provider === 'kilo-gateway') &&
            !m.routes.some((r) => r.provider === 'aihorde' || r.provider === 'blockrun'),
        ) ?? {
          id: 'test/kilo-exclusive',
          resetSchedule: 'Rolling 24h',
          routes: [
            {
              provider: 'kilo-gateway',
              upstreamModelId: 'kilo/free-model',
              zeroKyc: true,
              requiresUserCredential: true,
              supportsLogprobs: false,
              probeTrack: 'track-b-behavioral',
              privacyPolicy: 'upstream-trains',
              priority: 1,
            },
            {
              provider: 'openrouter',
              upstreamModelId: 'test/kilo-exclusive:free',
              zeroKyc: true,
              requiresUserCredential: true,
              supportsLogprobs: false,
              probeTrack: 'track-b-behavioral',
              privacyPolicy: 'zdr',
              priority: 2,
            },
          ],
        };

      // Default signed-in snapshot (no opt-outs): Kilo Free Cloud route makes it usable
      const defaultSignedInSnap: AccountQuotaSnapshot = {
        ...createEmptyAccountQuotaSnapshot(nowMs),
        signedIn: true,
      };
      expect(isModelUsableForAccount(kiloExclusiveModel, defaultSignedInSnap, { nowMs })).toBe(
        true,
      );

      // Opting out of kilo-gateway without connecting alternative providers excludes it from Usable
      const kiloOptOutSnap: AccountQuotaSnapshot = {
        ...defaultSignedInSnap,
        disabledZeroSignupProviders: ['kilo-gateway'],
      };
      expect(isModelUsableForAccount(kiloExclusiveModel, kiloOptOutSnap, { nowMs })).toBe(false);
      expect(filterUsableModels([kiloExclusiveModel], kiloOptOutSnap, { nowMs })).toHaveLength(0);
    });

    it('4) :zdr ON: non-ZDR Free Cloud models are excluded from Usable while ZDR-connected providers stay in Usable', () => {
      const signedOutSnap = createEmptyAccountQuotaSnapshot(nowMs);

      // Signed-out Free Cloud pools (aihorde, blockrun, kilo-gateway) are all non-ZDR -> 0 usable models under :zdr
      expect(filterUsableModels(ALL_MODELS, signedOutSnap, { zdrOnly: true, nowMs })).toHaveLength(
        0,
      );
      expect(
        filterUsableModels(ALL_MODELS, signedOutSnap, { zdrStrict: true, nowMs }),
      ).toHaveLength(0);
      expect(
        isVirtualRouterUsableForAccount('wireseal/never-stop', ALL_MODELS, signedOutSnap, {
          zdrStrict: true,
          nowMs,
        }),
      ).toBe(false);

      // Connect strict ZDR providers (Cloudflare Workers AI + Munito) while non-ZDR Google AI Studio is also connected
      const zdrConnectedSnap: AccountQuotaSnapshot = {
        ...signedOutSnap,
        signedIn: true,
        credentialCounts: {
          'cloudflare-workers-ai': 1,
          munito: 1,
          'google-ai-studio': 1,
        },
        credentialModes: {
          'cloudflare-workers-ai': 'oauth',
          munito: 'byok',
          'google-ai-studio': 'byok',
        },
      };

      const usableZdrModels = filterUsableModels(ALL_MODELS, zdrConnectedSnap, {
        zdrOnly: true,
        nowMs,
      });
      expect(usableZdrModels.length).toBeGreaterThan(0);

      for (const model of usableZdrModels) {
        expect(
          model.routes.some(
            (r) =>
              r.privacyPolicy === 'zdr' &&
              (r.provider === 'cloudflare-workers-ai' || r.provider === 'munito'),
          ),
          `Expected ${model.id} to have an active connected ZDR route`,
        ).toBe(true);
      }

      // A model whose ONLY connected route is non-ZDR (e.g. google-ai-studio free tier without openrouter/groq ZDR route) stays excluded under :zdr
      const nonZdrOnlyConnectedModel: Pick<WiresealModel, 'id' | 'resetSchedule' | 'routes'> = {
        id: 'google/non-zdr-only-test',
        resetSchedule: 'Midnight PT',
        routes: [
          {
            provider: 'google-ai-studio',
            upstreamModelId: 'gemini-test',
            zeroKyc: false,
            requiresUserCredential: true,
            supportsLogprobs: false,
            probeTrack: 'track-b-behavioral',
            privacyPolicy: 'upstream-trains',
            priority: 1,
          },
        ],
      };
      expect(
        isModelUsableForAccount(nonZdrOnlyConnectedModel, zdrConnectedSnap, {
          zdrOnly: false,
          nowMs,
        }),
      ).toBe(true);
      expect(
        isModelUsableForAccount(nonZdrOnlyConnectedModel, zdrConnectedSnap, {
          zdrOnly: true,
          nowMs,
        }),
      ).toBe(false);
    });

    it('5) Multi-key, short 429 cooldown, low quota, and daily exhausted on a connected provider stay in Usable (while offline/needs-setup are excluded)', () => {
      const groqModel: Pick<WiresealModel, 'id' | 'resetSchedule' | 'routes'> = {
        id: 'groq/connected-states-test',
        resetSchedule: 'Rolling 24h',
        routes: [
          {
            provider: 'groq',
            upstreamModelId: 'llama-connected-test',
            zeroKyc: false,
            requiresUserCredential: true,
            supportsLogprobs: false,
            probeTrack: 'track-b-behavioral',
            privacyPolicy: 'zdr',
            priority: 1,
          },
        ],
      };

      // Multi-key with 1 key cooling and 1 key healthy -> ready -> Usable
      const multiKeySnap: AccountQuotaSnapshot = {
        ...createEmptyAccountQuotaSnapshot(nowMs),
        signedIn: true,
        credentialCounts: { groq: 2 },
        credentialModes: { groq: 'byok' },
        activeCooldowns: [
          {
            provider: 'groq',
            keyLabel: 'primary',
            reason: 'upstream_429',
            cooldownUntilMs: nowMs + 15_000,
            remainingSeconds: 15,
          },
        ],
      };
      expect(computeModelQuotaStatus(groqModel, multiKeySnap, { nowMs }).state).toBe('ready');
      expect(isModelUsableForAccount(groqModel, multiKeySnap, { nowMs })).toBe(true);

      // Single connected key in short 429 cooldown -> cooldown -> stays in Usable
      const cooldownSnap: AccountQuotaSnapshot = {
        ...createEmptyAccountQuotaSnapshot(nowMs),
        signedIn: true,
        credentialCounts: { groq: 1 },
        credentialModes: { groq: 'byok' },
        activeCooldowns: [
          {
            provider: 'groq',
            keyLabel: 'primary',
            reason: 'upstream_429',
            cooldownUntilMs: nowMs + 12_000,
            remainingSeconds: 12,
          },
        ],
      };
      expect(computeModelQuotaStatus(groqModel, cooldownSnap, { nowMs }).state).toBe('cooldown');
      expect(isModelUsableForAccount(groqModel, cooldownSnap, { nowMs })).toBe(true);

      // Low remaining quota on connected key -> low -> stays in Usable
      const lowSnap: AccountQuotaSnapshot = {
        ...createEmptyAccountQuotaSnapshot(nowMs),
        signedIn: true,
        credentialCounts: { groq: 1 },
        credentialModes: { groq: 'byok' },
        upstreamRateLimits: [
          {
            provider: 'groq',
            limitRequests: 100,
            remainingRequests: 4,
            limitTokens: null,
            remainingTokens: null,
            resetAtMs: nowMs + 60_000,
            observedAtMs: nowMs - 1_000,
          },
        ],
      };
      expect(computeModelQuotaStatus(groqModel, lowSnap, { nowMs }).state).toBe('low');
      expect(isModelUsableForAccount(groqModel, lowSnap, { nowMs })).toBe(true);

      // Daily exhausted connected key -> exhausted -> stays in Usable so user sees "0 left" badge
      const exhaustedSnap: AccountQuotaSnapshot = {
        ...createEmptyAccountQuotaSnapshot(nowMs),
        signedIn: true,
        credentialCounts: { groq: 1 },
        credentialModes: { groq: 'byok' },
        byProvider: { groq: 99_999 },
      };
      expect(computeModelQuotaStatus(groqModel, exhaustedSnap, { nowMs }).state).toBe('exhausted');
      expect(isModelUsableForAccount(groqModel, exhaustedSnap, { nowMs })).toBe(true);

      // Provider offline -> excluded from Usable
      const offlineSnap: AccountQuotaSnapshot = {
        ...createEmptyAccountQuotaSnapshot(nowMs),
        signedIn: true,
        credentialCounts: { groq: 1 },
        credentialModes: { groq: 'byok' },
        offlineProviders: ['groq'],
      };
      expect(isModelUsableForAccount(groqModel, offlineSnap, { nowMs })).toBe(false);

      // Explicit status guard checks
      expect(isQuotaStatusUsable({ state: 'needs-setup' })).toBe(false);
      expect(isQuotaStatusUsable({ state: 'no-zdr-route' })).toBe(false);
      expect(isQuotaStatusUsable({ state: 'offline' })).toBe(false);
      expect(isQuotaStatusUsable({ state: 'ready', zdrBlocked: true })).toBe(false);
      expect(isQuotaStatusUsable({ state: 'ready', allOffline: true })).toBe(false);
    });
  });

  describe('2. UI Wiring, 4-Locale i18n Parity & OpenAPI / Connect Documentation', () => {
    const chatSrc = readFileSync(
      resolve(import.meta.dirname, '../../components/chat-workspace.tsx'),
      'utf8',
    );
    const modelsSrc = readFileSync(
      resolve(import.meta.dirname, '../../components/beam-split-models.tsx'),
      'utf8',
    );
    const connectSrc = readFileSync(
      resolve(import.meta.dirname, '../../components/connect-guide.tsx'),
      'utf8',
    );

    it('6) chat-workspace.tsx defaults pickerScope to "usable", renders the Usable/All segmented toggle + smart search rescue, and beam-split-models.tsx wires filterReadyNow', () => {
      // /chat Model Picker defaults to 'usable' and renders segmented toggle + smart search rescue + ZDR empty prompt
      expect(chatSrc).toContain(
        "const [pickerScope, setPickerScope] = React.useState<'usable' | 'all'>('usable');",
      );
      expect(chatSrc).toContain('data-picker-scope-toggle="true"');
      expect(chatSrc).toContain('data-picker-scope="usable"');
      expect(chatSrc).toContain('data-picker-scope="all"');
      expect(chatSrc).toContain('data-picker-show-locked="true"');
      expect(chatSrc).toContain('t.chat.pickerUsable');
      expect(chatSrc).toContain('t.chat.pickerAll');
      expect(chatSrc).toContain('t.chat.pickerShowLockedMatches');
      expect(chatSrc).toContain('t.chat.pickerNoUsableZdr');
      expect(chatSrc).not.toContain("redirect: 'error'");

      // /models directory keeps default 'all' catalog view and wires Ready now pill + unified quota-based My Access
      expect(modelsSrc).toContain(
        "const [category, setCategory] = React.useState<CategoryFilter>('all');",
      );
      expect(modelsSrc).toContain('const [readyNowOnly, setReadyNowOnly] = React.useState(false);');
      expect(modelsSrc).toContain('data-filter-ready-now="true"');
      expect(modelsSrc).toContain('t.home.filterReadyNow');
      expect(modelsSrc).toContain('isQuotaStatusUsable');
      expect(modelsSrc).not.toContain("redirect: 'error'");

      // /connect documents automatic /v1/models connected-pool filtering
      expect(connectSrc).toContain('/v1/models');
      expect(connectSrc).toContain('modelsReadyNote');
      expect(connectSrc).not.toContain("redirect: 'error'");
    });

    it('maintains 100% 4-locale parity (en, fa, zh, es) for all V8.0 picker and Ready now strings', () => {
      for (const locale of SUPPORTED_LOCALES) {
        const msg = getServerMessages(locale);
        expect(msg.chat.pickerUsable.trim().length).toBeGreaterThan(0);
        expect(msg.chat.pickerAll.trim().length).toBeGreaterThan(0);
        expect(msg.chat.pickerShowLockedMatches).toContain('{count}');
        expect(
          formatMessage(msg.chat.pickerShowLockedMatches, { count: 5 }),
        ).toContain('5');
        expect(msg.chat.pickerNoUsableZdr.trim().length).toBeGreaterThan(4);
        expect(msg.home.filterReadyNow.trim().length).toBeGreaterThan(1);
      }
    });

    it('documents authenticated usable-only default and include_unconnected / connected_only query params on GET /v1/models in OpenAPI 3.1', async () => {
      const res = await getOpenApi();
      expect(res.status).toBe(200);
      const spec = (await res.json()) as {
        paths: {
          '/v1/models': {
            get: {
              description?: string;
              parameters?: ReadonlyArray<{
                name: string;
                in: string;
                description?: string;
                schema?: { type?: string; default?: unknown };
              }>;
            };
          };
        };
      };

      const getModelsOp = spec.paths['/v1/models'].get;
      expect(getModelsOp.description).toContain('Bearer wsl_live_');
      expect(getModelsOp.description).toContain('include_unconnected=true');
      expect(getModelsOp.description).toContain('connected_only=false');

      const paramNames = (getModelsOp.parameters ?? []).map((p) => p.name);
      expect(paramNames).toContain('include_unconnected');
      expect(paramNames).toContain('connected_only');
      expect(paramNames).toContain('include_media');
    });
  });

  describe('3. Neon XHigh Adversarial Review Fixes (All 6 Verified Web Defects)', () => {
    const chatSrc = readFileSync(
      resolve(import.meta.dirname, '../../components/chat-workspace.tsx'),
      'utf8',
    );
    const modelsSrc = readFileSync(
      resolve(import.meta.dirname, '../../components/beam-split-models.tsx'),
      'utf8',
    );

    const enrichedCatalog = ALL_MODELS.map((model) => ({
      model,
    }));

    const virtualRouters: readonly VirtualRouterOption[] = [
      { id: 'wireseal/never-stop', name: 'wireseal/never-stop', desc: 'Auto-failover router' },
      { id: 'wireseal/auto-code', name: 'wireseal/auto-code', desc: 'Coding router' },
      { id: 'wireseal/reasoning', name: 'wireseal/reasoning', desc: 'Reasoning router' },
      { id: 'wireseal/vision', name: 'wireseal/vision', desc: 'Vision router' },
    ];

    it('Defect #1: gates unlockedLlmModels, unlockedMediaModels, unlockedModelIdSet, and connectedSourceCount on quotaHydrated && quotaSnapshot.signedIn while preserving Ready now for signed-out visitors', () => {
      const signedOutSnap = createEmptyAccountQuotaSnapshot(nowMs);

      // 1a) Unhydrated store (!quotaHydrated): unlocked vault is 0 even if signedIn were true, preventing bogus Free Cloud flash while loading
      const unhydratedSignedIn = computeModelsAccountAccess({
        allModels: enrichedCatalog,
        liveMediaModels: MEDIA_MODELS,
        quotaSnapshot: { ...signedOutSnap, signedIn: true },
        quotaHydrated: false,
        zdrOnly: false,
        quotaNowMs: nowMs,
      });
      expect(unhydratedSignedIn.unlockedLlmModels).toHaveLength(0);
      expect(unhydratedSignedIn.unlockedMediaModels).toHaveLength(0);
      expect(unhydratedSignedIn.unlockedModelIdSet.size).toBe(0);
      expect(unhydratedSignedIn.connectedSourceCount).toBe(0);

      // 1b) Hydrated signed-out visitor: unlocked vault is strictly 0 (no My Access · N, no Unlocked badges, no wsl_live_ strip),
      // while readyNowModelIdSet still exposes Zero-Signup Free Cloud models for the Ready now filter chip!
      const hydratedSignedOut = computeModelsAccountAccess({
        allModels: enrichedCatalog,
        liveMediaModels: MEDIA_MODELS,
        quotaSnapshot: signedOutSnap,
        quotaHydrated: true,
        zdrOnly: false,
        quotaNowMs: nowMs,
      });
      expect(hydratedSignedOut.unlockedLlmModels).toHaveLength(0);
      expect(hydratedSignedOut.unlockedMediaModels).toHaveLength(0);
      expect(hydratedSignedOut.unlockedModelIdSet.size).toBe(0);
      expect(hydratedSignedOut.connectedSourceCount).toBe(0);
      expect(hydratedSignedOut.readyNowModelIdSet.size).toBeGreaterThan(0);

      // 1c) Hydrated signed-in user who disabled all 3 zero-signup pools and connected 0 keys: unlocked vault is 0 -> clean empty state
      const allPoolsDisabledSignedIn = computeModelsAccountAccess({
        allModels: enrichedCatalog,
        liveMediaModels: MEDIA_MODELS,
        quotaSnapshot: {
          ...signedOutSnap,
          signedIn: true,
          disabledZeroSignupProviders: ['aihorde', 'blockrun', 'kilo-gateway'],
        },
        quotaHydrated: true,
        zdrOnly: false,
        quotaNowMs: nowMs,
      });
      expect(allPoolsDisabledSignedIn.unlockedLlmModels).toHaveLength(0);
      expect(allPoolsDisabledSignedIn.unlockedMediaModels).toHaveLength(0);
      expect(allPoolsDisabledSignedIn.connectedSourceCount).toBe(0);

      // 1d) Hydrated signed-in user with Free Cloud + Groq BYOK: unlocked vault & connectedSourceCount populate accurately
      const signedInWithGroq = computeModelsAccountAccess({
        allModels: enrichedCatalog,
        liveMediaModels: MEDIA_MODELS,
        quotaSnapshot: {
          ...signedOutSnap,
          signedIn: true,
          credentialCounts: { groq: 1 },
          credentialModes: { groq: 'byok' },
        },
        quotaHydrated: true,
        zdrOnly: false,
        quotaNowMs: nowMs,
      });
      expect(signedInWithGroq.unlockedLlmModels.length).toBeGreaterThan(0);
      expect(signedInWithGroq.unlockedModelIdSet.size).toBe(
        signedInWithGroq.unlockedLlmModels.length + signedInWithGroq.unlockedMediaModels.length,
      );
      expect(signedInWithGroq.connectedSourceCount).toBeGreaterThanOrEqual(4);

      // Verify loading spinner condition in beam-split-models.tsx handles !quotaHydrated && quotaLoading
      expect(modelsSrc).toContain('!quotaHydrated && quotaLoading');
      expect(modelsSrc).toContain('quotaHydrated && quotaSnapshot.signedIn');
    });

    it('Defect #2: keeps unlockedTotalCount independent of zdrOnly on My Access (preserving Reset filters when 0 ZDR keys are connected) and hides redundant Ready now chip on My Access', () => {
      // Signed-in user with ONLY non-ZDR sources (Free Cloud + Google AI Studio BYOK, 0 ZDR keys)
      const nonZdrSignedInSnap: AccountQuotaSnapshot = {
        ...createEmptyAccountQuotaSnapshot(nowMs),
        signedIn: true,
        credentialCounts: { 'google-ai-studio': 1 },
        credentialModes: { 'google-ai-studio': 'byok' },
      };

      const baseVault = computeModelsAccountAccess({
        allModels: enrichedCatalog,
        liveMediaModels: MEDIA_MODELS,
        quotaSnapshot: nonZdrSignedInSnap,
        quotaHydrated: true,
        zdrOnly: false,
        quotaNowMs: nowMs,
      });
      const baseUnlockedTotal =
        baseVault.unlockedLlmModels.length + baseVault.unlockedMediaModels.length;
      expect(baseUnlockedTotal).toBeGreaterThan(0);

      // Toggling ZDR ON must NOT zero out unlockedLlmModels / unlockedMediaModels (so My Access · N and Reset filters stay intact!)
      const zdrVault = computeModelsAccountAccess({
        allModels: enrichedCatalog,
        liveMediaModels: MEDIA_MODELS,
        quotaSnapshot: nonZdrSignedInSnap,
        quotaHydrated: true,
        zdrOnly: true,
        quotaNowMs: nowMs,
      });
      expect(zdrVault.unlockedLlmModels.length + zdrVault.unlockedMediaModels.length).toBe(
        baseUnlockedTotal,
      );

      // Meanwhile llmQuotaById / mediaQuotaById reflect zdrOnly: true so filteredUnlockedLlms & filteredUnlockedMedia filter to 0
      const zdrUsableUnlockedLlms = zdrVault.unlockedLlmModels.filter((entry) =>
        isQuotaStatusUsable(zdrVault.llmQuotaById.get(entry.model.id)!),
      );
      const zdrUsableUnlockedMedia = zdrVault.unlockedMediaModels.filter((media) =>
        isQuotaStatusUsable(zdrVault.mediaQuotaById.get(media.id)!),
      );
      expect(zdrUsableUnlockedLlms).toHaveLength(0);
      expect(zdrUsableUnlockedMedia).toHaveLength(0);

      // Connecting a strict ZDR provider (Cloudflare Workers AI) lets ZDR-accessible unlocked models pass the My Access ZDR filter while keeping non-ZDR-only unlocked models out
      const mixedZdrSnap: AccountQuotaSnapshot = {
        ...nonZdrSignedInSnap,
        credentialCounts: { 'google-ai-studio': 1, 'cloudflare-workers-ai': 1 },
        credentialModes: { 'google-ai-studio': 'byok', 'cloudflare-workers-ai': 'oauth' },
      };
      const mixedZdrVault = computeModelsAccountAccess({
        allModels: enrichedCatalog,
        liveMediaModels: MEDIA_MODELS,
        quotaSnapshot: mixedZdrSnap,
        quotaHydrated: true,
        zdrOnly: true,
        quotaNowMs: nowMs,
      });
      const mixedZdrFilteredLlms = mixedZdrVault.unlockedLlmModels.filter((entry) =>
        isQuotaStatusUsable(mixedZdrVault.llmQuotaById.get(entry.model.id)!),
      );
      expect(mixedZdrFilteredLlms.length).toBeGreaterThan(0);
      expect(mixedZdrFilteredLlms.length).toBeLessThan(mixedZdrVault.unlockedLlmModels.length);

      // Ready now chip is hidden when isMyAccessView is active
      expect(modelsSrc).toMatch(/\{!isMyAccessView\s*&&\s*\(\s*<>\s*<button[\s\S]*?data-filter-ready-now="true"/);
    });

    it('Defect #3: preserves all 4 virtual routers while catalog is unhydrated, never leaks locked wireseal/never-stop or combos into Usable (0) under :zdr, and refocuses search on scope toggle', () => {
      const signedOutSnap = createEmptyAccountQuotaSnapshot(nowMs);

      // 3a) Unhydrated catalog (liveModels = []): routerMap stays empty and all 4 virtual routers remain visible
      const unhydratedMaps = computeChatPickerQuotaMaps({
        liveModels: [],
        virtualRouters,
        userCombos: [],
        quotaSnapshot: signedOutSnap,
        zdrOnly: false,
        nowMs,
      });
      expect(unhydratedMaps.routerMap.size).toBe(0);
      const unhydratedView = filterChatPickerByScope({
        pickerScope: 'usable',
        modelSearch: '',
        virtualRouters,
        userCombos: [],
        liveModels: [],
        pickerQuotaMaps: unhydratedMaps,
      });
      expect(unhydratedView.filteredPicker.routers.map((r) => r.id)).toEqual([
        'wireseal/never-stop',
        'wireseal/auto-code',
        'wireseal/reasoning',
        'wireseal/vision',
      ]);

      // 3b) Hydrated catalog with :zdr ON and 0 ZDR keys connected + a non-ZDR combo:
      // Usable (0) genuinely has 0 routers, 0 combos, and 0 models (no leaked wireseal/never-stop or locked combo!)
      const freeCloudModel = ALL_MODELS.find((m) =>
        m.routes.some((r) => r.provider === 'kilo-gateway'),
      )!;
      const nonZdrCombo: UserRoutingPreset = {
        id: 'preset_non_zdr',
        slug: 'my-kilo-chain',
        name: 'My Kilo Chain',
        zdrOnly: false,
        steps: [{ modelId: freeCloudModel.id, provider: 'kilo-gateway' }],
        createdAt: '2026-12-25T00:00:00.000Z',
        updatedAt: '2026-12-25T00:00:00.000Z',
      };

      const zdrZeroMaps = computeChatPickerQuotaMaps({
        liveModels: enrichedCatalog,
        virtualRouters,
        userCombos: [nonZdrCombo],
        quotaSnapshot: signedOutSnap,
        zdrOnly: true,
        nowMs,
      });
      expect(zdrZeroMaps.usableConcreteCount).toBe(0);

      const zdrUsableEmptySearch = filterChatPickerByScope({
        pickerScope: 'usable',
        modelSearch: '',
        virtualRouters,
        userCombos: [nonZdrCombo],
        liveModels: enrichedCatalog,
        pickerQuotaMaps: zdrZeroMaps,
      });
      expect(zdrUsableEmptySearch.filteredPicker.routers).toHaveLength(0);
      expect(zdrUsableEmptySearch.filteredPicker.combos).toHaveLength(0);
      expect(zdrUsableEmptySearch.filteredPicker.models).toHaveLength(0);
      expect(zdrUsableEmptySearch.pickerFlatIds).toHaveLength(0);

      // Searching "wireseal" under :zdr with 0 ZDR keys reports accurate lockedSearchMatchCount === 4 (not 3!)
      const zdrSearchWireseal = filterChatPickerByScope({
        pickerScope: 'usable',
        modelSearch: 'wireseal',
        virtualRouters,
        userCombos: [nonZdrCombo],
        liveModels: enrichedCatalog,
        pickerQuotaMaps: zdrZeroMaps,
      });
      expect(zdrSearchWireseal.pickerFlatIds).toHaveLength(0);
      expect(zdrSearchWireseal.lockedSearchMatchCount).toBe(4);
      expect(zdrSearchWireseal.showLockedFooterVisible).toBe(true);
      expect(zdrSearchWireseal.pickerNavIds).toEqual([SHOW_LOCKED_SENTINEL]);

      // 3c) Scope toggle buttons invoke switchPickerScope which preserves search input focus
      expect(chatSrc).toContain('const switchPickerScope = React.useCallback(');
      expect(chatSrc).toContain('modelSearchRef.current?.focus()');
      expect(chatSrc).toMatch(/data-picker-scope="usable"[\s\S]*?onClick=\{\(\)\s*=>\s*switchPickerScope\('usable'\)\}/);
      expect(chatSrc).toMatch(/data-picker-scope="all"[\s\S]*?onClick=\{\(\)\s*=>\s*switchPickerScope\('all'\)\}/);
    });

    it('Defect #4: keeps non-option elements strictly outside role="listbox" for WAI-ARIA validity and appends SHOW_LOCKED_SENTINEL for keyboard navigation when pickerFlatIds.length > 0', () => {
      // Extract the exact <div id={MODEL_LISTBOX_ID} role="listbox" ...>...</div> subtree using balanced div tags
      const listboxOpenIdx = chatSrc.indexOf('id={MODEL_LISTBOX_ID}');
      expect(listboxOpenIdx).toBeGreaterThan(-1);
      const divStartIdx = chatSrc.lastIndexOf('<div', listboxOpenIdx);
      expect(divStartIdx).toBeGreaterThan(-1);

      let depth = 0;
      let cursor = divStartIdx;
      let divEndIdx = -1;
      const divTagRe = /<\/?div\b[^>]*>/g;
      divTagRe.lastIndex = divStartIdx;
      let match: RegExpExecArray | null;
      while ((match = divTagRe.exec(chatSrc)) !== null) {
        const tag = match[0];
        if (tag.startsWith('</div')) {
          depth -= 1;
          if (depth === 0) {
            divEndIdx = match.index + tag.length;
            break;
          }
        } else if (!tag.endsWith('/>')) {
          depth += 1;
        }
        cursor = match.index + tag.length;
      }
      expect(cursor).toBeGreaterThan(divStartIdx);
      expect(divEndIdx).toBeGreaterThan(divStartIdx);

      const listboxInner = chatSrc.slice(divStartIdx, divEndIdx);
      expect(listboxInner).toContain('role="listbox"');
      // Non-option interactive / prose blocks MUST live outside role="listbox"
      expect(listboxInner).not.toContain('data-picker-empty-usable');
      expect(listboxInner).not.toContain('data-picker-show-locked');
      expect(listboxInner).not.toContain('<Link');
      expect(listboxInner).not.toContain('<p ');

      // Every <button> inside role="listbox" MUST carry role="option"
      const buttonsInListbox = listboxInner.match(/<button\b[\s\S]*?>/g) ?? [];
      expect(buttonsInListbox.length).toBeGreaterThanOrEqual(3);
      for (const btnTag of buttonsInListbox) {
        expect(btnTag).toContain('role="option"');
      }

      // When searching a term that matches BOTH usable models AND locked models, pickerNavIds appends SHOW_LOCKED_SENTINEL
      const signedOutSnap = createEmptyAccountQuotaSnapshot(nowMs);
      const signedOutMaps = computeChatPickerQuotaMaps({
        liveModels: enrichedCatalog,
        virtualRouters,
        userCombos: [],
        quotaSnapshot: signedOutSnap,
        zdrOnly: false,
        nowMs,
      });

      // Find a query token that matches >=1 usable model AND >=1 locked model
      const mixedQuery = ['a', 'e', 'o', 'llama', 'qwen', 'gpt', 'gemini'].find((candidate) => {
        const res = filterChatPickerByScope({
          pickerScope: 'usable',
          modelSearch: candidate,
          virtualRouters,
          userCombos: [],
          liveModels: enrichedCatalog,
          pickerQuotaMaps: signedOutMaps,
        });
        return res.pickerFlatIds.length > 0 && res.lockedSearchMatchCount > 0;
      });
      expect(mixedQuery).toBeDefined();

      const mixedSearch = filterChatPickerByScope({
        pickerScope: 'usable',
        modelSearch: mixedQuery!,
        virtualRouters,
        userCombos: [],
        liveModels: enrichedCatalog,
        pickerQuotaMaps: signedOutMaps,
      });
      expect(mixedSearch.pickerFlatIds.length).toBeGreaterThan(0);
      expect(mixedSearch.lockedSearchMatchCount).toBeGreaterThan(0);
      expect(mixedSearch.showLockedFooterVisible).toBe(true);
      expect(mixedSearch.pickerNavIds).toEqual([
        ...mixedSearch.pickerFlatIds,
        SHOW_LOCKED_SENTINEL,
      ]);

      // Verify keyboard handler and active highlight wiring for SHOW_LOCKED_SENTINEL
      expect(chatSrc).toContain('if (targetId === SHOW_LOCKED_SENTINEL)');
      expect(chatSrc).toContain('data-highlighted=');
      expect(chatSrc).toContain('highlightedPickerIdx === pickerFlatIds.length');
    });

    it('Defect #5: narrows combo step routes by step.provider so a combo pinned to an unconnected provider is never falsely marked Usable via Free Cloud', () => {
      // Find or construct a model that has BOTH a Free Cloud route (kilo-gateway) AND a BYOK route (openrouter / groq)
      const dualRouteModel: WiresealModel =
        ALL_MODELS.find(
          (m) =>
            m.routes.some((r) => ZERO_SIGNUP_CLOUD_PROVIDER_SET.has(r.provider)) &&
            m.routes.some((r) => r.provider === 'openrouter'),
        ) ?? {
          ...ALL_MODELS[0]!,
          id: 'test/dual-cloud-and-groq',
          routes: [
            {
              provider: 'kilo-gateway',
              upstreamModelId: 'kilo/dual-model',
              zeroKyc: true,
              requiresUserCredential: true,
              supportsLogprobs: false,
              probeTrack: 'track-b-behavioral',
              privacyPolicy: 'upstream-trains',
              priority: 1,
            },
            {
              provider: 'openrouter',
              upstreamModelId: 'openrouter/dual-model:free',
              zeroKyc: true,
              requiresUserCredential: true,
              supportsLogprobs: false,
              probeTrack: 'track-b-behavioral',
              privacyPolicy: 'zdr',
              priority: 2,
            },
          ],
        };

      const pinnedProvider =
        dualRouteModel.routes.find((r) => !ZERO_SIGNUP_CLOUD_PROVIDER_SET.has(r.provider))
          ?.provider ?? 'openrouter';

      const pinnedCombo: UserRoutingPreset = {
        id: 'preset_pinned',
        slug: 'pinned-byok-only',
        name: 'Pinned BYOK Combo',
        zdrOnly: false,
        steps: [{ modelId: dualRouteModel.id, provider: pinnedProvider }],
        createdAt: '2026-12-25T00:00:00.000Z',
        updatedAt: '2026-12-25T00:00:00.000Z',
      };

      const narrowed = resolveComboCandidateModels(pinnedCombo.steps, [dualRouteModel]);
      expect(narrowed).toHaveLength(1);
      expect(narrowed[0]!.routes.every((r) => r.provider === pinnedProvider)).toBe(true);

      // Account has Free Cloud enabled, NOT pinnedProvider -> combo MUST be needs-setup and excluded from Usable
      const freeCloudOnlySnap: AccountQuotaSnapshot = {
        ...createEmptyAccountQuotaSnapshot(nowMs),
        signedIn: true,
      };
      const mapsBeforeConnect = computeChatPickerQuotaMaps({
        liveModels: [{ model: dualRouteModel }],
        virtualRouters,
        userCombos: [pinnedCombo],
        quotaSnapshot: freeCloudOnlySnap,
        zdrOnly: false,
        nowMs,
      });
      const comboId = `${COMBO_MODEL_PREFIX}${pinnedCombo.slug}`;
      expect(mapsBeforeConnect.comboMap.get(comboId)?.state).toBe('needs-setup');

      const usableBeforeConnect = filterChatPickerByScope({
        pickerScope: 'usable',
        modelSearch: '',
        virtualRouters,
        userCombos: [pinnedCombo],
        liveModels: [{ model: dualRouteModel }],
        pickerQuotaMaps: mapsBeforeConnect,
      });
      expect(usableBeforeConnect.filteredPicker.models).toHaveLength(1); // Concrete model IS usable via Free Cloud
      expect(usableBeforeConnect.filteredPicker.combos).toHaveLength(0); // Pinned combo is NOT usable

      // Once pinnedProvider IS connected -> pinned combo immediately becomes ready & enters Usable
      const connectedSnap: AccountQuotaSnapshot = {
        ...freeCloudOnlySnap,
        credentialCounts: { [pinnedProvider]: 1 },
        credentialModes: { [pinnedProvider]: 'byok' },
      };
      const mapsAfterConnect = computeChatPickerQuotaMaps({
        liveModels: [{ model: dualRouteModel }],
        virtualRouters,
        userCombos: [pinnedCombo],
        quotaSnapshot: connectedSnap,
        zdrOnly: false,
        nowMs,
      });
      expect(mapsAfterConnect.comboMap.get(comboId)?.state).toBe('ready');
      const usableAfterConnect = filterChatPickerByScope({
        pickerScope: 'usable',
        modelSearch: '',
        virtualRouters,
        userCombos: [pinnedCombo],
        liveModels: [{ model: dualRouteModel }],
        pickerQuotaMaps: mapsAfterConnect,
      });
      expect(usableAfterConnect.filteredPicker.combos.map((c) => c.slug)).toEqual([
        pinnedCombo.slug,
      ]);
    });

    it('Defect #6: synchronizes Better Auth session transitions in BeamSplitModels via useSession and syncAccountQuotaSessionUser', () => {
      expect(modelsSrc).toContain("import { useSession } from '@/lib/auth-client';");
      expect(modelsSrc).toContain('syncAccountQuotaSessionUser');
      expect(modelsSrc).toContain('const { data: session, isPending: sessionPending } = useSession();');
      expect(modelsSrc).toMatch(
        /React\.useEffect\(\(\)\s*=>\s*\{\s*if\s*\(!sessionPending\)\s*\{\s*syncAccountQuotaSessionUser\(session\?\.user\?\.id\s*\?\?\s*null\);/,
      );
    });

    it('excludes pruned / live_available:false zero-signup routes (e.g. blockrun, aihorde) from Usable in /chat and /models', () => {
      const inkling = ALL_MODELS.find((m) => m.id === 'thinkingmachines/inkling-2-small')!;
      expect(inkling).toBeDefined();
      const blockrunRoute = inkling.routes.find((r) => r.provider === 'blockrun')!;
      expect(blockrunRoute).toBeDefined();
      const blockrunKey = `${blockrunRoute.provider}:${blockrunRoute.upstreamModelId}`;

      const signedOutSnap = createEmptyAccountQuotaSnapshot(nowMs);
      const virtualRouters: VirtualRouterOption[] = [
        { id: 'wireseal/never-stop', name: 'wireseal/never-stop', desc: 'Auto failover' },
      ];

      // Without offlineRouteKeys, blockrun Free Cloud route would mark it usable
      const beforePrune = computeChatPickerQuotaMaps({
        liveModels: [{ model: inkling }],
        virtualRouters,
        userCombos: [],
        quotaSnapshot: signedOutSnap,
        zdrOnly: false,
        nowMs,
      });
      expect(beforePrune.modelMap.get(inkling.id)?.state).toBe('ready');

      // With blockrun route marked offline/pruned, NVIDIA NIM is unconnected -> MUST become needs-setup & excluded from Usable
      const afterPrune = computeChatPickerQuotaMaps({
        liveModels: [{ model: inkling, offlineRouteKeys: [blockrunKey] }],
        virtualRouters,
        userCombos: [],
        quotaSnapshot: signedOutSnap,
        zdrOnly: false,
        nowMs,
      });
      expect(afterPrune.modelMap.get(inkling.id)?.state).toBe('needs-setup');
      expect(afterPrune.modelMap.get(inkling.id)?.missingProviders).toEqual(['nvidia-nim']);
      expect(afterPrune.usableConcreteCount).toBe(0);

      const pickerAfterPrune = filterChatPickerByScope({
        pickerScope: 'usable',
        modelSearch: '',
        virtualRouters,
        userCombos: [],
        liveModels: [{ model: inkling, offlineRouteKeys: [blockrunKey] }],
        pickerQuotaMaps: afterPrune,
      });
      expect(pickerAfterPrune.filteredPicker.models).toHaveLength(0);

      // /models computeModelsAccountAccess also excludes the pruned-free-cloud model from Ready Now
      const modelsAccess = computeModelsAccountAccess({
        allModels: [{ model: inkling, offlineRouteKeys: [blockrunKey] }],
        liveMediaModels: [],
        quotaSnapshot: signedOutSnap,
        quotaHydrated: true,
        zdrOnly: false,
        quotaNowMs: nowMs,
      });
      expect(modelsAccess.readyNowModelIdSet.has(inkling.id)).toBe(false);
    });
  });
});
