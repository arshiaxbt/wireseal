// SPDX-License-Identifier: Apache-2.0
// Mirrored in the SDK and AI provider so both distributions remain standalone.
export type WiresealExhaustedProviderKind =
  'rate_limited' | 'quota_exhausted' | 'timeout' | 'upstream_error';

export interface WiresealExhaustedProviderInfo {
  readonly provider: string;
  readonly reason: string;
  readonly retryAfterSeconds: number;
  readonly cooldownUntilMs: number;
  /** Older gateways may omit status and kind. */
  readonly status?: number;
  readonly kind?: WiresealExhaustedProviderKind;
}

export interface WiresealErrorContext {
  /** Gateway routing code, independent of the outer API error code. */
  readonly code: string;
  readonly limitType?: string;
  readonly requiredProviders?: readonly string[];
  readonly connectedProviders?: readonly string[];
  readonly exhaustedProviders?: readonly WiresealExhaustedProviderInfo[];
  readonly supportsOAuth?: boolean;
  readonly suggestedModifiers?: readonly string[];
}

function record(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : undefined;
}

function isExhaustedProvider(value: unknown): value is WiresealExhaustedProviderInfo {
  const item = record(value);
  if (!item) return false;
  const { provider, reason, retryAfterSeconds, cooldownUntilMs, status, kind } = item;
  return (
    typeof provider === 'string' &&
    provider.trim() !== '' &&
    typeof reason === 'string' &&
    typeof retryAfterSeconds === 'number' &&
    Number.isFinite(retryAfterSeconds) &&
    retryAfterSeconds >= 0 &&
    typeof cooldownUntilMs === 'number' &&
    Number.isSafeInteger(cooldownUntilMs) &&
    cooldownUntilMs >= 0 &&
    (status === undefined ||
      (typeof status === 'number' && Number.isInteger(status) && status >= 100 && status <= 599)) &&
    (kind === undefined ||
      kind === 'rate_limited' ||
      kind === 'quota_exhausted' ||
      kind === 'timeout' ||
      kind === 'upstream_error')
  );
}

/** Read the inner error from HTTP, SSE, or Responses API failure envelopes. */
export function errorRecord(body: unknown): Record<string, unknown> | undefined {
  const root = record(body);
  return record(root?.error) ?? record(record(root?.response)?.error) ?? root;
}

/** Extract typed routing details from a caught error or its decoded response body. */
export function parseWiresealErrorContext(body: unknown): WiresealErrorContext | undefined {
  const ctx = record(errorRecord(body)?.wireseal ?? record(body)?.wireseal);
  if (!ctx || typeof ctx.code !== 'string' || !ctx.code.trim()) return undefined;
  const context: WiresealErrorContext = {
    code: ctx.code.trim(),
    ...(typeof ctx.limitType === 'string' && { limitType: ctx.limitType }),
    ...(typeof ctx.supportsOAuth === 'boolean' && { supportsOAuth: ctx.supportsOAuth }),
    ...(Array.isArray(ctx.exhaustedProviders) && {
      exhaustedProviders: ctx.exhaustedProviders.filter(isExhaustedProvider),
    }),
  };
  const lists: Partial<
    Record<'requiredProviders' | 'connectedProviders' | 'suggestedModifiers', string[]>
  > = {};
  for (const key of ['requiredProviders', 'connectedProviders', 'suggestedModifiers'] as const) {
    const values = ctx[key];
    if (Array.isArray(values))
      lists[key] = values.filter((v): v is string => typeof v === 'string');
  }
  return { ...context, ...lists };
}

/** Prefer explicit status values, then a specific code over a broad error type. */
export function streamErrorStatus(error: Record<string, unknown> | undefined): number {
  for (const status of [error?.status, error?.status_code, error?.code]) {
    if (typeof status === 'number' && Number.isInteger(status) && status >= 400 && status <= 599) {
      return status;
    }
  }
  for (const field of [error?.code, error?.type]) {
    switch (typeof field === 'string' ? field.trim() : field) {
      case 'permission_error':
      case 'security_policy_error':
      case 'upstream_forged_tool_call_blocked':
        return 403;
      case 'rate_limit_error':
      case 'rate_limit_exceeded':
      case 'upstream_429':
        return 429;
      case 'authentication_error':
      case 'invalid_api_key':
        return 401;
      case 'invalid_request_error':
        return 400;
      case 'zdr_route_unavailable':
        return 422;
    }
  }
  return 502;
}

export function parseRetryAfter(value: string | null | undefined): number | null {
  const trimmed = value?.trim();
  if (!trimmed) return null;
  if (/^\d+(\.\d+)?$/.test(trimmed)) {
    const seconds = Number(trimmed);
    return Number.isFinite(seconds) ? seconds : null;
  }
  // Date.parse also accepts malformed delays such as "-1" as calendar dates.
  if (!/[a-z]{3}/i.test(trimmed)) return null;
  // RFC 9110 asctime dates omit the zone but always denote GMT.
  const asctime = /^(Mon|Tue|Wed|Thu|Fri|Sat|Sun) ([A-Za-z]{3}) ( [1-9]|\d{2}) (\d{2}:\d{2}:\d{2}) (\d{4})$/.exec(trimmed);
  const dateMs = Date.parse(asctime
    ? `${asctime[1]}, ${asctime[3]!.replace(' ', '0')} ${asctime[2]} ${asctime[5]} ${asctime[4]} GMT`
    : trimmed);
  return Number.isFinite(dateMs) ? Math.max(0, Math.ceil((dateMs - Date.now()) / 1000)) : null;
}

export interface WiresealModelRoute {
  readonly provider: string;
  /** Route health is independent of model-level availability and user access. */
  readonly live_available?: boolean;
  readonly zero_kyc?: boolean;
  readonly requires_user_credential?: boolean;
  readonly credential_mode?: 'zero-signup' | 'oauth-or-byok' | 'byok';
  readonly privacy_policy?: string;
  readonly compliance_gate?: string | null;
  readonly priority?: number;
}

export interface ModelsListParams {
  readonly modality?: string;
  readonly tab?: string;
  readonly include_media?: boolean;
  readonly include_offline?: boolean;
  readonly connected_only?: boolean;
  readonly headers?: Record<string, string>;
  readonly signal?: AbortSignal;
}

export interface WiresealModelEntry {
  readonly id: string;
  readonly object: string;
  readonly created?: number;
  readonly owned_by?: string;
  readonly name?: string;
  readonly liveAvailable?: boolean;
  readonly live_available?: boolean;
  readonly x_live_available?: boolean;
  readonly x_accessible?: boolean;
  readonly routes?: readonly WiresealModelRoute[];
  readonly [key: string]: unknown;
}

export interface ModelsListResponse {
  readonly object: string;
  readonly data: readonly WiresealModelEntry[];
  readonly catalog_filter?: 'usable_only' | 'all';
  readonly total_live_models?: number;
  readonly authenticated_user?: string;
  readonly connected_providers?: readonly string[];
  readonly providers?: Record<string, unknown>;
  readonly [key: string]: unknown;
}

export function modelsPath(params?: ModelsListParams): string {
  const search = new URLSearchParams();
  if (params?.modality) search.set('modality', params.modality);
  if (params?.tab) search.set('tab_group', params.tab);
  for (const key of ['include_media', 'include_offline', 'connected_only'] as const) {
    if (params?.[key] !== undefined) search.set(key, String(params[key]));
  }
  const qs = search.toString();
  return qs ? `/models?${qs}` : '/models';
}
