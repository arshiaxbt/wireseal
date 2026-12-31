// SPDX-License-Identifier: AGPL-3.0-only
import { z } from 'zod';
import {
  fetchBoundedText,
  getModelById,
  type ProviderRoutingPreferences,
  ProofTierSchema,
  QuotaSourceSchema,
  UpstreamProviderIdSchema,
  sha256Hex,
  WIRESEAL_HEADERS,
  type ModelSlugModifiers,
  type ProofTier,
  type QuotaSource,
  type ToolCallSafety,
} from '@wireseal/shared';
import { getEdgeCache } from '../env.js';
import type { AuthenticatedPrincipal } from './auth.js';
import {
  hasCompletionChoices,
  inspectOpenAiCompletionToolCalls,
  validateParsedToolArguments,
  type DeclaredToolSchemasMap,
} from './tool-safety.js';
import type { CompatFallback, OpenAiChatCompletion, OpenAiUsage } from './upstreams/types.js';

export const DEFAULT_EDGE_CACHE_TTL_SECONDS = 300;
export const MIN_EDGE_CACHE_TTL_SECONDS = 30;
export const MAX_EDGE_CACHE_TTL_SECONDS = 3600;
export const MAX_STREAM_EDGE_CACHE_BYTES = 256 * 1024;
const FALLBACK_MEMORY_CACHE_MAX_ENTRIES = 256;
// In addition to entry count, bound the retained UTF-16 response text to at most 8 MiB.
const FALLBACK_MEMORY_CACHE_MAX_CHARS = 4 * 1024 * 1024;
const MAX_EDGE_ENTRY_BYTES = 16 * 1024 * 1024;
const EDGE_READ_TIMEOUT_MS = 250;
const EDGE_WRITE_TIMEOUT_MS = 1000;

export type EdgeCacheHeaderStatus = 'HIT' | 'MISS' | 'BYPASS';

export interface EdgeCacheDecision {
  readonly active: boolean;
  readonly bypass: boolean;
  readonly ttlSeconds: number;
  readonly emitHeader: boolean;
}

export interface CachedEdgeResponseEntry {
  readonly bodyText: string;
  readonly contentType: string;
  readonly modelServed: string;
  readonly upstreamProvider: string;
  readonly proofTier: ProofTier;
  readonly quotaSource: QuotaSource;
  readonly toolCallSafety?: ToolCallSafety;
  readonly compatFallbacks?: readonly CompatFallback[];
  readonly promptTokens: number | null;
  readonly completionTokens: number | null;
  readonly structuredOutput?: import('./structured-output.js').StructuredOutputHeaderStatus;
  readonly cachedAtMs: number;
  readonly expiresAtMs: number;
}

const cachedMetadata = z.object({
  bodyText: z.string().min(1),
  contentType: z.string().max(128).regex(/^application\/(?:[\w.+-]+\+)?json(?:;[ \t]*charset=(?:"utf-8"|utf-8))?$/i),
  modelServed: z.string().trim().min(1).max(512),
  upstreamProvider: UpstreamProviderIdSchema,
  proofTier: ProofTierSchema,
  quotaSource: QuotaSourceSchema,
  toolCallSafety: z.enum(['no-tools', 'schema-valid']).optional(),
  compatFallbacks: z.array(z.enum(['json_schema', 'tool_arguments', 'unsupported_param'])).max(8).optional(),
  promptTokens: z.number().int().nonnegative().nullable(),
  completionTokens: z.number().int().nonnegative().nullable(),
  structuredOutput: z.enum(['native', 'validated', 'repaired']).optional(),
  cachedAtMs: z.number().int().nonnegative(),
  expiresAtMs: z.number().int().nonnegative(),
});

interface MemoryCacheSlot {
  readonly entry: CachedEdgeResponseEntry;
}

const memoryFallbackCache = new Map<string, MemoryCacheSlot>();
let memoryBodyChars = 0;

function removeMemoryEntry(url: string): void {
  const prior = memoryFallbackCache.get(url);
  if (!prior) return;
  memoryBodyChars -= prior.entry.bodyText.length;
  memoryFallbackCache.delete(url);
}

// Only retain generations while puts are outstanding. Equal timestamps are common.
const pendingEdgeWrites = new Map<string, symbol>();

/** @internal */
export function resetEdgeResponseCacheForTests(): void {
  memoryFallbackCache.clear();
  memoryBodyChars = 0;
  pendingEdgeWrites.clear();
}

export function parseEdgeCacheTtlSeconds(headers: Headers): number {
  const raw = headers.get('x-wireseal-cache-ttl')?.trim();
  if (!raw) return DEFAULT_EDGE_CACHE_TTL_SECONDS;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed)) return DEFAULT_EDGE_CACHE_TTL_SECONDS;
  return Math.max(MIN_EDGE_CACHE_TTL_SECONDS, Math.min(MAX_EDGE_CACHE_TTL_SECONDS, parsed));
}

/** Whether caching was requested, before privacy and streaming bypass rules. */
export function isEdgeCacheRequested(options: {
  readonly headers: Headers;
  readonly modifiers?: Pick<ModelSlugModifiers, 'cache'>;
  readonly principal?: Pick<Partial<AuthenticatedPrincipal>, 'cacheEnabled'>;
  readonly temperature?: number | null;
  readonly stream: boolean;
  readonly isDeterministicEndpoint?: boolean;
}): boolean {
  const header = options.headers.get(WIRESEAL_HEADERS.CACHE)?.trim().toLowerCase();
  if (header === 'no-store' || header === 'false' || header === '0') return false;
  if (options.modifiers?.cache || header === 'true' || header === '1') return true;
  if (header !== 'auto') return options.principal?.cacheEnabled === true;
  return !options.stream && (options.temperature === 0 ||
    (options.isDeterministicEndpoint === true && options.temperature === undefined));
}

/**
 * Resolves whether Zero-Cost Edge Exact-Match Caching is enabled, bypassed, or inactive:
 * - Triggered by `:cache` modifier OR `X-Wireseal-Cache: true` OR (`X-Wireseal-Cache: auto`
 *   when `temperature === 0` or deterministic non-chat endpoint) OR `principal.cacheEnabled === true`.
 * - STRICT BYPASS (`X-Wireseal-Cache: BYPASS`) whenever:
 *   1. `:zdr` / `zdrOnly` is active
 *   2. `X-Wireseal-Cache: no-store`
 *   3. `stream: true`
 *   4. `:redact` active, even when no secrets were detected
 *   5. `:online` web search grounding active
 */
export function resolveEdgeCacheDecision(options: {
  readonly headers: Headers;
  readonly modifiers?: Pick<ModelSlugModifiers, 'cache'>;
  readonly principal?: Partial<
    Pick<AuthenticatedPrincipal, 'cacheEnabled' | 'isLiveProof' | 'isPlayground'>
  >;
  readonly temperature?: number | null;
  readonly isDeterministicEndpoint?: boolean;
  readonly zdrOnly: boolean;
  readonly stream: boolean;
  /** Deprecated. Streaming always bypasses the response cache. */
  readonly allowStreamingCache?: boolean;
  readonly redactActive: boolean;
  readonly redactedCount: number;
  /** When true (e.g., /v1/ocr images), secrets may reside inside opaque binary/image input so any active :redact bypasses caching. */
  readonly opaquePayload?: boolean;
  readonly onlineActive: boolean;
}): EdgeCacheDecision {
  const headerRaw = options.headers.get(WIRESEAL_HEADERS.CACHE)?.trim().toLowerCase() ?? '';
  const ttlSeconds = parseEdgeCacheTtlSeconds(options.headers);

  if (headerRaw === 'no-store' || headerRaw === 'false' || headerRaw === '0') {
    return {
      active: false,
      bypass: true,
      ttlSeconds,
      emitHeader: headerRaw === 'no-store',
    };
  }

  if (!isEdgeCacheRequested(options)) {
    // `X-Wireseal-Cache: auto` with non-zero temperature or streaming cleanly emits BYPASS
    if (headerRaw === 'auto') {
      return {
        active: false,
        bypass: true,
        ttlSeconds,
        emitHeader: true,
      };
    }
    return {
      active: false,
      bypass: false,
      ttlSeconds,
      emitHeader: false,
    };
  }

  const mustBypass =
    options.zdrOnly ||
    options.stream ||
    options.principal?.isPlayground === true ||
    options.principal?.isLiveProof === true ||
    options.redactActive ||
    options.onlineActive;

  if (mustBypass) {
    return {
      active: false,
      bypass: true,
      ttlSeconds,
      emitHeader: true,
    };
  }

  return {
    active: true,
    bypass: false,
    ttlSeconds,
    emitHeader: true,
  };
}

function canonicalizeForHash(value: unknown): unknown {
  if (value === null || typeof value !== 'object') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map(canonicalizeForHash);
  }
  const sorted: Record<string, unknown> = {};
  for (const key of Object.keys(value as Record<string, unknown>).sort()) {
    const val = (value as Record<string, unknown>)[key];
    if (val !== undefined) {
      sorted[key] = canonicalizeForHash(val);
    }
  }
  return sorted;
}

export function buildPrincipalCacheScopeKey(
  principal: Pick<
    AuthenticatedPrincipal,
    'scopePreset' | 'allowedModels' | 'zdrOnly' | 'preferredProvider' | 'statelessProviderAuth'
  >,
): string {
  const parts: string[] = [];
  if (principal.scopePreset) parts.push(`preset:${principal.scopePreset}`);
  if (principal.allowedModels && principal.allowedModels.length > 0) {
    parts.push(`models:${[...principal.allowedModels].sort().join(',')}`);
  }
  if (principal.zdrOnly) parts.push('zdr:1');
  if (principal.statelessProviderAuth) parts.push(`auth:${principal.statelessProviderAuth}`);
  if (principal.preferredProvider) parts.push(`pref:${principal.preferredProvider}`);
  return parts.join('|');
}

export interface EdgeCacheRoutingPosture {
  readonly allowFallback: boolean;
  readonly neverStop: boolean;
  readonly fast: boolean;
  readonly inlineChain?: readonly string[];
  readonly comboSlug?: string | null;
}

export async function computeEdgeCacheUrl(options: {
  readonly userId: string;
  readonly endpoint: string;
  readonly canonicalModel: string;
  readonly normalizedBody: unknown;
  readonly providerPrefs?: unknown;
  readonly scopeKey?: string;
  readonly routingPosture?: EdgeCacheRoutingPosture;
  readonly statelessProviderKey?: string;
  readonly statelessKeyHash?: string;
}): Promise<string> {
  const rawStatelessKey = options.statelessProviderKey?.trim();
  const effectiveStatelessKeyHash =
    options.statelessKeyHash?.trim() ||
    (rawStatelessKey ? await sha256Hex(rawStatelessKey) : undefined);

  const normalizedRoutingPosture =
    options.routingPosture &&
    (options.routingPosture.allowFallback ||
      options.routingPosture.neverStop ||
      options.routingPosture.fast ||
      (options.routingPosture.inlineChain && options.routingPosture.inlineChain.length > 0) ||
      Boolean(options.routingPosture.comboSlug))
      ? {
          allowFallback: options.routingPosture.allowFallback,
          neverStop: options.routingPosture.neverStop,
          fast: options.routingPosture.fast,
          ...(options.routingPosture.inlineChain && options.routingPosture.inlineChain.length > 0
            ? { inlineChain: options.routingPosture.inlineChain }
            : {}),
          ...(options.routingPosture.comboSlug ? { comboSlug: options.routingPosture.comboSlug } : {}),
        }
      : undefined;

  // Avoid replaying entries populated before stream aggregation retained logprobs.
  const body = options.normalizedBody as { logprobs?: boolean; top_logprobs?: number } | null;
  const canonical = JSON.stringify(
    canonicalizeForHash({
      userId: options.userId,
      endpoint: options.endpoint,
      canonicalModel: options.canonicalModel,
      normalizedBody: options.normalizedBody,
      ...(body?.logprobs || body?.top_logprobs != null ? { logprobsVersion: 1 } : {}),
      ...(options.providerPrefs !== undefined ? { providerPrefs: options.providerPrefs } : {}),
      ...(options.scopeKey ? { scopeKey: options.scopeKey } : {}),
      ...(normalizedRoutingPosture !== undefined
        ? { routingPosture: normalizedRoutingPosture }
        : {}),
      ...(effectiveStatelessKeyHash ? { statelessKeyHash: effectiveStatelessKeyHash } : {}),
    }),
  );
  const digest = await sha256Hex(canonical);
  return `https://cache.wireseal.internal/v1/${digest}`;
}

/**
 * Replays a cached `OpenAiChatCompletion` JSON object (with zero tool calls) as an instant
 * synthetic OpenAI SSE stream (`data: {...}\n\n` + `data: [DONE]\n\n`) ready for `createReceiptHashingStream`.
 * @internal Replay fixture only. Streaming requests bypass the response cache.
 */
export function buildSyntheticOpenAiSseFromCachedCompletion(
  completion: OpenAiChatCompletion,
  fallbackModelId: string,
): ReadableStream<Uint8Array> | null {
  const choice = completion.choices?.find((c, i) => (c.index ?? i) === 0);
  if (!choice) return null;
  if (
    (Array.isArray(choice.message?.tool_calls) && choice.message.tool_calls.length > 0) ||
    Boolean(choice.message?.function_call)
  ) {
    return null;
  }

  const encoder = new TextEncoder();
  const id = completion.id || `chatcmpl_cache_${Math.floor(Date.now() / 1000)}`;
  const created = completion.created || Math.floor(Date.now() / 1000);
  const model = completion.model || fallbackModelId;
  const content = typeof choice.message?.content === 'string' ? choice.message.content : '';
  const reasoning =
    typeof choice.message?.reasoning_content === 'string' &&
    choice.message.reasoning_content.length > 0
      ? choice.message.reasoning_content
      : typeof choice.message?.reasoning === 'string' && choice.message.reasoning.length > 0
        ? choice.message.reasoning
        : undefined;

  const firstDelta: Record<string, unknown> = {
    role: 'assistant',
    ...(reasoning !== undefined ? { reasoning_content: reasoning } : {}),
    content,
  };
  const chunk1 = {
    id,
    object: 'chat.completion.chunk',
    created,
    model,
    choices: [{ index: 0, delta: firstDelta, finish_reason: null, logprobs: choice.logprobs }],
  };
  const chunk2: Record<string, unknown> = {
    id,
    object: 'chat.completion.chunk',
    created,
    model,
    choices: [{ index: 0, delta: {}, finish_reason: choice.finish_reason ?? 'stop' }],
    ...(completion.usage ? { usage: completion.usage } : {}),
  };

  const payload = `data: ${JSON.stringify(chunk1)}\n\ndata: ${JSON.stringify(chunk2)}\n\ndata: [DONE]\n\n`;
  return new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(encoder.encode(payload));
      controller.close();
    },
  });
}

/**
 * Zero-overhead pass-through SSE delta accumulator (`<= 256 KiB`) for streaming `:cache` population:
 * - Accumulates `delta.content` and `delta.reasoning_content` / `delta.reasoning` from choice 0.
 * - Immediately disables caching if accumulated UTF-8 bytes exceed `maxBytes` (256 KiB), or if any
 *   `tool_calls`, `function_call`, `error`, or `content_filter` frame appears.
 * - Produces a canonical `OpenAiChatCompletion` ONLY when `[DONE]` was observed cleanly.
 * @internal Compatibility fixture only. Streaming requests bypass the response cache.
 */
export function createStreamingCompletionCacheAccumulator(options: {
  readonly source: ReadableStream<Uint8Array>;
  readonly servedModelId: string;
  readonly nowMs: number;
  readonly maxBytes?: number;
}): {
  readonly readable: ReadableStream<Uint8Array>;
  readonly buildCachedCompletion: () => OpenAiChatCompletion | null;
} {
  const maxBytes = options.maxBytes ?? MAX_STREAM_EDGE_CACHE_BYTES;
  const maxLineBufferChars = maxBytes * 2;
  const decoder = new TextDecoder();
  const encoder = new TextEncoder();

  let lineBuffer = '';
  let eligible = true;
  let sawDone = false;
  let accumulatedBytes = 0;
  let chunkId = `chatcmpl_stream_${Math.floor(options.nowMs / 1000)}`;
  let created = Math.floor(options.nowMs / 1000);
  let finishReason: string | null = null;
  let usage: OpenAiUsage | undefined;
  const contentParts: string[] = [];
  const reasoningParts: string[] = [];
  let logprobs: Record<string, unknown[] | null> | null | undefined;

  function disableCaching(): void {
    eligible = false;
    contentParts.length = 0;
    reasoningParts.length = 0;
    logprobs = undefined;
    lineBuffer = '';
  }

  function inspectFrame(frame: string): void {
    if (!eligible) return;
    for (const line of frame.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (trimmed.startsWith('event:')) {
        const ev = trimmed.slice(6).trim().toLowerCase();
        if (ev === 'error') {
          disableCaching();
          return;
        }
        continue;
      }
      if (!trimmed.startsWith('data:')) continue;
      const dataStr = trimmed.slice(5).trim();
      if (!dataStr) continue;
      if (dataStr === '[DONE]') {
        sawDone = true;
        continue;
      }

      let parsed: Record<string, unknown>;
      try {
        parsed = JSON.parse(dataStr) as Record<string, unknown>;
      } catch {
        continue;
      }
      if (parsed.error) {
        disableCaching();
        return;
      }
      if (typeof parsed.id === 'string' && parsed.id) chunkId = parsed.id;
      if (typeof parsed.created === 'number' && Number.isFinite(parsed.created)) {
        created = parsed.created;
      }
      if (parsed.usage && typeof parsed.usage === 'object' && !Array.isArray(parsed.usage)) {
        const u = parsed.usage as Record<string, unknown>;
        if (typeof u.prompt_tokens === 'number' || typeof u.completion_tokens === 'number') {
          const p = typeof u.prompt_tokens === 'number' ? u.prompt_tokens : 0;
          const c = typeof u.completion_tokens === 'number' ? u.completion_tokens : 0;
          usage = {
            ...(u as unknown as OpenAiUsage),
            prompt_tokens: p,
            completion_tokens: c,
            total_tokens: typeof u.total_tokens === 'number' ? u.total_tokens : p + c,
          };
        }
      }

      const choices = Array.isArray(parsed.choices)
        ? (parsed.choices as Array<Record<string, unknown>>)
        : null;
      if (!choices) continue;

      for (let idx = 0; idx < choices.length; idx++) {
        const ch = choices[idx]!;
        const delta =
          ch.delta && typeof ch.delta === 'object'
            ? (ch.delta as Record<string, unknown>)
            : null;
        if (
          delta &&
          ((Array.isArray(delta.tool_calls) && delta.tool_calls.length > 0) ||
            Boolean(delta.function_call))
        ) {
          disableCaching();
          return;
        }
        const chIndex = typeof ch.index === 'number' ? ch.index : idx;
        if (chIndex !== 0) {
          // A single-choice replay cannot faithfully represent multiple choices.
          disableCaching();
          return;
        }

        if (ch.logprobs === null) {
          logprobs ??= null;
        } else if (ch.logprobs !== undefined) {
          accumulatedBytes += encoder.encode(JSON.stringify(ch.logprobs)).byteLength;
          if (accumulatedBytes > maxBytes || typeof ch.logprobs !== 'object' || Array.isArray(ch.logprobs)) {
            disableCaching();
            return;
          }
          // OpenAI emits ordered token arrays (content/refusal) or null per chunk.
          const merged: Record<string, unknown[] | null> = logprobs ?? Object.create(null);
          for (const [field, values] of Object.entries(ch.logprobs)) {
            if (values === null) {
              merged[field] ??= null;
            } else if (Array.isArray(values)) {
              const tokens = (merged[field] ??= []);
              for (const token of values) tokens.push(token);
            } else {
              disableCaching();
              return;
            }
          }
          logprobs = merged;
        }

        if (typeof ch.finish_reason === 'string' && ch.finish_reason.length > 0) {
          if (
            ch.finish_reason === 'tool_calls' ||
            ch.finish_reason === 'function_call' ||
            ch.finish_reason === 'content_filter'
          ) {
            disableCaching();
            return;
          }
          finishReason = ch.finish_reason;
        }

        if (delta) {
          const rChunk =
            typeof delta.reasoning_content === 'string' && delta.reasoning_content.length > 0
              ? delta.reasoning_content
              : typeof delta.reasoning === 'string' && delta.reasoning.length > 0
                ? delta.reasoning
                : '';
          if (rChunk) {
            accumulatedBytes += encoder.encode(rChunk).byteLength;
            if (accumulatedBytes > maxBytes) {
              disableCaching();
              return;
            }
            reasoningParts.push(rChunk);
          }
          if (typeof delta.content === 'string' && delta.content.length > 0) {
            accumulatedBytes += encoder.encode(delta.content).byteLength;
            if (accumulatedBytes > maxBytes) {
              disableCaching();
              return;
            }
            contentParts.push(delta.content);
          }
        }
      }
    }
  }

  const transform = new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      controller.enqueue(chunk);
      if (!eligible) return;
      if (lineBuffer.length + chunk.byteLength > maxLineBufferChars) {
        disableCaching();
        return;
      }
      lineBuffer += decoder.decode(chunk, { stream: true });
      if (lineBuffer.length > maxLineBufferChars) {
        disableCaching();
        return;
      }
      for (;;) {
        if (!eligible) {
          lineBuffer = '';
          break;
        }
        const match = /\r?\n\r?\n/.exec(lineBuffer);
        if (!match || match.index === undefined) break;
        const frame = lineBuffer.slice(0, match.index);
        lineBuffer = lineBuffer.slice(match.index + match[0].length);
        if (frame) inspectFrame(frame);
      }
    },
    flush() {
      if (!eligible) {
        lineBuffer = '';
        return;
      }
      lineBuffer += decoder.decode();
      if (lineBuffer.length > maxLineBufferChars) {
        disableCaching();
        return;
      }
      if (lineBuffer.trim()) {
        inspectFrame(lineBuffer);
      }
      lineBuffer = '';
    },
  });

  return {
    readable: options.source.pipeThrough(transform),
    buildCachedCompletion(): OpenAiChatCompletion | null {
      if (!eligible || !sawDone) return null;
      const fullContent = contentParts.join('');
      const fullReasoning = reasoningParts.join('');
      if (fullContent.length === 0 && fullReasoning.length === 0) {
        return null;
      }
      return {
        id: chunkId,
        object: 'chat.completion',
        created,
        model: options.servedModelId,
        choices: [
          {
            index: 0,
            message: {
              role: 'assistant',
              content: fullContent,
              ...(fullReasoning.length > 0 ? { reasoning_content: fullReasoning } : {}),
            },
            finish_reason: finishReason ?? 'stop',
            ...(logprobs !== undefined ? { logprobs } : {}),
          },
        ],
        ...(usage ? { usage } : {}),
      };
    },
  };
}

interface CachedReplyOptions {
  readonly protocol: 'chat' | 'messages' | 'responses' | 'delegate';
  readonly pinnedModel: string | null;
  readonly providerPrefs?: ProviderRoutingPreferences;
  readonly requireStructured?: boolean;
  readonly declaredTools?: ReadonlySet<string>;
  readonly declaredToolSchemas?: DeclaredToolSchemasMap;
  readonly parallelToolCalls?: boolean;
}

function record(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

/** A hit is re-signed. Check the stored wire format and tool policy before acquiring its lease. */
export function parseCachedLlmReply(entry: CachedEdgeResponseEntry | null, options: CachedReplyOptions) {
  if (!entry || (options.pinnedModel && entry.modelServed !== options.pinnedModel) ||
      (options.requireStructured && !entry.structuredOutput)) return null;
  const model = getModelById(entry.modelServed);
  const route = model?.routes.find(item => item.provider === entry.upstreamProvider);
  if (!model || !route) return null;
  const prefs = options.providerPrefs;
  if ((prefs?.only && !prefs.only.includes(route.provider)) || prefs?.ignore?.includes(route.provider)) return null;

  try {
    const body: unknown = JSON.parse(entry.bodyText);
    const { protocol, declaredTools, declaredToolSchemas } = options;
    if (!record(body) || body.error || (body.model !== entry.modelServed &&
        !(protocol === 'delegate' && body.model === undefined))) return null;

    let calls = 0;
    if (protocol === 'chat' || protocol === 'delegate') {
      if ((protocol === 'chat' && body.object !== 'chat.completion') || !hasCompletionChoices(body.choices)) return null;
      const inspection = inspectOpenAiCompletionToolCalls(
        body as unknown as OpenAiChatCompletion, declaredTools ?? new Set(), declaredToolSchemas,
      );
      if (inspection.status !== 'no-tools' && inspection.status !== 'schema-valid') return null;
      calls = inspection.totalToolCalls;
    } else {
      const anthropic = protocol === 'messages';
      if (anthropic ? body.type !== 'message' || body.role !== 'assistant' : body.object !== 'response') return null;
      const items = anthropic ? body.content : body.output;
      if (!Array.isArray(items) || !items.length) return null;
      for (const item of items) {
        if (!record(item)) return null;
        if (item.type === (anthropic ? 'tool_use' : 'function_call')) {
          const args = anthropic ? JSON.stringify(item.input) : item.arguments;
          if (typeof item.name !== 'string' || !declaredTools?.has(item.name) ||
              typeof args !== 'string' || !validateParsedToolArguments(args, item.name, declaredToolSchemas)) return null;
          calls++;
        } else if (anthropic) {
          if (!(item.type === 'text' && typeof item.text === 'string') &&
              !(item.type === 'thinking' && typeof item.thinking === 'string')) return null;
        } else if (item.type === 'message') {
          if (item.role !== 'assistant' || !Array.isArray(item.content) || !item.content.length ||
              !item.content.every(part => record(part) && part.type === 'output_text' && typeof part.text === 'string')) return null;
        } else if (item.type !== 'reasoning' || !Array.isArray(item.summary)) return null;
      }
    }
    if (options.parallelToolCalls === false && calls > 1) return null;
    if ((entry.toolCallSafety ?? 'no-tools') !== (calls ? 'schema-valid' : 'no-tools')) return null;
    return { entry, body, model };
  } catch {
    return null;
  }
}

export async function readEdgeResponseCache(
  cacheUrl: string,
  nowMs: number,
  killedProviders?: ReadonlySet<string>,
  signal?: AbortSignal,
): Promise<CachedEdgeResponseEntry | null> {
  if (signal?.aborted) return null;
  let hit: CachedEdgeResponseEntry | null = null;
  const edgeCache = getEdgeCache();
  if (edgeCache) {
    try {
      const { response, rawResponseBody } = await fetchBoundedText(
        async url => (await edgeCache.match(new Request(url))) ?? new Response(null, { status: 404 }),
        cacheUrl, { signal }, {
          timeoutMs: EDGE_READ_TIMEOUT_MS,
          maxBytes: MAX_EDGE_ENTRY_BYTES,
          skipBody: response => response.status !== 200,
        },
      );
      if (response.status === 200) {
        const parsed = cachedMetadata.safeParse(JSON.parse(rawResponseBody));
        const data = parsed.success ? parsed.data : null;
        if (data && data.expiresAtMs > nowMs && data.cachedAtMs <= nowMs + 60_000 &&
            data.expiresAtMs > data.cachedAtMs &&
            data.expiresAtMs - data.cachedAtMs <= MAX_EDGE_CACHE_TTL_SECONDS * 1000) hit = data;
      }
    } catch {
      // A stalled, oversized or malformed entry is a miss.
    }
  }

  if (signal?.aborted) return null;
  const local = memoryFallbackCache.get(cacheUrl);
  if (local) {
    if (local.entry.expiresAtMs <= nowMs || (hit && hit.cachedAtMs > local.entry.cachedAtMs)) {
      removeMemoryEntry(cacheUrl);
    } else {
      // A failed refresh can leave an older response in the edge cache.
      memoryFallbackCache.delete(cacheUrl);
      memoryFallbackCache.set(cacheUrl, local);
      hit = local.entry;
    }
  }
  return hit && !killedProviders?.has(hit.upstreamProvider) ? hit : null;
}

export async function writeEdgeResponseCache(
  cacheUrl: string,
  entry: Omit<CachedEdgeResponseEntry, 'cachedAtMs' | 'expiresAtMs'>,
  ttlSeconds: number,
  nowMs: number,
): Promise<void> {
  if (!Number.isFinite(ttlSeconds) || entry.bodyText.length > MAX_EDGE_ENTRY_BYTES) return;
  const clampedTtl = Math.max(
    MIN_EDGE_CACHE_TTL_SECONDS,
    Math.min(MAX_EDGE_CACHE_TTL_SECONDS, Math.round(ttlSeconds)),
  );
  const parsed = cachedMetadata.safeParse({
    ...entry,
    cachedAtMs: nowMs,
    expiresAtMs: nowMs + clampedTtl * 1000,
  });
  if (!parsed.success) return;
  const fullEntry = parsed.data;

  const edgeCache = getEdgeCache();
  if (edgeCache) {
    const generation = Symbol();
    pendingEdgeWrites.set(cacheUrl, generation);
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const serialized = JSON.stringify(fullEntry);
      if (serialized.length > MAX_EDGE_ENTRY_BYTES ||
          (serialized.length > MAX_EDGE_ENTRY_BYTES / 3 &&
            new TextEncoder().encode(serialized).length > MAX_EDGE_ENTRY_BYTES)) return;
      const cacheResponse = new Response(serialized, {
        status: 200,
        headers: {
          'Content-Type': 'application/json; charset=utf-8',
          'Cache-Control': `public, max-age=${clampedTtl}`,
        },
      });
      await Promise.race([
        edgeCache.put(new Request(cacheUrl), cacheResponse),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error('Cache write timed out.')), EDGE_WRITE_TIMEOUT_MS);
        }),
      ]);
      if (pendingEdgeWrites.get(cacheUrl) === generation) removeMemoryEntry(cacheUrl);
      return;
    } catch {
      if (pendingEdgeWrites.get(cacheUrl) !== generation) return;
    } finally {
      clearTimeout(timer);
      if (pendingEdgeWrites.get(cacheUrl) === generation) pendingEdgeWrites.delete(cacheUrl);
    }
  } else {
    pendingEdgeWrites.delete(cacheUrl);
  }

  removeMemoryEntry(cacheUrl);
  if (entry.bodyText.length > FALLBACK_MEMORY_CACHE_MAX_CHARS) return;
  while (memoryFallbackCache.size >= FALLBACK_MEMORY_CACHE_MAX_ENTRIES ||
      memoryBodyChars + entry.bodyText.length > FALLBACK_MEMORY_CACHE_MAX_CHARS) {
    const oldest = memoryFallbackCache.keys().next().value;
    if (oldest === undefined) break;
    removeMemoryEntry(oldest);
  }
  memoryFallbackCache.set(cacheUrl, { entry: fullEntry });
  memoryBodyChars += entry.bodyText.length;
}
