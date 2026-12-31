// SPDX-License-Identifier: AGPL-3.0-only
import {
  ALL_MODELS,
  COMBO_MODEL_PREFIX,
  ELITE_MODELS,
  getAliasById,
  getModelById,
  getNeverStopChainForModel,
  isInlineModelChain,
  JSON_SCHEMA_NATIVE_PROVIDERS,
  LLM_PROVIDER_IDS,
  ModelStatusRecordSchema,
  ModelStatusSnapshotSchema,
  parseInlineModelChain,
  parseModelSlugModifiers,
  PROVIDER_METADATA,
  resolveModelOrAlias,
  sha256Hex,
  UPSTREAM_PROVIDER_IDS,
  WIRESEAL_HEADERS,
  ZERO_SIGNUP_CLOUD_PROVIDER_SET,
  type LlmUpstreamProviderId,
  type ModelHealthEntry,
  type ModelHealthSnapshotV1,
  type ModelStatusRecord,
  type ModelStatusSnapshot,
  type ProofTier,
  type ProviderRoutingPreferences,
  type ProviderRoutingSort,
  type QuotaSource,
  type RouteComplexityTier,
  type SemanticAlias,
  type UpstreamProviderId,
  type UpstreamRoute,
  type WiresealErrorCode,
  type WiresealErrorContext,
  type WiresealErrorLimitType,
  type WiresealExhaustedProviderInfo,
  type WiresealModel,
} from '@wireseal/shared';
import type {
  GatewayBindings,
  ProviderCredentialResolver,
  SleepFn,
  UserCombosResolver,
  UserCredentialsListResolver,
} from '../env.js';
import {
  inferProviderFromKeyPrefix,
  isModelAllowedForPrincipal,
  resolveAllUserProviderCredentials,
  type AuthenticatedPrincipal,
  type ResolvedProviderCredential,
} from './auth.js';
import {
  isExplicitMaintenanceUpstreamError,
  isModelLiveAvailable,
  isRouteLiveAvailable,
  readActiveProviderOutages,
  readCachedCatalogSyncV2,
  readModelHealthSnapshot,
  recordProviderMaintenanceOutage,
  type MultiProviderCatalogSyncResult,
  type ProviderOutageEntry,
} from './catalog-sync.js';
import { loadUserRoutingPresets } from './combos.js';
import {
  classifyPromptComplexity,
  type PromptComplexityInput,
  type PromptComplexityResult,
} from './complexity-classifier.js';
import { loadGatewayFlags, type GatewayFeatureFlags } from './feature-flags.js';
import { hedgeDelayMs, raceFirstByte, type HedgeOutcome, type HopResponse } from './hedging.js';
import {
  getLiveProviderSpeedMap,
  getWarmLiveProviderSpeedMapSync,
  inTelemetryWindow,
  recordLiveTelemetryFailure,
  type LiveProviderSpeedScore,
} from './live-telemetry.js';
import {
  acquireQuotaWithCooldowns,
  BALANCE_EXHAUSTED_COOLDOWN_REASON,
  BALANCE_EXHAUSTED_COOLDOWN_SECONDS,
  clampCooldownSeconds,
  getActiveProviderCooldowns,
  PARTIAL_BALANCE_COOLDOWN_REASON,
  releaseQuotaLease,
  setProviderCooldown,
  type AcquireQuotaInput,
  type AcquireQuotaResult,
  type CooldownRecord,
  type QuotaRateLimitInfo,
} from './quota-do.js';
import { toUpstream429RateLimitSnapshot } from './rate-limit-headers.js';
import {
  ClientAbortedError,
  DEFAULT_GEMINI_TTFB_TIMEOUT_MS,
  DEFAULT_UPSTREAM_TTFB_TIMEOUT_MS,
  dispatchToUpstream,
  REASONING_GEMINI_TTFB_TIMEOUT_MS,
  REASONING_UPSTREAM_TTFB_TIMEOUT_MS,
  UpstreamHttpError,
  type NormalizedChatRequest,
  type NormalizedMessage,
  type UpstreamInvocationResult,
} from './upstreams/index.js';

export const KV_MODELS_STATUS_KEY = 'models:status:latest';
export const MODEL_STATUS_ISOLATE_TTL_MS = 15_000;
export const FAILOVER_UPSTREAM_STATUSES = new Set([402, 408, 429, 502, 503, 504]);
const RETRYABLE_UPSTREAM_STATUSES = FAILOVER_UPSTREAM_STATUSES;
/**
 * Provider-specific 4xx rejections that fail over cleanly to the next candidate route/model
 * when another candidate exists, WITHOUT writing a global key-wide DO cooldown.
 */
export const ROUTE_FAILOVER_4XX_STATUSES = new Set([400, 401, 403, 404, 413, 422]);

function isBalanceCooldownReason(reason: string): boolean {
  return (
    reason === BALANCE_EXHAUSTED_COOLDOWN_REASON ||
    reason === PARTIAL_BALANCE_COOLDOWN_REASON
  );
}

function mapQuotaReasonToLimitType(reason: string): WiresealErrorLimitType {
  if (reason === 'user_rpm_exceeded') return 'rpm';
  if (reason === 'user_rpd_exceeded' || reason === 'global_rpd_exceeded') return 'rpd';
  return 'tpd';
}

function getConnectedProvidersList(
  userCreds: ReadonlyMap<UpstreamProviderId, ResolvedProviderCredential[]>,
): UpstreamProviderId[] {
  const connected: UpstreamProviderId[] = [];
  for (const [provider, creds] of userCreds.entries()) {
    if (creds.length > 0) {
      connected.push(provider);
    }
  }
  return connected;
}

function formatProviderCredentialLabel(provider: UpstreamProviderId): string {
  const meta = PROVIDER_METADATA[provider];
  return meta.oauthSupported ? `${meta.name} (1-Click OAuth)` : `${meta.name} (Free BYOK)`;
}

function buildCredentialRequiredError(options: {
  readonly subjectLabel: string;
  readonly requiredProviders: readonly UpstreamProviderId[];
  readonly connectedProviders: readonly UpstreamProviderId[];
  readonly offlineZeroSignupProviders?: readonly UpstreamProviderId[];
  readonly isAlias: boolean;
  readonly customDefaultMessage?: string;
}): RouteResolutionError {
  const required = [...new Set(options.requiredProviders)];
  const connected = [...new Set(options.connectedProviders)];
  const offlineZeroSignup = [...new Set(options.offlineZeroSignupProviders ?? [])];
  const unconnectedRequired = required.filter((p) => !connected.includes(p));
  const displayRequired = unconnectedRequired.length > 0 ? unconnectedRequired : required;
  const supportsOAuth = displayRequired.some((p) => PROVIDER_METADATA[p].oauthSupported);
  const hasOpenRouter = required.includes('openrouter');
  const openRouterConnected = connected.includes('openrouter');
  const nonOpenRouter = displayRequired.filter((p) => p !== 'openrouter');
  const providerListText =
    displayRequired.length > 0
      ? displayRequired.slice(0, 5).map(formatProviderCredentialLabel).join(', ') +
        (displayRequired.length > 5 ? `, +${displayRequired.length - 5} more` : '')
      : 'a supported free provider';
  const nonOpenRouterText =
    nonOpenRouter.length > 0
      ? nonOpenRouter.slice(0, 4).map(formatProviderCredentialLabel).join(', ') +
        (nonOpenRouter.length > 4 ? `, +${nonOpenRouter.length - 4} more` : '')
      : '';
  const offlineZeroSignupClause =
    offlineZeroSignup.length > 0
      ? ` (zero-signup ${offlineZeroSignup.map((p) => PROVIDER_METADATA[p]?.name ?? p).join(', ')} temporarily offline)`
      : '';

  let message: string;
  if (!hasOpenRouter) {
    if (openRouterConnected) {
      message = offlineZeroSignupClause
        ? `${options.subjectLabel} has no active route right now${offlineZeroSignupClause} and is not served by OpenRouter — it requires your own free credential for ${providerListText}. Pass X-Provider-Key or connect one in /keys. Wireseal never uses operator API keys.`
        : `${options.subjectLabel} is not served by OpenRouter — it requires your own free credential for ${providerListText}. Pass X-Provider-Key or connect one in /keys. Wireseal never uses operator API keys.`;
    } else {
      message = `${options.subjectLabel} requires your own free provider credential for ${providerListText}${offlineZeroSignupClause} (OpenRouter does not offer a free route for this model). Wireseal never uses operator API keys.`;
    }
  } else if (openRouterConnected) {
    message = `${options.subjectLabel} has no active route on your connected providers (${connected.join(', ')})${offlineZeroSignupClause}; connect ${nonOpenRouterText || providerListText} or pass X-Provider-Key. Wireseal never uses operator API keys.`;
  } else if (options.customDefaultMessage) {
    message = options.customDefaultMessage;
  } else {
    message = `${options.subjectLabel} requires your own free provider credential${offlineZeroSignupClause} (connect 1-Click OpenRouter OAuth${nonOpenRouterText ? `, ${nonOpenRouterText},` : ''} or pass X-Provider-Key). Wireseal never uses operator API keys.`;
  }

  return new RouteResolutionError({
    status: 401,
    code: 'user_credential_required',
    message,
    wireseal: {
      code: 'user_credential_required',
      limitType: 'credential_required',
      // Keep badge and message body strictly consistent by reporting the actionable providers.
      requiredProviders: displayRequired,
      connectedProviders: connected,
      supportsOAuth,
      suggestedModifiers: options.isAlias ? [':never-stop'] : [':never-stop', ':fallback'],
    },
  });
}

function buildModelOfflineError(
  subject: string,
  offlineProviders: readonly UpstreamProviderId[],
  requiredProviders: readonly UpstreamProviderId[],
  connectedProviders: readonly UpstreamProviderId[],
  prunedReason?: string,
): RouteResolutionError {
  const reason = prunedReason ? ` (${prunedReason})` : '';
  const scope = offlineProviders.length
    ? ` on your connected provider(s) (${offlineProviders.map((p) => PROVIDER_METADATA[p]?.name ?? p).join(', ')})`
    : ' at upstream providers';
  return new RouteResolutionError({
    status: 503,
    code: 'model_offline',
    message: `${subject} is currently offline${scope}${reason}.`,
    retryAfterSeconds: 60,
    wireseal: {
      code: 'model_offline',
      limitType: 'model_offline',
      requiredProviders,
      connectedProviders,
      suggestedModifiers: [':never-stop', ':fallback'],
    },
  });
}

function buildCooldownExhaustedError(
  subject: string,
  minCooldownSeconds: number | null,
  reasons: ReadonlySet<string>,
  context?: {
    readonly zdrOnly?: boolean;
    readonly exhaustedProviders?: readonly WiresealExhaustedProviderInfo[];
    readonly requiredProviders?: readonly UpstreamProviderId[];
    readonly connectedProviders?: readonly UpstreamProviderId[];
  },
): RouteResolutionError {
  const retryAfter = minCooldownSeconds ?? 30;
  const hasBalance = [...reasons].some(isBalanceCooldownReason);
  const hasNonBalance = [...reasons].some((r) => !isBalanceCooldownReason(r));
  const exhausted = context?.exhaustedProviders ?? [];
  const exhaustedNames = [...new Set(exhausted.map((e) => PROVIDER_METADATA[e.provider]?.name ?? e.provider))];
  const exhaustedSuffix =
    exhaustedNames.length > 0 ? ` (${exhaustedNames.join(', ')})` : '';

  const wireseal: WiresealErrorContext = {
    code: 'provider_cooldown_exhausted',
    limitType: hasBalance && !hasNonBalance ? 'balance_exhausted' : 'cooldown',
    ...(context?.requiredProviders ? { requiredProviders: context.requiredProviders } : {}),
    ...(context?.connectedProviders ? { connectedProviders: context.connectedProviders } : {}),
    ...(exhausted.length > 0 ? { exhaustedProviders: exhausted } : {}),
    suggestedModifiers: [':never-stop'],
  };

  if (context?.zdrOnly) {
    return new RouteResolutionError({
      status: 429,
      code: 'all_provider_routes_rate_limited',
      message: `Connected ZDR routes for ${subject}${exhaustedSuffix} are cooling down. Retry after ${retryAfter}s.`,
      retryAfterSeconds: retryAfter,
      wireseal,
    });
  }
  if (hasBalance && !hasNonBalance) {
    return new RouteResolutionError({
      status: 402,
      code: 'all_provider_routes_balance_exhausted',
      message: `All connected routes for ${subject}${exhaustedSuffix} are in 402 balance-exhausted cooldown. Retry after ${retryAfter}s or top up / clear cooldown.`,
      retryAfterSeconds: retryAfter,
      wireseal,
    });
  }
  if (hasBalance && hasNonBalance) {
    return new RouteResolutionError({
      status: 429,
      code: 'all_provider_routes_rate_limited',
      message: `All connected routes for ${subject}${exhaustedSuffix} are in 429/402 cooldown. Retry after ${retryAfter}s.`,
      retryAfterSeconds: retryAfter,
      wireseal,
    });
  }
  return new RouteResolutionError({
    status: 429,
    code: 'all_provider_routes_rate_limited',
    message: `All connected routes for ${subject}${exhaustedSuffix} are in 429 cooldown. Retry after ${retryAfter}s.`,
    retryAfterSeconds: retryAfter,
    wireseal,
  });
}

/**
 * Parses `X-Wireseal-Never-Stop` header (`true` or `1`, case-insensitive).
 */
export function isNeverStopHeaderEnabled(value: string | null | undefined): boolean {
  if (!value) return false;
  const normalized = value.trim().toLowerCase();
  return normalized === 'true' || normalized === '1';
}

/** Keep the provider's detail available for local compatibility, maintenance
 * and rate-limit classification. Never include it in redacted replies, even
 * inside an individual exhausted-provider reason. */
function clientUpstreamError(error: UpstreamHttpError, redact: boolean): UpstreamHttpError {
  const { code, provider, status } = error;
  const transport = code === 'upstream_network_error' || code === 'upstream_stream_error';
  if (!redact && !transport && code !== 'invalid_upstream_json') return error;

  let problem = 'request failed';
  if (transport) problem = 'connection failed';
  else if (code === 'invalid_upstream_json') problem = 'returned an invalid reply';
  else if (code === 'upstream_ttfb_timeout') problem = 'TTFB timeout';
  else if (code === 'upstream_body_timeout') problem = 'body read timeout';
  else if (status === 429) {
    problem = /\bdaily\b|\brpd\b|per day/i.test(error.message) ? 'daily limit reached' : 'rate limit reached';
  } else if (status === 402) problem = 'balance exhausted';
  else if (status === 401 || status === 403) problem = 'authorization failed';
  return new UpstreamHttpError({
    message: `Upstream ${provider} ${problem} (HTTP ${status}).`,
    code, provider, status,
    compatFallbacks: error.compatFallbacks,
    schemaRetrySpent: error.schemaRetrySpent,
    retryAfterSeconds: error.retryAfterSeconds,
    rateLimitHints: error.rateLimitHints,
    observedAtMs: error.observedAtMs,
  });
}

function classifyFailoverReason(err: UpstreamHttpError): string {
  if (err.status === 402) {
    return BALANCE_EXHAUSTED_COOLDOWN_REASON;
  }
  if (err.status === 408) {
    return 'upstream_408_timeout';
  }
  if (err.status === 429) {
    return 'upstream_429_rate_limited';
  }
  if (err.status === 400) {
    return 'upstream_400_provider_rejected';
  }
  if (err.status === 401) {
    return 'upstream_401_key_invalid';
  }
  if (err.status === 403) {
    return 'upstream_403_forbidden';
  }
  if (err.status === 404) {
    return 'upstream_404_route_unavailable';
  }
  if (err.status === 413) {
    return 'upstream_413_payload_too_large';
  }
  if (err.status === 422) {
    return 'upstream_422_provider_rejected';
  }
  if (err.code === 'upstream_ttfb_timeout' || err.code === 'upstream_body_timeout' || err.status === 504) {
    return 'upstream_timeout';
  }
  if (err.status >= 500) {
    return 'upstream_5xx';
  }
  return `upstream_${err.status}`;
}

export class RouteResolutionError extends Error {
  readonly status: 401 | 402 | 403 | 404 | 422 | 429 | 503;
  readonly code: string;
  readonly retryAfterSeconds: number | null;
  rateLimit?: QuotaRateLimitInfo;
  readonly wireseal?: WiresealErrorContext;

  constructor(options: {
    status: 401 | 402 | 403 | 404 | 422 | 429 | 503;
    code: string;
    message: string;
    retryAfterSeconds?: number | null;
    rateLimit?: QuotaRateLimitInfo;
    wireseal?: WiresealErrorContext;
  }) {
    super(options.message);
    this.name = 'RouteResolutionError';
    this.status = options.status;
    this.code = options.code;
    this.retryAfterSeconds = options.retryAfterSeconds ?? null;
    if (options.rateLimit) {
      this.rateLimit = options.rateLimit;
    }
    if (options.wireseal) {
      this.wireseal = options.wireseal;
    }
  }
}

export interface RouteCandidate {
  readonly model: WiresealModel;
  readonly route: UpstreamRoute;
  readonly keyLabel: string;
  readonly quotaSource: QuotaSource;
  readonly apiKey: string;
  readonly proofTier: ProofTier;
  readonly isFallbackModel: boolean;
  readonly healthState?: ModelHealthEntry['state'];
  readonly estimatedTtftMs?: number;
  /** A synthetic check times the whole response, never a streamed first token. */
  readonly probeLatencyMs?: number;
  /** Initial cooldown for a key admitted conditionally on a micro-queue wait. */
  readonly queuedCooldown?: CooldownRecord;
}

export interface RoutedExecutionResult {
  readonly requestedModelId: string;
  readonly servedModelId: string;
  readonly candidate: RouteCandidate;
  readonly upstream: UpstreamInvocationResult;
  readonly failoverCount: number;
  readonly failoverReason?: string;
  readonly attemptedProviders: readonly string[];
  readonly routeTier?: RouteComplexityTier;
  readonly routeReason?: string;
  readonly comboSlug?: string;
  readonly neverStop?: boolean;
  readonly queuedMs: number;
  /** Present only if a second upstream was actually dispatched in parallel. */
  readonly hedgeDelayMs?: number;
  /** Start timestamp (ms) of the winning upstream attempt, excluding prior failed hops. */
  readonly attemptStartedAtMs?: number;
  /** Shared interactive deadline, including any downstream schema repair. */
  readonly deadlineAtMs?: number;
}

export interface NormalizedModelStatusEntry {
  readonly modelId: string;
  readonly proofTier: ProofTier;
  readonly isQuarantined: boolean;
  readonly quarantinedProviders: readonly string[];
  readonly liveAvailable: boolean | null;
  readonly timingAtMs: number | null;
  readonly v3Record?: ModelStatusRecord;
  readonly legacySnapshot?: ModelStatusSnapshot;
}

export interface UnifiedModelStatusSnapshot {
  readonly entries: Map<string, NormalizedModelStatusEntry>;
  readonly updatedAtMs: number | null;
  readonly newestEntryTimestampMs: number | null;
}

interface IsolateModelStatusCacheEntry {
  readonly snapshot: UnifiedModelStatusSnapshot;
  readonly cachedAtMs: number;
}

const modelStatusIsolateCache = new Map<string, IsolateModelStatusCacheEntry>();

export const SESSION_AFFINITY_TTL_MS = 10 * 60 * 1000;
const SESSION_AFFINITY_MAX_ENTRIES = 512;
const LLM_PROVIDER_ID_SET = new Set<string>(LLM_PROVIDER_IDS);
const ALL_UPSTREAM_PROVIDER_ID_SET = new Set<string>(UPSTREAM_PROVIDER_IDS);
const VALID_ROUTING_SORTS = new Set<string>(['latency', 'throughput', 'zdr']);

interface SessionAffinityEntry {
  readonly provider: LlmUpstreamProviderId;
  readonly atMs: number;
}

const sessionAffinityMap = new Map<string, SessionAffinityEntry>();

/** @internal */
export function resetSessionAffinityCacheForTests(): void {
  sessionAffinityMap.clear();
}

/** @internal */
export function resetModelStatusCacheForTests(): void {
  modelStatusIsolateCache.clear();
  sessionAffinityMap.clear();
}

function extractPlainTextFromMessage(msg: NormalizedMessage): string {
  if (typeof msg.content === 'string') return msg.content;
  if (Array.isArray(msg.content)) {
    return msg.content
      .filter((p): p is { readonly type: 'text'; readonly text: string } => p.type === 'text')
      .map((p) => p.text)
      .join('\n');
  }
  return '';
}

/**
 * Computes the bounded session-sticky affinity key from `userId` plus either an explicit
 * `X-Wireseal-Session-Id` header or `sha256(systemPrompt + firstUserTurn)`.
 */
export async function computeSessionAffinityKey(options: {
  readonly userId: string;
  readonly sessionIdHeader?: string | null;
  readonly messages?: readonly NormalizedMessage[];
}): Promise<string | undefined> {
  const userId = options.userId.trim();
  if (!userId) return undefined;

  const explicitSessionId = options.sessionIdHeader?.trim();
  if (explicitSessionId) {
    return `${userId}:sid:${explicitSessionId.slice(0, 128)}`;
  }

  if (!options.messages || options.messages.length === 0) {
    return undefined;
  }

  const systemParts: string[] = [];
  let firstUserText = '';
  for (const msg of options.messages) {
    if (msg.role === 'system' || msg.role === 'developer') {
      const t = extractPlainTextFromMessage(msg).trim();
      if (t) systemParts.push(t);
    } else if (msg.role === 'user' && !firstUserText) {
      firstUserText = extractPlainTextFromMessage(msg).trim();
    }
  }
  const systemText = systemParts.join('\n');
  if (!systemText && !firstUserText) {
    return undefined;
  }
  const digest = await sha256Hex(`${systemText}\u0000${firstUserText}`);
  return `${userId}:fp:${digest.slice(0, 32)}`;
}

export function getSessionStickyProvider(
  sessionKey: string | undefined,
  nowMs: number,
): LlmUpstreamProviderId | undefined {
  if (!sessionKey) return undefined;
  const entry = sessionAffinityMap.get(sessionKey);
  if (!entry) return undefined;
  if (nowMs < entry.atMs || nowMs - entry.atMs >= SESSION_AFFINITY_TTL_MS) {
    sessionAffinityMap.delete(sessionKey);
    return undefined;
  }
  // Refresh LRU order on read
  sessionAffinityMap.delete(sessionKey);
  sessionAffinityMap.set(sessionKey, entry);
  return entry.provider;
}

export function recordSessionStickyProvider(
  sessionKey: string | undefined,
  provider: UpstreamProviderId,
  nowMs: number,
): void {
  if (!sessionKey || !LLM_PROVIDER_ID_SET.has(provider)) return;
  if (sessionAffinityMap.has(sessionKey)) {
    sessionAffinityMap.delete(sessionKey);
  } else if (sessionAffinityMap.size >= SESSION_AFFINITY_MAX_ENTRIES) {
    const oldest = sessionAffinityMap.keys().next().value;
    if (oldest !== undefined) {
      sessionAffinityMap.delete(oldest);
    }
  }
  sessionAffinityMap.set(sessionKey, {
    provider: provider as LlmUpstreamProviderId,
    atMs: nowMs,
  });
}

export function clearSessionStickyProvider(
  sessionKey: string | undefined,
  provider: UpstreamProviderId,
): void {
  if (!sessionKey) return;
  const current = sessionAffinityMap.get(sessionKey);
  if (current && current.provider === provider) {
    sessionAffinityMap.delete(sessionKey);
  }
}

const NON_UPSTREAM_MID_STREAM_ERROR_CODES = new Set<string>([
  'parallel_tool_calls_disallowed',
  'tool_call_resource_limit',
]);

/**
 * Applies per-key Durable Object cooldown and evicts session-sticky affinity after an
 * upstream fails mid-stream (`402` / `429` / `5xx`), matching `tool-safety.ts` retry-after
 * hints so `:never-stop` and immediate retry turns steer around the failing provider
 * instead of re-pinning it.
 */
export async function applyMidStreamFailureCooldown(options: {
  readonly env: GatewayBindings;
  readonly userId: string;
  readonly provider: UpstreamProviderId;
  readonly keyLabel: string;
  readonly sessionKey?: string;
  readonly midStreamErrorStatus?: number;
  readonly midStreamErrorCode?: string;
  readonly nowMs: number;
}): Promise<boolean> {
  let durationSeconds: number | null = null;
  let reason: string | null = null;

  if (options.midStreamErrorStatus === 402) {
    durationSeconds = BALANCE_EXHAUSTED_COOLDOWN_SECONDS;
    reason = BALANCE_EXHAUSTED_COOLDOWN_REASON;
  } else if (options.midStreamErrorStatus === 429) {
    durationSeconds = 45;
    reason = 'mid_stream_429_rate_limited';
  } else if (
    options.midStreamErrorStatus !== undefined &&
    options.midStreamErrorStatus >= 500 &&
    (!options.midStreamErrorCode ||
      !NON_UPSTREAM_MID_STREAM_ERROR_CODES.has(options.midStreamErrorCode))
  ) {
    durationSeconds = 45;
    reason = `mid_stream_${options.midStreamErrorStatus}`;
  }

  if (durationSeconds === null || reason === null) {
    return false;
  }

  clearSessionStickyProvider(options.sessionKey, options.provider);
  await setProviderCooldown(options.env, {
    userId: options.userId,
    provider: options.provider,
    keyLabel: options.keyLabel,
    durationSeconds,
    reason,
    nowMs: options.nowMs,
  }).catch(() => {
    // Non-fatal DO cooldown write error after stream termination
  });
  return true;
}

function parseProviderListInput(raw: unknown): {
  readonly present: boolean;
  readonly providers: readonly UpstreamProviderId[];
} {
  if (raw === undefined || raw === null) {
    return { present: false, providers: [] };
  }
  const tokens: string[] = [];
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return { present: false, providers: [] };
    for (const part of trimmed.split(',')) {
      const norm = part.trim().toLowerCase();
      if (norm) tokens.push(norm);
    }
  } else if (Array.isArray(raw)) {
    if (raw.length === 0) return { present: false, providers: [] };
    for (const item of raw) {
      if (typeof item === 'string') {
        const norm = item.trim().toLowerCase();
        if (norm) tokens.push(norm);
      }
    }
  } else {
    return { present: false, providers: [] };
  }

  const seen = new Set<UpstreamProviderId>();
  const valid: UpstreamProviderId[] = [];
  for (const token of tokens) {
    if (ALL_UPSTREAM_PROVIDER_ID_SET.has(token)) {
      const id = token as UpstreamProviderId;
      if (!seen.has(id)) {
        seen.add(id);
        valid.push(id);
      }
    }
  }
  return { present: tokens.length > 0, providers: valid };
}

/**
 * Parses granular V5.0 request-level provider routing preferences from BOTH `body.provider`
 * (`{ order, ignore, only, sort, allow_fallbacks }`) and `X-Wireseal-Provider-*` / `X-Wireseal-Sort` headers.
 */
export function parseProviderRoutingPreferences(
  bodyProvider: unknown,
  headers: Headers,
): ProviderRoutingPreferences | undefined {
  const obj =
    bodyProvider && typeof bodyProvider === 'object' && !Array.isArray(bodyProvider)
      ? (bodyProvider as Record<string, unknown>)
      : null;

  const bodyOrder = parseProviderListInput(obj?.order);
  const headerOrder = parseProviderListInput(headers.get(WIRESEAL_HEADERS.PROVIDER_ORDER));
  const order = bodyOrder.present
    ? bodyOrder.providers
    : headerOrder.present
      ? headerOrder.providers
      : undefined;

  const bodyIgnore = parseProviderListInput(obj?.ignore);
  const headerIgnore = parseProviderListInput(headers.get(WIRESEAL_HEADERS.PROVIDER_IGNORE));
  const ignoreSet = new Set<UpstreamProviderId>([
    ...bodyIgnore.providers,
    ...headerIgnore.providers,
  ]);
  const ignore = ignoreSet.size > 0 ? Array.from(ignoreSet) : undefined;

  // Absence permits all providers. An explicit allowlist with no valid entries
  // permits none, including when a second transport supplies a nonempty list.
  const onlyHeader = headers.get(WIRESEAL_HEADERS.PROVIDER_ONLY);
  const bodyOnly = obj?.only === undefined ? undefined : parseProviderListInput(obj.only).providers;
  const headerOnly = onlyHeader === null ? undefined : parseProviderListInput(onlyHeader).providers;
  let only = bodyOnly ?? headerOnly;
  if (bodyOnly && headerOnly) {
    const allowed = new Set(headerOnly);
    only = bodyOnly.filter((provider) => allowed.has(provider));
  }

  const rawSort =
    (typeof obj?.sort === 'string' ? obj.sort : headers.get(WIRESEAL_HEADERS.SORT))
      ?.trim()
      .toLowerCase() ?? '';
  const sort: ProviderRoutingSort | undefined = VALID_ROUTING_SORTS.has(rawSort)
    ? (rawSort as ProviderRoutingSort)
    : undefined;

  // Either transport may veto retries, including :fallback and :never-stop.
  // Opting into cross-model fallback still requires the header or model modifier.
  const allowFallbacks = headers.get(WIRESEAL_HEADERS.ALLOW_FALLBACK)?.trim().toLowerCase() === 'false'
    ? false
    : typeof obj?.allow_fallbacks === 'boolean' ? obj.allow_fallbacks : undefined;

  if (
    !order &&
    !ignore &&
    only === undefined &&
    !sort &&
    allowFallbacks === undefined
  ) {
    return undefined;
  }

  return {
    ...(order && order.length > 0 ? { order } : {}),
    ...(ignore && ignore.length > 0 ? { ignore } : {}),
    ...(only !== undefined ? { only } : {}),
    ...(sort ? { sort } : {}),
    ...(allowFallbacks !== undefined ? { allow_fallbacks: allowFallbacks } : {}),
  };
}

function normalizePrincipalForModelScope(principal: AuthenticatedPrincipal): AuthenticatedPrincipal {
  // Direct lookup resolves fixed shorthands while leaving wildcards and semantic aliases intact.
  const allowedModels = principal.allowedModels?.map((id) => getModelById(id)?.id ?? id);
  return allowedModels ? { ...principal, allowedModels } : principal;
}

export function isWiresealModelAllowedByPrincipal(
  principal: AuthenticatedPrincipal,
  model: WiresealModel,
): boolean {
  return isModelAllowedForPrincipal(normalizePrincipalForModelScope(principal), model.id, {
    isZdr: model.routes.some((r) => r.privacyPolicy === 'zdr'),
    isFlagship: model.isFlagship === true,
    isSubagent: model.isSubagent === true,
    category: model.category,
  });
}

function parseIsoTimestampMs(value: unknown): number | null {
  if (typeof value !== 'string' || value.trim().length === 0) return null;
  const ms = Date.parse(value);
  return Number.isFinite(ms) ? ms : null;
}

function extractRootUpdatedAtMs(raw: unknown): number | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const obj = raw as Record<string, unknown>;
  return parseIsoTimestampMs(obj.updatedAt ?? obj.updated_at);
}

function extractKvStatusItems(raw: unknown): unknown[] {
  if (!raw || typeof raw !== 'object') return [];
  if (Array.isArray(raw)) return raw;
  const obj = raw as Record<string, unknown>;
  if (Array.isArray(obj.snapshots)) return obj.snapshots;
  if (Array.isArray(obj.data)) return obj.data;
  if (obj.models && typeof obj.models === 'object' && !Array.isArray(obj.models)) {
    return Object.values(obj.models as Record<string, unknown>);
  }
  return Object.values(obj);
}

/**
 * Loads `models:status:latest` from `GATEWAY_KV` with a 15s per-isolate memory cache
 * (eliminating 26x Zod parses on every request) while capturing root `updatedAt` and
 * newest entry timestamps for freshness enforcement.
 */
export async function loadUnifiedModelStatusSnapshot(
  env: GatewayBindings,
  nowMs = Date.now(),
): Promise<UnifiedModelStatusSnapshot> {
  if (!env.GATEWAY_KV) {
    return { entries: new Map(), updatedAtMs: null, newestEntryTimestampMs: null };
  }

  const cacheScope = env.WIRESEAL_ORIGIN?.trim() || 'default';
  const cached = modelStatusIsolateCache.get(cacheScope);
  if (
    cached &&
    nowMs >= cached.cachedAtMs &&
    nowMs - cached.cachedAtMs < MODEL_STATUS_ISOLATE_TTL_MS
  ) {
    return cached.snapshot;
  }

  const result = new Map<string, NormalizedModelStatusEntry>();
  let raw: unknown;
  try {
    raw = await env.GATEWAY_KV.get(KV_MODELS_STATUS_KEY, 'json');
  } catch {
    return { entries: result, updatedAtMs: null, newestEntryTimestampMs: null };
  }

  const updatedAtMs = extractRootUpdatedAtMs(raw);
  let newestEntryTimestampMs: number | null = null;
  const considerTimestamp = (ts: string | null | undefined) => {
    const ms = parseIsoTimestampMs(ts);
    if (ms !== null && (newestEntryTimestampMs === null || ms > newestEntryTimestampMs)) {
      newestEntryTimestampMs = ms;
    }
    return ms;
  };

  for (const item of extractKvStatusItems(raw)) {
    if (!item || typeof item !== 'object') continue;

    const v3 = ModelStatusRecordSchema.safeParse(item);
    if (v3.success) {
      considerTimestamp(v3.data.latestReceiptAt);
      const timingAtMs = considerTimestamp(v3.data.passive.lastObservedAt);
      considerTimestamp(v3.data.quantization?.updatedAt);
      result.set(v3.data.modelId, {
        modelId: v3.data.modelId,
        proofTier: v3.data.trustScore?.proofTier ?? 'T1-Audited',
        isQuarantined: v3.data.trustScore?.status === 'quarantined',
        quarantinedProviders: [],
        liveAvailable: v3.data.liveAvailable && v3.data.verificationState !== 'offline',
        timingAtMs,
        v3Record: v3.data,
      });
      continue;
    }

    const legacy = ModelStatusSnapshotSchema.safeParse(item);
    if (legacy.success) {
      const timingAtMs = considerTimestamp(legacy.data.lastProbedAt);
      result.set(legacy.data.modelId, {
        modelId: legacy.data.modelId,
        proofTier: legacy.data.proofTier,
        isQuarantined: legacy.data.status === 'quarantined',
        quarantinedProviders: legacy.data.quarantinedProviders,
        liveAvailable: null,
        timingAtMs,
        legacySnapshot: legacy.data,
      });
    }
  }

  const snapshot: UnifiedModelStatusSnapshot = {
    entries: result,
    updatedAtMs,
    newestEntryTimestampMs,
  };

  // Never negative-cache empty/absent KV snapshots
  if (result.size > 0) {
    modelStatusIsolateCache.set(cacheScope, { snapshot, cachedAtMs: nowMs });
  } else {
    modelStatusIsolateCache.delete(cacheScope);
  }

  return snapshot;
}

/**
 * Loads `models:status:latest` from `GATEWAY_KV` supporting BOTH V3.0 `ModelStatusRecord`
 * and legacy V1/V2 `ModelStatusSnapshot` entries seamlessly (cached 15s per isolate).
 */
export async function loadUnifiedModelStatusMap(
  env: GatewayBindings,
  nowMs = Date.now(),
): Promise<Map<string, NormalizedModelStatusEntry>> {
  const snapshot = await loadUnifiedModelStatusSnapshot(env, nowMs);
  return snapshot.entries;
}

// The configured display chain is a preference. Semantic routing can rank any
// compatible model, so discovery and MCP preflight need the same pool as dispatch.
function aliasPool(models: readonly WiresealModel[]) {
  return { models, routes: models.flatMap((model) => model.routes) };
}

const allAliasModels = aliasPool(ALL_MODELS);
const visionAliasModels = aliasPool(ALL_MODELS.filter((model) => model.supportsVision));

export function semanticAliasPool(id: string) {
  return id === 'wireseal/vision' ? visionAliasModels : allAliasModels;
}

export function isRouteQuarantined(
  status: NormalizedModelStatusEntry | undefined,
  provider: UpstreamProviderId,
): boolean {
  if (!status) return false;
  if (status.isQuarantined) return true;
  return status.quarantinedProviders.includes(provider);
}

function isModelMarkedOffline(
  model: WiresealModel,
  status: NormalizedModelStatusEntry | undefined,
  cachedCatalog: MultiProviderCatalogSyncResult | null,
  providerOutages?: ReadonlyMap<string, ProviderOutageEntry>,
  nowMs = Date.now(),
): boolean {
  if (status && status.liveAvailable === false) {
    return true;
  }
  if (cachedCatalog && !isModelLiveAvailable(model, cachedCatalog, providerOutages, nowMs)) {
    return true;
  }
  if (
    providerOutages &&
    providerOutages.size > 0 &&
    model.routes.length > 0 &&
    model.routes.every((r) => {
      const outage = providerOutages.get(r.provider);
      return Boolean(outage && outage.expiresAtMs > nowMs);
    })
  ) {
    return true;
  }
  return false;
}

function cooldownKey(provider: string, keyLabel: string): string {
  return `${provider}:${keyLabel}`;
}

/**
 * Ordered multi-pool / high-headroom fast models preferred for `trivial` boilerplate turns
 * on `wireseal/never-stop`, `wireseal/auto-code`, and `wireseal/auto` so scarce daily RPD
 * on flagship models is reserved for `standard` / `frontier` turns.
 * Faster non-OpenRouter-primary models precede `nvidia/nemotron-3.5-lightning:free`.
 */
const NEVER_STOP_TRIVIAL_OFFLOAD_MODELS: readonly string[] = [
  'qwen/qwen3.8-27b',
  'deepseek/deepseek-v4.1-flash-1017',
  'google/gemini-3.8-flash',
  'google/gemma-4-31b-it:free',
  'nvidia/nemotron-3.5-lightning:free',
];

/** Fast-failover TTFB cap for non-final trivial / fast non-reasoning hops when another candidate is ready. */
export const FAILOVER_FAST_HOP_TTFB_TIMEOUT_MS = 8_000;
/** Fast-failover TTFB cap for non-final standard / reasoning / frontier hops when another candidate is ready. */
export const FAILOVER_STANDARD_HOP_TTFB_TIMEOUT_MS = 12_000;
/** Shared end-to-end first-useful-output deadline for interactive non-reasoning `:never-stop` / alias requests. */
export const INTERACTIVE_FAILOVER_DEADLINE_MS = 12_000;
/** Minimum remaining deadline budget required to initiate another failover hop or retry wait. */
export const MIN_INTERACTIVE_HOP_TIMEOUT_MS = 1_000;

/**
 * Round-robin interleaves candidates by independent quota pool (`provider:keyLabel`) so
 * `:never-stop` / alias failover explores distinct healthy accounts before revisiting a second
 * model on the same slow or exhausted account. Preserves candidate[0] and per-pool score order.
 */
function prioritizeIndependentQuotaPools(candidates: readonly RouteCandidate[]): RouteCandidate[] {
  if (candidates.length <= 2) return [...candidates];
  const buckets = new Map<string, RouteCandidate[]>();
  const poolOrder: string[] = [];
  for (const candidate of candidates) {
    const poolKey = `${candidate.route.provider}:${candidate.keyLabel}`;
    let bucket = buckets.get(poolKey);
    if (!bucket) {
      bucket = [];
      buckets.set(poolKey, bucket);
      poolOrder.push(poolKey);
    }
    bucket.push(candidate);
  }
  if (poolOrder.length <= 1) return [...candidates];
  const interleaved: RouteCandidate[] = [];
  let depth = 0;
  while (interleaved.length < candidates.length) {
    let added = false;
    for (const poolKey of poolOrder) {
      const item = buckets.get(poolKey)?.[depth];
      if (item) {
        interleaved.push(item);
        added = true;
      }
    }
    if (!added) break;
    depth++;
  }
  return interleaved;
}

function deprioritizeProviders(
  candidates: readonly RouteCandidate[],
  deprioritizedProviders: ReadonlySet<UpstreamProviderId>,
): RouteCandidate[] {
  if (candidates.length <= 1 || deprioritizedProviders.size === 0) {
    return [...candidates];
  }
  const preferred: RouteCandidate[] = [];
  const deferred: RouteCandidate[] = [];
  for (const candidate of candidates) {
    if (deprioritizedProviders.has(candidate.route.provider)) {
      deferred.push(candidate);
    } else {
      preferred.push(candidate);
    }
  }
  return [...preferred, ...deferred];
}

const PROVIDER_STATIC_SPEED_RANK: Partial<Record<UpstreamProviderId, number>> = {
  groq: 1,
  'cloudflare-workers-ai': 2,
  'google-ai-studio': 3,
  vaaya: 4,
  clod: 5,
  kado: 6,
  munito: 7,
  tokenrouter: 8,
  merkium: 9,
  opentyphoon: 10,
  synap402: 11,
  moondream: 12,
  freeinference: 13,
  orcarouter: 14,
  bazaarlink: 15,
  'nous-portal': 16,
  openrouter: 17,
  'kilo-gateway': 18,
  requesty: 19,
  'nvidia-nim': 20,
  cohere: 21,
  coarena: 22,
  'dl-new': 23,
  runcrate: 24,
  tokenharbor: 25,
  zro: 26,
  plugsky: 27,
  routeway: 28,
  waterfall: 29,
  llmtr: 30,
  blockrun: 31,
  kitani: 32,
  gonka: 33,
  malibu: 34,
  'amd-token-factory': 35,
  modelscope: 36,
  inpherio: 37,
  siliconflow: 38,
  'llm-kiwi': 39,
  'z-ai': 40,
  aihorde: 41,
};

const TRIVIAL_BOOST_MODELS = new Set<string>([
  'qwen/qwen3.8-27b',
  'scaledown/toolcall:free',
  'qwen/qwen4-35b-a3b',
  'google/gemma-4-31b-it:free',
  'google/gemini-3.8-flash',
  'google/gemma-4-26b-a4b-it:free',
  'nvidia/nemotron-3.5-lightning:free',
]);

const STANDARD_BOOST_MODELS = new Set<string>([
  'z-ai/glm-5.3:free',
  'deepseek/deepseek-v4.1-flash-1214',
  'deepseek/deepseek-v4-pro',
  'prime-intellect/intellect-4:free',
  'google/gemini-4-hydrogen',
  'deepseek/deepseek-v4.1-flash-1017',
  'cohere/north-mini-code-1.0',
]);

const FRONTIER_BOOST_MODELS = new Set<string>([
  'google/gemini-helium',
  'thinkingmachines/inkling-2-small',
  'nvidia/nemotron-3-ultra-550b-a55b:free',
  'moonshotai/kimi-k3.1-pro',
  'z-ai/glm-5.3:free',
  'cohere/command-a-plus-05-2026',
]);

const AUTO_CODE_TRIVIAL_MODELS = new Set<string>([
  'qwen/qwen3.8-27b',
  'scaledown/toolcall:free',
  'qwen/qwen4-35b-a3b',
  'google/gemma-4-31b-it:free',
  'google/gemini-3.8-flash',
  'deepseek/deepseek-v4.1-flash-1017',
  'nvidia/nemotron-3.5-lightning:free',
]);

const AUTO_CODE_STANDARD_MODELS = new Set<string>([
  'z-ai/glm-5.3:free',
  'deepseek/deepseek-v4.1-flash-1214',
  'deepseek/deepseek-v4-pro',
  'deepseek/deepseek-v4.1-flash-1017',
  'cohere/north-mini-code-1.0',
  'prime-intellect/intellect-4:free',
  'google/gemini-4-hydrogen',
]);

const AUTO_CODE_FRONTIER_MODELS = new Set<string>([
  'z-ai/glm-5.3:free',
  'deepseek/deepseek-v4.1-flash-1214',
  'moonshotai/kimi-k3.1-pro',
  'nvidia/nemotron-3-ultra-550b-a55b:free',
  'google/gemini-helium',
  'poolside/laguna-xs-2.1',
]);

const MAX_MICRO_QUEUE_MS = 4_000;
const MICRO_QUEUE_MAX_RETRY_AFTER_SECONDS = 4;
const MICRO_QUEUE_JITTER_MS = 100;

function waitForRetry(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(new ClientAbortedError());
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    function onAbort() {
      clearTimeout(timer);
      reject(new ClientAbortedError());
    }
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function computeMicroQueueWaitMs(waitSeconds: number): number {
  const clampedSec = Math.max(0, Math.min(MICRO_QUEUE_MAX_RETRY_AFTER_SECONDS, waitSeconds));
  const rawMs = Math.round(clampedSec * 1000) + MICRO_QUEUE_JITTER_MS;
  return Math.max(100, Math.min(MAX_MICRO_QUEUE_MS, rawMs));
}

export function getEffectiveProviderSpeedScore(
  provider: UpstreamProviderId,
  sortMode: 'latency' | 'throughput',
  liveSpeedMap: ReadonlyMap<UpstreamProviderId, LiveProviderSpeedScore> | null,
): number {
  const staticRank = PROVIDER_STATIC_SPEED_RANK[provider] ?? 99;
  const live = liveSpeedMap?.get(provider);
  if (sortMode === 'throughput') {
    if (live && live.observedCalls >= 3 && live.p50TokPerSec !== null && live.p50TokPerSec > 0) {
      // Higher tok/s => lower sort key; add failure penalty so flaky providers drop
      const penalty = (1 - live.successRate) * 500 + live.rateLimit429Rate * 400;
      return Math.round(1000 - Math.min(900, live.p50TokPerSec * 2) + penalty);
    }
    // Keep unit scale consistent (>1000) when throughput is unobserved so unknown-tok/s routes
    // never outrank verified high-throughput providers.
    return 1000 + staticRank * 20;
  }
  // Never substitute total duration for an unobserved first token. Keep the
  // reliability penalty even when all observations were failures.
  const fallbackMs = 400 + staticRank * 80;
  if (!live || live.observedCalls < 3) return fallbackMs;
  const throughputBonus = live.p50TtftMs === null ? 0 : Math.min(350, (live.p50TokPerSec ?? 0) * 2);
  const penalty = (1 - live.successRate) * 4000 + live.rateLimit429Rate * 3000;
  return Math.max(10, Math.round((live.p50TtftMs ?? fallbackMs) - throughputBonus + penalty));
}

function sortProviderRoutesByFastest(
  candidates: readonly RouteCandidate[],
  liveSpeedMap: ReadonlyMap<UpstreamProviderId, LiveProviderSpeedScore> | null,
  options?: {
    readonly preferredProvider?: UpstreamProviderId;
    readonly stickyProvider?: UpstreamProviderId;
    readonly offloadModelOrder?: readonly string[];
  },
): RouteCandidate[] {
  if (candidates.length <= 1) return [...candidates];
  const preferred = options?.preferredProvider;
  const sticky = options?.stickyProvider;
  const offloadOrder = options?.offloadModelOrder;
  return [...candidates].sort((a, b) => {
    if (preferred) {
      if (a.route.provider === preferred && b.route.provider !== preferred) return -1;
      if (b.route.provider === preferred && a.route.provider !== preferred) return 1;
    }
    const degraded = Number(a.healthState === 'degraded') - Number(b.healthState === 'degraded');
    if (degraded) return degraded;
    if (sticky) {
      if (a.route.provider === sticky && b.route.provider !== sticky) return -1;
      if (b.route.provider === sticky && a.route.provider !== sticky) return 1;
    }
    const aScore = getEffectiveProviderSpeedScore(a.route.provider, 'latency', liveSpeedMap);
    const bScore = getEffectiveProviderSpeedScore(b.route.provider, 'latency', liveSpeedMap);
    if (aScore !== bScore) {
      return aScore - bScore;
    }
    if (offloadOrder) {
      const aIdx = offloadOrder.indexOf(a.model.id);
      const bIdx = offloadOrder.indexOf(b.model.id);
      if (aIdx !== -1 && bIdx !== -1 && aIdx !== bIdx) return aIdx - bIdx;
    }
    return a.route.priority - b.route.priority;
  });
}

// The status envelope and its receipt timestamp can both outlive the passive samples.
// Check the observation at dispatch time, even on an isolate cache hit.
function currentTiming(entry: NormalizedModelStatusEntry | undefined, nowMs: number) {
  if (entry?.timingAtMs == null || !inTelemetryWindow(entry.timingAtMs, nowMs)) return;
  if (entry.v3Record && entry.v3Record.passive.observedCalls24h < 3) return;
  return entry;
}

export function resolveLiveTtftMs(entry: NormalizedModelStatusEntry | undefined, nowMs: number) {
  const current = currentTiming(entry, nowMs);
  return current?.v3Record?.passive.p50TtftMs || current?.legacySnapshot?.medianTtftMs || null;
}

function computeLiveLatencyBonus(
  aliasId: string,
  status: NormalizedModelStatusEntry | undefined,
): number {
  const passive = status?.v3Record?.passive;
  if (!passive) {
    return 0;
  }
  if (
    aliasId !== 'wireseal/fast' &&
    aliasId !== 'wireseal/subagent' &&
    aliasId !== 'wireseal/auto' &&
    aliasId !== 'wireseal/auto-code' &&
    aliasId !== 'wireseal/never-stop'
  ) {
    return 0;
  }

  let delta = 0;
  const successRate = Math.min(1, Math.max(0, passive.successCount24h / passive.observedCalls24h));
  const modelMatchRate =
    passive.modelMatchPct !== null ? Math.min(1, Math.max(0, passive.modelMatchPct / 100)) : 1;

  if (aliasId === 'wireseal/fast') {
    if (passive.p50TtftMs) {
      if (passive.p50TtftMs <= 300) delta += 18;
      else if (passive.p50TtftMs <= 600) delta += 12;
      else if (passive.p50TtftMs <= 1200) delta += 5;
      else if (passive.p50TtftMs >= 3000) delta -= 18;
      else if (passive.p50TtftMs >= 2000) delta -= 10;
    }
    if (passive.p50TokPerSec !== null && Number.isFinite(passive.p50TokPerSec)) {
      delta += Math.min(15, passive.p50TokPerSec / 30);
    }
    if (successRate < 0.9) {
      delta -= (1 - successRate) * 40;
    }
    if (modelMatchRate < 0.95) {
      delta -= (1 - modelMatchRate) * 30;
    }
  } else {
    if (passive.p50TtftMs) {
      if (passive.p50TtftMs <= 400) delta += 6;
      else if (passive.p50TtftMs <= 800) delta += 3;
      else if (passive.p50TtftMs >= 3500) delta -= 8;
      else if (passive.p50TtftMs >= 2000) delta -= 4;
    }
    if (passive.p50TokPerSec !== null && Number.isFinite(passive.p50TokPerSec)) {
      delta += Math.min(5, passive.p50TokPerSec / 60);
    }
    if (successRate < 0.9) {
      delta -= (1 - successRate) * 25;
    }
    if (modelMatchRate < 0.95) {
      delta -= (1 - modelMatchRate) * 25;
    }
  }

  return delta;
}

const NEVER_STOP_CASCADE_INDEX_CACHE = new WeakMap<SemanticAlias, ReadonlyMap<string, number>>();
const POOL_LIMIT_ERROR_RE = /^(upstream_(402|429|rate_limited|balance_exhausted)|quota_exhausted)/;

function getNeverStopCascadeIndexMap(alias: SemanticAlias): ReadonlyMap<string, number> {
  const cached = NEVER_STOP_CASCADE_INDEX_CACHE.get(alias);
  if (cached) return cached;
  const map = new Map<string, number>();
  map.set(alias.targetModelId, 0);
  for (let i = 0; i < alias.fallbackModelIds.length; i++) {
    const id = alias.fallbackModelIds[i]!;
    if (!map.has(id)) map.set(id, i + 1);
  }
  NEVER_STOP_CASCADE_INDEX_CACHE.set(alias, map);
  return map;
}

function scoreModelForSemanticAlias(
  model: WiresealModel,
  alias: SemanticAlias,
  status?: NormalizedModelStatusEntry,
  complexity?: PromptComplexityResult,
): number {
  const isTarget = model.id === alias.targetModelId;
  const flagshipBonus = model.isFlagship ? 3 : 0;
  const liveBonus = computeLiveLatencyBonus(alias.id, status);
  const visionBoost = complexity?.requiresVision ? (model.supportsVision ? 500 : -500) : 0;

  switch (alias.id) {
    case 'wireseal/never-stop': {
      const cascadeIdx = getNeverStopCascadeIndexMap(alias).get(model.id);

      if (cascadeIdx !== undefined) {
        return 1000 - cascadeIdx * 30 + visionBoost;
      }
      return (
        200 +
        (model.isFlagship ? 30 : 0) +
        (model.scores.reasoning + model.scores.coding) * 0.5 +
        visionBoost
      );
    }
    case 'wireseal/auto-code': {
      let tierBoost = 0;
      if (complexity) {
        if (complexity.tier === 'trivial') {
          tierBoost =
            (AUTO_CODE_TRIVIAL_MODELS.has(model.id) ? 60 : 0) +
            model.scores.speed * 0.45 +
            model.scores.coding * 0.45 +
            Math.min(20, model.typicalTokPerSec / 25);
        } else if (complexity.tier === 'standard') {
          tierBoost =
            (AUTO_CODE_STANDARD_MODELS.has(model.id) ? 55 : 0) +
            (model.category === 'coding' ? 20 : 0) +
            model.scores.coding * 0.8 +
            model.scores.reasoning * 0.2;
        } else {
          // frontier
          tierBoost =
            (AUTO_CODE_FRONTIER_MODELS.has(model.id) ? 65 : 0) +
            (model.category === 'coding' ? 15 : 0) +
            (model.isFlagship ? 10 : 0) +
            model.scores.coding * 0.65 +
            model.scores.reasoning * 0.4;
        }
        return tierBoost + visionBoost + liveBonus;
      }
      return (
        (model.category === 'coding' ? 22 : 0) +
        model.scores.coding * 0.85 +
        model.scores.reasoning * 0.15 +
        (isTarget ? 4 : 0) +
        flagshipBonus +
        liveBonus
      );
    }
    case 'wireseal/coding':
      return (
        (model.category === 'coding' ? 20 : 0) +
        model.scores.coding +
        (isTarget ? 2 : 0) +
        flagshipBonus
      );
    case 'wireseal/reasoning':
      return (
        (model.category === 'reasoning' ? 20 : 0) +
        model.scores.reasoning +
        (isTarget ? 2 : 0) +
        flagshipBonus
      );
    case 'wireseal/vision':
      return (
        (model.category === 'vision' ? 15 : 0) +
        (model.scores.reasoning + model.scores.coding) / 2 +
        (isTarget ? 5 : 0) +
        flagshipBonus
      );
    case 'wireseal/subagent':
      return (
        (model.isSubagent ? 28 : 0) +
        (model.supportsTools ? 12 : -25) +
        model.scores.speed * 0.5 +
        model.scores.coding * 0.35 +
        model.scores.reasoning * 0.15 +
        Math.min(18, model.typicalTokPerSec / 25) +
        (isTarget ? 6 : 0) +
        liveBonus
      );
    case 'wireseal/fast':
      return (
        (model.category === 'fast' ? 10 : 0) +
        model.scores.speed +
        Math.min(25, model.typicalTokPerSec / 20) +
        (isTarget ? 5 : 0) +
        liveBonus
      );
    case 'wireseal/flagship':
      return (
        (model.isFlagship ? 25 : 0) +
        (model.scores.reasoning + model.scores.coding) / 2 +
        (isTarget ? 4 : 0)
      );
    case 'wireseal/auto':
    default: {
      const baseAutoScore =
        (model.isFlagship ? 15 : 0) +
        model.scores.reasoning * 0.45 +
        model.scores.coding * 0.45 +
        model.scores.speed * 0.1 +
        (isTarget ? 4 : 0) +
        liveBonus;

      if (complexity) {
        let tierBoost = 0;
        if (complexity.tier === 'trivial') {
          tierBoost = TRIVIAL_BOOST_MODELS.has(model.id) ? 65 : 0;
        } else if (complexity.tier === 'standard') {
          tierBoost = STANDARD_BOOST_MODELS.has(model.id) ? 55 : 0;
        } else {
          // frontier
          tierBoost = FRONTIER_BOOST_MODELS.has(model.id) ? 65 : 0;
        }
        return baseAutoScore + tierBoost + visionBoost;
      }
      return baseAutoScore;
    }
  }
}

function cooldownAppliesToModel(cd: CooldownRecord, model: WiresealModel): boolean {
  // Partial Pollinations balance only blocks models priced at $5+/M output tokens.
  return cd.reason !== PARTIAL_BALANCE_COOLDOWN_REASON || (model.estimatedListPricePer1M?.output ?? 0) >= 5;
}

export type RouteSkipReason =
  | 'zdr_excluded' | 'killed_by_flag' | 'cooldown' | 'health_pruned'
  | 'missing_byok_key' | 'opt_in_required' | 'available_false'
  | 'provider_filtered' | 'quarantined' | 'fallbacks_disabled';

type ReportSkippedRoute = (route: UpstreamRoute, reason: RouteSkipReason, modelId: string) => void;

function expandCandidatesForModel(options: {
  readonly model: WiresealModel;
  readonly killedProviders: ReadonlySet<UpstreamProviderId>;
  readonly dryRun?: ReportSkippedRoute;
  readonly status: NormalizedModelStatusEntry | undefined;
  readonly healthEntry?: ModelHealthEntry;
  readonly cachedCatalog: MultiProviderCatalogSyncResult | null;
  readonly providerOutages?: ReadonlyMap<string, ProviderOutageEntry>;
  readonly userCreds: ReadonlyMap<UpstreamProviderId, ResolvedProviderCredential[]>;
  readonly cooldownMap: ReadonlyMap<string, CooldownRecord>;
  readonly preferredProvider: UpstreamProviderId | undefined;
  readonly restrictProvider?: UpstreamProviderId;
  readonly providerPrefs?: ProviderRoutingPreferences;
  readonly precomputedOnlySet?: ReadonlySet<UpstreamProviderId>;
  readonly precomputedIgnoreSet?: ReadonlySet<UpstreamProviderId>;
  readonly precomputedOrderIndexMap?: ReadonlyMap<UpstreamProviderId, number>;
  readonly stickyProvider?: LlmUpstreamProviderId;
  readonly preferNativeJsonSchema?: boolean;
  readonly zdrOnly: boolean;
  readonly isFallbackModel: boolean;
  readonly retryAtMs?: number;
  readonly nowMs?: number;
  readonly liveSpeedMap: ReadonlyMap<UpstreamProviderId, LiveProviderSpeedScore> | null;
}): {
  readonly candidates: RouteCandidate[];
  readonly skippedQuarantined: boolean;
  readonly connectedZdr: boolean;
  readonly skippedOffline: boolean;
  readonly skippedOfflineConnectedProviders: readonly UpstreamProviderId[];
  readonly skippedOfflineZeroSignupProviders: readonly UpstreamProviderId[];
  readonly skippedPruned: boolean;
  readonly prunedReason?: string;
  readonly skippedCooldown: boolean;
  readonly skippedProviderFilter: boolean;
  readonly skippedCooldownReasons: readonly string[];
  readonly exhaustedProviders: readonly WiresealExhaustedProviderInfo[];
  readonly minCooldownSeconds: number | null;
  readonly missingCredential: boolean;
} {
  const {
    model,
    killedProviders,
    dryRun: skip,
    status,
    healthEntry,
    cachedCatalog,
    providerOutages,
    userCreds,
    cooldownMap,
    preferredProvider,
    restrictProvider,
    providerPrefs,
    stickyProvider,
    preferNativeJsonSchema,
    zdrOnly,
    isFallbackModel,
    retryAtMs,
    nowMs = Date.now(),
    liveSpeedMap,
  } = options;

  const candidates: RouteCandidate[] = [];
  let skippedQuarantined = false;
  let connectedZdr = false;
  let skippedOffline = false;
  const skippedOfflineConnectedProviders: UpstreamProviderId[] = [];
  const skippedOfflineZeroSignupProviders: UpstreamProviderId[] = [];
  let skippedPruned = false;
  let prunedReason: string | undefined = healthEntry?.prunedReason;
  let skippedCooldown = false;
  let skippedProviderFilter = false;
  const skippedCooldownReasons: string[] = [];
  const exhaustedProviders: WiresealExhaustedProviderInfo[] = [];
  let minCooldownSeconds: number | null = null;
  let missingCredential = false;

  // A shared account can exhaust its quota while a personal key on the same route is healthy.
  const poolLimit = (provider: UpstreamProviderId, code?: string) =>
    ZERO_SIGNUP_CLOUD_PROVIDER_SET.has(provider) &&
    POOL_LIMIT_ERROR_RE.test(code ?? '');
  const modelPrunedByHealth =
    healthEntry !== undefined &&
    (healthEntry.state === 'pruned' ||
      (healthEntry.totalRoutes > 0 && healthEntry.healthyRoutes === 0));
  const personalQuotaAvailable = modelPrunedByHealth && model.routes.some((route) => {
    const health = healthEntry.routes[route.provider + ':' + route.upstreamModelId];
    return health?.state === 'pruned' && poolLimit(route.provider, health.lastErrorCode) &&
      userCreds.get(route.provider)?.some((cred) => cred.quotaSource !== 'zero-signup-cloud');
  });
  const modelOffline = (modelPrunedByHealth && !personalQuotaAvailable) ||
    isModelMarkedOffline(model, personalQuotaAvailable ? undefined : status, cachedCatalog, providerOutages, nowMs);

  let baseRoutes: readonly UpstreamRoute[] = restrictProvider
    ? model.routes.filter((r) => r.provider === restrictProvider)
    : model.routes;

  if (providerPrefs?.only) {
    const onlySet = options.precomputedOnlySet ?? new Set(providerPrefs.only);
    const hadCredsBeforeOnly = baseRoutes.some((r) => (userCreds.get(r.provider)?.length ?? 0) > 0);
    const filtered = baseRoutes.filter((route) => {
      if (onlySet.has(route.provider)) return true;
      skip?.(route, 'provider_filtered', model.id);
      return false;
    });
    if (filtered.length === 0 || (filtered.length < baseRoutes.length && hadCredsBeforeOnly)) {
      skippedProviderFilter = true;
    }
    baseRoutes = filtered;
  }

  if (providerPrefs?.ignore && providerPrefs.ignore.length > 0) {
    const ignoreSet = options.precomputedIgnoreSet ?? new Set<UpstreamProviderId>(providerPrefs.ignore);
    const removedCredRoute = baseRoutes.some(
      (r) => ignoreSet.has(r.provider) && (userCreds.get(r.provider)?.length ?? 0) > 0,
    );
    const filtered = baseRoutes.filter((route) => {
      if (!ignoreSet.has(route.provider)) return true;
      skip?.(route, 'provider_filtered', model.id);
      return false;
    });
    if (filtered.length === 0 || removedCredRoute) {
      skippedProviderFilter = true;
    }
    baseRoutes = filtered;
  }

  const orderIndexMap = options.precomputedOrderIndexMap ?? (() => {
    const map = new Map<UpstreamProviderId, number>();
    if (providerPrefs?.order && providerPrefs.order.length > 0) {
      providerPrefs.order.forEach((p, idx) => map.set(p, idx));
    }
    return map;
  })();

  const modelTtftMs = resolveLiveTtftMs(status, nowMs);
  const sortedRoutes = [...baseRoutes].sort((a, b) => {
    if (orderIndexMap.size > 0) {
      const aOrd = orderIndexMap.get(a.provider);
      const bOrd = orderIndexMap.get(b.provider);
      if (aOrd !== undefined && bOrd !== undefined && aOrd !== bOrd) return aOrd - bOrd;
      if (aOrd !== undefined && bOrd === undefined) return -1;
      if (bOrd !== undefined && aOrd === undefined) return 1;
    }
    if (preferredProvider) {
      if (a.provider === preferredProvider && b.provider !== preferredProvider) return -1;
      if (b.provider === preferredProvider && a.provider !== preferredProvider) return 1;
    }
    if (healthEntry) {
      const aDeg =
        healthEntry.routes[`${a.provider}:${a.upstreamModelId}`]?.state === 'degraded' ? 1 : 0;
      const bDeg =
        healthEntry.routes[`${b.provider}:${b.upstreamModelId}`]?.state === 'degraded' ? 1 : 0;
      if (aDeg !== bDeg) return aDeg - bDeg;
    }
    if (providerPrefs?.sort === 'zdr') {
      const aZdr = a.privacyPolicy === 'zdr' ? 0 : 1;
      const bZdr = b.privacyPolicy === 'zdr' ? 0 : 1;
      if (aZdr !== bZdr) return aZdr - bZdr;
    } else if (providerPrefs?.sort === 'latency' || providerPrefs?.sort === 'throughput') {
      const aSpeed = getEffectiveProviderSpeedScore(a.provider, providerPrefs.sort, liveSpeedMap);
      const bSpeed = getEffectiveProviderSpeedScore(b.provider, providerPrefs.sort, liveSpeedMap);
      if (aSpeed !== bSpeed) return aSpeed - bSpeed;
    }
    if (preferNativeJsonSchema) {
      const aNative = JSON_SCHEMA_NATIVE_PROVIDERS.has(a.provider) ? 0 : 1;
      const bNative = JSON_SCHEMA_NATIVE_PROVIDERS.has(b.provider) ? 0 : 1;
      if (aNative !== bNative) return aNative - bNative;
    }
    if (stickyProvider) {
      if (a.provider === stickyProvider && b.provider !== stickyProvider) return -1;
      if (b.provider === stickyProvider && a.provider !== stickyProvider) return 1;
    }
    return a.priority - b.priority;
  });

  const proofTier: ProofTier = status?.proofTier ?? 'T1-Audited';

  for (const route of sortedRoutes) {
    if (zdrOnly && route.privacyPolicy !== 'zdr') {
      skip?.(route, 'zdr_excluded', model.id);
      continue;
    }
    const connected = (userCreds.get(route.provider)?.length ?? 0) > 0;

    const hasConnectedCredForRoute = (userCreds.get(route.provider) ?? []).some(
      (cred) => cred.quotaSource !== 'zero-signup-cloud',
    );
    const hasZeroSignupCredForRoute =
      ZERO_SIGNUP_CLOUD_PROVIDER_SET.has(route.provider) &&
      (userCreds.get(route.provider) ?? []).length > 0;
    const recordOfflineConnected = () => {
      if (
        (hasConnectedCredForRoute || (zdrOnly && connected)) &&
        !skippedOfflineConnectedProviders.includes(route.provider)
      ) {
        skippedOfflineConnectedProviders.push(route.provider);
      }
      if (
        hasZeroSignupCredForRoute &&
        !skippedOfflineZeroSignupProviders.includes(route.provider)
      ) {
        skippedOfflineZeroSignupProviders.push(route.provider);
      }
    };

    if (killedProviders.has(route.provider)) {
      skip?.(route, 'killed_by_flag', model.id);
      skippedOffline = true;
      recordOfflineConnected();
      continue;
    }
    if (route.privacyPolicy === 'zdr' && connected) connectedZdr = true;
    if (modelOffline) {
      skip?.(route, modelPrunedByHealth ? 'health_pruned' : 'available_false', model.id);
      skippedOffline = true;
      skippedPruned = modelPrunedByHealth;
      recordOfflineConnected();
      continue;
    }
    if (isRouteQuarantined(status, route.provider)) {
      skip?.(route, 'quarantined', model.id);
      if (!zdrOnly || connected) skippedQuarantined = true;
      continue;
    }
    const routeHealth = healthEntry?.routes[`${route.provider}:${route.upstreamModelId}`];
    const sharedQuotaExhausted = routeHealth?.state === 'pruned' && poolLimit(route.provider, routeHealth.lastErrorCode);
    if ((routeHealth?.state === 'pruned' || modelPrunedByHealth) &&
        !(sharedQuotaExhausted && hasConnectedCredForRoute)) {
      skip?.(route, 'health_pruned', model.id);
      skippedOffline = true;
      skippedPruned = true;
      recordOfflineConnected();
      if (!prunedReason && routeHealth?.lastErrorMessage) {
        prunedReason = routeHealth.lastErrorMessage;
      }
      continue;
    }

    const activeOutage = providerOutages?.get(route.provider);
    if (activeOutage && activeOutage.expiresAtMs > nowMs) {
      skip?.(route, 'available_false', model.id);
      skippedOffline = true;
      recordOfflineConnected();
      continue;
    }

    if (cachedCatalog && !isRouteLiveAvailable(route, cachedCatalog, providerOutages, nowMs)) {
      skip?.(route, 'available_false', model.id);
      skippedOffline = true;
      recordOfflineConnected();
      continue;
    }

    const creds = userCreds.get(route.provider);
    if (!creds || creds.length === 0) {
      const needsOptIn = route.complianceGate || ZERO_SIGNUP_CLOUD_PROVIDER_SET.has(route.provider);
      skip?.(route, needsOptIn ? 'opt_in_required' : 'missing_byok_key', model.id);
      missingCredential = true;
      continue;
    }

    const synthetic = routeHealth?.checkSource === 'synthetic-zero-signup';
    const latency = routeHealth?.lastLatencyMs && inTelemetryWindow(Date.parse(routeHealth.lastCheckedAt), nowMs)
      ? routeHealth.lastLatencyMs : undefined;
    const estimatedTtftMs = liveSpeedMap?.get(route.provider)?.p95TtftMs
      ?? (synthetic ? undefined : latency ?? modelTtftMs);
    const candidatesBeforeRoute = candidates.length;
    let credentialSkipReason: RouteSkipReason | undefined;
    for (const cred of creds) {
      if (sharedQuotaExhausted && cred.quotaSource === 'zero-signup-cloud') {
        credentialSkipReason ??= 'health_pruned';
        continue;
      }
      const cd = cooldownMap.get(cooldownKey(route.provider, cred.keyLabel));
      const cooldownApplies = cd && cooldownAppliesToModel(cd, model);
      if (
        cooldownApplies &&
        (cd.cooldownUntilMs > (retryAtMs ?? nowMs) ||
          (retryAtMs !== undefined && isBalanceCooldownReason(cd.reason)))
      ) {
        credentialSkipReason = 'cooldown';
        skippedCooldown = true;
        skippedCooldownReasons.push(cd.reason);
        const cdIsBalance = isBalanceCooldownReason(cd.reason);
        const cdIsTimeout =
          cd.reason === 'upstream_timeout' || cd.reason === 'upstream_408_timeout';
        const cdIsRateLimit =
          cd.reason === 'upstream_429' ||
          cd.reason === 'upstream_429_rate_limited' ||
          cd.reason === 'proactive_ratelimit_exhausted';
        exhaustedProviders.push({
          provider: route.provider,
          reason: cd.reason,
          retryAfterSeconds: cd.remainingSeconds,
          cooldownUntilMs: cd.cooldownUntilMs,
          status: cdIsBalance ? 402 : cdIsRateLimit ? 429 : 503,
          kind: cdIsBalance
            ? 'quota_exhausted'
            : cdIsTimeout
              ? 'timeout'
              : cdIsRateLimit
                ? 'rate_limited'
                : 'upstream_error',
        });
        minCooldownSeconds =
          minCooldownSeconds === null
            ? cd.remainingSeconds
            : Math.min(minCooldownSeconds, cd.remainingSeconds);
        continue;
      }

      candidates.push({
        model,
        route,
        keyLabel: cred.keyLabel,
        quotaSource: cred.quotaSource,
        apiKey: cred.apiKey,
        proofTier,
        isFallbackModel,
        healthState: routeHealth?.state ?? healthEntry?.state,
        estimatedTtftMs: estimatedTtftMs ?? undefined,
        ...(synthetic ? { probeLatencyMs: latency } : {}),
        ...(retryAtMs !== undefined && cooldownApplies ? { queuedCooldown: cd } : {}),
      });
    }
    if (candidates.length === candidatesBeforeRoute && credentialSkipReason) {
      skip?.(route, credentialSkipReason, model.id);
    }
  }

  return {
    candidates,
    skippedQuarantined,
    connectedZdr,
    skippedOffline,
    skippedOfflineConnectedProviders,
    skippedOfflineZeroSignupProviders,
    skippedPruned,
    ...(prunedReason ? { prunedReason } : {}),
    skippedCooldown,
    skippedProviderFilter,
    skippedCooldownReasons,
    exhaustedProviders,
    minCooldownSeconds,
    missingCredential,
  };
}

export interface RoutePlan {
  readonly requestedModelId: string;
  readonly targetModel: WiresealModel;
  readonly isSemanticAlias: boolean;
  readonly allowFallback: boolean;
  readonly neverStop?: boolean;
  readonly fast?: boolean;
  readonly featureFlags?: GatewayFeatureFlags;
  readonly zdrOnly: boolean;
  readonly candidates: readonly RouteCandidate[];
  readonly requiredProviders?: readonly UpstreamProviderId[];
  readonly connectedProviders?: readonly UpstreamProviderId[];
  readonly routeTier?: RouteComplexityTier;
  readonly routeReason?: string;
  /** V3.2 user custom combo slug (populated for wireseal/combo/<slug>). */
  readonly comboSlug?: string;
  /** V3.2 bounded pre-dispatch wait (<=4000ms) when all candidate keys have cooldown <=4s. */
  readonly preQueueWaitMs?: number;
  /** Populated when `quotaInput` is supplied to `planRouteExecution` (coalesced 1-RPC acquire+cooldowns). */
  readonly quotaLease?: Extract<AcquireQuotaResult, { readonly allowed: true }>;
}

/**
 * OmniRoute-in-the-Cloud Route Planner (V3.2):
 * - Parses slug modifiers (`:zdr`, `:fast`, `:fallback`) via `parseModelSlugModifiers`.
 * - Resolves user-owned custom failover combos (`wireseal/combo/<slug>`) via KV + Neon Postgres.
 * - Classifies prompt complexity (`trivial` | `standard` | `frontier`) strictly for
 *   `wireseal/auto` and `wireseal/auto-code` — NEVER overriding pinned canonical models.
 * - Coalesces `acquireQuotaWithCooldowns` into the single pre-upstream `Promise.all` (2 -> 1 DO RPC).
 * - Fail-closed `ZDR-Only`: returns HTTP 422 (`code: 'zdr_route_unavailable'`) when zero ZDR routes exist.
 * - Smart Micro-Queue (`<=4s`): when all candidate keys are in short cooldown (`<=4s`), attaches
 *   a bounded `preQueueWaitMs` so `executeRoutedInference` waits once instead of failing immediately.
 */
export async function planRouteExecution(options: {
  readonly requestedModel: string;
  readonly featureFlags?: GatewayFeatureFlags;
  /** Collect immediate exclusions without acquiring quota, refreshing OAuth or queuing. */
  readonly dryRun?: ReportSkippedRoute;
  readonly allowFallback: boolean;
  readonly neverStop?: boolean;
  readonly principal: AuthenticatedPrincipal;
  readonly env: GatewayBindings;
  readonly fetchImpl?: typeof globalThis.fetch;
  readonly nowMs?: number;
  readonly complexityInput?: PromptComplexityInput;
  readonly providerPrefs?: ProviderRoutingPreferences;
  readonly sessionKey?: string;
  readonly preferNativeJsonSchema?: boolean;
  readonly quotaInput?: Omit<AcquireQuotaInput, 'modelId'> & { readonly modelId?: string };
  readonly onBackgroundWrite?: (promise: Promise<unknown>) => void;
  readonly resolveProviderCredential?: ProviderCredentialResolver;
  readonly resolveUserCredentials?: UserCredentialsListResolver;
  readonly resolveUserCombos?: UserCombosResolver;
}): Promise<RoutePlan> {
  const nowMs = options.nowMs ?? Date.now();
  const providerPrefs = options.providerPrefs;
  const disableFallbacksByPref = providerPrefs?.allow_fallbacks === false;
  const stickyProvider = getSessionStickyProvider(options.sessionKey, nowMs);
  const preferNativeJsonSchema = options.preferNativeJsonSchema === true;
  const hasExplicitProviderOrder = Boolean(providerPrefs?.order && providerPrefs.order.length > 0);
  const parsedSlug = parseModelSlugModifiers(options.requestedModel);
  const inlineChain = isInlineModelChain(options.requestedModel)
    ? parseInlineModelChain(options.requestedModel)
    : null;

  if (inlineChain) {
    if (inlineChain.exceedsMaxSteps) {
      throw new RouteResolutionError({
        status: 422,
        code: 'invalid_model_chain',
        message: 'Inline failover model chains support at most 8 ordered models.',
      });
    }
    if (inlineChain.invalidStep || inlineChain.steps.length < 2) {
      throw new RouteResolutionError({
        status: 404,
        code: 'model_not_found',
        message: `Unknown model "${inlineChain.invalidStep ?? options.requestedModel}" in inline failover chain. Provide 2–8 valid curated model IDs separated by commas.`,
      });
    }
  }

  const effectiveZdrOnly =
    options.principal.zdrOnly ||
    parsedSlug.modifiers.zdr ||
    Boolean(inlineChain?.modifiers.zdr);
  const effectiveAllowFallback =
    !disableFallbacksByPref &&
    (options.allowFallback ||
      parsedSlug.modifiers.fallback ||
      Boolean(inlineChain?.modifiers.fallback));
  const fast = parsedSlug.modifiers.fast || Boolean(inlineChain?.modifiers.fast);
  // A requested sort already ranked eligible routes. :fast still enables hedging.
  const preferFast = !hasExplicitProviderOrder && !providerPrefs?.sort && fast;

  const isComboAttempt =
    !inlineChain &&
    (parsedSlug.comboSlug !== null || parsedSlug.baseModelId.startsWith(COMBO_MODEL_PREFIX));

  const alias = !inlineChain && !isComboAttempt ? getAliasById(parsedSlug.baseModelId) : undefined;
  const resolved =
    !inlineChain && !isComboAttempt ? resolveModelOrAlias(parsedSlug.raw) : null;
  const effectiveNeverStop =
    !disableFallbacksByPref &&
    (Boolean(options.neverStop) ||
      parsedSlug.modifiers.neverStop ||
      Boolean(inlineChain?.modifiers.neverStop) ||
      alias?.id === 'wireseal/never-stop');

  if (!inlineChain && !isComboAttempt && !resolved) {
    throw new RouteResolutionError({
      status: 404,
      code: 'model_not_found',
      message: `Unknown model "${options.requestedModel}". Query GET /v1/models?include_byok=true for available curated models and semantic aliases.`,
    });
  }

  const scopedPrincipal = normalizePrincipalForModelScope(options.principal);
  const modelAllowedForScopedPrincipal = (model: WiresealModel) =>
    isModelAllowedForPrincipal(scopedPrincipal, model.id, {
      isZdr: model.routes.some((r) => r.privacyPolicy === 'zdr'),
      isFlagship: model.isFlagship === true,
      isSubagent: model.isSubagent === true,
      category: model.category,
    });

  // V5.0 Scoped Virtual Key fast-fail check on pinned canonical models (before vault/DO RPCs!)
  if (!inlineChain && !isComboAttempt && !alias && resolved) {
    if (!modelAllowedForScopedPrincipal(resolved.model)) {
      throw new RouteResolutionError({
        status: 403,
        code: 'model_not_allowed_for_key',
        message: `API key scope does not permit model "${resolved.model.id}".`,
      });
    }
  }

  if (isComboAttempt && (!parsedSlug.comboSlug || options.principal.isPlayground)) {
    throw new RouteResolutionError({
      status: 404,
      code: 'combo_not_found',
      message: `Custom routing combo "${options.requestedModel}" was not found for this account.`,
    });
  }

  const sortedPrimaryRoutes = inlineChain
    ? [...inlineChain.steps[0]!.model.routes].sort((a, b) => a.priority - b.priority)
    : resolved
      ? [...resolved.model.routes].sort((a, b) => a.priority - b.priority)
      : [];
  const defaultStatelessProvider =
    options.principal.preferredProvider ??
    inferProviderFromKeyPrefix(
      options.principal.statelessProviderKey,
      sortedPrimaryRoutes.length > 0
        ? new Set(sortedPrimaryRoutes.map((r) => r.provider))
        : undefined,
    ) ??
    inferProviderFromKeyPrefix(options.principal.statelessProviderKey) ??
    sortedPrimaryRoutes[0]?.provider;

  // Skip Postgres/KV credential vault fetch entirely when stateless X-Provider-Key already satisfies a pinned model!
  const skipVaultLookup =
    !inlineChain &&
    !isComboAttempt &&
    !alias &&
    !effectiveAllowFallback &&
    !effectiveNeverStop &&
    !providerPrefs &&
    Boolean(options.principal.statelessProviderKey) &&
    Boolean(defaultStatelessProvider) &&
    Boolean(
      resolved?.model.routes.some(
        (r) => r.provider === defaultStatelessProvider && (!effectiveZdrOnly || r.privacyPolicy === 'zdr'),
      ),
    );

  // Only decrypt/refresh vault credentials for candidate providers when request targets a pinned model (M14)
  const pinnedCandidateProviders =
    !inlineChain &&
    !isComboAttempt &&
    !alias &&
    !effectiveAllowFallback &&
    !effectiveNeverStop &&
    resolved &&
    resolved.model.routes.length > 0
      ? new Set(resolved.model.routes.map((r) => r.provider))
      : undefined;

  const featureFlags = options.featureFlags ?? await loadGatewayFlags(options.env, options.principal.userId);
  const { killedProviders } = featureFlags;
  // Keep connected, disabled accounts visible for 503 classification without refreshing them.
  const ignoredProviders = new Set(providerPrefs?.ignore);
  const onlyProviders = providerPrefs?.only ? new Set(providerPrefs.only) : undefined;
  const orderIndexMap = new Map<UpstreamProviderId, number>();
  if (providerPrefs?.order && providerPrefs.order.length > 0) {
    providerPrefs.order.forEach((p, idx) => orderIndexMap.set(p, idx));
  }
  const providerAllowed = (id: UpstreamProviderId) =>
    (!onlyProviders || onlyProviders.has(id)) && !ignoredProviders.has(id);
  const skipOAuthRefresh = options.dryRun || onlyProviders?.size === 0 ? true
    : onlyProviders
      ? new Set(UPSTREAM_PROVIDER_IDS.filter(id => !providerAllowed(id) || killedProviders.has(id)))
      : killedProviders;

  const settled = await Promise.allSettled([
    loadUnifiedModelStatusMap(options.env, nowMs),
    readCachedCatalogSyncV2(options.env, nowMs),
    readActiveProviderOutages(options.env, nowMs),
    resolveAllUserProviderCredentials({
      principal: options.principal,
      env: options.env,
      nowMs,
      fetchImpl: options.fetchImpl,
      defaultStatelessProvider,
      skipVaultLookup,
      skipOAuthRefresh,
      ...(pinnedCandidateProviders ? { candidateProviders: pinnedCandidateProviders } : {}),
      ignoredProviders,
      onBackgroundWrite: options.onBackgroundWrite,
      runtimeResolver: options.resolveProviderCredential,
      runtimeListResolver: options.resolveUserCredentials,
    }),
    options.quotaInput && !options.dryRun
      ? acquireQuotaWithCooldowns(options.env, {
          ...options.quotaInput,
          modelId: options.quotaInput.modelId ?? resolved?.model.id ?? parsedSlug.baseModelId,
        }).then((res) => ({ kind: 'coalesced' as const, res }))
      : getActiveProviderCooldowns(options.env, {
          userId: options.principal.userId,
          nowMs,
        }).then((activeCooldowns) => ({ kind: 'cooldowns-only' as const, activeCooldowns })),
    isComboAttempt && parsedSlug.comboSlug
      ? loadUserRoutingPresets({
          userId: options.principal.userId,
          env: options.env,
          nowMs,
          onBackgroundWrite: options.onBackgroundWrite,
          runtimeResolver: options.resolveUserCombos,
        })
      : Promise.resolve(null),
    fast ||
    options.dryRun ||
    alias?.id === 'wireseal/never-stop' ||
    providerPrefs?.sort === 'latency' ||
    providerPrefs?.sort === 'throughput'
      ? getLiveProviderSpeedMap(options.env, nowMs).catch(() => null)
      : Promise.resolve(getWarmLiveProviderSpeedMapSync(nowMs)),
    readModelHealthSnapshot(options.env, nowMs),
  ]);

  const [statusRes, catalogRes, outagesRes, credsRes, doRes, combosRes, speedMapRes, healthRes] =
    settled;
  const firstRejection = settled.find(
    (item): item is PromiseRejectedResult => item.status === 'rejected',
  );
  if (firstRejection) {
    // Release any acquired quota lease cleanly if a sibling promise rejected so leases never leak!
    if (
      doRes.status === 'fulfilled' &&
      doRes.value.kind === 'coalesced' &&
      doRes.value.res.lease.allowed
    ) {
      const rel = releaseQuotaLease(options.env, {
        userId: options.principal.userId,
        leaseId: doRes.value.res.lease.leaseId,
        actualTokens: 0,
      }).catch(() => {});
      if (options.onBackgroundWrite) {
        options.onBackgroundWrite(rel);
      } else {
        await rel;
      }
    }
    throw firstRejection.reason;
  }

  const statusMap = (statusRes as PromiseFulfilledResult<Awaited<ReturnType<typeof loadUnifiedModelStatusMap>>>).value;
  const cachedCatalog = (catalogRes as PromiseFulfilledResult<Awaited<ReturnType<typeof readCachedCatalogSyncV2>>>).value;
  const providerOutages = (outagesRes as PromiseFulfilledResult<Awaited<ReturnType<typeof readActiveProviderOutages>>>).value;
  const userCreds = (credsRes as PromiseFulfilledResult<Awaited<ReturnType<typeof resolveAllUserProviderCredentials>>>).value;
  const doResult = (doRes as PromiseFulfilledResult<
    | { readonly kind: 'coalesced'; readonly res: Awaited<ReturnType<typeof acquireQuotaWithCooldowns>> }
    | { readonly kind: 'cooldowns-only'; readonly activeCooldowns: readonly CooldownRecord[] }
  >).value;
  const userCombos = (
    combosRes as PromiseFulfilledResult<
      Awaited<ReturnType<typeof loadUserRoutingPresets>> | null
    >
  ).value;
  const liveSpeedMap =
    speedMapRes.status === 'fulfilled'
      ? (speedMapRes.value as ReadonlyMap<UpstreamProviderId, LiveProviderSpeedScore> | null)
      : null;
  const healthSnapshot =
    healthRes.status === 'fulfilled'
      ? (healthRes.value as ModelHealthSnapshotV1 | null)
      : null;
  const connectedProviders = getConnectedProvidersList(userCreds);

  let acquiredLease: Extract<AcquireQuotaResult, { readonly allowed: true }> | undefined;
  let activeCooldowns: readonly CooldownRecord[];
  if (doResult.kind === 'coalesced') {
    if (!doResult.res.lease.allowed) {
      throw new RouteResolutionError({
        status: 429,
        code: doResult.res.lease.reason,
        message: `Quota exceeded (${doResult.res.lease.reason}). Retry after ${doResult.res.lease.retryAfterSeconds}s.`,
        retryAfterSeconds: doResult.res.lease.retryAfterSeconds,
        rateLimit: doResult.res.lease.rateLimit,
        wireseal: {
          code: doResult.res.lease.reason as WiresealErrorCode,
          limitType: mapQuotaReasonToLimitType(doResult.res.lease.reason),
          connectedProviders,
          suggestedModifiers: [':never-stop'],
        },
      });
    }
    acquiredLease = doResult.res.lease;
    activeCooldowns = doResult.res.activeCooldowns;
  } else {
    activeCooldowns = doResult.activeCooldowns;
  }

  const releaseAcquiredLeaseOnAbort = (): void => {
    if (!acquiredLease) return;
    const rel = releaseQuotaLease(options.env, {
      userId: options.principal.userId,
      leaseId: acquiredLease.leaseId,
      actualTokens: 0,
      nowMs,
    }).catch(() => {
      // non-fatal cleanup
    });
    if (options.onBackgroundWrite) {
      options.onBackgroundWrite(rel);
    } else {
      void rel;
    }
  };

  const cooldownMap = new Map<string, CooldownRecord>(
    activeCooldowns.map((cd) => [cooldownKey(cd.provider, cd.keyLabel), cd]),
  );

  const offlineConnected = new Set<UpstreamProviderId>();
  // Filtering a sibling doesn't erase a matched route's actual availability.
  const noMatchingCredential = (providers: readonly UpstreamProviderId[]) =>
    !providers.some((id) => userCreds.get(id)?.length);
  const expansion = {
    cachedCatalog,
    providerOutages,
    userCreds,
    cooldownMap,
    // :fast supersedes a soft header hint, never a pinned provider or an
    // explicit order. Sort once so expansion retains health priority.
    preferredProvider: preferFast ? undefined : options.principal.preferredProvider,
    providerPrefs: preferFast ? { ...providerPrefs, sort: 'latency' as const } : providerPrefs,
    precomputedOnlySet: onlyProviders,
    precomputedIgnoreSet: ignoredProviders,
    precomputedOrderIndexMap: orderIndexMap,
    stickyProvider,
    preferNativeJsonSchema,
    nowMs,
    liveSpeedMap,
    killedProviders,
    dryRun: options.dryRun,
  };
  const applyFallbackPreference = (candidates: RouteCandidate[]) => {
    if (!disableFallbacksByPref || candidates.length <= 1) return candidates;
    if (options.dryRun) {
      // Multiple credentials for the same model route share its route object.
      const seen = new Set([candidates[0]!.route]);
      for (const { route, model } of candidates) {
        if (seen.has(route)) continue;
        seen.add(route);
        options.dryRun(route, 'fallbacks_disabled', model.id);
      }
    }
    return [candidates[0]!];
  };
  const expandedRouteError = (subjectLabel: string, requiredProviders: UpstreamProviderId[]) => {
    const offline = [...offlineConnected].filter((provider) => requiredProviders.includes(provider));
    if (offline.length || (requiredProviders.length && requiredProviders.every((p) => killedProviders.has(p)))) {
      return buildModelOfflineError(subjectLabel, offline, requiredProviders, connectedProviders);
    }
    return buildCredentialRequiredError({ subjectLabel, requiredProviders, connectedProviders, isAlias: true });
  };

  try {
  // === Branch D: Inline Ordered Auto-Switch Chain (`model1,model2,model3[:zdr][:fast]`) ===
  if (inlineChain) {
    let allCandidates: RouteCandidate[] = [];
    let connectedZdr = false;
    let anySkippedQuarantined = false;
    let anySkippedCooldown = false;
    let anySkippedProviderFilter = false;
    let anyDisallowedByKeyScope = false;
    const skippedCooldownReasons = new Set<string>();
    const chainExhaustedProviders: WiresealExhaustedProviderInfo[] = [];
    let minCooldownSeconds: number | null = null;
    let anyConnectedRouteFound = false;

    const inlineRequiredProviders = [
      ...new Set(
        inlineChain.steps.flatMap((step) =>
          step.model.routes
            .filter((r) => providerAllowed(r.provider) && (!effectiveZdrOnly || r.privacyPolicy === 'zdr'))
            .map((r) => r.provider),
        ),
      ),
    ];

    const expandInlineChain = (retryAtMs?: number): RouteCandidate[] => {
      const list: RouteCandidate[] = [];
      for (let idx = 0; idx < inlineChain.steps.length; idx++) {
        const stepModel = inlineChain.steps[idx]!.model;
        if (!isWiresealModelAllowedByPrincipal(options.principal, stepModel)) {
          anyDisallowedByKeyScope = true;
          continue;
        }
        if (stepModel.routes.some((r) => (userCreds.get(r.provider)?.length ?? 0) > 0)) {
          anyConnectedRouteFound = true;
        }
        const res = expandCandidatesForModel({
          ...expansion,
          model: stepModel,
          status: statusMap.get(stepModel.id),
          healthEntry: healthSnapshot?.models[stepModel.id],
          zdrOnly: effectiveZdrOnly,
          isFallbackModel: idx > 0,
          retryAtMs,
        });
        if (retryAtMs === undefined) {
          for (const provider of res.skippedOfflineConnectedProviders) offlineConnected.add(provider);
          if (res.connectedZdr) connectedZdr = true;
          if (res.skippedQuarantined) anySkippedQuarantined = true;
          if (res.skippedProviderFilter) anySkippedProviderFilter = true;
          if (res.skippedCooldown) {
            anySkippedCooldown = true;
            for (const r of res.skippedCooldownReasons) skippedCooldownReasons.add(r);
            for (const ep of res.exhaustedProviders) {
              if (!chainExhaustedProviders.some((x) => x.provider === ep.provider)) {
                chainExhaustedProviders.push(ep);
              }
            }
            if (res.minCooldownSeconds !== null) {
              minCooldownSeconds =
                minCooldownSeconds === null
                  ? res.minCooldownSeconds
                  : Math.min(minCooldownSeconds, res.minCooldownSeconds);
            }
          }
        }
        list.push(...res.candidates);
      }
      return list;
    };

    allCandidates = expandInlineChain();
    let preQueueWaitMs: number | undefined;

    if (
      !options.dryRun &&
      allCandidates.length === 0 &&
      anySkippedCooldown &&
      minCooldownSeconds !== null &&
      minCooldownSeconds <= MICRO_QUEUE_MAX_RETRY_AFTER_SECONDS
    ) {
      preQueueWaitMs = computeMicroQueueWaitMs(minCooldownSeconds);
      allCandidates = expandInlineChain(nowMs + preQueueWaitMs);
    }

    allCandidates = applyFallbackPreference(allCandidates);

    if (allCandidates.length === 0) {
      if (anyDisallowedByKeyScope && !anyConnectedRouteFound) {
        throw new RouteResolutionError({
          status: 403,
          code: 'model_not_allowed_for_key',
          message: `API key scope does not permit any model in chain "${inlineChain.raw}".`,
        });
      }
      if (effectiveZdrOnly && !connectedZdr) {
        throw new RouteResolutionError({
          status: 422,
          code: 'zdr_route_unavailable',
          message: `No Zero-Data-Retention (ZDR) route is currently connected or available for chain "${inlineChain.raw}".`,
          wireseal: {
            code: 'zdr_route_unavailable',
            requiredProviders: inlineRequiredProviders,
            connectedProviders,
            suggestedModifiers: [],
          },
        });
      }
      if (anySkippedProviderFilter && !anySkippedCooldown && !effectiveZdrOnly &&
          noMatchingCredential(inlineRequiredProviders)) {
        throw new RouteResolutionError({
          status: 422,
          code: 'provider_routing_no_match',
          message: `No route matched the requested provider routing preferences for chain "${inlineChain.raw}".`,
          wireseal: {
            code: 'provider_routing_no_match',
            requiredProviders: inlineRequiredProviders,
            connectedProviders,
          },
        });
      }
      if (anySkippedCooldown) {
        throw buildCooldownExhaustedError(
          `chain "${inlineChain.raw}"`,
          minCooldownSeconds,
          skippedCooldownReasons,
          {
            zdrOnly: effectiveZdrOnly,
            exhaustedProviders: chainExhaustedProviders,
            requiredProviders: inlineRequiredProviders,
            connectedProviders,
          },
        );
      }
      if (anySkippedQuarantined && anyConnectedRouteFound) {
        throw new RouteResolutionError({
          status: 503,
          code: 'route_quarantined',
          message: `All connected routes in chain "${inlineChain.raw}" are currently quarantined by authenticity verification.`,
          retryAfterSeconds: 60,
          wireseal: {
            code: 'model_offline',
            limitType: 'model_offline',
            requiredProviders: inlineRequiredProviders,
            connectedProviders,
            suggestedModifiers: [':never-stop'],
          },
        });
      }
      throw expandedRouteError(`Inline failover chain "${inlineChain.raw}"`, inlineRequiredProviders);
    }

    return {
      requestedModelId: inlineChain.raw,
      targetModel: allCandidates[0]!.model,
      isSemanticAlias: true,
      allowFallback: !disableFallbacksByPref,
      ...(effectiveNeverStop ? { neverStop: true } : {}),
      zdrOnly: effectiveZdrOnly,
      fast,
      featureFlags,
      candidates: allCandidates,
      requiredProviders: inlineRequiredProviders,
      connectedProviders,
      ...(preQueueWaitMs !== undefined ? { preQueueWaitMs } : {}),
      ...(acquiredLease ? { quotaLease: acquiredLease } : {}),
    };
  }

  // === Branch C: Custom User Routing Combo (`wireseal/combo/<slug>`) ===
  if (isComboAttempt && parsedSlug.comboSlug) {
    const preset = userCombos?.find((p) => p.slug === parsedSlug.comboSlug);
    if (!preset) {
      throw new RouteResolutionError({
        status: 404,
        code: 'combo_not_found',
        message: `Custom routing combo "${parsedSlug.baseModelId}" was not found for this account.`,
      });
    }

    const comboZdrOnly = effectiveZdrOnly || preset.zdrOnly;
    let allCandidates: RouteCandidate[] = [];
    let connectedZdr = false;
    let anySkippedQuarantined = false;
    let anySkippedCooldown = false;
    let anySkippedProviderFilter = false;
    let anyDisallowedByKeyScope = false;
    const skippedCooldownReasons = new Set<string>();
    const comboExhaustedProviders: WiresealExhaustedProviderInfo[] = [];
    let minCooldownSeconds: number | null = null;
    let anyConnectedRouteFound = false;

    const comboRequiredProviders = [
      ...new Set(
        preset.steps.flatMap((step) => {
          const stepModel = getModelById(step.modelId) ?? resolveModelOrAlias(step.modelId)?.model;
          if (!stepModel) return [];
          return stepModel.routes
            .filter(
              (r) =>
                providerAllowed(r.provider) && (!step.provider || r.provider === step.provider) &&
                (!comboZdrOnly || r.privacyPolicy === 'zdr'),
            )
            .map((r) => r.provider);
        }),
      ),
    ];

    const expandComboSteps = (retryAtMs?: number): RouteCandidate[] => {
      const list: RouteCandidate[] = [];
      for (const step of preset.steps) {
        const stepModel = getModelById(step.modelId) ?? resolveModelOrAlias(step.modelId)?.model;
        if (!stepModel) continue;
        if (!isWiresealModelAllowedByPrincipal(options.principal, stepModel)) {
          anyDisallowedByKeyScope = true;
          continue;
        }
        const candidateRoutes = step.provider
          ? stepModel.routes.filter((r) => r.provider === step.provider)
          : stepModel.routes;
        if (candidateRoutes.some((r) => (userCreds.get(r.provider)?.length ?? 0) > 0)) {
          anyConnectedRouteFound = true;
        }
        const res = expandCandidatesForModel({
          ...expansion,
          model: stepModel,
          status: statusMap.get(stepModel.id),
          healthEntry: healthSnapshot?.models[stepModel.id],
          preferredProvider: step.provider ?? expansion.preferredProvider,
          restrictProvider: step.provider,
          zdrOnly: comboZdrOnly,
          isFallbackModel: false,
          retryAtMs,
        });
        if (retryAtMs === undefined) {
          for (const provider of res.skippedOfflineConnectedProviders) offlineConnected.add(provider);
          if (res.connectedZdr) connectedZdr = true;
          if (res.skippedQuarantined) anySkippedQuarantined = true;
          if (res.skippedProviderFilter) anySkippedProviderFilter = true;
          if (res.skippedCooldown) {
            anySkippedCooldown = true;
            for (const r of res.skippedCooldownReasons) skippedCooldownReasons.add(r);
            for (const ep of res.exhaustedProviders) {
              if (!comboExhaustedProviders.some((x) => x.provider === ep.provider)) {
                comboExhaustedProviders.push(ep);
              }
            }
            if (res.minCooldownSeconds !== null) {
              minCooldownSeconds =
                minCooldownSeconds === null
                  ? res.minCooldownSeconds
                  : Math.min(minCooldownSeconds, res.minCooldownSeconds);
            }
          }
        }
        list.push(...res.candidates);
      }
      return list;
    };

    allCandidates = expandComboSteps();
    let preQueueWaitMs: number | undefined;

    if (
      !options.dryRun &&
      allCandidates.length === 0 &&
      anySkippedCooldown &&
      minCooldownSeconds !== null &&
      minCooldownSeconds <= MICRO_QUEUE_MAX_RETRY_AFTER_SECONDS
    ) {
      preQueueWaitMs = computeMicroQueueWaitMs(minCooldownSeconds);
      allCandidates = expandComboSteps(nowMs + preQueueWaitMs);
    }

    allCandidates = applyFallbackPreference(allCandidates);

    if (allCandidates.length === 0) {
      if (anyDisallowedByKeyScope && !anyConnectedRouteFound) {
        throw new RouteResolutionError({
          status: 403,
          code: 'model_not_allowed_for_key',
          message: `API key scope does not permit any model in combo "${preset.slug}".`,
        });
      }
      if (comboZdrOnly && !connectedZdr) {
        throw new RouteResolutionError({
          status: 422,
          code: 'zdr_route_unavailable',
          message: `No Zero-Data-Retention (ZDR) route is currently connected or available for combo "${preset.slug}".`,
          wireseal: {
            code: 'zdr_route_unavailable',
            requiredProviders: comboRequiredProviders,
            connectedProviders,
            suggestedModifiers: [],
          },
        });
      }
      if (anySkippedProviderFilter && !anySkippedCooldown && !comboZdrOnly &&
          noMatchingCredential(comboRequiredProviders)) {
        throw new RouteResolutionError({
          status: 422,
          code: 'provider_routing_no_match',
          message: `No route matched the requested provider routing preferences for combo "${preset.slug}".`,
          wireseal: {
            code: 'provider_routing_no_match',
            requiredProviders: comboRequiredProviders,
            connectedProviders,
          },
        });
      }
      if (anySkippedCooldown) {
        throw buildCooldownExhaustedError(
          `combo "${preset.slug}"`,
          minCooldownSeconds,
          skippedCooldownReasons,
          {
            zdrOnly: comboZdrOnly,
            exhaustedProviders: comboExhaustedProviders,
            requiredProviders: comboRequiredProviders,
            connectedProviders,
          },
        );
      }
      if (anySkippedQuarantined && anyConnectedRouteFound) {
        throw new RouteResolutionError({
          status: 503,
          code: 'route_quarantined',
          message: `All connected routes in combo "${preset.slug}" are currently quarantined by authenticity verification.`,
          retryAfterSeconds: 60,
          wireseal: {
            code: 'model_offline',
            limitType: 'model_offline',
            requiredProviders: comboRequiredProviders,
            connectedProviders,
            suggestedModifiers: [':never-stop'],
          },
        });
      }
      throw expandedRouteError(`Combo "${preset.slug}"`, comboRequiredProviders);
    }

    return {
      requestedModelId: parsedSlug.raw,
      targetModel: allCandidates[0]!.model,
      isSemanticAlias: true,
      allowFallback: !disableFallbacksByPref,
      ...(effectiveNeverStop ? { neverStop: true } : {}),
      zdrOnly: comboZdrOnly,
      fast,
      featureFlags,
      candidates: allCandidates,
      requiredProviders: comboRequiredProviders,
      connectedProviders,
      comboSlug: preset.slug,
      ...(preQueueWaitMs !== undefined ? { preQueueWaitMs } : {}),
      ...(acquiredLease ? { quotaLease: acquiredLease } : {}),
    };
  }

  // === Branch A: Semantic Alias (OmniRoute-in-the-Cloud Dynamic Auto-Router + V3.2 Prompt-Aware Micro-Router + V3.6 Never-Stop) ===
  if (alias && resolved) {
    const isPromptAwareAlias =
      alias.id === 'wireseal/auto' ||
      alias.id === 'wireseal/auto-code' ||
      alias.id === 'wireseal/never-stop';
    const complexity =
      isPromptAwareAlias && options.complexityInput
        ? classifyPromptComplexity(options.complexityInput)
        : undefined;

    const scopeFilteredModels = semanticAliasPool(alias.id).models.filter(
      (model) => modelAllowedForScopedPrincipal(model),
    );

    if (scopeFilteredModels.length === 0) {
      throw new RouteResolutionError({
        status: 403,
        code: 'model_not_allowed_for_key',
        message: `API key scope does not permit any model for alias "${alias.id}".`,
      });
    }

    const aliasScores = new Map<string, number>();
    for (const model of scopeFilteredModels) {
      const timing = currentTiming(statusMap.get(model.id), nowMs);
      aliasScores.set(model.id, scoreModelForSemanticAlias(model, alias, timing, complexity));
    }
    const eligibleModels = scopeFilteredModels.sort((a, b) => {
      const scoreDiff = (aliasScores.get(b.id) ?? 0) - (aliasScores.get(a.id) ?? 0);
      if (scoreDiff !== 0) return scoreDiff;
      return a.popularityRank - b.popularityRank;
    });

    const aliasRequiredProviders = [
      ...new Set(
        eligibleModels.flatMap((m) =>
          m.routes
            .filter((r) => providerAllowed(r.provider) && (!effectiveZdrOnly || r.privacyPolicy === 'zdr'))
            .map((r) => r.provider),
        ),
      ),
    ];

    let connectedZdr = false;
    let anySkippedQuarantined = false;
    let anySkippedCooldown = false;
    let anySkippedProviderFilter = false;
    const skippedCooldownReasons = new Set<string>();
    const aliasExhaustedProviders: WiresealExhaustedProviderInfo[] = [];
    let minCooldownSeconds: number | null = null;
    let anyConnectedRouteFound = false;

    const hasExplicitRouteOrdering = Boolean(
      (providerPrefs?.order && providerPrefs.order.length > 0) || providerPrefs?.sort,
    );
    const sortNeverStopByLiveSpeed =
      alias.id === 'wireseal/never-stop' && !hasExplicitRouteOrdering;

    const expandAliasCandidates = (retryAtMs?: number): RouteCandidate[] => {
      const list: RouteCandidate[] = [];
      for (const model of eligibleModels) {
        if (model.routes.some((r) => (userCreds.get(r.provider)?.length ?? 0) > 0)) {
          anyConnectedRouteFound = true;
        }
        const res = expandCandidatesForModel({
          ...expansion,
          model,
          status: statusMap.get(model.id),
          healthEntry: healthSnapshot?.models[model.id],
          zdrOnly: effectiveZdrOnly,
          isFallbackModel: false,
          retryAtMs,
        });
        if (retryAtMs === undefined) {
          for (const provider of res.skippedOfflineConnectedProviders) offlineConnected.add(provider);
          if (res.connectedZdr) connectedZdr = true;
          if (res.skippedQuarantined) anySkippedQuarantined = true;
          if (res.skippedProviderFilter) anySkippedProviderFilter = true;
          if (res.skippedCooldown) {
            anySkippedCooldown = true;
            for (const r of res.skippedCooldownReasons) skippedCooldownReasons.add(r);
            for (const ep of res.exhaustedProviders) {
              if (!aliasExhaustedProviders.some((x) => x.provider === ep.provider)) {
                aliasExhaustedProviders.push(ep);
              }
            }
            if (res.minCooldownSeconds !== null) {
              minCooldownSeconds =
                minCooldownSeconds === null
                  ? res.minCooldownSeconds
                  : Math.min(minCooldownSeconds, res.minCooldownSeconds);
            }
          }
        }
        const modelCandidates = sortNeverStopByLiveSpeed && !preferFast
          ? sortProviderRoutesByFastest(res.candidates, liveSpeedMap, {
              preferredProvider: options.principal.preferredProvider,
              stickyProvider,
            })
          : res.candidates;
        list.push(...modelCandidates);
      }

      // Multi-pool fast offload on `trivial` turns for `wireseal/never-stop`, `wireseal/auto-code`,
      // and `wireseal/auto`: prefer connected high-headroom fast routes FIRST so flagship daily
      // quotas are reserved for `standard` and `frontier` turns.
      const isInlineChain = isInlineModelChain(resolved.requestedId);
      if (isPromptAwareAlias && complexity?.tier === 'trivial' && list.length > 1) {
        const offloadBuckets: RouteCandidate[][] = NEVER_STOP_TRIVIAL_OFFLOAD_MODELS.map(() => []);
        const otherCandidates: RouteCandidate[] = [];

        for (const candidate of list) {
          const offloadIdx = NEVER_STOP_TRIVIAL_OFFLOAD_MODELS.indexOf(candidate.model.id);
          if (
            offloadIdx !== -1 &&
            (!complexity.requiresVision || candidate.model.supportsVision)
          ) {
            offloadBuckets[offloadIdx]!.push(candidate);
          } else {
            otherCandidates.push(candidate);
          }
        }

        let prioritizedOffload = offloadBuckets.flat();
        if (sortNeverStopByLiveSpeed && prioritizedOffload.length > 1) {
          prioritizedOffload = sortProviderRoutesByFastest(
            prioritizedOffload,
            liveSpeedMap,
            {
              preferredProvider: options.principal.preferredProvider,
              stickyProvider,
              offloadModelOrder: NEVER_STOP_TRIVIAL_OFFLOAD_MODELS,
            },
          );
        }
        if (prioritizedOffload.length > 0) {
          return isInlineChain
            ? [...prioritizedOffload, ...otherCandidates]
            : prioritizeIndependentQuotaPools([...prioritizedOffload, ...otherCandidates]);
        }
      }

      return isInlineChain ? list : prioritizeIndependentQuotaPools(list);
    };

    let allCandidates = expandAliasCandidates();
    let preQueueWaitMs: number | undefined;

    if (
      !options.dryRun &&
      allCandidates.length === 0 &&
      anySkippedCooldown &&
      minCooldownSeconds !== null &&
      minCooldownSeconds <= MICRO_QUEUE_MAX_RETRY_AFTER_SECONDS
    ) {
      preQueueWaitMs = computeMicroQueueWaitMs(minCooldownSeconds);
      allCandidates = expandAliasCandidates(nowMs + preQueueWaitMs);
    }

    allCandidates = applyFallbackPreference(allCandidates);

    if (allCandidates.length === 0) {
      if (effectiveZdrOnly && !connectedZdr) {
        throw new RouteResolutionError({
          status: 422,
          code: 'zdr_route_unavailable',
          message: `No Zero-Data-Retention (ZDR) route is currently connected or available for "${alias.id}".`,
          wireseal: {
            code: 'zdr_route_unavailable',
            requiredProviders: aliasRequiredProviders,
            connectedProviders,
            suggestedModifiers: [],
          },
        });
      }
      if (anySkippedProviderFilter && !anySkippedCooldown && !effectiveZdrOnly &&
          noMatchingCredential(aliasRequiredProviders)) {
        throw new RouteResolutionError({
          status: 422,
          code: 'provider_routing_no_match',
          message: `No route matched the requested provider routing preferences for "${alias.id}".`,
          wireseal: {
            code: 'provider_routing_no_match',
            requiredProviders: aliasRequiredProviders,
            connectedProviders,
          },
        });
      }
      if (anySkippedCooldown) {
        throw buildCooldownExhaustedError(
          `"${alias.id}"`,
          minCooldownSeconds,
          skippedCooldownReasons,
          {
            zdrOnly: effectiveZdrOnly,
            exhaustedProviders: aliasExhaustedProviders,
            requiredProviders: aliasRequiredProviders,
            connectedProviders,
          },
        );
      }
      if (anySkippedQuarantined && anyConnectedRouteFound) {
        throw new RouteResolutionError({
          status: 503,
          code: 'route_quarantined',
          message: `All connected routes for "${alias.id}" are currently quarantined by authenticity verification.`,
          retryAfterSeconds: 60,
          wireseal: {
            code: 'model_offline',
            limitType: 'model_offline',
            requiredProviders: aliasRequiredProviders,
            connectedProviders,
            suggestedModifiers: [':never-stop'],
          },
        });
      }
      throw expandedRouteError(`Alias "${alias.id}"`, aliasRequiredProviders);
    }

    return {
      requestedModelId: resolved.requestedId,
      targetModel: allCandidates[0]!.model,
      isSemanticAlias: true,
      allowFallback: !disableFallbacksByPref,
      ...(effectiveNeverStop ? { neverStop: true } : {}),
      zdrOnly: effectiveZdrOnly,
      fast,
      featureFlags,
      candidates: allCandidates,
      requiredProviders: aliasRequiredProviders,
      connectedProviders,
      ...(complexity ? { routeTier: complexity.tier, routeReason: complexity.reason } : {}),
      ...(preQueueWaitMs !== undefined ? { preQueueWaitMs } : {}),
      ...(acquiredLease ? { quotaLease: acquiredLease } : {}),
    };
  }

  // === Branch B: Pinned Canonical Model ID (Strict Zero-Silent-Swap unless :never-stop / X-Wireseal-Never-Stop / :fallback) ===
  const targetModel = resolved!.model;
  const allowModelFailover = !disableFallbacksByPref && (effectiveAllowFallback || effectiveNeverStop);
  const targetProviderSet = new Set<UpstreamProviderId>(targetModel.routes.map((r) => r.provider));
  const pinnedEligibleRoutes = targetModel.routes.filter((r) => {
    if (effectiveZdrOnly && r.privacyPolicy !== 'zdr') return false;
    return providerAllowed(r.provider);
  });
  const pinnedRequiredProviders = [...new Set(pinnedEligibleRoutes.map((r) => r.provider))];
  const hasAnyZdrRoute = targetModel.routes.some((r) => r.privacyPolicy === 'zdr');
  if (!options.dryRun && effectiveZdrOnly && !hasAnyZdrRoute && !allowModelFailover) {
    throw new RouteResolutionError({
      status: 422,
      code: 'zdr_route_unavailable',
      message: `Model "${targetModel.id}" has zero Zero-Data-Retention (ZDR) upstream routes.`,
      wireseal: {
        code: 'zdr_route_unavailable',
        requiredProviders: [],
        connectedProviders,
        suggestedModifiers: [],
      },
    });
  }

  const expandPrimary = (retryAtMs?: number) => expandCandidatesForModel({
    ...expansion,
    model: targetModel,
    retryAtMs,
    status: statusMap.get(targetModel.id),
    healthEntry: healthSnapshot?.models[targetModel.id],
    zdrOnly: effectiveZdrOnly,
    isFallbackModel: false,
  });

  const primary = expandPrimary();
  let fallbackModelIds: string[] = [];
  let anyFallbackSkippedCooldown = false;
  let connectedZdr = primary.connectedZdr;
  let zdrQuarantined = primary.skippedQuarantined;
  const offlineProviders = new Set(primary.skippedOfflineConnectedProviders);
  let fallbackMinCooldownSeconds: number | null = null;
  const fallbackCooldownReasons = new Set<string>();
  const fallbackExhaustedProviders: WiresealExhaustedProviderInfo[] = [];

  const expandFallbackCandidates = (retryAtMs?: number): RouteCandidate[] => {
    const list: RouteCandidate[] = [];
    for (const fallbackId of fallbackModelIds) {
      const fallbackModel = getModelById(fallbackId);
      if (!fallbackModel) continue;
      if (!isWiresealModelAllowedByPrincipal(options.principal, fallbackModel)) continue;
      if (!options.dryRun && effectiveZdrOnly && !fallbackModel.routes.some((r) => r.privacyPolicy === 'zdr')) continue;
      const fb = expandCandidatesForModel({
        ...expansion,
        model: fallbackModel,
        status: statusMap.get(fallbackModel.id),
        healthEntry: healthSnapshot?.models[fallbackModel.id],
        zdrOnly: effectiveZdrOnly,
        isFallbackModel: true,
        retryAtMs,
      });
      if (effectiveZdrOnly && fb.connectedZdr) {
        connectedZdr = true;
        zdrQuarantined ||= fb.skippedQuarantined;
      }
      if (!effectiveZdrOnly || fb.connectedZdr) {
        for (const provider of fb.skippedOfflineConnectedProviders) offlineProviders.add(provider);
      }
      if (retryAtMs === undefined && fb.skippedCooldown) {
        anyFallbackSkippedCooldown = true;
        for (const r of fb.skippedCooldownReasons) {
          fallbackCooldownReasons.add(r);
        }
        for (const ep of fb.exhaustedProviders) {
          if (!fallbackExhaustedProviders.some((x) => x.provider === ep.provider)) {
            fallbackExhaustedProviders.push(ep);
          }
        }
        if (fb.minCooldownSeconds !== null) {
          fallbackMinCooldownSeconds =
            fallbackMinCooldownSeconds === null
              ? fb.minCooldownSeconds
              : Math.min(fallbackMinCooldownSeconds, fb.minCooldownSeconds);
        }
      }
      let stepCandidates = fb.candidates;
      if (effectiveNeverStop) {
        // Prioritize routes on distinct upstream providers ahead of targetModel's primary pool so 402/429 hops providers immediately!
        stepCandidates = deprioritizeProviders(stepCandidates, targetProviderSet);
      }
      list.push(...stepCandidates);
    }
    return effectiveNeverStop ? deprioritizeProviders(list, targetProviderSet) : list;
  };

  let fallbackCandidates: RouteCandidate[] = [];
  if (allowModelFailover) {
    fallbackModelIds = [];
    const seenFallbackIds = new Set<string>([targetModel.id]);
    const pushFallbackId = (id: string) => {
      if (seenFallbackIds.has(id)) return;
      seenFallbackIds.add(id);
      fallbackModelIds.push(id);
    };
    if (effectiveNeverStop) {
      const peerChain = getNeverStopChainForModel(targetModel.id, {
        zdrOnly: effectiveZdrOnly,
      });
      for (const peerId of peerChain) {
        pushFallbackId(peerId);
      }
    }
    for (const candidateModel of ELITE_MODELS) {
      if (candidateModel.category === targetModel.category) {
        pushFallbackId(candidateModel.id);
      }
    }
    for (const candidateModel of ALL_MODELS) {
      if (candidateModel.category === targetModel.category) {
        pushFallbackId(candidateModel.id);
      }
    }
    for (const candidateModel of ELITE_MODELS) {
      pushFallbackId(candidateModel.id);
    }
    for (const candidateModel of ALL_MODELS) {
      if (candidateModel.isFlagship) {
        pushFallbackId(candidateModel.id);
      }
    }
    for (const candidateModel of ALL_MODELS) {
      pushFallbackId(candidateModel.id);
    }

    // First collect strictly uncooled fallback candidates so healthy providers ALWAYS run ahead of 429-cooled providers!
    fallbackCandidates = expandFallbackCandidates();
  }

  let allCandidates: RouteCandidate[] = [...primary.candidates, ...fallbackCandidates];
  let preQueueWaitMs: number | undefined;

  const anyEffectiveCooldown =
    primary.skippedCooldown || (allowModelFailover && anyFallbackSkippedCooldown);
  const combinedCooldownReasons = new Set(primary.skippedCooldownReasons);
  let combinedMinCooldownSeconds: number | null = primary.minCooldownSeconds;
  if (allowModelFailover && anyFallbackSkippedCooldown) {
    for (const reason of fallbackCooldownReasons) {
      combinedCooldownReasons.add(reason);
    }
    if (fallbackMinCooldownSeconds !== null) {
      combinedMinCooldownSeconds =
        combinedMinCooldownSeconds === null
          ? fallbackMinCooldownSeconds
          : Math.min(combinedMinCooldownSeconds, fallbackMinCooldownSeconds);
    }
  }

  if (
    !options.dryRun &&
    allCandidates.length === 0 &&
    combinedMinCooldownSeconds !== null &&
    combinedMinCooldownSeconds <= MICRO_QUEUE_MAX_RETRY_AFTER_SECONDS
  ) {
    preQueueWaitMs = computeMicroQueueWaitMs(combinedMinCooldownSeconds);
    const retryAtMs = nowMs + preQueueWaitMs;
    const retryPrimary = expandPrimary(retryAtMs).candidates;
    const retryFallbacks = allowModelFailover ? expandFallbackCandidates(retryAtMs) : [];
    allCandidates = [...retryPrimary, ...retryFallbacks];
  }

  allCandidates = applyFallbackPreference(allCandidates);

  if (allCandidates.length === 0) {
    let effectiveConnectedProviders = connectedProviders;
    if (!options.dryRun && pinnedCandidateProviders && !options.principal.isPlayground) {
      const fullCreds = await resolveAllUserProviderCredentials({
        principal: options.principal,
        env: options.env,
        nowMs,
        fetchImpl: options.fetchImpl,
        skipVaultLookup,
        // This lookup populates diagnostic metadata only.
        skipOAuthRefresh: true,
        ignoredProviders,
        onBackgroundWrite: options.onBackgroundWrite,
        runtimeResolver: options.resolveProviderCredential,
        runtimeListResolver: options.resolveUserCredentials,
      }).catch(() => null);
      if (fullCreds) {
        effectiveConnectedProviders = getConnectedProvidersList(fullCreds);
      }
    }

    if (effectiveZdrOnly && !connectedZdr) {
      throw new RouteResolutionError({
        status: 422,
        code: 'zdr_route_unavailable',
        message: `No Zero-Data-Retention (ZDR) upstream route is currently available for "${targetModel.id}".`,
        wireseal: {
          code: 'zdr_route_unavailable',
          requiredProviders: pinnedRequiredProviders,
          connectedProviders: effectiveConnectedProviders,
          suggestedModifiers: [],
        },
      });
    }
    if (primary.skippedProviderFilter && !anyEffectiveCooldown && !effectiveZdrOnly &&
        !offlineProviders.size && noMatchingCredential(pinnedRequiredProviders)) {
      throw new RouteResolutionError({
        status: 422,
        code: 'provider_routing_no_match',
        message: `No route matched the requested provider routing preferences for "${targetModel.id}".`,
        wireseal: {
          code: 'provider_routing_no_match',
          requiredProviders: pinnedRequiredProviders,
          connectedProviders: effectiveConnectedProviders,
        },
      });
    }
    if (anyEffectiveCooldown) {
      const combinedExhausted: WiresealExhaustedProviderInfo[] = [...primary.exhaustedProviders];
      for (const ep of fallbackExhaustedProviders) {
        if (!combinedExhausted.some((x) => x.provider === ep.provider)) {
          combinedExhausted.push(ep);
        }
      }
      throw buildCooldownExhaustedError(
        `"${targetModel.id}"`,
        combinedMinCooldownSeconds,
        combinedCooldownReasons,
        {
          zdrOnly: effectiveZdrOnly,
          exhaustedProviders: combinedExhausted,
          requiredProviders: pinnedRequiredProviders,
          connectedProviders: effectiveConnectedProviders,
        },
      );
    }
    if (effectiveZdrOnly ? zdrQuarantined : primary.skippedQuarantined && !primary.missingCredential) {
      throw new RouteResolutionError({
        status: 503,
        code: 'route_quarantined',
        message: `All upstream routes for "${targetModel.id}" are currently quarantined by authenticity verification. Pass X-Wireseal-Allow-Fallback: true to allow explicit fallback.`,
        retryAfterSeconds: 60,
        wireseal: {
          code: 'model_offline',
          limitType: 'model_offline',
          requiredProviders: pinnedRequiredProviders,
          connectedProviders: effectiveConnectedProviders,
          suggestedModifiers: [':never-stop', ':fallback'],
        },
      });
    }
    if (offlineProviders.size > 0) {
      const viaFallback = [...offlineProviders].some((id) => !pinnedRequiredProviders.includes(id));
      throw buildModelOfflineError(
        viaFallback ? `Routing for "${targetModel.id}" and its fallbacks` : `Model "${targetModel.id}"`,
        [...offlineProviders],
        viaFallback ? [...new Set([...pinnedRequiredProviders, ...offlineProviders])] : pinnedRequiredProviders,
        effectiveConnectedProviders,
        primary.prunedReason,
      );
    }
    const primaryHealth = healthSnapshot?.models[targetModel.id];
    const modelFullyPruned =
      primaryHealth !== undefined &&
      (primaryHealth.state === 'pruned' ||
        (primaryHealth.totalRoutes > 0 && primaryHealth.healthyRoutes === 0));
    if (primary.skippedOffline && (!primary.missingCredential || modelFullyPruned)) {
      throw buildModelOfflineError(
        `Model "${targetModel.id}"`,
        primary.skippedOfflineConnectedProviders,
        pinnedRequiredProviders,
        effectiveConnectedProviders,
        primary.prunedReason,
      );
    }
    throw buildCredentialRequiredError({
      subjectLabel: `Model "${targetModel.id}"`,
      requiredProviders: pinnedRequiredProviders,
      connectedProviders: effectiveConnectedProviders,
      offlineZeroSignupProviders: primary.skippedOfflineZeroSignupProviders,
      isAlias: false,
    });
  }

  return {
    requestedModelId: resolved!.requestedId,
    targetModel,
    isSemanticAlias: false,
    allowFallback: allowModelFailover,
    ...(effectiveNeverStop ? { neverStop: true } : {}),
    zdrOnly: effectiveZdrOnly,
    fast,
    featureFlags,
    candidates: allCandidates,
    requiredProviders: pinnedRequiredProviders,
    connectedProviders,
    ...(preQueueWaitMs !== undefined ? { preQueueWaitMs } : {}),
    ...(acquiredLease ? { quotaLease: acquiredLease } : {}),
  };
  } catch (err) {
    releaseAcquiredLeaseOnAbort();
    if (err instanceof RouteResolutionError && !err.rateLimit && acquiredLease?.rateLimit) {
      err.rateLimit = acquiredLease.rateLimit;
    }
    throw err;
  }
}

/**
 * Executes an inference request across planned OmniRoute candidates:
 * - Proactive Rate-Limit Steering: on successful responses where `remainingRequests === 0` or
 *   `remainingTokens < 256`, records non-blocking DO cooldown (`reason: 'proactive_ratelimit_exhausted'`, `5..90s`).
 * - Smart Micro-Queue (`<=4s`): when all candidate keys had cooldown `<=4s` or the last-resort
 *   attempt hits `429` with `retryAfterSeconds <= 4`, performs at most 1 bounded wait (`<=4000ms`)
 *   and retries cleanly, exposing `queuedMs` for `X-Wireseal-Queued-Ms`.
 * - On upstream `429` / `502` / `503`:
 *   1. Records short-TTL `(provider, keyLabel)` cooldown (30s–90s) in the user's sharded DO!
 *   2. For semantic aliases & combos, automatically rotates across user keys, providers, and ranked models.
 *   3. For pinned models, strictly enforces Zero-Silent-Swap: fails over across keys/providers serving
 *      the EXACT same canonical model, or sibling models ONLY when `X-Wireseal-Allow-Fallback: true` / `:fallback`.
 */
export async function executeRoutedInference(options: {
  readonly plan: RoutePlan;
  readonly request: NormalizedChatRequest;
  readonly env: GatewayBindings;
  readonly fetchImpl: typeof globalThis.fetch;
  readonly nowMs: number;
  readonly now?: () => number;
  readonly userId?: string;
  readonly sessionKey?: string;
  readonly ttfbTimeoutMs?: number;
  readonly signal?: AbortSignal;
  readonly sleepImpl?: SleepFn;
  readonly onBackgroundWrite?: (promise: Promise<unknown>) => void;
}): Promise<RoutedExecutionResult> {
  const {
    plan,
    request,
    env,
    fetchImpl,
    nowMs,
    now,
    userId,
    sessionKey,
    ttfbTimeoutMs,
    signal,
    onBackgroundWrite,
  } = options;
  const sleep = options.sleepImpl ?? ((ms: number) => waitForRetry(ms, signal));
  let lastError: UpstreamHttpError | null = null;
  let lastFailoverReason: string | undefined;
  let queuedMs = 0;
  let hasQueued = false;
  let failoverCount = 0;
  const getCurrentNowMs = (): number =>
    now ? Math.max(now(), nowMs + queuedMs) : nowMs + queuedMs;
  const attemptedProviders: string[] = [];
  const attemptedErrors: Array<{
    readonly provider: UpstreamProviderId;
    readonly keyLabel: string;
    readonly modelId: string;
    readonly status: number;
    readonly retryAfterSeconds: number | null;
    readonly message: string;
    readonly observedAtMs: number;
    readonly maintenanceReason?: string;
  }> = [];

  if (signal?.aborted) {
    throw new ClientAbortedError();
  }

  const flags = plan.featureFlags ?? await loadGatewayFlags(env, userId ?? 'anonymous');
  // Check again at the dispatch boundary, including the speculative second hop.
  let candidates = plan.candidates.filter((candidate) =>
    !flags.killedProviders.has(candidate.route.provider) &&
    (!plan.zdrOnly || candidate.route.privacyPolicy === 'zdr') &&
    (plan.isSemanticAlias || plan.allowFallback ||
      (!candidate.isFallbackModel && candidate.model.id === plan.targetModel.id)));
  if (plan.zdrOnly && !candidates.length) {
    throw new RouteResolutionError({
      status: 422,
      code: 'zdr_route_unavailable',
      message: 'No eligible Zero-Data-Retention route is available.',
    });
  }
  const executionStartedAtMs = getCurrentNowMs();
  const isExplicitReasoningRequest =
    Boolean(request.reasoning_effort) ||
    plan.targetModel.category === 'reasoning' ||
    plan.routeTier === 'frontier';
  const useInteractiveDeadline =
    ttfbTimeoutMs === undefined &&
    !isExplicitReasoningRequest &&
    (Boolean(plan.neverStop) || (plan.isSemanticAlias && candidates.length > 1));
  const deadlineAtMs = useInteractiveDeadline
    ? executionStartedAtMs + INTERACTIVE_FAILOVER_DEADLINE_MS
    : undefined;

  // Only queued dispatches need another read. Other requests may have extended
  // an individual provider/key cooldown since the planner took its snapshot.
  if (typeof plan.preQueueWaitMs === 'number' && plan.preQueueWaitMs > 0) {
    const rawWaitMs = Math.min(MAX_MICRO_QUEUE_MS, Math.max(100, Math.round(plan.preQueueWaitMs)));
    const waitMs =
      deadlineAtMs !== undefined
        ? Math.min(rawWaitMs, Math.max(0, deadlineAtMs - getCurrentNowMs() - MIN_INTERACTIVE_HOP_TIMEOUT_MS))
        : rawWaitMs;
    if (waitMs > 0) {
      await sleep(waitMs);
      if (signal?.aborted) {
        throw new ClientAbortedError();
      }
      queuedMs += waitMs;
      hasQueued = true;
    }
    const retryAtMs = now?.() ?? nowMs + queuedMs;
    const active = userId
      ? await getActiveProviderCooldowns(env, { userId, nowMs: retryAtMs })
      : [];
    if (signal?.aborted) throw new ClientAbortedError();
    const byKey = new Map(active.map((cd) => [cooldownKey(cd.provider, cd.keyLabel), cd]));
    const reasons = new Set<string>();
    let remaining = Infinity;
    candidates = candidates.filter((candidate) => {
      const cd = byKey.get(cooldownKey(candidate.route.provider, candidate.keyLabel))
        ?? candidate.queuedCooldown;
      if (!cd || cd.cooldownUntilMs <= retryAtMs || !cooldownAppliesToModel(cd, candidate.model)) {
        return true;
      }
      reasons.add(cd.reason);
      remaining = Math.min(remaining, Math.ceil((cd.cooldownUntilMs - retryAtMs) / 1000));
      return false;
    });
    if (!candidates.length) {
      throw buildCooldownExhaustedError(plan.requestedModelId, remaining, reasons, plan);
    }
  }

  const MAX_FAILOVER_ATTEMPTS = 8;
  const failedProviderKeys = new Set<string>();
  const slowOrThrottledPoolKeys = new Set<string>();
  let upstreamAttempts = 0;

  const fast = plan.fast ?? parseModelSlugModifiers(plan.requestedModelId).modifiers.fast;
  const shouldHedge = fast && flags.hedgingEnabled && candidates.length > 1;
  let triggeredDelayMs: number | undefined;
  let pendingHedge: Promise<HedgeOutcome> | undefined;

  const hasNext = (i: number, excludedKey?: string) => {
    if (upstreamAttempts >= MAX_FAILOVER_ATTEMPTS) return false;
    for (let j = i + 1; j < candidates.length; j++) {
      const next = candidates[j]!;
      const key = cooldownKey(next.route.provider, next.keyLabel);
      if (key !== excludedKey && !failedProviderKeys.has(key)) return true;
    }
    return false;
  };

  const dispatch = async (index: number, signal?: AbortSignal): Promise<HopResponse> => {
    const candidate = candidates[index]!;
    upstreamAttempts++;
    if (!attemptedProviders.includes(candidate.route.provider)) {
      attemptedProviders.push(candidate.route.provider);
    }
    const remainingDeadlineMs = deadlineAtMs !== undefined ? deadlineAtMs - getCurrentNowMs() : undefined;
    const hasNextEligibleCandidate = hasNext(index);
    const slowTtfbMs =
      candidate.model.id === 'nvidia/nemotron-3.5-super-vl:free'
        ? 45_000
        : candidate.model.id === 'nvidia/nemotron-3.5-lightning:free' ||
            candidate.model.id === 'reflection/beam-contributor'
          ? 40_000
          : undefined;
    const isHeavyGemini =
      candidate.model.category === 'reasoning' ||
      Boolean(request.reasoning_effort) ||
      candidate.model.id === 'google/gemini-4-hydrogen';
    const baseCandidateTtfbTimeoutMs =
      ttfbTimeoutMs ??
      (hasNextEligibleCandidate
        ? plan.routeTier === 'trivial' ||
          (candidate.model.category === 'fast' && !request.reasoning_effort)
          ? FAILOVER_FAST_HOP_TTFB_TIMEOUT_MS
          : FAILOVER_STANDARD_HOP_TTFB_TIMEOUT_MS
        : candidate.route.provider === 'google-ai-studio'
          ? isHeavyGemini
            ? REASONING_GEMINI_TTFB_TIMEOUT_MS
            : DEFAULT_GEMINI_TTFB_TIMEOUT_MS
          : slowTtfbMs !== undefined
            ? slowTtfbMs
            : candidate.model.category === 'reasoning' || Boolean(request.reasoning_effort)
              ? REASONING_UPSTREAM_TTFB_TIMEOUT_MS
              : DEFAULT_UPSTREAM_TTFB_TIMEOUT_MS);
    const candidateTtfbTimeoutMs =
      remainingDeadlineMs !== undefined
        ? Math.max(MIN_INTERACTIVE_HOP_TIMEOUT_MS, Math.min(baseCandidateTtfbTimeoutMs, remainingDeadlineMs))
        : baseCandidateTtfbTimeoutMs;
    const hopStartedAtMs = getCurrentNowMs();
    const upstream = await dispatchToUpstream({
      route: candidate.route,
      servedModelId: candidate.model.id,
      maxOutputTokens: candidate.model.maxOutputTokens,
      request: {
        ...request,
        zdrRequired: plan.zdrOnly,
        model: candidate.route.upstreamModelId,
      },
      env,
      apiKey: candidate.apiKey,
      ...(userId ? { userId } : {}),
      ...(signal ? { signal } : {}),
      ttfbTimeoutMs: candidateTtfbTimeoutMs,
      ...(deadlineAtMs !== undefined ? { deadlineAtMs } : {}),
      fetchImpl,
      nowMs: hopStartedAtMs,
      now: getCurrentNowMs,
    });
    return { upstream, hopStartedAtMs };
  };

  for (let i = 0; i < candidates.length; i++) {
    if (signal?.aborted) {
      throw new ClientAbortedError();
    }
    let candidate = candidates[i]!;
    let providerKeyId = `${candidate.route.provider}:${candidate.keyLabel}`;

    // Prefer independent healthy quota pools before revisiting another model on a slow/429'd account,
    // except on explicit inline ordered chains (model1,model2,model3) which honor user sequence.
    if (
      !pendingHedge &&
      !isInlineModelChain(plan.requestedModelId) &&
      slowOrThrottledPoolKeys.has(providerKeyId) &&
      !failedProviderKeys.has(providerKeyId)
    ) {
      const healthyIdx = candidates.findIndex(
        (other, idx) =>
          idx > i &&
          !failedProviderKeys.has(`${other.route.provider}:${other.keyLabel}`) &&
          !slowOrThrottledPoolKeys.has(`${other.route.provider}:${other.keyLabel}`),
      );
      if (healthyIdx !== -1) {
        const promoted = candidates[healthyIdx]!;
        candidates.splice(healthyIdx, 1);
        candidates.splice(i, 0, promoted);
        candidate = promoted;
        providerKeyId = `${candidate.route.provider}:${candidate.keyLabel}`;
      }
    }

    // Skip candidates sharing a (provider, keyLabel) already proven exhausted/cooldown-failed in this request
    if (!pendingHedge && failedProviderKeys.has(providerKeyId)) {
      continue;
    }

    if (upstreamAttempts >= MAX_FAILOVER_ATTEMPTS) break;
    if (
      !pendingHedge &&
      deadlineAtMs !== undefined &&
      attemptedErrors.length > 0 &&
      deadlineAtMs - getCurrentNowMs() <= MIN_INTERACTIVE_HOP_TIMEOUT_MS
    ) {
      break;
    }

    try {
      let response: HopResponse;
      if (shouldHedge && upstreamAttempts === 0) {
        const delay = hedgeDelayMs(candidate);
        const { first, hedged, pending } = await raceFirstByte(dispatch, delay, signal);
        if (hedged) triggeredDelayMs = delay;
        pendingHedge = pending;
        // Consume settled hops in completion order. If #2 failed first, the
        // next iteration must account for #1 without dispatching it twice.
        if (first.index === 1) {
          candidates[0] = candidates[1]!;
          candidates[1] = candidate;
          candidate = candidates[0];
          providerKeyId = cooldownKey(candidate.route.provider, candidate.keyLabel);
        }
        if ('error' in first) throw first.error;
        response = first.response;
      } else if (pendingHedge) {
        const other = await pendingHedge;
        pendingHedge = undefined;
        if ('error' in other) throw other.error;
        response = other.response;
      } else {
        response = await dispatch(i, signal);
      }
      const { upstream, hopStartedAtMs } = response;
      const responseObservedAtMs =
        upstream.rateLimitObservedAtMs ??
        upstream.rateLimitHints?.observedAtMs ??
        getCurrentNowMs();

      // V3.2 Proactive Rate-Limit Header Steering: cool down exhausted key BEFORE next request hits 429!
      if (userId && upstream.rateLimitHints?.shouldProactivelyCooldown) {
        const proactivePromise = setProviderCooldown(env, {
          userId,
          provider: candidate.route.provider,
          keyLabel: candidate.keyLabel,
          durationSeconds: upstream.rateLimitHints.proactiveCooldownSeconds ?? 30,
          reason: 'proactive_ratelimit_exhausted',
          nowMs: responseObservedAtMs,
        }).catch(() => {
          // Non-fatal proactive DO cooldown write error
        });
        if (onBackgroundWrite) {
          onBackgroundWrite(proactivePromise);
        } else {
          void proactivePromise;
        }
      }

      // V5.0 Session-Sticky Provider Affinity: remember healthy provider for 10 minutes per session
      if (sessionKey && (upstream.stream || !upstream.silentSwapDetected)) {
        recordSessionStickyProvider(sessionKey, candidate.route.provider, responseObservedAtMs);
      }

      if (!upstream.stream && upstream.silentSwapDetected) {
        const swapTelemetry = recordLiveTelemetryFailure(env, {
          quotaSource: candidate.quotaSource,
          provider: candidate.route.provider,
          modelId: candidate.model.id,
          status: 502,
          silentSwap: true,
          errorCode: 'silent_swap',
          errorMessage: `Requested ${upstream.upstreamModelRequested}, returned ${upstream.upstreamModelReturned ?? 'unknown'}`,
          nowMs: responseObservedAtMs,
        });
        if (swapTelemetry) {
          const safeSwap = swapTelemetry.catch(() => {});
          if (onBackgroundWrite) {
            onBackgroundWrite(safeSwap);
          } else {
            void safeSwap;
          }
        }
      }

      return {
        requestedModelId: plan.requestedModelId,
        servedModelId: candidate.model.id,
        candidate,
        upstream,
        failoverCount,
        ...(failoverCount > 0 && lastFailoverReason ? { failoverReason: lastFailoverReason } : {}),
        attemptedProviders,
        ...(plan.routeTier ? { routeTier: plan.routeTier } : {}),
        ...(plan.routeReason ? { routeReason: plan.routeReason } : {}),
        ...(plan.comboSlug ? { comboSlug: plan.comboSlug } : {}),
        ...(plan.neverStop ? { neverStop: true } : {}),
        queuedMs,
        ...(triggeredDelayMs !== undefined ? { hedgeDelayMs: triggeredDelayMs } : {}),
        attemptStartedAtMs: upstream.attemptStartedAtMs ?? hopStartedAtMs,
        ...(deadlineAtMs !== undefined ? { deadlineAtMs } : {}),
      };
    } catch (err) {
      if (!(err instanceof UpstreamHttpError)) {
        throw err;
      }
      lastError = clientUpstreamError(err, request.redactActive === true);

      const structuralPaidFlip = classifyStructuralPaidFlipError(
        err.status,
        err.message,
        err.code,
      );
      if (
        structuralPaidFlip ||
        err.status === 402 ||
        err.status === 404 ||
        err.status === 410 ||
        err.status === 429 ||
        err.status >= 500
      ) {
        const failTelemetry = recordLiveTelemetryFailure(env, {
          quotaSource: candidate.quotaSource,
          provider: candidate.route.provider,
          modelId: candidate.model.id,
          status: err.status,
          paidFlip: structuralPaidFlip,
          errorCode: structuralPaidFlip
            ? 'paid_flip'
            : err.status === 404 || err.status === 410
              ? `upstream_${err.status}`
              : err.code,
          errorMessage: err.message,
          nowMs: nowMs + queuedMs,
        });
        if (failTelemetry) {
          const safeFail = failTelemetry.catch(() => {});
          if (onBackgroundWrite) {
            onBackgroundWrite(safeFail);
          } else {
            void safeFail;
          }
        }
      }

      // Passive real-time maintenance / gone outage circuit breaker (shared KV + 30s RAM cache)
      const maintenanceReason = isExplicitMaintenanceUpstreamError(
        err.status,
        err.message,
        err.code,
      );
      if (maintenanceReason) {
        const outagePromise = recordProviderMaintenanceOutage(
          env,
          candidate.route.provider,
          maintenanceReason,
          getCurrentNowMs(),
        ).catch(() => {
          // Non-fatal KV outage write error
        });
        if (onBackgroundWrite) {
          onBackgroundWrite(outagePromise);
        } else {
          void outagePromise;
        }
      }

      // Determine whether another eligible (non-failed) candidate exists to fail over to immediately.
      // HTTP 401/402/403 (and explicit provider maintenance/410) are provider/key-wide -> skip ALL remaining candidates sharing (provider, keyLabel).
      // HTTP 400/404/413/422/408/429/5xx may be model- or provider-specific -> skip only this failing candidate
      // so other compatible models/providers can still succeed cleanly up to MAX_FAILOVER_ATTEMPTS!
      const isGlobalFailoverStatus =
        RETRYABLE_UPSTREAM_STATUSES.has(err.status) || Boolean(maintenanceReason);
      const isRouteLevel4xxFailover = ROUTE_FAILOVER_4XX_STATUSES.has(err.status);
      const willExhaustProviderKey =
        err.status === 402 ||
        err.status === 401 ||
        err.status === 403 ||
        Boolean(maintenanceReason);
      const canFailoverToNext = Boolean(pendingHedge) ||
        ((isGlobalFailoverStatus || isRouteLevel4xxFailover) &&
          hasNext(i, willExhaustProviderKey ? providerKeyId : undefined));

      // V3.2 Smart Micro-Queue (<=4s): when pinned/last-resort hits 429 with retryAfter <= 4s and no
      // other uncooled candidate exists, perform at most 1 bounded wait within remaining deadline &
      // attempt budget (never refunding upstreamAttempts so retries cannot stack past MAX_FAILOVER_ATTEMPTS).
      if (
        err.status === 429 &&
        // A reactive schema downgrade already retried this candidate. Do not restart negotiation.
        !err.schemaRetrySpent &&
        !canFailoverToNext &&
        !hasQueued &&
        upstreamAttempts < MAX_FAILOVER_ATTEMPTS &&
        err.retryAfterSeconds !== null &&
        Number.isFinite(err.retryAfterSeconds) &&
        err.retryAfterSeconds >= 0 &&
        err.retryAfterSeconds <= MICRO_QUEUE_MAX_RETRY_AFTER_SECONDS
      ) {
        const waitMs = computeMicroQueueWaitMs(err.retryAfterSeconds);
        const remainingBeforeQueueMs =
          deadlineAtMs !== undefined ? deadlineAtMs - getCurrentNowMs() : Infinity;
        if (remainingBeforeQueueMs > waitMs + MIN_INTERACTIVE_HOP_TIMEOUT_MS) {
          await sleep(waitMs);
          hasQueued = true;
          queuedMs += waitMs;
          i--; // Retry same candidate in place without incrementing failoverCount or refunding upstreamAttempts
          continue;
        }
      }

      if (willExhaustProviderKey) {
        failedProviderKeys.add(providerKeyId);
      } else if (
        err.status === 429 ||
        err.status === 504 ||
        err.status >= 500 ||
        err.code === 'upstream_ttfb_timeout' ||
        err.code === 'upstream_body_timeout'
      ) {
        slowOrThrottledPoolKeys.add(providerKeyId);
      }

      const errorObservedAtMs =
        err.observedAtMs ?? err.rateLimitHints?.observedAtMs ?? getCurrentNowMs();

      attemptedErrors.push({
        provider: candidate.route.provider,
        keyLabel: candidate.keyLabel,
        modelId: candidate.model.id,
        status: err.status,
        retryAfterSeconds: err.retryAfterSeconds,
        message: lastError.message,
        observedAtMs: errorObservedAtMs,
        ...(maintenanceReason ? { maintenanceReason } : {}),
      });

      const failoverReason = classifyFailoverReason(err);

      // Record DO cooldown ONLY on global availability/rate-limit/balance errors (402/408/429/5xx) —
      // NEVER write a global key-wide DO cooldown on model/request-specific 400/401/403/404/413/422!
      if (isGlobalFailoverStatus && userId) {
        const cooldownDurationSeconds =
          err.status === 402
            ? BALANCE_EXHAUSTED_COOLDOWN_SECONDS
            : (err.retryAfterSeconds ?? undefined);
        const cooldownReason =
          err.status === 402
            ? BALANCE_EXHAUSTED_COOLDOWN_REASON
            : err.code === 'upstream_ttfb_timeout' ||
                err.code === 'upstream_body_timeout' ||
                err.status === 504
              ? 'upstream_timeout'
              : `upstream_${err.status}`;
        const upstreamRateLimit =
          err.status === 429
            ? toUpstream429RateLimitSnapshot(
                candidate.route.provider,
                err.rateLimitHints,
                err.retryAfterSeconds,
                errorObservedAtMs,
              )
            : null;
        const cooldownPromise = setProviderCooldown(env, {
          userId,
          provider: candidate.route.provider,
          keyLabel: candidate.keyLabel,
          durationSeconds: cooldownDurationSeconds,
          reason: cooldownReason,
          ...(upstreamRateLimit ? { upstreamRateLimit } : {}),
          nowMs: errorObservedAtMs,
        }).catch(() => {
          // Non-fatal DO cooldown write error
        });
        if (onBackgroundWrite) {
          onBackgroundWrite(cooldownPromise);
        } else {
          void cooldownPromise;
        }
      }

      if (!canFailoverToNext) {
        // Preserve the single-candidate status and compatibility hints.
        if (attemptedErrors.length === 1 && isRouteLevel4xxFailover) {
          throw lastError;
        }
        break;
      }

      lastFailoverReason = failoverReason;
      failoverCount++;
    }
  }

  if (attemptedErrors.length > 0) {
    const exhaustedProviders: WiresealExhaustedProviderInfo[] = attemptedErrors.map((entry) => {
      const isBalance = entry.status === 402;
      const isRateLimit = entry.status === 429;
      const isTimeout =
        entry.status === 408 ||
        entry.status === 504 ||
        /ttfb timeout|body read timeout|upstream_timeout/i.test(entry.message);
      const kind = isBalance
        ? 'quota_exhausted'
        : isRateLimit
          ? 'rate_limited'
          : isTimeout
            ? 'timeout'
            : 'upstream_error';
      if (isTimeout || (!isBalance && !isRateLimit)) {
        return {
          provider: entry.provider,
          reason: entry.message.slice(0, 160),
          retryAfterSeconds: 0,
          cooldownUntilMs: entry.observedAtMs,
          status: entry.status,
          kind,
        };
      }
      // Align reported cooldown window & expiry anchor with QuotaCoordinatorDO's exact setCooldown()
      // so UI cooldown badges never show raw multi-hour Retry-After headers or premature expiry.
      const cooldownReason = isBalance ? BALANCE_EXHAUSTED_COOLDOWN_REASON : 'upstream_429';
      const retryAfterSec = clampCooldownSeconds(
        entry.retryAfterSeconds !== null && Number.isFinite(entry.retryAfterSeconds)
          ? entry.retryAfterSeconds
          : undefined,
        cooldownReason,
      );
      return {
        provider: entry.provider,
        reason: entry.message.slice(0, 160),
        retryAfterSeconds: retryAfterSec,
        cooldownUntilMs: entry.observedAtMs + retryAfterSec * 1000,
        status: entry.status,
        kind,
      };
    });

    const buildWiresealCtx = (status: number, message: string): WiresealErrorContext => ({
      code:
        status === 402
          ? 'upstream_balance_exhausted'
          : status === 429
            ? 'upstream_rate_limited'
            : 'model_offline',
      limitType:
        status === 402
          ? 'balance_exhausted'
          : status === 429
            ? /\bdaily\b|\brpd\b|per day/i.test(message)
              ? 'rpd'
              : 'rpm'
            : 'model_offline',
      ...(plan.requiredProviders ? { requiredProviders: plan.requiredProviders } : {}),
      ...(plan.connectedProviders ? { connectedProviders: plan.connectedProviders } : {}),
      exhaustedProviders,
      suggestedModifiers: [':never-stop'],
    });

    if (attemptedErrors.length > 1) {
      const allBalanceExhausted = attemptedErrors.every((entry) => entry.status === 402);
      const anyRateLimited = attemptedErrors.some((entry) => entry.status === 429);
      const retryAfterCandidates = attemptedErrors
        .map((entry) => entry.retryAfterSeconds)
        .filter((sec): sec is number => sec !== null && Number.isFinite(sec) && sec > 0);
      const retryAfterSeconds =
        retryAfterCandidates.length > 0 ? Math.min(...retryAfterCandidates) : 30;
      const providersSummary = attemptedErrors
        .map((entry) =>
          entry.maintenanceReason
            ? `${entry.provider} (${entry.status}: ${entry.maintenanceReason})`
            : `${entry.provider} (${entry.status})`,
        )
        .join(', ');

      if (allBalanceExhausted) {
        const msg = `All connected provider routes for "${plan.targetModel.id}" returned balance exhaustion (${providersSummary}). Retry after ${retryAfterSeconds}s or top up balance.`;
        throw new UpstreamHttpError({
          status: 402,
          compatFallbacks: lastError?.compatFallbacks,
          code: 'all_provider_routes_balance_exhausted',
          provider: lastError?.provider ?? candidates[0]!.route.provider,
          retryAfterSeconds,
          message: msg,
          wireseal: buildWiresealCtx(402, msg),
        });
      }

      const finalStatus = anyRateLimited ? 429 : (lastError?.status ?? 503);
      const msg = `All connected provider routes for "${plan.targetModel.id}" are currently busy (${providersSummary}). Retry after ${retryAfterSeconds}s.`;
      throw new UpstreamHttpError({
        status: finalStatus,
        compatFallbacks: lastError?.compatFallbacks,
        code: anyRateLimited ? 'all_provider_routes_rate_limited' : 'all_provider_routes_unavailable',
        provider: lastError?.provider ?? candidates[0]!.route.provider,
        retryAfterSeconds,
        message: msg,
        wireseal: buildWiresealCtx(finalStatus, msg),
      });
    }

    if (lastError && (lastError.status === 402 || lastError.status === 429 || lastError.status >= 500)) {
      throw new UpstreamHttpError({
        status: lastError.status,
        compatFallbacks: lastError.compatFallbacks,
        code: lastError.code,
        provider: lastError.provider,
        retryAfterSeconds: lastError.retryAfterSeconds,
        message: lastError.message,
        wireseal: buildWiresealCtx(lastError.status, lastError.message),
      });
    }
  }

  throw (
    lastError ??
    new RouteResolutionError({
      status: 503,
      code: 'all_routes_exhausted',
      message: `All candidate routes for "${plan.requestedModelId}" failed.`,
      retryAfterSeconds: 30,
      wireseal: {
        code: 'model_offline',
        limitType: 'model_offline',
        ...(plan.requiredProviders ? { requiredProviders: plan.requiredProviders } : {}),
        ...(plan.connectedProviders ? { connectedProviders: plan.connectedProviders } : {}),
        suggestedModifiers: [':never-stop'],
      },
    })
  );
}

const STRUCTURAL_PAID_FLIP_PATTERNS: readonly RegExp[] = [
  /\bfree\s+tier\s+(?:has\s+|was\s+|is\s+)?(?:ended|expired|discontinued|disabled|removed|retired|no\s+longer\s+available)\b/i,
  /\bfree\s+plan\s+(?:has\s+|was\s+|is\s+)?(?:ended|expired|discontinued|disabled|removed|retired|no\s+longer\s+available)\b/i,
  /\bpaid[- ]only\b/i,
  /\bcredit[\s_-]?card[\s_-]?required\b/i,
  /\bupgrade\s+(?:your\s+)?(?:plan|tier|account|subscription)\b/i,
  /\bbilling[\s_-]?required\b/i,
  /\bno\s+longer\s+free\b/i,
  /\brequires?\s+(?:a\s+)?paid\s+(?:plan|tier|subscription|account)\b/i,
];

const PERSONAL_EXHAUSTION_PATTERNS: readonly RegExp[] = [
  /\binsufficient[\s_-]?(?:credits|balance|funds|quota)\b/i,
  /\brate[\s_-]?limit/i,
  /\bquota[\s_-]?exceeded\b/i,
  /\btoo\s+many\s+requests\b/i,
];

/**
 * Classifies provider-wide structural paid-flip error envelopes on HTTP 400/402/403
 * (e.g., "free tier ended", "paid only", "credit card required", "upgrade plan", "billing required").
 * Strictly excludes per-user account exhaustion (429 / personal insufficient balance) so one user's
 * exhausted account never poisons other users globally.
 */
export function classifyStructuralPaidFlipError(
  status: number,
  message?: string | null,
  code?: string | null,
): boolean {
  if (status !== 400 && status !== 402 && status !== 403) return false;
  const combined = `${code ?? ''} ${message ?? ''}`.trim();
  if (!combined) return false;
  const matchesStructural = STRUCTURAL_PAID_FLIP_PATTERNS.some((re) => re.test(combined));
  if (!matchesStructural) return false;
  if (status === 402 && PERSONAL_EXHAUSTION_PATTERNS.some((re) => re.test(combined))) {
    return /\bfree\s+(?:tier|plan)\s+(?:has\s+|was\s+|is\s+)?(?:ended|expired|discontinued|disabled|removed|retired|no\s+longer\s+available)|\bpaid[- ]only|\bcredit[\s_-]?card[\s_-]?required|\bno\s+longer\s+free/i.test(
      combined,
    );
  }
  return true;
}
