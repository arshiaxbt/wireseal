// SPDX-License-Identifier: Apache-2.0
import {
  buildWiresealModelId,
  buildWiresealRequestHeaders,
  DEFAULT_WIRESEAL_BASE_URL,
  parseWiresealHeaders,
  type ProviderRoutingOptions,
  type WiresealModelModifiers,
  type WiresealResponseMeta,
} from './index.js';

export {
  buildWiresealModelId,
  parseWiresealHeaders,
  type ProviderRoutingOptions,
  type WiresealModelModifiers,
  type WiresealResponseMeta,
};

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
  /** Optional callback invoked on every response with parsed Wireseal metadata. */
  readonly onMeta?: (meta: WiresealResponseMeta) => void;
}

/**
 * Drop-in configuration + custom `fetch` wrapper compatible with `@ai-sdk/openai-compatible`:
 *
 * ```ts
 * import { createOpenAICompatible } from '@ai-sdk/openai-compatible';
 * import { createWireseal } from '@wireseal/sdk/ai-sdk';
 *
 * const ws = createWireseal({ apiKey: process.env.WIRESEAL_API_KEY!, defaultModifiers: { redact: true } });
 * const wireseal = createOpenAICompatible({ name: 'wireseal', ...ws });
 * ```
 */
export interface WiresealAiSdkConfig {
  readonly apiKey: string;
  readonly baseURL: string;
  readonly headers: Record<string, string>;
  readonly fetch: typeof globalThis.fetch;
  /** Parsed Wireseal metadata from the most recent HTTP response. */
  readonly lastMeta: WiresealResponseMeta | null;
  /** Returns parsed Wireseal metadata from the most recent HTTP response. */
  getLastMeta(): WiresealResponseMeta | null;
  /** Clears captured `lastMeta`. */
  resetLastMeta(): void;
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

/**
 * Creates a drop-in configuration + custom `fetch` wrapper for Vercel AI SDK
 * (`@ai-sdk/openai-compatible`) that automatically injects Wireseal V5.0 headers
 * (`X-Wireseal-Redact`, `X-Wireseal-Compact`, `X-Wireseal-Online`, `X-Wireseal-Cache`,
 * `X-Wireseal-Never-Stop`, `X-Wireseal-Zdr-Only`, `X-Wireseal-Session-Id`,
 * `X-Wireseal-Provider-*`, `X-Wireseal-Sort`, `X-Wireseal-Allow-Fallback`)
 * and captures `lastMeta` from every response.
 */
export function createWireseal(options: CreateWiresealAiSdkOptions): WiresealAiSdkConfig {
  const apiKey = options.apiKey.trim();
  const baseURL = normalizeAiSdkBaseUrl(options.baseURL ?? options.baseUrl);
  const baseFetch = options.fetch ?? ((input, init) => globalThis.fetch(input, init));

  const wiresealHeaders = buildWiresealRequestHeaders({
    modifiers: options.defaultModifiers,
    providerRouting: options.defaultProviderRouting,
    sessionId: options.sessionId,
    extraHeaders: options.headers,
  });

  let latestMeta: WiresealResponseMeta | null = null;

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

    const response = await baseFetch(input, {
      ...init,
      headers: mergedHeaders,
    });

    const meta = parseWiresealHeaders(response.headers);
    latestMeta = meta;
    options.onMeta?.(meta);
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
      get: (): WiresealResponseMeta | null => latestMeta,
      enumerable: false,
      configurable: true,
    },
    getLastMeta: {
      value: (): WiresealResponseMeta | null => latestMeta,
      enumerable: false,
      configurable: true,
    },
    resetLastMeta: {
      value: (): void => {
        latestMeta = null;
      },
      enumerable: false,
      configurable: true,
    },
    model: {
      value: (modelId: string, overrides?: WiresealModelModifiers): string => {
        const merged: WiresealModelModifiers = {
          ...(options.defaultModifiers ?? {}),
          ...(overrides ?? {}),
        };
        return buildWiresealModelId(modelId, merged);
      },
      enumerable: false,
      configurable: true,
    },
  });

  return config as unknown as WiresealAiSdkConfig;
}
