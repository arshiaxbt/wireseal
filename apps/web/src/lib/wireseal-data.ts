// SPDX-License-Identifier: AGPL-3.0-only
import { createNeonHttpDb, createReceiptStore } from '@wireseal/db';
import {
  ALL_MODELS,
  ELITE_MODELS,
  IncidentRecordSchema,
  ModelHealthSnapshotV1Schema,
  ModelStatusRecordSchema,
  OPTIONAL_BYOK_MODELS,
  PROVIDER_LIST,
  QuantizationSummarySchema,
  SEMANTIC_ALIASES,
  UPSTREAM_PROVIDER_IDS,
  WiresealReceiptSchema,
  ZERO_SIGNUP_CLOUD_PROVIDER_SET,
  createEmptyPassiveModelMetrics,
  type Ed25519PublicJwk,
  type HourlyMetricBucket,
  type IncidentRecord,
  type ModelHealthEntry,
  type ModelHealthSnapshotV1,
  type ModelHealthState,
  type ModelStatusRecord,
  type PassiveModelMetrics,
  type ProviderMetadata,
  type QuantizationSummary,
  type QuotaSource,
  type SemanticAlias,
  type StoredCheckpoint,
  type TrustScoreBreakdown,
  type UpstreamProviderId,
  type VerificationState,
  type WiresealJwks,
  type WiresealModel,
  type WiresealReceipt,
} from '@wireseal/shared';
import type { IntegrityRoute } from '@/components/observatory-integrity';
import {
  getCloudflareEnv,
  getCloudflareExecutionContext,
  readRuntimeEnvVar,
  type WiresealCloudflareEnv,
} from './runtime-env';
import { getPublicApiBaseUrl } from './utils';

export const KV_MODELS_STATUS_KEY = 'models:status:latest';
export const KV_MODELS_HEALTH_KEY = 'models:health:v1';
export const KV_CATALOG_LIVE_KEY = 'catalog:live:v2';
export const KV_PROVIDER_OUTAGES_KEY = 'provider:outage:v1';
export const KV_QUARANTINE_INCIDENTS_KEY = 'quarantine:incidents:v1';
const KV_QUARANTINE_INCIDENTS_TTL_SECONDS = 600;
const MAX_QUARANTINE_INCIDENTS_CACHE_LIMIT = 50;
const QUARANTINE_PG_TIMEOUT_MS = 400;

const DIRECTORY_FRESH_TTL_MS = 60_000;
const DIRECTORY_STALE_TTL_MS = 600_000;
const JWKS_CACHE_TTL_MS = 5 * 60_000;
const JWKS_EMPTY_CACHE_TTL_MS = 15_000;

const KNOWN_UPSTREAM_PROVIDER_IDS = new Set<string>(UPSTREAM_PROVIDER_IDS);

declare global {
  var __wiresealDirectoryCache:
    | { readonly data: WiresealDirectoryPayload; readonly fetchedAt: number }
    | undefined;
  var __wiresealDirectoryRetryAfterMs: number | undefined;
  var __wiresealJwksCache:
    | { readonly jwks: WiresealJwks; readonly fetchedAt: number; readonly ttlMs: number }
    | undefined;
}

export interface EnrichedModelEntry {
  /** Top-level parity fields matching Gateway `/v1/models` (`id`) and `/v1/status` (`modelId`). */
  readonly id: string;
  readonly modelId: string;
  readonly model: WiresealModel;
  readonly aliasIds: readonly string[];
  readonly activeProvider: UpstreamProviderId;
  readonly quotaBadge: 'PKCE' | 'BYOK';
  readonly quotaSource: QuotaSource;
  readonly liveAvailable: boolean;
  readonly verificationState: VerificationState;
  readonly healthState?: ModelHealthState;
  readonly prunedReason?: string | null;
  readonly healthyRoutes?: number;
  readonly offlineRouteKeys?: readonly string[];
  readonly trustScore: TrustScoreBreakdown | null;
  readonly passive: PassiveModelMetrics;
  readonly hourly24h: readonly HourlyMetricBucket[];
  readonly quantization: QuantizationSummary | null;
  readonly latestReceiptId: string | null;
  readonly latestReceiptAt: string | null;
  /** Strictly real persisted receipts from D1 / Gateway; `null` when none exist. */
  readonly latestReceipt: WiresealReceipt | null;
}

export interface SlimModelDynamicState {
  readonly id: string;
  readonly activeProvider: UpstreamProviderId;
  readonly liveAvailable: boolean;
  readonly verificationState: VerificationState;
  readonly healthState?: ModelHealthState;
  readonly prunedReason?: string | null;
  readonly healthyRoutes?: number;
  readonly offlineRouteKeys?: readonly string[];
  readonly trustScore: TrustScoreBreakdown | null;
  readonly passive: PassiveModelMetrics;
  readonly hourly24h: readonly HourlyMetricBucket[];
  readonly quantization: QuantizationSummary | null;
  readonly latestReceiptId: string | null;
  readonly latestReceiptAt: string | null;
  readonly latestReceipt: WiresealReceipt | null;
}

export interface SlimWiresealDirectoryPayload {
  readonly source: WiresealDirectoryPayload['source'];
  readonly generatedAt: string;
  readonly keyId: string | null;
  readonly jwks: WiresealJwks;
  readonly checkpoint: StoredCheckpoint | null;
  readonly modelStates: readonly SlimModelDynamicState[];
  readonly incidentsLoaded?: boolean;
  readonly incidents: readonly IncidentRecord[];
  readonly offlineProviders: readonly UpstreamProviderId[];
}

const SLIM_PAYLOAD_CACHE = new WeakMap<WiresealDirectoryPayload, SlimWiresealDirectoryPayload>();

/**
 * Strips compile-time static model/provider/alias catalogs and duplicated tier subsets before
 * serializing across RSC Flight (rehydrated in <1ms inside AppProviders from @wireseal/shared).
 */
export function toSlimDirectoryPayload(
  full: WiresealDirectoryPayload,
): SlimWiresealDirectoryPayload {
  const cached = SLIM_PAYLOAD_CACHE.get(full);
  if (cached) return cached;

  const slim: SlimWiresealDirectoryPayload = {
    source: full.source,
    generatedAt: full.generatedAt,
    keyId: full.keyId,
    jwks: full.jwks,
    checkpoint: full.checkpoint,
    modelStates: full.models.map((entry) => ({
      id: entry.model.id,
      activeProvider: entry.activeProvider,
      liveAvailable: entry.liveAvailable,
      verificationState: entry.verificationState,
      ...(entry.healthState !== undefined ? { healthState: entry.healthState } : {}),
      ...(entry.prunedReason !== undefined ? { prunedReason: entry.prunedReason } : {}),
      ...(entry.healthyRoutes !== undefined ? { healthyRoutes: entry.healthyRoutes } : {}),
      ...(entry.offlineRouteKeys && entry.offlineRouteKeys.length > 0
        ? { offlineRouteKeys: entry.offlineRouteKeys }
        : {}),
      trustScore: entry.trustScore,
      passive: entry.passive,
      hourly24h: entry.hourly24h,
      quantization: entry.quantization,
      latestReceiptId: entry.latestReceiptId,
      latestReceiptAt: entry.latestReceiptAt,
      latestReceipt: entry.latestReceipt,
    })),
    incidentsLoaded: full.incidentsLoaded ?? false,
    incidents: full.incidents,
    offlineProviders: full.offlineProviders,
  };
  SLIM_PAYLOAD_CACHE.set(full, slim);
  return slim;
}

export interface WiresealDirectoryPayload {
  readonly source: 'kv-snapshot' | 'catalog-live' | 'gateway-live' | 'static-catalog';
  readonly generatedAt: string;
  readonly keyId: string | null;
  readonly jwks: WiresealJwks;
  readonly checkpoint: StoredCheckpoint | null;
  /** Complete curated LLM roster across zero-card recurring providers (ordered by popularityRank). */
  readonly models: readonly EnrichedModelEntry[];
  /** Tier 1 — 1-Click OpenRouter Free PKCE models. */
  readonly eliteModels: readonly EnrichedModelEntry[];
  /** Zero-Card Free BYOK models (100% truly $0.00 recurring). */
  readonly optionalByokModels: readonly EnrichedModelEntry[];
  readonly providers: readonly ProviderMetadata[];
  readonly aliases: readonly SemanticAlias[];
  readonly incidentsLoaded?: boolean;
  readonly incidents: readonly IncidentRecord[];
  readonly recentReceipts: readonly WiresealReceipt[];
  readonly offlineProviders: readonly UpstreamProviderId[];
}

function aliasesForModel(modelId: string): string[] {
  return SEMANTIC_ALIASES.filter((a) => a.targetModelId === modelId).map((a) => a.id);
}

function deriveQuotaInfo(
  model: WiresealModel,
  activeProviderOverride?: UpstreamProviderId,
  receiptQuotaSource?: QuotaSource | null,
): {
  readonly activeProvider: UpstreamProviderId;
  readonly quotaBadge: 'PKCE' | 'BYOK';
  readonly quotaSource: QuotaSource;
} {
  const activeProvider: UpstreamProviderId =
    activeProviderOverride ?? model.routes[0]?.provider ?? 'openrouter';
  if (model.accessMode === 'openrouter-free' || activeProvider === 'openrouter') {
    return { activeProvider, quotaBadge: 'PKCE', quotaSource: 'oauth-openrouter' };
  }
  if (activeProvider === 'bazaarlink') {
    return { activeProvider, quotaBadge: 'PKCE', quotaSource: 'oauth-bazaarlink' };
  }
  if (activeProvider === 'orcarouter') {
    return { activeProvider, quotaBadge: 'PKCE', quotaSource: 'oauth-orcarouter' };
  }
  if (activeProvider === 'kilo-gateway' && receiptQuotaSource === 'oauth-kilo') {
    return { activeProvider, quotaBadge: 'PKCE', quotaSource: 'oauth-kilo' };
  }
  if (ZERO_SIGNUP_CLOUD_PROVIDER_SET.has(activeProvider)) {
    return { activeProvider, quotaBadge: 'BYOK', quotaSource: 'zero-signup-cloud' };
  }
  return { activeProvider, quotaBadge: 'BYOK', quotaSource: 'byok' };
}

function isValidJwks(raw: unknown): raw is WiresealJwks {
  if (!raw || typeof raw !== 'object') return false;
  const keys = (raw as { keys?: unknown }).keys;
  if (!Array.isArray(keys)) return false;
  return keys.every((item): item is Ed25519PublicJwk => {
    if (!item || typeof item !== 'object') return false;
    const jwk = item as Partial<Ed25519PublicJwk>;
    return (
      jwk.kty === 'OKP' &&
      jwk.crv === 'Ed25519' &&
      typeof jwk.x === 'string' &&
      jwk.x.length > 0 &&
      typeof jwk.kid === 'string' &&
      jwk.kid.length > 0
    );
  });
}

async function fetchPublicJwksUncached(
  cfEnvInput?: WiresealCloudflareEnv | null,
): Promise<WiresealJwks> {
  const cfEnv = cfEnvInput !== undefined ? cfEnvInput : await getCloudflareEnv();

  // 1. Prefer zero-hop Cloudflare VERIFIER service binding
  if (cfEnv?.VERIFIER && typeof cfEnv.VERIFIER.fetch === 'function') {
    try {
      const res = await cfEnv.VERIFIER.fetch(
        new Request('https://verifier.internal/.well-known/wireseal-jwks.json', {
          method: 'GET',
          redirect: 'manual',
          headers: { Accept: 'application/json' },
        }),
      );
      if (res.ok) {
        const json: unknown = await res.json();
        if (isValidJwks(json)) {
          return json;
        }
      }
    } catch {
      // Fall through cleanly to public Gateway JWKS
    }
  }

  // 2. Fallback to public Gateway JWKS endpoints (`/.well-known/wireseal-jwks.json` then `/v1/jwks`)
  const offlineDemo = await readRuntimeEnvVar('WIRESEAL_OFFLINE_DEMO');
  if (offlineDemo === 'true') {
    return { keys: [] };
  }

  const configuredBase = await readRuntimeEnvVar('NEXT_PUBLIC_API_BASE_URL');
  const apiBase = (configuredBase || getPublicApiBaseUrl()).replace(/\/+$/, '');
  const candidateUrls = [
    `${apiBase}/.well-known/wireseal-jwks.json`,
    `${apiBase}/v1/jwks`,
  ];

  for (const url of candidateUrls) {
    try {
      const res = await fetch(url, {
        method: 'GET',
        redirect: 'manual',
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(1800),
        next: { revalidate: 300 },
      });
      if (!res.ok) continue;
      const json: unknown = await res.json();
      if (isValidJwks(json)) {
        return json;
      }
    } catch {
      // Try next candidate
    }
  }

  return { keys: [] };
}

/**
 * Proxies public Ed25519 JWKS cleanly from Verifier service binding or Gateway public endpoint
 * with a 5-minute per-isolate cache of resolved keys.
 * NEVER reads any private key and NEVER signs inside `apps/web`.
 */
export async function fetchPublicJwks(
  cfEnvInput?: WiresealCloudflareEnv | null,
): Promise<WiresealJwks> {
  const now = Date.now();
  const cached = globalThis.__wiresealJwksCache;
  if (cached && now - cached.fetchedAt < cached.ttlMs) {
    return cached.jwks;
  }

  // Never share pending cross-request Promises across Cloudflare Worker IoContexts
  // (avoids handle_cross_request_promise_resolution errors when Request A ends before Request B awaits).
  const jwks = await fetchPublicJwksUncached(cfEnvInput);
  globalThis.__wiresealJwksCache = {
    jwks,
    fetchedAt: Date.now(),
    ttlMs: jwks.keys.length > 0 ? JWKS_CACHE_TTL_MS : JWKS_EMPTY_CACHE_TTL_MS,
  };
  return jwks;
}

function parseModelsStatusSnapshot(rawJson: string | null): Record<string, ModelStatusRecord> | null {
  if (!rawJson) return null;
  try {
    const parsed: unknown = JSON.parse(rawJson);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    const out: Record<string, ModelStatusRecord> = {};
    let count = 0;
    for (const [modelId, value] of Object.entries(parsed as Record<string, unknown>)) {
      const checked = ModelStatusRecordSchema.safeParse(value);
      if (checked.success) {
        out[modelId] = checked.data;
        count++;
      }
    }
    return count > 0 ? out : null;
  } catch {
    return null;
  }
}

export function parseModelsHealthSnapshot(rawJson: string | null): ModelHealthSnapshotV1 | null {
  if (!rawJson) return null;
  try {
    const parsed: unknown = JSON.parse(rawJson);
    const checked = ModelHealthSnapshotV1Schema.safeParse(parsed);
    return checked.success ? checked.data : null;
  } catch {
    return null;
  }
}

export function parseActiveProviderOutages(
  rawJson: string | null,
  nowMs = Date.now(),
): ReadonlySet<UpstreamProviderId> {
  const active = new Set<UpstreamProviderId>();
  if (!rawJson) return active;
  try {
    const parsed: unknown = JSON.parse(rawJson);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return active;
    }
    const root = parsed as Record<string, unknown>;
    const candidateMaps: readonly Record<string, unknown>[] = [
      root,
      ...(root.providers && typeof root.providers === 'object' && !Array.isArray(root.providers)
        ? [root.providers as Record<string, unknown>]
        : []),
      ...(root.outages && typeof root.outages === 'object' && !Array.isArray(root.outages)
        ? [root.outages as Record<string, unknown>]
        : []),
    ];
    for (const sourceMap of candidateMaps) {
      for (const [providerId, value] of Object.entries(sourceMap)) {
        if (!KNOWN_UPSTREAM_PROVIDER_IDS.has(providerId)) continue;
        if (!value || typeof value !== 'object' || Array.isArray(value)) continue;
        const expiresAtMs = (value as { readonly expiresAtMs?: unknown }).expiresAtMs;
        if (
          typeof expiresAtMs === 'number' &&
          Number.isFinite(expiresAtMs) &&
          expiresAtMs > nowMs
        ) {
          active.add(providerId as UpstreamProviderId);
        }
      }
    }
    return active;
  } catch {
    return active;
  }
}

export interface ParsedProviderCatalogState {
  readonly ids: ReadonlySet<string>;
  readonly liveChecked: boolean;
  readonly source?: string;
}

export interface ParsedCatalogFallback {
  readonly providers: ReadonlyMap<UpstreamProviderId, ParsedProviderCatalogState>;
  readonly quantization: ReadonlyMap<string, QuantizationSummary>;
  readonly offlineProviders: ReadonlySet<UpstreamProviderId>;
}

export function parseCatalogLiveFallback(rawJson: string | null): ParsedCatalogFallback | null {
  if (!rawJson) return null;
  try {
    const parsed: unknown = JSON.parse(rawJson);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    const root = parsed as Record<string, unknown>;
    const providers = new Map<UpstreamProviderId, ParsedProviderCatalogState>();
    const quantization = new Map<string, QuantizationSummary>();
    const offlineProviders = new Set<UpstreamProviderId>();

    if (root.providers && typeof root.providers === 'object' && !Array.isArray(root.providers)) {
      for (const [providerId, entry] of Object.entries(root.providers as Record<string, unknown>)) {
        if (!KNOWN_UPSTREAM_PROVIDER_IDS.has(providerId)) continue;
        if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
        const typedProvider = providerId as UpstreamProviderId;
        const obj = entry as Record<string, unknown>;
        const ids = Array.isArray(obj.ids)
          ? obj.ids.filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
          : [];
        const source = typeof obj.source === 'string' ? obj.source : undefined;
        const isExplicitOffline = source === 'provider-offline';
        const idSet = isExplicitOffline ? new Set<string>() : new Set(ids);
        const liveChecked =
          isExplicitOffline ||
          (source !== undefined ? source !== 'fallback-catalog' : idSet.size > 0);
        if (isExplicitOffline || (liveChecked && idSet.size === 0)) {
          offlineProviders.add(typedProvider);
        }
        providers.set(typedProvider, {
          ids: idSet,
          liveChecked,
          ...(source !== undefined ? { source } : {}),
        });
      }
    }

    if (root.quantization && typeof root.quantization === 'object' && !Array.isArray(root.quantization)) {
      for (const [modelId, value] of Object.entries(root.quantization as Record<string, unknown>)) {
        const checked = QuantizationSummarySchema.safeParse(value);
        if (checked.success) {
          quantization.set(modelId, checked.data);
        }
      }
    }

    return providers.size > 0 || quantization.size > 0 || offlineProviders.size > 0
      ? { providers, quantization, offlineProviders }
      : null;
  } catch {
    return null;
  }
}

type RealtimeRouteVerdict = 'confirmed-live' | 'offline' | 'unknown';

function classifyRouteRealtime(
  modelId: string,
  route: WiresealModel['routes'][number],
  catalog: ParsedCatalogFallback | null,
  offlineProviderSet: ReadonlySet<UpstreamProviderId>,
  healthEntry?: ModelHealthEntry,
): RealtimeRouteVerdict {
  if (offlineProviderSet.has(route.provider)) {
    return 'offline';
  }
  if (healthEntry) {
    const routeKey = `${route.provider}:${route.upstreamModelId}`;
    const routeHealth = healthEntry.routes[routeKey];
    if (routeHealth?.state === 'pruned') {
      return 'offline';
    }
  }
  const providerCatalog = catalog?.providers.get(route.provider);
  if (providerCatalog && providerCatalog.liveChecked) {
    return providerCatalog.ids.has(route.upstreamModelId) || providerCatalog.ids.has(modelId)
      ? 'confirmed-live'
      : 'offline';
  }
  return 'unknown';
}

function evaluateRealtimeModelHealth(
  model: WiresealModel,
  rec: ModelStatusRecord | undefined,
  catalog: ParsedCatalogFallback | null,
  offlineProviderSet: ReadonlySet<UpstreamProviderId>,
  realReceipt: WiresealReceipt | null,
  healthEntry?: ModelHealthEntry,
): {
  readonly liveAvailable: boolean;
  readonly activeProvider: UpstreamProviderId;
  readonly verificationState: VerificationState;
  readonly healthState: ModelHealthState;
  readonly prunedReason: string | null;
  readonly healthyRoutes: number;
  readonly offlineRouteKeys: readonly string[];
  readonly trustScore: TrustScoreBreakdown | null;
  readonly quantization: QuantizationSummary | null;
} {
  const sortedRoutes = [...model.routes].sort((a, b) => a.priority - b.priority);
  const catalogQuantization = catalog?.quantization.get(model.id) ?? null;

  const classified = sortedRoutes.map((route) => ({
    route,
    verdict: classifyRouteRealtime(model.id, route, catalog, offlineProviderSet, healthEntry),
  }));
  const offlineRouteKeys = classified
    .filter((item) => item.verdict === 'offline')
    .map((item) => `${item.route.provider}:${item.route.upstreamModelId}`);

  const healthyCount =
    healthEntry !== undefined
      ? Math.min(
          healthEntry.healthyRoutes,
          classified.filter((item) => item.verdict !== 'offline').length,
        )
      : classified.filter((item) => item.verdict !== 'offline').length;

  const explicitlyPruned =
    healthEntry !== undefined &&
    (healthEntry.state === 'pruned' || healthEntry.healthyRoutes === 0);

  const allRoutesOffline =
    explicitlyPruned ||
    (classified.length > 0 && classified.every((item) => item.verdict === 'offline'));
  const firstConfirmedLive = classified.find((item) => item.verdict === 'confirmed-live')?.route;
  const firstNonOffline = classified.find((item) => item.verdict !== 'offline')?.route;

  if (allRoutesOffline) {
    return {
      liveAvailable: false,
      activeProvider: rec?.activeProvider ?? sortedRoutes[0]?.provider ?? 'openrouter',
      verificationState: 'offline',
      healthState: 'pruned',
      prunedReason:
        healthEntry?.prunedReason ??
        'All upstream routes for this model are currently pruned or offline.',
      healthyRoutes: 0,
      offlineRouteKeys,
      trustScore: null,
      quantization: rec?.quantization ?? catalogQuantization,
    };
  }

  const effectiveHealthState: ModelHealthState = healthEntry?.state ?? 'healthy';
  const effectivePrunedReason = healthEntry?.prunedReason ?? null;

  if (rec) {
    if (!rec.liveAvailable) {
      if (firstConfirmedLive) {
        return {
          liveAvailable: true,
          activeProvider: firstConfirmedLive.provider,
          verificationState: realReceipt ? 'traffic-observed' : 'catalog-live',
          healthState: effectiveHealthState,
          prunedReason: effectivePrunedReason,
          healthyRoutes: healthyCount,
          offlineRouteKeys,
          trustScore: null,
          quantization: rec.quantization ?? catalogQuantization,
        };
      }
      return {
        liveAvailable: false,
        activeProvider: rec.activeProvider,
        verificationState: rec.verificationState,
        healthState: 'pruned',
        prunedReason: effectivePrunedReason ?? 'Upstream route unavailable',
        healthyRoutes: 0,
        offlineRouteKeys,
        trustScore: null,
        quantization: rec.quantization ?? catalogQuantization,
      };
    }

    const activeRecEntry = classified.find((item) => item.route.provider === rec.activeProvider);
    if (activeRecEntry?.verdict === 'offline' && firstNonOffline) {
      return {
        liveAvailable: true,
        activeProvider: firstNonOffline.provider,
        verificationState: realReceipt ? 'traffic-observed' : 'catalog-live',
        healthState: effectiveHealthState,
        prunedReason: effectivePrunedReason,
        healthyRoutes: healthyCount,
        offlineRouteKeys,
        trustScore: null,
        quantization: rec.quantization ?? catalogQuantization,
      };
    }

    return {
      liveAvailable: true,
      activeProvider: rec.activeProvider,
      verificationState: rec.verificationState,
      healthState: effectiveHealthState,
      prunedReason: effectivePrunedReason,
      healthyRoutes: healthyCount,
      offlineRouteKeys,
      trustScore: rec.verificationState === 'challenge-verified' ? rec.trustScore : null,
      quantization: rec.quantization ?? catalogQuantization,
    };
  }

  const chosenProvider =
    firstConfirmedLive?.provider ??
    firstNonOffline?.provider ??
    sortedRoutes[0]?.provider ??
    'openrouter';

  return {
    liveAvailable: true,
    activeProvider: chosenProvider,
    verificationState: realReceipt ? 'traffic-observed' : 'catalog-live',
    healthState: effectiveHealthState,
    prunedReason: effectivePrunedReason,
    healthyRoutes: healthyCount,
    offlineRouteKeys,
    trustScore: null,
    quantization: catalogQuantization,
  };
}

interface GatewayStatusApiResponse {
  readonly generated_at?: string;
  readonly models?: Record<string, unknown>;
  readonly data?: readonly unknown[];
}

async function fetchGatewayStatusFallback(): Promise<Record<string, ModelStatusRecord> | null> {
  const offlineDemo = await readRuntimeEnvVar('WIRESEAL_OFFLINE_DEMO');
  if (offlineDemo === 'true') return null;

  const configuredBase = await readRuntimeEnvVar('NEXT_PUBLIC_API_BASE_URL');
  const apiBase = (configuredBase || getPublicApiBaseUrl()).replace(/\/+$/, '');
  try {
    const res = await fetch(`${apiBase}/v1/status`, {
      method: 'GET',
      redirect: 'manual',
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(1800),
      next: { revalidate: 30 },
    });
    if (!res.ok) return null;
    const json = (await res.json()) as GatewayStatusApiResponse;
    const out: Record<string, ModelStatusRecord> = {};
    if (json.models && typeof json.models === 'object') {
      for (const [modelId, value] of Object.entries(json.models)) {
        const checked = ModelStatusRecordSchema.safeParse(value);
        if (checked.success) {
          out[modelId] = checked.data;
        }
      }
    } else if (Array.isArray(json.data)) {
      for (const item of json.data) {
        const checked = ModelStatusRecordSchema.safeParse(item);
        if (checked.success) {
          out[checked.data.modelId] = checked.data;
        }
      }
    }
    return Object.keys(out).length > 0 ? out : null;
  } catch {
    return null;
  }
}

async function fetchGatewayIncidents(
  apiBase: string,
  limit: number,
): Promise<IncidentRecord[] | null> {
  try {
    const res = await fetch(`${apiBase}/v1/incidents?limit=${limit}`, {
      redirect: 'manual',
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(1500),
      next: { revalidate: 30 },
    });
    if (!res.ok) return null;
    const json = (await res.json()) as { data?: IncidentRecord[] };
    return Array.isArray(json.data) ? json.data : null;
  } catch {
    return null;
  }
}

// Cache resolved rows only. A 24h receipt scan should not run on every dashboard refresh.
const integrityCache = new WeakMap<
  NonNullable<WiresealCloudflareEnv['RECEIPTS_D1']>,
  { fetchedAt: number; routes: readonly IntegrityRoute[] }
>();

export async function getObservatoryIntegrityRoutes(): Promise<readonly IntegrityRoute[]> {
  const now = Date.now();
  const since = now - 86_400_000;
  const db = (await getCloudflareEnv())?.RECEIPTS_D1;
  if (db) {
    const cached = integrityCache.get(db);
    if (cached && now - cached.fetchedAt < DIRECTORY_FRESH_TTL_MS) return cached.routes;

    // The column defaults to zero even for legacy receipts without an identity check.
    // Only credit explicit matches. Prefer a swap receipt for each flagged route's proof.
    const result = await db
      .prepare(
        `SELECT upstream_provider AS provider, model_served AS modelId,
                COUNT(*) AS observedCalls24h, SUM(silent_swap_detected) AS silentSwapCount24h,
                COALESCE(MAX(CASE WHEN silent_swap_detected = 1 THEN receipt_id END),
                         MAX(receipt_id)) AS receiptId
         FROM receipts
         WHERE issued_at BETWEEN ?1 AND ?2 AND expires_at > ?2
           AND json_extract(receipt_json, '$.quotaSource') <> 'sandbox'
           AND (silent_swap_detected = 1 OR (
             json_type(receipt_json, '$.silentSwapDetected') = 'false'
             AND length(trim(json_extract(receipt_json, '$.upstreamModelRequested'))) > 0
             AND length(trim(json_extract(receipt_json, '$.upstreamModelReturned'))) > 0
           ))
         GROUP BY upstream_provider, model_served`,
      )
      .bind(new Date(since).toISOString(), new Date(now).toISOString())
      .all<Omit<IntegrityRoute, 'modelMatchPct'>>();
    if (!result.success || !result.results) return [];
    const routes = result.results.map((row) => ({
      ...row,
      modelMatchPct: ((row.observedCalls24h - row.silentSwapCount24h) * 100) / row.observedCalls24h,
    }));
    integrityCache.set(db, { fetchedAt: now, routes });
    return routes;
  }

  // Outside Workers, /v1/status aggregates by model. Today's active provider is not
  // necessarily the provider that served a multi-provider model's previous calls.
  if ((await readRuntimeEnvVar('WIRESEAL_OFFLINE_DEMO')) === 'true') return [];
  const [status, incidents] = await Promise.all([
    fetchGatewayStatusFallback(),
    fetchGatewayIncidents(getPublicApiBaseUrl(), 100),
  ]);
  const swaps = (incidents ?? []).filter((incident) => {
    const at = Date.parse(incident.createdAt);
    return incident.type === 'silent-swap' && incident.receiptId && at >= since && at <= now;
  });
  const routes: IntegrityRoute[] = [];
  for (const model of ALL_MODELS) {
    const record = status?.[model.id];
    if (!record?.passive.lastObservedAt) continue;
    const { observedCalls24h, silentSwapCount24h, modelMatchPct, lastObservedAt } = record.passive;
    const observed = Date.parse(lastObservedAt);
    if (observedCalls24h <= 0 || observed < since || observed > now) continue;
    // The incident feed is capped. Use it for evidence, never as an extra swap count.
    const proofs =
      silentSwapCount24h > 0
        ? swaps.filter((s) => s.modelId === model.id && Date.parse(s.createdAt) <= observed)
        : [];
    const swapProviders = [...new Set(proofs.map((s) => s.provider))];
    const allFromOneProvider =
      swapProviders.length === 1 &&
      silentSwapCount24h === observedCalls24h &&
      new Set(proofs.map((s) => s.receiptId)).size === observedCalls24h;
    const singleProvider =
      model.routes.every((r) => r.provider === record.activeProvider) &&
      swapProviders.every((id) => id === record.activeProvider);
    routes.push({
      modelId: model.id,
      provider: allFromOneProvider
        ? swapProviders[0]!
        : singleProvider
          ? record.activeProvider
          : null,
      observedCalls24h,
      silentSwapCount24h,
      modelMatchPct,
      receiptId: proofs[0]?.receiptId ?? (silentSwapCount24h === 0 ? record.latestReceiptId : null),
      swapProviders,
    });
  }
  return routes;
}

export function parseQuarantineIncidentsCache(rawJson: string | null): IncidentRecord[] | null {
  if (rawJson === null) return null;
  try {
    const parsed: unknown = JSON.parse(rawJson);
    const rawList = Array.isArray(parsed)
      ? parsed
      : parsed &&
          typeof parsed === 'object' &&
          Array.isArray((parsed as { readonly incidents?: unknown }).incidents)
        ? (parsed as { readonly incidents: readonly unknown[] }).incidents
        : null;
    if (!rawList) return null;
    const valid: IncidentRecord[] = [];
    for (const item of rawList) {
      const checked = IncidentRecordSchema.safeParse(item);
      if (checked.success) {
        valid.push(checked.data);
      }
    }
    return valid;
  } catch {
    return null;
  }
}

async function fetchQuarantineIncidentsFromPostgres(
  limit: number,
  timeoutMs = QUARANTINE_PG_TIMEOUT_MS,
): Promise<IncidentRecord[] | null> {
  try {
    const databaseUrl = await readRuntimeEnvVar('DATABASE_URL');
    if (!databaseUrl) {
      return null;
    }
    const db = createNeonHttpDb(databaseUrl);
    const since24h = new Date(Date.now() - 24 * 60 * 60 * 1000);
    const since24hMs = since24h.getTime();
    const queryPromise = db.query.modelQuarantineEvents
      .findMany({
        limit,
        where: (table, { gte }) => gte(table.createdAt, since24h),
        orderBy: (table, { desc }) => [desc(table.createdAt)],
      })
      .execute();
    // Bound optional Neon cold-wake latency strictly (400ms) so `/` SSR TTFB never stalls
    let timerId: ReturnType<typeof setTimeout> | undefined;
    const rows = await Promise.race([
      queryPromise,
      new Promise<null>((resolve) => {
        timerId = setTimeout(() => resolve(null), timeoutMs);
      }),
    ]).finally(() => {
      if (timerId !== undefined) clearTimeout(timerId);
    });
    if (!Array.isArray(rows)) {
      void queryPromise.catch(() => undefined);
      return null;
    }
    const incidents: IncidentRecord[] = [];
    for (const row of rows) {
      const createdDate =
        row.createdAt instanceof Date
          ? row.createdAt
          : typeof row.createdAt === 'string' || typeof row.createdAt === 'number'
            ? new Date(row.createdAt)
            : null;
      const createdMs = createdDate ? createdDate.getTime() : Number.NaN;
      if (!Number.isFinite(createdMs) || createdMs < since24hMs) {
        continue;
      }
      incidents.push({
        id: `inc_quarantine_${row.id}`,
        type: 'drift-quarantine' as const,
        modelId: row.modelId,
        provider: row.upstreamProvider,
        ...(row.triggerReceiptId ? { receiptId: row.triggerReceiptId } : {}),
        detail: `[${row.action}] ${row.reason}`,
        createdAt: createdDate!.toISOString(),
      });
    }
    return incidents;
  } catch {
    // Non-fatal: D1 incidents still served cleanly, but never poison KV with empty fallback
    return null;
  }
}

/**
 * KV-first quarantine incident loader (-500ms to -900ms TTFB win across all SSR pages):
 * - Reads `quarantine:incidents:v1` from `GATEWAY_KV` FIRST (<5ms). When cached (even `[]`),
 *   returns immediately and NEVER wakes Neon Postgres.
 * - On KV cache miss (`null`), queries Neon Postgres ONCE with a strict 400ms timeout and seeds
 *   the result into `GATEWAY_KV` (`expirationTtl: 600`) ONLY when the DB query succeeded.
 */
export async function loadQuarantineIncidents(
  cfEnv: WiresealCloudflareEnv | null,
  limit = MAX_QUARANTINE_INCIDENTS_CACHE_LIMIT,
): Promise<IncidentRecord[]> {
  const requestedLimit = Math.max(0, Math.min(limit, MAX_QUARANTINE_INCIDENTS_CACHE_LIMIT));
  const kv = cfEnv?.GATEWAY_KV;
  if (kv) {
    const rawKv = await kv.get(KV_QUARANTINE_INCIDENTS_KEY, 'text').catch(() => null);
    const cached = parseQuarantineIncidentsCache(rawKv);
    if (cached !== null) {
      return cached.slice(0, requestedLimit);
    }
  }
  // All callers share one KV key, so a small first request must still populate a full page.
  const incidents = await fetchQuarantineIncidentsFromPostgres(MAX_QUARANTINE_INCIDENTS_CACHE_LIMIT);
  if (incidents === null) return [];
  if (kv) {
    const kvWrite = kv
      .put(KV_QUARANTINE_INCIDENTS_KEY, JSON.stringify(incidents), {
        expirationTtl: KV_QUARANTINE_INCIDENTS_TTL_SECONDS,
      })
      .catch(() => undefined);

    const ctx = await getCloudflareExecutionContext();
    if (ctx) {
      ctx.waitUntil(kvWrite);
    } else {
      await kvWrite;
    }
  }
  return incidents.slice(0, requestedLimit);
}

const ACTIVE_PROVIDER_SET = new Set<string>(PROVIDER_LIST.map((p) => p.id));

function mergeIncidents(
  receiptIncidents: readonly IncidentRecord[],
  quarantineIncidents: readonly IncidentRecord[],
  limit = 50,
  sinceMs = Date.now() - 24 * 60 * 60 * 1000,
): IncidentRecord[] {
  const deduped = new Map<string, IncidentRecord>();
  for (const item of [...receiptIncidents, ...quarantineIncidents]) {
    if (!ACTIVE_PROVIDER_SET.has(item.provider)) {
      continue;
    }
    const createdMs = Date.parse(item.createdAt);
    if (Number.isFinite(createdMs) && createdMs < sinceMs) {
      continue;
    }
    if (!deduped.has(item.id)) {
      deduped.set(item.id, item);
    }
  }
  return Array.from(deduped.values())
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))
    .slice(0, limit);
}

interface RawRecentReceiptRow {
  readonly receipt_json: string;
  readonly merkle_index: number | null;
  readonly merkle_root: string | null;
}

interface DirectoryReceipt {
  readonly latestReceiptId: string;
  readonly latestReceiptAt: string | null;
  readonly latestReceipt: WiresealReceipt | null;
}

function persistedReceipt(receipt: WiresealReceipt): DirectoryReceipt {
  return {
    latestReceiptId: receipt.receiptId,
    latestReceiptAt: receipt.issuedAt,
    latestReceipt: receipt,
  };
}

function supersedesSnapshot(receipt: WiresealReceipt, snapshot?: DirectoryReceipt): boolean {
  return !snapshot?.latestReceiptAt ||
    receipt.receiptId === snapshot.latestReceiptId ||
    Date.parse(receipt.issuedAt) >= Date.parse(snapshot.latestReceiptAt);
}

async function loadWiresealDirectoryFresh(): Promise<WiresealDirectoryPayload> {
  const nowIso = new Date().toISOString();
  const cfEnv = await getCloudflareEnv().catch(() => null);

  const d1Store = cfEnv?.RECEIPTS_D1
    ? createReceiptStore({ driver: 'd1', d1: cfEnv.RECEIPTS_D1 })
    : null;

  const since24hIso = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();

  // Phase 1: Single parallel Promise.all across KV snapshots (`models:status:latest`, `models:health:v1`, `catalog:live:v2`, `provider:outage:v1`), JWKS, D1 telemetry, and Neon quarantine incidents.
  // Skip expensive full 24h D1 `getHourlyMetrics24h` scan unless KV `models:status:latest` lacks hourly buckets!
  const nowMs = Date.now();
  const [
    rawStatusKv,
    rawHealthKv,
    rawCatalogKv,
    rawOutagesKv,
    jwks,
    d1Checkpoint,
    d1Incidents,
    d1RecentRows,
    quarantineIncidents,
  ] = await Promise.all([
    cfEnv?.GATEWAY_KV
      ? cfEnv.GATEWAY_KV.get(KV_MODELS_STATUS_KEY, 'text').catch(() => null)
      : Promise.resolve(null),
    cfEnv?.GATEWAY_KV
      ? cfEnv.GATEWAY_KV.get(KV_MODELS_HEALTH_KEY, 'text').catch(() => null)
      : Promise.resolve(null),
    cfEnv?.GATEWAY_KV
      ? cfEnv.GATEWAY_KV.get(KV_CATALOG_LIVE_KEY, 'text').catch(() => null)
      : Promise.resolve(null),
    cfEnv?.GATEWAY_KV
      ? cfEnv.GATEWAY_KV.get(KV_PROVIDER_OUTAGES_KEY, 'text').catch(() => null)
      : Promise.resolve(null),
    fetchPublicJwks(cfEnv).catch(() => ({ keys: [] })),
    d1Store ? d1Store.getCheckpoint().catch(() => null) : Promise.resolve(null),
    d1Store ? d1Store.listIncidents(50).catch(() => null) : Promise.resolve(null),
    cfEnv?.RECEIPTS_D1
      ? cfEnv.RECEIPTS_D1.prepare(
            `SELECT receipt_json, merkle_index, merkle_root
             FROM receipts
             WHERE expires_at > ?
             ORDER BY issued_at DESC
             LIMIT 60`,
          )
          .bind(nowIso)
          .all<RawRecentReceiptRow>()
          .catch(() => ({ results: [] as RawRecentReceiptRow[] }))
      : Promise.resolve({ results: [] as RawRecentReceiptRow[] }),
    loadQuarantineIncidents(cfEnv).catch((): IncidentRecord[] => []),
  ]);

  let source: WiresealDirectoryPayload['source'] = 'static-catalog';
  let statusByModel: Record<string, ModelStatusRecord> | null = parseModelsStatusSnapshot(rawStatusKv);
  const healthSnapshot: ModelHealthSnapshotV1 | null = parseModelsHealthSnapshot(rawHealthKv);
  const catalogFallback: ParsedCatalogFallback | null = parseCatalogLiveFallback(rawCatalogKv);
  const activeProviderOutages = parseActiveProviderOutages(rawOutagesKv, nowMs);
  let d1HourlyMap: Record<string, readonly HourlyMetricBucket[]> = {};

  const offlineProviderSet = new Set<UpstreamProviderId>();
  if (catalogFallback) {
    for (const providerId of catalogFallback.offlineProviders) {
      offlineProviderSet.add(providerId);
    }
  }
  for (const providerId of activeProviderOutages) {
    offlineProviderSet.add(providerId);
  }
  const offlineProviders: readonly UpstreamProviderId[] = Array.from(offlineProviderSet).sort();

  const kvHasHourly =
    statusByModel !== null &&
    Object.values(statusByModel).some((r) => Array.isArray(r.hourly24h) && r.hourly24h.length > 0);
  if (!kvHasHourly && d1Store && typeof d1Store.getHourlyMetrics24h === 'function') {
    d1HourlyMap = await d1Store
      .getHourlyMetrics24h(since24hIso)
      .catch((): Record<string, readonly HourlyMetricBucket[]> => ({}));
  }

  if (statusByModel) {
    source = 'kv-snapshot';
  } else if (catalogFallback) {
    source = 'catalog-live';
  } else {
    // Fallback: Gateway `/v1/status`
    const gatewayStatus = await fetchGatewayStatusFallback();
    if (gatewayStatus) {
      statusByModel = gatewayStatus;
      source = 'gateway-live';
    } else if (activeProviderOutages.size > 0) {
      source = 'catalog-live';
    }
  }

  let checkpoint: StoredCheckpoint | null = d1Checkpoint;
  let incidentsLoaded = d1Incidents !== null;
  let incidents: IncidentRecord[] = mergeIncidents(d1Incidents ?? [], quarantineIncidents, 50);
  const latestReceiptByModel = new Map<string, DirectoryReceipt>();
  const recentReceipts: WiresealReceipt[] = [];

  // A snapshot can identify a receipt without having its body. Keep that pair intact
  // until a matching body is available or a newer persisted receipt supersedes it.
  for (const [modelId, rec] of Object.entries(statusByModel ?? {})) {
    if (rec.modelId === modelId && rec.latestReceiptId) {
      latestReceiptByModel.set(modelId, {
        latestReceiptId: rec.latestReceiptId,
        latestReceiptAt: rec.latestReceiptAt,
        latestReceipt: null,
      });
    }
  }

  if (d1Store) {
    const newestD1 = new Map<string, WiresealReceipt>();
    for (const row of d1RecentRows.results ?? []) {
      try {
        const parsedRaw: unknown = JSON.parse(row.receipt_json);
        const merged =
          parsedRaw && typeof parsedRaw === 'object'
            ? {
                ...(parsedRaw as Record<string, unknown>),
                ...(row.merkle_index !== null ? { merkleIndex: row.merkle_index } : {}),
                ...(row.merkle_root !== null ? { merkleRoot: row.merkle_root } : {}),
              }
            : parsedRaw;
        const validated = WiresealReceiptSchema.safeParse(merged);
        if (!validated.success) continue;
        const receipt = validated.data;
        recentReceipts.push(receipt);
        if (latestReceiptByModel.get(receipt.modelServed)?.latestReceiptId === receipt.receiptId) {
          latestReceiptByModel.set(receipt.modelServed, persistedReceipt(receipt));
        }
        const current = newestD1.get(receipt.modelServed);
        if (!current || Date.parse(receipt.issuedAt) > Date.parse(current.issuedAt)) {
          newestD1.set(receipt.modelServed, receipt);
        }
      } catch {
        // Skip malformed stored row safely
      }
    }

    const missing = [...latestReceiptByModel].filter(([modelId, snapshot]) => {
      const recent = newestD1.get(modelId);
      return !recent || !supersedesSnapshot(recent, snapshot);
    });
    if (missing.length > 0) {
      const batchedReceipts = await d1Store
        .getReceiptsByIds(missing.map(([, snapshot]) => snapshot.latestReceiptId))
        .catch(() => new Map<string, WiresealReceipt>());
      for (const [modelId, snapshot] of missing) {
        const found = batchedReceipts.get(snapshot.latestReceiptId);
        if (found?.receiptId === snapshot.latestReceiptId && found.modelServed === modelId) {
          latestReceiptByModel.set(modelId, persistedReceipt(found));
        }
      }
    }
    // Compare again after hydration, when the receipt's own issuedAt replaces the snapshot time.
    for (const [modelId, receipt] of newestD1) {
      if (supersedesSnapshot(receipt, latestReceiptByModel.get(modelId))) {
        latestReceiptByModel.set(modelId, persistedReceipt(receipt));
      }
    }
  } else {
    // Outside Cloudflare Workers (e.g. local Next.js dev): fetch real checkpoint + incidents from Gateway
    const offlineDemo = await readRuntimeEnvVar('WIRESEAL_OFFLINE_DEMO');
    if (offlineDemo !== 'true') {
      const configuredBase = await readRuntimeEnvVar('NEXT_PUBLIC_API_BASE_URL');
      const apiBase = (configuredBase || getPublicApiBaseUrl()).replace(/\/+$/, '');

      const [gwCheckpoint, gwIncidents] = await Promise.all([
        fetch(`${apiBase}/v1/transparency/checkpoint?format=json`, {
          method: 'GET',
          redirect: 'manual',
          headers: { Accept: 'application/json' },
          signal: AbortSignal.timeout(1500),
          next: { revalidate: 30 },
        })
          .then(async (res) => (res.ok ? ((await res.json()) as StoredCheckpoint) : null))
          .catch(() => null),
        fetchGatewayIncidents(apiBase, 50),
      ]);

      checkpoint = gwCheckpoint;
      incidentsLoaded = gwIncidents !== null;
      incidents = mergeIncidents(gwIncidents ?? [], quarantineIncidents, 50);

      const results = await Promise.all(
        [...latestReceiptByModel].slice(0, 6).map(async ([modelId, { latestReceiptId }]) => {
          const receipt = await fetchGatewayReceipt(apiBase, latestReceiptId, {
            signal: AbortSignal.timeout(1200),
            next: { revalidate: 60 },
          });
          return receipt?.modelServed === modelId ? receipt : null;
        }),
      );
      for (const receipt of results) {
        if (!receipt) continue;
        latestReceiptByModel.set(receipt.modelServed, persistedReceipt(receipt));
        recentReceipts.push(receipt);
      }
    }
  }

  // Assemble honest EnrichedModelEntry across all curated models (with real-time models:health:v1, catalog:live:v2 & provider:outage:v1 overlay)
  const models: EnrichedModelEntry[] = ALL_MODELS.map((model): EnrichedModelEntry => {
    const rec = statusByModel?.[model.id];
    const healthEntry = healthSnapshot?.models[model.id];
    const receipt = latestReceiptByModel.get(model.id) ?? {
      latestReceiptId: null, latestReceiptAt: null, latestReceipt: null,
    };
    const fallbackHourly: readonly HourlyMetricBucket[] = d1HourlyMap[model.id] ?? [];
    const realtime = evaluateRealtimeModelHealth(
      model,
      rec,
      catalogFallback,
      offlineProviderSet,
      receipt.latestReceipt,
      healthEntry,
    );
    const { activeProvider, quotaBadge, quotaSource } = deriveQuotaInfo(
      model,
      realtime.activeProvider,
      receipt.latestReceipt?.quotaSource,
    );

    if (rec) {
      const hourly24h: readonly HourlyMetricBucket[] =
        rec.hourly24h && rec.hourly24h.length > 0 ? rec.hourly24h : fallbackHourly;
      return {
        id: model.id,
        modelId: model.id,
        model,
        aliasIds: aliasesForModel(model.id),
        activeProvider,
        quotaBadge,
        quotaSource,
        liveAvailable: realtime.liveAvailable,
        verificationState: realtime.verificationState,
        healthState: realtime.healthState,
        prunedReason: realtime.prunedReason,
        healthyRoutes: realtime.healthyRoutes,
        ...(realtime.offlineRouteKeys.length > 0
          ? { offlineRouteKeys: realtime.offlineRouteKeys }
          : {}),
        trustScore: realtime.trustScore,
        passive: rec.passive,
        hourly24h,
        quantization: realtime.quantization,
        ...receipt,
      };
    }

    return {
      id: model.id,
      modelId: model.id,
      model,
      aliasIds: aliasesForModel(model.id),
      activeProvider,
      quotaBadge,
      quotaSource,
      liveAvailable: realtime.liveAvailable,
      verificationState: realtime.verificationState,
      healthState: realtime.healthState,
      prunedReason: realtime.prunedReason,
      healthyRoutes: realtime.healthyRoutes,
      ...(realtime.offlineRouteKeys.length > 0
        ? { offlineRouteKeys: realtime.offlineRouteKeys }
        : {}),
      trustScore: null,
      passive: createEmptyPassiveModelMetrics(),
      hourly24h: fallbackHourly,
      quantization: realtime.quantization,
      ...receipt,
    };
  }).sort((a, b) => a.model.popularityRank - b.model.popularityRank);

  const eliteIds = new Set(ELITE_MODELS.map((m) => m.id));
  const optionalByokIds = new Set(OPTIONAL_BYOK_MODELS.map((m) => m.id));

  return {
    source,
    generatedAt: nowIso,
    keyId: jwks.keys[0]?.kid ?? null,
    jwks,
    checkpoint,
    models,
    eliteModels: models.filter((e) => eliteIds.has(e.model.id)),
    optionalByokModels: models.filter((e) => optionalByokIds.has(e.model.id)),
    providers: PROVIDER_LIST,
    aliases: SEMANTIC_ALIASES,
    incidentsLoaded,
    incidents,
    recentReceipts,
    offlineProviders,
  };
}

function buildStaticDirectoryFallback(): WiresealDirectoryPayload {
  const nowIso = new Date().toISOString();
  const models: EnrichedModelEntry[] = ALL_MODELS.map((model): EnrichedModelEntry => {
    const { activeProvider, quotaBadge, quotaSource } = deriveQuotaInfo(model);
    return {
      id: model.id,
      modelId: model.id,
      model,
      aliasIds: aliasesForModel(model.id),
      activeProvider,
      quotaBadge,
      quotaSource,
      liveAvailable: true,
      verificationState: 'catalog-live',
      trustScore: null,
      passive: createEmptyPassiveModelMetrics(),
      hourly24h: [],
      quantization: null,
      latestReceiptId: null,
      latestReceiptAt: null,
      latestReceipt: null,
    };
  }).sort((a, b) => a.model.popularityRank - b.model.popularityRank);
  const eliteIds = new Set(ELITE_MODELS.map((m) => m.id));
  const optionalByokIds = new Set(OPTIONAL_BYOK_MODELS.map((m) => m.id));
  return {
    source: 'static-catalog',
    generatedAt: nowIso,
    keyId: null,
    jwks: { keys: [] },
    checkpoint: null,
    models,
    eliteModels: models.filter((e) => eliteIds.has(e.model.id)),
    optionalByokModels: models.filter((e) => optionalByokIds.has(e.model.id)),
    providers: PROVIDER_LIST,
    aliases: SEMANTIC_ALIASES,
    incidentsLoaded: false,
    incidents: [],
    recentReceipts: [],
    offlineProviders: [],
  };
}

const DIRECTORY_RETRY_BACKOFF_MS = 5_000;

function startDirectoryRefresh(): Promise<WiresealDirectoryPayload> {
  // Never await a cross-request global Promise across Cloudflare Worker IoContexts;
  // cache only resolved directory snapshots and preserve original `fetchedAt` on failure.
  return loadWiresealDirectoryFresh()
    .then((data) => {
      const existing = globalThis.__wiresealDirectoryCache;
      if (data.source === 'static-catalog' && existing) {
        const now = Date.now();
        globalThis.__wiresealDirectoryRetryAfterMs = now + DIRECTORY_RETRY_BACKOFF_MS;
        if (now - existing.fetchedAt < DIRECTORY_STALE_TTL_MS) {
          return existing.data;
        }
        return data;
      }
      globalThis.__wiresealDirectoryCache = {
        data,
        fetchedAt: Date.now(),
      };
      globalThis.__wiresealDirectoryRetryAfterMs = undefined;
      return data;
    })
    .catch(() => {
      const now = Date.now();
      globalThis.__wiresealDirectoryRetryAfterMs = now + DIRECTORY_RETRY_BACKOFF_MS;
      const existing = globalThis.__wiresealDirectoryCache;
      if (existing && now - existing.fetchedAt < DIRECTORY_STALE_TTL_MS) {
        return existing.data;
      }
      return buildStaticDirectoryFallback();
    });
}

export function resetWiresealDirectoryCacheForTests(): void {
  globalThis.__wiresealDirectoryCache = undefined;
  globalThis.__wiresealDirectoryRetryAfterMs = undefined;
  globalThis.__wiresealJwksCache = undefined;
}

/**
 * V3.1 Ultra-Fast Real SSR Directory Loader:
 * - Per-isolate SWR memory cache for resolved directory snapshots and JWKS.
 * - Single parallel Promise.all across KV snapshot, JWKS, D1 telemetry, and Neon quarantine events.
 * - Batched `D1ReceiptStore.getReceiptsByIds` (zero N+1 D1 queries).
 * - Attaches ONLY real persisted D1/Gateway receipts (`latestReceipt: null` when none exist).
 * - NEVER fabricates `85/100` trust scores, fake Merkle indices, or fake drift receipts.
 */
export async function getWiresealDirectoryData(): Promise<WiresealDirectoryPayload> {
  try {
    const now = Date.now();
    const cached = globalThis.__wiresealDirectoryCache;
    if (cached) {
      const ageMs = now - cached.fetchedAt;
      if (ageMs < DIRECTORY_FRESH_TTL_MS) {
        return cached.data;
      }
      if (ageMs < DIRECTORY_STALE_TTL_MS) {
        if ((globalThis.__wiresealDirectoryRetryAfterMs ?? 0) > now) {
          return cached.data;
        }
        const refreshPromise = startDirectoryRefresh().catch(() => cached.data);
        const ctx = await getCloudflareExecutionContext().catch(() => null);
        if (ctx) {
          ctx.waitUntil(refreshPromise);
        } else {
          void refreshPromise;
        }
        return cached.data;
      }
    }

    return await startDirectoryRefresh();
  } catch {
    return buildStaticDirectoryFallback();
  }
}

/**
 * Looks up a real persisted Wireseal receipt from Cloudflare D1 (`RECEIPTS_D1`)
 * or Gateway `GET /v1/receipts/:id`. Returns `null` if absent or expired — never synthesizes.
 */
export async function findReceiptById(receiptId: string): Promise<WiresealReceipt | null> {
  const cleanId = receiptId.trim();
  if (!cleanId) return null;

  const cfEnv = await getCloudflareEnv();
  if (cfEnv?.RECEIPTS_D1) {
    try {
      const store = createReceiptStore({ driver: 'd1', d1: cfEnv.RECEIPTS_D1 });
      const found = await store.getReceipt(cleanId);
      if (found?.receiptId === cleanId) return found;
    } catch {
      // Fall through cleanly to Gateway HTTP lookup
    }
  }

  const offlineDemo = await readRuntimeEnvVar('WIRESEAL_OFFLINE_DEMO');
  if (offlineDemo === 'true') {
    return null;
  }

  const configuredBase = await readRuntimeEnvVar('NEXT_PUBLIC_API_BASE_URL');
  const apiBase = (configuredBase || getPublicApiBaseUrl()).replace(/\/+$/, '');
  return fetchGatewayReceipt(apiBase, cleanId, { signal: AbortSignal.timeout(2500) });
}

async function fetchGatewayReceipt(apiBase: string, receiptId: string, options: RequestInit) {
  try {
    const upstream = await fetch(`${apiBase}/v1/receipts/${encodeURIComponent(receiptId)}`, {
      ...options,
      method: 'GET',
      redirect: 'manual',
      headers: { Accept: 'application/json' },
    });
    if (!upstream.ok) return null;
    const parsed = WiresealReceiptSchema.safeParse(await upstream.json());
    return parsed.success && parsed.data.receiptId === receiptId ? parsed.data : null;
  } catch {
    return null;
  }
}
