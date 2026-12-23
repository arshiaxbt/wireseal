// SPDX-License-Identifier: AGPL-3.0-only
import {
  detectProviderFromKeyPrefix,
  generateReceiptId,
  MEDIA_MODELS,
  parseCloudflareByokCredential,
  PROVIDER_METADATA,
  resolveMediaModelOrAlias,
  WIRESEAL_HEADERS,
  type MediaModality,
  type MediaUpstreamRoute,
  type QuotaSource,
  type UpstreamProviderId,
  type WiresealMediaModel,
} from '@wireseal/shared';
import { Hono, type Context } from 'hono';
import { resolveReceiptStore, safeWaitUntil, type AppEnv } from '../env.js';
import {
  authenticateRequest,
  incrementApiKeyUsageAsync,
  resolveAllUserProviderCredentials,
  type AuthenticatedPrincipal,
  type ResolvedProviderCredential,
} from '../lib/auth.js';
import { readBoundedRequestText } from '../lib/body-limit.js';
import {
  BALANCE_EXHAUSTED_COOLDOWN_REASON,
  BALANCE_EXHAUSTED_COOLDOWN_SECONDS,
  getActiveProviderCooldowns,
  setProviderCooldown,
} from '../lib/quota-do.js';
import {
  buildWiresealHeaders,
  createSignedWiresealReceipt,
  parseReceiptPersistSampleRate,
  persistReceiptIfRequested,
  shouldPersistReceiptForRequest,
  writeUsageAnalyticsPoint,
} from '../lib/receipt-stream.js';
import { SigningKeyUnavailableError } from '../lib/signing.js';
import { parseRetryAfterSeconds } from '../lib/upstreams/types.js';

const DEFAULT_MEDIA_TIMEOUT_MS = 45_000;
const CARTESIA_API_VERSION = '2026-08-14';
const MAX_MEDIA_UPLOAD_BYTES = 25 * 1024 * 1024; // 25 MiB cap for STT uploads
const ASSEMBLYAI_POLL_MAX_ATTEMPTS = 8;
const ASSEMBLYAI_POLL_INTERVAL_MS = 1_500;
const ASSEMBLYAI_POLL_DEADLINE_MS = 15_000;

const GENERIC_OPENAI_TTS_VOICES = new Set([
  'alloy',
  'echo',
  'fable',
  'onyx',
  'nova',
  'shimmer',
]);

const NON_OPENAI_TTS_PROVIDERS = new Set<UpstreamProviderId>([
  'cartesia',
  'elevenlabs',
  'google-ai-studio',
  'inworld',
]);

const DECISION_ALLOWED_EXTRAS_BY_PROVIDER: Readonly<
  Record<
    'google-ai-studio' | 'openrouter' | 'pollinations-byop' | 'nvidia-nim' | 'cloudflare-workers-ai',
    ReadonlySet<string>
  >
> = {
  'google-ai-studio': new Set([
    'system_instruction',
    'safety_settings',
    'generation_config',
    'metadata',
  ]),
  openrouter: new Set([
    'provider',
    'transforms',
    'route',
    'user',
    'usage',
    'metadata',
    'system_prompt',
    'instructions',
    'temperature',
    'seed',
  ]),
  'pollinations-byop': new Set([
    'seed',
    'private',
    'system_prompt',
    'instructions',
    'temperature',
    'metadata',
  ]),
  'nvidia-nim': new Set([
    'system_prompt',
    'instructions',
    'temperature',
    'seed',
    'truncate',
    'user',
    'metadata',
  ]),
  'cloudflare-workers-ai': new Set([
    'system_prompt',
    'instructions',
    'temperature',
    'seed',
  ]),
};

function filterDecisionExtrasForProvider(
  extras: Readonly<Record<string, unknown>>,
  provider: keyof typeof DECISION_ALLOWED_EXTRAS_BY_PROVIDER,
): Record<string, unknown> {
  const allowed = DECISION_ALLOWED_EXTRAS_BY_PROVIDER[provider];
  const filtered: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(extras)) {
    if (allowed.has(key) && value !== undefined) {
      filtered[key] = value;
    }
  }
  return filtered;
}

interface MediaCandidate {
  readonly model: WiresealMediaModel;
  readonly route: MediaUpstreamRoute;
  readonly apiKey: string;
  readonly keyLabel: string;
  readonly quotaSource: QuotaSource;
}

interface MediaUpstreamOutput {
  readonly body: Uint8Array;
  readonly contentType: string;
  readonly upstreamOrigin: string;
  readonly upstreamRequestId: string | null;
  readonly extraHeaders?: Readonly<Record<string, string>>;
}

class MediaUpstreamError extends Error {
  readonly status: number;
  readonly provider: UpstreamProviderId;
  readonly code: string;
  readonly retryAfterSeconds: number | null;
  readonly retryAfterHeader: string | null;

  constructor(opts: {
    status: number;
    message: string;
    provider: UpstreamProviderId;
    code?: string;
    retryAfterSeconds?: number | null;
    retryAfterHeader?: string | null;
  }) {
    super(opts.message);
    this.name = 'MediaUpstreamError';
    this.status = opts.status;
    this.provider = opts.provider;
    this.code = opts.code ?? 'upstream_error';
    this.retryAfterSeconds = opts.retryAfterSeconds ?? null;
    this.retryAfterHeader = opts.retryAfterHeader ?? null;
  }
}

async function sha256BytesHex(bytes: Uint8Array): Promise<string> {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const digest = await crypto.subtle.digest('SHA-256', copy.buffer);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function uint8ToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

function base64ToUint8(b64: string): Uint8Array {
  const binary = atob(b64.replace(/\s+/g, ''));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function wrapPcm16MonoAsWav(pcm: Uint8Array, sampleRate = 24000): Uint8Array {
  const numChannels = 1;
  const bitsPerSample = 16;
  const byteRate = (sampleRate * numChannels * bitsPerSample) / 8;
  const blockAlign = (numChannels * bitsPerSample) / 8;
  const wav = new Uint8Array(44 + pcm.byteLength);
  const view = new DataView(wav.buffer);
  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) wav[offset + i] = str.charCodeAt(i);
  };
  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + pcm.byteLength, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitsPerSample, true);
  writeStr(36, 'data');
  view.setUint32(40, pcm.byteLength, true);
  wav.set(pcm, 44);
  return wav;
}

function scrubSecret(text: string, secret: string): string {
  const trimmed = secret.trim();
  if (!trimmed || trimmed.length < 6) return text;
  return text.split(trimmed).join('[REDACTED]');
}

function parseSizeDimensions(size?: string): { width: number; height: number } {
  if (typeof size === 'string') {
    const m = /^(\d{3,4})x(\d{3,4})$/i.exec(size.trim());
    if (m) {
      return {
        width: Math.max(256, Math.min(2048, Number(m[1]))),
        height: Math.max(256, Math.min(2048, Number(m[2]))),
      };
    }
  }
  return { width: 1024, height: 1024 };
}

function isFailoverStatus(status: number): boolean {
  return (
    status === 402 ||
    status === 408 ||
    status === 429 ||
    status === 500 ||
    status === 502 ||
    status === 503 ||
    status === 504
  );
}

async function fetchWithTimeout(
  fetchImpl: typeof globalThis.fetch,
  url: string,
  init: RequestInit,
  timeoutMs = DEFAULT_MEDIA_TIMEOUT_MS,
): Promise<Response> {
  const controller = new AbortController();
  const parentSignal = init.signal;
  const onParentAbort = () => controller.abort();
  if (parentSignal) {
    if (parentSignal.aborted) {
      controller.abort();
    } else {
      parentSignal.addEventListener('abort', onParentAbort, { once: true });
    }
  }
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetchImpl(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
    if (parentSignal) {
      parentSignal.removeEventListener('abort', onParentAbort);
    }
  }
}

async function sleepWithAbort(
  ms: number,
  sleepImpl: (ms: number) => Promise<void>,
  signal?: AbortSignal,
): Promise<boolean> {
  if (signal?.aborted) return false;
  if (!signal) {
    await sleepImpl(ms);
    return true;
  }
  let aborted = false;
  await new Promise<void>((resolve) => {
    const onAbort = () => {
      aborted = true;
      resolve();
    };
    signal.addEventListener('abort', onAbort, { once: true });
    void sleepImpl(ms).then(
      () => {
        signal.removeEventListener('abort', onAbort);
        resolve();
      },
      () => {
        signal.removeEventListener('abort', onAbort);
        resolve();
      },
    );
  });
  return !aborted && !signal.aborted;
}

function normalizeCloudflareEmbeddingInputs(
  rawInput: unknown,
  provider: UpstreamProviderId,
): string[] {
  if (typeof rawInput === 'string') {
    if (rawInput.length === 0) {
      throw new MediaUpstreamError({
        status: 400,
        provider,
        code: 'invalid_embeddings_input',
        message: 'Cloudflare Workers AI embeddings require a non-empty string or string[] input.',
      });
    }
    return [rawInput];
  }
  if (Array.isArray(rawInput)) {
    if (rawInput.length === 0) {
      throw new MediaUpstreamError({
        status: 400,
        provider,
        code: 'invalid_embeddings_input',
        message: 'Cloudflare Workers AI embeddings require a non-empty string[] input.',
      });
    }
    const out: string[] = [];
    for (const item of rawInput) {
      if (typeof item === 'string') {
        out.push(item);
      } else if (
        item &&
        typeof item === 'object' &&
        !Array.isArray(item) &&
        typeof (item as { text?: unknown }).text === 'string'
      ) {
        out.push((item as { text: string }).text);
      } else {
        throw new MediaUpstreamError({
          status: 400,
          provider,
          code: 'invalid_embeddings_input',
          message:
            'Cloudflare Workers AI embeddings only accept string or string[] text inputs.',
        });
      }
    }
    return out;
  }
  if (
    rawInput &&
    typeof rawInput === 'object' &&
    typeof (rawInput as { text?: unknown }).text === 'string'
  ) {
    return [(rawInput as { text: string }).text];
  }
  throw new MediaUpstreamError({
    status: 400,
    provider,
    code: 'invalid_embeddings_input',
    message: 'Cloudflare Workers AI embeddings only accept string or string[] text inputs.',
  });
}

function inferExplicitMediaProvider(options: {
  readonly explicitKey: string;
  readonly explicitProviderRaw: string;
  readonly resolvedModel: WiresealMediaModel;
}): UpstreamProviderId | null {
  const { explicitKey, explicitProviderRaw, resolvedModel } = options;
  if (explicitProviderRaw && explicitProviderRaw in PROVIDER_METADATA) {
    return explicitProviderRaw as UpstreamProviderId;
  }

  const resolvedProviders = new Set(resolvedModel.routes.map((r) => r.provider));
  const detected = detectProviderFromKeyPrefix(explicitKey);

  // Scope ambiguous `sk_...` prefix inference strictly to `resolved.model.routes`:
  // ElevenLabs API keys share the `sk_...` prefix with Pollinations BYOP.
  // If the requested model routes to `elevenlabs` and NOT `pollinations-byop`,
  // route `sk_...` to `elevenlabs` instead of colliding with Pollinations BYOP.
  if (
    detected === 'pollinations-byop' &&
    explicitKey.startsWith('sk_') &&
    !resolvedProviders.has('pollinations-byop') &&
    resolvedProviders.has('elevenlabs')
  ) {
    return 'elevenlabs';
  }

  if (detected) {
    return detected;
  }

  return resolvedModel.routes[0]?.provider ?? null;
}

async function readJsonMediaBody(
  c: Context<AppEnv>,
): Promise<
  | { readonly ok: true; readonly text: string; readonly parsed: Record<string, unknown> }
  | { readonly ok: false; readonly response: Response }
> {
  const bodyResult = await readBoundedRequestText(c);
  if (!bodyResult.ok) {
    const status = bodyResult.reason === 'too_large' ? 413 : 400;
    const message =
      bodyResult.reason === 'too_large'
        ? 'Request payload exceeds maximum 8 MiB limit.'
        : 'Failed to read request body.';
    return {
      ok: false,
      response: c.json(
        { error: { message, type: 'invalid_request_error', code: bodyResult.reason } },
        status,
      ),
    };
  }
  try {
    const parsed = JSON.parse(bodyResult.text) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return {
        ok: false,
        response: c.json(
          { error: { message: 'Expected a JSON object body.', type: 'invalid_request_error', code: 'invalid_json' } },
          400,
        ),
      };
    }
    return { ok: true, text: bodyResult.text, parsed };
  } catch {
    return {
      ok: false,
      response: c.json(
        { error: { message: 'Invalid JSON request body.', type: 'invalid_request_error', code: 'invalid_json' } },
        400,
      ),
    };
  }
}

async function buildMediaCandidates(options: {
  readonly c: Context<AppEnv>;
  readonly requestedModel: string;
  readonly expectedModalities: readonly MediaModality[];
  readonly userId: string;
  readonly zdrOnly: boolean;
  readonly allowFallback: boolean;
}): Promise<
  | { readonly ok: true; readonly candidates: readonly MediaCandidate[] }
  | { readonly ok: false; readonly status: 400 | 401 | 404; readonly code: string; readonly message: string }
> {
  const { c, requestedModel, expectedModalities, zdrOnly, allowFallback } = options;
  const resolved = resolveMediaModelOrAlias(requestedModel);
  if (!resolved) {
    return {
      ok: false,
      status: 404,
      code: 'model_not_found',
      message: `Unknown Wireseal media model "${requestedModel}". Query GET /v1/models?include_media=true for live 2026 models.`,
    };
  }

  if (!expectedModalities.includes(resolved.model.modality)) {
    return {
      ok: false,
      status: 400,
      code: 'invalid_modality_for_endpoint',
      message: `Model "${resolved.model.id}" (${resolved.model.modality}) belongs to ${resolved.model.endpoint}, not ${c.req.path}.`,
    };
  }

  const runtime = c.get('runtime');
  const nowMs = runtime.now();
  const explicitKey = c.req.header(WIRESEAL_HEADERS.PROVIDER_KEY)?.trim() || '';
  const explicitProviderRaw = c.req.header('x-wireseal-provider')?.trim().toLowerCase() || '';

  const targetModels: WiresealMediaModel[] = [resolved.model];
  if (resolved.alias) {
    for (const fbId of resolved.alias.fallbackModelIds) {
      const fb = MEDIA_MODELS.find((m) => m.id === fbId);
      if (fb && expectedModalities.includes(fb.modality) && !targetModels.some((m) => m.id === fb.id)) {
        targetModels.push(fb);
      }
    }
  } else if (allowFallback) {
    for (const sibling of MEDIA_MODELS) {
      if (
        expectedModalities.includes(sibling.modality) &&
        !targetModels.some((m) => m.id === sibling.id)
      ) {
        targetModels.push(sibling);
      }
    }
  }

  const credsByProvider = new Map<UpstreamProviderId, ResolvedProviderCredential[]>();

  if (explicitKey) {
    const inferred = inferExplicitMediaProvider({
      explicitKey,
      explicitProviderRaw,
      resolvedModel: resolved.model,
    });
    if (inferred === 'pollinations-byop' && explicitKey.startsWith('pk_')) {
      return {
        ok: false,
        status: 401,
        code: 'invalid_pollinations_key_type',
        message:
          'Pollinations BYOP requires a secret user token (sk_...) sent via Authorization: Bearer; publishable pk_ keys are rejected.',
      };
    }
    if (inferred) {
      credsByProvider.set(inferred, [
        { provider: inferred, keyLabel: 'header', apiKey: explicitKey, quotaSource: 'byok' },
      ]);
    }
  } else {
    const authPrincipal = {
      userId: options.userId,
      apiKeyId: 'media',
      apiKeyPrefix: 'wsl_live_',
      zdrOnly,
      isPlayground: false,
      isLiveProof: false,
    };
    const allCreds = await resolveAllUserProviderCredentials({
      principal: authPrincipal,
      env: c.env,
      nowMs,
      onBackgroundWrite: (p) => safeWaitUntil(c, p),
      runtimeResolver: runtime.resolveProviderCredential,
      runtimeListResolver: runtime.resolveUserCredentials,
    });
    for (const [provider, list] of allCreds.entries()) {
      credsByProvider.set(provider, [...list]);
    }
  }

  const cooldowns = await getActiveProviderCooldowns(c.env, {
    userId: options.userId,
    nowMs,
  }).catch(() => []);
  const cooledSet = new Set(cooldowns.map((cd) => `${cd.provider}:${cd.keyLabel}`));

  const healthy: MediaCandidate[] = [];
  const cooled: MediaCandidate[] = [];

  for (const model of targetModels) {
    const sortedRoutes = [...model.routes].sort((a, b) => a.priority - b.priority);
    for (const route of sortedRoutes) {
      if (zdrOnly && route.privacyPolicy !== 'zdr') continue;
      if (explicitProviderRaw && route.provider !== explicitProviderRaw && !resolved.alias) continue;
      const creds = credsByProvider.get(route.provider);
      if (!creds || creds.length === 0) continue;
      for (const cred of creds) {
        const candidate: MediaCandidate = {
          model,
          route,
          apiKey: cred.apiKey,
          keyLabel: cred.keyLabel,
          quotaSource: cred.quotaSource,
        };
        if (cooledSet.has(`${route.provider}:${cred.keyLabel}`)) {
          cooled.push(candidate);
        } else {
          healthy.push(candidate);
        }
      }
    }
  }

  const candidates = [...healthy, ...cooled];
  if (candidates.length === 0) {
    const neededProviders = [
      ...new Set(targetModels.flatMap((m) => m.routes.map((r) => PROVIDER_METADATA[r.provider].name))),
    ].join(', ');
    return {
      ok: false,
      status: 401,
      code: 'missing_provider_credential',
      message: `No connected free credential found for "${resolved.model.id}". Connect one of [${neededProviders}] in /keys or send ${WIRESEAL_HEADERS.PROVIDER_KEY}.`,
    };
  }

  return { ok: true, candidates };
}

async function requireMediaAuth(
  c: Context<AppEnv>,
): Promise<
  | { readonly ok: true; readonly principal: AuthenticatedPrincipal; readonly startMs: number }
  | { readonly ok: false; readonly response: Response }
> {
  const startMs = c.get('runtime').now();
  const auth = await authenticateRequest(c);
  if (!auth.ok) {
    return {
      ok: false,
      response: c.json(
        { error: { message: auth.message, type: 'authentication_error', code: auth.code } },
        auth.status,
      ),
    };
  }
  return { ok: true, principal: auth.principal, startMs };
}

async function runMediaPipeline(options: {
  readonly c: Context<AppEnv>;
  readonly principal: AuthenticatedPrincipal;
  readonly startMs: number;
  readonly requestedModel: string;
  readonly expectedModalities: readonly MediaModality[];
  readonly requestBytes: Uint8Array;
  readonly invoker: (candidate: MediaCandidate) => Promise<MediaUpstreamOutput>;
}): Promise<Response> {
  const { c, principal, startMs, requestedModel, expectedModalities, requestBytes, invoker } = options;
  const runtime = c.get('runtime');
  const zdrOnly =
    principal.zdrOnly || c.req.header(WIRESEAL_HEADERS.ZDR_ONLY)?.toLowerCase() === 'true';
  const allowFallback =
    c.req.header(WIRESEAL_HEADERS.ALLOW_FALLBACK)?.toLowerCase() === 'true';

  const plan = await buildMediaCandidates({
    c,
    requestedModel,
    expectedModalities,
    userId: principal.userId,
    zdrOnly,
    allowFallback,
  });
  if (!plan.ok) {
    return c.json(
      {
        error: {
          message: plan.message,
          type: plan.status === 401 ? 'authentication_error' : 'invalid_request_error',
          code: plan.code,
        },
      },
      plan.status,
    );
  }

  const attemptedProviders: string[] = [];
  let failoverCount = 0;
  let lastFailoverReason: string | undefined;
  let lastError: MediaUpstreamError | null = null;

  for (let i = 0; i < plan.candidates.length; i++) {
    const candidate = plan.candidates[i]!;
    attemptedProviders.push(candidate.route.provider);

    try {
      if (
        candidate.route.provider === 'pollinations-byop' &&
        candidate.apiKey.trim().startsWith('pk_')
      ) {
        throw new MediaUpstreamError({
          status: 401,
          provider: 'pollinations-byop',
          code: 'invalid_pollinations_key_type',
          message:
            'Pollinations BYOP requires a secret user token (sk_...) sent via Authorization: Bearer; publishable pk_ keys are rejected.',
        });
      }

      const output = await invoker(candidate);
      const endMs = runtime.now();
      const latencyMs = Math.max(1, endMs - startMs);
      const receiptId = generateReceiptId();
      const [requestSha256, responseSha256] = await Promise.all([
        sha256BytesHex(requestBytes),
        sha256BytesHex(output.body),
      ]);

      let signedReceipt;
      try {
        signedReceipt = await createSignedWiresealReceipt({
          env: c.env,
          receiptId,
          modelRequested: requestedModel,
          modelServed: candidate.model.id,
          upstreamProvider: candidate.route.provider,
          upstreamRequestId: output.upstreamRequestId,
          proofTier: 'T1-Audited',
          quotaSource: candidate.quotaSource,
          stream: false,
          requestSha256,
          responseSha256,
          promptTokens: null,
          completionTokens: null,
          ttftMs: latencyMs,
          latencyMs,
          issuedAtIso: new Date(endMs).toISOString(),
          upstreamOrigin: output.upstreamOrigin,
          upstreamModelRequested: candidate.route.upstreamModelId,
          upstreamModelReturned: candidate.route.upstreamModelId,
          silentSwapDetected: false,
          toolCallSafety: 'no-tools',
          zdrEnforced: zdrOnly || candidate.route.privacyPolicy === 'zdr',
          privacyPolicy: candidate.route.privacyPolicy,
          failoverCount,
          ...(lastFailoverReason ? { failoverReason: lastFailoverReason } : {}),
          attemptedProviders,
        });
      } catch (signErr) {
        if (signErr instanceof SigningKeyUnavailableError) {
          return c.json(
            {
              error: {
                message: signErr.message,
                type: 'server_error',
                code: 'signing_key_unavailable',
              },
            },
            503,
          );
        }
        throw signErr;
      }

      const store = resolveReceiptStore(c.env, runtime.receiptStore);
      const shouldPersist = shouldPersistReceiptForRequest({
        headers: c.req.raw.headers,
        isPlayground: principal.isPlayground,
        isLiveProof: principal.isLiveProof,
        receiptId,
        sampleRate: parseReceiptPersistSampleRate(c.env.RECEIPT_PERSIST_SAMPLE_RATE),
      });
      if (shouldPersist) {
        safeWaitUntil(
          c,
          persistReceiptIfRequested({
            shouldPersist: true,
            receiptStore: store,
            receipt: signedReceipt,
          }),
        );
      }
      safeWaitUntil(
        c,
        incrementApiKeyUsageAsync({
          env: c.env,
          apiKeyId: principal.apiKeyId,
          userId: principal.userId,
          nowMs: endMs,
        }),
      );
      writeUsageAnalyticsPoint(c.env.USAGE_AE, {
        userId: principal.userId,
        protocol: 'openai',
        modelRequested: requestedModel,
        modelServed: candidate.model.id,
        upstreamProvider: candidate.route.provider,
        quotaSource: candidate.quotaSource,
        status: 200,
        stream: false,
        promptTokens: 0,
        completionTokens: 0,
        ttftMs: latencyMs,
        latencyMs,
      });

      const wiresealHeaders = buildWiresealHeaders({
        receiptId,
        modelRequested: requestedModel,
        modelServed: candidate.model.id,
        upstreamProvider: candidate.route.provider,
        upstreamRequestId: output.upstreamRequestId,
        proofTier: 'T1-Audited',
        quotaSource: candidate.quotaSource,
        failoverCount,
        ...(lastFailoverReason ? { failoverReason: lastFailoverReason } : {}),
        attemptedProviders,
        zdrEnforced: zdrOnly || candidate.route.privacyPolicy === 'zdr',
        toolCallSafety: 'no-tools',
        silentSwapDetected: false,
        signature: signedReceipt.signature,
      });

      const responseBytes = new Uint8Array(output.body.byteLength);
      responseBytes.set(output.body);
      return new Response(responseBytes.buffer, {
        status: 200,
        headers: {
          'Content-Type': output.contentType,
          ...wiresealHeaders,
          ...(output.extraHeaders ?? {}),
        },
      });
    } catch (err) {
      if (err instanceof SigningKeyUnavailableError) {
        return c.json(
          {
            error: {
              message: err.message,
              type: 'server_error',
              code: 'signing_key_unavailable',
            },
          },
          503,
        );
      }
      const mediaErr =
        err instanceof MediaUpstreamError
          ? err
          : new MediaUpstreamError({
              status: 502,
              message: err instanceof Error ? err.message : 'Upstream media call failed.',
              provider: candidate.route.provider,
            });
      lastError = mediaErr;

      if (mediaErr.status === 402 || mediaErr.status === 429) {
        const is402 = mediaErr.status === 402;
        const durationSeconds = is402
          ? BALANCE_EXHAUSTED_COOLDOWN_SECONDS
          : Math.max(15, Math.min(300, mediaErr.retryAfterSeconds ?? 60));
        lastFailoverReason = is402 ? BALANCE_EXHAUSTED_COOLDOWN_REASON : 'upstream_429_rate_limited';
        safeWaitUntil(
          c,
          setProviderCooldown(c.env, {
            userId: principal.userId,
            provider: candidate.route.provider,
            keyLabel: candidate.keyLabel,
            durationSeconds,
            reason: lastFailoverReason,
            nowMs: runtime.now(),
          }).catch(() => {}),
        );
      } else {
        lastFailoverReason = `upstream_${mediaErr.status}`;
      }

      if (i < plan.candidates.length - 1 && isFailoverStatus(mediaErr.status)) {
        failoverCount++;
        continue;
      }
      break;
    }
  }

  const rawErrStatus = lastError?.status ?? 502;
  const errStatus = (
    rawErrStatus === 400 ||
    rawErrStatus === 401 ||
    rawErrStatus === 402 ||
    rawErrStatus === 403 ||
    rawErrStatus === 404 ||
    rawErrStatus === 408 ||
    rawErrStatus === 422 ||
    rawErrStatus === 429 ||
    rawErrStatus === 500 ||
    rawErrStatus === 502 ||
    rawErrStatus === 503 ||
    rawErrStatus === 504
      ? rawErrStatus
      : rawErrStatus >= 500
        ? 502
        : 400
  ) as 400 | 401 | 402 | 403 | 404 | 408 | 422 | 429 | 500 | 502 | 503 | 504;

  const errHeaders: Record<string, string> = {};
  if (errStatus === 429) {
    if (
      lastError?.retryAfterSeconds !== null &&
      lastError?.retryAfterSeconds !== undefined &&
      Number.isFinite(lastError.retryAfterSeconds) &&
      lastError.retryAfterSeconds > 0
    ) {
      errHeaders['Retry-After'] = String(Math.ceil(lastError.retryAfterSeconds));
    } else if (lastError?.retryAfterHeader && lastError.retryAfterHeader.trim().length > 0) {
      errHeaders['Retry-After'] = lastError.retryAfterHeader.trim();
    }
  }

  return c.json(
    {
      error: {
        message: lastError?.message ?? 'All media upstream routes failed.',
        type:
          errStatus === 429
            ? 'rate_limit_error'
            : errStatus === 401
              ? 'authentication_error'
              : 'upstream_error',
        code: lastError?.code ?? 'upstream_failed',
        provider: lastError?.provider ?? null,
        attempted_providers: attemptedProviders,
      },
    },
    errStatus,
    errHeaders,
  );
}

async function assertUpstreamOk(
  res: Response,
  provider: UpstreamProviderId,
  apiKey: string,
): Promise<void> {
  if (res.ok) return;
  const rawErr = await res.text().catch(() => '');
  const cleanErr = scrubSecret(rawErr, apiKey).slice(0, 320);
  const rawRetryAfter = res.headers.get('retry-after');
  throw new MediaUpstreamError({
    status: res.status,
    provider,
    code:
      res.status === 402
        ? 'upstream_payment_required'
        : res.status === 429
          ? 'upstream_rate_limited'
          : 'upstream_http_error',
    message: cleanErr || `Upstream ${provider} returned HTTP ${res.status}.`,
    retryAfterSeconds: parseRetryAfterSeconds(rawRetryAfter),
    retryAfterHeader: rawRetryAfter,
  });
}

export const mediaRoute = new Hono<AppEnv>();

// ============================================================================
// 1. POST /v1/images/generations (OpenAI-compatible Image Generation & Editing)
// ============================================================================
mediaRoute.post('/v1/images/generations', async (c) => {
  const auth = await requireMediaAuth(c);
  if (!auth.ok) return auth.response;

  const jsonBody = await readJsonMediaBody(c);
  if (!jsonBody.ok) return jsonBody.response;
  const { text: rawBodyText, parsed } = jsonBody;

  const prompt = typeof parsed.prompt === 'string' ? parsed.prompt.trim() : '';
  if (!prompt) {
    return c.json(
      { error: { message: 'Field "prompt" is required.', type: 'invalid_request_error', code: 'missing_prompt' } },
      400,
    );
  }
  const requestedModel =
    typeof parsed.model === 'string' && parsed.model.trim() ? parsed.model.trim() : 'wireseal/image';
  const runtime = c.get('runtime');

  return runMediaPipeline({
    c,
    principal: auth.principal,
    startMs: auth.startMs,
    requestedModel,
    expectedModalities: ['image'],
    requestBytes: new TextEncoder().encode(rawBodyText),
    invoker: async (candidate) => {
      const { provider, upstreamModelId } = candidate.route;
      if (provider === 'pollinations-byop') {
        const endpoint = 'https://gen.pollinations.ai/v1/images/generations';
        const res = await fetchWithTimeout(runtime.fetchImpl, endpoint, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${candidate.apiKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ ...parsed, model: upstreamModelId, prompt }),
        });
        await assertUpstreamOk(res, provider, candidate.apiKey);
        const bytes = new Uint8Array(await res.arrayBuffer());
        return {
          body: bytes,
          contentType: res.headers.get('content-type') || 'application/json; charset=utf-8',
          upstreamOrigin: 'https://gen.pollinations.ai',
          upstreamRequestId: res.headers.get('x-request-id'),
        };
      }

      if (provider === 'nvidia-nim') {
        const endpoint = `https://ai.api.nvidia.com/v1/genai/${upstreamModelId}`;
        const { width, height } = parseSizeDimensions(
          typeof parsed.size === 'string' ? parsed.size : undefined,
        );
        const nimBody: Record<string, unknown> = {
          prompt,
          width,
          height,
          steps: typeof parsed.steps === 'number' ? parsed.steps : 28,
        };
        if (parsed.image !== undefined) nimBody.image = parsed.image;
        if (typeof parsed.seed === 'number') nimBody.seed = parsed.seed;

        const res = await fetchWithTimeout(runtime.fetchImpl, endpoint, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${candidate.apiKey}`,
            Accept: 'application/json',
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(nimBody),
        });
        await assertUpstreamOk(res, provider, candidate.apiKey);
        const json = (await res.json()) as {
          artifacts?: Array<{ base64?: string }>;
          image?: string;
          data?: Array<{ b64_json?: string; url?: string }>;
        };
        const data =
          json.data ??
          (Array.isArray(json.artifacts)
            ? json.artifacts
                .filter((a) => typeof a.base64 === 'string')
                .map((a) => ({ b64_json: a.base64! }))
            : typeof json.image === 'string'
              ? [{ b64_json: json.image }]
              : []);
        const normalized = JSON.stringify({
          created: Math.floor(runtime.now() / 1000),
          model: candidate.model.id,
          data,
        });
        return {
          body: new TextEncoder().encode(normalized),
          contentType: 'application/json; charset=utf-8',
          upstreamOrigin: 'https://ai.api.nvidia.com',
          upstreamRequestId: res.headers.get('nvcf-reqid') ?? res.headers.get('x-request-id'),
        };
      }

      if (provider === 'cloudflare-workers-ai') {
        const cf = parseCloudflareByokCredential(candidate.apiKey);
        if (!cf) {
          throw new MediaUpstreamError({
            status: 400,
            provider,
            code: 'invalid_cloudflare_credential',
            message: 'Cloudflare Workers AI requires "<32-hex-accountId>:<apiToken>".',
          });
        }
        const endpoint = `https://api.cloudflare.com/client/v4/accounts/${cf.accountId}/ai/run/${upstreamModelId}`;
        const { width, height } = parseSizeDimensions(
          typeof parsed.size === 'string' ? parsed.size : undefined,
        );
        const res = await fetchWithTimeout(runtime.fetchImpl, endpoint, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${cf.apiToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ prompt, width, height }),
        });
        await assertUpstreamOk(res, provider, cf.apiToken);
        const ct = (res.headers.get('content-type') || '').toLowerCase();
        let b64 = '';
        if (ct.includes('application/json')) {
          const json = (await res.json()) as { result?: { image?: string }; image?: string };
          b64 = json.result?.image ?? json.image ?? '';
        } else {
          const rawImg = new Uint8Array(await res.arrayBuffer());
          b64 = uint8ToBase64(rawImg);
        }
        const normalized = JSON.stringify({
          created: Math.floor(runtime.now() / 1000),
          model: candidate.model.id,
          data: [{ b64_json: b64 }],
        });
        return {
          body: new TextEncoder().encode(normalized),
          contentType: 'application/json; charset=utf-8',
          upstreamOrigin: 'https://api.cloudflare.com',
          upstreamRequestId: res.headers.get('cf-ray'),
        };
      }

      throw new MediaUpstreamError({
        status: 400,
        provider,
        code: 'unsupported_image_provider',
        message: `Provider "${provider}" is not supported for image generation.`,
      });
    },
  });
});

// ============================================================================
// 2. POST /v1/audio/speech (OpenAI-compatible TTS & Voice Cloning)
// ============================================================================
mediaRoute.post('/v1/audio/speech', async (c) => {
  const auth = await requireMediaAuth(c);
  if (!auth.ok) return auth.response;

  const jsonBody = await readJsonMediaBody(c);
  if (!jsonBody.ok) return jsonBody.response;
  const { text: rawBodyText, parsed } = jsonBody;

  const inputText = typeof parsed.input === 'string' ? parsed.input.trim() : '';
  if (!inputText) {
    return c.json(
      { error: { message: 'Field "input" is required.', type: 'invalid_request_error', code: 'missing_input' } },
      400,
    );
  }
  const requestedModel =
    typeof parsed.model === 'string' && parsed.model.trim() ? parsed.model.trim() : 'wireseal/tts';
  const runtime = c.get('runtime');

  return runMediaPipeline({
    c,
    principal: auth.principal,
    startMs: auth.startMs,
    requestedModel,
    expectedModalities: ['audio-tts'],
    requestBytes: new TextEncoder().encode(rawBodyText),
    invoker: async (candidate) => {
      const { provider, upstreamModelId } = candidate.route;
      const rawVoice = typeof parsed.voice === 'string' ? parsed.voice.trim() : '';
      const isGenericOpenAiVoice =
        rawVoice.length > 0 && GENERIC_OPENAI_TTS_VOICES.has(rawVoice.toLowerCase());
      const requestedVoice =
        !rawVoice ||
        (isGenericOpenAiVoice &&
          NON_OPENAI_TTS_PROVIDERS.has(provider) &&
          Boolean(candidate.model.defaultVoice))
          ? (candidate.model.defaultVoice ?? 'alloy')
          : rawVoice;

      if (provider === 'pollinations-byop') {
        const endpoint = 'https://gen.pollinations.ai/v1/audio/speech';
        const res = await fetchWithTimeout(runtime.fetchImpl, endpoint, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${candidate.apiKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ ...parsed, model: upstreamModelId, input: inputText, voice: requestedVoice }),
        });
        await assertUpstreamOk(res, provider, candidate.apiKey);
        return {
          body: new Uint8Array(await res.arrayBuffer()),
          contentType: res.headers.get('content-type') || 'audio/mpeg',
          upstreamOrigin: 'https://gen.pollinations.ai',
          upstreamRequestId: res.headers.get('x-request-id'),
        };
      }

      if (provider === 'elevenlabs') {
        const voiceId = encodeURIComponent(requestedVoice);
        const endpoint = `https://api.elevenlabs.io/v1/text-to-speech/${voiceId}`;
        const res = await fetchWithTimeout(runtime.fetchImpl, endpoint, {
          method: 'POST',
          headers: {
            'xi-api-key': candidate.apiKey,
            Accept: 'audio/mpeg',
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            text: inputText,
            model_id: upstreamModelId,
          }),
        });
        await assertUpstreamOk(res, provider, candidate.apiKey);
        return {
          body: new Uint8Array(await res.arrayBuffer()),
          contentType: res.headers.get('content-type') || 'audio/mpeg',
          upstreamOrigin: 'https://api.elevenlabs.io',
          upstreamRequestId: res.headers.get('request-id') ?? res.headers.get('x-request-id'),
        };
      }

      if (provider === 'cartesia') {
        const endpoint = 'https://api.cartesia.ai/tts/bytes';
        const cartesiaToken = candidate.apiKey.trim().replace(/^Bearer\s+/i, '');
        const res = await fetchWithTimeout(runtime.fetchImpl, endpoint, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${cartesiaToken}`,
            'Cartesia-Version': CARTESIA_API_VERSION,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            model_id: upstreamModelId,
            transcript: inputText,
            voice: { mode: 'id', id: requestedVoice },
            output_format: {
              container: 'wav',
              encoding: 'pcm_s16le',
              sample_rate: 44100,
            },
            ...(typeof parsed.speed === 'number'
              ? { generation_config: { speed: parsed.speed, volume: 1 } }
              : {}),
          }),
        });
        await assertUpstreamOk(res, provider, candidate.apiKey);
        return {
          body: new Uint8Array(await res.arrayBuffer()),
          contentType: res.headers.get('content-type') || 'audio/wav',
          upstreamOrigin: 'https://api.cartesia.ai',
          upstreamRequestId: res.headers.get('x-request-id'),
        };
      }

      if (provider === 'inworld') {
        const endpoint = 'https://api.inworld.ai/tts/v1/voice';
        const res = await fetchWithTimeout(runtime.fetchImpl, endpoint, {
          method: 'POST',
          headers: {
            Authorization: `Basic ${candidate.apiKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            text: inputText,
            voiceId: requestedVoice,
            modelId: upstreamModelId,
          }),
        });
        await assertUpstreamOk(res, provider, candidate.apiKey);
        const json = (await res.json()) as { audioContent?: string };
        const audioBytes = json.audioContent ? base64ToUint8(json.audioContent) : new Uint8Array();
        return {
          body: audioBytes,
          contentType: 'audio/mpeg',
          upstreamOrigin: 'https://api.inworld.ai',
          upstreamRequestId: res.headers.get('x-request-id'),
        };
      }

      if (provider === 'google-ai-studio') {
        const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(upstreamModelId)}:generateContent`;
        const res = await fetchWithTimeout(runtime.fetchImpl, endpoint, {
          method: 'POST',
          headers: {
            'x-goog-api-key': candidate.apiKey,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            contents: [{ parts: [{ text: inputText }] }],
            generationConfig: {
              responseModalities: ['AUDIO'],
              speechConfig: {
                voiceConfig: {
                  prebuiltVoiceConfig: { voiceName: requestedVoice },
                },
              },
            },
          }),
        });
        await assertUpstreamOk(res, provider, candidate.apiKey);
        const json = (await res.json()) as {
          candidates?: Array<{
            content?: { parts?: Array<{ inlineData?: { data?: string; mimeType?: string } }> };
          }>;
        };
        const inline = json.candidates?.[0]?.content?.parts?.[0]?.inlineData;
        const rawBytes = inline?.data ? base64ToUint8(inline.data) : new Uint8Array();
        const isRawPcm = (inline?.mimeType || '').toLowerCase().includes('l16');
        const wavBytes = isRawPcm ? wrapPcm16MonoAsWav(rawBytes, 24000) : rawBytes;
        return {
          body: wavBytes,
          contentType: isRawPcm ? 'audio/wav' : inline?.mimeType || 'audio/wav',
          upstreamOrigin: 'https://generativelanguage.googleapis.com',
          upstreamRequestId: res.headers.get('x-goog-request-id') ?? res.headers.get('x-request-id'),
        };
      }

      throw new MediaUpstreamError({
        status: 400,
        provider,
        code: 'unsupported_tts_provider',
        message: `Provider "${provider}" is not supported for TTS.`,
      });
    },
  });
});

// ============================================================================
// 3. POST /v1/audio/transcriptions (OpenAI Whisper-compatible STT)
// ============================================================================
mediaRoute.post('/v1/audio/transcriptions', async (c) => {
  const auth = await requireMediaAuth(c);
  if (!auth.ok) return auth.response;

  const contentLength = Number(c.req.header('content-length') ?? '0');
  if (Number.isFinite(contentLength) && contentLength > MAX_MEDIA_UPLOAD_BYTES) {
    return c.json(
      { error: { message: 'Audio file exceeds 25 MiB limit.', type: 'invalid_request_error', code: 'payload_too_large' } },
      413,
    );
  }

  let formData: FormData;
  try {
    formData = await c.req.raw.formData();
  } catch {
    return c.json(
      { error: { message: 'Expected multipart/form-data with "file".', type: 'invalid_request_error', code: 'invalid_multipart' } },
      400,
    );
  }

  const rawFileEntry = formData.get('file') as unknown;
  if (
    !rawFileEntry ||
    typeof rawFileEntry === 'string' ||
    typeof (rawFileEntry as Blob).arrayBuffer !== 'function'
  ) {
    return c.json(
      { error: { message: 'Multipart field "file" (audio binary) is required.', type: 'invalid_request_error', code: 'missing_file' } },
      400,
    );
  }
  const fileEntry = rawFileEntry as Blob & { readonly name?: string };
  const fileBytes = new Uint8Array(await fileEntry.arrayBuffer());
  if (fileBytes.byteLength > MAX_MEDIA_UPLOAD_BYTES) {
    return c.json(
      { error: { message: 'Audio file exceeds 25 MiB limit.', type: 'invalid_request_error', code: 'payload_too_large' } },
      413,
    );
  }

  const rawModel = formData.get('model');
  const requestedModel =
    typeof rawModel === 'string' && rawModel.trim() ? rawModel.trim() : 'wireseal/stt';
  const language = typeof formData.get('language') === 'string' ? String(formData.get('language')) : undefined;
  const runtime = c.get('runtime');

  return runMediaPipeline({
    c,
    principal: auth.principal,
    startMs: auth.startMs,
    requestedModel,
    expectedModalities: ['audio-stt'],
    requestBytes: fileBytes,
    invoker: async (candidate) => {
      const { provider, upstreamModelId } = candidate.route;

      if (provider === 'pollinations-byop') {
        const outbound = new FormData();
        const blobCopy = new Uint8Array(fileBytes.byteLength);
        blobCopy.set(fileBytes);
        outbound.append(
          'file',
          new Blob([blobCopy.buffer], { type: fileEntry.type || 'audio/mpeg' }),
          fileEntry.name || 'audio.mp3',
        );
        outbound.append('model', upstreamModelId);
        if (language) outbound.append('language', language);
        const res = await fetchWithTimeout(
          runtime.fetchImpl,
          'https://gen.pollinations.ai/v1/audio/transcriptions',
          {
            method: 'POST',
            headers: { Authorization: `Bearer ${candidate.apiKey}` },
            body: outbound,
          },
        );
        await assertUpstreamOk(res, provider, candidate.apiKey);
        return {
          body: new Uint8Array(await res.arrayBuffer()),
          contentType: res.headers.get('content-type') || 'application/json; charset=utf-8',
          upstreamOrigin: 'https://gen.pollinations.ai',
          upstreamRequestId: res.headers.get('x-request-id'),
        };
      }

      if (provider === 'assemblyai') {
        const uploadBody = new Uint8Array(fileBytes.byteLength);
        uploadBody.set(fileBytes);
        const uploadRes = await fetchWithTimeout(
          runtime.fetchImpl,
          'https://api.assemblyai.com/v2/upload',
          {
            method: 'POST',
            headers: {
              Authorization: candidate.apiKey,
              'Content-Type': 'application/octet-stream',
            },
            body: uploadBody.buffer,
            signal: c.req.raw.signal,
          },
        );
        await assertUpstreamOk(uploadRes, provider, candidate.apiKey);
        const uploaded = (await uploadRes.json()) as { upload_url?: string };
        if (!uploaded.upload_url) {
          throw new MediaUpstreamError({
            status: 502,
            provider,
            message: 'AssemblyAI upload did not return an upload_url.',
          });
        }

        const createRes = await fetchWithTimeout(
          runtime.fetchImpl,
          'https://api.assemblyai.com/v2/transcript',
          {
            method: 'POST',
            headers: {
              Authorization: candidate.apiKey,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              audio_url: uploaded.upload_url,
              speech_models: [upstreamModelId],
              ...(language ? { language_code: language } : { language_detection: true }),
            }),
            signal: c.req.raw.signal,
          },
        );
        await assertUpstreamOk(createRes, provider, candidate.apiKey);
        let job = (await createRes.json()) as {
          id?: string;
          status?: string;
          text?: string | null;
          language_code?: string | null;
          error?: string | null;
        };

        if ((job.status ?? '').toLowerCase() === 'error') {
          throw new MediaUpstreamError({
            status: 502,
            provider,
            code: 'assemblyai_transcription_failed',
            message: scrubSecret(
              typeof job.error === 'string' && job.error.trim()
                ? job.error.trim()
                : 'AssemblyAI transcription job failed.',
              candidate.apiKey,
            ),
          });
        }

        const needsPoll = (current: typeof job): boolean => {
          const st = (current.status ?? '').toLowerCase();
          const hasText = typeof current.text === 'string' && current.text.trim().length > 0;
          return Boolean(current.id) && !hasText && (st === 'queued' || st === 'processing' || st === '');
        };

        if (needsPoll(job) && job.id) {
          const pollUrl = `https://api.assemblyai.com/v2/transcript/${encodeURIComponent(job.id)}`;
          const pollStartedAtMs = runtime.now();
          for (let attempt = 0; attempt < ASSEMBLYAI_POLL_MAX_ATTEMPTS; attempt++) {
            const elapsedMs = runtime.now() - pollStartedAtMs;
            if (elapsedMs >= ASSEMBLYAI_POLL_DEADLINE_MS) {
              break;
            }
            const remainingMs = ASSEMBLYAI_POLL_DEADLINE_MS - elapsedMs;
            const waitMs = Math.min(ASSEMBLYAI_POLL_INTERVAL_MS, remainingMs);
            const continued = await sleepWithAbort(waitMs, runtime.sleepImpl, c.req.raw.signal);
            if (!continued) {
              break;
            }
            const pollRes = await fetchWithTimeout(
              runtime.fetchImpl,
              pollUrl,
              {
                method: 'GET',
                headers: {
                  Authorization: candidate.apiKey,
                },
                signal: c.req.raw.signal,
              },
              Math.min(
                DEFAULT_MEDIA_TIMEOUT_MS,
                Math.max(1_000, ASSEMBLYAI_POLL_DEADLINE_MS - (runtime.now() - pollStartedAtMs)),
              ),
            );
            await assertUpstreamOk(pollRes, provider, candidate.apiKey);
            const polled = (await pollRes.json()) as typeof job;
            job = { ...job, ...polled };
            if ((job.status ?? '').toLowerCase() === 'error') {
              throw new MediaUpstreamError({
                status: 502,
                provider,
                code: 'assemblyai_transcription_failed',
                message: scrubSecret(
                  typeof job.error === 'string' && job.error.trim()
                    ? job.error.trim()
                    : 'AssemblyAI transcription job failed.',
                  candidate.apiKey,
                ),
              });
            }
            if (!needsPoll(job)) {
              break;
            }
          }
        }

        const normalized = JSON.stringify({
          text: job.text ?? '',
          id: job.id ?? null,
          status: job.status ?? 'queued',
          language: job.language_code ?? language ?? null,
          model: candidate.model.id,
        });
        return {
          body: new TextEncoder().encode(normalized),
          contentType: 'application/json; charset=utf-8',
          upstreamOrigin: 'https://api.assemblyai.com',
          upstreamRequestId: job.id ?? createRes.headers.get('x-request-id'),
        };
      }

      throw new MediaUpstreamError({
        status: 400,
        provider,
        code: 'unsupported_stt_provider',
        message: `Provider "${provider}" is not supported for audio transcriptions.`,
      });
    },
  });
});

// ============================================================================
// 4. POST /v1/embeddings (OpenAI-compatible Multimodal & Text Embeddings)
// ============================================================================
mediaRoute.post('/v1/embeddings', async (c) => {
  const auth = await requireMediaAuth(c);
  if (!auth.ok) return auth.response;

  const jsonBody = await readJsonMediaBody(c);
  if (!jsonBody.ok) return jsonBody.response;
  const { text: rawBodyText, parsed } = jsonBody;
  if (parsed.input === undefined || parsed.input === null) {
    return c.json(
      { error: { message: 'Field "input" is required.', type: 'invalid_request_error', code: 'missing_input' } },
      400,
    );
  }

  const requestedModel =
    typeof parsed.model === 'string' && parsed.model.trim() ? parsed.model.trim() : 'wireseal/embed';
  const runtime = c.get('runtime');

  return runMediaPipeline({
    c,
    principal: auth.principal,
    startMs: auth.startMs,
    requestedModel,
    expectedModalities: ['embeddings'],
    requestBytes: new TextEncoder().encode(rawBodyText),
    invoker: async (candidate) => {
      const { provider, upstreamModelId } = candidate.route;

      if (
        provider === 'openrouter' ||
        provider === 'pollinations-byop' ||
        provider === 'nvidia-nim' ||
        provider === 'jina'
      ) {
        const endpointMap: Record<'openrouter' | 'pollinations-byop' | 'nvidia-nim' | 'jina', string> = {
          openrouter: 'https://openrouter.ai/api/v1/embeddings',
          'pollinations-byop': 'https://gen.pollinations.ai/v1/embeddings',
          'nvidia-nim': 'https://integrate.api.nvidia.com/v1/embeddings',
          jina: 'https://api.jina.ai/v1/embeddings',
        };
        const endpoint = endpointMap[provider];
        const headers: Record<string, string> = {
          Authorization: `Bearer ${candidate.apiKey}`,
          'Content-Type': 'application/json',
        };
        if (provider === 'openrouter') {
          headers['HTTP-Referer'] = 'https://wireseal.dev';
          headers['X-Title'] = 'Wireseal Gateway';
        }
        const embedBody: Record<string, unknown> = { ...parsed, model: upstreamModelId };
        if (
          provider === 'nvidia-nim' &&
          (typeof embedBody.input_type !== 'string' || !embedBody.input_type.trim())
        ) {
          embedBody.input_type = 'query';
        }
        const res = await fetchWithTimeout(runtime.fetchImpl, endpoint, {
          method: 'POST',
          headers,
          body: JSON.stringify(embedBody),
        });
        await assertUpstreamOk(res, provider, candidate.apiKey);
        return {
          body: new Uint8Array(await res.arrayBuffer()),
          contentType: res.headers.get('content-type') || 'application/json; charset=utf-8',
          upstreamOrigin: new URL(endpoint).origin,
          upstreamRequestId: res.headers.get('x-request-id'),
        };
      }

      if (provider === 'cloudflare-workers-ai') {
        const cf = parseCloudflareByokCredential(candidate.apiKey);
        if (!cf) {
          throw new MediaUpstreamError({
            status: 400,
            provider,
            code: 'invalid_cloudflare_credential',
            message: 'Cloudflare Workers AI requires "<32-hex-accountId>:<apiToken>".',
          });
        }
        const endpoint = `https://api.cloudflare.com/client/v4/accounts/${cf.accountId}/ai/run/${upstreamModelId}`;
        const textInputs = normalizeCloudflareEmbeddingInputs(parsed.input, provider);
        const res = await fetchWithTimeout(runtime.fetchImpl, endpoint, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${cf.apiToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ text: textInputs }),
        });
        await assertUpstreamOk(res, provider, cf.apiToken);
        const json = (await res.json()) as { result?: { data?: number[][] } };
        const vectors = json.result?.data ?? [];
        const normalized = JSON.stringify({
          object: 'list',
          model: candidate.model.id,
          data: vectors.map((embedding, index) => ({
            object: 'embedding',
            index,
            embedding,
          })),
        });
        return {
          body: new TextEncoder().encode(normalized),
          contentType: 'application/json; charset=utf-8',
          upstreamOrigin: 'https://api.cloudflare.com',
          upstreamRequestId: res.headers.get('cf-ray'),
        };
      }

      throw new MediaUpstreamError({
        status: 400,
        provider,
        code: 'unsupported_embeddings_provider',
        message: `Provider "${provider}" is not supported for embeddings.`,
      });
    },
  });
});

// ============================================================================
// 5. POST /v1/rerank (Cohere / Jina-compatible Cross-Encoder Reranking)
// ============================================================================
mediaRoute.post('/v1/rerank', async (c) => {
  const auth = await requireMediaAuth(c);
  if (!auth.ok) return auth.response;

  const jsonBody = await readJsonMediaBody(c);
  if (!jsonBody.ok) return jsonBody.response;
  const { text: rawBodyText, parsed } = jsonBody;
  const query = typeof parsed.query === 'string' ? parsed.query.trim() : '';
  const documents = Array.isArray(parsed.documents) ? parsed.documents : [];
  if (!query || documents.length === 0) {
    return c.json(
      { error: { message: 'Fields "query" and non-empty "documents" array are required.', type: 'invalid_request_error', code: 'invalid_rerank_request' } },
      400,
    );
  }

  const requestedModel =
    typeof parsed.model === 'string' && parsed.model.trim() ? parsed.model.trim() : 'wireseal/rerank';
  const topN = typeof parsed.top_n === 'number' && parsed.top_n > 0 ? parsed.top_n : documents.length;
  const runtime = c.get('runtime');

  return runMediaPipeline({
    c,
    principal: auth.principal,
    startMs: auth.startMs,
    requestedModel,
    expectedModalities: ['rerank'],
    requestBytes: new TextEncoder().encode(rawBodyText),
    invoker: async (candidate) => {
      const { provider, upstreamModelId } = candidate.route;

      if (provider === 'jina') {
        const endpoint = 'https://api.jina.ai/v1/rerank';
        const res = await fetchWithTimeout(runtime.fetchImpl, endpoint, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${candidate.apiKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            model: upstreamModelId,
            query,
            documents,
            top_n: topN,
            return_documents: parsed.return_documents !== false,
          }),
        });
        await assertUpstreamOk(res, provider, candidate.apiKey);
        return {
          body: new Uint8Array(await res.arrayBuffer()),
          contentType: res.headers.get('content-type') || 'application/json; charset=utf-8',
          upstreamOrigin: 'https://api.jina.ai',
          upstreamRequestId: res.headers.get('x-request-id'),
        };
      }

      if (provider === 'nvidia-nim') {
        const endpoint = `https://ai.api.nvidia.com/v1/retrieval/${upstreamModelId}/reranking`;
        const passages = documents.map((doc) => ({
          text: typeof doc === 'string' ? doc : JSON.stringify(doc),
        }));
        const res = await fetchWithTimeout(runtime.fetchImpl, endpoint, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${candidate.apiKey}`,
            Accept: 'application/json',
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            model: upstreamModelId,
            query: { text: query },
            passages,
            truncate: 'END',
          }),
        });
        await assertUpstreamOk(res, provider, candidate.apiKey);
        const json = (await res.json()) as { rankings?: Array<{ index: number; logit: number }> };
        const results = (json.rankings ?? []).slice(0, topN).map((r) => ({
          index: r.index,
          relevance_score: r.logit,
          ...(parsed.return_documents !== false ? { document: documents[r.index] } : {}),
        }));
        const normalized = JSON.stringify({ model: candidate.model.id, results });
        return {
          body: new TextEncoder().encode(normalized),
          contentType: 'application/json; charset=utf-8',
          upstreamOrigin: 'https://ai.api.nvidia.com',
          upstreamRequestId: res.headers.get('nvcf-reqid') ?? res.headers.get('x-request-id'),
        };
      }

      throw new MediaUpstreamError({
        status: 400,
        provider,
        code: 'unsupported_rerank_provider',
        message: `Provider "${provider}" is not supported for reranking.`,
      });
    },
  });
});

// ============================================================================
// 6. POST /v1/ocr (Document, Table & Layout OCR)
// ============================================================================
mediaRoute.post('/v1/ocr', async (c) => {
  const auth = await requireMediaAuth(c);
  if (!auth.ok) return auth.response;

  const jsonBody = await readJsonMediaBody(c);
  if (!jsonBody.ok) return jsonBody.response;
  const { text: rawBodyText, parsed } = jsonBody;
  const imageUrl =
    typeof parsed.image_url === 'string'
      ? parsed.image_url.trim()
      : Array.isArray(parsed.input) && typeof (parsed.input[0] as { url?: unknown })?.url === 'string'
        ? String((parsed.input[0] as { url: string }).url).trim()
        : '';
  if (!imageUrl) {
    return c.json(
      { error: { message: 'Field "image_url" (data URI or HTTPS image URL) is required.', type: 'invalid_request_error', code: 'missing_image_url' } },
      400,
    );
  }

  const requestedModel =
    typeof parsed.model === 'string' && parsed.model.trim() ? parsed.model.trim() : 'wireseal/ocr';
  const runtime = c.get('runtime');

  return runMediaPipeline({
    c,
    principal: auth.principal,
    startMs: auth.startMs,
    requestedModel,
    expectedModalities: ['ocr'],
    requestBytes: new TextEncoder().encode(rawBodyText),
    invoker: async (candidate) => {
      const { provider, upstreamModelId } = candidate.route;

      if (provider === 'nvidia-nim') {
        const endpoint = `https://ai.api.nvidia.com/v1/cv/${upstreamModelId}`;
        const res = await fetchWithTimeout(runtime.fetchImpl, endpoint, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${candidate.apiKey}`,
            Accept: 'application/json',
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            input: [{ type: 'image_url', url: imageUrl }],
          }),
        });
        await assertUpstreamOk(res, provider, candidate.apiKey);
        return {
          body: new Uint8Array(await res.arrayBuffer()),
          contentType: res.headers.get('content-type') || 'application/json; charset=utf-8',
          upstreamOrigin: 'https://ai.api.nvidia.com',
          upstreamRequestId: res.headers.get('nvcf-reqid') ?? res.headers.get('x-request-id'),
        };
      }

      if (provider === 'jina') {
        const endpoint = 'https://api.jina.ai/v1/chat/completions';
        const res = await fetchWithTimeout(runtime.fetchImpl, endpoint, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${candidate.apiKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            model: upstreamModelId,
            messages: [
              {
                role: 'user',
                content: [
                  {
                    type: 'text',
                    text:
                      typeof parsed.prompt === 'string' && parsed.prompt.trim()
                        ? parsed.prompt.trim()
                        : 'Extract all text and tables into clean Markdown.',
                  },
                  { type: 'image_url', image_url: { url: imageUrl } },
                ],
              },
            ],
          }),
        });
        await assertUpstreamOk(res, provider, candidate.apiKey);
        const json = (await res.json()) as {
          choices?: Array<{ message?: { content?: string } }>;
        };
        const normalized = JSON.stringify({
          model: candidate.model.id,
          text: json.choices?.[0]?.message?.content ?? '',
        });
        return {
          body: new TextEncoder().encode(normalized),
          contentType: 'application/json; charset=utf-8',
          upstreamOrigin: 'https://api.jina.ai',
          upstreamRequestId: res.headers.get('x-request-id'),
        };
      }

      throw new MediaUpstreamError({
        status: 400,
        provider,
        code: 'unsupported_ocr_provider',
        message: `Provider "${provider}" is not supported for OCR.`,
      });
    },
  });
});

// ============================================================================
// 7. POST /v1/3d/generations (Text/Image-to-3D .glb Mesh Generation)
// ============================================================================
mediaRoute.post('/v1/3d/generations', async (c) => {
  const auth = await requireMediaAuth(c);
  if (!auth.ok) return auth.response;

  const jsonBody = await readJsonMediaBody(c);
  if (!jsonBody.ok) return jsonBody.response;
  const { text: rawBodyText, parsed } = jsonBody;
  const prompt = typeof parsed.prompt === 'string' ? parsed.prompt.trim() : '';
  if (!prompt) {
    return c.json(
      { error: { message: 'Field "prompt" is required.', type: 'invalid_request_error', code: 'missing_prompt' } },
      400,
    );
  }

  const requestedModel =
    typeof parsed.model === 'string' && parsed.model.trim() ? parsed.model.trim() : 'wireseal/3d';
  const runtime = c.get('runtime');

  return runMediaPipeline({
    c,
    principal: auth.principal,
    startMs: auth.startMs,
    requestedModel,
    expectedModalities: ['3d'],
    requestBytes: new TextEncoder().encode(rawBodyText),
    invoker: async (candidate) => {
      const { provider, upstreamModelId } = candidate.route;

      if (provider === 'pollinations-byop') {
        const qs = new URLSearchParams({ model: upstreamModelId });
        if (typeof parsed.image === 'string' && parsed.image.trim()) {
          qs.set('image', parsed.image.trim());
        }
        const endpoint = `https://gen.pollinations.ai/3d/${encodeURIComponent(prompt)}?${qs.toString()}`;
        const res = await fetchWithTimeout(runtime.fetchImpl, endpoint, {
          method: 'GET',
          headers: { Authorization: `Bearer ${candidate.apiKey}` },
        });
        await assertUpstreamOk(res, provider, candidate.apiKey);
        const linkHeader = res.headers.get('link');
        return {
          body: new Uint8Array(await res.arrayBuffer()),
          contentType: res.headers.get('content-type') || 'model/gltf-binary',
          upstreamOrigin: 'https://gen.pollinations.ai',
          upstreamRequestId: res.headers.get('x-request-id'),
          ...(linkHeader ? { extraHeaders: { Link: linkHeader } } : {}),
        };
      }

      if (provider === 'tripo3d') {
        const endpoint = 'https://openapi.tripo3d.ai/v3/generation/text-to-model';
        const res = await fetchWithTimeout(runtime.fetchImpl, endpoint, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${candidate.apiKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            prompt,
            model: upstreamModelId,
          }),
        });
        await assertUpstreamOk(res, provider, candidate.apiKey);
        return {
          body: new Uint8Array(await res.arrayBuffer()),
          contentType: res.headers.get('content-type') || 'application/json; charset=utf-8',
          upstreamOrigin: 'https://openapi.tripo3d.ai',
          upstreamRequestId: res.headers.get('x-request-id'),
        };
      }

      throw new MediaUpstreamError({
        status: 400,
        provider,
        code: 'unsupported_3d_provider',
        message: `Provider "${provider}" is not supported for 3D generation.`,
      });
    },
  });
});

// ============================================================================
// 8. POST /v1/videos/generations (NVIDIA Cosmos 3 World Video Generation)
// ============================================================================
mediaRoute.post('/v1/videos/generations', async (c) => {
  const auth = await requireMediaAuth(c);
  if (!auth.ok) return auth.response;

  const jsonBody = await readJsonMediaBody(c);
  if (!jsonBody.ok) return jsonBody.response;
  const { text: rawBodyText, parsed } = jsonBody;
  const prompt = typeof parsed.prompt === 'string' ? parsed.prompt.trim() : '';
  if (!prompt) {
    return c.json(
      { error: { message: 'Field "prompt" is required.', type: 'invalid_request_error', code: 'missing_prompt' } },
      400,
    );
  }

  const requestedModel =
    typeof parsed.model === 'string' && parsed.model.trim() ? parsed.model.trim() : 'nvidia/cosmos-3';
  const runtime = c.get('runtime');

  return runMediaPipeline({
    c,
    principal: auth.principal,
    startMs: auth.startMs,
    requestedModel,
    expectedModalities: ['video'],
    requestBytes: new TextEncoder().encode(rawBodyText),
    invoker: async (candidate) => {
      const { provider, upstreamModelId } = candidate.route;
      if (provider === 'nvidia-nim') {
        const endpoint = `https://ai.api.nvidia.com/v1/genai/${upstreamModelId}`;
        const res = await fetchWithTimeout(runtime.fetchImpl, endpoint, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${candidate.apiKey}`,
            Accept: 'application/json',
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            prompt,
            ...(parsed.image !== undefined ? { image: parsed.image } : {}),
          }),
        });
        await assertUpstreamOk(res, provider, candidate.apiKey);
        return {
          body: new Uint8Array(await res.arrayBuffer()),
          contentType: res.headers.get('content-type') || 'application/json; charset=utf-8',
          upstreamOrigin: 'https://ai.api.nvidia.com',
          upstreamRequestId: res.headers.get('nvcf-reqid') ?? res.headers.get('x-request-id'),
        };
      }

      throw new MediaUpstreamError({
        status: 400,
        provider,
        code: 'unsupported_video_provider',
        message: `Provider "${provider}" is not supported for video generation.`,
      });
    },
  });
});

// ============================================================================
// 9. POST /v1/decisions (Unified 2026 Calibrated Decision / System One API)
//    Routes seamlessly across Google AI Studio (v1beta/decisions), OpenRouter
//    (/api/v1/decisions), Cloudflare Workers AI (Clef), Pollinations BYOP
//    (/alpha/decisions), and NVIDIA NIM (/v1/decisions).
// ============================================================================
function normalizeDecisionQuestionsForProvider(
  questions: Record<string, unknown>,
  targetStyle: 'google' | 'standard',
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, rawQ] of Object.entries(questions)) {
    if (!rawQ || typeof rawQ !== 'object' || Array.isArray(rawQ)) {
      out[key] = rawQ;
      continue;
    }
    const q = rawQ as Record<string, unknown>;
    const qType = typeof q.type === 'string' ? q.type.toLowerCase() : '';
    const isBinary = qType === 'noul' || qType === 'predicate';
    if (isBinary && q.criteria && typeof q.criteria === 'object' && !Array.isArray(q.criteria)) {
      const crit = q.criteria as Record<string, unknown>;
      if (targetStyle === 'google') {
        const trueDesc = crit.true_description ?? crit.true;
        const falseDesc = crit.false_description ?? crit.false;
        const googleCrit: Record<string, unknown> = { ...crit };
        delete googleCrit.true;
        delete googleCrit.false;
        if (trueDesc !== undefined) googleCrit.true_description = trueDesc;
        if (falseDesc !== undefined) googleCrit.false_description = falseDesc;
        out[key] = { ...q, type: 'noul', criteria: googleCrit };
        continue;
      }
      const trueVal = crit.true ?? crit.true_description;
      const falseVal = crit.false ?? crit.false_description;
      const stdCrit: Record<string, unknown> = { ...crit };
      delete stdCrit.true_description;
      delete stdCrit.false_description;
      if (trueVal !== undefined) stdCrit.true = trueVal;
      if (falseVal !== undefined) stdCrit.false = falseVal;
      out[key] = { ...q, criteria: stdCrit };
      continue;
    }
    if (targetStyle === 'google' && qType === 'predicate') {
      out[key] = { ...q, type: 'noul' };
      continue;
    }
    out[key] = rawQ;
  }
  return out;
}

mediaRoute.post('/v1/decisions', async (c) => {
  const auth = await requireMediaAuth(c);
  if (!auth.ok) return auth.response;

  const jsonBody = await readJsonMediaBody(c);
  if (!jsonBody.ok) return jsonBody.response;
  const { text: rawBodyText, parsed } = jsonBody;

  const effectiveState = parsed.state !== undefined ? parsed.state : parsed.input;
  if (effectiveState === undefined || effectiveState === null) {
    return c.json(
      {
        error: {
          message: 'Field "state" (or "input") is required for /v1/decisions.',
          type: 'invalid_request_error',
          code: 'missing_decision_state',
        },
      },
      400,
    );
  }

  const rawQuestions = parsed.questions;
  if (
    !rawQuestions ||
    typeof rawQuestions !== 'object' ||
    Array.isArray(rawQuestions) ||
    Object.keys(rawQuestions as Record<string, unknown>).length === 0
  ) {
    return c.json(
      {
        error: {
          message: 'Field "questions" must be a non-empty object mapping question IDs to schemas.',
          type: 'invalid_request_error',
          code: 'missing_decision_questions',
        },
      },
      400,
    );
  }
  const questions = rawQuestions as Record<string, unknown>;

  const requestedModel =
    typeof parsed.model === 'string' && parsed.model.trim()
      ? parsed.model.trim()
      : 'wireseal/decision';
  const runtime = c.get('runtime');

  const passthroughExtras: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(parsed)) {
    if (k !== 'model' && k !== 'state' && k !== 'input' && k !== 'questions') {
      passthroughExtras[k] = v;
    }
  }

  return runMediaPipeline({
    c,
    principal: auth.principal,
    startMs: auth.startMs,
    requestedModel,
    expectedModalities: ['decision'],
    requestBytes: new TextEncoder().encode(rawBodyText),
    invoker: async (candidate) => {
      const { provider, upstreamModelId } = candidate.route;

      if (provider === 'google-ai-studio') {
        const endpoint = 'https://generativelanguage.googleapis.com/v1beta/decisions';
        const googleExtras = filterDecisionExtrasForProvider(passthroughExtras, 'google-ai-studio');
        const res = await fetchWithTimeout(runtime.fetchImpl, endpoint, {
          method: 'POST',
          headers: {
            'x-goog-api-key': candidate.apiKey,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            ...googleExtras,
            model: upstreamModelId,
            input: effectiveState,
            questions: normalizeDecisionQuestionsForProvider(questions, 'google'),
          }),
        });
        await assertUpstreamOk(res, provider, candidate.apiKey);
        const rawJson = (await res.json()) as unknown;
        const json =
          rawJson && typeof rawJson === 'object' && !Array.isArray(rawJson)
            ? (rawJson as Record<string, unknown>)
            : {};
        const normalized = JSON.stringify({
          ...json,
          model: candidate.model.id,
          provider: 'google-ai-studio',
        });
        return {
          body: new TextEncoder().encode(normalized),
          contentType: 'application/json; charset=utf-8',
          upstreamOrigin: 'https://generativelanguage.googleapis.com',
          upstreamRequestId: res.headers.get('x-goog-request-id') ?? res.headers.get('x-request-id'),
        };
      }

      if (provider === 'openrouter') {
        const endpoint = 'https://openrouter.ai/api/v1/decisions';
        const openRouterExtras = filterDecisionExtrasForProvider(passthroughExtras, 'openrouter');
        const res = await fetchWithTimeout(runtime.fetchImpl, endpoint, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${candidate.apiKey}`,
            'Content-Type': 'application/json',
            'HTTP-Referer': 'https://wireseal.dev',
            'X-Title': 'Wireseal Gateway',
          },
          body: JSON.stringify({
            ...openRouterExtras,
            model: upstreamModelId,
            state: effectiveState,
            questions: normalizeDecisionQuestionsForProvider(questions, 'standard'),
          }),
        });
        await assertUpstreamOk(res, provider, candidate.apiKey);
        return {
          body: new Uint8Array(await res.arrayBuffer()),
          contentType: res.headers.get('content-type') || 'application/json; charset=utf-8',
          upstreamOrigin: 'https://openrouter.ai',
          upstreamRequestId: res.headers.get('x-request-id'),
        };
      }

      if (provider === 'pollinations-byop') {
        const endpoint = 'https://gen.pollinations.ai/alpha/decisions';
        const pollinationsExtras = filterDecisionExtrasForProvider(
          passthroughExtras,
          'pollinations-byop',
        );
        const res = await fetchWithTimeout(runtime.fetchImpl, endpoint, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${candidate.apiKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            ...pollinationsExtras,
            model: upstreamModelId,
            state: effectiveState,
            questions: normalizeDecisionQuestionsForProvider(questions, 'standard'),
          }),
        });
        await assertUpstreamOk(res, provider, candidate.apiKey);
        return {
          body: new Uint8Array(await res.arrayBuffer()),
          contentType: res.headers.get('content-type') || 'application/json; charset=utf-8',
          upstreamOrigin: 'https://gen.pollinations.ai',
          upstreamRequestId: res.headers.get('x-request-id'),
        };
      }

      if (provider === 'nvidia-nim') {
        const endpoint = 'https://integrate.api.nvidia.com/v1/decisions';
        const nimExtras = filterDecisionExtrasForProvider(passthroughExtras, 'nvidia-nim');
        const res = await fetchWithTimeout(runtime.fetchImpl, endpoint, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${candidate.apiKey}`,
            Accept: 'application/json',
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            ...nimExtras,
            model: upstreamModelId,
            state: effectiveState,
            questions: normalizeDecisionQuestionsForProvider(questions, 'standard'),
          }),
        });
        await assertUpstreamOk(res, provider, candidate.apiKey);
        return {
          body: new Uint8Array(await res.arrayBuffer()),
          contentType: res.headers.get('content-type') || 'application/json; charset=utf-8',
          upstreamOrigin: 'https://integrate.api.nvidia.com',
          upstreamRequestId: res.headers.get('nvcf-reqid') ?? res.headers.get('x-request-id'),
        };
      }

      if (provider === 'cloudflare-workers-ai') {
        const cf = parseCloudflareByokCredential(candidate.apiKey);
        if (!cf) {
          throw new MediaUpstreamError({
            status: 400,
            provider,
            code: 'invalid_cloudflare_credential',
            message: 'Cloudflare Workers AI requires "<32-hex-accountId>:<apiToken>".',
          });
        }
        const endpoint = `https://api.cloudflare.com/client/v4/accounts/${cf.accountId}/ai/run/${upstreamModelId}`;
        const shortSlug = upstreamModelId.split('/').pop() ?? upstreamModelId;
        const cfExtras = filterDecisionExtrasForProvider(
          passthroughExtras,
          'cloudflare-workers-ai',
        );
        const res = await fetchWithTimeout(runtime.fetchImpl, endpoint, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${cf.apiToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            ...cfExtras,
            model: shortSlug,
            state: effectiveState,
            questions: normalizeDecisionQuestionsForProvider(questions, 'standard'),
          }),
        });
        await assertUpstreamOk(res, provider, cf.apiToken);
        const json = (await res.json()) as {
          result?: Record<string, unknown>;
          answers?: unknown;
        };
        const unwrapped =
          json.result && typeof json.result === 'object' && !Array.isArray(json.result)
            ? json.result
            : json && typeof json === 'object' && !Array.isArray(json)
              ? (json as Record<string, unknown>)
              : {};
        const normalized = JSON.stringify({
          ...unwrapped,
          model: candidate.model.id,
          provider: 'cloudflare-workers-ai',
        });
        return {
          body: new TextEncoder().encode(normalized),
          contentType: 'application/json; charset=utf-8',
          upstreamOrigin: 'https://api.cloudflare.com',
          upstreamRequestId: res.headers.get('cf-ray'),
        };
      }

      throw new MediaUpstreamError({
        status: 400,
        provider,
        code: 'unsupported_decision_provider',
        message: `Provider "${provider}" is not supported for /v1/decisions.`,
      });
    },
  });
});
