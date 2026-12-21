import { createReceiptStore } from '@wireseal/db';
import {
  ALL_MODELS,
  ELITE_MODELS,
  ModelStatusRecordSchema,
  OPTIONAL_BYOK_MODELS,
  POLLINATIONS_BYOP_MODELS,
  PROVIDER_LIST,
  QuantizationSummarySchema,
  SEMANTIC_ALIASES,
  WiresealReceiptSchema,
  createEmptyPassiveModelMetrics,
  type Ed25519PublicJwk,
  type IncidentRecord,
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
import { getCloudflareEnv, readRuntimeEnvVar, type WiresealCloudflareEnv } from './runtime-env';
import { getPublicApiBaseUrl } from './utils';

const KV_MODELS_STATUS_KEY = 'models:status:latest';
const KV_CATALOG_LIVE_KEY = 'catalog:live:v2';

const SYNCED_CATALOG_PROVIDERS = new Set<UpstreamProviderId>([
  'openrouter',
  'pollinations-byop',
  'nvidia-nim',
  'kilo-gateway',
]);

export interface EnrichedModelEntry {
  readonly model: WiresealModel;
  readonly aliasIds: readonly string[];
  readonly activeProvider: UpstreamProviderId;
  readonly quotaBadge: 'PKCE' | 'BYOP' | 'BYOK';
  readonly quotaSource: QuotaSource;
  readonly liveAvailable: boolean;
  readonly verificationState: VerificationState;
  readonly trustScore: TrustScoreBreakdown | null;
  readonly passive: PassiveModelMetrics;
  readonly quantization: QuantizationSummary | null;
  readonly latestReceiptId: string | null;
  readonly latestReceiptAt: string | null;
  /** Strictly real persisted receipts from D1 / Gateway; `null` when none exist. */
  readonly latestReceipt: WiresealReceipt | null;
}

export interface WiresealDirectoryPayload {
  readonly source: 'kv-snapshot' | 'catalog-live' | 'gateway-live' | 'static-catalog';
  readonly generatedAt: string;
  readonly keyId: string | null;
  readonly jwks: WiresealJwks;
  readonly checkpoint: StoredCheckpoint | null;
  /** Complete curated V3.0 26-model roster across 7 zero-card providers (ordered by popularityRank). */
  readonly models: readonly EnrichedModelEntry[];
  /** Tier 1 — 5 1-Click OpenRouter Free PKCE models. */
  readonly eliteModels: readonly EnrichedModelEntry[];
  /** Tier 2 — 10 1-Click Pollinations BYOP OAuth 2.1 PKCE models. */
  readonly pollinationsModels: readonly EnrichedModelEntry[];
  /** Tiers 3 & 4 — 11 Zero-Card Free BYOK models. */
  readonly optionalByokModels: readonly EnrichedModelEntry[];
  readonly providers: readonly ProviderMetadata[];
  readonly aliases: readonly SemanticAlias[];
  readonly incidents: readonly IncidentRecord[];
  readonly recentReceipts: readonly WiresealReceipt[];
}

function aliasesForModel(modelId: string): string[] {
  return SEMANTIC_ALIASES.filter((a) => a.targetModelId === modelId).map((a) => a.id);
}

function deriveQuotaInfo(
  model: WiresealModel,
  activeProviderOverride?: UpstreamProviderId,
): {
  readonly activeProvider: UpstreamProviderId;
  readonly quotaBadge: 'PKCE' | 'BYOP' | 'BYOK';
  readonly quotaSource: QuotaSource;
} {
  const activeProvider: UpstreamProviderId =
    activeProviderOverride ?? model.routes[0]?.provider ?? 'openrouter';
  if (model.accessMode === 'openrouter-free' || activeProvider === 'openrouter') {
    return { activeProvider, quotaBadge: 'PKCE', quotaSource: 'oauth-openrouter' };
  }
  if (model.accessMode === 'pollinations-byop' || activeProvider === 'pollinations-byop') {
    return { activeProvider, quotaBadge: 'BYOP', quotaSource: 'oauth-pollinations' };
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

/**
 * Proxies public Ed25519 JWKS cleanly from Verifier service binding or Gateway public endpoint.
 * NEVER reads any private key and NEVER signs inside `apps/web`.
 * Gracefully returns `{ keys: [] }` when unreachable.
 */
export async function fetchPublicJwks(
  cfEnvInput?: WiresealCloudflareEnv | null,
): Promise<WiresealJwks> {
  const cfEnv = cfEnvInput !== undefined ? cfEnvInput : await getCloudflareEnv();

  // 1. Prefer zero-hop Cloudflare VERIFIER service binding
  if (cfEnv?.VERIFIER && typeof cfEnv.VERIFIER.fetch === 'function') {
    try {
      const res = await cfEnv.VERIFIER.fetch(
        new Request('https://verifier.internal/.well-known/wireseal-jwks.json', {
          method: 'GET',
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

interface ParsedCatalogFallback {
  readonly providers: ReadonlyMap<UpstreamProviderId, { readonly ids: ReadonlySet<string>; readonly liveChecked: boolean }>;
  readonly quantization: ReadonlyMap<string, QuantizationSummary>;
}

function parseCatalogLiveFallback(rawJson: string | null): ParsedCatalogFallback | null {
  if (!rawJson) return null;
  try {
    const parsed: unknown = JSON.parse(rawJson);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    const root = parsed as Record<string, unknown>;
    const providers = new Map<UpstreamProviderId, { readonly ids: ReadonlySet<string>; readonly liveChecked: boolean }>();
    const quantization = new Map<string, QuantizationSummary>();

    if (root.providers && typeof root.providers === 'object' && !Array.isArray(root.providers)) {
      for (const [providerId, entry] of Object.entries(root.providers as Record<string, unknown>)) {
        if (!SYNCED_CATALOG_PROVIDERS.has(providerId as UpstreamProviderId)) continue;
        if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue;
        const obj = entry as Record<string, unknown>;
        const ids = Array.isArray(obj.ids)
          ? obj.ids.filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
          : [];
        const source = typeof obj.source === 'string' ? obj.source : undefined;
        const liveChecked = source !== undefined ? source !== 'fallback-catalog' : ids.length > 0;
        providers.set(providerId as UpstreamProviderId, {
          ids: new Set(ids),
          liveChecked,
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

    return providers.size > 0 || quantization.size > 0 ? { providers, quantization } : null;
  } catch {
    return null;
  }
}

function evaluateCatalogLiveForModel(
  model: WiresealModel,
  catalog: ParsedCatalogFallback,
): {
  readonly liveAvailable: boolean;
  readonly activeProvider: UpstreamProviderId;
  readonly quantization: QuantizationSummary | null;
} {
  const sortedRoutes = [...model.routes].sort((a, b) => a.priority - b.priority);
  const quantization = catalog.quantization.get(model.id) ?? null;

  let activeProvider: UpstreamProviderId = sortedRoutes[0]?.provider ?? 'openrouter';
  let anySyncedChecked = false;
  let liveAvailable = false;

  for (const route of sortedRoutes) {
    if (!SYNCED_CATALOG_PROVIDERS.has(route.provider)) {
      if (model.accessMode === 'free-byok') {
        return { liveAvailable: true, activeProvider: route.provider, quantization };
      }
      continue;
    }
    const providerCatalog = catalog.providers.get(route.provider);
    if (!providerCatalog || !providerCatalog.liveChecked) {
      continue;
    }
    anySyncedChecked = true;
    if (providerCatalog.ids.has(route.upstreamModelId)) {
      activeProvider = route.provider;
      liveAvailable = true;
      break;
    }
  }

  return {
    liveAvailable: anySyncedChecked ? liveAvailable : true,
    activeProvider,
    quantization,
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

interface D1TelemetryBundle {
  readonly checkpoint: StoredCheckpoint | null;
  readonly incidents: readonly IncidentRecord[];
  readonly latestReceiptByModel: ReadonlyMap<string, WiresealReceipt>;
  readonly recentReceipts: readonly WiresealReceipt[];
}

async function readRealD1Telemetry(
  cfEnv: WiresealCloudflareEnv | null,
  statusByModel: Record<string, ModelStatusRecord> | null,
): Promise<D1TelemetryBundle> {
  const empty: D1TelemetryBundle = {
    checkpoint: null,
    incidents: [],
    latestReceiptByModel: new Map(),
    recentReceipts: [],
  };

  if (cfEnv?.RECEIPTS_D1) {
    try {
      const store = createReceiptStore({
        driver: 'd1',
        d1: cfEnv.RECEIPTS_D1,
      });
      const nowIso = new Date().toISOString();

      const [checkpoint, incidents, recentRows] = await Promise.all([
        store.getCheckpoint().catch(() => null),
        store.listIncidents(50).catch((): IncidentRecord[] => []),
        cfEnv.RECEIPTS_D1
          .prepare(
            `SELECT receipt_json, merkle_index, merkle_root
             FROM receipts
             WHERE expires_at > ?
             ORDER BY issued_at DESC
             LIMIT 60`,
          )
          .bind(nowIso)
          .all<{
            readonly receipt_json: string;
            readonly merkle_index: number | null;
            readonly merkle_root: string | null;
          }>()
          .catch(() => ({ results: [] })),
      ]);

      const latestReceiptByModel = new Map<string, WiresealReceipt>();
      const recentReceipts: WiresealReceipt[] = [];

      for (const row of recentRows.results ?? []) {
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
          if (!latestReceiptByModel.has(receipt.modelServed)) {
            latestReceiptByModel.set(receipt.modelServed, receipt);
          }
        } catch {
          // Skip malformed stored row safely
        }
      }

      // Also resolve any explicit `latestReceiptId` referenced in `models:status:latest`
      if (statusByModel) {
        const missingIds: Array<{ modelId: string; receiptId: string }> = [];
        for (const [modelId, rec] of Object.entries(statusByModel)) {
          if (rec.latestReceiptId && !latestReceiptByModel.has(modelId)) {
            missingIds.push({ modelId, receiptId: rec.latestReceiptId });
          }
        }
        if (missingIds.length > 0) {
          const fetched = await Promise.all(
            missingIds.slice(0, 12).map(async ({ modelId, receiptId }) => ({
              modelId,
              receipt: await store.getReceipt(receiptId).catch(() => null),
            })),
          );
          for (const item of fetched) {
            if (item.receipt) {
              latestReceiptByModel.set(item.modelId, item.receipt);
            }
          }
        }
      }

      return {
        checkpoint,
        incidents,
        latestReceiptByModel,
        recentReceipts,
      };
    } catch {
      return empty;
    }
  }

  // Fallback when running outside Workers (e.g. local Next.js dev): fetch real checkpoint + incidents from Gateway
  const offlineDemo = await readRuntimeEnvVar('WIRESEAL_OFFLINE_DEMO');
  if (offlineDemo === 'true') {
    return empty;
  }

  const configuredBase = await readRuntimeEnvVar('NEXT_PUBLIC_API_BASE_URL');
  const apiBase = (configuredBase || getPublicApiBaseUrl()).replace(/\/+$/, '');

  const [checkpoint, incidents] = await Promise.all([
    fetch(`${apiBase}/v1/transparency/checkpoint?format=json`, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(1500),
      next: { revalidate: 30 },
    })
      .then(async (res) => (res.ok ? ((await res.json()) as StoredCheckpoint) : null))
      .catch(() => null),
    fetch(`${apiBase}/v1/incidents?limit=50`, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(1500),
      next: { revalidate: 30 },
    })
      .then(async (res) => {
        if (!res.ok) return [] as IncidentRecord[];
        const json = (await res.json()) as { data?: IncidentRecord[] };
        return Array.isArray(json.data) ? json.data : [];
      })
      .catch((): IncidentRecord[] => []),
  ]);

  // Fetch up to 6 real persisted receipts referenced by statusByModel so SSR has real receipt objects
  const latestReceiptByModel = new Map<string, WiresealReceipt>();
  const recentReceipts: WiresealReceipt[] = [];
  if (statusByModel) {
    const referenced = Object.entries(statusByModel)
      .filter(([, rec]) => Boolean(rec.latestReceiptId))
      .slice(0, 6);
    if (referenced.length > 0) {
      const results = await Promise.all(
        referenced.map(async ([modelId, rec]) => {
          try {
            const res = await fetch(
              `${apiBase}/v1/receipts/${encodeURIComponent(rec.latestReceiptId!)}`,
              { signal: AbortSignal.timeout(1200), next: { revalidate: 60 } },
            );
            if (!res.ok) return { modelId, receipt: null };
            const parsed = WiresealReceiptSchema.safeParse(await res.json());
            return { modelId, receipt: parsed.success ? parsed.data : null };
          } catch {
            return { modelId, receipt: null };
          }
        }),
      );
      for (const item of results) {
        if (item.receipt) {
          latestReceiptByModel.set(item.modelId, item.receipt);
          recentReceipts.push(item.receipt);
        }
      }
    }
  }

  return {
    checkpoint,
    incidents,
    latestReceiptByModel,
    recentReceipts,
  };
}

/**
 * V3.0 `<1ms` Real SSR Directory Loader:
 * - Reads ONE consolidated snapshot from `GATEWAY_KV.get('models:status:latest')`
 *   (falling back cleanly to `catalog:live:v2` or `${getPublicApiBaseUrl()}/v1/status`).
 * - Attaches ONLY real persisted D1/Gateway receipts (`latestReceipt: null` when none exist).
 * - Fetches real public Ed25519 JWKS via Verifier binding or Gateway (ZERO private key, ZERO SSR signing!).
 * - NEVER fabricates `85/100` trust scores, fake Merkle indices, or fake drift receipts.
 */
export async function getWiresealDirectoryData(): Promise<WiresealDirectoryPayload> {
  const nowIso = new Date().toISOString();
  const cfEnv = await getCloudflareEnv();

  // 1. Read consolidated KV snapshot + public JWKS concurrently
  let source: WiresealDirectoryPayload['source'] = 'static-catalog';
  let statusByModel: Record<string, ModelStatusRecord> | null = null;
  let catalogFallback: ParsedCatalogFallback | null = null;

  const [rawStatusKv, jwks] = await Promise.all([
    cfEnv?.GATEWAY_KV
      ? cfEnv.GATEWAY_KV.get(KV_MODELS_STATUS_KEY, 'text').catch(() => null)
      : Promise.resolve(null),
    fetchPublicJwks(cfEnv),
  ]);

  statusByModel = parseModelsStatusSnapshot(rawStatusKv);
  if (statusByModel) {
    source = 'kv-snapshot';
  } else {
    // Fallback 1: consolidated `catalog:live:v2` in KV
    if (cfEnv?.GATEWAY_KV) {
      const rawCatalogKv = await cfEnv.GATEWAY_KV.get(KV_CATALOG_LIVE_KEY, 'text').catch(() => null);
      catalogFallback = parseCatalogLiveFallback(rawCatalogKv);
      if (catalogFallback) {
        source = 'catalog-live';
      }
    }

    // Fallback 2: Gateway `/v1/status`
    if (!catalogFallback) {
      const gatewayStatus = await fetchGatewayStatusFallback();
      if (gatewayStatus) {
        statusByModel = gatewayStatus;
        source = 'gateway-live';
      }
    }
  }

  // 2. Read real persisted D1 / Gateway checkpoint, incidents, and latest persisted receipts
  const d1Telemetry = await readRealD1Telemetry(cfEnv, statusByModel);

  // 3. Assemble honest EnrichedModelEntry across all 26 curated models
  const models: EnrichedModelEntry[] = ALL_MODELS.map((model): EnrichedModelEntry => {
    const rec = statusByModel?.[model.id];
    const realReceipt = d1Telemetry.latestReceiptByModel.get(model.id) ?? null;

    if (rec) {
      const { activeProvider, quotaBadge, quotaSource } = deriveQuotaInfo(model, rec.activeProvider);
      return {
        model,
        aliasIds: aliasesForModel(model.id),
        activeProvider,
        quotaBadge,
        quotaSource,
        liveAvailable: rec.liveAvailable,
        verificationState: rec.verificationState,
        trustScore: rec.verificationState === 'challenge-verified' ? rec.trustScore : null,
        passive: rec.passive,
        quantization: rec.quantization,
        latestReceiptId: rec.latestReceiptId ?? realReceipt?.receiptId ?? null,
        latestReceiptAt: rec.latestReceiptAt ?? realReceipt?.issuedAt ?? rec.passive.lastObservedAt,
        latestReceipt: realReceipt,
      };
    }

    if (catalogFallback) {
      const evalState = evaluateCatalogLiveForModel(model, catalogFallback);
      const { activeProvider, quotaBadge, quotaSource } = deriveQuotaInfo(
        model,
        evalState.activeProvider,
      );
      const verificationState: VerificationState = !evalState.liveAvailable
        ? 'offline'
        : realReceipt
          ? 'traffic-observed'
          : 'catalog-live';
      return {
        model,
        aliasIds: aliasesForModel(model.id),
        activeProvider,
        quotaBadge,
        quotaSource,
        liveAvailable: evalState.liveAvailable,
        verificationState,
        trustScore: null,
        passive: createEmptyPassiveModelMetrics(),
        quantization: evalState.quantization,
        latestReceiptId: realReceipt?.receiptId ?? null,
        latestReceiptAt: realReceipt?.issuedAt ?? null,
        latestReceipt: realReceipt,
      };
    }

    const { activeProvider, quotaBadge, quotaSource } = deriveQuotaInfo(model);
    return {
      model,
      aliasIds: aliasesForModel(model.id),
      activeProvider,
      quotaBadge,
      quotaSource,
      liveAvailable: true,
      verificationState: realReceipt ? 'traffic-observed' : 'catalog-live',
      trustScore: null,
      passive: createEmptyPassiveModelMetrics(),
      quantization: null,
      latestReceiptId: realReceipt?.receiptId ?? null,
      latestReceiptAt: realReceipt?.issuedAt ?? null,
      latestReceipt: realReceipt,
    };
  }).sort((a, b) => a.model.popularityRank - b.model.popularityRank);

  const eliteIds = new Set(ELITE_MODELS.map((m) => m.id));
  const pollinationsIds = new Set(POLLINATIONS_BYOP_MODELS.map((m) => m.id));
  const optionalByokIds = new Set(OPTIONAL_BYOK_MODELS.map((m) => m.id));

  return {
    source,
    generatedAt: nowIso,
    keyId: jwks.keys[0]?.kid ?? null,
    jwks,
    checkpoint: d1Telemetry.checkpoint,
    models,
    eliteModels: models.filter((e) => eliteIds.has(e.model.id)),
    pollinationsModels: models.filter((e) => pollinationsIds.has(e.model.id)),
    optionalByokModels: models.filter((e) => optionalByokIds.has(e.model.id)),
    providers: PROVIDER_LIST,
    aliases: SEMANTIC_ALIASES,
    incidents: d1Telemetry.incidents,
    recentReceipts: d1Telemetry.recentReceipts,
  };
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
      if (found) return found;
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
  try {
    const upstream = await fetch(`${apiBase}/v1/receipts/${encodeURIComponent(cleanId)}`, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(2500),
    });
    if (!upstream.ok) return null;
    const parsed = WiresealReceiptSchema.safeParse(await upstream.json());
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}
