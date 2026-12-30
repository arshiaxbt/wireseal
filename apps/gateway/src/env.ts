// SPDX-License-Identifier: AGPL-3.0-only
import {
  createReceiptStore,
  type D1DatabaseLike,
  type R2BucketLike,
} from '@wireseal/db';
import {
  diagnosticErrorType,
  InMemoryReceiptStore,
  type QuotaSource,
  type ReceiptStore,
  type UpstreamProviderId,
  type UserRoutingPreset,
} from '@wireseal/shared';
import type { Context } from 'hono';

export interface KVNamespaceLike {
  get(key: string, options?: 'text' | { type: 'text' }): Promise<string | null>;
  get<T = unknown>(key: string, options: 'json' | { type: 'json' }): Promise<T | null>;
  put(
    key: string,
    value: string,
    options?: { expiration?: number; expirationTtl?: number; metadata?: unknown },
  ): Promise<void>;
  delete(key: string): Promise<void>;
}

export interface DurableObjectStubLike {
  fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response>;
  acquire?(input: unknown): Promise<unknown>;
  acquireWithCooldowns?(input: unknown): Promise<unknown>;
  release?(input: unknown): Promise<unknown>;
  releaseAndRecordCall?(input: unknown): Promise<unknown>;
  setCooldown?(input: unknown): Promise<unknown>;
  clearCooldown?(input: unknown): Promise<unknown>;
  getActiveCooldowns?(input: unknown): Promise<unknown>;
  recordCompletedCall?(input: unknown): Promise<unknown>;
  recordFailover?(input: unknown): Promise<unknown>;
  getDailyTelemetry?(input: unknown): Promise<unknown>;
}

export interface DurableObjectNamespaceLike {
  idFromName(name: string): unknown;
  get(id: unknown): DurableObjectStubLike;
}

export interface AnalyticsEngineDataPoint {
  readonly blobs?: readonly (string | ArrayBuffer | null)[];
  readonly doubles?: readonly number[];
  readonly indexes?: readonly (string | ArrayBuffer | null)[];
}

export interface AnalyticsEngineDatasetLike {
  writeDataPoint(event?: AnalyticsEngineDataPoint): void;
}

export interface HyperdriveBindingLike {
  readonly connectionString: string;
}

export interface ServiceBindingLike {
  fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response>;
}

/**
 * Gateway Worker bindings.
 * Strictly enforces Zero-Operator-AI-Spend:
 * - ZERO operator upstream AI API keys (`OPENROUTER_API_KEY`, `GROQ_API_KEY`, etc. omitted).
 * - ZERO Cloudflare Workers `[ai]` binding (`AI` omitted).
 * Only optional upstream base-URL overrides are accepted for testing / self-hosted proxies.
 */
export interface GatewayBindings {
  ENVIRONMENT?: string;
  FEATUREFLIP_SERVER_KEY?: string;
  ALLOW_EPHEMERAL_SIGNING_KEY?: string;
  RECEIPT_STORE_DRIVER?: string;
  readonly RECEIPT_PERSIST_SAMPLE_RATE?: string;
  WIRESEAL_ORIGIN?: string;
  TLOG_ORIGIN?: string;
  WEB_APP_URL?: string;
  WIRESEAL_ED25519_PRIVATE_KEY?: string;
  WIRESEAL_ED25519_KEY_ID?: string;
  WIRESEAL_ED25519_PREVIOUS_PUBLIC_KEYS_JSON?: string;
  WIRESEAL_ED25519_ADDITIONAL_PUBLIC_JWKS?: string;
  WIRESEAL_BYOK_MASTER_KEY?: string;
  WIRESEAL_SELFHOST_API_KEY?: string;
  WIRESEAL_INTERNAL_SECRET?: string;
  INTERNAL_VERIFIER_SECRET?: string;
  SENTRY_DSN?: string;
  TURNSTILE_SECRET_KEY?: string;
  DATABASE_URL?: string;
  OPENROUTER_BASE_URL?: string;
  OPENROUTER_MODELS_URL?: string;
  NVIDIA_NIM_BASE_URL?: string;
  NVIDIA_NIM_MODELS_URL?: string;
  GOOGLE_GEMINI_BASE_URL?: string;
  GROQ_BASE_URL?: string;
  KILO_GATEWAY_BASE_URL?: string;
  KILO_GATEWAY_MODELS_URL?: string;
  CLOUDFLARE_AI_BASE_URL?: string;
  REQUESTY_BASE_URL?: string;
  REQUESTY_MODELS_URL?: string;
  COHERE_BASE_URL?: string;
  VAAYA_BASE_URL?: string;
  VAAYA_MODELS_URL?: string;
  CLOD_BASE_URL?: string;
  CLOD_MODELS_URL?: string;
  FREEINFERENCE_BASE_URL?: string;
  FREEINFERENCE_MODELS_URL?: string;
  ORCAROUTER_BASE_URL?: string;
  ORCAROUTER_MODELS_URL?: string;
  BAZAARLINK_BASE_URL?: string;
  BAZAARLINK_MODELS_URL?: string;
  NOUS_PORTAL_BASE_URL?: string;
  NOUS_PORTAL_MODELS_URL?: string;
  AMD_TOKEN_FACTORY_BASE_URL?: string;
  MODELSCOPE_BASE_URL?: string;
  MODELSCOPE_MODELS_URL?: string;
  COARENA_BASE_URL?: string;
  COARENA_MODELS_URL?: string;
  KADO_BASE_URL?: string;
  KADO_MODELS_URL?: string;
  AIHORDE_BASE_URL?: string;
  AIHORDE_MODELS_URL?: string;
  BLOCKRUN_BASE_URL?: string;
  BLOCKRUN_MODELS_URL?: string;
  MUNITO_BASE_URL?: string;
  MUNITO_MODELS_URL?: string;
  TOKENROUTER_BASE_URL?: string;
  DL_NEW_BASE_URL?: string;
  KITANI_BASE_URL?: string;
  KITANI_MODELS_URL?: string;
  TOKENHARBOR_BASE_URL?: string;
  ZRO_BASE_URL?: string;
  WATERFALL_BASE_URL?: string;
  WATERFALL_MODELS_URL?: string;
  LLMTR_BASE_URL?: string;
  LLMTR_MODELS_URL?: string;
  GONKA_BASE_URL?: string;
  GONKA_MODELS_URL?: string;
  RUNCRATE_BASE_URL?: string;
  RUNCRATE_MODELS_URL?: string;
  ROUTEWAY_BASE_URL?: string;
  ROUTEWAY_MODELS_URL?: string;
  MERKIUM_BASE_URL?: string;
  OPENTYPHOON_BASE_URL?: string;
  OPENTYPHOON_MODELS_URL?: string;
  PLUGSKY_BASE_URL?: string;
  PLUGSKY_MODELS_URL?: string;
  MALIBU_BASE_URL?: string;
  MALIBU_MODELS_URL?: string;
  SYNAP402_BASE_URL?: string;
  SYNAP402_MODELS_URL?: string;
  MOONDREAM_BASE_URL?: string;
  MOONDREAM_MODELS_URL?: string;
  INPHERIO_BASE_URL?: string;
  INPHERIO_MODELS_URL?: string;
  SILICONFLOW_BASE_URL?: string;
  SILICONFLOW_MODELS_URL?: string;
  LLM_KIWI_BASE_URL?: string;
  Z_AI_BASE_URL?: string;
  INFERAFT_BASE_URL?: string;
  /** Optional OAuth client secrets & token endpoint overrides for user-owned OAuth refresh flows. */
  CLOUDFLARE_OAUTH_CLIENT_SECRET?: string;
  KADO_OAUTH_CLIENT_SECRET?: string;
  KILO_OAUTH_TOKEN_URL?: string;
  CLOUDFLARE_OAUTH_TOKEN_URL?: string;
  KADO_OAUTH_TOKEN_URL?: string;
  GLOBAL_DAILY_REQUEST_BUDGET?: string;
  GLOBAL_DAILY_TOKEN_BUDGET?: string;
  USER_DEFAULT_RPM?: string;
  USER_BYOK_RPM?: string;
  USER_DEFAULT_RPD?: string;
  USER_DEFAULT_TPD?: string;
  /** Optional Cloudflare Analytics Engine SQL API credentials for Observatory 7d/30d aggregation. */
  CF_ACCOUNT_ID?: string;
  CF_AE_API_TOKEN?: string;
  CF_AE_DATASET?: string;
  RECEIPTS_D1?: D1DatabaseLike;
  RECEIPTS_R2?: R2BucketLike;
  GATEWAY_KV?: KVNamespaceLike;
  QUOTA_DO?: DurableObjectNamespaceLike;
  NEON_HD?: HyperdriveBindingLike;
  USAGE_AE?: AnalyticsEngineDatasetLike;
  VERIFIER?: ServiceBindingLike;
}

export interface ProviderCredentialEntry {
  readonly apiKey: string;
  readonly quotaSource: QuotaSource;
  readonly keyLabel?: string;
  readonly expiresAt?: string | null;
}

export type ProviderCredentialResolver = (options: {
  readonly userId: string;
  readonly provider: UpstreamProviderId;
}) => Promise<ProviderCredentialEntry | readonly ProviderCredentialEntry[] | null>;

export type UserCredentialsListResolver = (
  userId: string,
) => Promise<
  readonly (ProviderCredentialEntry & { readonly provider: UpstreamProviderId })[]
>;

export type UserCombosResolver = (userId: string) => Promise<readonly UserRoutingPreset[]>;

export type SleepFn = (ms: number) => Promise<void>;

export type ApiKeyUsedHook = (info: {
  readonly apiKeyId: string;
  readonly userId: string;
  readonly timestampMs: number;
}) => Promise<void> | void;

export interface GatewayRuntimeDeps {
  readonly fetchImpl: typeof globalThis.fetch;
  /** DNS-pinned fetch for user-supplied outbound URLs (injected on self-hosted Node). */
  readonly userOutboundFetchImpl?: typeof globalThis.fetch;
  readonly receiptStore?: ReceiptStore;
  readonly resolveProviderCredential?: ProviderCredentialResolver;
  readonly resolveUserCredentials?: UserCredentialsListResolver;
  readonly resolveUserCombos?: UserCombosResolver;
  readonly sleepImpl?: SleepFn;
  readonly onApiKeyUsed?: ApiKeyUsedHook;
  readonly now: () => number;
}

export interface AppVariables {
  readonly runtime: GatewayRuntimeDeps;
  rateLimitRpm?: number;
  selfHostAuthenticated?: boolean;
}

export type AppEnv = {
  Bindings: GatewayBindings;
  Variables: AppVariables;
};

export interface EdgeCacheLike {
  match(request: RequestInfo | URL): Promise<Response | undefined>;
  put(request: RequestInfo | URL, response: Response): Promise<void>;
}

/**
 * Safely resolves Cloudflare Workers Cache API (`caches.default`).
 * Returns null in Node.js Vitest or environments where `caches.default` is unavailable.
 */
export function getEdgeCache(): EdgeCacheLike | null {
  const globalCaches = (globalThis as { caches?: { default?: EdgeCacheLike } }).caches;
  if (!globalCaches || !globalCaches.default) {
    return null;
  }
  const cache = globalCaches.default;
  if (typeof cache.match !== 'function' || typeof cache.put !== 'function') {
    return null;
  }
  return cache;
}

/**
 * Clones a Cloudflare Workers `caches.default.match()` Response into a fresh Response
 * with mutable headers so downstream Hono `cors()` middleware never throws
 * `TypeError: Can't modify immutable headers` on custom domains.
 */
export function cloneMutableResponse(cached: Response): Response {
  return new Response(cached.body, {
    status: cached.status,
    statusText: cached.statusText,
    headers: new Headers(cached.headers),
  });
}

/**
 * Safely schedules background promises via Cloudflare Workers `ExecutionContext.waitUntil`.
 * Falls back cleanly in unit tests invoked without an ExecutionContext.
 */
export function safeWaitUntil(c: Context<AppEnv>, promise: Promise<unknown>): void {
  const handled = promise.catch((err) => {
    console.error('[wireseal-gateway] background task failed:', diagnosticErrorType(err));
  });
  try {
    c.executionCtx.waitUntil(handled);
  } catch {
    // No context in local tests. The rejection handler is already attached.
  }
}

let sharedMemoryStore: InMemoryReceiptStore | null = null;

export function transparencyLogOrigin(env: GatewayBindings): string {
  return env.TLOG_ORIGIN?.trim() || env.WIRESEAL_ORIGIN?.trim() || 'wireseal.dev/transparency/v1';
}

export function resolveReceiptStore(
  env: GatewayBindings,
  override?: ReceiptStore,
): ReceiptStore | null {
  if (override) {
    return override;
  }
  const driver = (env.RECEIPT_STORE_DRIVER ?? 'd1').trim().toLowerCase();
  if (driver === 'memory') {
    if (!sharedMemoryStore) {
      sharedMemoryStore = new InMemoryReceiptStore();
    }
    return sharedMemoryStore;
  }
  if (driver === 'd1' && !env.RECEIPTS_D1) {
    return null;
  }
  if (driver === 'r2' && !env.RECEIPTS_R2) {
    return null;
  }
  return createReceiptStore({
    driver,
    d1: env.RECEIPTS_D1,
    r2: env.RECEIPTS_R2,
  });
}

export function isDevOrTestEnvironment(env: GatewayBindings): boolean {
  const mode = (env.ENVIRONMENT ?? '').trim().toLowerCase();
  return mode === 'dev' || mode === 'test';
}

export function parsePositiveInt(value: string | undefined, fallback: number): number {
  if (!value) return fallback;
  const parsed = Number.parseInt(value.trim(), 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}
