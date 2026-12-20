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
  (table) => [
    index('idx_apikey_user_id').on(table.userId),
    uniqueIndex('idx_apikey_key_hash').on(table.key),
  ],
);

/**
 * Optional AES-256-GCM envelope-encrypted user provider credentials (OpenRouter OAuth PKCE or BYOK).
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
    credentialType: text('credential_type').notNull().default('byok'),
    ciphertext: text('ciphertext').notNull(),
    iv: text('iv').notNull(),
    authTag: text('auth_tag').notNull(),
    keyHint: text('key_hint'),
    complianceGate: text('compliance_gate'),
    complianceAttestedAt: timestamp('compliance_attested_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('idx_user_provider_creds_user_provider').on(table.userId, table.provider),
  ],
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
  (table) => [index('idx_quarantine_model_created').on(table.modelId, table.createdAt)],
);

export const schema = {
  user,
  session,
  account,
  verification,
  apikey,
  userProviderCredentials,
  modelProbeRuns,
  modelQuarantineEvents,
};

export type Schema = typeof schema;
