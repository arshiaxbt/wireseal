// SPDX-License-Identifier: AGPL-3.0-only
import {
  boolean,
  doublePrecision,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

/**
 * Better Auth Core Tables (Cloud Neon Serverless Postgres)
 * Configured for Zero-KYC login: GitHub OAuth + Resend Email Magic Link.
 */
export const user = pgTable('user', {
  id: text('id').primaryKey(),
  name: text('name').notNull(),
  email: text('email').notNull().unique(),
  emailVerified: boolean('email_verified').notNull().default(false),
  image: text('image'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const session = pgTable(
  'session',
  {
    id: text('id').primaryKey(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    token: text('token').notNull().unique(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
    ipAddress: text('ip_address'),
    userAgent: text('user_agent'),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
  },
  (table) => [index('idx_session_user_id').on(table.userId)],
);

export const account = pgTable(
  'account',
  {
    id: text('id').primaryKey(),
    accountId: text('account_id').notNull(),
    providerId: text('provider_id').notNull(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    accessToken: text('access_token'),
    refreshToken: text('refresh_token'),
    idToken: text('id_token'),
    accessTokenExpiresAt: timestamp('access_token_expires_at', { withTimezone: true }),
    refreshTokenExpiresAt: timestamp('refresh_token_expires_at', { withTimezone: true }),
    scope: text('scope'),
    password: text('password'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('idx_account_user_id').on(table.userId)],
);

export const verification = pgTable(
  'verification',
  {
    id: text('id').primaryKey(),
    identifier: text('identifier').notNull(),
    value: text('value').notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('idx_verification_identifier').on(table.identifier)],
);

/**
 * Better Auth API Keys (`wsl_live_` prefix, SHA-256 hash only — zero plaintext storage).
 */
export const apikey = pgTable(
  'apikey',
  {
    id: text('id').primaryKey(),
    name: text('name'),
    /** Visible non-secret prefix hint, e.g. `wsl_live_a1b2`. */
    start: text('start'),
    prefix: text('prefix').notNull().default('wsl_live_'),
    /** SHA-256 hex hash of the full API key secret. Never store plaintext API keys. */
    key: text('key').notNull().unique(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    refillInterval: integer('refill_interval'),
    refillAmount: integer('refill_amount'),
    lastRefillAt: timestamp('last_refill_at', { withTimezone: true }),
    enabled: boolean('enabled').notNull().default(true),
    rateLimitEnabled: boolean('rate_limit_enabled').notNull().default(true),
    rateLimitTimeWindow: integer('rate_limit_time_window'),
    rateLimitMax: integer('rate_limit_max'),
    requestCount: integer('request_count').notNull().default(0),
    remaining: integer('remaining'),
    lastRequest: timestamp('last_request', { withTimezone: true }),
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    permissions: text('permissions'),
    metadata: text('metadata'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('idx_apikey_user_id').on(table.userId)],
);

/**
 * Typed metadata stored inside Better Auth's `apikey.metadata` JSON column.
 * Storing per-key scopes, ZDR locks, and V5.0 middleware defaults inside `apikey.metadata`
 * keeps 100% compatibility with `@better-auth/api-key` with zero schema-migration risk.
 */
export type ApiKeyScopePreset = 'all' | 'zdr' | 'fast' | 'flagship' | 'custom';

export const API_KEY_SCOPE_PRESETS = ['all', 'zdr', 'fast', 'flagship', 'custom'] as const;

const API_KEY_SCOPE_PRESET_SET: ReadonlySet<string> = new Set<string>(API_KEY_SCOPE_PRESETS);

export interface ApiKeyMetadata {
  readonly zdrOnly?: boolean;
  readonly noTrainingOnly?: boolean;
  readonly redactSecrets?: boolean;
  readonly compactContext?: boolean;
  readonly cacheEnabled?: boolean;
  readonly rateLimitRpd?: number;
  readonly rateLimitTpd?: number;
  readonly scopePreset?: ApiKeyScopePreset;
  readonly allowedModels?: readonly string[];
  readonly oauthScopes?: readonly string[];
  readonly [key: string]: unknown;
}

export type ApiKeyMetadataInput = string | ApiKeyMetadata | null | undefined;

export interface ModelScopeCheckOptions {
  readonly isZdr?: boolean;
  readonly isFlagship?: boolean;
  readonly isSubagent?: boolean;
  readonly category?: string;
}

export function parseApiKeyMetadata(metadata: ApiKeyMetadataInput): ApiKeyMetadata {
  if (!metadata) return {};
  if (typeof metadata === 'object') {
    return Array.isArray(metadata) ? {} : metadata;
  }
  try {
    const parsed: unknown = JSON.parse(metadata);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return {};
    }
    return parsed as ApiKeyMetadata;
  } catch {
    return {};
  }
}

export function isApiKeyZdrOnly(metadata: ApiKeyMetadataInput): boolean {
  const parsed = parseApiKeyMetadata(metadata);
  return (
    parsed.zdrOnly === true || parsed.noTrainingOnly === true || parsed.scopePreset === 'zdr'
  );
}

export function getApiKeyAllowedModels(metadata: ApiKeyMetadataInput): readonly string[] {
  const parsed = parseApiKeyMetadata(metadata);
  if (!Array.isArray(parsed.allowedModels)) return [];
  const seen = new Set<string>();
  const normalized: string[] = [];
  for (const item of parsed.allowedModels) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    normalized.push(trimmed);
  }
  return normalized;
}

export function isApiKeyRedactEnabled(metadata: ApiKeyMetadataInput): boolean {
  return parseApiKeyMetadata(metadata).redactSecrets === true;
}

export function isApiKeyCompactEnabled(metadata: ApiKeyMetadataInput): boolean {
  return parseApiKeyMetadata(metadata).compactContext === true;
}

export function isApiKeyCacheEnabled(metadata: ApiKeyMetadataInput): boolean {
  return parseApiKeyMetadata(metadata).cacheEnabled === true;
}

export function getApiKeyRpdLimit(metadata: ApiKeyMetadataInput): number | null {
  const raw = parseApiKeyMetadata(metadata).rateLimitRpd;
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw <= 0) return null;
  return Math.min(1_000_000, Math.floor(raw));
}

export function getApiKeyTpdLimit(metadata: ApiKeyMetadataInput): number | null {
  const raw = parseApiKeyMetadata(metadata).rateLimitTpd;
  if (typeof raw !== 'number' || !Number.isFinite(raw) || raw <= 0) return null;
  return Math.min(1_000_000_000, Math.floor(raw));
}

export function getApiKeyOAuthScopes(metadata: ApiKeyMetadataInput): readonly string[] | undefined {
  const parsed = parseApiKeyMetadata(metadata);
  const rawScopes = parsed.oauthScopes ?? (typeof parsed.scope === 'string' ? parsed.scope.split(/\s+/) : undefined);
  if (!Array.isArray(rawScopes)) return undefined;
  const seen = new Set<string>();
  const normalized: string[] = [];
  for (const item of rawScopes) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim().toLowerCase();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    normalized.push(trimmed);
  }
  return normalized.length > 0 ? normalized : undefined;
}

export function hasApiKeyInferenceScope(oauthScopes: readonly string[] | undefined): boolean {
  if (!oauthScopes || oauthScopes.length === 0) {
    return true;
  }
  return oauthScopes.some(
    (s) => s === 'mcp:inference' || s === 'inference:write' || s === 'inference' || s === '*',
  );
}

export function getApiKeyScopePreset(metadata: ApiKeyMetadataInput): ApiKeyScopePreset {
  const parsed = parseApiKeyMetadata(metadata);
  if (typeof parsed.scopePreset === 'string' && API_KEY_SCOPE_PRESET_SET.has(parsed.scopePreset)) {
    return parsed.scopePreset as ApiKeyScopePreset;
  }
  if (getApiKeyAllowedModels(parsed).length > 0) {
    return 'custom';
  }
  if (parsed.zdrOnly === true || parsed.noTrainingOnly === true) {
    return 'zdr';
  }
  return 'all';
}

function matchesAllowedModelPattern(pattern: string, canonicalModelId: string): boolean {
  if (pattern === '*' || pattern === canonicalModelId) {
    return true;
  }
  if (pattern.endsWith('/*')) {
    const prefix = pattern.slice(0, -1); // retains trailing '/'
    return canonicalModelId.startsWith(prefix);
  }
  return false;
}

export function isModelAllowedForApiKeyMetadata(
  metadata: ApiKeyMetadataInput,
  canonicalModelId: string,
  opts?: ModelScopeCheckOptions,
): boolean {
  const normalizedModelId = canonicalModelId.trim();
  if (!normalizedModelId) return false;

  const parsed = parseApiKeyMetadata(metadata);
  const scopePreset = getApiKeyScopePreset(parsed);
  const allowedModels = getApiKeyAllowedModels(parsed);
  const zdrRequired = isApiKeyZdrOnly(parsed);

  if (zdrRequired && opts?.isZdr !== true) {
    return false;
  }

  if (scopePreset === 'custom') {
    if (allowedModels.length === 0) {
      return false;
    }
    return allowedModels.some((entry) => matchesAllowedModelPattern(entry, normalizedModelId));
  }

  if (
    allowedModels.length > 0 &&
    !allowedModels.some((entry) => matchesAllowedModelPattern(entry, normalizedModelId))
  ) {
    return false;
  }

  switch (scopePreset) {
    case 'all':
      return true;
    case 'zdr':
      return opts?.isZdr === true;
    case 'fast':
      return opts?.category === 'fast' || opts?.isSubagent === true;
    case 'flagship':
      return opts?.isFlagship === true;
    default:
      return false;
  }
}

export function serializeApiKeyMetadata(metadata: ApiKeyMetadata): string {
  return JSON.stringify(metadata);
}

/**
 * Optional AES-256-GCM envelope-encrypted user provider credentials (OpenRouter OAuth PKCE or BYOK).
 * Supports multi-key rotation per provider via `keyLabel` (default `'primary'`) and optional
 * `expiresAt` tracking for time-limited provider credentials.
 * Stateless X-Provider-Key headers are NEVER persisted to this table.
 */
export const userProviderCredentials = pgTable(
  'user_provider_credentials',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    provider: text('provider').notNull(),
    keyLabel: text('key_label').notNull().default('primary'),
    credentialType: text('credential_type').notNull().default('byok'),
    ciphertext: text('ciphertext').notNull(),
    iv: text('iv').notNull(),
    authTag: text('auth_tag').notNull(),
    keyHint: text('key_hint'),
    complianceGate: text('compliance_gate'),
    complianceAttestedAt: timestamp('compliance_attested_at', { withTimezone: true }),
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('idx_user_provider_creds_user_provider_label').on(
      table.userId,
      table.provider,
      table.keyLabel,
    ),
    index('idx_user_provider_creds_user_provider').on(table.userId, table.provider),
    index('idx_user_provider_creds_expires_at').on(table.expiresAt),
  ],
);

/** Alias of `userProviderCredentials` for V3.0 multi-key vault consumers. */
export const providerCredentials = userProviderCredentials;

/**
 * User-defined custom routing combos (`wireseal/combo/<slug>`).
 * Stores ordered JSON fallback steps (`modelId`, optional `provider`) and optional ZDR lock.
 */
export const userRoutingPresets = pgTable(
  'user_routing_presets',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    slug: text('slug').notNull(),
    name: text('name').notNull(),
    stepsJson: text('steps_json').notNull(),
    zdrOnly: boolean('zdr_only').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('idx_user_routing_presets_user_slug').on(table.userId, table.slug),
    index('idx_user_routing_presets_user_id').on(table.userId),
  ],
);

/**
 * Opt-in user Broadcast Observability & Smart Alert endpoints (OTLP, Langfuse, Helicone,
 * PostHog, Sentry, Discord, or signed Webhook). Endpoint URLs and optional auth tokens
 * are encrypted at rest with AES-256-GCM; strictly zero-PII metadata is emitted via waitUntil.
 */
export const userObservabilityConfigs = pgTable(
  'user_observability_configs',
  {
    id: text('id').primaryKey(),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    targetType: text('target_type').notNull(),
    enabled: boolean('enabled').notNull().default(true),
    endpointCiphertext: text('endpoint_ciphertext').notNull(),
    endpointIv: text('endpoint_iv').notNull(),
    endpointAuthTag: text('endpoint_auth_tag').notNull(),
    endpointHint: text('endpoint_hint').notNull(),
    secretCiphertext: text('secret_ciphertext'),
    secretIv: text('secret_iv'),
    secretAuthTag: text('secret_auth_tag'),
    eventsJson: text('events_json').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [index('idx_user_observability_configs_user_id').on(table.userId)],
);

/**
 * Compact 15-minute authenticity verification probe summaries written by apps/verifier.
 * Never stores plaintext prompts or model outputs.
 */
export const modelProbeRuns = pgTable(
  'model_probe_runs',
  {
    id: text('id').primaryKey(),
    modelId: text('model_id').notNull(),
    upstreamProvider: text('upstream_provider').notNull(),
    probeTrack: text('probe_track').notNull(),
    passed: boolean('passed').notNull(),
    trustScore: integer('trust_score').notNull(),
    latencyMs: integer('latency_ms').notNull(),
    logprobDrift: doublePrecision('logprob_drift'),
    behavioralScore: doublePrecision('behavioral_score'),
    toolCallF1: doublePrecision('tool_call_f1'),
    needleRecallScore: doublePrecision('needle_recall_score'),
    silentFallbackDetected: boolean('silent_fallback_detected').notNull().default(false),
    receiptId: text('receipt_id'),
    merkleIndex: integer('merkle_index'),
    failureReason: text('failure_reason'),
    checkedAt: timestamp('checked_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index('idx_probe_runs_model_checked').on(table.modelId, table.checkedAt),
    index('idx_probe_runs_model_provider_checked').on(
      table.modelId,
      table.upstreamProvider,
      table.checkedAt,
    ),
  ],
);

/**
 * Public audit trail of automated route quarantine and reinstatement events.
 */
export const modelQuarantineEvents = pgTable(
  'model_quarantine_events',
  {
    id: text('id').primaryKey(),
    modelId: text('model_id').notNull(),
    upstreamProvider: text('upstream_provider').notNull(),
    action: text('action').notNull(),
    reason: text('reason').notNull(),
    consecutiveFailures: integer('consecutive_failures').notNull().default(0),
    triggerReceiptId: text('trigger_receipt_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    resolvedAt: timestamp('resolved_at', { withTimezone: true }),
  },
  (table) => [
    index('idx_quarantine_model_created').on(table.modelId, table.createdAt),
    index('idx_quarantine_created_at').on(table.createdAt),
  ],
);

export const schema = {
  user,
  session,
  account,
  verification,
  apikey,
  userProviderCredentials,
  userRoutingPresets,
  userObservabilityConfigs,
  modelProbeRuns,
  modelQuarantineEvents,
};

export type Schema = typeof schema;
