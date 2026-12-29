// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import * as React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ALL_MODELS,
  WIRESEAL_HEADERS,
  type WiresealModel,
} from '@wireseal/shared';
import { MEDIA_MODELS, type WiresealMediaModel } from '@wireseal/shared/media-models';
import { PROVIDER_RATE_WINDOW_DEFAULTS } from '@wireseal/shared/provider-quotas';
import type { WiresealCloudflareEnv } from '../runtime-env';

const {
  mockCreateNeonHttpDb,
  mockGetCloudflareEnv,
  mockGetGatewayServiceBinding,
  mockResolveCredentialActor,
  mockListUserCredentials,
  mockReadRuntimeEnvVar,
  mockNextHeadersState,
} = vi.hoisted(() => ({
  mockCreateNeonHttpDb: vi.fn(),
  mockGetCloudflareEnv: vi.fn<() => Promise<WiresealCloudflareEnv | null>>(async () => null),
  mockGetGatewayServiceBinding: vi.fn(async () => null),
  mockResolveCredentialActor: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
  mockListUserCredentials: vi.fn<(...args: unknown[]) => Promise<unknown[]>>(async () => []),
  mockReadRuntimeEnvVar: vi.fn<(_name: string) => Promise<string | undefined>>(
    async () => undefined,
  ),
  mockNextHeadersState: { current: new Headers() },
}));

// Render the option content inline in Node so both router modes can be
// inspected without a browser or a document.body portal target.
vi.mock('@/components/animated-panels', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/components/animated-panels')>()),
  FloatingPanel: ({ children }: { children: React.ReactNode }) => children,
}));

vi.mock('next/headers', () => ({
  headers: async () => mockNextHeadersState.current,
}));

vi.mock('@wireseal/db', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@wireseal/db')>();
  return {
    ...actual,
    createNeonHttpDb: (...args: unknown[]) => mockCreateNeonHttpDb(...args),
  };
});

vi.mock('../runtime-env', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../runtime-env')>();
  return {
    ...actual,
    getCloudflareEnv: () => mockGetCloudflareEnv(),
    getGatewayServiceBinding: () => mockGetGatewayServiceBinding(),
    readRuntimeEnvVar: (name: string) => mockReadRuntimeEnvVar(name),
  };
});

vi.mock('../credentials-store', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../credentials-store')>();
  return {
    ...actual,
    resolveCredentialActor: (...args: unknown[]) => mockResolveCredentialActor(...args),
    listUserCredentials: (...args: unknown[]) => mockListUserCredentials(...args),
    readRuntimeEnvVar: (name: string) => mockReadRuntimeEnvVar(name),
  };
});

import {
  computeMediaModelQuotaStatus,
  computeModelQuotaStatus,
  computeProviderQuotaStatus,
  computeVirtualRouterQuotaStatus,
  createEmptyAccountQuotaSnapshot,
  formatModelQuotaBadge,
  formatVirtualRouterQuotaBadge,
  type AccountQuotaSnapshot,
  type QuotaCopyLabels,
} from '../model-quota';
import {
  buildChatModelSlug,
  buildWiresealChatHeaders,
  DEFAULT_CHAT_MODIFIERS,
  isVirtualRouterModel,
  streamWiresealChat,
} from '../chat-stream';
import type { ChatMessage } from '../chat-db';
import { SUPPORTED_LOCALES } from '../i18n';
import { I18nProvider } from '../i18n/context';
import { getServerMessages } from '../i18n/server';
import { GET as getAccountModelQuotas } from '@/app/api/account/model-quotas/route';
import { GET as getKeysTelemetry } from '@/app/api/keys/telemetry/route';
import { ChatComposer } from '@/components/chat/chat-composer';
import { ChatTurn } from '@/components/chat/chat-turn';
import { resetNeverStopOnModelSwitch } from '@/components/chat-workspace';
import { buildPoolHudProviderQuotas, PoolResetHud } from '@/components/pool-reset-hud';
import {
  fetchBalancesLazily,
  getAccountQuotasStoreStateForTests,
  hasActiveTickingCooldown,
  invalidateAccountQuotas,
  mergeActiveCooldownOverlays,
  registerAccountQuotaAuthHeaders,
  resetAccountQuotas,
  resetAccountQuotasStoreForTests,
  syncAccountQuotaSessionUser,
} from '@/hooks/use-account-quotas';

const EN_QUOTA_LABELS: QuotaCopyLabels = {
  freeCloud: 'Free Cloud',
  quotaReady: 'ready',
  quotaExhausted: '0 left',
  quotaNeedsSetup: 'Needs {provider}',
  quotaNoZdr: 'No ZDR route',
};

describe('V7.9 Live Per-Model Quota Visibility & :never-stop vs wireseal/never-stop UX Overhaul', () => {
  const nowMs = 1_800_000_000_000;

  beforeEach(() => {
    (globalThis as unknown as { React?: typeof React }).React = React;
    mockCreateNeonHttpDb.mockReset();
    mockGetCloudflareEnv.mockReset();
    mockGetCloudflareEnv.mockResolvedValue(null);
    mockGetGatewayServiceBinding.mockReset();
    mockGetGatewayServiceBinding.mockResolvedValue(null);
    mockResolveCredentialActor.mockReset();
    mockResolveCredentialActor.mockResolvedValue(null);
    mockListUserCredentials.mockReset();
    mockListUserCredentials.mockResolvedValue([]);
    mockReadRuntimeEnvVar.mockReset();
    mockReadRuntimeEnvVar.mockResolvedValue(undefined);
    mockNextHeadersState.current = new Headers();
  });

  afterEach(() => {
    resetAccountQuotasStoreForTests();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  describe('1. Pure Per-Model & Per-Provider Quota Engine (model-quota.ts)', () => {
    it('resolves signed-out Zero-Signup Remote Cloud models as Free Cloud ready, and fails closed to needs-setup under :zdr', () => {
      const signedOutSnap = createEmptyAccountQuotaSnapshot(nowMs);
      const cloudAndZdrModel: Pick<WiresealModel, 'id' | 'resetSchedule' | 'routes'> = {
        id: 'test/cloud-plus-zdr',
        resetSchedule: '00:00 UTC',
        routes: [
          {
            provider: 'openrouter',
            upstreamModelId: 'test/cloud-plus-zdr:free',
            zeroKyc: true,
            requiresUserCredential: true,
            supportsLogprobs: false,
            probeTrack: 'track-b-behavioral',
            privacyPolicy: 'zdr',
            priority: 1,
          },
          {
            provider: 'kilo-gateway',
            upstreamModelId: 'kilo/test-free',
            zeroKyc: true,
            requiresUserCredential: true,
            supportsLogprobs: false,
            probeTrack: 'track-b-behavioral',
            privacyPolicy: 'upstream-trains',
            priority: 2,
          },
        ],
      };

      // Standard request: default-on kilo-gateway zero-signup cloud makes model immediately ready
      const standardStatus = computeModelQuotaStatus(cloudAndZdrModel, signedOutSnap, {
        zdrOnly: false,
        nowMs,
      });
      expect(standardStatus.state).toBe('ready');
      expect(standardStatus.isFreeCloudOnly).toBe(true);
      expect(standardStatus.freeCloudProviders).toEqual(['kilo-gateway']);
      expect(formatModelQuotaBadge(standardStatus, EN_QUOTA_LABELS)).toBe('Free Cloud');
      expect(
        formatModelQuotaBadge(standardStatus, EN_QUOTA_LABELS, { compact: true }),
      ).toBe('Free Cloud');

      // :zdr toggle strictly excludes non-ZDR kilo-gateway, leaving unconnected ZDR openrouter
      const zdrStatus = computeModelQuotaStatus(cloudAndZdrModel, signedOutSnap, {
        zdrOnly: true,
        nowMs,
      });
      expect(zdrStatus.state).toBe('needs-setup');
      expect(zdrStatus.missingProviders).toEqual(['openrouter']);
      expect(formatModelQuotaBadge(zdrStatus, EN_QUOTA_LABELS)).toBe('Needs OpenRouter');

      // Pure non-ZDR cloud model (`blockrun` + `aihorde`) under :zdr -> needs-setup + zdrBlocked
      const pureCloudNonZdrModel: Pick<WiresealModel, 'id' | 'resetSchedule' | 'routes'> = {
        id: 'test/pure-cloud-non-zdr',
        resetSchedule: 'Rolling 24h',
        routes: [
          {
            provider: 'blockrun',
            upstreamModelId: 'blockrun/free',
            zeroKyc: true,
            requiresUserCredential: true,
            supportsLogprobs: false,
            probeTrack: 'track-b-behavioral',
            privacyPolicy: 'upstream-trains',
            priority: 1,
          },
          {
            provider: 'aihorde',
            upstreamModelId: 'aihorde/free',
            zeroKyc: true,
            requiresUserCredential: true,
            supportsLogprobs: false,
            probeTrack: 'track-b-behavioral',
            privacyPolicy: 'upstream-logs-no-train',
            priority: 2,
          },
        ],
      };
      expect(
        computeModelQuotaStatus(pureCloudNonZdrModel, signedOutSnap, { nowMs }).state,
      ).toBe('ready');
      const pureCloudZdr = computeModelQuotaStatus(pureCloudNonZdrModel, signedOutSnap, {
        zdrOnly: true,
        nowMs,
      });
      expect(pureCloudZdr.state).toBe('needs-setup');
      expect(pureCloudZdr.zdrBlocked).toBe(true);
      expect(formatModelQuotaBadge(pureCloudZdr, EN_QUOTA_LABELS)).toBe('No ZDR route');
    });

    it('prioritizes live upstreamRateLimits headers (42/50 req) over daily estimates and reverts cleanly once resetAtMs expires', () => {
      const openRouterOnlyModel: Pick<WiresealModel, 'id' | 'resetSchedule' | 'routes'> = {
        id: 'test/or-only',
        resetSchedule: '00:00 UTC',
        routes: [
          {
            provider: 'openrouter',
            upstreamModelId: 'test/or-only:free',
            zeroKyc: true,
            requiresUserCredential: true,
            supportsLogprobs: false,
            probeTrack: 'track-b-behavioral',
            privacyPolicy: 'zdr',
            priority: 1,
          },
        ],
      };

      const activeHeaderSnap: AccountQuotaSnapshot = {
        ...createEmptyAccountQuotaSnapshot(nowMs),
        signedIn: true,
        credentialCounts: { openrouter: 1 },
        credentialModes: { openrouter: 'oauth' },
        byProvider: { openrouter: 3 },
        upstreamRateLimits: [
          {
            provider: 'openrouter',
            limitRequests: 50,
            remainingRequests: 42,
            limitTokens: null,
            remainingTokens: null,
            resetAtMs: nowMs + 60_000,
            observedAtMs: nowMs - 2_000,
          },
        ],
      };

      const liveStatus = computeModelQuotaStatus(openRouterOnlyModel, activeHeaderSnap, { nowMs });
      expect(liveStatus.state).toBe('ready');
      expect(liveStatus.remaining).toBe(42);
      expect(liveStatus.limit).toBe(50);
      expect(liveStatus.isEstimate).toBe(false);
      expect(liveStatus.routes[0]?.source).toBe('live-header');
      expect(formatModelQuotaBadge(liveStatus, EN_QUOTA_LABELS)).toBe('42/50 req');
      expect(
        formatModelQuotaBadge(liveStatus, EN_QUOTA_LABELS, { compact: true }),
      ).toBe('42/50');

      // Once resetAtMs <= nowMs, expired header snapshot is ignored and reverts to tracked daily usage (50 - 3 = 47)
      const expiredStatus = computeModelQuotaStatus(openRouterOnlyModel, activeHeaderSnap, {
        nowMs: nowMs + 60_000,
      });
      expect(expiredStatus.state).toBe('ready');
      expect(expiredStatus.remaining).toBe(47);
      expect(expiredStatus.limit).toBe(50);
      expect(expiredStatus.isEstimate).toBe(true);
      expect(expiredStatus.routes[0]?.source).toBe('tracked-daily');
    });

    it('applies the OpenRouter free request counter and ElevenLabs characters left', () => {
      const orStatus = computeProviderQuotaStatus(
        'openrouter',
        {
          ...createEmptyAccountQuotaSnapshot(nowMs),
          signedIn: true,
          credentialCounts: { openrouter: 1 },
          credentialModes: { openrouter: 'oauth' },
          byProvider: { openrouter: 25 },
          balances: {
            openrouter: {
              ok: true,
              isFreeTier: false,
              freeModelDailyRequests: { limit: 1_000, used: 25, remaining: 975, observedAtMs: nowMs },
              limitRemaining: 12.5,
              usageDaily: 0,
              label: '975/1000 :free',
            },
          },
        },
        nowMs,
      );
      expect(orStatus.state).toBe('ready');
      expect(orStatus.limit).toBe(1_000);
      expect(orStatus.remaining).toBe(975);
      expect(orStatus.isEstimate).toBe(false);
      expect(orStatus.balanceLabel).toBe('975/1000 :free');

      const elevenLabsMedia: Pick<WiresealMediaModel, 'id' | 'resetSchedule' | 'routes'> =
        MEDIA_MODELS.find((m) => m.routes.some((r) => r.provider === 'elevenlabs')) ?? {
          id: 'elevenlabs/eleven-v3',
          resetSchedule: 'Monthly Reset',
          routes: [
            {
              provider: 'elevenlabs',
              upstreamModelId: 'eleven_v3',
              zeroKyc: false,
              requiresUserCredential: true,
              privacyPolicy: 'upstream-trains',
              priority: 1,
            },
          ],
        };

      const elevenReady = computeMediaModelQuotaStatus(
        {
          id: elevenLabsMedia.id,
          resetSchedule: elevenLabsMedia.resetSchedule,
          routes: elevenLabsMedia.routes.filter((r) => r.provider === 'elevenlabs'),
        },
        {
          ...createEmptyAccountQuotaSnapshot(nowMs),
          signedIn: true,
          credentialCounts: { elevenlabs: 1 },
          credentialModes: { elevenlabs: 'byok' },
          balances: {
            elevenlabs: {
              ok: true,
              isFreeTier: true,
              limitRemaining: 6_400,
              usageDaily: 3_600,
              label: '6,400 / 10,000 chars left',
            },
          },
        },
        { nowMs },
      );
      expect(elevenReady.state).toBe('ready');
      expect(elevenReady.unit).toBe('chars');
      expect(elevenReady.remaining).toBe(6_400);
      expect(elevenReady.limit).toBe(10_000);
      expect(elevenReady.isEstimate).toBe(false);

      const elevenExhausted = computeMediaModelQuotaStatus(
        {
          id: elevenLabsMedia.id,
          resetSchedule: elevenLabsMedia.resetSchedule,
          routes: elevenLabsMedia.routes.filter((r) => r.provider === 'elevenlabs'),
        },
        {
          ...createEmptyAccountQuotaSnapshot(nowMs),
          signedIn: true,
          credentialCounts: { elevenlabs: 1 },
          credentialModes: { elevenlabs: 'byok' },
          balances: {
            elevenlabs: {
              ok: true,
              isFreeTier: true,
              limitRemaining: 0,
              usageDaily: 10_000,
              label: '0 / 10,000 chars left',
            },
          },
        },
        { nowMs },
      );
      expect(elevenExhausted.state).toBe('exhausted');
      expect(elevenExhausted.remaining).toBe(0);
    });

    it('handles multi-key pooling (2 Groq keys = 2× RPD; 1 key cooling + 1 healthy = ready; both cooling = shortest cooldown)', () => {
      const groqBaseRpd = PROVIDER_RATE_WINDOW_DEFAULTS.groq.rpd;
      const groqModel: Pick<WiresealModel, 'id' | 'resetSchedule' | 'routes'> = {
        id: 'groq/test-model',
        resetSchedule: 'Rolling 24h',
        routes: [
          {
            provider: 'groq',
            upstreamModelId: 'llama-test',
            zeroKyc: false,
            requiresUserCredential: true,
            supportsLogprobs: false,
            probeTrack: 'track-b-behavioral',
            privacyPolicy: 'zdr',
            priority: 1,
          },
        ],
      };

      // 2 Groq keys, 1 key in 429 cooldown -> provider still ready with 2× daily limit!
      const oneCoolingSnap: AccountQuotaSnapshot = {
        ...createEmptyAccountQuotaSnapshot(nowMs),
        signedIn: true,
        credentialCounts: { groq: 2 },
        credentialModes: { groq: 'byok' },
        byProvider: { groq: 10 },
        activeCooldowns: [
          {
            provider: 'groq',
            keyLabel: 'primary',
            reason: 'upstream_429',
            cooldownUntilMs: nowMs + 28_000,
            remainingSeconds: 28,
          },
        ],
      };
      const oneCoolingStatus = computeModelQuotaStatus(groqModel, oneCoolingSnap, { nowMs });
      expect(oneCoolingStatus.state).toBe('ready');
      expect(oneCoolingStatus.limit).toBe(groqBaseRpd * 2);
      expect(oneCoolingStatus.remaining).toBe(groqBaseRpd * 2 - 10);
      expect(oneCoolingStatus.routes[0]?.healthyKeyCount).toBe(1);

      // Both keys in 429 cooldown -> state = 'cooldown' with shortest countdown (14s)
      const bothCoolingSnap: AccountQuotaSnapshot = {
        ...oneCoolingSnap,
        activeCooldowns: [
          {
            provider: 'groq',
            keyLabel: 'primary',
            reason: 'upstream_429',
            cooldownUntilMs: nowMs + 28_000,
            remainingSeconds: 28,
          },
          {
            provider: 'groq',
            keyLabel: 'key-2',
            reason: 'upstream_429',
            cooldownUntilMs: nowMs + 14_000,
            remainingSeconds: 14,
          },
        ],
      };
      const bothCoolingStatus = computeModelQuotaStatus(groqModel, bothCoolingSnap, { nowMs });
      expect(bothCoolingStatus.state).toBe('cooldown');
      expect(bothCoolingStatus.shortestCooldownSeconds).toBe(14);
      expect(formatModelQuotaBadge(bothCoolingStatus, EN_QUOTA_LABELS)).toBe('429 · 14s');
    });

    it('marks tracked daily usage <=20% as low, 100% used as exhausted, and unconnected models with exact missingProviders', () => {
      const nimRpd = PROVIDER_RATE_WINDOW_DEFAULTS['nvidia-nim'].rpd; // 400
      const nimAndGroqModel: Pick<WiresealModel, 'id' | 'resetSchedule' | 'routes'> = {
        id: 'nvidia/strict-byok-test',
        resetSchedule: 'Rolling 24h',
        routes: [
          {
            provider: 'nvidia-nim',
            upstreamModelId: 'nvidia/test',
            zeroKyc: false,
            requiresUserCredential: true,
            supportsLogprobs: false,
            probeTrack: 'track-b-behavioral',
            privacyPolicy: 'upstream-trains',
            priority: 1,
          },
          {
            provider: 'groq',
            upstreamModelId: 'groq/test',
            zeroKyc: false,
            requiresUserCredential: true,
            supportsLogprobs: false,
            probeTrack: 'track-b-behavioral',
            privacyPolicy: 'zdr',
            priority: 2,
          },
        ],
      };

      // Unconnected (even if OpenRouter is connected!) -> exact missingProviders ['nvidia-nim', 'groq']
      const unconnectedStatus = computeModelQuotaStatus(
        nimAndGroqModel,
        {
          ...createEmptyAccountQuotaSnapshot(nowMs),
          signedIn: true,
          credentialCounts: { openrouter: 1 },
          credentialModes: { openrouter: 'oauth' },
        },
        { nowMs },
      );
      expect(unconnectedStatus.state).toBe('needs-setup');
      expect(unconnectedStatus.missingProviders).toEqual(['nvidia-nim', 'groq']);
      expect(unconnectedStatus.missingProviders).not.toContain('openrouter');
      expect(formatModelQuotaBadge(unconnectedStatus, EN_QUOTA_LABELS)).toBe('Needs NVIDIA NIM');

      // <= 20% left (e.g. 320/400 used -> 80/400 left = 20%) -> 'low'
      const lowStatus = computeModelQuotaStatus(
        nimAndGroqModel,
        {
          ...createEmptyAccountQuotaSnapshot(nowMs),
          signedIn: true,
          credentialCounts: { 'nvidia-nim': 1 },
          credentialModes: { 'nvidia-nim': 'byok' },
          byProvider: { 'nvidia-nim': Math.ceil(nimRpd * 0.8) },
        },
        { nowMs },
      );
      expect(lowStatus.state).toBe('low');
      expect(lowStatus.remaining).toBe(nimRpd - Math.ceil(nimRpd * 0.8));

      // Hitting daily limit -> 'exhausted'
      const exhaustedStatus = computeModelQuotaStatus(
        nimAndGroqModel,
        {
          ...createEmptyAccountQuotaSnapshot(nowMs),
          signedIn: true,
          credentialCounts: { 'nvidia-nim': 1 },
          credentialModes: { 'nvidia-nim': 'byok' },
          byProvider: { 'nvidia-nim': nimRpd },
        },
        { nowMs },
      );
      expect(exhaustedStatus.state).toBe('exhausted');
      expect(exhaustedStatus.remaining).toBe(0);
      expect(formatModelQuotaBadge(exhaustedStatus, EN_QUOTA_LABELS)).toBe(
        `0/${nimRpd} · Rolling 24h`,
      );
      expect(
        formatModelQuotaBadge(exhaustedStatus, EN_QUOTA_LABELS, { compact: true }),
      ).toBe('0 left');
    });

    it('aggregates virtual router readiness across liveModels (wireseal/never-stop, wireseal/auto-code)', () => {
      const signedOut = createEmptyAccountQuotaSnapshot(nowMs);
      const vrReady = computeVirtualRouterQuotaStatus(
        'wireseal/never-stop',
        ALL_MODELS,
        signedOut,
        { zdrOnly: false, nowMs },
      );
      expect(vrReady.state).toBe('ready');
      expect(vrReady.readyModelCount).toBeGreaterThan(0);
      expect(vrReady.cloudPoolCount).toBeGreaterThan(0);
      expect(formatVirtualRouterQuotaBadge(vrReady, EN_QUOTA_LABELS)).toBe(
        `${vrReady.readyModelCount} ready`,
      );

      // Under :zdr with 0 ZDR credentials connected, non-ZDR cloud pools are excluded -> needs-setup
      const vrZdrSignedOut = computeVirtualRouterQuotaStatus(
        'wireseal/never-stop',
        ALL_MODELS,
        signedOut,
        { zdrOnly: true, nowMs },
      );
      expect(vrZdrSignedOut.state).toBe('needs-setup');
      expect(vrZdrSignedOut.readyModelCount).toBe(0);
    });
  });

  describe('2. GET /api/account/model-quotas Fast-Path & Signed-In Aggregation', () => {
    it('returns unauthenticated fast-path immediately without waking Neon DB or Better Auth (even with wireseal-lang cookie)', async () => {
      mockNextHeadersState.current = new Headers({
        cookie: 'wireseal-lang=fa; theme=dark',
      });

      const res = await getAccountModelQuotas(
        new Request('https://wireseal.dev/api/account/model-quotas', {
          headers: { cookie: 'wireseal-lang=fa; theme=dark' },
        }),
      );
      expect(res.status).toBe(200);
      expect(res.headers.get('Cache-Control')).toBe(
        'private, no-store, no-cache, must-revalidate',
      );
      expect(res.headers.get('Vary')).toBe('Cookie, Authorization');

      const json = (await res.json()) as AccountQuotaSnapshot;
      expect(json.signedIn).toBe(false);
      expect(json.credentialCounts).toEqual({});
      expect(json.disabledZeroSignupProviders).toEqual([]);
      expect(mockResolveCredentialActor).not.toHaveBeenCalled();
      expect(mockListUserCredentials).not.toHaveBeenCalled();
      expect(mockCreateNeonHttpDb).not.toHaveBeenCalled();
    });

    it('aggregates credentials, pool opt-outs, and Gateway upstreamRateLimits in parallel when signed in', async () => {
      mockNextHeadersState.current = new Headers({
        cookie: 'better-auth.session_token=tok_valid_123',
      });
      mockResolveCredentialActor.mockResolvedValue({
        userId: 'usr_quota_test_1',
        isDemo: false,
      });
      mockReadRuntimeEnvVar.mockImplementation(async (name: string) => {
        if (name === 'WIRESEAL_INTERNAL_SECRET') return 'sec_internal_test';
        if (name === 'NEXT_PUBLIC_API_BASE_URL') return 'https://api.wireseal.dev';
        return undefined;
      });
      mockListUserCredentials.mockResolvedValue([
        {
          id: 'c1',
          provider: 'openrouter',
          keyLabel: 'primary',
          credentialType: 'oauth-openrouter',
          keyHint: 'oauth:1234',
          complianceGate: null,
          complianceAttestedAt: null,
          expiresAt: null,
          updatedAt: new Date(nowMs).toISOString(),
        },
        {
          id: 'c2',
          provider: 'groq',
          keyLabel: 'primary',
          credentialType: 'byok',
          keyHint: 'gsk_...1111',
          complianceGate: null,
          complianceAttestedAt: null,
          expiresAt: null,
          updatedAt: new Date(nowMs).toISOString(),
        },
        {
          id: 'c3',
          provider: 'groq',
          keyLabel: 'backup-2',
          credentialType: 'byok',
          keyHint: 'gsk_...2222',
          complianceGate: null,
          complianceAttestedAt: null,
          expiresAt: null,
          updatedAt: new Date(nowMs).toISOString(),
        },
      ]);

      const gatewayFetch = vi.fn(async (input: string | URL | Request) => {
        const url = String(input);
        if (url.includes('/v1/account/pool-preferences')) {
          return new Response(
            JSON.stringify({ disabledZeroSignupPools: ['aihorde'] }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (url.includes('/v1/account/telemetry')) {
          return new Response(
            JSON.stringify({
              userId: 'usr_quota_test_1',
              day: '2026-12-25',
              daysRequested: 1,
              requestsToday: 8,
              byProvider: { openrouter: 8, groq: 2 },
              activeCooldowns: [
                {
                  provider: 'groq',
                  keyLabel: 'primary',
                  reason: 'upstream_429',
                  cooldownUntilMs: nowMs + 20_000,
                  remainingSeconds: 20,
                },
              ],
              upstreamRateLimits: [
                {
                  provider: 'openrouter',
                  limitRequests: 50,
                  remainingRequests: 42,
                  limitTokens: null,
                  remainingTokens: null,
                  resetAtMs: nowMs + 3_600_000,
                  observedAtMs: nowMs - 1_000,
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return new Response('{}', { status: 404 });
      });
      mockGetGatewayServiceBinding.mockResolvedValue({
        fetch: gatewayFetch as unknown as typeof fetch,
      } as never);

      const res = await getAccountModelQuotas(
        new Request('https://wireseal.dev/api/account/model-quotas'),
      );
      expect(res.status).toBe(200);
      const snap = (await res.json()) as AccountQuotaSnapshot;
      expect(snap.signedIn).toBe(true);
      expect(snap.credentialCounts).toEqual({ openrouter: 1, groq: 2 });
      expect(snap.credentialModes).toEqual({ openrouter: 'oauth', groq: 'byok' });
      expect(snap.disabledZeroSignupProviders).toEqual(['aihorde']);
      expect(snap.byProvider).toEqual({ openrouter: 8, groq: 2 });
      expect(snap.activeCooldowns).toHaveLength(1);
      expect(snap.upstreamRateLimits).toHaveLength(1);
      expect(snap.upstreamRateLimits[0]?.remainingRequests).toBe(42);

      // Also verify /api/keys/telemetry passes upstreamRateLimits through cleanly
      const telemetryRes = await getKeysTelemetry(
        new Request('https://wireseal.dev/api/keys/telemetry?days=1'),
      );
      expect(telemetryRes.status).toBe(200);
      const telemetryJson = (await telemetryRes.json()) as {
        upstreamRateLimits?: Array<{ provider: string; remainingRequests: number | null }>;
      };
      expect(telemetryJson.upstreamRateLimits).toHaveLength(1);
      expect(telemetryJson.upstreamRateLimits?.[0]?.provider).toBe('openrouter');
    });
  });

  describe('3. :never-stop Modifier vs wireseal/never-stop Model UX & Strict Zero-Silent-Swap', () => {
    it('defaults DEFAULT_CHAT_MODIFIERS.neverStop to false and enforces strict Zero-Silent-Swap on concrete models', async () => {
      expect(DEFAULT_CHAT_MODIFIERS.neverStop).toBe(false);
      expect(isVirtualRouterModel('wireseal/never-stop')).toBe(true);
      expect(isVirtualRouterModel('wireseal/auto-code')).toBe(true);
      expect(isVirtualRouterModel('wireseal/reasoning')).toBe(true);
      expect(isVirtualRouterModel('wireseal/vision')).toBe(true);
      expect(isVirtualRouterModel('wireseal/combo/my-stack')).toBe(false);
      expect(isVirtualRouterModel('z-ai/glm-5.3:free')).toBe(false);

      // Never appends redundant :never-stop to virtual routers
      expect(
        buildChatModelSlug('wireseal/never-stop', { ...DEFAULT_CHAT_MODIFIERS, neverStop: true }),
      ).toBe('wireseal/never-stop');
      expect(
        buildChatModelSlug('wireseal/auto-code:never-stop', {
          ...DEFAULT_CHAT_MODIFIERS,
          neverStop: true,
        }),
      ).toBe('wireseal/auto-code');

      // Concrete model with default modifiers -> strict Zero-Silent-Swap (no :never-stop, no X-Wireseal-Never-Stop, no X-Wireseal-Allow-Fallback)
      expect(buildChatModelSlug('z-ai/glm-5.3:free', DEFAULT_CHAT_MODIFIERS)).toBe(
        'z-ai/glm-5.3:free',
      );
      const strictHeaders = buildWiresealChatHeaders({
        apiKey: 'wsl_live_strict',
        threadId: 'thr_strict',
        modifiers: DEFAULT_CHAT_MODIFIERS,
        model: 'z-ai/glm-5.3:free',
      });
      expect(strictHeaders[WIRESEAL_HEADERS.NEVER_STOP]).toBeUndefined();
      expect(strictHeaders[WIRESEAL_HEADERS.ALLOW_FALLBACK]).toBeUndefined();

      // Concrete model with explicit opt-in Fallback (neverStop: true) -> appends :never-stop and sets fallback headers
      expect(
        buildChatModelSlug('z-ai/glm-5.3:free', { ...DEFAULT_CHAT_MODIFIERS, neverStop: true }),
      ).toBe('z-ai/glm-5.3:free:never-stop');

      let capturedModel = '';
      let capturedHeaders: Record<string, string> = {};
      await streamWiresealChat({
        apiBaseUrl: 'https://api.wireseal.dev',
        apiKey: 'wsl_live_strict',
        threadId: 'thr_strict',
        model: 'z-ai/glm-5.3:free',
        messages: [{ role: 'user', content: 'Hello' }],
        modifiers: DEFAULT_CHAT_MODIFIERS,
        fetchImpl: (async (_url: string | URL | Request, init?: RequestInit) => {
          capturedHeaders = (init?.headers ?? {}) as Record<string, string>;
          capturedModel = (JSON.parse(String(init?.body ?? '{}')) as { model?: string }).model ?? '';
          return new Response(
            JSON.stringify({ choices: [{ message: { content: 'Exact model reply' } }] }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          );
        }) as typeof fetch,
      });
      expect(capturedModel).toBe('z-ai/glm-5.3:free');
      expect(capturedHeaders[WIRESEAL_HEADERS.NEVER_STOP]).toBeUndefined();
      expect(capturedHeaders[WIRESEAL_HEADERS.ALLOW_FALLBACK]).toBeUndefined();
    });

    it('hides the redundant Fallback pill on virtual routers and renders localized Fallback (off by default) on concrete models', () => {
      const virtualHtml = renderToStaticMarkup(
        React.createElement(I18nProvider, {
          initialLocale: 'en',
          initialMessages: getServerMessages('en'),
          children: React.createElement(ChatComposer, {
            value: '',
            onChange: () => undefined,
            modifiers: DEFAULT_CHAT_MODIFIERS,
            onToggleModifier: () => undefined,
            isVirtualRouter: true,
            zdrOnlineNotice: false,
            attachment: null,
            onAttachmentChange: () => undefined,
            isStreaming: false,
            onSubmit: () => undefined,
            onStop: () => undefined,
          }),
        }),
      );
      expect(virtualHtml).not.toContain('data-chat-modifier="neverStop"');
      expect(virtualHtml).not.toContain(':never-stop');
      expect(virtualHtml).toContain('data-chat-modifier="zdr"');

      const concreteFaHtml = renderToStaticMarkup(
        React.createElement(I18nProvider, {
          initialLocale: 'fa',
          initialMessages: getServerMessages('fa'),
          children: React.createElement(ChatComposer, {
            value: '',
            onChange: () => undefined,
            modifiers: DEFAULT_CHAT_MODIFIERS,
            onToggleModifier: () => undefined,
            isVirtualRouter: false,
            zdrOnlineNotice: false,
            attachment: null,
            onAttachmentChange: () => undefined,
            isStreaming: false,
            onSubmit: () => undefined,
            onStop: () => undefined,
          }),
        }),
      );
      expect(concreteFaHtml).toContain('data-chat-modifier="neverStop"');
      expect(concreteFaHtml).toContain('aria-pressed="false"');
      expect(concreteFaHtml).toContain('جایگزین خودکار');
    });

    it('renders 1-click "Try with wireseal/never-stop" rescue button on rate-limited or credential-blocked concrete model turns in each supported locale', () => {
      const failedTurn: ChatMessage = {
        id: 'msg_failed_concrete',
        threadId: 'thr_1',
        role: 'assistant',
        modelId: 'groq/llama-4-scout',
        content: '',
        error: 'Groq returned HTTP 429 rate limit.',
        errorContext: {
          code: 'upstream_rate_limited',
          limitType: 'cooldown',
          exhaustedProviders: [
            {
              provider: 'groq',
              reason: 'upstream_429',
              retryAfterSeconds: 22,
              cooldownUntilMs: nowMs + 22_000,
            },
          ],
        },
        createdAt: nowMs,
      };

      for (const locale of SUPPORTED_LOCALES) {
        const messages = getServerMessages(locale);
        expect(messages.chat.retryWithNeverStop).toContain('wireseal/never-stop');
        expect(messages.chat.fallbackToggle.trim().length).toBeGreaterThan(1);
        expect(messages.chat.fallbackTooltip).toContain(':never-stop');
        expect(messages.chat.freeCloud.trim().length).toBeGreaterThan(1);
        expect(messages.chat.quotaNeedsSetup).toContain('{provider}');

        const html = renderToStaticMarkup(
          React.createElement(I18nProvider, {
            initialLocale: locale,
            initialMessages: messages,
            children: React.createElement(ChatTurn, {
              message: failedTurn,
              githubRepoUrl: 'https://github.com/arshiaxbt/wireseal',
              onInspectReceipt: async () => undefined,
              onRetryWithNeverStop: () => undefined,
            }),
          }),
        );
        expect(html).toContain('data-retry-never-stop="true"');
        expect(html).toContain(messages.chat.retryWithNeverStop);
        expect(html).toContain(`href="${locale === 'en' ? '' : '/' + locale}/keys?provider=groq"`);
        expect(html).toContain(messages.extras.connect.connectInKeysTemplate.replace('{provider}', 'Groq'));
      }
    });
  });

  describe('4. Adversarial Review Regression Suite (All 12 High & Medium Fixes)', () => {
    it('Fix #1 & #2: resetAccountQuotas wipes cross-session state, unmount clears demo auth headers without render mutation, and monotonic epochs drop stale concurrent quota/balance responses', async () => {
      vi.stubGlobal('window', globalThis);

      // Render PoolResetHud via SSR/renderToStaticMarkup: must NEVER mutate customAuthHeaders during render
      renderToStaticMarkup(
        React.createElement(I18nProvider, {
          initialLocale: 'en',
          initialMessages: getServerMessages('en'),
          children: React.createElement(PoolResetHud, {
            connectedProviderCount: 1,
            totalProviders: 41,
            credentials: [],
            telemetry: null,
            telemetryAvailable: false,
            authHeaders: () => ({ 'x-wireseal-demo-session': '1' }),
          }),
        }),
      );
      expect(getAccountQuotasStoreStateForTests().customAuthHeaders).toBeUndefined();

      // useEffect registration sets header cleanly and unmount cleanup clears it immediately
      const cleanupDemoHeaders = registerAccountQuotaAuthHeaders({
        'x-wireseal-demo-session': '1',
      });
      expect(getAccountQuotasStoreStateForTests().customAuthHeaders).toEqual({
        'x-wireseal-demo-session': '1',
      });
      cleanupDemoHeaders();
      expect(getAccountQuotasStoreStateForTests().customAuthHeaders).toBeUndefined();

      // Epoch race test: Request 1 (stale slow) vs Request 2 (forced fresh)
      let resolveQuota1!: (res: Response) => void;
      let resolveQuota2!: (res: Response) => void;
      let resolveBalance1!: (res: Response) => void;
      let resolveBalance2!: (res: Response) => void;
      let quotaCallCount = 0;
      let balanceCallCount = 0;

      const mockFetch = vi.fn((input: string | URL | Request) => {
        const url = String(input);
        if (url.includes('/api/account/model-quotas')) {
          quotaCallCount += 1;
          const callNo = quotaCallCount;
          return new Promise<Response>((resolve) => {
            if (callNo === 1) resolveQuota1 = resolve;
            else resolveQuota2 = resolve;
          });
        }
        if (url.includes('/api/credentials/balances')) {
          balanceCallCount += 1;
          const callNo = balanceCallCount;
          return new Promise<Response>((resolve) => {
            if (callNo === 1) resolveBalance1 = resolve;
            else resolveBalance2 = resolve;
          });
        }
        return Promise.resolve(new Response('{}', { status: 404 }));
      });
      vi.stubGlobal('fetch', mockFetch);

      const p1 = invalidateAccountQuotas({ force: true });
      expect(quotaCallCount).toBe(1);

      // Concurrent forced refresh MUST kick off Request 2 immediately instead of awaiting Request 1
      const p2 = invalidateAccountQuotas({ force: true, includeBalances: true });
      expect(quotaCallCount).toBe(2);

      // Resolve Request 2 FIRST (User A with 2 Groq keys)
      resolveQuota2(
        new Response(
          JSON.stringify({
            ...createEmptyAccountQuotaSnapshot(nowMs),
            signedIn: true,
            credentialCounts: { groq: 2, openrouter: 1 },
            credentialModes: { groq: 'byok', openrouter: 'oauth' },
            byProvider: { groq: 12 },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      );
      await p2;
      expect(getAccountQuotasStoreStateForTests().snapshot.credentialCounts.groq).toBe(2);
      expect(balanceCallCount).toBe(1);

      // Force a 2nd concurrent balance refresh before balance #1 resolves
      const b2 = fetchBalancesLazily(true);
      expect(balanceCallCount).toBe(2);

      resolveBalance2(
        new Response(
          JSON.stringify({
            balances: {
              openrouter: {
                ok: true,
                isFreeTier: false,
                limitRemaining: 15,
                usageDaily: 2,
                label: '1,000 RPD Unlocked · $15.00',
              },
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      );
      await b2;
      expect(getAccountQuotasStoreStateForTests().snapshot.balances.openrouter?.isFreeTier).toBe(
        false,
      );

      // Now stale Quota Request 1 and stale Balance Request 1 finish LATE -> both MUST be dropped!
      resolveQuota1(
        new Response(
          JSON.stringify({
            ...createEmptyAccountQuotaSnapshot(nowMs),
            signedIn: true,
            credentialCounts: { groq: 99 },
            credentialModes: { groq: 'byok' },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      );
      resolveBalance1(
        new Response(
          JSON.stringify({
            balances: {
              openrouter: {
                ok: true,
                isFreeTier: true,
                limitRemaining: 0,
                usageDaily: 50,
                label: 'STALE_BALANCE',
              },
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      );
      await p1;
      await Promise.resolve();

      expect(getAccountQuotasStoreStateForTests().snapshot.credentialCounts.groq).toBe(2);
      expect(getAccountQuotasStoreStateForTests().snapshot.balances.openrouter?.label).toBe(
        '1,000 RPD Unlocked · $15.00',
      );

      // Sign-out reset wipes everything cleanly and bumps both epochs
      const beforeReset = getAccountQuotasStoreStateForTests();
      registerAccountQuotaAuthHeaders({ 'x-wireseal-demo-session': '1' });
      resetAccountQuotas();
      const afterReset = getAccountQuotasStoreStateForTests();
      expect(afterReset.quotaEpoch).toBeGreaterThan(beforeReset.quotaEpoch);
      expect(afterReset.balanceEpoch).toBeGreaterThan(beforeReset.balanceEpoch);
      expect(afterReset.hydrated).toBe(false);
      expect(afterReset.cachedBalances).toBeNull();
      expect(afterReset.cachedBalancesAt).toBe(0);
      expect(afterReset.customAuthHeaders).toBeUndefined();
      expect(afterReset.snapshot.signedIn).toBe(false);
      expect(afterReset.snapshot.credentialCounts).toEqual({});
      expect(afterReset.snapshot.balances).toEqual({});

      // Session user transitions trigger invalidation on sign-in and user swap
      const callsBeforeAuth = quotaCallCount;
      syncAccountQuotaSessionUser(null, { isPending: false });
      syncAccountQuotaSessionUser('usr_alpha', { isPending: false });
      expect(quotaCallCount).toBe(callsBeforeAuth + 1);
      syncAccountQuotaSessionUser('usr_beta', { isPending: false });
      expect(quotaCallCount).toBe(callsBeforeAuth + 2);
    });

    it('Fix #3: enforces 24h expiry on resetAtMs===null rate-limit snapshots, keeps multi-key pools ready when 1 key hits remainingRequests===0, and avoids 950/50 unlocked OpenRouter limit bug', () => {
      // 1) 24h expiry when resetAtMs === null
      const staleHeaderStatus = computeProviderQuotaStatus(
        'groq',
        {
          ...createEmptyAccountQuotaSnapshot(nowMs),
          signedIn: true,
          credentialCounts: { groq: 1 },
          credentialModes: { groq: 'byok' },
          byProvider: { groq: 10 },
          upstreamRateLimits: [
            {
              provider: 'groq',
              limitRequests: 400,
              remainingRequests: 0,
              limitTokens: null,
              remainingTokens: null,
              resetAtMs: null,
              observedAtMs: nowMs - (24 * 60 * 60 * 1000 + 1_000),
            },
          ],
        },
        nowMs,
      );
      expect(staleHeaderStatus.state).toBe('ready');
      expect(staleHeaderStatus.source).toBe('tracked-daily');
      expect(staleHeaderStatus.remaining).toBe(390);

      // 2) Multi-key provider (2 Groq keys, 1 cooling + 1 healthy) where Key 1 emitted remainingRequests === 0
      const multiKeyPoolStatus = computeProviderQuotaStatus(
        'groq',
        {
          ...createEmptyAccountQuotaSnapshot(nowMs),
          signedIn: true,
          credentialCounts: { groq: 2 },
          credentialModes: { groq: 'byok' },
          byProvider: { groq: 400 },
          activeCooldowns: [
            {
              provider: 'groq',
              keyLabel: 'primary',
              reason: 'upstream_429',
              cooldownUntilMs: nowMs + 30_000,
              remainingSeconds: 30,
            },
          ],
          upstreamRateLimits: [
            {
              provider: 'groq',
              limitRequests: 400,
              remainingRequests: 0,
              limitTokens: null,
              remainingTokens: null,
              resetAtMs: nowMs + 30_000,
              observedAtMs: nowMs - 500,
            },
          ],
        },
        nowMs,
      );
      expect(multiKeyPoolStatus.healthyKeyCount).toBe(1);
      expect(multiKeyPoolStatus.state).toBe('ready');
      expect(multiKeyPoolStatus.remaining).toBe(400);
      expect(multiKeyPoolStatus.limit).toBe(800);

      // 3) Unlocked OpenRouter with limitRequests === null and remainingRequests: 950 -> 950/1000 (never 950/50!)
      const unlockedOrHeader = computeProviderQuotaStatus(
        'openrouter',
        {
          ...createEmptyAccountQuotaSnapshot(nowMs),
          signedIn: true,
          credentialCounts: { openrouter: 1 },
          credentialModes: { openrouter: 'oauth' },
          balances: {
            openrouter: {
              ok: true,
              isFreeTier: false,
              freeModelDailyRequests: { limit: 1_000, used: 50, remaining: 950, observedAtMs: nowMs },
              limitRemaining: 10,
              usageDaily: 50,
              label: '950/1000 :free',
            },
          },
          upstreamRateLimits: [
            {
              provider: 'openrouter',
              limitRequests: null,
              remainingRequests: 950,
              limitTokens: null,
              remainingTokens: null,
              resetAtMs: nowMs + 3_600_000,
              observedAtMs: nowMs - 1_000,
            },
          ],
        },
        nowMs,
      );
      expect(unlockedOrHeader.remaining).toBe(950);
      expect(unlockedOrHeader.limit).toBe(1_000);
    });

    it('Fix #4: /chat mobile header stays uncluttered with viewport-safe popovers and zero duplicate quota/mint pills', () => {
      const chatWorkspaceSrc = readFileSync(
        join(process.cwd(), 'src/components/chat-workspace.tsx'),
        'utf8',
      );
      // Model picker flex track truncates cleanly on narrow mobile viewports
      expect(chatWorkspaceSrc).toContain('min-w-0 flex-1 max-w-[260px]');
      expect(chatWorkspaceSrc).toContain('w-full min-w-0 max-w-full');
      expect(chatWorkspaceSrc.match(/<FloatingPanel/g)).toHaveLength(2);
      const floating = readFileSync(
        join(process.cwd(), 'src/components/animated-panels.tsx'),
        'utf8',
      );
      expect(floating).toContain('window.visualViewport');
      expect(floating).toContain('createPortal');
      expect(floating).toContain('Math.min(start, right - node.offsetWidth)');
      // Decluttered header has no redundant quotaPopover or duplicate Mint chat key button
      expect(chatWorkspaceSrc).not.toContain('quotaPopoverOpen');
      expect(chatWorkspaceSrc).not.toContain('readyExplainBanner');
    });

    it('Fix #5: PoolResetHud filters expired non-refreshable keys, merges unhydrated BYOK counts, styles needs-setup non-green, and trusts cleared empty telemetry cooldowns', () => {
      // Unhydrated snapshot (credentialCounts = {}) + 1 valid Groq BYOK + 1 expired OrcaRouter OAuth + 1 expired Cloudflare BYOK
      const unhydratedSnap: AccountQuotaSnapshot = {
        ...createEmptyAccountQuotaSnapshot(nowMs),
        signedIn: true,
        disabledZeroSignupProviders: ['aihorde', 'blockrun', 'kilo-gateway'],
        activeCooldowns: [
          {
            provider: 'groq',
            keyLabel: 'primary',
            reason: 'upstream_429',
            cooldownUntilMs: nowMs + 25_000,
            remainingSeconds: 25,
          },
        ],
      };

      const quotas = buildPoolHudProviderQuotas({
        credentials: [
          {
            id: 'cred_groq_valid',
            provider: 'groq',
            keyLabel: 'primary',
            credentialType: 'byok',
            keyHint: 'gsk_...abcd',
            expiresAt: null,
          },
          {
            id: 'cred_orca_expired',
            provider: 'orcarouter',
            keyLabel: 'primary',
            credentialType: 'oauth-orcarouter',
            keyHint: 'oauth:orca',
            expiresAt: new Date(nowMs - 60_000).toISOString(),
          },
          {
            id: 'cred_cf_expired_byok',
            provider: 'cloudflare-workers-ai',
            keyLabel: 'primary',
            credentialType: 'byok',
            keyHint: 'cf_...9999',
            expiresAt: new Date(nowMs - 60_000).toISOString(),
          },
        ],
        quotaSnapshot: unhydratedSnap,
        telemetry: {
          byProvider: { groq: 15 },
          activeCooldowns: [], // Cooldowns were just cleared!
        },
        telemetryAvailable: true,
        evalNowMs: nowMs,
      });

      // Expired OrcaRouter & expired Cloudflare BYOK are excluded; Groq BYOK has 400 - 15 = 385/400 (NOT Free Cloud, NOT stale cooldown!)
      expect(quotas.map((q) => q.provider)).toEqual(['groq']);
      expect(quotas[0]?.state).toBe('ready');
      expect(quotas[0]?.accessMethod).toBe('byok');
      expect(quotas[0]?.remaining).toBe(385);
      expect(quotas[0]?.limit).toBe(400);

      const hudHtml = renderToStaticMarkup(
        React.createElement(I18nProvider, {
          initialLocale: 'fa',
          initialMessages: getServerMessages('fa'),
          children: React.createElement(PoolResetHud, {
            connectedProviderCount: 1,
            totalProviders: 41,
            credentials: [
              {
                id: 'cred_groq_valid',
                provider: 'groq',
                keyLabel: 'primary',
                credentialType: 'byok',
                keyHint: 'gsk_...abcd',
                expiresAt: null,
              },
              {
                id: 'cred_orca_expired',
                provider: 'orcarouter',
                keyLabel: 'primary',
                credentialType: 'oauth-orcarouter',
                keyHint: 'oauth:orca',
                expiresAt: '2020-01-01T00:00:00.000Z',
              },
            ],
            telemetry: null,
            telemetryAvailable: false,
            authHeaders: () => ({}),
            defaultExpanded: true,
          }),
        }),
      );
      expect(hudHtml).toContain('400/400');
      expect(hudHtml).not.toContain('OrcaRouter');
      expect(hudHtml).toContain('href="/fa/keys?provider=groq"');

      const collapsedHtml = renderToStaticMarkup(
        React.createElement(I18nProvider, {
          initialLocale: 'en',
          initialMessages: getServerMessages('en'),
          children: React.createElement(PoolResetHud, {
            connectedProviderCount: 1,
            totalProviders: 41,
            credentials: [
              {
                id: 'cred_groq_valid',
                provider: 'groq',
                keyLabel: 'primary',
                credentialType: 'byok',
                keyHint: 'gsk_...abcd',
                expiresAt: null,
              },
            ],
            telemetry: null,
            telemetryAvailable: false,
            authHeaders: () => ({}),
          }),
        }),
      );
      expect(collapsedHtml).toContain('1 source ready');
    });

    it('Fix #6: cloudflare-workers-ai uses real tracked daily req usage instead of hardcoded 10K neurons and preserves multi-route req failover aggregation', () => {
      const snap: AccountQuotaSnapshot = {
        ...createEmptyAccountQuotaSnapshot(nowMs),
        signedIn: true,
        credentialCounts: { 'cloudflare-workers-ai': 1, clod: 1 },
        credentialModes: { 'cloudflare-workers-ai': 'byok', clod: 'byok' },
        byProvider: { 'cloudflare-workers-ai': 30, clod: 5 },
        balances: {
          'cloudflare-workers-ai': {
            ok: true,
            isFreeTier: true,
            limitRemaining: 10_000,
            usageDaily: null,
            label: '10,000 Neurons/day free',
          },
        },
      };

      const cfStatus = computeProviderQuotaStatus('cloudflare-workers-ai', snap, nowMs);
      expect(cfStatus.unit).toBe('req');
      expect(cfStatus.source).toBe('tracked-daily');
      expect(cfStatus.limit).toBe(500);
      expect(cfStatus.remaining).toBe(470);

      // Multi-route image model [cloudflare-workers-ai (470/500 req), clod (45/50 req)] aggregates both req pools (515/550 req)
      const fluxMedia =
        MEDIA_MODELS.find((m) => m.id === 'black-forest-labs/flux-2-dev') ?? {
          id: 'black-forest-labs/flux-2-dev',
          resetSchedule: '00:00 UTC' as const,
          routes: [
            {
              provider: 'cloudflare-workers-ai' as const,
              upstreamModelId: '@cf/black-forest-labs/flux-2-dev',
              zeroKyc: false,
              requiresUserCredential: true,
              privacyPolicy: 'zdr' as const,
              priority: 1,
            },
            {
              provider: 'clod' as const,
              upstreamModelId: 'flux-2-dev',
              zeroKyc: true,
              requiresUserCredential: true,
              privacyPolicy: 'zdr' as const,
              priority: 2,
            },
          ],
        };

      const fluxQuota = computeMediaModelQuotaStatus(fluxMedia, snap, { nowMs });
      expect(fluxQuota.unit).toBe('req');
      expect(fluxQuota.remaining).toBe(470 + 45);
      expect(fluxQuota.limit).toBe(500 + 50);
    });

    it('Fix #7: wireseal/combo/* behaves consistently with isVirtualRouterModel/buildChatModelSlug and switching models resets modifiers.neverStop to false', () => {
      expect(isVirtualRouterModel('wireseal/combo/team-stack')).toBe(false);
      expect(
        buildChatModelSlug('wireseal/combo/team-stack', {
          ...DEFAULT_CHAT_MODIFIERS,
          neverStop: false,
        }),
      ).toBe('wireseal/combo/team-stack');
      expect(
        buildChatModelSlug('wireseal/combo/team-stack', {
          ...DEFAULT_CHAT_MODIFIERS,
          neverStop: true,
        }),
      ).toBe('wireseal/combo/team-stack:never-stop');

      const comboFallbackHeaders = buildWiresealChatHeaders({
        apiKey: 'wsl_live_combo',
        threadId: 'thr_combo',
        modifiers: { ...DEFAULT_CHAT_MODIFIERS, neverStop: true },
        model: 'wireseal/combo/team-stack:never-stop',
      });
      expect(comboFallbackHeaders[WIRESEAL_HEADERS.NEVER_STOP]).toBe('true');
      expect(comboFallbackHeaders[WIRESEAL_HEADERS.ALLOW_FALLBACK]).toBe('true');

      // Model switch resets neverStop while preserving user privacy/search modifiers
      const switched = resetNeverStopOnModelSwitch({
        ...DEFAULT_CHAT_MODIFIERS,
        neverStop: true,
        zdr: true,
        redact: true,
      });
      expect(switched.neverStop).toBe(false);
      expect(switched.zdr).toBe(true);
      expect(switched.redact).toBe(true);

      const chatWorkspaceSrc = readFileSync(
        join(process.cwd(), 'src/components/chat-workspace.tsx'),
        'utf8',
      );
      expect(chatWorkspaceSrc).not.toContain(".startsWith('wireseal/')");
      expect(chatWorkspaceSrc).toContain('!isVirtualRouterModel(msg.modelId ?? selectedModelId)');
    });

    it('Fix #8: /chat local cooldown overlay preserves per-key labels on multi-key pools without fabricating primary slots and enables 1s countdown ticking', () => {
      const baseCooldowns = [
        {
          provider: 'groq',
          keyLabel: 'backup-2',
          reason: 'upstream_429',
          cooldownUntilMs: nowMs + 20_000,
          remainingSeconds: 20,
        },
      ];

      // Telemetry refresh with backup-2 AND keyless 429 error context must NOT fabricate a second 'primary' slot
      const merged = mergeActiveCooldownOverlays(
        baseCooldowns,
        [
          {
            provider: 'groq',
            keyLabel: 'backup-2',
            reason: 'upstream_429',
            cooldownUntilMs: nowMs + 22_000,
          },
          {
            provider: 'groq',
            keyLabel: null,
            reason: 'upstream_429',
            cooldownUntilMs: nowMs + 24_000,
          },
        ],
        nowMs,
      );
      expect(merged).toHaveLength(1);
      expect(merged[0]?.keyLabel).toBe('backup-2');
      expect(merged[0]?.cooldownUntilMs).toBe(nowMs + 24_000);

      const twoKeySnap: AccountQuotaSnapshot = {
        ...createEmptyAccountQuotaSnapshot(nowMs),
        signedIn: true,
        credentialCounts: { groq: 2 },
        credentialModes: { groq: 'byok' },
        activeCooldowns: merged,
      };
      const groqStatus = computeProviderQuotaStatus('groq', twoKeySnap, nowMs);
      expect(groqStatus.healthyKeyCount).toBe(1);
      expect(groqStatus.state).toBe('ready');

      // Signed-out pasted wsl_live_ key with local 429 overlay triggers 1s countdown ticker
      const signedOutLocalCooldownSnap: AccountQuotaSnapshot = {
        ...createEmptyAccountQuotaSnapshot(nowMs),
        activeCooldowns: mergeActiveCooldownOverlays(
          [],
          [
            {
              provider: 'openrouter',
              keyLabel: null,
              reason: 'upstream_429',
              cooldownUntilMs: nowMs + 15_000,
            },
          ],
          nowMs,
        ),
      };
      expect(hasActiveTickingCooldown(signedOutLocalCooldownSnap, nowMs)).toBe(true);
    });

    it('Fix #9: virtual router filters connected providers out of missingProviders, populates unconnected Get Key routes under :zdr or cloud opt-out, and handles empty/offline catalogs cleanly', () => {
      // 1) Signed-out :zdr on wireseal/never-stop -> zdrBlocked is FALSE, routes has actionable unconnected ZDR providers
      const signedOut = createEmptyAccountQuotaSnapshot(nowMs);
      const vrZdrSignedOut = computeVirtualRouterQuotaStatus(
        'wireseal/never-stop',
        ALL_MODELS,
        signedOut,
        { zdrOnly: true, nowMs },
      );
      expect(vrZdrSignedOut.state).toBe('needs-setup');
      expect(vrZdrSignedOut.zdrBlocked).toBe(false);
      expect(vrZdrSignedOut.routes.length).toBeGreaterThan(0);
      expect(vrZdrSignedOut.routes.every((r) => r.accessMethod === 'unconnected')).toBe(true);
      expect(formatVirtualRouterQuotaBadge(vrZdrSignedOut, EN_QUOTA_LABELS)).not.toBe(
        'No ZDR route',
      );

      // 2) Signed-in user opted out of all 3 zero-signup pools with OpenRouter ALREADY connected (and exhausted)
      const connectedExhaustedOrSnap: AccountQuotaSnapshot = {
        ...createEmptyAccountQuotaSnapshot(nowMs),
        signedIn: true,
        credentialCounts: { openrouter: 1 },
        credentialModes: { openrouter: 'oauth' },
        byProvider: { openrouter: 50 },
        disabledZeroSignupProviders: ['aihorde', 'blockrun', 'kilo-gateway'],
      };
      const vrExhaustedOr = computeVirtualRouterQuotaStatus(
        'wireseal/never-stop',
        ALL_MODELS,
        connectedExhaustedOrSnap,
        { zdrOnly: false, nowMs },
      );
      expect(vrExhaustedOr.missingProviders).not.toContain('openrouter');
      expect(vrExhaustedOr.routes.length).toBeGreaterThan(1);

      // 3) Empty unhydrated model list & all-offline model routes never falsely print "No ZDR route" or "0 left"
      const vrEmpty = computeVirtualRouterQuotaStatus('wireseal/never-stop', [], signedOut, {
        zdrOnly: false,
        nowMs,
      });
      expect(formatVirtualRouterQuotaBadge(vrEmpty, EN_QUOTA_LABELS)).toBe('Checking...');

      const offlineModel: Pick<WiresealModel, 'id' | 'resetSchedule' | 'routes'> = {
        id: 'test/offline-only',
        resetSchedule: '00:00 UTC',
        routes: [
          {
            provider: 'groq',
            upstreamModelId: 'llama-offline',
            zeroKyc: false,
            requiresUserCredential: true,
            supportsLogprobs: false,
            probeTrack: 'track-b-behavioral',
            privacyPolicy: 'zdr',
            priority: 1,
          },
        ],
      };
      const offlineStatus = computeModelQuotaStatus(
        offlineModel,
        { ...signedOut, offlineProviders: ['groq'] },
        { zdrOnly: false, nowMs },
      );
      expect(offlineStatus.allOffline).toBe(true);
      expect(formatModelQuotaBadge(offlineStatus, EN_QUOTA_LABELS)).toBe('Offline');
    });

    it.each(['fish-audio', 'cartesia', 'elevenlabs', 'inworld'] as const)(
      'does not use monthly allowance units as the denominator of a live request counter for %s', (provider) => {
        const snapshot: AccountQuotaSnapshot = {
          ...createEmptyAccountQuotaSnapshot(nowMs),
          signedIn: true,
          credentialCounts: { [provider]: 1 },
          upstreamRateLimits: [{
            provider, limitRequests: null, remainingRequests: 6, limitTokens: null, remainingTokens: null,
            resetAtMs: nowMs + 60_000, observedAtMs: nowMs,
          }],
        };
        expect(computeProviderQuotaStatus(provider, snapshot, nowMs)).toMatchObject({
          state: 'ready', unit: 'req', remaining: 6, limit: null, source: 'live-header',
        });
      },
    );

    it('never subtracts daily HTTP requests from monthly or fair-use media allowances', () => {
      const mediaSnap: AccountQuotaSnapshot = {
        ...createEmptyAccountQuotaSnapshot(nowMs),
        signedIn: true,
        credentialCounts: {
          inworld: 1,
          'fish-audio': 1,
          cartesia: 1,
          elevenlabs: 1,
        },
        credentialModes: {
          inworld: 'byok',
          'fish-audio': 'byok',
          cartesia: 'byok',
          elevenlabs: 'byok',
        },
        // 85 HTTP requests today on Inworld must NOT mark 70 min/mo exhausted!
        byProvider: {
          inworld: 85,
          'fish-audio': 40,
          cartesia: 15,
          elevenlabs: 12,
        },
      };

      const inworldStatus = computeProviderQuotaStatus('inworld', mediaSnap, nowMs);
      expect(inworldStatus.state).toBe('ready');
      expect(inworldStatus.unit).toBe('minutes');
      expect(inworldStatus.remaining).toBeNull();
      expect(inworldStatus.limit).toBeNull();
      expect(inworldStatus.usedToday).toBe(85);
      expect(inworldStatus.balanceLabel).toBe('70m/mo');

      const fishStatus = computeProviderQuotaStatus('fish-audio', mediaSnap, nowMs);
      expect(fishStatus.state).toBe('ready');
      expect(fishStatus).toMatchObject({ remaining: null, limit: null, unit: 'req', balanceLabel: null });
      const fish = MEDIA_MODELS.find((m) => m.id === 'fish-audio/s3-pro-free')!;
      const status = computeMediaModelQuotaStatus(fish, mediaSnap, { nowMs });
      expect(formatModelQuotaBadge(status, EN_QUOTA_LABELS)).toBe(EN_QUOTA_LABELS.quotaReady);
      expect(status.resetSchedule).toBe('Fair use');
      expect(computeMediaModelQuotaStatus(fish, mediaSnap, { nowMs, zdrOnly: true }).zdrBlocked).toBe(true);

      const inworldMedia: Pick<WiresealMediaModel, 'id' | 'resetSchedule' | 'routes'> = {
        id: 'inworld/tts-1.5-max',
        resetSchedule: 'Monthly Reset',
        routes: [
          {
            provider: 'inworld',
            upstreamModelId: 'inworld-tts-1.5-max',
            zeroKyc: false,
            requiresUserCredential: true,
            privacyPolicy: 'upstream-logs-no-train',
            priority: 1,
          },
        ],
      };
      const inworldModelQuota = computeMediaModelQuotaStatus(inworldMedia, mediaSnap, { nowMs });
      expect(inworldModelQuota.state).toBe('ready');
      expect(inworldModelQuota.isFreeCloudOnly).toBe(false);
      expect(formatModelQuotaBadge(inworldModelQuota, EN_QUOTA_LABELS)).toBe('70m/mo');
      expect(formatModelQuotaBadge(inworldModelQuota, EN_QUOTA_LABELS, { compact: true })).toBe(
        '70m/mo',
      );
    });

    it('Fix #11: preserves zero-signup-cloud credentialModes as Free Cloud and rejects expired plain BYOK rows even on refreshable OAuth providers', async () => {
      mockNextHeadersState.current = new Headers({
        cookie: 'better-auth.session_token=tok_fix11',
      });
      mockResolveCredentialActor.mockResolvedValue({
        userId: 'usr_fix11',
        isDemo: false,
      });
      mockListUserCredentials.mockResolvedValue([
        {
          id: 'c_horde_cloud',
          provider: 'aihorde',
          keyLabel: 'primary',
          credentialType: 'zero-signup-cloud',
          keyHint: '0000...0000',
          complianceGate: 'open_volunteer_workers',
          complianceAttestedAt: new Date(nowMs).toISOString(),
          expiresAt: null,
          updatedAt: new Date(nowMs).toISOString(),
        },
        {
          id: 'c_cf_expired_byok',
          provider: 'cloudflare-workers-ai',
          keyLabel: 'primary',
          credentialType: 'byok',
          keyHint: 'cf_...dead',
          complianceGate: null,
          complianceAttestedAt: null,
          expiresAt: '2020-01-01T00:00:00.000Z',
          updatedAt: new Date(nowMs).toISOString(),
        },
        {
          id: 'c_kilo_refreshable_oauth',
          provider: 'kilo-gateway',
          keyLabel: 'primary',
          credentialType: 'oauth-kilo',
          keyHint: 'oauth:kilo',
          complianceGate: null,
          complianceAttestedAt: null,
          expiresAt: '2020-01-01T00:00:00.000Z',
          updatedAt: new Date(nowMs).toISOString(),
        },
      ]);

      const res = await getAccountModelQuotas(
        new Request('https://wireseal.dev/api/account/model-quotas'),
      );
      expect(res.status).toBe(200);
      const snap = (await res.json()) as AccountQuotaSnapshot;

      // Expired BYOK on cloudflare-workers-ai is NOT exempted, while refreshable OAuth on kilo-gateway IS exempted
      expect(snap.credentialCounts['cloudflare-workers-ai']).toBeUndefined();
      expect(snap.credentialCounts['kilo-gateway']).toBe(1);
      expect(snap.credentialModes['kilo-gateway']).toBe('oauth');

      // Explicit zero-signup-cloud row stays classified as Free Cloud instead of BYOK + tracked-daily
      expect(snap.credentialCounts.aihorde).toBe(1);
      expect(snap.credentialModes.aihorde).toBe('zero-signup-cloud');
      const hordeQuota = computeProviderQuotaStatus('aihorde', snap, nowMs);
      expect(hordeQuota.accessMethod).toBe('zero-signup-cloud');
      expect(hordeQuota.source).toBe('free-cloud');
    });

    it('Fix #12: guards handleRetryWithNeverStop with synchronous retryingRef lock to block double-click duplicate turns', () => {
      const chatWorkspaceSrc = readFileSync(
        join(process.cwd(), 'src/components/chat-workspace.tsx'),
        'utf8',
      );
      const fnStart = chatWorkspaceSrc.indexOf('async function handleRetryWithNeverStop');
      expect(fnStart).toBeGreaterThan(0);
      const fnSlice = chatWorkspaceSrc.slice(fnStart, fnStart + 1800);
      const guardIdx = fnSlice.indexOf('if (retryingRef.current || isStreaming');
      const lockIdx = fnSlice.indexOf('retryingRef.current = true;');
      const reconstructIdx = fnSlice.indexOf('await reconstructPendingImageFromMessage');
      const deleteIdx = fnSlice.indexOf('await deleteMessage');
      const unlockIdx = fnSlice.indexOf('retryingRef.current = false;');

      expect(guardIdx).toBeGreaterThan(0);
      expect(lockIdx).toBeGreaterThan(guardIdx);
      expect(reconstructIdx).toBeGreaterThan(lockIdx);
      expect(deleteIdx).toBeGreaterThan(reconstructIdx);
      expect(unlockIdx).toBeGreaterThan(deleteIdx);
    });
  });
});
