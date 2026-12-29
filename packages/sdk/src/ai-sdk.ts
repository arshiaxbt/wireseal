// SPDX-License-Identifier: Apache-2.0
import {
  buildWiresealModelId,
  buildWiresealRequestHeaders,
  DEFAULT_WIRESEAL_BASE_URL,
  mergeWiresealModifiers,
  parseWiresealHeaders,
  type ProviderRoutingOptions,
  type WiresealModelModifiers,
  type WiresealResponseMeta,
  type WiresealWebCitation,
} from './index.js';

export {
  buildWiresealModelId,
  parseWiresealHeaders,
  type ProviderRoutingOptions,
  type WiresealModelModifiers,
  type WiresealResponseMeta,
  type WiresealWebCitation,
};

/**
 * Deprecation notice pointing callers to the native Vercel AI SDK v6 (`ProviderV3`) provider.
 */
export const WIRESEAL_AI_SDK_DEPRECATION_NOTICE =
  '@wireseal/sdk/ai-sdk is deprecated; migrate to @wireseal/ai-sdk-provider (2.x) for native Vercel AI SDK v6 (ProviderV3 / LanguageModelV3 / EmbeddingModelV3 / ImageModelV3) support with concurrency-safe providerMetadata.wireseal.';

export const WIRESEAL_CLIENT_REQUEST_ID_HEADER = 'X-Wireseal-Request-Id';

export interface WiresealAiSdkRequestContext {
  readonly requestId: string;
  readonly url: string;
  readonly method: string;
  readonly status: number;
}

export interface CreateWiresealAiSdkOptions {
  readonly apiKey: string;
  readonly baseURL?: string;
  /** Convenience alias for `baseURL`. */
  readonly baseUrl?: string;
  readonly defaultModifiers?: WiresealModelModifiers;
  readonly defaultProviderRouting?: ProviderRoutingOptions;
  readonly sessionId?: string;
  readonly headers?: Record<string, string>;
  readonly fetch?: typeof globalThis.fetch;
  /**
   * Concurrency-safe callback invoked on every response with parsed Wireseal metadata
   * and the per-request context (`requestId`, `url`, `method`, `status`).
   */
  readonly onMeta?: (
    meta: WiresealResponseMeta,
    context: WiresealAiSdkRequestContext,
  ) => void;
  /**
   * Maximum number of per-request metadata entries retained in the request-scoped map
   * (default: 500). Older entries are evicted in FIFO order.
   */
  readonly maxTrackedRequests?: number;
}

/**
 * @deprecated Migrate to `@wireseal/ai-sdk-provider` (`createWiresealProvider`, 2.x) for native
 * Vercel AI SDK v6 `LanguageModelV3` / `ProviderV3` support with per-call `providerMetadata.wireseal`.
 *
 * Drop-in configuration + custom `fetch` wrapper compatible with `@ai-sdk/openai-compatible`.
 */
export interface WiresealAiSdkConfig {
  readonly apiKey: string;
  readonly baseURL: string;
  readonly headers: Record<string, string>;
  readonly fetch: typeof globalThis.fetch;
  /**
   * @deprecated Unsafe under concurrent requests — use `onMeta(meta, ctx)`, `getMeta(requestId)`,
   * or migrate to `@wireseal/ai-sdk-provider`.
   */
  readonly lastMeta: WiresealResponseMeta | null;
  /**
   * @deprecated Unsafe under concurrent requests — use `onMeta(meta, ctx)` or `getMeta(requestId)`.
   */
  getLastMeta(): WiresealResponseMeta | null;
  /** Clears captured metadata entries and legacy `lastMeta`. */
  resetLastMeta(): void;
  /** Returns request-scoped metadata captured for `requestId` (concurrency-safe). */
  getMeta(requestId: string): WiresealResponseMeta | null;
  /** Returns and removes request-scoped metadata captured for `requestId`. */
  consumeMeta(requestId: string): WiresealResponseMeta | null;
  /**
   * Generates a unique `requestId` and matching header object (`X-Wireseal-Request-Id`)
   * so concurrent calls can isolate metadata via `getMeta(requestId)` / `consumeMeta(requestId)`.
   */
  createRequestHeaders(
    requestId?: string,
    extra?: Record<string, string>,
  ): { readonly requestId: string; readonly headers: Record<string, string> };
  /** Builds a Wireseal model slug with this instance's default modifiers + optional overrides. */
  model(modelId: string, overrides?: WiresealModelModifiers): string;
}

function normalizeAiSdkBaseUrl(raw?: string): string {
  let value = (raw ?? DEFAULT_WIRESEAL_BASE_URL).trim();
  while (value.endsWith('/')) {
    value = value.slice(0, -1);
  }
  if (!value) return DEFAULT_WIRESEAL_BASE_URL;
  try {
    const parsed = new URL(value);
    if (parsed.pathname === '/' || parsed.pathname === '') {
      return `${parsed.origin}/v1`;
    }
  } catch {
    // Keep non-URL relative strings untouched
  }
  return value;
}

let fallbackRequestCounter = 0;

function generateRequestId(): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return `wsreq_${globalThis.crypto.randomUUID()}`;
  }
  fallbackRequestCounter += 1;
  return `wsreq_${Date.now().toString(36)}_${fallbackRequestCounter.toString(36)}`;
}

function resolveRequestUrlAndMethod(
  input: Parameters<typeof globalThis.fetch>[0],
  init?: RequestInit,
): { readonly url: string; readonly method: string } {
  if (typeof Request !== 'undefined' && input instanceof Request) {
    return {
      url: input.url,
      method: (init?.method ?? input.method ?? 'GET').toUpperCase(),
    };
  }
  return {
    url: String(input),
    method: (init?.method ?? 'GET').toUpperCase(),
  };
}

/**
 * @deprecated Migrate to `@wireseal/ai-sdk-provider` (`createWiresealProvider`, 2.x) for native
 * Vercel AI SDK v6 `LanguageModelV3` / `ProviderV3` support with concurrency-safe `providerMetadata.wireseal`.
 *
 * Creates a drop-in configuration + custom `fetch` wrapper for `@ai-sdk/openai-compatible`
 * that injects Wireseal V5.0 headers and captures request-scoped response metadata without
 * cross-request race conditions.
 */
export function createWireseal(options: CreateWiresealAiSdkOptions): WiresealAiSdkConfig {
  const apiKey = options.apiKey.trim();
  const baseURL = normalizeAiSdkBaseUrl(options.baseURL ?? options.baseUrl);
  const baseFetch = options.fetch ?? ((input, init) => globalThis.fetch(input, init));
  const maxTrackedRequests =
    typeof options.maxTrackedRequests === 'number' && options.maxTrackedRequests > 0
      ? Math.floor(options.maxTrackedRequests)
      : 500;

  const wiresealHeaders = buildWiresealRequestHeaders({
    modifiers: options.defaultModifiers,
    providerRouting: options.defaultProviderRouting,
    sessionId: options.sessionId,
    extraHeaders: options.headers,
  });

  const metaByRequestId = new Map<string, WiresealResponseMeta>();
  let legacyLatestRequestId: string | null = null;

  const recordRequestMeta = (requestId: string, meta: WiresealResponseMeta): void => {
    if (metaByRequestId.has(requestId)) {
      metaByRequestId.delete(requestId);
    }
    metaByRequestId.set(requestId, meta);
    legacyLatestRequestId = requestId;

    while (metaByRequestId.size > maxTrackedRequests) {
      const oldestKey = metaByRequestId.keys().next().value;
      if (oldestKey === undefined) break;
      metaByRequestId.delete(oldestKey);
    }
  };

  const wrappedFetch: typeof globalThis.fetch = async (input, init) => {
    const mergedHeaders = new Headers();

    if (typeof Request !== 'undefined' && input instanceof Request) {
      input.headers.forEach((value, key) => {
        mergedHeaders.set(key, value);
      });
    }

    if (init?.headers) {
      const initHeaders = new Headers(init.headers);
      initHeaders.forEach((value, key) => {
        mergedHeaders.set(key, value);
      });
    }

    // Inject default Wireseal headers without clobbering per-call explicit overrides
    for (const [key, value] of Object.entries(wiresealHeaders)) {
      if (!mergedHeaders.has(key)) {
        mergedHeaders.set(key, value);
      }
    }

    if (apiKey && !mergedHeaders.has('authorization')) {
      mergedHeaders.set('Authorization', `Bearer ${apiKey}`);
    }

    const existingReqId = mergedHeaders.get(WIRESEAL_CLIENT_REQUEST_ID_HEADER)?.trim();
    const requestId = existingReqId || generateRequestId();
    // Do not leak internal client tracking header unless caller explicitly provided it
    if (!existingReqId) {
      mergedHeaders.delete(WIRESEAL_CLIENT_REQUEST_ID_HEADER);
    }

    const { url, method } = resolveRequestUrlAndMethod(input, init);

    const response = await baseFetch(input, {
      ...init,
      headers: mergedHeaders,
    });

    const meta = parseWiresealHeaders(response.headers);
    recordRequestMeta(requestId, meta);
    options.onMeta?.(meta, {
      requestId,
      url,
      method,
      status: response.status,
    });
    return response;
  };

  const config: Record<string, unknown> = {
    apiKey,
    baseURL,
    headers: { ...wiresealHeaders },
    fetch: wrappedFetch,
  };

  Object.defineProperties(config, {
    lastMeta: {
      get: (): WiresealResponseMeta | null =>
        legacyLatestRequestId ? (metaByRequestId.get(legacyLatestRequestId) ?? null) : null,
      enumerable: false,
      configurable: true,
    },
    getLastMeta: {
      value: (): WiresealResponseMeta | null =>
        legacyLatestRequestId ? (metaByRequestId.get(legacyLatestRequestId) ?? null) : null,
      enumerable: false,
      configurable: true,
    },
    resetLastMeta: {
      value: (): void => {
        legacyLatestRequestId = null;
        metaByRequestId.clear();
      },
      enumerable: false,
      configurable: true,
    },
    getMeta: {
      value: (requestId: string): WiresealResponseMeta | null =>
        metaByRequestId.get(requestId) ?? null,
      enumerable: false,
      configurable: true,
    },
    consumeMeta: {
      value: (requestId: string): WiresealResponseMeta | null => {
        const value = metaByRequestId.get(requestId) ?? null;
        if (value !== null) {
          metaByRequestId.delete(requestId);
        }
        return value;
      },
      enumerable: false,
      configurable: true,
    },
    createRequestHeaders: {
      value: (
        requestId?: string,
        extra?: Record<string, string>,
      ): { readonly requestId: string; readonly headers: Record<string, string> } => {
        const id = requestId?.trim() || generateRequestId();
        return {
          requestId: id,
          headers: {
            ...(extra ?? {}),
            [WIRESEAL_CLIENT_REQUEST_ID_HEADER]: id,
          },
        };
      },
      enumerable: false,
      configurable: true,
    },
    model: {
      value: (modelId: string, overrides?: WiresealModelModifiers): string => {
        const merged = mergeWiresealModifiers(options.defaultModifiers, overrides);
        return buildWiresealModelId(modelId, merged);
      },
      enumerable: false,
      configurable: true,
    },
  });

  return config as unknown as WiresealAiSdkConfig;
}
