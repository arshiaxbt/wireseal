// SPDX-License-Identifier: AGPL-3.0-only
import { NextResponse } from 'next/server';
import { headers } from 'next/headers';
import { z } from 'zod';
import {
  bytesToBase64Url,
  fetchBoundedText,
  parseModelSlugModifiers,
  sha256Hex,
  WIRESEAL_HEADERS,
  ZERO_SIGNUP_CLOUD_PROVIDER_IDS,
  type WiresealReceipt,
} from '@wireseal/shared';
import {
  getDemoKeysStore,
  invalidateGatewayApiKey,
  isLocalDemoAllowed,
  listUserCredentials,
  readRuntimeEnvVar,
  resolveCredentialActor,
  type MaskedApiKeyRecord,
} from '@/lib/credentials-store';
import {
  emailVerificationRequiredResponse,
  requiresEmailVerification,
} from '@/lib/email-verification-guard';
import { checkCookieMutationCsrf } from '@/lib/csrf';
import { readPoolPreferences } from '@/lib/pool-preferences';
import {
  getCloudflareEnv,
  getGatewayServiceBinding,
  type GatewayServiceBinding,
} from '@/lib/runtime-env';
import { readAdminRuntimeControls } from '@/lib/admin-controls';
import {
  mintApiKeyInNeon,
  mintFirstApiKeyIfNoKeysEverInNeon,
  updateApiKeyInNeon,
  checkDemoActiveKeyCap,
  checkDemoKeyMintQuota,
  recordDemoKeyMint,
} from '@/lib/api-key-limits';
import { buildDemoSessionClearCookie } from '@/lib/oauth-session';
import { verifyTurnstileToken } from '@/lib/turnstile';
import { getPublicApiBaseUrl, isRetiredProvider } from '@/lib/utils';
import { resolvePublicPortalUrls } from '@/lib/ard-catalog';
import { findReceiptById } from '@/lib/wireseal-data';
import { resolveWithTimeout } from '@/lib/resolve-with-timeout';
import { gatewayRetrySeconds, parseGatewayTestReply } from '@/lib/gateway-test';
import { selectCompatiblePingModel } from '@/lib/gateway-ping-model';
import {
  API_KEY_SCOPE_PRESETS,
  apikey,
  createNeonHttpDb,
  getApiKeyAllowedModels,
  getApiKeyOAuthScopes,
  getApiKeyRpdLimit,
  getApiKeyScopePreset,
  getApiKeyTpdLimit,
  isApiKeyCacheEnabled,
  isApiKeyCompactEnabled,
  isApiKeyRedactEnabled,
  isApiKeyZdrOnly,
  isModelAllowedForApiKeyMetadata,
  parseApiKeyMetadata,
  serializeApiKeyMetadata,
  type ApiKeyMetadata,
  type ApiKeyScopePreset,
} from '@wireseal/db';
import { and, desc, eq, isNull } from 'drizzle-orm';

export type { MaskedApiKeyRecord };

const ECHOED_API_KEY_PATTERN =
  /\b(?:sk-or-v1-[A-Za-z0-9_-]{8,}|nvapi-[A-Za-z0-9_-]{8,}|AIza[A-Za-z0-9_-]{12,}|gsk_[A-Za-z0-9_-]{8,}|kilo_(?:pat|bot)_[A-Za-z0-9_-]{8,}|rqsty-[A-Za-z0-9_-]{8,}|vaaya_sk_[A-Za-z0-9_-]{8,}|sk-bl-[A-Za-z0-9_-]{8,}|sk-orca-[A-Za-z0-9_-]{8,}|sk-fish-[A-Za-z0-9_-]{8,}|kado_(?:live|eu)_[A-Za-z0-9_-]{8,}|thk_live_[A-Za-z0-9_-]{8,}|rc_live_[A-Za-z0-9_-]{8,}|sk_kitani_[A-Za-z0-9_-]{8,}|rc-[A-Za-z0-9_-]{8,}|ms-[A-Za-z0-9_-]{8,}|sk_car_[A-Za-z0-9_-]{8,}|wsl_live_[A-Za-z0-9_-]{8,})\b/g;

function scrubSecretFromText(
  text: string,
  ...secrets: ReadonlyArray<string | null | undefined>
): string {
  let sanitized = text;
  if (!sanitized) return sanitized;
  for (const secret of secrets) {
    const trimmed = secret?.trim();
    if (!trimmed || trimmed.length < 6) continue;
    sanitized = sanitized.split(trimmed).join('[REDACTED]');
    const encoded = encodeURIComponent(trimmed);
    if (encoded !== trimmed && encoded.length >= 6) {
      sanitized = sanitized.split(encoded).join('[REDACTED]');
    }
  }
  return sanitized.replace(ECHOED_API_KEY_PATTERN, '[REDACTED]');
}

async function purgeKeyHashFromKv(keyHash: string, enabled = false): Promise<boolean> {
  return invalidateGatewayApiKey((await getCloudflareEnv())?.GATEWAY_KV, keyHash, enabled);
}

const PRIVATE_CACHE_CONTROL = 'private, no-store, no-cache, must-revalidate';

function withPrivateCacheHeaders<T extends Response>(response: T): T {
  const existingVary = response.headers.get('vary');
  const tokens = existingVary
    ? existingVary
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean)
    : [];
  for (const req of ['Cookie', 'Authorization']) {
    if (!tokens.some((t) => t.toLowerCase() === req.toLowerCase())) {
      tokens.push(req);
    }
  }
  response.headers.set('Cache-Control', PRIVATE_CACHE_CONTROL);
  response.headers.set('Vary', tokens.join(', '));
  return response;
}

async function buildKeysUnauthorizedHeaders(): Promise<Record<string, string>> {
  let resourceOrigin = 'https://wireseal.dev';
  try {
    const { appUrl } = await resolvePublicPortalUrls();
    if (appUrl) {
      resourceOrigin = appUrl.startsWith('https://') ? appUrl : 'https://wireseal.dev';
    }
  } catch {
    resourceOrigin = 'https://wireseal.dev';
  }
  return {
    'Cache-Control': PRIVATE_CACHE_CONTROL,
    Vary: 'Cookie, Authorization',
    'WWW-Authenticate': `Bearer realm="wireseal", resource_metadata="${resourceOrigin}/.well-known/oauth-protected-resource"`,
  };
}

const DEFAULT_USER_API_KEY_RPM = 120;
const MAX_ALLOWED_MODELS_PER_KEY = 50;
const MS_PER_DAY = 86_400_000;

const CreateKeySchema = z.object({
  action: z.enum(['create', 'auto_mint_first', 'ping', 'demo_signout']).default('create'),
  name: z.string().trim().min(1).max(64).default('Default Key'),
  keyId: z.string().trim().min(1).optional(),
  zdrOnly: z.boolean().optional(),
  /** Optional expiry in whole days (`1..365`, e.g. `1 | 7 | 30 | 90`), or `null` for never expiring. */
  expiresInDays: z.number().int().min(1).max(365).nullable().optional(),
  /** Optional per-key RPM ceiling (`1..120`, default `120`). */
  rateLimitMax: z.number().int().min(1).max(DEFAULT_USER_API_KEY_RPM).optional(),
  /** Optional per-key daily request budget (`1..1000000`, or `null` for unlimited). */
  rateLimitRpd: z.number().int().min(1).max(1_000_000).nullable().optional(),
  /** Optional per-key daily token budget (`1000..1000000000`, or `null` for unlimited). */
  rateLimitTpd: z.number().int().min(1000).max(1_000_000_000).nullable().optional(),
  /** Optional model scope preset (`'all' | 'zdr' | 'fast' | 'flagship' | 'custom'`). */
  scopePreset: z.enum(API_KEY_SCOPE_PRESETS).optional(),
  /** Optional allowlist of up to 50 canonical model IDs / slugs (trimmed & deduplicated). */
  allowedModels: z
    .array(z.string().max(160))
    .max(MAX_ALLOWED_MODELS_PER_KEY)
    .transform((items) => {
      const seen = new Set<string>();
      const normalized: string[] = [];
      for (const raw of items) {
        const trimmed = raw.trim();
        if (!trimmed || seen.has(trimmed)) continue;
        seen.add(trimmed);
        normalized.push(trimmed);
      }
      return normalized;
    })
    .optional(),
  /** Enable automatic reversible pre-egress secret redaction (`:redact`) for this key. */
  redactSecrets: z.boolean().optional(),
  /** Enable automatic deterministic context compaction (`:compact`) for this key. */
  compactContext: z.boolean().optional(),
  /** Enable automatic `$0` edge exact-match response caching (`:cache`) for this key. */
  cacheEnabled: z.boolean().optional(),
  /** Optional freshly minted plaintext key in browser memory for direct Gateway ping. */
  apiKey: z.string().trim().min(10).max(200).optional(),
  /** Use the shorter timeout and starter prompt for an explicit first request. */
  firstRequest: z.boolean().optional(),
  model: z.string().trim().min(1).max(2048).optional(),
  /** Optional Cloudflare Turnstile human-verification token for key creation. */
  turnstileToken: z.string().max(4096).optional(),
});

const DeleteKeySchema = z.object({
  id: z.string().min(1),
});

const PatchKeySchema = z.object({
  id: z.string().min(1),
  action: z.enum(['update', 'rotate']).default('update'),
  name: z.string().trim().min(1).max(64).optional(),
  enabled: z.boolean().optional(),
  rateLimitMax: z.number().int().min(1).max(DEFAULT_USER_API_KEY_RPM).optional(),
  rateLimitRpd: z.number().int().min(1).max(1_000_000).nullable().optional(),
  rateLimitTpd: z.number().int().min(1000).max(1_000_000_000).nullable().optional(),
  zdrOnly: z.boolean().optional(),
  scopePreset: z.enum(API_KEY_SCOPE_PRESETS).optional(),
  allowedModels: z
    .array(z.string().max(160))
    .max(MAX_ALLOWED_MODELS_PER_KEY)
    .optional(),
  redactSecrets: z.boolean().optional(),
  compactContext: z.boolean().optional(),
  cacheEnabled: z.boolean().optional(),
});

const DEFAULT_PING_MAX_TOKENS = 512;
const RETRY_PING_MAX_TOKENS = 1024;

function isOutputTokenLimitError(
  status: number,
  rawJson: ReturnType<typeof parseGatewayTestReply>,
): boolean {
  if (status !== 400 && status !== 422) return false;
  const msg = rawJson.error?.message?.toLowerCase() ?? '';
  return (
    msg.includes('output token limit') ||
    msg.includes('token limit is too low') ||
    msg.includes('max_tokens') ||
    msg.includes('max_completion_tokens')
  );
}

const PING_GATEWAY_TIMEOUT_MS = 50_000;
const PING_FIRST_REQUEST_TIMEOUT_MS = 20_000;
const FIRST_REQUEST_MAX_TOKENS = DEFAULT_PING_MAX_TOKENS;
const PING_RECEIPT_TIMEOUT_MS = 750;

function pingCancelled() {
  return NextResponse.json({ connected: false, code: 'request_cancelled' }, { status: 499 });
}

function isTimeoutError(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  return (
    err.name === 'TimeoutError' ||
    err.name === 'AbortError' ||
    /\b(timeout|timed\s*out)\b/i.test(err.message)
  );
}

async function executeGatewayPingCall(options: {
  readonly apiBase: string;
  readonly bearerKey: string;
  readonly model: string;
  readonly allowFallback: boolean;
  readonly zdrOnly: boolean;
  readonly maxTokens?: number;
  readonly prompt?: string;
  readonly timeoutBudgetMs?: number;
  readonly gatewayService?: GatewayServiceBinding | null;
  readonly startedAt: number;
  readonly signal: AbortSignal;
}) {
  const { startedAt, gatewayService, signal } = options;
  const budgetMs = options.timeoutBudgetMs ?? PING_GATEWAY_TIMEOUT_MS;
  const timeoutMs = budgetMs - Math.max(0, Date.now() - startedAt);
  if (timeoutMs <= 0) throw new DOMException('Gateway test timed out.', 'TimeoutError');
  const reqHeaders: Record<string, string> = {
    Authorization: `Bearer ${options.bearerKey}`,
    'Content-Type': 'application/json',
    [WIRESEAL_HEADERS.PERSIST_RECEIPT]: 'true',
    ...(options.allowFallback && { [WIRESEAL_HEADERS.ALLOW_FALLBACK]: 'true' }),
  };
  if (options.zdrOnly) {
    reqHeaders[WIRESEAL_HEADERS.ZDR_ONLY] = 'true';
  }

  const targetUrl = `${options.apiBase}/v1/chat/completions`;
  const send = gatewayService ? gatewayService.fetch.bind(gatewayService) : fetch;
  const body = JSON.stringify({
    model: options.model,
    messages: [{ role: 'user', content: options.prompt ?? 'Reply with OK.' }],
    max_tokens: options.maxTokens ?? DEFAULT_PING_MAX_TOKENS,
    stream: false,
  });
  const { response: res, rawResponseBody } = await fetchBoundedText(send, targetUrl, {
    method: 'POST',
    headers: reqHeaders,
    body,
    signal,
  }, { timeoutMs, maxBytes: 512 * 1024, readErrorBody: true });
  if (res.status >= 300 && res.status < 400) {
    return {
      res: new Response(
        JSON.stringify({
          error: { message: 'Gateway redirect blocked for key safety.', code: 'redirect_blocked' },
        }),
        { status: 502, headers: { 'Content-Type': 'application/json' } },
      ),
      latencyMs: Math.max(1, Date.now() - startedAt),
      rawJson: parseGatewayTestReply({ error: 'Gateway redirect blocked for key safety.' }),
    };
  }
  let payload: unknown;
  try {
    payload = JSON.parse(rawResponseBody);
  } catch {
    // A non-JSON success is rejected by the same completion check as an empty reply.
  }
  const rawJson = parseGatewayTestReply(payload, res.headers);
  const latencyMs = Math.max(1, Date.now() - startedAt);
  if (!res.ok || !rawJson.content || !rawJson.lookupId) {
    return { res, latencyMs, rawJson };
  }
  // Capture the exact bytes of this attempt, including provider whitespace.
  const [requestSha256, responseSha256] = await Promise.all([sha256Hex(body), sha256Hex(rawResponseBody)]);
  return { res, latencyMs, rawJson, exchange: {
    modelRequested: options.model, modelRequestedHeader: res.headers.get(WIRESEAL_HEADERS.MODEL_REQUESTED),
    signature: res.headers.get(WIRESEAL_HEADERS.SIGNATURE),
    requestSha256, responseSha256,
  } };
}

export async function GET(request: Request) {
  try {
    return withPrivateCacheHeaders(await handleGet(request));
  } catch {
    return withPrivateCacheHeaders(
      NextResponse.json({ error: 'Unable to list API keys.' }, { status: 500 }),
    );
  }
}

async function handleGet(request: Request) {
  const requestUrl = new URL(request.url);
  const reqHeaders = await headers();
  const actor = await resolveCredentialActor(reqHeaders, {
    requestUrl,
    disableCookieCache: true,
  });
  if (!actor) {
    return NextResponse.json(
      { error: 'Authentication required.' },
      { status: 401, headers: await buildKeysUnauthorizedHeaders() },
    );
  }

  const databaseUrl = await readRuntimeEnvVar('DATABASE_URL');
  if (!actor.isDemo) {
    if (!databaseUrl) {
      return NextResponse.json({ error: 'Database unavailable.' }, { status: 503 });
    }
    const db = createNeonHttpDb(databaseUrl);
    const rows = await db
      .select({
        id: apikey.id,
        name: apikey.name,
        start: apikey.start,
        prefix: apikey.prefix,
        enabled: apikey.enabled,
        expiresAt: apikey.expiresAt,
        rateLimitMax: apikey.rateLimitMax,
        metadata: apikey.metadata,
        createdAt: apikey.createdAt,
        lastRequest: apikey.lastRequest,
        requestCount: apikey.requestCount,
      })
      .from(apikey)
      .where(and(eq(apikey.userId, actor.userId), isNull(apikey.revokedAt)))
      .orderBy(desc(apikey.createdAt));

    const keys: MaskedApiKeyRecord[] = rows.map((row) => ({
      id: row.id,
      name: row.name ?? 'Wireseal Key',
      start: row.start ?? 'wsl_live_',
      prefix: row.prefix,
      enabled: row.enabled,
      createdAt: row.createdAt.toISOString(),
      lastRequest: row.lastRequest ? row.lastRequest.toISOString() : null,
      requestCount: row.requestCount,
      expiresAt: row.expiresAt ? row.expiresAt.toISOString() : null,
      rateLimitMax: row.rateLimitMax ?? DEFAULT_USER_API_KEY_RPM,
      rateLimitRpd: getApiKeyRpdLimit(row.metadata),
      rateLimitTpd: getApiKeyTpdLimit(row.metadata),
      zdrOnly: isApiKeyZdrOnly(row.metadata),
      scopePreset: getApiKeyScopePreset(row.metadata),
      allowedModels: [...getApiKeyAllowedModels(row.metadata)],
      redactSecrets: isApiKeyRedactEnabled(row.metadata),
      compactContext: isApiKeyCompactEnabled(row.metadata),
      cacheEnabled: isApiKeyCacheEnabled(row.metadata),
    }));

    return NextResponse.json(
      { keys, mode: 'neon' },
      { headers: { 'Cache-Control': 'private, no-store' } },
    );
  }

  const demoKeys = (getDemoKeysStore().get(actor.userId) ?? []).map(
    (item): MaskedApiKeyRecord => ({
      ...item,
      enabled: item.enabled ?? true,
      expiresAt: item.expiresAt ?? null,
      rateLimitMax: item.rateLimitMax ?? DEFAULT_USER_API_KEY_RPM,
      rateLimitRpd: item.rateLimitRpd ?? null,
      rateLimitTpd: item.rateLimitTpd ?? null,
      zdrOnly: Boolean(item.zdrOnly || item.scopePreset === 'zdr'),
      scopePreset:
        item.scopePreset ??
        (item.allowedModels && item.allowedModels.length > 0
          ? 'custom'
          : item.zdrOnly
            ? 'zdr'
            : 'all'),
      allowedModels: Array.isArray(item.allowedModels) ? [...item.allowedModels] : [],
      redactSecrets: Boolean(item.redactSecrets),
      compactContext: Boolean(item.compactContext),
      cacheEnabled: Boolean(item.cacheEnabled),
    }),
  );
  return NextResponse.json(
    { keys: demoKeys, mode: 'demo' },
    { headers: { 'Cache-Control': 'private, no-store' } },
  );
}

export async function POST(request: Request) {
  try {
    return withPrivateCacheHeaders(await handlePost(request));
  } catch {
    return withPrivateCacheHeaders(
      NextResponse.json({ error: 'Unable to process API key request.' }, { status: 500 }),
    );
  }
}

async function handlePost(request: Request) {
  const requestUrl = new URL(request.url);
  const reqHeaders = await headers();
  const csrfError = await checkCookieMutationCsrf(request, reqHeaders, requestUrl);
  if (csrfError) return csrfError;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Malformed JSON body.' }, { status: 400 });
  }

  const parsed = CreateKeySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: 'Invalid API key request.' }, { status: 400 });
  }
  if (parsed.data.action === 'create' && parsed.data.scopePreset === 'custom' && !parsed.data.allowedModels?.length) {
    return NextResponse.json({ error: 'Select at least one model for a custom scope.' }, { status: 400 });
  }

  const databaseUrl = await readRuntimeEnvVar('DATABASE_URL');

  if (parsed.data.action === 'demo_signout') {
    const response = NextResponse.json(
      { signedOut: true },
      { status: 200, headers: { 'Cache-Control': 'no-store' } },
    );
    if (await isLocalDemoAllowed(reqHeaders, requestUrl)) {
      response.headers.append('Set-Cookie', buildDemoSessionClearCookie(requestUrl));
    }
    return response;
  }

  const actor = await resolveCredentialActor(reqHeaders, {
    requestUrl,
    disableCookieCache: true,
  });
  if (!actor) {
    return NextResponse.json(
      { error: 'Authentication required.' },
      { status: 401, headers: await buildKeysUnauthorizedHeaders() },
    );
  }
  if (requiresEmailVerification(actor)) {
    return emailVerificationRequiredResponse();
  }

  // Freshly-authenticated, CSRF-protected first-key mint triggered explicitly by /keys console
  // when a signed-in user has 0 apikey rows ever created (never re-mints after revocation).
  if (parsed.data.action === 'auto_mint_first') {
    if (actor.isDemo) {
      return NextResponse.json(
        { keys: getDemoKeysStore().get(actor.userId) ?? [], mode: 'demo' },
        { status: 200, headers: { 'Cache-Control': 'private, no-store' } },
      );
    }
    if (!databaseUrl) {
      return NextResponse.json({ error: 'Database unavailable.' }, { status: 503 });
    }
    const db = createNeonHttpDb(databaseUrl);
    const rawSecretBytes = new Uint8Array(new ArrayBuffer(32));
    globalThis.crypto.getRandomValues(rawSecretBytes);
    const plaintextKey = `wsl_live_${bytesToBase64Url(rawSecretBytes)}`;
    const keyHash = await sha256Hex(plaintextKey);
    const idBytes = new Uint8Array(new ArrayBuffer(10));
    globalThis.crypto.getRandomValues(idBytes);
    const autoMintZdrOnly = Boolean(parsed.data.zdrOnly || parsed.data.scopePreset === 'zdr');
    const minted = await mintFirstApiKeyIfNoKeysEverInNeon(db, {
      id: `key_${bytesToBase64Url(idBytes)}`,
      name: autoMintZdrOnly ? 'Default Key (ZDR)' : 'Default Key',
      start: plaintextKey.slice(0, 15),
      key: keyHash,
      userId: actor.userId,
      rateLimitMax: DEFAULT_USER_API_KEY_RPM,
      metadata: autoMintZdrOnly
        ? serializeApiKeyMetadata({ zdrOnly: true, scopePreset: 'zdr' })
        : null,
      expiresAt: null,
    });
    // Always re-query after winner OR loser outcome so concurrent tabs receive the current list.
    const rows = await db
      .select({
        id: apikey.id,
        name: apikey.name,
        start: apikey.start,
        prefix: apikey.prefix,
        enabled: apikey.enabled,
        expiresAt: apikey.expiresAt,
        rateLimitMax: apikey.rateLimitMax,
        metadata: apikey.metadata,
        createdAt: apikey.createdAt,
        lastRequest: apikey.lastRequest,
        requestCount: apikey.requestCount,
      })
      .from(apikey)
      .where(and(eq(apikey.userId, actor.userId), isNull(apikey.revokedAt)))
      .orderBy(desc(apikey.createdAt));

    const keys: MaskedApiKeyRecord[] = rows.map((row) => ({
      id: row.id,
      name: row.name ?? 'Wireseal Key',
      start: row.start ?? 'wsl_live_',
      prefix: row.prefix,
      enabled: row.enabled,
      createdAt: row.createdAt.toISOString(),
      lastRequest: row.lastRequest ? row.lastRequest.toISOString() : null,
      requestCount: row.requestCount,
      expiresAt: row.expiresAt ? row.expiresAt.toISOString() : null,
      rateLimitMax: row.rateLimitMax ?? DEFAULT_USER_API_KEY_RPM,
      rateLimitRpd: getApiKeyRpdLimit(row.metadata),
      rateLimitTpd: getApiKeyTpdLimit(row.metadata),
      zdrOnly: isApiKeyZdrOnly(row.metadata),
      scopePreset: getApiKeyScopePreset(row.metadata),
      allowedModels: [...getApiKeyAllowedModels(row.metadata)],
      redactSecrets: isApiKeyRedactEnabled(row.metadata),
      compactContext: isApiKeyCompactEnabled(row.metadata),
      cacheEnabled: isApiKeyCacheEnabled(row.metadata),
    }));

    return NextResponse.json(
      {
        keys,
        mode: 'neon',
        ...(minted ? { autoMintedPlaintextKey: plaintextKey } : {}),
      },
      { status: minted ? 201 : 200, headers: { 'Cache-Control': 'private, no-store' } },
    );
  }

  // Real Gateway Verification Ping (ZERO hardcoded latency or fake receipts!)
  if (parsed.data.action === 'ping') {
    if (request.signal.aborted) return pingCancelled();
    const [connectedCreds, cfEnv, gatewayService] = await Promise.all([
      listUserCredentials(actor),
      getCloudflareEnv(),
      getGatewayServiceBinding(),
    ]);
    const storedProviderIds = Array.from(
      new Set(
        connectedCreds
          .filter(
            (c) =>
              !isRetiredProvider(c.provider) &&
              c.credentialType !== 'zero-signup-cloud' &&
              (!c.expiresAt || Date.parse(c.expiresAt) > Date.now()),
          )
          .map((c) => c.provider),
      ),
    );

    const selectedModel = parsed.data.model;
    let zdrOnly = Boolean(parsed.data.zdrOnly ||
      selectedModel?.split(',').some(id => parseModelSlugModifiers(id).modifiers.zdr));
    let pingMetadata: ApiKeyMetadata = {};
    let pingRpm = DEFAULT_USER_API_KEY_RPM;
    let pingExpiry = Date.now() + 60_000;
    if (!actor.isDemo && (parsed.data.apiKey || parsed.data.keyId)) {
      if (!databaseUrl) {
        return NextResponse.json({ connected: false, error: 'Database unavailable.' }, { status: 503 });
      }
      const db = createNeonHttpDb(databaseUrl);
      // The visible secret can be from a different row than the newest key in the list.
      const selected = parsed.data.apiKey
        ? eq(apikey.key, await sha256Hex(parsed.data.apiKey))
        : eq(apikey.id, parsed.data.keyId!);
      const rows = await db
        .select({ metadata: apikey.metadata, expiresAt: apikey.expiresAt, rateLimitMax: apikey.rateLimitMax })
        .from(apikey)
        .where(and(selected, eq(apikey.userId, actor.userId), eq(apikey.enabled, true), isNull(apikey.revokedAt)))
        .limit(1);
      const row = rows[0];
      if (!row || (row.expiresAt && row.expiresAt.getTime() <= Date.now())) {
        return NextResponse.json({ connected: false, error: 'Active API key not found.' }, { status: 404 });
      }
      if (row.expiresAt) pingExpiry = Math.min(pingExpiry, row.expiresAt.getTime());
      const meta = parseApiKeyMetadata(row.metadata);
      zdrOnly ||= isApiKeyZdrOnly(meta);
      pingRpm = row.rateLimitMax ?? DEFAULT_USER_API_KEY_RPM;
      pingMetadata = {
        scopePreset: getApiKeyScopePreset(meta),
        allowedModels: getApiKeyAllowedModels(meta),
        oauthScopes: getApiKeyOAuthScopes(meta),
        rateLimitRpd: getApiKeyRpdLimit(meta) ?? undefined,
        rateLimitTpd: getApiKeyTpdLimit(meta) ?? undefined,
        redactSecrets: isApiKeyRedactEnabled(meta),
        compactContext: isApiKeyCompactEnabled(meta),
        cacheEnabled: isApiKeyCacheEnabled(meta),
      };
    }

    // Resolve default-on zero-signup remote cloud pools (excluded on ZDR-only or explicit opt-out)
    const disabledPools = zdrOnly ? null : await readPoolPreferences(actor, { localKv: cfEnv?.GATEWAY_KV });
    if (!zdrOnly && !disabledPools && storedProviderIds.length === 0) {
      return NextResponse.json({
        connected: false, code: 'pool_preferences_unavailable', error: 'Unable to confirm enabled pools. Retry shortly.',
      }, { status: 503, headers: { 'Cache-Control': 'no-store' } });
    }
    const enabledZeroSignupPools = disabledPools
      ? ZERO_SIGNUP_CLOUD_PROVIDER_IDS.filter((id) => !disabledPools.includes(id))
      : [];
    const activeProviderIds = Array.from(
      new Set<string>([...storedProviderIds, ...enabledZeroSignupPools]),
    );

    if (activeProviderIds.length === 0) {
      return NextResponse.json(
        {
          connected: false,
          code: 'no_connected_providers',
          error: zdrOnly
            ? 'No active ZDR provider credentials connected yet. Connect a ZDR free provider before running a live Gateway test ping.'
            : 'All zero-signup pools are disabled and no free provider credentials are connected yet. Enable a zero-signup pool or connect a $0.00 provider below.',
        },
        { status: zdrOnly ? 422 : 400, headers: { 'Cache-Control': 'no-store' } },
      );
    }

    const configuredBase = await readRuntimeEnvVar('NEXT_PUBLIC_API_BASE_URL');
    const apiBase = (configuredBase || getPublicApiBaseUrl()).replace(/\/+$/, '');

    let bearerKey = parsed.data.apiKey?.trim() || null;
    let ephemeralKvHash: string | null = null;
    let ephemeralNeonKeyId: string | null = null;

    try {
      if (request.signal.aborted) return pingCancelled();
      // If caller did not supply a plaintext key from memory, mint a short-lived 60s vault-backed
      // test token scoped strictly to `actor.userId` and immediately revoke/delete it in `finally`.
      if (!bearerKey) {
        if (actor.isDemo) {
          return NextResponse.json(
            {
              connected: false,
              code: 'demo_live_ping_unavailable',
              error:
                'Local preview mode cannot invoke a remote Gateway without a real Neon vault & API key. Sign in with a real account or pass a live wsl_live_ key.',
            },
            { status: 400, headers: { 'Cache-Control': 'no-store' } },
          );
        }

        const rawBytes = new Uint8Array(new ArrayBuffer(24));
        globalThis.crypto.getRandomValues(rawBytes);
        const ephemeralToken = `wsl_live_ping_${bytesToBase64Url(rawBytes)}`;
        const ephemeralHash = await sha256Hex(ephemeralToken);
        const expiresAt = new Date(pingExpiry);

        if (cfEnv?.GATEWAY_KV) {
          const kvKey = `apikey:sha256:${ephemeralHash}`;
          const fallbackIdBytes = new Uint8Array(new ArrayBuffer(8));
          globalThis.crypto.getRandomValues(fallbackIdBytes);
          const ephemeralPingId = `ping_${bytesToBase64Url(fallbackIdBytes)}`;
          await cfEnv.GATEWAY_KV.put(
            kvKey,
            JSON.stringify({
              id: ephemeralPingId,
              userId: actor.userId,
              enabled: true,
              revokedAt: null,
              expiresAt: expiresAt.toISOString(),
              rateLimitMax: pingRpm,
              ...pingMetadata,
              zdrOnly,
            }),
            { expirationTtl: 60 },
          );
          ephemeralKvHash = ephemeralHash;
          bearerKey = ephemeralToken;
        } else if (databaseUrl) {
          const db = createNeonHttpDb(databaseUrl);
          const idBytes = new Uint8Array(new ArrayBuffer(8));
          globalThis.crypto.getRandomValues(idBytes);
          const tempId = `ping_${bytesToBase64Url(idBytes)}`;
          const quota = await mintApiKeyInNeon(db, {
            id: tempId,
            name: 'Ephemeral Ping Token',
            start: ephemeralToken.slice(0, 15),
            key: ephemeralHash,
            userId: actor.userId,
            rateLimitMax: pingRpm,
            expiresAt,
            metadata: serializeApiKeyMetadata({ ...pingMetadata, zdrOnly }),
          });
          if (!quota.ok) {
            return NextResponse.json(
              { ...quota, connected: false },
              {
                status: quota.status,
                headers: quota.retryAfterSeconds
                  ? { 'Retry-After': String(quota.retryAfterSeconds) }
                  : undefined,
              },
            );
          }
          ephemeralNeonKeyId = tempId;
          bearerKey = ephemeralToken;
        } else {
          return NextResponse.json(
            {
              connected: false,
              code: 'database_unavailable',
              error: 'Neither GATEWAY_KV nor DATABASE_URL is configured for vault-backed test ping.',
            },
            { status: 503, headers: { 'Cache-Control': 'no-store' } },
          );
        }
      }

      const selectedKey = bearerKey;
      const isFirstRequest = parsed.data.firstRequest === true;
      const timeoutBudgetMs = isFirstRequest ? PING_FIRST_REQUEST_TIMEOUT_MS : PING_GATEWAY_TIMEOUT_MS;
      const pingPrompt = isFirstRequest ? 'Reply with exactly: Connected.' : 'Reply with OK.';
      const startedAt = Date.now();
      const runAttempt = (
        model: string,
        maxTokens = isFirstRequest ? FIRST_REQUEST_MAX_TOKENS : DEFAULT_PING_MAX_TOKENS,
      ) =>
        executeGatewayPingCall({
          apiBase,
          bearerKey: selectedKey,
          allowFallback: !selectedModel,
          model,
          zdrOnly,
          maxTokens,
          prompt: pingPrompt,
          timeoutBudgetMs,
          gatewayService,
          startedAt,
          signal: request.signal,
        });
      const initialModel = selectedModel ?? (isFirstRequest
        ? selectCompatiblePingModel(activeProviderIds, zdrOnly, pingMetadata)?.id ?? 'wireseal/fast'
        : 'wireseal/auto');
      let attempt = await runAttempt(initialModel);

      // If caller's connected providers don't include wireseal/auto's routes (e.g. Groq-only,
      // Google-only, or Vaaya-only), upstream rejected the output token limit, or a hybrid
      // reasoning model returned HTTP 200 with empty visible content, transparently retry
      // with a compatible alternate model and higher token headroom.
      const emptySuccess = isFirstRequest && attempt.res.ok && attempt.rawJson.hasEmptyChoice;
      if (!selectedModel && attempt.rawJson.error?.code !== 'invalid_tool_arguments' && (!attempt.res.ok || emptySuccess)) {
        const errCode = attempt.rawJson.error?.code;
        const tokenLimitErr = isOutputTokenLimitError(attempt.res.status, attempt.rawJson);
        if (emptySuccess) {
          const altModel = selectCompatiblePingModel(
            activeProviderIds,
            zdrOnly,
            pingMetadata,
            initialModel,
          );
          const retryModelId =
            altModel?.id ?? (initialModel !== 'wireseal/auto' ? 'wireseal/auto' : initialModel);
          attempt = await runAttempt(retryModelId, RETRY_PING_MAX_TOKENS);
        } else if (
          tokenLimitErr ||
          errCode === 'user_credential_required' ||
          errCode === 'missing_provider_credential' ||
          errCode === 'zdr_route_unavailable' ||
          attempt.res.status === 400 ||
          attempt.res.status === 422
        ) {
          const compatibleModel = selectCompatiblePingModel(activeProviderIds, zdrOnly, pingMetadata);
          if (compatibleModel) {
            const fallbackMaxTokens =
              tokenLimitErr || compatibleModel.category === 'reasoning'
                ? RETRY_PING_MAX_TOKENS
                : DEFAULT_PING_MAX_TOKENS;
            attempt = await runAttempt(compatibleModel.id, fallbackMaxTokens);

            // If a reasoning/strict upstream still reports an output-token-limit error or returns
            // empty visible content on HTTP 200, retry once with 1024 tokens on an alternate model.
            if (
              (!attempt.res.ok && isOutputTokenLimitError(attempt.res.status, attempt.rawJson)) ||
              (attempt.res.ok && attempt.rawJson.hasEmptyChoice)
            ) {
              const altModel = selectCompatiblePingModel(
                activeProviderIds,
                zdrOnly,
                pingMetadata,
                compatibleModel.id,
              );
              const retryModelId =
                altModel && altModel.category !== 'reasoning' ? altModel.id : compatibleModel.id;
              if (retryModelId !== compatibleModel.id || fallbackMaxTokens < RETRY_PING_MAX_TOKENS) {
                attempt = await runAttempt(retryModelId, RETRY_PING_MAX_TOKENS);
              }
            }
          } else if (tokenLimitErr) {
            attempt = await runAttempt('wireseal/auto', RETRY_PING_MAX_TOKENS);
          }
        }
      }

      const failure = attempt.rawJson.error;
      if (!attempt.res.ok || failure?.code) {
        const retry = gatewayRetrySeconds(attempt.res.headers, failure?.retryAfter);
        const rawErrMsg =
          attempt.rawJson.error?.message ?? `Gateway test ping failed (HTTP ${attempt.res.status}).`;
        const errMsg = scrubSecretFromText(rawErrMsg, bearerKey, parsed.data.apiKey);
        return NextResponse.json(
          {
            connected: false,
            latencyMs: attempt.latencyMs,
            code: failure?.code,
            error: errMsg,
          },
          {
            status: attempt.res.status >= 400 && attempt.res.status < 600 ? attempt.res.status : 502,
            headers: { 'Cache-Control': 'no-store', ...(retry !== undefined && { 'Retry-After': String(retry) }) },
          },
        );
      }

      const zdrEnforced = attempt.res.headers.get(WIRESEAL_HEADERS.ZDR_ENFORCED) === 'true';
      if (zdrOnly && !zdrEnforced) {
        return NextResponse.json({
          connected: false, code: 'zdr_route_unavailable',
          error: 'The gateway did not confirm Zero Data Retention for this test.',
        }, { status: 422 });
      }
      if (!attempt.rawJson.content) {
        return NextResponse.json({
          connected: false, code: 'invalid_gateway_completion',
          error: 'The gateway did not return a usable chat completion.',
        }, { status: 502 });
      }
      const receiptId = attempt.rawJson.lookupId;
      const upstreamProvider = attempt.res.headers.get(WIRESEAL_HEADERS.UPSTREAM_PROVIDER) ?? null;
      const modelServed = attempt.res.headers.get(WIRESEAL_HEADERS.MODEL_SERVED) ?? null;
      const toolCallSafety = attempt.res.headers.get(WIRESEAL_HEADERS.TOOL_SAFETY) ?? 'no-tools';

      let persistedReceipt: WiresealReceipt | null = null;
      // The first-call UI checks the receipt asynchronously once the reply is visible.
      if (!isFirstRequest && receiptId && !request.signal.aborted) {
        const lookup = new AbortController();
        const remaining = Math.min(PING_RECEIPT_TIMEOUT_MS, timeoutBudgetMs - Math.max(0, Date.now() - startedAt));
        if (remaining > 0) {
          try {
            persistedReceipt = await resolveWithTimeout(
              findReceiptById(receiptId, lookup.signal), remaining, null, request.signal,
            );
          } finally {
            lookup.abort();
          }
        }
      }
      if (request.signal.aborted) return pingCancelled();

      return NextResponse.json(
        {
          connected: true,
          latencyMs: attempt.latencyMs,
          upstreamProvider,
          modelServed,
          toolCallSafety,
          zdrEnforced,
          receiptId,
          ...attempt.exchange,
          verifyUrl: receiptId ? `/verify?receipt=${encodeURIComponent(receiptId)}` : '/verify',
          ...(persistedReceipt ? { receipt: persistedReceipt } : {}),
        },
        { status: 200, headers: { 'Cache-Control': 'no-store' } },
      );
    } catch (err) {
      if (request.signal.aborted) return pingCancelled();
      if (isTimeoutError(err)) {
        return NextResponse.json(
          {
            connected: false,
            error: `Gateway test ping timed out after ${Math.round((parsed.data.firstRequest ? PING_FIRST_REQUEST_TIMEOUT_MS : PING_GATEWAY_TIMEOUT_MS) / 1000)}s. Please retry or try a faster model or provider.`,
          },
          { status: 504, headers: { 'Cache-Control': 'no-store' } },
        );
      }
      return NextResponse.json(
        {
          connected: false,
          error:
            err instanceof Error
              ? `Gateway unreachable: ${scrubSecretFromText(err.message, bearerKey, parsed.data.apiKey)}`
              : 'Unable to reach Wireseal Gateway for live test ping.',
        },
        { status: 502, headers: { 'Cache-Control': 'no-store' } },
      );
    } finally {
      if (ephemeralKvHash) {
        await invalidateGatewayApiKey(cfEnv?.GATEWAY_KV, ephemeralKvHash).catch(() => {});
      }
      if (ephemeralNeonKeyId && databaseUrl) {
        const db = createNeonHttpDb(databaseUrl);
        await db.delete(apikey).where(eq(apikey.id, ephemeralNeonKeyId)).catch(() => {});
      }
    }
  }

  // Enforce Cloudflare Turnstile on key creation (NOT ping) when TURNSTILE_SECRET_KEY is configured
  const turnstileToken =
    parsed.data.turnstileToken?.trim() ||
    reqHeaders.get('x-turnstile-token')?.trim() ||
    undefined;
  const cfIp =
    reqHeaders.get('cf-connecting-ip')?.trim() ||
    reqHeaders.get('x-forwarded-for')?.split(',')[0]?.trim() ||
    null;
  const turnstileCheck = await verifyTurnstileToken(turnstileToken, cfIp, request.signal);
  if (!turnstileCheck.ok) {
    return NextResponse.json(
      { error: turnstileCheck.error ?? 'Human verification failed. Please retry.' },
      { status: 403, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  // Mint new `wsl_live_...` Scoped Virtual API Key (SHA-256 hashed at rest, returned plaintext exactly once)
  const rawSecretBytes = new Uint8Array(new ArrayBuffer(32));
  globalThis.crypto.getRandomValues(rawSecretBytes);
  const plaintextKey = `wsl_live_${bytesToBase64Url(rawSecretBytes)}`;
  const keyHash = await sha256Hex(plaintextKey);
  const visibleStart = plaintextKey.slice(0, 15);
  const idBytes = new Uint8Array(new ArrayBuffer(10));
  globalThis.crypto.getRandomValues(idBytes);
  const keyId = `key_${bytesToBase64Url(idBytes)}`;
  const now = new Date();
  const keyName = parsed.data.name.trim();
  const allowedModels: readonly string[] = parsed.data.allowedModels ?? [];
  const scopePreset: ApiKeyScopePreset =
    parsed.data.scopePreset ??
    (allowedModels.length > 0 ? 'custom' : parsed.data.zdrOnly ? 'zdr' : 'all');
  const zdrOnly = Boolean(parsed.data.zdrOnly) || scopePreset === 'zdr';
  const redactSecrets = Boolean(parsed.data.redactSecrets);
  const compactContext = Boolean(parsed.data.compactContext);
  const cacheEnabled = Boolean(parsed.data.cacheEnabled);
  const rateLimitMax = parsed.data.rateLimitMax ?? DEFAULT_USER_API_KEY_RPM;
  const rateLimitRpd = parsed.data.rateLimitRpd ?? null;
  const rateLimitTpd = parsed.data.rateLimitTpd ?? null;
  const expiresAt =
    parsed.data.expiresInDays != null
      ? new Date(now.getTime() + parsed.data.expiresInDays * MS_PER_DAY)
      : null;

  const keyMetadata: ApiKeyMetadata = {
    zdrOnly,
    scopePreset,
    allowedModels,
    redactSecrets,
    compactContext,
    cacheEnabled,
    ...(rateLimitRpd !== null ? { rateLimitRpd } : {}),
    ...(rateLimitTpd !== null ? { rateLimitTpd } : {}),
  };
  const serializedMetadata = serializeApiKeyMetadata(keyMetadata);

  const adminControls = await readAdminRuntimeControls();
  const activeKeyLimitOverride = adminControls.maxActiveKeysPerUserOverride;

  if (!actor.isDemo) {
    if (!databaseUrl) {
      return NextResponse.json({ error: 'Database unavailable.' }, { status: 503 });
    }
    const db = createNeonHttpDb(databaseUrl);
    const quotaCheck = await mintApiKeyInNeon(
      db,
      {
        id: keyId,
        name: keyName,
        start: visibleStart,
        key: keyHash,
        userId: actor.userId,
        rateLimitMax,
        expiresAt,
        metadata: serializedMetadata,
      },
      { activeKeyLimit: activeKeyLimitOverride },
    );
    if (!quotaCheck.ok) {
      return NextResponse.json(
        {
          error: quotaCheck.error,
          code: quotaCheck.code,
          limit: quotaCheck.limit,
          ...(quotaCheck.windowSeconds !== undefined
            ? { windowSeconds: quotaCheck.windowSeconds }
            : {}),
          ...(quotaCheck.retryAfterSeconds !== undefined
            ? { retryAfterSeconds: quotaCheck.retryAfterSeconds }
            : {}),
        },
        {
          status: quotaCheck.status,
          headers:
            quotaCheck.retryAfterSeconds !== undefined
              ? { 'Retry-After': String(quotaCheck.retryAfterSeconds) }
              : undefined,
        },
      );
    }
  } else {
    const existing = getDemoKeysStore().get(actor.userId) ?? [];
    const quotaCheck = checkDemoKeyMintQuota(
      actor.userId,
      existing,
      now.getTime(),
      activeKeyLimitOverride,
    );
    if (!quotaCheck.ok) {
      return NextResponse.json(
        {
          error: quotaCheck.error,
          code: quotaCheck.code,
          limit: quotaCheck.limit,
          ...(quotaCheck.windowSeconds !== undefined
            ? { windowSeconds: quotaCheck.windowSeconds }
            : {}),
          ...(quotaCheck.retryAfterSeconds !== undefined
            ? { retryAfterSeconds: quotaCheck.retryAfterSeconds }
            : {}),
        },
        {
          status: quotaCheck.status,
          headers:
            quotaCheck.retryAfterSeconds !== undefined
              ? { 'Retry-After': String(quotaCheck.retryAfterSeconds) }
              : undefined,
        },
      );
    }
    recordDemoKeyMint(actor.userId, now.getTime());
    const record: MaskedApiKeyRecord = {
      id: keyId,
      name: keyName,
      start: visibleStart,
      prefix: 'wsl_live_',
      enabled: true,
      createdAt: now.toISOString(),
      lastRequest: null,
      requestCount: 0,
      expiresAt: expiresAt ? expiresAt.toISOString() : null,
      rateLimitMax,
      rateLimitRpd,
      rateLimitTpd,
      zdrOnly,
      scopePreset,
      allowedModels: [...allowedModels],
      redactSecrets,
      compactContext,
      cacheEnabled,
    };
    getDemoKeysStore().set(actor.userId, [record, ...existing]);
  }

  return NextResponse.json(
    {
      id: keyId,
      name: keyName,
      start: visibleStart,
      prefix: 'wsl_live_',
      enabled: true,
      expiresAt: expiresAt ? expiresAt.toISOString() : null,
      rateLimitMax,
      rateLimitRpd,
      rateLimitTpd,
      zdrOnly,
      scopePreset,
      allowedModels: [...allowedModels],
      redactSecrets,
      compactContext,
      cacheEnabled,
      plaintextKey,
      createdAt: now.toISOString(),
    },
    { status: 201, headers: { 'Cache-Control': 'private, no-store' } },
  );
}

export async function PATCH(request: Request) {
  try {
    return withPrivateCacheHeaders(await handlePatch(request));
  } catch {
    return withPrivateCacheHeaders(
      NextResponse.json({ error: 'Unable to update API key.' }, { status: 500 }),
    );
  }
}

async function handlePatch(request: Request) {
  const requestUrl = new URL(request.url);
  const reqHeaders = await headers();
  const csrfError = await checkCookieMutationCsrf(request, reqHeaders, requestUrl);
  if (csrfError) return csrfError;

  const actor = await resolveCredentialActor(reqHeaders, {
    requestUrl,
    disableCookieCache: true,
  });
  if (!actor) {
    return NextResponse.json(
      { error: 'Authentication required.' },
      { status: 401, headers: await buildKeysUnauthorizedHeaders() },
    );
  }
  if (requiresEmailVerification(actor)) {
    return emailVerificationRequiredResponse();
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Malformed JSON body.' }, { status: 400 });
  }

  const parsed = PatchKeySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: 'Invalid API key update payload.' }, { status: 400 });
  }

  const now = new Date();
  const databaseUrl = await readRuntimeEnvVar('DATABASE_URL');

  if (!actor.isDemo) {
    if (!databaseUrl) {
      return NextResponse.json({ error: 'Database unavailable.' }, { status: 503 });
    }
    const db = createNeonHttpDb(databaseUrl);
    const existingRows = await db
      .select()
      .from(apikey)
      .where(
        and(
          eq(apikey.id, parsed.data.id),
          eq(apikey.userId, actor.userId),
          isNull(apikey.revokedAt),
        ),
      )
      .limit(1);
    const existing = existingRows[0];
    if (!existing) {
      return NextResponse.json({ error: 'API key not found.' }, { status: 404 });
    }

    if (parsed.data.action === 'rotate') {
      const rawSecretBytes = new Uint8Array(new ArrayBuffer(32));
      globalThis.crypto.getRandomValues(rawSecretBytes);
      const plaintextKey = `wsl_live_${bytesToBase64Url(rawSecretBytes)}`;
      const newHash = await sha256Hex(plaintextKey);
      const newStart = plaintextKey.slice(0, 15);

      const rotatedRows = await db
        .update(apikey)
        .set({
          key: newHash,
          start: newStart,
          updatedAt: now,
        })
        .where(
          and(
            eq(apikey.id, existing.id),
            eq(apikey.userId, actor.userId),
            eq(apikey.key, existing.key),
            isNull(apikey.revokedAt),
          ),
        )
        .returning({ id: apikey.id });

      if (rotatedRows.length !== 1) {
        return NextResponse.json(
          { error: 'API key was modified or revoked concurrently. Reload and retry.' },
          { status: 409, headers: { 'Cache-Control': 'private, no-store' } },
        );
      }

      await purgeKeyHashFromKv(existing.key);

      return NextResponse.json(
        {
          id: existing.id,
          start: newStart,
          plaintextKey,
          rotated: true,
          updatedAt: now.toISOString(),
        },
        { status: 200, headers: { 'Cache-Control': 'private, no-store' } },
      );
    }

    const prevMeta = parseApiKeyMetadata(existing.metadata);
    const prevScopePreset = getApiKeyScopePreset(prevMeta);
    const nextScopePreset: ApiKeyScopePreset =
      parsed.data.scopePreset !== undefined
        ? parsed.data.scopePreset
        : parsed.data.zdrOnly === false && prevScopePreset === 'zdr'
          ? 'all'
          : prevScopePreset;
    const nextAllowedModels =
      parsed.data.allowedModels !== undefined
        ? Array.from(new Set(parsed.data.allowedModels.map((s) => s.trim()).filter(Boolean)))
        : parsed.data.scopePreset !== undefined && parsed.data.scopePreset !== 'custom'
          ? []
          : [...getApiKeyAllowedModels(prevMeta)];
    if (nextScopePreset === 'custom' && !nextAllowedModels.length) {
      return NextResponse.json({ error: 'Select at least one model for a custom scope.' }, { status: 400 });
    }
    const nextZdrOnly =
      parsed.data.zdrOnly !== undefined
        ? parsed.data.zdrOnly || nextScopePreset === 'zdr'
        : isApiKeyZdrOnly(prevMeta) || nextScopePreset === 'zdr';
    const nextRpd =
      parsed.data.rateLimitRpd !== undefined
        ? parsed.data.rateLimitRpd
        : getApiKeyRpdLimit(prevMeta);
    const nextTpd =
      parsed.data.rateLimitTpd !== undefined
        ? parsed.data.rateLimitTpd
        : getApiKeyTpdLimit(prevMeta);

    const nextMetadata: ApiKeyMetadata = {
      ...prevMeta,
      zdrOnly: nextZdrOnly,
      scopePreset: nextScopePreset,
      allowedModels: nextAllowedModels,
      redactSecrets:
        parsed.data.redactSecrets !== undefined
          ? parsed.data.redactSecrets
          : isApiKeyRedactEnabled(prevMeta),
      compactContext:
        parsed.data.compactContext !== undefined
          ? parsed.data.compactContext
          : isApiKeyCompactEnabled(prevMeta),
      cacheEnabled:
        parsed.data.cacheEnabled !== undefined
          ? parsed.data.cacheEnabled
          : isApiKeyCacheEnabled(prevMeta),
    };
    if (nextRpd !== null) {
      (nextMetadata as Record<string, unknown>).rateLimitRpd = nextRpd;
    } else {
      delete (nextMetadata as Record<string, unknown>).rateLimitRpd;
    }
    if (nextTpd !== null) {
      (nextMetadata as Record<string, unknown>).rateLimitTpd = nextTpd;
    } else {
      delete (nextMetadata as Record<string, unknown>).rateLimitTpd;
    }

    const nextName = parsed.data.name ?? existing.name ?? 'Wireseal Key';
    const nextEnabled = parsed.data.enabled ?? existing.enabled;
    const nextRpm = parsed.data.rateLimitMax ?? existing.rateLimitMax ?? DEFAULT_USER_API_KEY_RPM;

    const adminControls = await readAdminRuntimeControls();
    const update = await updateApiKeyInNeon(
      db,
      existing,
      {
        name: nextName,
        enabled: nextEnabled,
        rateLimitMax: nextRpm,
        metadata: serializeApiKeyMetadata(nextMetadata),
        updatedAt: now,
      },
      { activeKeyLimit: adminControls.maxActiveKeysPerUserOverride },
    );
    if (!update.ok) {
      return NextResponse.json(
        { error: update.error, code: update.code, limit: update.limit },
        { status: update.status },
      );
    }
    const updatedRows = update.rows;
    if (updatedRows.length !== 1) {
      return NextResponse.json(
        { error: 'API key was modified or revoked concurrently. Reload and retry.' },
        { status: 409, headers: { 'Cache-Control': 'private, no-store' } },
      );
    }

    await purgeKeyHashFromKv(existing.key, nextEnabled);

    return NextResponse.json(
      {
        key: {
          id: existing.id,
          name: nextName,
          start: existing.start ?? 'wsl_live_',
          prefix: existing.prefix,
          enabled: nextEnabled,
          createdAt: existing.createdAt.toISOString(),
          lastRequest: existing.lastRequest ? existing.lastRequest.toISOString() : null,
          requestCount: existing.requestCount,
          expiresAt: existing.expiresAt ? existing.expiresAt.toISOString() : null,
          rateLimitMax: nextRpm,
          rateLimitRpd: nextRpd,
          rateLimitTpd: nextTpd,
          zdrOnly: nextZdrOnly,
          scopePreset: nextScopePreset,
          allowedModels: nextAllowedModels,
          redactSecrets: Boolean(nextMetadata.redactSecrets),
          compactContext: Boolean(nextMetadata.compactContext),
          cacheEnabled: Boolean(nextMetadata.cacheEnabled),
        },
      },
      { status: 200, headers: { 'Cache-Control': 'private, no-store' } },
    );
  }

  // Demo mode PATCH
  const demoList = getDemoKeysStore().get(actor.userId) ?? [];
  const idx = demoList.findIndex((item) => item.id === parsed.data.id);
  if (idx === -1) {
    return NextResponse.json({ error: 'API key not found.' }, { status: 404 });
  }
  const current = demoList[idx]!;
  if (parsed.data.action === 'rotate') {
    const rawSecretBytes = new Uint8Array(new ArrayBuffer(32));
    globalThis.crypto.getRandomValues(rawSecretBytes);
    const plaintextKey = `wsl_live_${bytesToBase64Url(rawSecretBytes)}`;
    const newStart = plaintextKey.slice(0, 15);
    const next = [...demoList];
    next[idx] = { ...current, start: newStart };
    getDemoKeysStore().set(actor.userId, next);
    return NextResponse.json(
      { id: current.id, start: newStart, plaintextKey, rotated: true, updatedAt: now.toISOString() },
      { status: 200, headers: { 'Cache-Control': 'private, no-store' } },
    );
  }
  const prevDemoScopePreset: ApiKeyScopePreset = current.scopePreset ?? 'all';
  const nextDemoScopePreset: ApiKeyScopePreset =
    parsed.data.scopePreset !== undefined
      ? parsed.data.scopePreset
      : parsed.data.zdrOnly === false && prevDemoScopePreset === 'zdr'
        ? 'all'
        : prevDemoScopePreset;
  const nextDemoZdrOnly =
    parsed.data.zdrOnly !== undefined
      ? parsed.data.zdrOnly || nextDemoScopePreset === 'zdr'
      : Boolean(current.zdrOnly) || nextDemoScopePreset === 'zdr';
  const nextDemoAllowedModels =
    parsed.data.allowedModels !== undefined
      ? Array.from(new Set(parsed.data.allowedModels.map((s) => s.trim()).filter(Boolean)))
      : parsed.data.scopePreset !== undefined && parsed.data.scopePreset !== 'custom'
        ? []
        : current.allowedModels;
  if (nextDemoScopePreset === 'custom' && !nextDemoAllowedModels?.length) {
    return NextResponse.json({ error: 'Select at least one model for a custom scope.' }, { status: 400 });
  }
  const nextDemoEnabled = parsed.data.enabled ?? current.enabled;
  if (!current.enabled && nextDemoEnabled === true) {
    const adminControls = await readAdminRuntimeControls();
    const capCheck = checkDemoActiveKeyCap(
      demoList,
      now.getTime(),
      adminControls.maxActiveKeysPerUserOverride,
    );
    if (!capCheck.ok) {
      return NextResponse.json(
        { error: capCheck.error, code: capCheck.code, limit: capCheck.limit },
        { status: capCheck.status },
      );
    }
  }
  const updated: MaskedApiKeyRecord = {
    ...current,
    name: parsed.data.name ?? current.name,
    enabled: nextDemoEnabled,
    rateLimitMax: parsed.data.rateLimitMax ?? current.rateLimitMax,
    rateLimitRpd:
      parsed.data.rateLimitRpd !== undefined ? parsed.data.rateLimitRpd : (current.rateLimitRpd ?? null),
    rateLimitTpd:
      parsed.data.rateLimitTpd !== undefined ? parsed.data.rateLimitTpd : (current.rateLimitTpd ?? null),
    zdrOnly: nextDemoZdrOnly,
    scopePreset: nextDemoScopePreset,
    allowedModels: nextDemoAllowedModels,
    redactSecrets: parsed.data.redactSecrets ?? current.redactSecrets,
    compactContext: parsed.data.compactContext ?? current.compactContext,
    cacheEnabled: parsed.data.cacheEnabled ?? current.cacheEnabled,
  };
  const next = [...demoList];
  next[idx] = updated;
  getDemoKeysStore().set(actor.userId, next);
  return NextResponse.json(
    { key: updated },
    { status: 200, headers: { 'Cache-Control': 'private, no-store' } },
  );
}

export async function DELETE(request: Request) {
  try {
    return withPrivateCacheHeaders(await handleDelete(request));
  } catch {
    return withPrivateCacheHeaders(
      NextResponse.json({ error: 'Unable to revoke API key.' }, { status: 500 }),
    );
  }
}

async function handleDelete(request: Request) {
  const requestUrl = new URL(request.url);
  const reqHeaders = await headers();
  const csrfError = await checkCookieMutationCsrf(request, reqHeaders, requestUrl);
  if (csrfError) return csrfError;

  const actor = await resolveCredentialActor(reqHeaders, {
    requestUrl,
    disableCookieCache: true,
  });
  if (!actor) {
    return NextResponse.json(
      { error: 'Authentication required.' },
      { status: 401, headers: await buildKeysUnauthorizedHeaders() },
    );
  }
  if (requiresEmailVerification(actor)) {
    return emailVerificationRequiredResponse();
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Malformed JSON body.' }, { status: 400 });
  }

  const parsed = DeleteKeySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: 'Key id is required.' }, { status: 400 });
  }

  let kvPurged = false;
  const databaseUrl = await readRuntimeEnvVar('DATABASE_URL');

  if (!actor.isDemo) {
    if (!databaseUrl) {
      return NextResponse.json({ error: 'Database unavailable.' }, { status: 503 });
    }
    const db = createNeonHttpDb(databaseUrl);
    const revokedRows = await db
      .update(apikey)
      .set({ enabled: false, revokedAt: new Date(), updatedAt: new Date() })
      .where(
        and(
          eq(apikey.id, parsed.data.id),
          eq(apikey.userId, actor.userId),
          isNull(apikey.revokedAt),
        ),
      )
      .returning({ keyHash: apikey.key });

    const record = revokedRows[0];
    if (!record) {
      return NextResponse.json({ error: 'API key not found.' }, { status: 404 });
    }

    kvPurged = await purgeKeyHashFromKv(record.keyHash);
  } else {
    const existing = getDemoKeysStore().get(actor.userId) ?? [];
    getDemoKeysStore().set(
      actor.userId,
      existing.filter((item) => item.id !== parsed.data.id),
    );
    kvPurged = true;
  }

  return NextResponse.json(
    { revoked: true, id: parsed.data.id, kvPurged },
    { headers: { 'Cache-Control': 'private, no-store' } },
  );
}

export function HEAD() {
  return withPrivateCacheHeaders(new NextResponse(null, { status: 200 }));
}

export function OPTIONS() {
  return withPrivateCacheHeaders(
    new NextResponse(null, {
      status: 204,
      headers: {
        Allow: 'GET, HEAD, POST, PATCH, DELETE, OPTIONS',
      },
    }),
  );
}
