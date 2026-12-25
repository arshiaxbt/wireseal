// SPDX-License-Identifier: Apache-2.0
import { WiresealProviderError, type WiresealLanguageModelConfig } from './language-model.js';
import {
  buildWiresealModelId,
  buildWiresealRequestHeaders,
  extractWiresealProviderMetadata,
  headersToRecord,
  mergeModifiers,
  mergeProviderRouting,
} from './metadata.js';
import type {
  EmbeddingModelV2,
  EmbeddingModelV2CallOptions,
  EmbeddingModelV2Embedding,
  EmbeddingModelV2Result,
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

function parseBatchEmbeddings(
  json: unknown,
  expectedCount: number,
): {
  readonly embeddings: EmbeddingModelV2Embedding[];
  readonly tokens: number | undefined;
} {
  if (!json || typeof json !== 'object' || Array.isArray(json)) {
    throw new WiresealProviderError({
      message: 'Wireseal embeddings response was not a JSON object.',
      statusCode: 502,
      responseBody: JSON.stringify(json ?? null),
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
    });
  }

  const indexed = record.data.map((entry, pos) => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      throw new WiresealProviderError({
        message: `Wireseal embedding item at position ${pos} is not an object.`,
        statusCode: 502,
        responseBody: JSON.stringify(json),
      });
    }
    const item = entry as { readonly index?: unknown; readonly embedding?: unknown };
    const idx =
      typeof item.index === 'number' && Number.isInteger(item.index) ? item.index : pos;
    if (
      !Array.isArray(item.embedding) ||
      !item.embedding.every((v) => typeof v === 'number' && Number.isFinite(v))
    ) {
      throw new WiresealProviderError({
        message: `Wireseal embedding item at index ${idx} does not contain a numeric vector.`,
        statusCode: 502,
        responseBody: JSON.stringify(json),
      });
    }
    return { idx, vector: item.embedding as number[] };
  });

  indexed.sort((a, b) => a.idx - b.idx);
  const embeddings = indexed.map((entry) => entry.vector);

  if (expectedCount > 0 && embeddings.length !== expectedCount) {
    throw new WiresealProviderError({
      message: `Wireseal embeddings response returned ${embeddings.length} vector(s) for ${expectedCount} input(s).`,
      statusCode: 502,
      responseBody: JSON.stringify(json),
    });
  }

  const tokens =
    typeof record.usage?.prompt_tokens === 'number' && Number.isFinite(record.usage.prompt_tokens)
      ? record.usage.prompt_tokens
      : typeof record.usage?.total_tokens === 'number' &&
          Number.isFinite(record.usage.total_tokens)
        ? record.usage.total_tokens
        : undefined;

  return { embeddings, tokens };
}

/**
 * Native Vercel AI SDK v2 `EmbeddingModelV2<string>` implementation for Wireseal AI Gateway
 * (`POST /v1/embeddings`) with automatic chunked batching and per-call Ed25519 receipt metadata.
 */
export class WiresealEmbeddingModel implements EmbeddingModelV2<string> {
  readonly specificationVersion = 'v2' as const;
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

  private async throwResponseError(response: Response): Promise<never> {
    const rawText = await response.text().catch(() => '');
    let message = `Wireseal API error (HTTP ${response.status})`;
    if (rawText) {
      try {
        const parsed = JSON.parse(rawText) as { error?: { message?: string }; message?: string };
        const extracted = parsed?.error?.message ?? parsed?.message;
        if (typeof extracted === 'string' && extracted.trim()) {
          message = extracted.trim();
        }
      } catch {
        message = rawText.slice(0, 300);
      }
    }
    throw new WiresealProviderError({
      message,
      statusCode: response.status,
      responseBody: rawText,
    });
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

  async doEmbed(options: EmbeddingModelV2CallOptions<string>): Promise<EmbeddingModelV2Result> {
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
    const allEmbeddings: EmbeddingModelV2Embedding[] = [];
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
        await this.throwResponseError(response);
      }

      lastMeta = extractWiresealProviderMetadata(response.headers);
      if (lastMeta.receiptId) {
        batchReceiptIds.push(lastMeta.receiptId);
      }
      lastHeaders = headersToRecord(response.headers);
      lastBody = await response.json();

      const parsed = parseBatchEmbeddings(lastBody, batch.length);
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
    };
  }
}
