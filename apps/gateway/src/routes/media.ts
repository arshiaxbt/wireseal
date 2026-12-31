// SPDX-License-Identifier: AGPL-3.0-only
import { detectSilentModelSwap } from '../lib/tool-safety.js';
import { validDecision, validDecisionQuestions } from '../lib/decision-contract.js';
import { OPENROUTER_STRICT } from '../lib/upstreams/openrouter-policy.js';
import { Buffer } from 'node:buffer';
import {
  bytesToBase64,
  detectProviderFromKeyPrefix,
  generateReceiptId,
  getMediaModelById,
  MEDIA_MODELS,
  parseCloudflareByokCredential,
  parseModelSlugModifiers,
  PROVIDER_METADATA,
  resolveMediaModelOrAlias,
  WIRESEAL_HEADERS,
  type MediaModality,
  type MediaUpstreamRoute,
  type QuotaSource,
  type ProviderRoutingPreferences,
  type UpstreamProviderId,
  type WiresealErrorCode,
  type WiresealErrorContext,
  type WiresealExhaustedProviderInfo,
  type WiresealMediaModel,
} from '@wireseal/shared';
import { Hono, type Context } from 'hono';
import { resolveReceiptStore, safeWaitUntil, type AppEnv } from '../env.js';
import {
  authenticateRequest,
  hasInferenceScope,
  incrementApiKeyUsageAsync,
  isMediaModelAllowedByPrincipal,
  parseHeaderZdrOnly,
  resolveAllUserProviderCredentials,
  resolveStatelessQuotaSource,
  type AuthenticatedPrincipal,
  type ResolvedProviderCredential,
} from '../lib/auth.js';
import {
  readBoundedBytesFromStream,
  readBoundedRequestBytes,
  readBoundedRequestText,
} from '../lib/body-limit.js';
import {
  isProviderOfflineInCatalogOrOutages,
  readActiveProviderOutages,
  readCachedCatalogSyncV2,
  readModelHealthSnapshot,
} from '../lib/catalog-sync.js';
import {
  type CachedEdgeResponseEntry,
  buildPrincipalCacheScopeKey,
  computeEdgeCacheUrl,
  readEdgeResponseCache,
  resolveEdgeCacheDecision,
  writeEdgeResponseCache,
} from '../lib/edge-cache.js';
import { getRequestFlags } from '../lib/feature-flags.js';
import {
  acquireQuotaWithCooldowns,
  BALANCE_EXHAUSTED_COOLDOWN_REASON,
  BALANCE_EXHAUSTED_COOLDOWN_SECONDS,
  buildRateLimitHeadersFromInfo,
  clampCooldownSeconds,
  DEFAULT_LEASE_TTL_MS,
  getActiveProviderCooldowns,
  releaseQuotaAndRecordCall,
  releaseQuotaLease,
  setProviderCooldown,
  type CooldownRecord,
} from '../lib/quota-do.js';
import { getWarmLiveProviderSpeedMapSync, recordLiveTelemetryFailure } from '../lib/live-telemetry.js';
import { assertSafeMediaInputUrl } from '../lib/upstreams/google-gemini.js';
import {
  fetchUpstreamHeaders,
  MAX_UPSTREAM_RESPONSE_BYTES,
  parseRetryAfterSeconds,
  SecurityPolicyError,
} from '../lib/upstreams/types.js';
import {
  buildWiresealHeaders,
  createSignedWiresealReceipt,
  emitGatewayTelemetryAndObservability,
  parseReceiptPersistSampleRate,
  reportReceiptPersistence,
  shouldPersistReceiptForRequest,
} from '../lib/receipt-stream.js';
import {
  isRedactEnabled,
  parseRedactMode,
  redactTextInMemory,
  redactUnknownJsonValue,
  unmaskUnknownJsonValue,
  type RedactionSession,
} from '../lib/redact-shield.js';
import { SigningKeyUnavailableError } from '../lib/signing.js';
import {
  classifyStructuralPaidFlipError,
  getEffectiveProviderSpeedScore,
  isNeverStopHeaderEnabled,
  isRouteQuarantined,
  loadUnifiedModelStatusMap,
  parseProviderRoutingPreferences,
} from '../lib/router.js';

const DEFAULT_MEDIA_TIMEOUT_MS = 45_000;
const CARTESIA_API_VERSION = '2026-08-14';

function mediaEndpoint(base: string | undefined, fallback: string, path: string): string {
  const root = (base?.trim() || fallback)
    .replace(/\/+$/, '')
    .replace(/\/(chat\/completions|rerank|embeddings|decisions)$/i, '');
  return `${root}/${path}`;
}

function openRouterEndpoint(base: string | undefined, path: string): string {
  return mediaEndpoint(base, 'https://openrouter.ai/api/v1', path);
}

function nvidiaEndpoint(base: string | undefined, path: string): string {
  const fallback = path === 'embeddings' || path === 'decisions'
    ? 'https://integrate.api.nvidia.com/v1' : 'https://ai.api.nvidia.com/v1';
  return mediaEndpoint(base, fallback, path);
}

export function normalizeOpenRouterRerankEndpoint(rawBaseUrl?: string): string {
  return openRouterEndpoint(rawBaseUrl, 'rerank');
}

export const MAX_AUDIO_UPLOAD_BYTES = 25 * 1024 * 1024; // 25 MiB cap for STT uploads
const MAX_MEDIA_UPLOAD_BYTES = MAX_AUDIO_UPLOAD_BYTES;
const MAX_MULTIPART_ENVELOPE_OVERHEAD_BYTES = 65_536;

async function readBoundedMultipartFormData(
  c: Context<AppEnv>,
  maxTotalBytes = MAX_AUDIO_UPLOAD_BYTES + MAX_MULTIPART_ENVELOPE_OVERHEAD_BYTES,
): Promise<
  | { readonly ok: true; readonly formData: FormData }
  | { readonly ok: false; readonly reason: 'too_large' | 'invalid_multipart' }
> {
  const contentType = c.req.header('content-type') ?? '';
  if (!contentType.toLowerCase().includes('multipart/form-data')) {
    return { ok: false, reason: 'invalid_multipart' };
  }

  const result = await readBoundedRequestBytes(c, maxTotalBytes);
  if (!result.ok) {
    return { ok: false, reason: result.reason === 'too_large' ? 'too_large' : 'invalid_multipart' };
  }

  try {
    const boundedReq = new Request(c.req.url, {
      method: 'POST',
      headers: { 'Content-Type': contentType },
      body: result.bytes,
    });
    const formData = await boundedReq.formData();
    return { ok: true, formData };
  } catch {
    return { ok: false, reason: 'invalid_multipart' };
  }
}

function validateOptionalMediaImageField(
  rawImage: unknown,
): { readonly ok: true; readonly image?: string } | { readonly ok: false; readonly message: string } {
  if (rawImage === undefined || rawImage === null) {
    return { ok: true };
  }
  if (typeof rawImage !== 'string') {
    return {
      ok: false,
      message: 'Field "image" must be a public HTTPS URL or base64 data: URI string.',
    };
  }
  const trimmed = rawImage.trim();
  if (!trimmed) {
    return { ok: true };
  }
  try {
    assertSafeMediaInputUrl(trimmed);
    return { ok: true, image: trimmed };
  } catch (err) {
    return {
      ok: false,
      message:
        err instanceof SecurityPolicyError
          ? err.message
          : 'Field "image" must be a public HTTPS URL or base64 data: URI.',
    };
  }
}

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
  'fish-audio',
  'google-ai-studio',
  'inworld',
  'cloudflare-workers-ai',
  'groq',
  'vaaya',
]);

const DECISION_ALLOWED_EXTRAS_BY_PROVIDER: Readonly<
  Record<
    'google-ai-studio' | 'openrouter' | 'nvidia-nim' | 'cloudflare-workers-ai' | 'munito',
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
  // Munito /systemone synchronous ZDR endpoint accepts only model, state, questions, and optional images (never store/background/overflow).
  munito: new Set(['images']),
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
  readonly zdrRequired: boolean;
  readonly model: WiresealMediaModel;
  readonly route: MediaUpstreamRoute;
  readonly apiKey: string;
  readonly keyLabel: string;
  readonly quotaSource: QuotaSource;
}

interface MediaEvidence {
  readonly returnedModel?: string;
  readonly promptTokens?: number;
  readonly completionTokens?: number;
  readonly totalTokens?: number;
}

interface MediaUpstreamOutput extends MediaEvidence {
  readonly status?: 202;
  readonly body: Uint8Array;
  /** Only unmodified provider bytes can serve as model and usage evidence. */
  readonly passthrough?: boolean;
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

  constructor(opts: {
    status: number;
    message: string;
    provider: UpstreamProviderId;
    code?: string;
    retryAfterSeconds?: number | null;
  }) {
    super(opts.message);
    this.name = 'MediaUpstreamError';
    this.status = opts.status;
    this.provider = opts.provider;
    this.code = opts.code ?? 'upstream_error';
    this.retryAfterSeconds = opts.retryAfterSeconds ?? null;
  }
}

async function sha256BytesHex(bytes: Uint8Array): Promise<string> {
  const input: Uint8Array<ArrayBuffer> =
    bytes.buffer instanceof ArrayBuffer
      ? new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength)
      : new Uint8Array(bytes);
  const digest = await crypto.subtle.digest('SHA-256', input);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function uint8ToBase64(bytes: Uint8Array): string {
  return Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString('base64');
}

function base64ToUint8(b64: string): Uint8Array {
  const binary = atob(b64.replace(/\s+/g, ''));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function speechContentType(format: string, fallback = 'audio/mpeg'): string {
  const name = format.toLowerCase();
  if (name === 'mp3') return 'audio/mpeg';
  return ['wav', 'opus', 'pcm', 'flac', 'aac'].includes(name) ? 'audio/' + name : fallback;
}

function wrapPcm16AsWav(pcm: Uint8Array, mimeType: string): Uint8Array {
  const parameter = (pattern: RegExp, fallback: number) => {
    const raw = pattern.exec(mimeType)?.[1]?.trim();
    if (raw === undefined) return fallback;
    return /^(?:"\d+"|\d+)$/.test(raw) ? Number(raw.replaceAll('"', '')) : NaN;
  };
  const sampleRate = parameter(/;\s*rate\s*=([^;]*)/i, 24_000);
  const numChannels = parameter(/;\s*channels\s*=([^;]*)/i, 1);
  const bitsPerSample = 16;
  const byteRate = (sampleRate * numChannels * bitsPerSample) / 8;
  const blockAlign = (numChannels * bitsPerSample) / 8;
  if (!(byteRate > 0 && byteRate <= 0xffffffff && blockAlign <= 0xffff) || pcm.byteLength % blockAlign !== 0) {
    throw invalidMediaOutput('google-ai-studio', 'Invalid PCM format or incomplete sample frame.');
  }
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

type MediaFetch = (url: string, init: RequestInit) => Promise<Response>;
type MediaInvoker = (
  candidate: MediaCandidate, fetchMedia: MediaFetch, readJson: (res: Response) => Promise<unknown>,
) => Promise<MediaUpstreamOutput>;

function mediaEvidence(value: unknown, provider: UpstreamProviderId): MediaEvidence {
  if (!isRecord(value)) throw invalidMediaOutput(provider, 'Invalid upstream JSON envelope.');
  const result = isRecord(value.result) ? value.result : value;
  for (const envelope of result === value ? [value] : [value, result]) {
    if (envelope.error || envelope.success === false ||
        (typeof envelope.status === 'string' && /^(error|failed|failure)$/i.test(envelope.status)) ||
        (typeof envelope.status === 'number' && envelope.status >= 400) ||
        (isRecord(envelope.errors) && Object.keys(envelope.errors).length) ||
        (Array.isArray(envelope.errors) && envelope.errors.length)) {
      throw invalidMediaOutput(provider, 'Upstream returned an error envelope.');
    }
  }
  const meta = isRecord(value.meta) ? value.meta : {};
  const usage = [value.usage, result.usage, value.usageMetadata, value.usage_metadata, meta.billed_units]
    .find(isRecord) ?? {};
  const tokens = (...values: unknown[]) => values.find((n): n is number =>
    typeof n === 'number' && Number.isSafeInteger(n) && n >= 0);
  const promptTokens = tokens(usage.prompt_tokens, usage.input_tokens, usage.promptTokenCount, usage.prompt_token_count);
  const completionTokens = tokens(usage.completion_tokens, usage.output_tokens, usage.candidatesTokenCount, usage.candidates_token_count);
  const totalTokens = tokens(usage.total_tokens, usage.totalTokenCount, usage.total_token_count);
  const model = [value.model, value.modelVersion, value.model_id, result.model, result.modelVersion, meta.model]
    .find((id): id is string => typeof id === 'string' && Boolean(id.trim()));
  return { returnedModel: model?.trim(), promptTokens, completionTokens, totalTokens };
}

/** Stop upstream buffering before the adapters call json(), text() or arrayBuffer(). */
function boundedMediaResponse(response: Response, candidate: MediaCandidate, signal: AbortSignal): Response {
  const provider = candidate.route.provider;
  if (response.status >= 300 && response.status < 400) {
    throw new MediaUpstreamError({
      provider, status: 502, code: 'upstream_redirect_blocked',
      message: `Upstream redirect blocked (HTTP ${response.status})`,
    });
  }
  // Body diagnostics can contain echoed requests or credentials. All adapters use the
  // same status, retry headers and stable error codes without reading an error body.
  if (!response.ok) {
    throw new MediaUpstreamError({
      provider,
      status: response.status,
      code: response.status === 402 ? 'upstream_payment_required'
        : response.status === 429 ? 'upstream_rate_limited' : 'upstream_http_error',
      message: `Upstream ${provider} returned HTTP ${response.status}.`,
      retryAfterSeconds: parseRetryAfterSeconds(response.headers.get('retry-after')),
    });
  }
  if (!response.body) return response;
  const binary = ['image', 'audio-tts', 'audio-s2s', '3d', 'video'].includes(candidate.model.modality);
  const maxBytes = binary ? MAX_MEDIA_UPLOAD_BYTES : MAX_UPSTREAM_RESPONSE_BYTES;
  const oversized = () => new MediaUpstreamError({
    provider, status: 502, code: 'upstream_response_too_large', message: 'Upstream media response too large.',
  });
  if (Number(response.headers.get('content-length')) > maxBytes) throw oversized();
  let total = 0;
  const body = response.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      total += chunk.byteLength;
      if (total > maxBytes) throw oversized();
      controller.enqueue(chunk);
    },
  }), { signal });
  return new Response(body, response);
}

async function invokeMediaCandidate(
  { c, invoker, validateJson, embeddingEncoding }: MediaPipelineOptions,
  candidate: MediaCandidate,
  deadlineMs: number,
): Promise<MediaUpstreamOutput> {
  const parent = c.req.raw.signal;
  const controller = new AbortController();
  const { signal } = controller;
  const abort = () => controller.abort();
  if (parent.aborted) abort();
  parent.addEventListener('abort', abort, { once: true });
  const remainingMs = deadlineMs - c.get('runtime').now();
  if (remainingMs <= 0) abort();
  const timer = setTimeout(abort, Math.max(0, remainingMs));
  let response: Response | undefined;
  const fetchMedia: MediaFetch = async (url, init) => {
    signal.throwIfAborted();
    response = await fetchUpstreamHeaders(c.get('runtime').fetchImpl, url, { ...init, redirect: 'manual', signal });
    signal.throwIfAborted();
    response = boundedMediaResponse(response, candidate, signal);
    return response;
  };
  try {
    signal.throwIfAborted();
    const provider = candidate.route.provider;
    let evidence: MediaEvidence | undefined;
    const output = await invoker(candidate, fetchMedia, async (res) => {
      const raw: unknown = await res.json();
      evidence = mediaEvidence(raw, provider);
      return raw;
    });
    signal.throwIfAborted();
    let body = output.body;
    if (validateJson || output.contentType.toLowerCase().includes('json')) {
      const value: unknown = JSON.parse(new TextDecoder().decode(body));
      // Pass-through adapters preserve the original bytes. Normalizers capture evidence
      // before substituting the public model slug.
      if (output.passthrough) evidence = mediaEvidence(value, provider);
      if (candidate.model.modality === 'audio-stt' && (!isRecord(value) || typeof value.text !== 'string')) {
        throw invalidMediaOutput(provider, 'Missing upstream transcript.');
      }
      if (validateJson && output.status !== 202 && !validateJson(value, provider)) {
        throw invalidMediaOutput(provider, `Invalid upstream ${candidate.model.modality} response.`);
      }
      if (embeddingEncoding && isRecord(value) && Array.isArray(value.data)) {
        for (const row of value.data) {
          if (embeddingEncoding === 'base64' && Array.isArray(row.embedding)) {
            const bytes = new Uint8Array(row.embedding.length * 4);
            const view = new DataView(bytes.buffer);
            row.embedding.forEach((n: number, i: number) => view.setFloat32(i * 4, n, true));
            row.embedding = uint8ToBase64(bytes);
          } else if (embeddingEncoding === 'float' && typeof row.embedding === 'string') {
            row.embedding = decodeEmbedding(row.embedding);
          }
        }
        body = new TextEncoder().encode(JSON.stringify(value));
      }
    }
    if (
      candidate.model.modality === 'audio-tts' &&
      (!output.body.byteLength || !/^(?:audio\/|application\/octet-stream\b)/i.test(output.contentType))
    ) {
      throw invalidMediaOutput(provider, 'Upstream returned no audio payload.');
    }
    const returnedModel = evidence?.returnedModel ?? response?.headers.get('x-model-id')?.trim() ??
      response?.headers.get('x-model')?.trim();
    return { ...output, ...evidence, body, returnedModel };
  } catch (error) {
    if (signal.aborted && !parent.aborted) {
      throw new MediaUpstreamError({
        status: 504,
        provider: candidate.route.provider,
        code: 'upstream_timeout',
        message: 'Upstream media request timed out.',
      });
    }
    throw error;
  } finally {
    clearTimeout(timer);
    parent.removeEventListener('abort', abort);
    if (response?.body && !response.body.locked) void response.body.cancel().catch(() => {});
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function decodeEmbedding(value: string): number[] | null {
  if (!value || value.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(value)) return null;
  const bytes = Buffer.from(value, 'base64');
  if (!bytes.length || bytes.byteLength % 4 !== 0 || bytes.toString('base64') !== value) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const vector: number[] = [];
  for (let i = 0; i < bytes.byteLength; i += 4) {
    const n = view.getFloat32(i, true);
    if (!Number.isFinite(n)) return null;
    vector.push(n);
  }
  return vector;
}

function validEmbeddings(value: unknown, count: number): boolean {
  if (!isRecord(value) || !Array.isArray(value.data) || !count || value.data.length !== count) return false;
  const indices = new Set<number>();
  let dimensions: number | undefined;
  return value.data.every((row, i) => {
    if (!isRecord(row)) return false;
    const vector = typeof row.embedding === 'string' ? decodeEmbedding(row.embedding) : row.embedding;
    if (!Array.isArray(vector) || !vector.length) return false;
    dimensions ??= vector.length;
    if (dimensions !== vector.length) return false;
    const index = row.index === undefined ? i : row.index;
    if (typeof index !== 'number' || !Number.isInteger(index) || index < 0 || index >= count || indices.has(index)) {
      return false;
    }
    indices.add(index);
    return vector.every((n) => typeof n === 'number' && Number.isFinite(Math.fround(n)));
  });
}

function validJsonBody(text: string, validate: (value: unknown) => boolean): boolean {
  try {
    return validate(JSON.parse(text));
  } catch {
    return false;
  }
}

function invalidMediaOutput(provider: UpstreamProviderId, message: string): MediaUpstreamError {
  return new MediaUpstreamError({ provider, status: 502, code: 'invalid_upstream_response', message });
}

function validJobLocation(location: string, endpoint: string): boolean {
  try {
    const url = new URL(location, endpoint);
    return /^https?:$/.test(url.protocol) && !url.username && !url.password &&
      !location.startsWith('//') && !location.includes('\\');
  } catch {
    return false;
  }
}

async function pendingNvidiaJob(res: Response, endpoint: string): Promise<MediaUpstreamOutput> {
  const text = await res.text();
  const metadata: unknown = text.trim() ? JSON.parse(text) : {};
  const requestId = res.headers.get('nvcf-reqid') ?? (isRecord(metadata) ? metadata['nvcf-reqid'] : null);
  const location = res.headers.get('location');
  const retryAfter = res.headers.get('retry-after');
  if (
    !isRecord(metadata) || metadata.error ||
    (requestId != null && (typeof requestId !== 'string' || !/^[\w.:-]{1,256}$/.test(requestId))) ||
    (!requestId && !location && metadata.status !== 'pending') ||
    (location && !validJobLocation(location, endpoint))
  ) {
    throw invalidMediaOutput('nvidia-nim', 'Missing or invalid pending job metadata.');
  }
  return {
    status: 202,
    body: new TextEncoder().encode(JSON.stringify({
      status: 'pending',
      ...(requestId ? { 'nvcf-reqid': requestId } : {}),
    })),
    contentType: 'application/json; charset=utf-8',
    upstreamOrigin: new URL(endpoint).origin,
    upstreamRequestId: requestId ?? null,
    extraHeaders: {
      ...(requestId ? { 'nvcf-reqid': requestId } : {}),
      ...(location ? { Location: location } : {}),
      ...(retryAfter && parseRetryAfterSeconds(retryAfter) !== null ? { 'Retry-After': retryAfter } : {}),
    },
  };
}

function inferAudioMimeType(fileType?: string, fileName?: string): string {
  const trimmedType = fileType?.trim().toLowerCase();
  if (trimmedType && trimmedType.startsWith('audio/')) {
    return trimmedType;
  }
  const lowerName = (fileName ?? '').trim().toLowerCase();
  if (lowerName.endsWith('.wav')) return 'audio/wav';
  if (lowerName.endsWith('.ogg') || lowerName.endsWith('.oga')) return 'audio/ogg';
  if (lowerName.endsWith('.flac')) return 'audio/flac';
  if (lowerName.endsWith('.m4a') || lowerName.endsWith('.mp4')) return 'audio/mp4';
  if (lowerName.endsWith('.webm')) return 'audio/webm';
  if (lowerName.endsWith('.aac')) return 'audio/aac';
  return 'audio/mpeg';
}

function normalizeTextEmbeddingInputs(
  rawInput: unknown,
  provider: UpstreamProviderId,
  providerLabel: string,
): string[] {
  if (typeof rawInput === 'string') {
    if (rawInput.length === 0) {
      throw new MediaUpstreamError({
        status: 400,
        provider,
        code: 'invalid_embeddings_input',
        message: `${providerLabel} embeddings require a non-empty string or string[] input.`,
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
        message: `${providerLabel} embeddings require a non-empty string[] input.`,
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
          message: `${providerLabel} embeddings only accept string or string[] text inputs.`,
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
    message: `${providerLabel} embeddings only accept string or string[] text inputs.`,
  });
}

function normalizeGeminiEmbeddingContents(
  rawInput: unknown,
  provider: UpstreamProviderId,
): Array<{ readonly parts: readonly Record<string, unknown>[] }> {
  const toContent = (item: unknown): { readonly parts: readonly Record<string, unknown>[] } => {
    if (typeof item === 'string') {
      if (item.length === 0) {
        throw new MediaUpstreamError({
          status: 400,
          provider,
          code: 'invalid_embeddings_input',
          message: 'Google Gemini embeddings require non-empty input.',
        });
      }
      return { parts: [{ text: item }] };
    }
    if (item && typeof item === 'object' && !Array.isArray(item)) {
      const obj = item as Record<string, unknown>;
      if (Array.isArray(obj.parts) && obj.parts.length > 0) {
        return { parts: obj.parts as Record<string, unknown>[] };
      }
      if (typeof obj.text === 'string' && obj.text.length > 0) {
        return { parts: [{ text: obj.text }] };
      }
    }
    throw new MediaUpstreamError({
      status: 400,
      provider,
      code: 'invalid_embeddings_input',
      message: 'Google Gemini embeddings require string, string[], or Gemini content parts.',
    });
  };

  if (Array.isArray(rawInput)) {
    if (rawInput.length === 0) {
      throw new MediaUpstreamError({
        status: 400,
        provider,
        code: 'invalid_embeddings_input',
        message: 'Google Gemini embeddings require a non-empty input array.',
      });
    }
    return rawInput.map(toContent);
  }
  return [toContent(rawInput)];
}

function inferExplicitMediaProvider(options: {
  readonly explicitKey: string;
  readonly explicitProviderRaw: string;
  readonly resolvedModel: WiresealMediaModel;
}): UpstreamProviderId | null {
  const { explicitKey, explicitProviderRaw, resolvedModel } = options;
  if (explicitProviderRaw && Object.hasOwn(PROVIDER_METADATA, explicitProviderRaw)) {
    return explicitProviderRaw as UpstreamProviderId;
  }

  const detected = detectProviderFromKeyPrefix(explicitKey);
  if (detected) {
    return detected;
  }

  return resolvedModel.routes[0]?.provider ?? null;
}

function mediaProviderAllowed(
  provider: UpstreamProviderId,
  pin?: string,
  prefs?: ProviderRoutingPreferences,
): boolean {
  return (!pin || provider === pin) &&
    (!prefs?.only || prefs.only.includes(provider)) &&
    !prefs?.ignore?.includes(provider);
}

async function readJsonMediaBody(
  c: Context<AppEnv>,
): Promise<
  | {
      readonly ok: true;
      readonly text: string;
      readonly parsed: Record<string, unknown>;
      readonly providerPrefs: ProviderRoutingPreferences | undefined;
    }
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
    const providerPrefs = parseProviderRoutingPreferences(parsed.provider, c.req.raw.headers);
    // Provider IDs and ZDR ordering are local to the gateway. OpenRouter
    // also understands throughput, latency, allow_fallbacks and data_collection.
    if (isRecord(parsed.provider)) {
      delete parsed.provider.only;
      delete parsed.provider.ignore;
      delete parsed.provider.order;
      if (providerPrefs?.sort === 'zdr') delete parsed.provider.sort;
      if (Object.keys(parsed.provider).length === 0) delete parsed.provider;
    }
    return { ok: true, text: bodyResult.text, parsed, providerPrefs };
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

function mediaChain(
  resolved: NonNullable<ReturnType<typeof resolveMediaModelOrAlias>>,
  expectedModalities: readonly MediaModality[],
  allowFallback: boolean,
): WiresealMediaModel[] {
  const models = new Map([[resolved.model.id, resolved.model]]);
  const fallbacks = resolved.alias
    ? resolved.alias.fallbackModelIds.map(getMediaModelById)
    : allowFallback ? MEDIA_MODELS : [];
  for (const model of fallbacks) {
    if (model && expectedModalities.includes(model.modality)) models.set(model.id, model);
  }
  return [...models.values()];
}

export async function buildMediaCandidates(options: {
  readonly c: Context<AppEnv>;
  readonly principal: AuthenticatedPrincipal;
  readonly requestedModel: string;
  readonly expectedModalities: readonly MediaModality[];
  readonly userId: string;
  readonly zdrOnly: boolean;
  readonly allowFallback: boolean;
  readonly providerPrefs?: ProviderRoutingPreferences;
  readonly preloadedCooldowns?: readonly CooldownRecord[];
  readonly killedProviders?: ReadonlySet<UpstreamProviderId>;
}): Promise<
  | {
      readonly ok: true;
      readonly candidates: readonly MediaCandidate[];
      readonly cooled: readonly WiresealExhaustedProviderInfo[];
      readonly requiredProviders: readonly UpstreamProviderId[];
      readonly connectedProviders: readonly UpstreamProviderId[];
    }
  | {
      readonly ok: false;
      readonly status: 400 | 401 | 403 | 404 | 422 | 503;
      readonly code: string;
      readonly message: string;
      readonly wireseal?: WiresealErrorContext;
    }
> {
  const { c, principal, requestedModel, expectedModalities, zdrOnly, allowFallback } = options;
  const parsedSlug = parseModelSlugModifiers(requestedModel);
  const resolved = resolveMediaModelOrAlias(parsedSlug.baseModelId);
  if (!resolved) {
    return {
      ok: false,
      status: 404,
      code: 'model_not_found',
      message: `Unknown Wireseal media model "${requestedModel}". Query GET /v1/models?include_media=true for live models.`,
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

  // Scoped Virtual Key enforcement on pinned media models
  if (!resolved.alias && !isMediaModelAllowedByPrincipal(principal, resolved.model)) {
    return {
      ok: false,
      status: 403,
      code: 'model_not_allowed_for_key',
      message: `API key scope does not permit model "${resolved.model.id}".`,
    };
  }

  const runtime = c.get('runtime');
  const nowMs = runtime.now();
  const providerPrefs = options.providerPrefs;
  const explicitKey = c.req.header(WIRESEAL_HEADERS.PROVIDER_KEY)?.trim() || '';
  const explicitProviderRaw = c.req.header('x-wireseal-provider')?.trim().toLowerCase() || '';

  const targetModels = mediaChain(resolved, expectedModalities, allowFallback)
    .filter((model) => isMediaModelAllowedByPrincipal(principal, model));
  if (targetModels.length === 0) {
    return {
      ok: false,
      status: 403,
      code: 'model_not_allowed_for_key',
      message: `API key scope does not permit model "${resolved.model.id}".`,
    };
  }

  const killedProviders = options.killedProviders ?? (await getRequestFlags(c, principal.userId)).killedProviders;
  const credsByProvider = new Map<UpstreamProviderId, ResolvedProviderCredential[]>();
  const requiredProviders = [
    ...new Set(
      targetModels.flatMap((m) =>
        m.routes
          .filter((r) => (!zdrOnly || r.privacyPolicy === 'zdr') &&
            mediaProviderAllowed(r.provider, explicitProviderRaw, providerPrefs))
          .map((r) => r.provider),
      ),
    ),
  ];
  if (requiredProviders.length === 0) {
    if (zdrOnly) {
      return {
        ok: false,
        status: 422,
        code: 'zdr_route_unavailable',
        message: `No Zero-Data-Retention (ZDR) media route is available for "${resolved.model.id}".`,
        wireseal: { code: 'zdr_route_unavailable', requiredProviders, connectedProviders: [], suggestedModifiers: [] },
      };
    }
    return {
      ok: false,
      status: 400,
      code: 'invalid_media_provider',
      message: 'The requested provider does not serve this media model or its allowed fallbacks.',
    };
  }
  const candidateProviderAllowlist = new Set(requiredProviders);

  if (explicitKey) {
    const inferred = inferExplicitMediaProvider({
      explicitKey,
      explicitProviderRaw,
      resolvedModel: resolved.model,
    });
    if (inferred) {
      credsByProvider.set(inferred, [
        {
          provider: inferred,
          keyLabel: 'header',
          apiKey: explicitKey,
          quotaSource: resolveStatelessQuotaSource(inferred, explicitKey, principal.statelessProviderAuth),
        },
      ]);
    }
  }

  const [allCreds, cooldowns, activeOutages, healthSnapshot, cachedCatalog, statuses] = await Promise.all([
    explicitKey
      ? Promise.resolve(null)
      // Pass the authentic principal (preserving real `isPlayground`!) so anonymous Playground traffic never wakes Neon Postgres!
      : resolveAllUserProviderCredentials({
          principal: {
            ...options.principal,
            zdrOnly,
          },
          env: c.env,
          nowMs,
          fetchImpl: runtime.fetchImpl,
          skipOAuthRefresh: killedProviders,
          candidateProviders: candidateProviderAllowlist,
          onBackgroundWrite: (p) => safeWaitUntil(c, p),
          runtimeResolver: runtime.resolveProviderCredential,
          runtimeListResolver: runtime.resolveUserCredentials,
        }),
    options.preloadedCooldowns !== undefined
      ? Promise.resolve(options.preloadedCooldowns)
      : getActiveProviderCooldowns(c.env, {
          userId: options.userId,
          nowMs,
        }).catch(() => []),
    readActiveProviderOutages(c.env, nowMs),
    readModelHealthSnapshot(c.env, nowMs),
    readCachedCatalogSyncV2(c.env, nowMs),
    loadUnifiedModelStatusMap(c.env, nowMs),
  ]);
  if (allCreds) {
    for (const [provider, list] of allCreds.entries()) {
      credsByProvider.set(provider, [...list]);
    }
  }
  const active = new Map(
    cooldowns.filter((cd) => cd.cooldownUntilMs > nowMs).map((cd) => [`${cd.provider}:${cd.keyLabel}`, cd]),
  );
  const candidates: MediaCandidate[] = [];
  const cooled = new Map<string, WiresealExhaustedProviderInfo>();
  let skippedOfflineOrPaused = false;
  const offlinePausedProviders = new Set<UpstreamProviderId>();
  const order = new Map(providerPrefs?.order?.map((provider, i) => [provider, i]));
  const sort = providerPrefs?.sort ?? (parsedSlug.modifiers.fast ? 'latency' : undefined);
  const speed = sort === 'latency' || sort === 'throughput' ? getWarmLiveProviderSpeedMapSync(nowMs) : null;

  for (const model of targetModels) {
    const healthEntry = healthSnapshot?.models[model.id];
    const status = statuses.get(model.id);
    const modelPruned = healthEntry?.state === 'pruned' || status?.liveAvailable === false;
    const sortedRoutes = [...model.routes].sort((a, b) => {
      const byOrder = (order.get(a.provider) ?? order.size) - (order.get(b.provider) ?? order.size);
      if (byOrder) return byOrder;
      if (sort === 'zdr') {
        const byPrivacy = Number(b.privacyPolicy === 'zdr') - Number(a.privacyPolicy === 'zdr');
        if (byPrivacy) return byPrivacy;
      } else if (sort) {
        const bySpeed = getEffectiveProviderSpeedScore(a.provider, sort, speed) -
          getEffectiveProviderSpeedScore(b.provider, sort, speed);
        if (bySpeed) return bySpeed;
      }
      return a.priority - b.priority;
    });
    for (const route of sortedRoutes) {
      if (zdrOnly && route.privacyPolicy !== 'zdr') continue;
      if (!candidateProviderAllowlist.has(route.provider)) continue;
      const creds = credsByProvider.get(route.provider);
      if (!creds || creds.length === 0) continue;

      const routeKey = `${route.provider}:${route.upstreamModelId}`;
      const routePruned = modelPruned || healthEntry?.routes?.[routeKey]?.state === 'pruned';
      const providerOffline = isProviderOfflineInCatalogOrOutages(
        route.provider,
        cachedCatalog,
        activeOutages,
        nowMs,
      );
      if (killedProviders.has(route.provider) || routePruned || providerOffline || isRouteQuarantined(status, route.provider)) {
        skippedOfflineOrPaused = true;
        offlinePausedProviders.add(route.provider);
        continue;
      }

      for (const cred of creds) {
        const key = `${route.provider}:${cred.keyLabel}`;
        const cooldown = active.get(key);
        if (cooldown) {
          cooled.set(key, {
            provider: route.provider,
            reason: cooldown.reason,
            retryAfterSeconds: Math.ceil((cooldown.cooldownUntilMs - nowMs) / 1000),
            cooldownUntilMs: cooldown.cooldownUntilMs,
          });
          continue;
        }
        candidates.push({ model, route, zdrRequired: zdrOnly, apiKey: cred.apiKey, keyLabel: cred.keyLabel, quotaSource: cred.quotaSource });
      }
    }
  }

  const connectedProviders = Array.from(credsByProvider.entries())
    .filter(([, list]) => list.length > 0)
    .map(([provider]) => provider);

  if (candidates.length === 0 && !cooled.size) {
    if (zdrOnly && !skippedOfflineOrPaused) {
      return {
        ok: false,
        status: 422,
        code: 'zdr_route_unavailable',
        message: `No Zero-Data-Retention (ZDR) media route is available for "${resolved.model.id}".`,
        wireseal: {
          code: 'zdr_route_unavailable',
          requiredProviders,
          connectedProviders,
          suggestedModifiers: [],
        },
      };
    }
    if (skippedOfflineOrPaused) {
      const offlineNames = [...offlinePausedProviders]
        .map((p) => PROVIDER_METADATA[p]?.name ?? p)
        .join(', ');
      return {
        ok: false,
        status: 503,
        code: 'model_offline',
        message: `Connected media provider(s) [${offlineNames}] are currently paused or offline for "${resolved.model.id}". Please retry later or connect an alternate provider.`,
        wireseal: {
          code: 'model_offline',
          requiredProviders,
          connectedProviders,
          suggestedModifiers: [],
        },
      };
    }
    const neededProviders = requiredProviders
      .map((p) => PROVIDER_METADATA[p].name)
      .join(', ');
    const supportsOAuth = requiredProviders.some((p) => PROVIDER_METADATA[p].oauthSupported);
    return {
      ok: false,
      status: 401,
      code: 'missing_provider_credential',
      message: `No connected free credential found for "${resolved.model.id}". Connect one of [${neededProviders}] in /keys or send ${WIRESEAL_HEADERS.PROVIDER_KEY}.`,
      wireseal: {
        code: 'user_credential_required',
        limitType: 'credential_required',
        requiredProviders,
        connectedProviders,
        supportsOAuth,
      },
    };
  }

  if (providerPrefs?.allow_fallbacks === false) candidates.splice(1);
  return { ok: true, candidates, cooled: [...cooled.values()], requiredProviders, connectedProviders };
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
  if (!hasInferenceScope(auth.principal)) {
    return {
      ok: false,
      response: c.json(
        {
          error: {
            message:
              'This OAuth token is restricted to read-only scope (mcp:read) and cannot invoke media/decision endpoints.',
            type: 'permission_error',
            code: 'insufficient_scope',
          },
        },
        403,
      ),
    };
  }
  return { ok: true, principal: auth.principal, startMs };
}

interface MediaPipelineOptions {
  readonly c: Context<AppEnv>;
  readonly principal: AuthenticatedPrincipal;
  readonly startMs: number;
  readonly requestedModel: string;
  readonly expectedModalities: readonly MediaModality[];
  readonly requestBytes: Uint8Array;
  readonly providerPrefs: ProviderRoutingPreferences | undefined;
  readonly cacheEligible?: boolean;
  readonly temperature?: number;
  readonly embeddingEncoding?: 'float' | 'base64';
  readonly cacheNormalizedBody?: unknown;
  readonly redactSession?: RedactionSession | null;
  readonly invoker: MediaInvoker;
  readonly validateJson?: (value: unknown, provider: string) => boolean;
}

async function runMediaPipeline(options: MediaPipelineOptions): Promise<Response> {
  const {
    c,
    principal,
    startMs,
    requestedModel,
    expectedModalities,
    requestBytes,
    cacheEligible,
    cacheNormalizedBody,
    redactSession,
    validateJson,
  } = options;
  const runtime = c.get('runtime');
  const parsedSlug = parseModelSlugModifiers(requestedModel);
  const zdrOnly =
    principal.zdrOnly ||
    parsedSlug.modifiers.zdr ||
    parseHeaderZdrOnly(c.req.raw.headers);
  const { providerPrefs } = options;
  const fallbacksDisabled = providerPrefs?.allow_fallbacks === false;
  const allowFallback = !fallbacksDisabled && (
    parsedSlug.modifiers.fallback ||
    c.req.header(WIRESEAL_HEADERS.ALLOW_FALLBACK)?.trim().toLowerCase() === 'true'
  );
  const neverStop = !fallbacksDisabled && (
    parsedSlug.modifiers.neverStop ||
    isNeverStopHeaderEnabled(c.req.header(WIRESEAL_HEADERS.NEVER_STOP))
  );
  const fast = parsedSlug.modifiers.fast;

  // Enforce scoped virtual key BEFORE checking edge cache so disallowed keys never read cache!
  const preResolved = resolveMediaModelOrAlias(parsedSlug.baseModelId);
  if (preResolved) {
    const allowedPrimary = isMediaModelAllowedByPrincipal(principal, preResolved.model);
    if (!preResolved.alias && !allowedPrimary) {
      return c.json(
        {
          error: {
            message: `API key scope does not permit model "${preResolved.model.id}".`,
            type: 'permission_error',
            code: 'model_not_allowed_for_key',
          },
        },
        403,
      );
    }
  }

  const tokenMetered = expectedModalities.includes('embeddings') || expectedModalities.includes('decision');
  const estimatedTokens = tokenMetered ? Math.max(1, Math.ceil(requestBytes.byteLength / 4)) : 0;
  let actualTokens = 0;

  // Overlap feature flags with the single QuotaCoordinatorDO acquire+cooldowns RPC
  const [featureFlags, { lease: mediaQuota, activeCooldowns: preloadedMediaCooldowns }] = await Promise.all([
    getRequestFlags(c, principal.userId),
    acquireQuotaWithCooldowns(c.env, {
      userId: principal.userId,
      ...(principal.apiKeyId ? { apiKeyId: principal.apiKeyId } : {}),
      modelId: preResolved?.model.id ?? parsedSlug.baseModelId,
      estimatedTokens,
      ttlMs: DEFAULT_LEASE_TTL_MS,
      quotaSource:
        principal.isPlayground && !principal.statelessProviderKey
          ? 'sandbox'
          : (principal.statelessProviderAuth ?? 'byok'),
      nowMs: runtime.now(),
      limits: {
        ...(principal.rateLimitRpm !== undefined ? { rpm: principal.rateLimitRpm } : {}),
        ...(principal.rateLimitRpd !== undefined ? { rpd: principal.rateLimitRpd } : {}),
        ...(principal.rateLimitTpd !== undefined ? { tpd: principal.rateLimitTpd } : {}),
      },
    }),
  ]);
  if (!mediaQuota.allowed) {
    const retryAfter = Math.max(1, Math.ceil(mediaQuota.retryAfterSeconds));
    const mediaQuotaCtx: WiresealErrorContext = {
      code: mediaQuota.reason as WiresealErrorCode,
      limitType:
        mediaQuota.reason === 'user_rpm_exceeded'
          ? 'rpm'
          : mediaQuota.reason === 'user_rpd_exceeded' || mediaQuota.reason === 'global_rpd_exceeded'
            ? 'rpd'
            : 'tpd',
      suggestedModifiers: [':never-stop'],
    };
    return c.json(
      {
        error: {
          message: `Quota exceeded (${mediaQuota.reason}). Retry after ${retryAfter}s.`,
          type: 'rate_limit_error',
          code: mediaQuota.reason,
          retry_after: retryAfter,
          wireseal: mediaQuotaCtx,
        },
      },
      429,
      {
        'Retry-After': String(retryAfter),
        ...buildRateLimitHeadersFromInfo(mediaQuota.rateLimit),
      },
    );
  }
  let ownsLease = true;
  try {
    if (c.req.raw.signal.aborted) return new Response(null, { status: 499 });
    // V5.0 Feature 3: Zero-Cost Edge Exact-Match Cache on /v1/embeddings, /v1/rerank, /v1/ocr, /v1/decisions
    const cacheDecision = cacheEligible
      ? resolveEdgeCacheDecision({
          headers: c.req.raw.headers,
          modifiers: parsedSlug.modifiers,
          principal,
          isDeterministicEndpoint: true,
          temperature: options.temperature,
          zdrOnly,
          stream: false,
          redactActive: redactSession?.active === true,
          redactedCount: redactSession?.redactedCount ?? 0,
          opaquePayload: expectedModalities.includes('ocr'),
          onlineActive: false,
        })
      : { active: false, bypass: false, ttlSeconds: 300, emitHeader: false };

    const explicitProviderPref = c.req.header('x-wireseal-provider')?.trim().toLowerCase() || undefined;
    let cachedHit: CachedEdgeResponseEntry | null = null;
    let edgeCacheUrl: string | null = null;
    if (cacheDecision.active && preResolved && expectedModalities.includes(preResolved.model.modality)) {
      edgeCacheUrl = await computeEdgeCacheUrl({
        userId: principal.userId,
        endpoint: c.req.path,
        canonicalModel: preResolved.model.id,
        providerPrefs: providerPrefs || explicitProviderPref || principal.statelessProviderKey ? {
          ...providerPrefs,
          ...(explicitProviderPref ? { pin: explicitProviderPref } : {}),
          ...(principal.statelessProviderKey ? { auth: principal.statelessProviderAuth ?? 'byok' } : {}),
        } : undefined,
        scopeKey: buildPrincipalCacheScopeKey(principal),
        routingPosture: {
          allowFallback,
          neverStop,
          fast,
        },
        ...(principal.statelessProviderKey
          ? { statelessProviderKey: principal.statelessProviderKey }
          : {}),
        normalizedBody: cacheNormalizedBody ?? new TextDecoder().decode(requestBytes),
      });
      const rawCachedHit = await readEdgeResponseCache(edgeCacheUrl, runtime.now(), featureFlags.killedProviders, c.req.raw.signal);
      if (rawCachedHit) {
        const served = mediaChain(preResolved, expectedModalities, allowFallback || neverStop)
          .find((model) => model.id === rawCachedHit.modelServed);
        if (
          served &&
          served.routes.some((route) => route.provider === rawCachedHit.upstreamProvider &&
            mediaProviderAllowed(route.provider, explicitProviderPref, providerPrefs)) &&
          isMediaModelAllowedByPrincipal(principal, served) &&
          (!validateJson || validJsonBody(rawCachedHit.bodyText, (value) => validateJson(value, rawCachedHit.upstreamProvider)))
        ) {
          cachedHit = rawCachedHit;
        }
      }
    }

    let output: MediaUpstreamOutput;
    let candidate: MediaCandidate | undefined;
    let attemptedProviders: string[];
    let failoverCount = 0;
    let failoverReason: string | undefined;
    if (cachedHit) {
      output = {
        body: new TextEncoder().encode(cachedHit.bodyText),
        contentType: cachedHit.contentType,
        upstreamRequestId: 'edge-cache-hit',
        upstreamOrigin: '',
      };
      attemptedProviders = [cachedHit.upstreamProvider];
    } else {
      const plan = await buildMediaCandidates({
        c,
        principal,
        requestedModel,
        expectedModalities,
        userId: principal.userId,
        zdrOnly,
        allowFallback: allowFallback || neverStop,
        providerPrefs,
        preloadedCooldowns: preloadedMediaCooldowns,
        killedProviders: featureFlags.killedProviders,
      });
      if (c.req.raw.signal.aborted) return new Response(null, { status: 499 });
      if (!plan.ok) {
        return c.json(
          {
            error: {
              message: plan.message,
              type:
                plan.status === 401
                  ? 'authentication_error'
                  : plan.status === 403
                    ? 'permission_error'
                    : plan.status === 503
                      ? 'server_error'
                      : 'invalid_request_error',
              code: plan.code,
              ...(plan.wireseal ? { wireseal: plan.wireseal } : {}),
            },
          },
          plan.status,
        );
      }

      const result = await executeMediaCandidates(options, plan);
      if (result instanceof Response) return result;
      ({ candidate, output, attemptedProviders, failoverCount, failoverReason } = result);
    }

    // Only the provider invocation and validation can fail over. Once a result is
    // selected, signing, storage and accounting run exactly once, including on hits.
    if (c.req.raw.signal.aborted) return new Response(null, { status: 499 });
    if (
      candidate &&
      redactSession?.active &&
      redactSession.mode === 'reversible' &&
      redactSession.redactedCount > 0 &&
      output.contentType.toLowerCase().includes('json')
    ) {
      try {
        const decoded = JSON.parse(new TextDecoder().decode(output.body)) as unknown;
        const unmasked = unmaskUnknownJsonValue(decoded, redactSession);
        output = { ...output, body: new TextEncoder().encode(JSON.stringify(unmasked)) };
      } catch {
        // Other media endpoints may return non-JSON bytes.
      }
    }
    const promptTokens = output.promptTokens ?? cachedHit?.promptTokens ?? null;
    const completionTokens = output.completionTokens ?? cachedHit?.completionTokens ?? null;
    const reported = (promptTokens ?? 0) + (completionTokens ?? 0);
    if (!cachedHit && tokenMetered) {
      actualTokens = promptTokens === null && completionTokens === null && output.totalTokens === undefined
        ? estimatedTokens : Math.max(reported, output.totalTokens ?? 0);
    }
    const silentSwapDetected = candidate && output.returnedModel
      ? detectSilentModelSwap(candidate.route.upstreamModelId, output.returnedModel, candidate.model.id)
      : undefined;
    const status = output.status ?? 200;
    const endMs = runtime.now();
    const latencyMs = Math.max(1, endMs - startMs);
    const receiptId = generateReceiptId();
    const [requestSha256, responseSha256] = await Promise.all([
      sha256BytesHex(requestBytes),
      sha256BytesHex(output.body),
    ]);
    const route = {
      receiptId,
      modelRequested: requestedModel,
      modelServed: cachedHit?.modelServed ?? candidate!.model.id,
      upstreamProvider: cachedHit?.upstreamProvider ?? candidate!.route.provider,
      upstreamRequestId: output.upstreamRequestId,
      proofTier: cachedHit?.proofTier ?? ('T1-Audited' as const),
      quotaSource: cachedHit?.quotaSource ?? candidate!.quotaSource,
      silentSwapDetected,
      toolCallSafety: 'no-tools' as const,
      zdrEnforced: zdrOnly && candidate?.route.privacyPolicy === 'zdr',
      failoverCount,
      failoverReason,
      attemptedProviders,
    };
    const signedReceipt = await createSignedWiresealReceipt({
      ...route,
      env: c.env,
      stream: false,
      requestSha256,
      responseSha256,
      promptTokens,
      completionTokens,
      ttftMs: latencyMs,
      latencyMs,
      issuedAtIso: new Date(endMs).toISOString(),
      ...(candidate ? {
        upstreamOrigin: output.upstreamOrigin,
        upstreamModelRequested: candidate.route.upstreamModelId,
        upstreamModelReturned: output.returnedModel,
        privacyPolicy: candidate.route.privacyPolicy,
      } : {}),
    });

    if (c.req.raw.signal.aborted) return new Response(null, { status: 499 });
    const syncReceipt = c.req.header('x-wireseal-sync-receipt') === 'true';
    const shouldPersist = shouldPersistReceiptForRequest({
      headers: c.req.raw.headers,
      isPlayground: principal.isPlayground,
      isLiveProof: principal.isLiveProof,
      receiptId,
      // Sync explicitly requests a write, while an explicit persistence opt-out still wins.
      sampleRate: syncReceipt ? 1 : parseReceiptPersistSampleRate(c.env.RECEIPT_PERSIST_SAMPLE_RATE),
    });
    const persistence = await reportReceiptPersistence({
      headers: c.req.raw.headers,
      receiptStore: resolveReceiptStore(c.env, runtime.receiptStore),
      shouldPersist,
      receipt: signedReceipt,
      onBackgroundWrite: (promise) => safeWaitUntil(c, promise),
    });
    if (syncReceipt && persistence === 'failed') {
      return c.json({ error: {
        message: 'Receipt storage is unavailable.',
        type: 'server_error',
        code: 'receipt_storage_error',
      } }, 503, { 'X-Wireseal-Receipt-Persistence': 'failed', 'X-Wireseal-Receipt-Persisted': 'false' });
    }
    if (!cachedHit && !silentSwapDetected && status === 200 && edgeCacheUrl && output.contentType.toLowerCase().includes('json')) {
      safeWaitUntil(c, writeEdgeResponseCache(edgeCacheUrl, {
        bodyText: new TextDecoder().decode(output.body),
        contentType: output.contentType,
        modelServed: route.modelServed,
        upstreamProvider: route.upstreamProvider,
        proofTier: route.proofTier,
        quotaSource: route.quotaSource,
        promptTokens,
        completionTokens,
      }, cacheDecision.ttlSeconds, endMs).catch(() => {}));
    }

    const usage = {
      userId: principal.userId,
      modelId: route.modelServed,
      modelRequested: requestedModel,
      provider: route.upstreamProvider,
      promptTokens: promptTokens ?? 0,
      completionTokens: completionTokens ?? 0,
      cacheHit: Boolean(cachedHit),
      status,
      latencyMs,
      failoversDodged: failoverCount,
      apiKeyId: principal.apiKeyId,
      receiptId,
      nowMs: endMs,
    };
    ownsLease = false;
    safeWaitUntil(c, Promise.allSettled([
      releaseQuotaAndRecordCall(c.env, { ...usage, leaseId: mediaQuota.leaseId, actualTokens }),
      incrementApiKeyUsageAsync({
        env: c.env,
        apiKeyId: principal.apiKeyId,
        userId: principal.userId,
        nowMs: endMs,
        onApiKeyUsed: runtime.onApiKeyUsed,
      }),
      !cachedHit && emitGatewayTelemetryAndObservability({
        ...usage,
        env: c.env,
        fetchImpl: runtime.userOutboundFetchImpl ?? runtime.fetchImpl,
        protocol: 'openai',
        operationName: candidate?.model.modality,
        silentSwapDetected,
        modelServed: route.modelServed,
        upstreamProvider: route.upstreamProvider,
        quotaSource: route.quotaSource,
        stream: false,
        ttftMs: latencyMs,
        failoverCount,
        zdrEnforced: route.zdrEnforced,
        redactedCount: redactSession?.redactedCount ?? 0,
      }),
    ]));

    const wiresealHeaders = buildWiresealHeaders({
      ...route,
      persistence,
      rateLimit: mediaQuota.rateLimit,
      cacheStatus: cachedHit ? 'HIT' : cacheDecision.active ? 'MISS' : cacheDecision.emitHeader ? 'BYPASS' : undefined,
      redactedCount: redactSession?.redactedCount,
      signature: signedReceipt.signature,
    });
    return new Response(new Uint8Array(output.body).buffer, {
      status,
      headers: {
        'Content-Type': output.contentType,
        'Cache-Control': 'no-store',
        ...wiresealHeaders,
        ...output.extraHeaders,
      },
    });
  } catch (error) {
    if (c.req.raw.signal.aborted) return new Response(null, { status: 499 });
    if (error instanceof SigningKeyUnavailableError) {
      return c.json({
        error: { message: error.message, type: 'server_error', code: 'signing_key_unavailable' },
      }, 503);
    }
    throw error;
  } finally {
    if (ownsLease) {
      await releaseQuotaLease(c.env, {
        userId: principal.userId,
        leaseId: mediaQuota.leaseId,
        actualTokens,
      }).catch(() => {});
    }
  }
}

async function executeMediaCandidates(
  options: MediaPipelineOptions,
  plan: Extract<Awaited<ReturnType<typeof buildMediaCandidates>>, { ok: true }>,
) {
  const { c, principal } = options;
  const runtime = c.get('runtime');
  const attemptedProviders: string[] = [];
  const deadlineMs = runtime.now() + DEFAULT_MEDIA_TIMEOUT_MS;
  const exhaustedProviders = [...plan.cooled];
  let retryAtMs = Math.min(...plan.cooled.map((item) => item.cooldownUntilMs));
  const exhaustedCredentials = new Set<string>();
  let failoverCount = 0;
  let lastFailoverReason: string | undefined;
  let lastError: MediaUpstreamError | null = null;

  for (let i = 0; i < plan.candidates.length; i++) {
    if (c.req.raw.signal.aborted) return new Response(null, { status: 499 });
    const candidate = plan.candidates[i]!;
    const credKey = `${candidate.route.provider}:${candidate.keyLabel}`;
    if (exhaustedCredentials.has(credKey)) {
      continue;
    }
    attemptedProviders.push(candidate.route.provider);

    try {
      const output = await invokeMediaCandidate(options, candidate, deadlineMs);
      return { candidate, output, attemptedProviders, failoverCount, failoverReason: lastFailoverReason };
    } catch (err) {
      if (c.req.raw.signal.aborted) return new Response(null, { status: 499 });
      const mediaErr =
        err instanceof MediaUpstreamError
          ? err
          : err instanceof SyntaxError
            ? invalidMediaOutput(candidate.route.provider, 'Invalid upstream JSON response.')
            : new MediaUpstreamError({
              status: 502,
              message: 'Upstream media call failed.',
              provider: candidate.route.provider,
            });
      lastError = mediaErr;

      const structuralPaidFlip = classifyStructuralPaidFlipError(
        mediaErr.status,
        mediaErr.message,
        mediaErr.code,
      );
      if (
        structuralPaidFlip ||
        mediaErr.status === 402 ||
        mediaErr.status === 404 ||
        mediaErr.status === 410 ||
        mediaErr.status === 429 ||
        mediaErr.status >= 500
      ) {
        const failTelemetry = recordLiveTelemetryFailure(c.env, {
          quotaSource: candidate.quotaSource,
          provider: candidate.route.provider,
          modelId: candidate.model.id,
          status: mediaErr.status,
          paidFlip: structuralPaidFlip,
          errorCode: structuralPaidFlip
            ? 'paid_flip'
            : mediaErr.status === 404 || mediaErr.status === 410
              ? `upstream_${mediaErr.status}`
              : mediaErr.code,
          errorMessage: mediaErr.message,
          nowMs: runtime.now(),
        });
        if (failTelemetry) {
          safeWaitUntil(c, failTelemetry.catch(() => {}));
        }
      }

      if (mediaErr.status === 402 || mediaErr.status === 429) {
        const is402 = mediaErr.status === 402;
        exhaustedCredentials.add(credKey);
        const durationSeconds = is402
          ? BALANCE_EXHAUSTED_COOLDOWN_SECONDS
          : clampCooldownSeconds(mediaErr.retryAfterSeconds ?? 60);
        lastFailoverReason = is402 ? BALANCE_EXHAUSTED_COOLDOWN_REASON : 'upstream_429_rate_limited';
        const cooldownUntilMs = runtime.now() + durationSeconds * 1000;
        retryAtMs = Math.min(retryAtMs, cooldownUntilMs);
        exhaustedProviders.push({
          status: mediaErr.status,
          provider: candidate.route.provider,
          reason: mediaErr.message.slice(0, 160),
          retryAfterSeconds: durationSeconds,
          cooldownUntilMs,
        });
        await setProviderCooldown(c.env, {
          userId: principal.userId,
          provider: candidate.route.provider,
          keyLabel: candidate.keyLabel,
          durationSeconds,
          reason: lastFailoverReason,
          nowMs: runtime.now(),
        }).catch(() => {});
      } else {
        lastFailoverReason = `upstream_${mediaErr.status}`;
        if (mediaErr.status >= 500) {
          exhaustedProviders.push({
            provider: candidate.route.provider,
            reason: mediaErr.message.slice(0, 160),
            status: mediaErr.status,
            retryAfterSeconds: 30,
            cooldownUntilMs: runtime.now() + 30_000,
          });
        }
      }

      const hasRemainingCandidate = plan.candidates
        .slice(i + 1)
        .some((next) => !exhaustedCredentials.has(`${next.route.provider}:${next.keyLabel}`));
      if (hasRemainingCandidate && mediaErr.code !== 'upstream_timeout' && isFailoverStatus(mediaErr.status)) {
        failoverCount++;
        continue;
      }
      break;
    }
  }

  if (c.req.raw.signal.aborted) return new Response(null, { status: 499 });
  const exhausted = !lastError || lastError.status === 402 || lastError.status === 429;
  const rawErrStatus = lastError && !exhausted ? lastError.status : 429;
  const errStatus = (
    rawErrStatus === 400 ||
    rawErrStatus === 401 ||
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
  ) as 400 | 401 | 403 | 404 | 408 | 422 | 429 | 500 | 502 | 503 | 504;

  const errHeaders: Record<string, string> = {};
  if (exhausted) {
    errHeaders['Retry-After'] = String(Math.max(1, Math.ceil((retryAtMs - runtime.now()) / 1000)));
  }

  const wiresealContext: WiresealErrorContext | undefined =
    errStatus === 429 || errStatus >= 500
      ? {
          code:
            lastError?.status === 402
              ? 'upstream_balance_exhausted'
              : errStatus === 429
                ? 'upstream_rate_limited'
                : 'model_offline',
          limitType:
            lastError?.status === 402
              ? 'balance_exhausted'
              : errStatus === 429
                ? 'rpm'
                : 'model_offline',
          requiredProviders: plan.requiredProviders,
          connectedProviders: plan.connectedProviders,
          ...(exhaustedProviders.length > 0 ? { exhaustedProviders } : {}),
          suggestedModifiers: [':never-stop'],
        }
      : undefined;

  return c.json(
    {
      error: {
        message: lastError?.message ?? 'All eligible media credentials are cooling down.',
        type:
          errStatus === 429
            ? 'rate_limit_error'
            : errStatus === 401
              ? 'authentication_error'
              : 'upstream_error',
        code: lastError?.code ?? 'upstream_rate_limited',
        provider: lastError?.provider ?? null,
        attempted_providers: attemptedProviders,
        ...(wiresealContext ? { wireseal: wiresealContext } : {}),
      },
    },
    errStatus,
    errHeaders,
  );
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

  const rawPrompt = typeof parsed.prompt === 'string' ? parsed.prompt.trim() : '';
  if (!rawPrompt) {
    return c.json(
      { error: { message: 'Field "prompt" is required.', type: 'invalid_request_error', code: 'missing_prompt' } },
      400,
    );
  }
  const imageCheck = validateOptionalMediaImageField(parsed.image);
  if (!imageCheck.ok) {
    return c.json(
      { error: { message: imageCheck.message, type: 'invalid_request_error', code: 'unsafe_media_url' } },
      400,
    );
  }
  let validatedImage = imageCheck.image;

  const requestedModel =
    typeof parsed.model === 'string' && parsed.model.trim() ? parsed.model.trim() : 'wireseal/image';
  const parsedSlug = parseModelSlugModifiers(requestedModel);
  let prompt = rawPrompt;
  let redactSession: RedactionSession | null = null;
  if (
    isRedactEnabled({
      headers: c.req.raw.headers,
      modifiers: parsedSlug.modifiers,
      principal: auth.principal,
    })
  ) {
    const redacted = redactTextInMemory(rawPrompt, parseRedactMode(c.req.raw.headers), validatedImage);
    prompt = redacted.redactedText;
    validatedImage = redacted.redactedMediaUrl;
    redactSession = redacted.session;
  }
  const runtime = c.get('runtime');

  return runMediaPipeline({
    c,
    principal: auth.principal,
    startMs: auth.startMs,
    requestedModel,
    providerPrefs: jsonBody.providerPrefs,
    expectedModalities: ['image'],
    validateJson: (value) => isRecord(value) && Array.isArray(value.data) && value.data.length > 0 &&
      value.data.every((image) => isRecord(image) &&
        [image.b64_json, image.url].some((source) => typeof source === 'string' && source.trim())),
    requestBytes: new TextEncoder().encode(rawBodyText),
    redactSession,
    invoker: async (candidate, fetchMedia, readJson) => {
      const { provider, upstreamModelId } = candidate.route;

      if (provider === 'nvidia-nim') {
        const endpoint = nvidiaEndpoint(c.env.NVIDIA_NIM_BASE_URL, `genai/${upstreamModelId}`);
        const { width, height } = parseSizeDimensions(
          typeof parsed.size === 'string' ? parsed.size : undefined,
        );
        const nimBody: Record<string, unknown> = {
          prompt,
          width,
          height,
          steps: typeof parsed.steps === 'number' ? parsed.steps : 28,
        };
        if (validatedImage !== undefined) nimBody.image = validatedImage;
        if (typeof parsed.seed === 'number') nimBody.seed = parsed.seed;

        const res = await fetchMedia(endpoint, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${candidate.apiKey}`,
            Accept: 'application/json',
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(nimBody),
        });
        if (res.status === 202) return pendingNvidiaJob(res, endpoint);
        const json = (await readJson(res)) as {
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
          upstreamOrigin: new URL(endpoint).origin,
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
        let cfBody: Record<string, unknown>;
        if (upstreamModelId === '@cf/black-forest-labs/flux-1-schnell') {
          if (
            parsed.size !== undefined ||
            parsed.width !== undefined ||
            parsed.height !== undefined ||
            parsed.seed !== undefined ||
            (typeof parsed.n === 'number' && parsed.n > 1)
          ) {
            throw new MediaUpstreamError({
              status: 400,
              provider,
              code: 'unsupported_model_parameter',
              message:
                'black-forest-labs/flux-1-schnell on Cloudflare Workers AI accepts only { prompt, steps } (size, width, height, seed, and n > 1 are unsupported).',
            });
          }
          if (prompt.length < 1 || prompt.length > 2048) {
            throw new MediaUpstreamError({
              status: 400,
              provider,
              code: 'invalid_prompt_length',
              message:
                'black-forest-labs/flux-1-schnell requires a prompt between 1 and 2,048 characters.',
            });
          }
          const rawSteps = parsed.steps === undefined ? 4 : parsed.steps;
          if (
            typeof rawSteps !== 'number' ||
            !Number.isInteger(rawSteps) ||
            rawSteps < 1 ||
            rawSteps > 8
          ) {
            throw new MediaUpstreamError({
              status: 400,
              provider,
              code: 'invalid_steps',
              message: 'black-forest-labs/flux-1-schnell requires an integer steps value between 1 and 8.',
            });
          }
          cfBody = { prompt, steps: rawSteps };
        } else {
          const { width, height } = parseSizeDimensions(
            typeof parsed.size === 'string' ? parsed.size : undefined,
          );
          cfBody = { prompt, width, height };
          if (typeof parsed.steps === 'number') cfBody.steps = parsed.steps;
          if (typeof parsed.seed === 'number') cfBody.seed = parsed.seed;
        }
        const res = await fetchMedia(endpoint, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${cf.apiToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(cfBody),
        });
        const ct = (res.headers.get('content-type') || '').toLowerCase();
        let b64 = '';
        if (ct.includes('application/json')) {
          const json = (await readJson(res)) as { result?: { image?: string }; image?: string };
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

      if (provider === 'clod') {
        const endpoint = 'https://api.clod.io/v1/images/generations';
        const clodBody: Record<string, unknown> = {
          model: upstreamModelId,
          prompt,
          ...(typeof parsed.size === 'string' && parsed.size.trim()
            ? { size: parsed.size.trim() }
            : {}),
          ...(typeof parsed.n === 'number' && parsed.n > 0 ? { n: parsed.n } : {}),
          ...(typeof parsed.response_format === 'string' && parsed.response_format.trim()
            ? { response_format: parsed.response_format.trim() }
            : {}),
          ...(typeof parsed.seed === 'number' ? { seed: parsed.seed } : {}),
          ...(validatedImage !== undefined ? { image: validatedImage } : {}),
        };
        const res = await fetchMedia(endpoint, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${candidate.apiKey}`,
            Accept: 'application/json',
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(clodBody),
        });
        const ct = (res.headers.get('content-type') || '').toLowerCase();
        if (ct.includes('application/json')) {
          const json = (await readJson(res)) as {
            created?: number;
            data?: Array<{ b64_json?: string; url?: string; revised_prompt?: string }>;
            image?: string;
          };
          const data = Array.isArray(json.data)
            ? json.data
            : typeof json.image === 'string'
              ? [{ b64_json: json.image }]
              : [];
          const normalized = JSON.stringify({
            created: typeof json.created === 'number' ? json.created : Math.floor(runtime.now() / 1000),
            model: candidate.model.id,
            data,
          });
          return {
            body: new TextEncoder().encode(normalized),
            contentType: 'application/json; charset=utf-8',
            upstreamOrigin: 'https://api.clod.io',
            upstreamRequestId: res.headers.get('x-request-id'),
          };
        }
        const rawImg = new Uint8Array(await res.arrayBuffer());
        const normalized = JSON.stringify({
          created: Math.floor(runtime.now() / 1000),
          model: candidate.model.id,
          data: [{ b64_json: uint8ToBase64(rawImg) }],
        });
        return {
          body: new TextEncoder().encode(normalized),
          contentType: 'application/json; charset=utf-8',
          upstreamOrigin: 'https://api.clod.io',
          upstreamRequestId: res.headers.get('x-request-id'),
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

  const rawInputText = typeof parsed.input === 'string' ? parsed.input.trim() : '';
  if (!rawInputText) {
    return c.json(
      { error: { message: 'Field "input" is required.', type: 'invalid_request_error', code: 'missing_input' } },
      400,
    );
  }
  const requestedModel =
    typeof parsed.model === 'string' && parsed.model.trim() ? parsed.model.trim() : 'wireseal/tts';
  const parsedSlug = parseModelSlugModifiers(requestedModel);
  let inputText = rawInputText;
  let redactSession: RedactionSession | null = null;
  if (
    isRedactEnabled({
      headers: c.req.raw.headers,
      modifiers: parsedSlug.modifiers,
      principal: auth.principal,
    })
  ) {
    const redacted = redactTextInMemory(rawInputText, parseRedactMode(c.req.raw.headers));
    inputText = redacted.redactedText;
    redactSession = redacted.session;
  }

  return runMediaPipeline({
    c,
    principal: auth.principal,
    startMs: auth.startMs,
    requestedModel,
    providerPrefs: jsonBody.providerPrefs,
    expectedModalities: ['audio-tts'],
    requestBytes: new TextEncoder().encode(rawBodyText),
    redactSession,
    invoker: async (candidate, fetchMedia, readJson) => {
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

      if (provider === 'elevenlabs') {
        const voiceId = encodeURIComponent(requestedVoice);
        const endpoint = `https://api.elevenlabs.io/v1/text-to-speech/${voiceId}`;
        const res = await fetchMedia(endpoint, {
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
        return {
          body: new Uint8Array(await res.arrayBuffer()),
          passthrough: true,
          contentType: res.headers.get('content-type') || 'audio/mpeg',
          upstreamOrigin: 'https://api.elevenlabs.io',
          upstreamRequestId: res.headers.get('request-id') ?? res.headers.get('x-request-id'),
        };
      }

      if (provider === 'cartesia') {
        const endpoint = 'https://api.cartesia.ai/tts/bytes';
        const cartesiaToken = candidate.apiKey.trim().replace(/^Bearer\s+/i, '');
        const res = await fetchMedia(endpoint, {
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
        return {
          body: new Uint8Array(await res.arrayBuffer()),
          passthrough: true,
          contentType: res.headers.get('content-type') || 'audio/wav',
          upstreamOrigin: 'https://api.cartesia.ai',
          upstreamRequestId: res.headers.get('x-request-id'),
        };
      }

      if (provider === 'inworld') {
        const endpoint = 'https://api.inworld.ai/tts/v1/voice';
        const res = await fetchMedia(endpoint, {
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
        const json = (await readJson(res)) as { audioContent?: string };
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
        const res = await fetchMedia(endpoint, {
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
        const json = (await readJson(res)) as {
          candidates?: Array<{
            content?: { parts?: Array<{ inlineData?: { data?: string; mimeType?: string } }> };
          }>;
        };
        const inline = json.candidates?.flatMap((item) => item.content?.parts ?? [])
          .find(({ inlineData }) => inlineData?.data?.trim() && /^audio\//i.test(inlineData.mimeType ?? ''))?.inlineData;
        if (!inline?.data) throw invalidMediaOutput(provider, 'Gemini returned no audio part.');
        const rawBytes = base64ToUint8(inline.data);
        if (!rawBytes.length) throw invalidMediaOutput(provider, 'Gemini returned empty audio.');
        const mimeType = inline.mimeType || 'audio/wav';
        const isRawPcm = /^audio\/L16\s*(?:;|$)/i.test(mimeType);
        const wavBytes = isRawPcm ? wrapPcm16AsWav(rawBytes, mimeType) : rawBytes;
        return {
          body: wavBytes,
          contentType: isRawPcm ? 'audio/wav' : mimeType,
          upstreamOrigin: 'https://generativelanguage.googleapis.com',
          upstreamRequestId: res.headers.get('x-goog-request-id') ?? res.headers.get('x-request-id'),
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
        const encoding = typeof parsed.response_format === 'string' ? parsed.response_format.trim() : '';
        const res = await fetchMedia(endpoint, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${cf.apiToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            text: inputText,
            speaker: requestedVoice,
            ...(encoding ? { encoding } : {}),
          }),
        });
        const ct = (res.headers.get('content-type') || '').toLowerCase();
        if (ct.includes('application/json')) {
          const json = (await readJson(res)) as {
            result?: { audio?: string };
            audio?: string;
          };
          const b64 = json.result?.audio ?? json.audio ?? '';
          return {
            body: b64 ? base64ToUint8(b64) : new Uint8Array(),
            contentType: speechContentType(encoding),
            upstreamOrigin: 'https://api.cloudflare.com',
            upstreamRequestId: res.headers.get('cf-ray'),
          };
        }
        return {
          body: new Uint8Array(await res.arrayBuffer()),
          passthrough: true,
          contentType: res.headers.get('content-type') || speechContentType(encoding),
          upstreamOrigin: 'https://api.cloudflare.com',
          upstreamRequestId: res.headers.get('cf-ray'),
        };
      }

      if (provider === 'groq') {
        const endpoint = 'https://api.groq.com/openai/v1/audio/speech';
        const responseFormat =
          typeof parsed.response_format === 'string' && parsed.response_format.trim()
            ? parsed.response_format.trim()
            : 'wav';
        const res = await fetchMedia(endpoint, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${candidate.apiKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            model: upstreamModelId,
            input: inputText,
            voice: requestedVoice,
            response_format: responseFormat,
          }),
        });
        return {
          body: new Uint8Array(await res.arrayBuffer()),
          passthrough: true,
          contentType: res.headers.get('content-type') || speechContentType(responseFormat, 'audio/wav'),
          upstreamOrigin: 'https://api.groq.com',
          upstreamRequestId: res.headers.get('x-groq-id') ?? res.headers.get('x-request-id'),
        };
      }

      if (provider === 'fish-audio') {
        const endpoint = 'https://api.fish.audio/v1/tts';
        const requestedFormat =
          typeof parsed.response_format === 'string' && parsed.response_format.trim()
            ? parsed.response_format.trim().toLowerCase()
            : 'mp3';
        const format =
          requestedFormat === 'wav' || requestedFormat === 'pcm' || requestedFormat === 'opus'
            ? requestedFormat
            : 'mp3';
        const fishBody: Record<string, unknown> = {
          text: inputText,
          format,
          model: upstreamModelId,
          ...(requestedVoice && requestedVoice !== 'default'
            ? { reference_id: requestedVoice }
            : {}),
        };
        const fallbackCt = speechContentType(format);
        const res = await fetchMedia(endpoint, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${candidate.apiKey}`,
            model: upstreamModelId,
            Accept: fallbackCt,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(fishBody),
        });
        return {
          body: new Uint8Array(await res.arrayBuffer()),
          passthrough: true,
          contentType: res.headers.get('content-type') || fallbackCt,
          upstreamOrigin: 'https://api.fish.audio',
          upstreamRequestId: res.headers.get('x-request-id'),
        };
      }

      if (provider === 'vaaya') {
        const endpoint = 'https://vaaya.ai/api/llm/v1/audio/speech';
        const responseFormat =
          typeof parsed.response_format === 'string' && parsed.response_format.trim()
            ? parsed.response_format.trim()
            : 'mp3';
        const res = await fetchMedia(endpoint, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${candidate.apiKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            model: upstreamModelId,
            input: inputText,
            voice: requestedVoice,
            response_format: responseFormat,
            ...(typeof parsed.speed === 'number' ? { speed: parsed.speed } : {}),
          }),
        });
        return {
          body: new Uint8Array(await res.arrayBuffer()),
          passthrough: true,
          contentType: res.headers.get('content-type') || speechContentType(responseFormat),
          upstreamOrigin: 'https://vaaya.ai',
          upstreamRequestId: res.headers.get('x-request-id'),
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

  const multipartResult = await readBoundedMultipartFormData(c);
  if (!multipartResult.ok) {
    if (multipartResult.reason === 'too_large') {
      return c.json(
        { error: { message: 'Audio file exceeds 25 MiB limit.', type: 'invalid_request_error', code: 'payload_too_large' } },
        413,
      );
    }
    return c.json(
      { error: { message: 'Expected multipart/form-data with "file".', type: 'invalid_request_error', code: 'invalid_multipart' } },
      400,
    );
  }
  const { formData } = multipartResult;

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
  const parsedSlug = parseModelSlugModifiers(requestedModel);
  const rawPromptField = formData.get('prompt');
  const trimmedPrompt =
    typeof rawPromptField === 'string' && rawPromptField.trim() ? rawPromptField.trim() : undefined;
  let effectivePrompt = trimmedPrompt;
  let redactSession: RedactionSession | null = null;
  if (
    isRedactEnabled({
      headers: c.req.raw.headers,
      modifiers: parsedSlug.modifiers,
      principal: auth.principal,
    })
  ) {
    const redacted = redactTextInMemory(trimmedPrompt ?? '', parseRedactMode(c.req.raw.headers));
    effectivePrompt = trimmedPrompt ? redacted.redactedText : undefined;
    redactSession = redacted.session;
  }
  const language = typeof formData.get('language') === 'string' ? String(formData.get('language')) : undefined;

  let cachedAudioBase64: string | null = null;
  const getAudioBase64 = (): string => {
    if (cachedAudioBase64 === null) {
      cachedAudioBase64 = uint8ToBase64(fileBytes);
    }
    return cachedAudioBase64;
  };

  return runMediaPipeline({
    c,
    principal: auth.principal,
    startMs: auth.startMs,
    requestedModel,
    providerPrefs: parseProviderRoutingPreferences(undefined, c.req.raw.headers),
    expectedModalities: ['audio-stt'],
    requestBytes: fileBytes,
    redactSession,
    invoker: async (candidate, fetchMedia, readJson) => {
      const { provider, upstreamModelId } = candidate.route;
      const audioMimeType = inferAudioMimeType(fileEntry.type, fileEntry.name);
      const audioFileName = fileEntry.name || 'audio.mp3';

      if (provider === 'google-ai-studio') {
        const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(upstreamModelId)}:generateContent`;
        const promptHint = effectivePrompt
          ? effectivePrompt
          : language
            ? `Transcribe the spoken audio verbatim in language "${language}". Return only the transcription text.`
            : 'Transcribe the spoken audio accurately verbatim. Return only the transcription text.';
        const res = await fetchMedia(endpoint, {
          method: 'POST',
          headers: {
            'x-goog-api-key': candidate.apiKey,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            contents: [
              {
                parts: [
                  {
                    inlineData: {
                      mimeType: audioMimeType,
                      data: getAudioBase64(),
                    },
                  },
                  { text: promptHint },
                ],
              },
            ],
          }),
        });
        const json = (await readJson(res)) as {
          candidates?: Array<{
            content?: { parts?: Array<{ text?: string }> };
          }>;
        };
        const text = json.candidates?.[0]?.content?.parts
          ?.map((p) => (typeof p.text === 'string' ? p.text : ''))
          .join('')
          .trim();
        const normalized = JSON.stringify({
          text,
          model: candidate.model.id,
          ...(language ? { language } : {}),
        });
        return {
          body: new TextEncoder().encode(normalized),
          contentType: 'application/json; charset=utf-8',
          upstreamOrigin: 'https://generativelanguage.googleapis.com',
          upstreamRequestId: res.headers.get('x-goog-request-id') ?? res.headers.get('x-request-id'),
        };
      }

      if (provider === 'elevenlabs') {
        const outbound = new FormData();
        const blobCopy = new Uint8Array(fileBytes.byteLength);
        blobCopy.set(fileBytes);
        outbound.append(
          'file',
          new Blob([blobCopy.buffer], { type: audioMimeType }),
          audioFileName,
        );
        outbound.append('model_id', upstreamModelId);
        if (language) outbound.append('language_code', language);
        const res = await fetchMedia(
          'https://api.elevenlabs.io/v1/speech-to-text',
          {
            method: 'POST',
            headers: {
              'xi-api-key': candidate.apiKey,
            },
            body: outbound,
          },
        );
        const json = (await readJson(res)) as Record<string, unknown> & {
          text?: string;
          language_code?: string;
        };
        const normalized = JSON.stringify({
          ...json,
          text: json.text,
          language: json.language_code ?? language ?? null,
          model: candidate.model.id,
        });
        return {
          body: new TextEncoder().encode(normalized),
          contentType: 'application/json; charset=utf-8',
          upstreamOrigin: 'https://api.elevenlabs.io',
          upstreamRequestId: res.headers.get('request-id') ?? res.headers.get('x-request-id'),
        };
      }

      if (provider === 'cartesia') {
        const outbound = new FormData();
        const blobCopy = new Uint8Array(fileBytes.byteLength);
        blobCopy.set(fileBytes);
        outbound.append(
          'file',
          new Blob([blobCopy.buffer], { type: audioMimeType }),
          audioFileName,
        );
        outbound.append('model', upstreamModelId);
        if (language) outbound.append('language', language);
        const cartesiaToken = candidate.apiKey.trim().replace(/^Bearer\s+/i, '');
        const res = await fetchMedia('https://api.cartesia.ai/stt', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${cartesiaToken}`,
            'Cartesia-Version': CARTESIA_API_VERSION,
          },
          body: outbound,
        });
        const json = (await readJson(res)) as Record<string, unknown> & {
          text?: string;
          language?: string;
        };
        const normalized = JSON.stringify({
          ...json,
          text: json.text,
          language: json.language ?? language ?? null,
          model: candidate.model.id,
        });
        return {
          body: new TextEncoder().encode(normalized),
          contentType: 'application/json; charset=utf-8',
          upstreamOrigin: 'https://api.cartesia.ai',
          upstreamRequestId: res.headers.get('x-request-id'),
        };
      }

      if (provider === 'groq') {
        const outbound = new FormData();
        const blobCopy = new Uint8Array(fileBytes.byteLength);
        blobCopy.set(fileBytes);
        outbound.append(
          'file',
          new Blob([blobCopy.buffer], { type: audioMimeType }),
          audioFileName,
        );
        outbound.append('model', upstreamModelId);
        if (language) outbound.append('language', language);
        const responseFormat = formData.get('response_format');
        if (typeof responseFormat === 'string' && responseFormat.trim()) {
          outbound.append('response_format', responseFormat.trim());
        }
        if (effectivePrompt) {
          outbound.append('prompt', effectivePrompt);
        }
        const res = await fetchMedia(
          'https://api.groq.com/openai/v1/audio/transcriptions',
          {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${candidate.apiKey}`,
            },
            body: outbound,
          },
        );
        return {
          body: new Uint8Array(await res.arrayBuffer()),
          passthrough: true,
          contentType: res.headers.get('content-type') || 'application/json; charset=utf-8',
          upstreamOrigin: 'https://api.groq.com',
          upstreamRequestId: res.headers.get('x-groq-id') ?? res.headers.get('x-request-id'),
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
        const isWhisper = upstreamModelId.includes('whisper');
        const res = isWhisper
          ? await fetchMedia(endpoint, {
              method: 'POST',
              headers: {
                Authorization: `Bearer ${cf.apiToken}`,
                'Content-Type': 'application/json',
              },
              body: JSON.stringify({
                audio: getAudioBase64(),
                ...(language ? { language } : {}),
              }),
            })
          : await fetchMedia(endpoint, {
              method: 'POST',
              headers: {
                Authorization: `Bearer ${cf.apiToken}`,
                'Content-Type': audioMimeType,
              },
              body: (() => {
                const rawCopy = new Uint8Array(fileBytes.byteLength);
                rawCopy.set(fileBytes);
                return rawCopy.buffer;
              })(),
            });
        const json = (await readJson(res)) as {
          text?: string;
          result?: {
            text?: string;
            results?: {
              channels?: Array<{
                alternatives?: Array<{ transcript?: string }>;
              }>;
            };
          };
        };
        const text =
          json.result?.text ??
          json.result?.results?.channels?.[0]?.alternatives?.[0]?.transcript ??
          json.text;
        const normalized = JSON.stringify({
          text,
          model: candidate.model.id,
          ...(language ? { language } : {}),
        });
        return {
          body: new TextEncoder().encode(normalized),
          contentType: 'application/json; charset=utf-8',
          upstreamOrigin: 'https://api.cloudflare.com',
          upstreamRequestId: res.headers.get('cf-ray'),
        };
      }

      if (provider === 'vaaya') {
        const outbound = new FormData();
        const blobCopy = new Uint8Array(fileBytes.byteLength);
        blobCopy.set(fileBytes);
        outbound.append(
          'file',
          new Blob([blobCopy.buffer], { type: audioMimeType }),
          audioFileName,
        );
        outbound.append('model', upstreamModelId);
        if (language) outbound.append('language', language);
        const responseFormat = formData.get('response_format');
        if (typeof responseFormat === 'string' && responseFormat.trim()) {
          outbound.append('response_format', responseFormat.trim());
        }
        if (effectivePrompt) {
          outbound.append('prompt', effectivePrompt);
        }
        const res = await fetchMedia(
          'https://vaaya.ai/api/llm/v1/audio/transcriptions',
          {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${candidate.apiKey}`,
            },
            body: outbound,
          },
        );
        return {
          body: new Uint8Array(await res.arrayBuffer()),
          passthrough: true,
          contentType: res.headers.get('content-type') || 'application/json; charset=utf-8',
          upstreamOrigin: 'https://vaaya.ai',
          upstreamRequestId: res.headers.get('x-request-id'),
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
function validateEmbeddingUrls(input: unknown): void {
  const pending = [input];
  while (pending.length) {
    const value = pending.pop();
    if (!value || typeof value !== 'object') continue;
    for (const [key, child] of Object.entries(value)) {
      if (/^(file_?uri|image_url|url)$/i.test(key)) {
        if (typeof child === 'string') {
          assertSafeMediaInputUrl(child);
          continue;
        }
        if (key !== 'image_url' || !isRecord(child) || typeof child.url !== 'string') {
          throw new Error('Invalid media URL');
        }
      }
      if (child && typeof child === 'object') pending.push(child);
    }
  }
}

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

  try {
    validateEmbeddingUrls(parsed);
  } catch {
    return c.json({ error: {
      code: 'unsafe_media_url', type: 'invalid_request_error',
      message: 'Embedding media must use a public HTTPS URL or base64 data URI.',
    } }, 400);
  }
  if (parsed.encoding_format != null && !['float', 'base64'].includes(String(parsed.encoding_format))) {
    return c.json({ error: { code: 'invalid_encoding_format', message: 'Expected float or base64.' } }, 400);
  }
  const requestedModel =
    typeof parsed.model === 'string' && parsed.model.trim() ? parsed.model.trim() : 'wireseal/embed';
  const parsedSlug = parseModelSlugModifiers(requestedModel);
  let effectiveParsed = parsed;
  let redactSession: RedactionSession | null = null;
  if (
    isRedactEnabled({
      headers: c.req.raw.headers,
      modifiers: parsedSlug.modifiers,
      principal: auth.principal,
    })
  ) {
    const redacted = redactUnknownJsonValue(parsed, parseRedactMode(c.req.raw.headers));
    effectiveParsed = redacted.value;
    redactSession = redacted.session;
  }
  const effectiveInput = effectiveParsed.input;

  return runMediaPipeline({
    c,
    principal: auth.principal,
    startMs: auth.startMs,
    requestedModel,
    providerPrefs: jsonBody.providerPrefs,
    expectedModalities: ['embeddings'],
    embeddingEncoding: parsed.encoding_format === 'base64' ? 'base64' : 'float',
    validateJson: (value, provider) => {
      const inputs = provider === 'cohere' && Array.isArray(effectiveParsed.inputs) && effectiveParsed.inputs.length
        ? effectiveParsed.inputs
        : effectiveInput;
      // A single sequence of token IDs represents one input.
      const count = Array.isArray(inputs) && typeof inputs[0] !== 'number' ? inputs.length : 1;
      return validEmbeddings(value, count);
    },
    requestBytes: new TextEncoder().encode(rawBodyText),
    cacheEligible: true,
    cacheNormalizedBody: effectiveParsed,
    redactSession,
    invoker: async (candidate, fetchMedia, readJson) => {
      const { provider, upstreamModelId } = candidate.route;

      if (provider === 'google-ai-studio') {
        const contents = normalizeGeminiEmbeddingContents(effectiveInput, provider);
        const outputDim =
          typeof parsed.dimensions === 'number' && parsed.dimensions > 0
            ? Math.floor(parsed.dimensions)
            : undefined;
        const taskType =
          typeof parsed.task_type === 'string' && parsed.task_type.trim()
            ? parsed.task_type.trim()
            : undefined;

        if (contents.length === 1) {
          const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(upstreamModelId)}:embedContent`;
          const res = await fetchMedia(endpoint, {
            method: 'POST',
            headers: {
              'x-goog-api-key': candidate.apiKey,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              model: `models/${upstreamModelId}`,
              content: contents[0],
              ...(outputDim !== undefined ? { outputDimensionality: outputDim } : {}),
              ...(taskType ? { taskType } : {}),
            }),
          });
          const json = (await readJson(res)) as { embedding?: { values?: number[] } };
          const values = Array.isArray(json.embedding?.values) ? json.embedding!.values! : [];
          const normalized = JSON.stringify({
            object: 'list',
            model: candidate.model.id,
            data: [{ object: 'embedding', index: 0, embedding: values }],
          });
          return {
            body: new TextEncoder().encode(normalized),
            contentType: 'application/json; charset=utf-8',
            upstreamOrigin: 'https://generativelanguage.googleapis.com',
            upstreamRequestId:
              res.headers.get('x-goog-request-id') ?? res.headers.get('x-request-id'),
          };
        }

        const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(upstreamModelId)}:batchEmbedContents`;
        const res = await fetchMedia(endpoint, {
          method: 'POST',
          headers: {
            'x-goog-api-key': candidate.apiKey,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            requests: contents.map((content) => ({
              model: `models/${upstreamModelId}`,
              content,
              ...(outputDim !== undefined ? { outputDimensionality: outputDim } : {}),
              ...(taskType ? { taskType } : {}),
            })),
          }),
        });
        const json = (await readJson(res)) as {
          embeddings?: Array<{ values?: number[] }>;
        };
        const vectors = (json.embeddings ?? []).map((e) =>
          Array.isArray(e.values) ? e.values : [],
        );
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
          upstreamOrigin: 'https://generativelanguage.googleapis.com',
          upstreamRequestId:
            res.headers.get('x-goog-request-id') ?? res.headers.get('x-request-id'),
        };
      }

      if (provider === 'cohere') {
        const endpoint = 'https://api.cohere.com/v2/embed';
        const inputType =
          typeof parsed.input_type === 'string' && parsed.input_type.trim()
            ? parsed.input_type.trim()
            : 'search_document';
        const cohereBody: Record<string, unknown> = {
          model: upstreamModelId,
          input_type: inputType,
          embedding_types: ['float'],
          ...(typeof parsed.dimensions === 'number' && parsed.dimensions > 0
            ? { output_dimension: Math.floor(parsed.dimensions) }
            : {}),
        };
        if (Array.isArray(effectiveParsed.inputs) && effectiveParsed.inputs.length > 0) {
          cohereBody.inputs = effectiveParsed.inputs;
        } else {
          cohereBody.texts = normalizeTextEmbeddingInputs(effectiveInput, provider, 'Cohere');
        }
        const res = await fetchMedia(endpoint, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${candidate.apiKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(cohereBody),
        });
        const json = (await readJson(res)) as {
          id?: string;
          embeddings?: number[][] | { float?: number[][] };
          meta?: { billed_units?: { input_tokens?: number } };
        };
        const vectors = Array.isArray(json.embeddings)
          ? json.embeddings
          : Array.isArray(json.embeddings?.float)
            ? json.embeddings.float
            : [];
        const inputTokens = json.meta?.billed_units?.input_tokens;
        const normalized = JSON.stringify({
          object: 'list',
          model: candidate.model.id,
          data: vectors.map((embedding, index) => ({
            object: 'embedding',
            index,
            embedding,
          })),
          ...(typeof inputTokens === 'number'
            ? { usage: { prompt_tokens: inputTokens, total_tokens: inputTokens } }
            : {}),
        });
        return {
          body: new TextEncoder().encode(normalized),
          contentType: 'application/json; charset=utf-8',
          upstreamOrigin: 'https://api.cohere.com',
          upstreamRequestId: json.id ?? res.headers.get('x-request-id'),
        };
      }

      if (
        provider === 'openrouter' ||
        provider === 'nvidia-nim' ||
        provider === 'vaaya' ||
        provider === 'gonka'
      ) {
        const endpointMap: Record<'openrouter' | 'nvidia-nim' | 'vaaya' | 'gonka', string> = {
          openrouter: openRouterEndpoint(c.env.OPENROUTER_BASE_URL, 'embeddings'),
          'nvidia-nim': nvidiaEndpoint(c.env.NVIDIA_NIM_BASE_URL, 'embeddings'),
          vaaya: 'https://vaaya.ai/api/llm/v1/embeddings',
          gonka: 'https://proxy.gonkabroker.com/v1/embeddings',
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
        const embedBody: Record<string, unknown> = { ...effectiveParsed, model: upstreamModelId };
        if (redactSession?.active) {
          delete embedBody.user;
          delete embedBody.safety_identifier;
          delete embedBody.prompt_cache_key;
        }
        if (provider !== 'openrouter') delete embedBody.provider;
        else if (candidate.zdrRequired) embedBody.provider = OPENROUTER_STRICT;
        if (
          provider === 'nvidia-nim' &&
          (typeof embedBody.input_type !== 'string' || !embedBody.input_type.trim())
        ) {
          embedBody.input_type = 'query';
        }
        const res = await fetchMedia(endpoint, {
          method: 'POST',
          headers,
          body: JSON.stringify(embedBody),
        });
        return {
          body: new Uint8Array(await res.arrayBuffer()),
          passthrough: true,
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
        const textInputs = normalizeTextEmbeddingInputs(
          effectiveInput,
          provider,
          'Cloudflare Workers AI',
        );
        if (upstreamModelId === '@cf/qwen/qwen3-embedding-0.6b' && textInputs.length > 32) {
          throw new MediaUpstreamError({
            status: 400,
            provider,
            code: 'embedding_batch_limit_exceeded',
            message:
              'qwen/qwen3-embedding-0.6b accepts at most 32 input items per batch on Cloudflare Workers AI.',
          });
        }
        const res = await fetchMedia(endpoint, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${cf.apiToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ text: textInputs }),
        });
        const json = (await readJson(res)) as { result?: { data?: number[][] } };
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
// 5. POST /v1/rerank (Cohere / NVIDIA NIM / Cloudflare Workers AI Reranking)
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
  const parsedSlug = parseModelSlugModifiers(requestedModel);
  let effectiveQuery = query;
  let effectiveDocuments: unknown[] = documents;
  let effectiveParsed = parsed;
  let redactSession: RedactionSession | null = null;
  if (
    isRedactEnabled({
      headers: c.req.raw.headers,
      modifiers: parsedSlug.modifiers,
      principal: auth.principal,
    })
  ) {
    const redacted = redactUnknownJsonValue(
      { query, documents },
      parseRedactMode(c.req.raw.headers),
    );
    effectiveQuery = redacted.value.query;
    effectiveDocuments = redacted.value.documents;
    effectiveParsed = { ...parsed, query: effectiveQuery, documents: effectiveDocuments };
    redactSession = redacted.session;
  }
  const topN = typeof parsed.top_n === 'number' && parsed.top_n > 0 ? parsed.top_n : effectiveDocuments.length;

  return runMediaPipeline({
    c,
    principal: auth.principal,
    startMs: auth.startMs,
    requestedModel,
    providerPrefs: jsonBody.providerPrefs,
    expectedModalities: ['rerank'],
    validateJson: (value) => isRecord(value) && Array.isArray(value.results) && value.results.length > 0 &&
      value.results.every((row) => isRecord(row) && typeof row.index === 'number' &&
        Number.isSafeInteger(row.index) && row.index >= 0 && row.index < effectiveDocuments.length &&
        Number.isFinite(row.relevance_score)),
    requestBytes: new TextEncoder().encode(rawBodyText),
    cacheEligible: true,
    cacheNormalizedBody: effectiveParsed,
    redactSession,
    invoker: async (candidate, fetchMedia, readJson) => {
      const { provider, upstreamModelId } = candidate.route;

      if (provider === 'cohere') {
        const endpoint = 'https://api.cohere.com/v2/rerank';
        const stringDocs = effectiveDocuments.map((doc) =>
          typeof doc === 'string' ? doc : JSON.stringify(doc),
        );
        const res = await fetchMedia(endpoint, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${candidate.apiKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            model: upstreamModelId,
            query: effectiveQuery,
            documents: stringDocs,
            top_n: topN,
          }),
        });
        const json = (await readJson(res)) as {
          id?: string;
          results?: Array<{ index: number; relevance_score: number }>;
        };
        const results = (json.results ?? []).slice(0, topN).map((r) => ({
          index: r.index,
          relevance_score: r.relevance_score,
          ...(parsed.return_documents !== false ? { document: effectiveDocuments[r.index] } : {}),
        }));
        const normalized = JSON.stringify({ model: candidate.model.id, results });
        return {
          body: new TextEncoder().encode(normalized),
          contentType: 'application/json; charset=utf-8',
          upstreamOrigin: 'https://api.cohere.com',
          upstreamRequestId: json.id ?? res.headers.get('x-request-id'),
        };
      }

      if (provider === 'openrouter') {
        const endpoint = normalizeOpenRouterRerankEndpoint(c.env.OPENROUTER_BASE_URL);
        const stringDocs = effectiveDocuments.map((doc) =>
          typeof doc === 'string' ? doc : JSON.stringify(doc),
        );
        const res = await fetchMedia(endpoint, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${candidate.apiKey}`,
            'HTTP-Referer': 'https://wireseal.dev',
            'X-Title': 'Wireseal Gateway',
            Accept: 'application/json',
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            model: upstreamModelId,
            query: effectiveQuery,
            documents: stringDocs,
            ...(candidate.zdrRequired ? { provider: OPENROUTER_STRICT } : {}),
            top_n: topN,
          }),
        });
        const json = (await readJson(res)) as {
          id?: string;
          results?: Array<{
            index: number;
            relevance_score?: number;
            score?: number;
          }>;
        };
        const results = (json.results ?? []).slice(0, topN).map((r) => ({
          index: r.index,
          relevance_score:
            typeof r.relevance_score === 'number'
              ? r.relevance_score
              : r.score,
          ...(parsed.return_documents !== false ? { document: effectiveDocuments[r.index] } : {}),
        }));
        const normalized = JSON.stringify({ model: candidate.model.id, results });
        return {
          body: new TextEncoder().encode(normalized),
          contentType: 'application/json; charset=utf-8',
          upstreamOrigin: new URL(endpoint).origin,
          upstreamRequestId: json.id ?? res.headers.get('x-request-id'),
        };
      }

      if (provider === 'nvidia-nim') {
        const endpoint = nvidiaEndpoint(c.env.NVIDIA_NIM_BASE_URL, `retrieval/${upstreamModelId}/reranking`);
        const passages = effectiveDocuments.map((doc) => ({
          text: typeof doc === 'string' ? doc : JSON.stringify(doc),
        }));
        const res = await fetchMedia(endpoint, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${candidate.apiKey}`,
            Accept: 'application/json',
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            model: upstreamModelId,
            query: { text: effectiveQuery },
            passages,
            truncate: 'END',
          }),
        });
        const json = (await readJson(res)) as { rankings?: Array<{ index: number; logit: number }> };
        const results = (json.rankings ?? []).slice(0, topN).map((r) => ({
          index: r.index,
          relevance_score: r.logit,
          ...(parsed.return_documents !== false ? { document: effectiveDocuments[r.index] } : {}),
        }));
        const normalized = JSON.stringify({ model: candidate.model.id, results });
        return {
          body: new TextEncoder().encode(normalized),
          contentType: 'application/json; charset=utf-8',
          upstreamOrigin: new URL(endpoint).origin,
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
        const contexts = effectiveDocuments.map((doc) => ({
          text: typeof doc === 'string' ? doc : JSON.stringify(doc),
        }));
        const res = await fetchMedia(endpoint, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${cf.apiToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            query: effectiveQuery,
            contexts,
            top_k: topN,
          }),
        });
        const json = (await readJson(res)) as {
          result?: { response?: Array<{ id: number; score: number }> };
          response?: Array<{ id: number; score: number }>;
        };
        const rawRanked = json.result?.response ?? json.response ?? [];
        const results = [...rawRanked]
          .sort((a, b) => b.score - a.score)
          .slice(0, topN)
          .map((r) => ({
            index: r.id,
            relevance_score: r.score,
            ...(parsed.return_documents !== false ? { document: effectiveDocuments[r.id] } : {}),
          }));
        const normalized = JSON.stringify({ model: candidate.model.id, results });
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
  let imageUrl =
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
  try {
    assertSafeMediaInputUrl(imageUrl);
  } catch (err) {
    const message =
      err instanceof SecurityPolicyError
        ? err.message
        : 'Field "image_url" must be a public HTTPS URL or base64 data: URI.';
    return c.json(
      { error: { message, type: 'invalid_request_error', code: 'unsafe_media_url' } },
      400,
    );
  }

  const requestedModel =
    typeof parsed.model === 'string' && parsed.model.trim() ? parsed.model.trim() : 'wireseal/ocr';
  const parsedSlug = parseModelSlugModifiers(requestedModel);
  let effectiveParsed = parsed;
  let redactSession: RedactionSession | null = null;
  if (
    isRedactEnabled({
      headers: c.req.raw.headers,
      modifiers: parsedSlug.modifiers,
      principal: auth.principal,
    })
  ) {
    const redacted = redactUnknownJsonValue({ ...parsed, image_url: imageUrl }, parseRedactMode(c.req.raw.headers));
    effectiveParsed = redacted.value;
    imageUrl = redacted.value.image_url;
    redactSession = redacted.session;
  }

  return runMediaPipeline({
    c,
    principal: auth.principal,
    startMs: auth.startMs,
    requestedModel,
    providerPrefs: jsonBody.providerPrefs,
    expectedModalities: ['ocr'],
    validateJson: (value) => isRecord(value) && typeof value.text === 'string' && Boolean(value.text.trim()),
    requestBytes: new TextEncoder().encode(rawBodyText),
    cacheEligible: true,
    cacheNormalizedBody: effectiveParsed,
    redactSession,
    invoker: async (candidate, fetchMedia, readJson) => {
      const { provider, upstreamModelId } = candidate.route;

      if (provider === 'nvidia-nim') {
        const endpoint = nvidiaEndpoint(c.env.NVIDIA_NIM_BASE_URL, `cv/${upstreamModelId}`);
        const res = await fetchMedia(endpoint, {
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
        const raw = (await readJson(res)) as {
          text?: string;
          text_detections?: Array<{
            text_prediction?: { text?: string };
            text?: string;
            label?: string;
          }>;
          data?: Array<{
            text?: string;
            text_detections?: Array<{
              text_prediction?: { text?: string };
              text?: string;
              label?: string;
            }>;
          }>;
        };
        const detections = [
          ...(Array.isArray(raw.text_detections) ? raw.text_detections : []),
          ...(Array.isArray(raw.data)
            ? raw.data.flatMap((entry) =>
                Array.isArray(entry?.text_detections) ? entry.text_detections : [],
              )
            : []),
        ];
        const extractedLines = detections
          .map((det) => det?.text_prediction?.text ?? det?.text ?? det?.label ?? '')
          .filter((line): line is string => typeof line === 'string' && line.length > 0);
        const text =
          extractedLines.length > 0
            ? extractedLines.join('\n')
            : typeof raw.text === 'string'
              ? raw.text
              : Array.isArray(raw.data)
                ? raw.data
                    .map((d) => (typeof d?.text === 'string' ? d.text : ''))
                    .filter(Boolean)
                    .join('\n')
                : '';
        const normalized = JSON.stringify({
          model: candidate.model.id,
          text,
          raw,
        });
        return {
          body: new TextEncoder().encode(normalized),
          contentType: 'application/json; charset=utf-8',
          upstreamOrigin: new URL(endpoint).origin,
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
        const ocrPrompt =
          typeof effectiveParsed.prompt === 'string' && effectiveParsed.prompt.trim()
            ? effectiveParsed.prompt.trim()
            : 'Extract all text and tables into clean Markdown.';
        const res = await fetchMedia(endpoint, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${cf.apiToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            image: imageUrl,
            prompt: ocrPrompt,
          }),
        });
        const json = (await readJson(res)) as {
          result?: { description?: string; response?: string; text?: string };
          description?: string;
          response?: string;
          text?: string;
          choices?: Array<{ message?: { content?: string } }>;
        };
        const text =
          json.result?.text ??
          json.result?.response ??
          json.result?.description ??
          json.text ??
          json.response ??
          json.description ??
          json.choices?.[0]?.message?.content ??
          '';
        const normalized = JSON.stringify({
          model: candidate.model.id,
          text,
        });
        return {
          body: new TextEncoder().encode(normalized),
          contentType: 'application/json; charset=utf-8',
          upstreamOrigin: 'https://api.cloudflare.com',
          upstreamRequestId: res.headers.get('cf-ray'),
        };
      }

      if (provider === 'moondream' || provider === 'opentyphoon') {
        const endpoint =
          provider === 'moondream'
            ? 'https://api.moondream.ai/v1/chat/completions'
            : 'https://api.opentyphoon.ai/v1/chat/completions';
        const ocrPrompt =
          typeof effectiveParsed.prompt === 'string' && effectiveParsed.prompt.trim()
            ? effectiveParsed.prompt.trim()
            : 'Extract all text and tables from this image verbatim into clean Markdown.';
        const res = await fetchMedia(endpoint, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${candidate.apiKey}`,
            Accept: 'application/json',
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            model: upstreamModelId,
            messages: [
              {
                role: 'user',
                content: [
                  { type: 'text', text: ocrPrompt },
                  { type: 'image_url', image_url: { url: imageUrl } },
                ],
              },
            ],
            max_tokens:
              typeof parsed.max_tokens === 'number' && parsed.max_tokens > 0
                ? Math.floor(parsed.max_tokens)
                : 4096,
            temperature: 0,
          }),
        });
        const json = (await readJson(res)) as {
          choices?: Array<{
            message?: {
              content?: string | Array<{ type?: string; text?: string }>;
            };
          }>;
          text?: string;
          answer?: string;
          usage?: unknown;
        };
        const rawContent = json.choices?.[0]?.message?.content;
        const text =
          typeof rawContent === 'string'
            ? rawContent
            : Array.isArray(rawContent)
              ? rawContent
                  .map((p) => (typeof p?.text === 'string' ? p.text : ''))
                  .join('')
              : (json.text ?? json.answer ?? '');
        const normalized = JSON.stringify({
          model: candidate.model.id,
          text,
          ...(json.usage !== undefined ? { usage: json.usage } : {}),
        });
        return {
          body: new TextEncoder().encode(normalized),
          contentType: 'application/json; charset=utf-8',
          upstreamOrigin: new URL(endpoint).origin,
          upstreamRequestId: res.headers.get('x-request-id'),
        };
      }

      if (provider === 'ocr-space') {
        const OCR_SPACE_MAX_BYTES = 1_048_576;
        const rawEngine =
          parsed.engine !== undefined
            ? String(parsed.engine).trim()
            : upstreamModelId.trim() || '2';
        if (rawEngine !== '1' && rawEngine !== '2') {
          throw new MediaUpstreamError({
            status: 400,
            provider,
            code: 'unsupported_ocr_engine',
            message: 'OCR.space free tier supports only OCREngine "1" or "2".',
          });
        }

        const form = new FormData();
        form.append('OCREngine', rawEngine);
        form.append('isCreateSearchablePdf', 'false');

        if (imageUrl.startsWith('data:')) {
          const commaIdx = imageUrl.indexOf(',');
          const b64Part = commaIdx >= 0 ? imageUrl.slice(commaIdx + 1).replace(/\s+/g, '') : '';
          const approxBytes = Math.floor((b64Part.length * 3) / 4);
          if (approxBytes > OCR_SPACE_MAX_BYTES) {
            throw new MediaUpstreamError({
              status: 400,
              provider,
              code: 'payload_too_large',
              message: 'OCR.space free tier enforces a 1 MB image size limit.',
            });
          }
          form.append('base64Image', imageUrl);
        } else {
          // Always enforce strict SSRF policy (assertSafeMediaInputUrl already ran on entry);
          // on self-hosted runtimes with DNS-pinned userOutboundFetchImpl, fetch bytes locally
          // so private DNS rebinding cannot bypass the check and 1 MB limits are enforced upfront.
          assertSafeMediaInputUrl(imageUrl);
          const runtime = c.get('runtime');
          if (runtime.userOutboundFetchImpl) {
            const imgRes = await fetchUpstreamHeaders(
              runtime.userOutboundFetchImpl,
              imageUrl,
              {
                method: 'GET',
                redirect: 'manual',
                signal: c.req.raw.signal,
              },
            );
            if (imgRes.status >= 300 && imgRes.status < 400) {
              void imgRes.body?.cancel().catch(() => {});
              throw new MediaUpstreamError({
                status: 400,
                provider,
                code: 'unsafe_media_url',
                message: 'Redirects are blocked for OCR image URLs.',
              });
            }
            if (!imgRes.ok) {
              void imgRes.body?.cancel().catch(() => {});
              throw new MediaUpstreamError({
                status: 400,
                provider,
                code: 'media_fetch_failed',
                message: `Failed to fetch OCR image URL (HTTP ${imgRes.status}).`,
              });
            }
            if (!imgRes.body) {
              throw new MediaUpstreamError({
                status: 400,
                provider,
                code: 'media_fetch_failed',
                message: 'OCR image URL returned an empty response body.',
              });
            }
            const bounded = await readBoundedBytesFromStream(
              imgRes.body,
              OCR_SPACE_MAX_BYTES,
              c.req.raw.signal,
            );
            if (!bounded.ok) {
              throw new MediaUpstreamError({
                status: 400,
                provider,
                code: 'payload_too_large',
                message: 'OCR.space free tier enforces a 1 MB image size limit.',
              });
            }
            const rawCt = (imgRes.headers.get('content-type') || 'image/png')
              .split(';')[0]
              ?.trim()
              .toLowerCase();
            const safeCt =
              rawCt && /^(?:image\/[a-z0-9.+-]+|application\/pdf)$/i.test(rawCt)
                ? rawCt
                : 'image/png';
            form.append('base64Image', `data:${safeCt};base64,${bytesToBase64(bounded.bytes)}`);
          } else {
            form.append('url', imageUrl);
          }
        }

        const endpoint = 'https://api.ocr.space/parse/image';
        const res = await fetchMedia(endpoint, {
          method: 'POST',
          headers: {
            apikey: candidate.apiKey,
            Accept: 'application/json',
          },
          body: form,
        });
        const json = (await readJson(res)) as {
          OCRExitCode?: number;
          IsErroredOnProcessing?: boolean;
          ErrorMessage?: string | string[];
          ParsedResults?: Array<{
            ParsedText?: string;
            ErrorMessage?: string;
          }>;
        };
        const text = Array.isArray(json.ParsedResults)
          ? json.ParsedResults.map((r) => (typeof r?.ParsedText === 'string' ? r.ParsedText : ''))
              .filter(Boolean)
              .join('\n')
              .trim()
          : '';
        if (json.IsErroredOnProcessing && !text) {
          const errMsg = Array.isArray(json.ErrorMessage)
            ? json.ErrorMessage.filter(Boolean).join('; ')
            : typeof json.ErrorMessage === 'string' && json.ErrorMessage.trim()
              ? json.ErrorMessage.trim()
              : 'OCR.space processing failed.';
          throw new MediaUpstreamError({
            status: 502,
            provider,
            code: 'ocr_space_error',
            message: errMsg,
          });
        }
        const normalized = JSON.stringify({
          model: candidate.model.id,
          text,
        });
        return {
          body: new TextEncoder().encode(normalized),
          contentType: 'application/json; charset=utf-8',
          upstreamOrigin: 'https://api.ocr.space',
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
// 7. POST /v1/3d/generations (Text/Image-to-3D .glb Mesh Generation via NVIDIA NIM)
// ============================================================================
mediaRoute.post('/v1/3d/generations', async (c) => {
  const auth = await requireMediaAuth(c);
  if (!auth.ok) return auth.response;

  const jsonBody = await readJsonMediaBody(c);
  if (!jsonBody.ok) return jsonBody.response;
  const { text: rawBodyText, parsed } = jsonBody;
  const rawPrompt = typeof parsed.prompt === 'string' ? parsed.prompt.trim() : '';
  const imageCheck = validateOptionalMediaImageField(parsed.image);
  if (!imageCheck.ok) {
    return c.json(
      { error: { message: imageCheck.message, type: 'invalid_request_error', code: 'unsafe_media_url' } },
      400,
    );
  }
  let validatedImage = imageCheck.image;
  const hasImage = Boolean(validatedImage);
  if (!rawPrompt && !hasImage) {
    return c.json(
      { error: { message: 'Field "prompt" (or "image") is required.', type: 'invalid_request_error', code: 'missing_prompt' } },
      400,
    );
  }

  const requestedModel =
    typeof parsed.model === 'string' && parsed.model.trim() ? parsed.model.trim() : 'wireseal/3d';
  const parsedSlug = parseModelSlugModifiers(requestedModel);
  let prompt = rawPrompt;
  let redactSession: RedactionSession | null = null;
  if (
    isRedactEnabled({
      headers: c.req.raw.headers,
      modifiers: parsedSlug.modifiers,
      principal: auth.principal,
    })
  ) {
    const redacted = redactTextInMemory(rawPrompt, parseRedactMode(c.req.raw.headers), validatedImage);
    prompt = redacted.redactedText;
    validatedImage = redacted.redactedMediaUrl;
    redactSession = redacted.session;
  }

  return runMediaPipeline({
    c,
    principal: auth.principal,
    startMs: auth.startMs,
    requestedModel,
    providerPrefs: jsonBody.providerPrefs,
    expectedModalities: ['3d'],
    requestBytes: new TextEncoder().encode(rawBodyText),
    redactSession,
    invoker: async (candidate, fetchMedia) => {
      const { provider, upstreamModelId } = candidate.route;

      if (provider === 'nvidia-nim') {
        const endpoint = nvidiaEndpoint(c.env.NVIDIA_NIM_BASE_URL, `genai/${upstreamModelId}`);
        const trellisBody: Record<string, unknown> = {
          ...(prompt ? { prompt } : {}),
          ...(validatedImage ? { image: validatedImage } : {}),
          ...(typeof parsed.seed === 'number' ? { seed: parsed.seed } : {}),
          ...(typeof parsed.slat_cfg_scale === 'number'
            ? { slat_cfg_scale: parsed.slat_cfg_scale }
            : {}),
          ...(typeof parsed.ss_cfg_scale === 'number' ? { ss_cfg_scale: parsed.ss_cfg_scale } : {}),
          ...(typeof parsed.samples === 'number' ? { samples: parsed.samples } : {}),
        };
        const res = await fetchMedia(endpoint, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${candidate.apiKey}`,
            Accept: 'application/json',
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(trellisBody),
        });
        return {
          body: new Uint8Array(await res.arrayBuffer()),
          passthrough: true,
          contentType: res.headers.get('content-type') || 'application/json; charset=utf-8',
          upstreamOrigin: new URL(endpoint).origin,
          upstreamRequestId: res.headers.get('nvcf-reqid') ?? res.headers.get('x-request-id'),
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
  const rawPrompt = typeof parsed.prompt === 'string' ? parsed.prompt.trim() : '';
  if (!rawPrompt) {
    return c.json(
      { error: { message: 'Field "prompt" is required.', type: 'invalid_request_error', code: 'missing_prompt' } },
      400,
    );
  }
  const imageCheck = validateOptionalMediaImageField(parsed.image);
  if (!imageCheck.ok) {
    return c.json(
      { error: { message: imageCheck.message, type: 'invalid_request_error', code: 'unsafe_media_url' } },
      400,
    );
  }
  let validatedImage = imageCheck.image;

  const requestedModel =
    typeof parsed.model === 'string' && parsed.model.trim() ? parsed.model.trim() : 'nvidia/cosmos-3';
  const parsedSlug = parseModelSlugModifiers(requestedModel);
  let prompt = rawPrompt;
  let redactSession: RedactionSession | null = null;
  if (
    isRedactEnabled({
      headers: c.req.raw.headers,
      modifiers: parsedSlug.modifiers,
      principal: auth.principal,
    })
  ) {
    const redacted = redactTextInMemory(rawPrompt, parseRedactMode(c.req.raw.headers), validatedImage);
    prompt = redacted.redactedText;
    validatedImage = redacted.redactedMediaUrl;
    redactSession = redacted.session;
  }

  return runMediaPipeline({
    c,
    principal: auth.principal,
    startMs: auth.startMs,
    requestedModel,
    providerPrefs: jsonBody.providerPrefs,
    expectedModalities: ['video'],
    requestBytes: new TextEncoder().encode(rawBodyText),
    redactSession,
    invoker: async (candidate, fetchMedia) => {
      const { provider, upstreamModelId } = candidate.route;
      if (provider === 'nvidia-nim') {
        const endpoint = nvidiaEndpoint(c.env.NVIDIA_NIM_BASE_URL, `genai/${upstreamModelId}`);
        const res = await fetchMedia(endpoint, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${candidate.apiKey}`,
            Accept: 'application/json',
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            prompt,
            ...(validatedImage !== undefined ? { image: validatedImage } : {}),
          }),
        });
        if (res.status === 202) return pendingNvidiaJob(res, endpoint);
        return {
          body: new Uint8Array(await res.arrayBuffer()),
          passthrough: true,
          contentType: res.headers.get('content-type') || 'application/json; charset=utf-8',
          upstreamOrigin: new URL(endpoint).origin,
          upstreamRequestId: res.headers.get('nvcf-reqid') ?? res.headers.get('x-request-id'),
        };
      }

      if (provider === 'clod') {
        const endpoint = 'https://api.clod.io/v1/videos/generations';
        const res = await fetchMedia(endpoint, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${candidate.apiKey}`,
            Accept: 'application/json',
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            model: upstreamModelId,
            prompt,
            ...(validatedImage !== undefined ? { image: validatedImage } : {}),
            ...(typeof parsed.duration === 'number' ? { duration: parsed.duration } : {}),
            ...(typeof parsed.size === 'string' && parsed.size.trim()
              ? { size: parsed.size.trim() }
              : {}),
            ...(typeof parsed.aspect_ratio === 'string' && parsed.aspect_ratio.trim()
              ? { aspect_ratio: parsed.aspect_ratio.trim() }
              : {}),
          }),
        });
        return {
          body: new Uint8Array(await res.arrayBuffer()),
          passthrough: true,
          contentType: res.headers.get('content-type') || 'application/json; charset=utf-8',
          upstreamOrigin: 'https://api.clod.io',
          upstreamRequestId: res.headers.get('x-request-id'),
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
//    (/api/v1/decisions), Cloudflare Workers AI (Clef & Clairic), NVIDIA NIM
//    (/v1/decisions), and Munito EU ZDR (/inference/systemone).
// ============================================================================
function normalizeDecisionQuestionsForProvider(
  questions: Record<string, unknown>,
  targetStyle: 'google' | 'standard' | 'munito',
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
      out[key] = {
        ...q,
        ...(targetStyle === 'munito' && qType === 'predicate' ? { type: 'noul' } : {}),
        criteria: stdCrit,
      };
      continue;
    }
    if ((targetStyle === 'google' || targetStyle === 'munito') && qType === 'predicate') {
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
  if (!validDecisionQuestions(questions)) {
    return c.json({ error: { code: 'invalid_decision_questions', message: 'Invalid question type or criteria.' } }, 400);
  }
  const generation = isRecord(parsed.generation_config) ? parsed.generation_config : {};
  const temperatures = [parsed.temperature, generation.temperature].filter((n) => n !== undefined);
  const temperature = temperatures.length
    ? Math.max(...temperatures.map((n) => typeof n === 'number' && n >= 0 ? n : NaN))
    : undefined;
  if (temperature !== undefined && !Number.isFinite(temperature)) {
    return c.json({ error: { code: 'invalid_temperature', message: 'Expected a non-negative temperature.' } }, 400);
  }

  const requestedModel =
    typeof parsed.model === 'string' && parsed.model.trim()
      ? parsed.model.trim()
      : 'wireseal/decision';
  const parsedSlug = parseModelSlugModifiers(requestedModel);
  let sanitizedState: unknown = effectiveState;
  let sanitizedQuestions: Record<string, unknown> = questions;
  let redactSession: RedactionSession | null = null;
  const rawExtras: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(parsed)) {
    if (k !== 'model' && k !== 'state' && k !== 'input' && k !== 'questions') {
      rawExtras[k] = v;
    }
  }
  let sanitizedExtras: Record<string, unknown> = rawExtras;

  if (
    isRedactEnabled({
      headers: c.req.raw.headers,
      modifiers: parsedSlug.modifiers,
      principal: auth.principal,
    })
  ) {
    const redacted = redactUnknownJsonValue(
      { state: effectiveState, questions, extras: rawExtras },
      parseRedactMode(c.req.raw.headers),
    );
    sanitizedState = redacted.value.state;
    sanitizedQuestions = redacted.value.questions;
    sanitizedExtras = redacted.value.extras;
    delete sanitizedExtras.user;
    delete sanitizedExtras.safety_identifier;
    delete sanitizedExtras.prompt_cache_key;
    redactSession = redacted.session;
  }
  const passthroughExtras = sanitizedExtras;

  return runMediaPipeline({
    c,
    principal: auth.principal,
    startMs: auth.startMs,
    requestedModel,
    providerPrefs: jsonBody.providerPrefs,
    expectedModalities: ['decision'],
    temperature,
    validateJson: (value) => validDecision(value, sanitizedQuestions),
    requestBytes: new TextEncoder().encode(rawBodyText),
    cacheEligible: true,
    cacheNormalizedBody: { ...parsed, state: sanitizedState, questions: sanitizedQuestions },
    redactSession,
    invoker: async (candidate, fetchMedia, readJson) => {
      const { provider, upstreamModelId } = candidate.route;

      if (provider === 'google-ai-studio') {
        const endpoint = 'https://generativelanguage.googleapis.com/v1beta/decisions';
        const googleExtras = filterDecisionExtrasForProvider(passthroughExtras, 'google-ai-studio');
        const res = await fetchMedia(endpoint, {
          method: 'POST',
          headers: {
            'x-goog-api-key': candidate.apiKey,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            ...googleExtras,
            model: upstreamModelId,
            input: sanitizedState,
            questions: normalizeDecisionQuestionsForProvider(sanitizedQuestions, 'google'),
          }),
        });
        const rawJson = (await readJson(res)) as unknown;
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
        const endpoint = openRouterEndpoint(c.env.OPENROUTER_BASE_URL, 'decisions');
        const openRouterExtras = filterDecisionExtrasForProvider(passthroughExtras, 'openrouter');
        const res = await fetchMedia(endpoint, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${candidate.apiKey}`,
            'Content-Type': 'application/json',
            'HTTP-Referer': 'https://wireseal.dev',
            'X-Title': 'Wireseal Gateway',
          },
          body: JSON.stringify({
            ...openRouterExtras,
            ...(candidate.zdrRequired ? { provider: OPENROUTER_STRICT } : {}),
            model: upstreamModelId,
            state: sanitizedState,
            questions: normalizeDecisionQuestionsForProvider(sanitizedQuestions, 'standard'),
          }),
        });
        return {
          body: new Uint8Array(await res.arrayBuffer()),
          passthrough: true,
          contentType: res.headers.get('content-type') || 'application/json; charset=utf-8',
          upstreamOrigin: new URL(endpoint).origin,
          upstreamRequestId: res.headers.get('x-request-id'),
        };
      }

      if (provider === 'nvidia-nim') {
        const endpoint = nvidiaEndpoint(c.env.NVIDIA_NIM_BASE_URL, 'decisions');
        const nimExtras = filterDecisionExtrasForProvider(passthroughExtras, 'nvidia-nim');
        const res = await fetchMedia(endpoint, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${candidate.apiKey}`,
            Accept: 'application/json',
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            ...nimExtras,
            model: upstreamModelId,
            state: sanitizedState,
            questions: normalizeDecisionQuestionsForProvider(sanitizedQuestions, 'standard'),
          }),
        });
        return {
          body: new Uint8Array(await res.arrayBuffer()),
          passthrough: true,
          contentType: res.headers.get('content-type') || 'application/json; charset=utf-8',
          upstreamOrigin: new URL(endpoint).origin,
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
        const res = await fetchMedia(endpoint, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${cf.apiToken}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            ...cfExtras,
            model: shortSlug,
            state: sanitizedState,
            questions: normalizeDecisionQuestionsForProvider(sanitizedQuestions, 'standard'),
          }),
        });
        const json = (await readJson(res)) as {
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

      if (provider === 'munito') {
        const base = (c.env.MUNITO_BASE_URL?.trim() || 'https://api.munito.ai/inference/v1').replace(/\/+$/, '');
        const endpoint = `${base.replace(/\/v1$/i, '')}/systemone`;
        const munitoExtras = filterDecisionExtrasForProvider(passthroughExtras, 'munito');
        const res = await fetchMedia(endpoint, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${candidate.apiKey}`,
            Accept: 'application/json',
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            ...munitoExtras,
            model: upstreamModelId,
            state: sanitizedState,
            questions: normalizeDecisionQuestionsForProvider(sanitizedQuestions, 'munito'),
          }),
        });
        return {
          body: new Uint8Array(await res.arrayBuffer()),
          passthrough: true,
          contentType: res.headers.get('content-type') || 'application/json; charset=utf-8',
          upstreamOrigin: new URL(endpoint).origin,
          upstreamRequestId: res.headers.get('x-request-id'),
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
