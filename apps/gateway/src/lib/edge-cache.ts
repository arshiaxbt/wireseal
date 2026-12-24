// SPDX-License-Identifier: AGPL-3.0-only
import {
  sha256Hex,
  WIRESEAL_HEADERS,
  type ModelSlugModifiers,
  type ProofTier,
  type QuotaSource,
  type ToolCallSafety,
} from '@wireseal/shared';
import { getEdgeCache } from '../env.js';
import type { AuthenticatedPrincipal } from './auth.js';

export const DEFAULT_EDGE_CACHE_TTL_SECONDS = 300;
export const MIN_EDGE_CACHE_TTL_SECONDS = 30;
export const MAX_EDGE_CACHE_TTL_SECONDS = 3600;
const FALLBACK_MEMORY_CACHE_MAX_ENTRIES = 256;

export type EdgeCacheHeaderStatus = 'HIT' | 'MISS' | 'BYPASS';

export interface EdgeCacheDecision {
  readonly active: boolean;
  readonly bypass: boolean;
  readonly ttlSeconds: number;
  readonly emitHeader: boolean;
}

export interface CachedEdgeResponseEntry {
  readonly bodyText: string;
  readonly contentType: string;
  readonly modelServed: string;
  readonly upstreamProvider: string;
  readonly proofTier: ProofTier;
  readonly quotaSource: QuotaSource;
  readonly toolCallSafety?: ToolCallSafety;
  readonly promptTokens: number | null;
  readonly completionTokens: number | null;
  readonly cachedAtMs: number;
  readonly expiresAtMs: number;
}

interface MemoryCacheSlot {
  readonly entry: CachedEdgeResponseEntry;
}

const memoryFallbackCache = new Map<string, MemoryCacheSlot>();

export function resetEdgeResponseCacheForTests(): void {
  memoryFallbackCache.clear();
}

export function parseEdgeCacheTtlSeconds(headers: Headers): number {
  const raw = headers.get('x-wireseal-cache-ttl')?.trim();
  if (!raw) return DEFAULT_EDGE_CACHE_TTL_SECONDS;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed)) return DEFAULT_EDGE_CACHE_TTL_SECONDS;
  return Math.max(MIN_EDGE_CACHE_TTL_SECONDS, Math.min(MAX_EDGE_CACHE_TTL_SECONDS, parsed));
}

/**
 * Resolves whether Zero-Cost Edge Exact-Match Caching is enabled, bypassed, or inactive:
 * - Triggered by `:cache` modifier OR `X-Wireseal-Cache: true` OR (`X-Wireseal-Cache: auto`
 *   when `temperature === 0` or deterministic non-chat endpoint) OR `principal.cacheEnabled === true`.
 * - STRICT BYPASS (`X-Wireseal-Cache: BYPASS`) whenever:
 *   1. `:zdr` / `zdrOnly` is active
 *   2. `X-Wireseal-Cache: no-store`
 *   3. `stream: true`
 *   4. `:redact` active with `redactedCount > 0`
 *   5. `:online` web search grounding active
 */
export function resolveEdgeCacheDecision(options: {
  readonly headers: Headers;
  readonly modifiers?: Pick<ModelSlugModifiers, 'cache'>;
  readonly principal?: Pick<AuthenticatedPrincipal, 'cacheEnabled' | 'isLiveProof'>;
  readonly temperature?: number | null;
  readonly isDeterministicEndpoint?: boolean;
  readonly zdrOnly: boolean;
  readonly stream: boolean;
  readonly redactActive: boolean;
  readonly redactedCount: number;
  /** When true (e.g., /v1/ocr images), secrets may reside inside opaque binary/image input so any active :redact bypasses caching. */
  readonly opaquePayload?: boolean;
  readonly onlineActive: boolean;
}): EdgeCacheDecision {
  const headerRaw = options.headers.get(WIRESEAL_HEADERS.CACHE)?.trim().toLowerCase() ?? '';
  const ttlSeconds = parseEdgeCacheTtlSeconds(options.headers);

  if (headerRaw === 'no-store' || headerRaw === 'false' || headerRaw === '0') {
    return {
      active: false,
      bypass: true,
      ttlSeconds,
      emitHeader: headerRaw === 'no-store',
    };
  }

  const triggeredByAuto =
    headerRaw === 'auto' &&
    (options.temperature === 0 ||
      (options.isDeterministicEndpoint === true && options.temperature === undefined));
  const triggeredByHeader = headerRaw === 'true' || headerRaw === '1' || triggeredByAuto;
  const triggered =
    Boolean(options.modifiers?.cache) ||
    triggeredByHeader ||
    options.principal?.cacheEnabled === true;

  if (!triggered) {
    // `X-Wireseal-Cache: auto` with non-zero temperature cleanly emits BYPASS
    if (headerRaw === 'auto') {
      return {
        active: false,
        bypass: true,
        ttlSeconds,
        emitHeader: true,
      };
    }
    return {
      active: false,
      bypass: false,
      ttlSeconds,
      emitHeader: false,
    };
  }

  const mustBypass =
    options.zdrOnly ||
    options.stream ||
    options.principal?.isLiveProof === true ||
    (options.redactActive && (options.redactedCount > 0 || options.opaquePayload === true)) ||
    options.onlineActive;

  if (mustBypass) {
    return {
      active: false,
      bypass: true,
      ttlSeconds,
      emitHeader: true,
    };
  }

  return {
    active: true,
    bypass: false,
    ttlSeconds,
    emitHeader: true,
  };
}

function canonicalizeForHash(value: unknown): unknown {
  if (value === null || typeof value !== 'object') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map(canonicalizeForHash);
  }
  const sorted: Record<string, unknown> = {};
  for (const key of Object.keys(value as Record<string, unknown>).sort()) {
    const val = (value as Record<string, unknown>)[key];
    if (val !== undefined) {
      sorted[key] = canonicalizeForHash(val);
    }
  }
  return sorted;
}

export function buildPrincipalCacheScopeKey(
  principal: Pick<
    AuthenticatedPrincipal,
    'scopePreset' | 'allowedModels' | 'zdrOnly' | 'preferredProvider'
  >,
): string {
  const parts: string[] = [];
  if (principal.scopePreset) parts.push(`preset:${principal.scopePreset}`);
  if (principal.allowedModels && principal.allowedModels.length > 0) {
    parts.push(`models:${[...principal.allowedModels].sort().join(',')}`);
  }
  if (principal.zdrOnly) parts.push('zdr:1');
  if (principal.preferredProvider) parts.push(`pref:${principal.preferredProvider}`);
  return parts.join('|');
}

export async function computeEdgeCacheUrl(options: {
  readonly userId: string;
  readonly endpoint: string;
  readonly canonicalModel: string;
  readonly normalizedBody: unknown;
  readonly providerPrefs?: unknown;
  readonly scopeKey?: string;
}): Promise<string> {
  const canonical = JSON.stringify(
    canonicalizeForHash({
      userId: options.userId,
      endpoint: options.endpoint,
      canonicalModel: options.canonicalModel,
      normalizedBody: options.normalizedBody,
      ...(options.providerPrefs !== undefined ? { providerPrefs: options.providerPrefs } : {}),
      ...(options.scopeKey ? { scopeKey: options.scopeKey } : {}),
    }),
  );
  const digest = await sha256Hex(canonical);
  return `https://cache.wireseal.internal/v1/${digest}`;
}

export async function readEdgeResponseCache(
  cacheUrl: string,
  nowMs: number,
): Promise<CachedEdgeResponseEntry | null> {
  const edgeCache = getEdgeCache();
  if (edgeCache) {
    try {
      const matched = await edgeCache.match(new Request(cacheUrl, { method: 'GET' }));
      if (matched) {
        const parsed = (await matched.json()) as CachedEdgeResponseEntry;
        if (parsed && typeof parsed.bodyText === 'string' && parsed.expiresAtMs > nowMs) {
          return parsed;
        }
      }
    } catch {
      // Fall through to memory cache / miss
    }
  }

  const memHit = memoryFallbackCache.get(cacheUrl);
  if (!memHit) return null;
  if (memHit.entry.expiresAtMs <= nowMs) {
    memoryFallbackCache.delete(cacheUrl);
    return null;
  }
  // Refresh LRU order
  memoryFallbackCache.delete(cacheUrl);
  memoryFallbackCache.set(cacheUrl, memHit);
  return memHit.entry;
}

export async function writeEdgeResponseCache(
  cacheUrl: string,
  entry: Omit<CachedEdgeResponseEntry, 'cachedAtMs' | 'expiresAtMs'>,
  ttlSeconds: number,
  nowMs: number,
): Promise<void> {
  const clampedTtl = Math.max(
    MIN_EDGE_CACHE_TTL_SECONDS,
    Math.min(MAX_EDGE_CACHE_TTL_SECONDS, Math.round(ttlSeconds)),
  );
  const fullEntry: CachedEdgeResponseEntry = {
    ...entry,
    cachedAtMs: nowMs,
    expiresAtMs: nowMs + clampedTtl * 1000,
  };

  const edgeCache = getEdgeCache();
  if (edgeCache) {
    try {
      const cacheResponse = new Response(JSON.stringify(fullEntry), {
        status: 200,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': `public, max-age=${clampedTtl}`,
        },
      });
      await edgeCache.put(new Request(cacheUrl, { method: 'GET' }), cacheResponse);
      return;
    } catch {
      // Non-fatal: fall through to bounded in-memory fallback
    }
  }

  if (memoryFallbackCache.has(cacheUrl)) {
    memoryFallbackCache.delete(cacheUrl);
  } else if (memoryFallbackCache.size >= FALLBACK_MEMORY_CACHE_MAX_ENTRIES) {
    const oldest = memoryFallbackCache.keys().next().value;
    if (oldest !== undefined) {
      memoryFallbackCache.delete(oldest);
    }
  }
  memoryFallbackCache.set(cacheUrl, { entry: fullEntry });
}
