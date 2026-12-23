// SPDX-License-Identifier: AGPL-3.0-only
import {
  CATALOG_SYNC_KV_TTL_SECONDS,
  CATALOG_SYNC_TTL_MS,
  fetchLiveProviderCatalogIds,
  resetCatalogSyncCacheForTests,
  type CatalogSyncSource,
  type FetchLiveCatalogOptions,
} from './catalog-sync.js';

export {
  AIHORDE_MODELS_API_URL,
  BAZAARLINK_MODELS_API_URL,
  BLOCKRUN_MODELS_API_URL,
  CLOD_MODELS_API_URL,
  COARENA_MODELS_API_URL,
  extractLiveKiloGatewayFreeIds,
  extractLiveModelScopeIds,
  extractLiveNvidiaNimIds,
  extractLiveOpenAiCompatFreeIds,
  extractLiveOpenRouterFreeIds,
  extractLiveRequestyFreeIds,
  extractOpenRouterQuantizationSummary,
  fetchLiveMultiProviderCatalogSync,
  fetchLiveProviderCatalogIds,
  FREEINFERENCE_MODELS_API_URL,
  GONKA_MODELS_API_URL,
  isModelLiveAvailable,
  isRouteLiveAvailable,
  KADO_MODELS_API_URL,
  KILO_GATEWAY_MODELS_API_URL,
  KITANI_MODELS_API_URL,
  KV_CATALOG_LIVE_KEY,
  KV_KILO_GATEWAY_FREE_SYNC_KEY,
  KV_MODELSCOPE_SYNC_KEY,
  KV_NVIDIA_NIM_SYNC_KEY,
  KV_OPENROUTER_FREE_SYNC_KEY,
  KV_REQUESTY_FREE_SYNC_KEY,
  LLMTR_MODELS_API_URL,
  MALIBU_MODELS_API_URL,
  MODELSCOPE_MODELS_API_URL,
  MOONDREAM_MODELS_API_URL,
  MUNITO_MODELS_API_URL,
  NOUS_PORTAL_MODELS_API_URL,
  NVIDIA_NIM_MODELS_API_URL,
  OPENROUTER_MODELS_API_URL,
  OPENTYPHOON_MODELS_API_URL,
  ORCAROUTER_MODELS_API_URL,
  PLUGSKY_MODELS_API_URL,
  readCachedCatalogSyncV2,
  REQUESTY_MODELS_API_URL,
  resetCatalogSyncCacheForTests,
  ROUTEWAY_MODELS_API_URL,
  RUNCRATE_MODELS_API_URL,
  SYNAP402_MODELS_API_URL,
  VAAYA_MODELS_API_URL,
  WATERFALL_MODELS_API_URL,
  type ConsolidatedCatalogCacheV2,
  type MultiProviderCatalogSyncResult,
  type MultiProviderCatalogSyncSummary,
  type ProviderCatalogSyncResult,
  type SyncedCatalogProviderId,
} from './catalog-sync.js';

export const OPENROUTER_SYNC_TTL_MS = CATALOG_SYNC_TTL_MS;
export const OPENROUTER_SYNC_KV_TTL_SECONDS = CATALOG_SYNC_KV_TTL_SECONDS;

export interface LiveOpenRouterSyncResult {
  readonly ids: ReadonlySet<string>;
  readonly source: CatalogSyncSource;
  readonly syncedAt: string | null;
}

export type FetchLiveOpenRouterFreeIdsOptions = FetchLiveCatalogOptions;

export function resetOpenRouterSyncCacheForTests(): void {
  resetCatalogSyncCacheForTests();
}

/**
 * Fetches live OpenRouter `:free` model IDs with a 10-minute memory + KV cache.
 * Never throws or blocks on network failure — gracefully falls back to catalog metadata.
 */
export async function fetchLiveOpenRouterFreeIds(
  options: FetchLiveOpenRouterFreeIdsOptions,
): Promise<LiveOpenRouterSyncResult> {
  const result = await fetchLiveProviderCatalogIds('openrouter', options);
  return {
    ids: result.ids,
    source: result.source,
    syncedAt: result.syncedAt,
  };
}
