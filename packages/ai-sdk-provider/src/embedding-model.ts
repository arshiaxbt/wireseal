// SPDX-License-Identifier: Apache-2.0
import { readProviderJson, throwResponseError, WiresealProviderError, type WiresealLanguageModelConfig } from './language-model.js';
import {
  buildWiresealModelId,
  buildWiresealRequestHeaders,
  extractWiresealProviderMetadata,
  headersToRecord,
  mergeModifiers,
  mergeProviderRouting,
} from './metadata.js';
import type {
  EmbeddingModelV3,
  EmbeddingModelV3CallOptions,
  EmbeddingModelV3Embedding,
  EmbeddingModelV3Result,
  WiresealEmbeddingModelSettings,
  WiresealModelModifiers,
  WiresealProviderMetadata,
  WiresealProviderRouting,
} from './types.js';

const DEFAULT_MAX_EMBEDDINGS_PER_CALL = 96;

interface WiresealEmbeddingCallOverrides {
  readonly modifiers?: WiresealModelModifiers;
  readonly provider?: WiresealProviderRouting;
  readonly sessionId?: string;
  readonly dimensions?: number;
  readonly encodingFormat?: string;
  readonly taskType?: string;
}

function extractEmbeddingCallOverrides(
  providerOptions?: Record<string, Record<string, unknown>>,
): WiresealEmbeddingCallOverrides | undefined {
  const ws = providerOptions?.wireseal;
  if (!ws || typeof ws !== 'object') return undefined;
  return {
    modifiers:
      ws.modifiers && typeof ws.modifiers === 'object'
        ? (ws.modifiers as WiresealModelModifiers)
        : undefined,
    provider:
      ws.provider && typeof ws.provider === 'object'
        ? (ws.provider as WiresealProviderRouting)
        : undefined,
    sessionId: typeof ws.sessionId === 'string' ? ws.sessionId : undefined,
    dimensions:
      typeof ws.dimensions === 'number' && Number.isFinite(ws.dimensions) && ws.dimensions > 0
        ? Math.floor(ws.dimensions)
        : undefined,
    encodingFormat:
      typeof ws.encodingFormat === 'string' && ws.encodingFormat.trim()
        ? ws.encodingFormat.trim()
        : typeof ws.encoding_format === 'string' && ws.encoding_format.trim()
          ? ws.encoding_format.trim()
          : undefined,
    taskType:
      typeof ws.taskType === 'string' && ws.taskType.trim()
        ? ws.taskType.trim()
        : typeof ws.task_type === 'string' && ws.task_type.trim()
          ? ws.task_type.trim()
          : undefined,
  };
}

interface EmbeddingErrorContext {
  readonly url: string;
  readonly requestBodyValues: unknown;
  readonly responseHeaders: Record<string, string>;
}

function decodeBase64ToBytes(rawBase64: string): Uint8Array | null {
  const trimmed = rawBase64.trim();
  if (!trimmed || !/^[A-Za-z0-9+/=\-_]+$/.test(trimmed)) return null;
  const normalized = trimmed.replace(/-/g, '+').replace(/_/g, '/');
  if (normalized.length % 4 === 1) return null;
  const unpadded = normalized.replace(/=+$/, '');
  const padded = unpadded + '='.repeat((4 - (unpadded.length % 4)) % 4);
  try {
    if (typeof atob === 'function') {
      const binary = atob(padded);
      const out = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) {
        out[i] = binary.charCodeAt(i);
      }
      return out;
    }
    const bufCtor = (globalThis as { Buffer?: { from(s: string, enc: string): Uint8Array } }).Buffer;
    if (bufCtor) {
      return new Uint8Array(bufCtor.from(padded, 'base64'));
    }
    return null;
  } catch {
    return null;
  }
}

function decodeBase64Float32Vector(
  rawBase64: string,
  idx: number,
  fullJson: unknown,
  context: EmbeddingErrorContext,
): number[] {
  const bytes = decodeBase64ToBytes(rawBase64);
  if (!bytes || bytes.byteLength === 0 || bytes.byteLength % 4 !== 0) {
    throw new WiresealProviderError({
      message: `Wireseal embedding item at index ${idx} does not contain a valid base64 float32 vector.`,
      statusCode: 502,
      responseBody: JSON.stringify(fullJson),
      ...context,
    });
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const dims = bytes.byteLength / 4;
  const vector = Array.from<number>({ length: dims });
  for (let i = 0; i < dims; i++) {
    const val = view.getFloat32(i * 4, true);
    if (!Number.isFinite(val)) {
      throw new WiresealProviderError({
        message: `Wireseal embedding item at index ${idx} decoded a non-finite float32 value.`,
        statusCode: 502,
        responseBody: JSON.stringify(fullJson),
        ...context,
      });
    }
    vector[i] = val;
  }
  return vector;
}

function parseBatchEmbeddings(
  json: unknown,
  expectedCount: number,
  context: EmbeddingErrorContext,
): {
  readonly embeddings: EmbeddingModelV3Embedding[];
  readonly tokens: number | undefined;
} {
  if (!json || typeof json !== 'object' || Array.isArray(json)) {
    throw new WiresealProviderError({
      message: 'Wireseal embeddings response was not a JSON object.',
      statusCode: 502,
      responseBody: JSON.stringify(json ?? null),
      ...context,
    });
  }

  const record = json as {
    readonly data?: unknown;
    readonly usage?: {
      readonly prompt_tokens?: unknown;
      readonly total_tokens?: unknown;
    };
  };

  if (!Array.isArray(record.data)) {
    throw new WiresealProviderError({
      message: 'Wireseal embeddings response is missing a valid "data" array.',
      statusCode: 502,
      responseBody: JSON.stringify(json),
      ...context,
    });
  }

  if (record.data.length !== expectedCount) {
    throw new WiresealProviderError({
      message: `Wireseal embeddings response returned ${record.data.length} vector(s) for ${expectedCount} input(s).`,
      statusCode: 502,
      responseBody: JSON.stringify(json),
      ...context,
    });
  }

  const indexed = record.data.some((entry) => entry != null && Object.hasOwn(entry, 'index'));
  const embeddings = Array.from<EmbeddingModelV3Embedding | undefined>({ length: expectedCount });
  for (const [pos, entry] of record.data.entries()) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      throw new WiresealProviderError({
        message: `Wireseal embedding item at position ${pos} is not an object.`,
        statusCode: 502,
        responseBody: JSON.stringify(json),
        ...context,
      });
    }
    const item = entry as { readonly index?: unknown; readonly embedding?: unknown };
    const idx = indexed ? item.index : pos;
    if (
      typeof idx !== 'number' ||
      !Number.isInteger(idx) ||
      idx < 0 ||
      idx >= expectedCount ||
      embeddings[idx] !== undefined
    ) {
      throw new WiresealProviderError({
        message: `Invalid or duplicate embedding index at position ${pos}. Supply each index from 0 to ${expectedCount - 1} once, or omit all indexes.`,
        statusCode: 502,
        responseBody: JSON.stringify(json),
        ...context,
      });
    }
    if (typeof item.embedding === 'string') {
      embeddings[idx] = decodeBase64Float32Vector(item.embedding, idx, json, context);
      continue;
    }
    if (
      !Array.isArray(item.embedding) ||
      !item.embedding.every((v) => typeof v === 'number' && Number.isFinite(v))
    ) {
      throw new WiresealProviderError({
        message: `Wireseal embedding item at index ${idx} does not contain a numeric vector.`,
        statusCode: 502,
        responseBody: JSON.stringify(json),
        ...context,
      });
    }
    embeddings[idx] = item.embedding as number[];
  }

  const tokens =
    typeof record.usage?.prompt_tokens === 'number' && Number.isFinite(record.usage.prompt_tokens)
      ? record.usage.prompt_tokens
      : typeof record.usage?.total_tokens === 'number' &&
          Number.isFinite(record.usage.total_tokens)
        ? record.usage.total_tokens
        : undefined;

  return { embeddings: embeddings as EmbeddingModelV3Embedding[], tokens };
}

/**
 * Native Vercel AI SDK v6 (`EmbeddingModelV3`) implementation for Wireseal AI Gateway
 * (`POST /v1/embeddings`) with automatic chunked batching and per-call Ed25519 receipt metadata.
 */
export class WiresealEmbeddingModel implements EmbeddingModelV3 {
  readonly specificationVersion = 'v3' as const;
  readonly provider: string;
  readonly modelId: string;
  readonly maxEmbeddingsPerCall: number;
  readonly supportsParallelCalls: boolean;

  private readonly settings: WiresealEmbeddingModelSettings;
  private readonly config: WiresealLanguageModelConfig;

  constructor(
    modelId: string,
    settings: WiresealEmbeddingModelSettings,
    config: WiresealLanguageModelConfig,
  ) {
    this.modelId = modelId;
    this.provider = config.providerName;
    this.settings = settings;
    this.config = config;
    const configuredMax = settings.maxEmbeddingsPerCall;
    this.maxEmbeddingsPerCall =
      typeof configuredMax === 'number' && Number.isInteger(configuredMax) && configuredMax > 0
        ? configuredMax
        : DEFAULT_MAX_EMBEDDINGS_PER_CALL;
    this.supportsParallelCalls = settings.supportsParallelCalls ?? true;
  }

  private buildRequestHeaders(
    effectiveModifiers: WiresealModelModifiers | undefined,
    effectiveRouting: WiresealProviderRouting | undefined,
    effectiveSessionId: string | undefined,
    callHeaders?: Record<string, string | undefined>,
  ): Headers {
    const headers = new Headers();
    headers.set('Content-Type', 'application/json');
    headers.set('Accept', 'application/json');

    const apiKey = this.config.getApiKey()?.trim();
    if (apiKey) {
      headers.set('Authorization', `Bearer ${apiKey}`);
    }

    const wiresealHeaders = buildWiresealRequestHeaders({
      modifiers: effectiveModifiers,
      providerRouting: effectiveRouting,
      sessionId: effectiveSessionId,
    });
    for (const [k, v] of Object.entries(wiresealHeaders)) {
      headers.set(k, v);
    }

    for (const source of [this.config.defaultHeaders, this.settings.headers, callHeaders]) {
      if (!source) continue;
      for (const [k, v] of Object.entries(source)) {
        if (v !== undefined) {
          headers.set(k, v);
        }
      }
    }
    return headers;
  }

  async doEmbed(options: EmbeddingModelV3CallOptions): Promise<EmbeddingModelV3Result> {
    if (options.values.length === 0) {
      return {
        embeddings: [],
        usage: { tokens: 0 },
        providerMetadata: {
          wireseal: extractWiresealProviderMetadata(new Headers()),
        },
        response: {
          headers: {},
          body: { object: 'list', data: [] },
        },
        warnings: [],
      };
    }

    const callOverrides = extractEmbeddingCallOverrides(options.providerOptions);
    const effectiveModifiers = mergeModifiers(
      this.config.defaultModifiers,
      this.settings.modifiers,
      callOverrides?.modifiers,
    );
    const effectiveRouting = mergeProviderRouting(
      this.config.defaultProviderRouting,
      this.settings.provider,
      callOverrides?.provider,
    );
    const effectiveSessionId =
      callOverrides?.sessionId ?? this.settings.sessionId ?? this.config.defaultSessionId;
    const effectiveModelId = buildWiresealModelId(this.modelId, effectiveModifiers);
    const dimensions = callOverrides?.dimensions ?? this.settings.dimensions;
    const encodingFormat = callOverrides?.encodingFormat ?? this.settings.encodingFormat;
    const taskType = callOverrides?.taskType ?? this.settings.taskType;

    const url = `${this.config.baseURL}/embeddings`;
    const allEmbeddings: EmbeddingModelV3Embedding[] = [];
    let totalTokens = 0;
    let hasUsage = false;
    let lastMeta: WiresealProviderMetadata = extractWiresealProviderMetadata(new Headers());
    let lastHeaders: Record<string, string> = {};
    let lastBody: unknown;
    const batchReceiptIds: string[] = [];

    for (let offset = 0; offset < options.values.length; offset += this.maxEmbeddingsPerCall) {
      const batch = options.values.slice(offset, offset + this.maxEmbeddingsPerCall);
      const body: Record<string, unknown> = {
        model: effectiveModelId,
        input: batch,
      };
      if (dimensions !== undefined) body.dimensions = dimensions;
      if (encodingFormat !== undefined) body.encoding_format = encodingFormat;
      if (taskType !== undefined) body.task_type = taskType;
      if (effectiveRouting) body.provider = effectiveRouting;

      const headers = this.buildRequestHeaders(
        effectiveModifiers,
        effectiveRouting,
        effectiveSessionId,
        options.headers,
      );

      const response = await this.config.fetchImpl(url, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
        ...(options.abortSignal ? { signal: options.abortSignal } : {}),
      });

      if (!response.ok) {
        await throwResponseError(response, url, body);
      }

      lastMeta = extractWiresealProviderMetadata(response.headers);
      if (lastMeta.receiptId) {
        batchReceiptIds.push(lastMeta.receiptId);
      }
      lastHeaders = headersToRecord(response.headers);
      lastBody = await readProviderJson(response);

      const parsed = parseBatchEmbeddings(lastBody, batch.length, {
        url,
        requestBodyValues: body,
        responseHeaders: lastHeaders,
      });
      const width = allEmbeddings[0]?.length ?? parsed.embeddings[0]?.length;
      if (!width || parsed.embeddings.some(vector => vector.length !== width)) {
        throw new WiresealProviderError({
          message: 'Wireseal embeddings must be nonempty vectors of consistent dimensions across batches.',
          url,
          requestBodyValues: body,
          responseHeaders: lastHeaders,
          statusCode: 502,
          responseBody: '',
        });
      }
      allEmbeddings.push(...parsed.embeddings);
      if (parsed.tokens !== undefined) {
        totalTokens += parsed.tokens;
        hasUsage = true;
      }
    }

    const wiresealMeta: WiresealProviderMetadata =
      batchReceiptIds.length > 1
        ? { ...lastMeta, batchReceiptIds }
        : lastMeta;

    return {
      embeddings: allEmbeddings,
      ...(hasUsage ? { usage: { tokens: totalTokens } } : {}),
      providerMetadata: {
        wireseal: wiresealMeta,
      },
      response: {
        headers: lastHeaders,
        body: lastBody,
      },
      warnings: [],
    };
  }
}
