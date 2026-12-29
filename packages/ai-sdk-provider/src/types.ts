// SPDX-License-Identifier: Apache-2.0
import type { ModelsListParams, ModelsListResponse } from './gateway.js';

/**
 * JSON-compatible primitive / structural types matching `@ai-sdk/provider` v3 (`JSONValue` / `JSONObject`).
 */
export type JSONValue =
  | null
  | string
  | number
  | boolean
  | JSONObject
  | JSONArray;

export type JSONObject = { [key: string]: JSONValue | undefined };
export type JSONArray = JSONValue[];

/**
 * Composable Wireseal V5.0 routing & privacy modifiers.
 */
export interface WiresealModelModifiers {
  readonly zdr?: boolean;
  readonly fast?: boolean;
  readonly fallback?: boolean;
  readonly neverStop?: boolean;
  readonly redact?: boolean;
  readonly compact?: boolean;
  readonly online?: boolean;
  readonly cache?: boolean;
}

export type WiresealProviderSort = 'latency' | 'throughput' | 'zdr';

export interface WiresealProviderRouting {
  readonly order?: readonly string[];
  readonly ignore?: readonly string[];
  readonly only?: readonly string[];
  readonly sort?: WiresealProviderSort;
  readonly allow_fallbacks?: boolean;
}

/**
 * Structured web search citation decoded from `X-Wireseal-Web-Citations`.
 */
export interface WiresealWebCitation {
  readonly title: string;
  readonly url: string;
  readonly snippet: string;
  readonly source: string;
  readonly [key: string]: JSONValue;
}

/**
 * Typed per-call Wireseal cryptographic & routing metadata exposed on
 * `result.providerMetadata.wireseal` (in `doGenerate` / `doEmbed`) and on the terminal `finish`
 * chunk's `providerMetadata.wireseal` (in `doStream`).
 */
export interface WiresealProviderMetadata {
  readonly receiptId: string | null;
  readonly modelServed: string | null;
  readonly upstreamModelReturned: string | null;
  readonly servedProvider: string | null;
  readonly redactedCount: number;
  readonly cacheStatus: string | null;
  readonly zdrEnforced: boolean;
  readonly failoverCount: number;
  readonly signature: string | null;
  readonly neverStopActive: boolean;
  readonly cacheReadTokens: number | null;
  readonly compactedChars: number;
  readonly webSearchActive: boolean;
  readonly webSources: number;
  readonly webCitations: WiresealWebCitation[];
  readonly toolSafety: string | null;
  readonly silentSwap: boolean;
  readonly receiptPersistence: string | null;
  readonly receiptPersisted: boolean | null;
  readonly compatFallback: string | null;
  readonly [key: string]: JSONValue | undefined;
}

export type SharedV3Headers = Record<string, string>;
export type SharedV3ProviderMetadata = Record<string, JSONObject>;
export type SharedV3ProviderOptions = Record<string, JSONObject>;

export type SharedV3Warning =
  | { readonly type: 'unsupported'; readonly feature: string; readonly details?: string }
  | { readonly type: 'compatibility'; readonly feature: string; readonly details?: string }
  | { readonly type: 'other'; readonly message: string };

export type WiresealSharedProviderMetadata = SharedV3ProviderMetadata & {
  readonly wireseal: WiresealProviderMetadata;
};

// ---------------------------------------------------------------------------
// Structural Vercel AI SDK v6 / @ai-sdk/provider v3 (LanguageModelV3 / ProviderV3) types
// ---------------------------------------------------------------------------

export type LanguageModelV3FinishReasonUnified =
  | 'stop'
  | 'length'
  | 'content-filter'
  | 'tool-calls'
  | 'error'
  | 'other';

export interface LanguageModelV3FinishReason {
  readonly unified: LanguageModelV3FinishReasonUnified;
  readonly raw: string | undefined;
}

export interface LanguageModelV3Usage {
  readonly inputTokens: {
    readonly total: number | undefined;
    readonly noCache: number | undefined;
    readonly cacheRead: number | undefined;
    readonly cacheWrite: number | undefined;
  };
  readonly outputTokens: {
    readonly total: number | undefined;
    readonly text: number | undefined;
    readonly reasoning: number | undefined;
  };
  readonly raw?: JSONObject;
}

export type LanguageModelV3DataContent = Uint8Array | string | URL;

export interface LanguageModelV3TextPart {
  readonly type: 'text';
  readonly text: string;
  readonly providerOptions?: SharedV3ProviderOptions;
}

export interface LanguageModelV3FilePart {
  readonly type: 'file';
  readonly filename?: string;
  readonly data: LanguageModelV3DataContent;
  readonly originalUrl?: string;
  readonly mediaType: string;
  readonly providerOptions?: SharedV3ProviderOptions;
}

export interface LanguageModelV3ReasoningPart {
  readonly type: 'reasoning';
  readonly text: string;
  readonly providerOptions?: SharedV3ProviderOptions;
}

export interface LanguageModelV3ToolCallPart {
  readonly type: 'tool-call';
  readonly toolCallId: string;
  readonly toolName: string;
  readonly input: unknown;
  readonly providerExecuted?: boolean;
  readonly providerOptions?: SharedV3ProviderOptions;
}

export interface LanguageModelV3ToolApprovalResponsePart {
  readonly type: 'tool-approval-response';
  readonly approvalId: string;
  readonly approved: boolean;
  readonly reason?: string;
  readonly providerOptions?: SharedV3ProviderOptions;
}

export type LanguageModelV3ToolResultOutput =
  | { readonly type: 'text'; readonly value: string; readonly providerOptions?: SharedV3ProviderOptions }
  | { readonly type: 'json'; readonly value: JSONValue; readonly providerOptions?: SharedV3ProviderOptions }
  | { readonly type: 'execution-denied'; readonly reason?: string; readonly providerOptions?: SharedV3ProviderOptions }
  | { readonly type: 'error-text'; readonly value: string; readonly providerOptions?: SharedV3ProviderOptions }
  | { readonly type: 'error-json'; readonly value: JSONValue; readonly providerOptions?: SharedV3ProviderOptions }
  | {
      readonly type: 'content';
      readonly value: ReadonlyArray<
        | { readonly type: 'text'; readonly text: string; readonly providerOptions?: SharedV3ProviderOptions }
        | { readonly type: 'media'; readonly data: string; readonly mediaType: string }
        | {
            readonly type: 'file-data';
            readonly data: string;
            readonly mediaType: string;
            readonly filename?: string;
            readonly providerOptions?: SharedV3ProviderOptions;
          }
        | {
            readonly type: 'file-url';
            readonly url: string;
            readonly mediaType?: string;
            readonly providerOptions?: SharedV3ProviderOptions;
          }
        | {
            readonly type: 'file-id';
            readonly fileId: string | Record<string, string>;
            readonly providerOptions?: SharedV3ProviderOptions;
          }
        | {
            readonly type: 'image-data';
            readonly data: string;
            readonly mediaType: string;
            readonly providerOptions?: SharedV3ProviderOptions;
          }
        | {
            readonly type: 'image-url';
            readonly url: string;
            readonly providerOptions?: SharedV3ProviderOptions;
          }
        | {
            readonly type: 'image-file-id';
            readonly fileId: string | Record<string, string>;
            readonly providerOptions?: SharedV3ProviderOptions;
          }
        | { readonly type: 'custom'; readonly providerOptions?: SharedV3ProviderOptions }
      >;
    };

export interface LanguageModelV3ToolResultPart {
  readonly type: 'tool-result';
  readonly toolCallId: string;
  readonly toolName: string;
  readonly output: LanguageModelV3ToolResultOutput;
  readonly providerOptions?: SharedV3ProviderOptions;
}

export type LanguageModelV3Message =
  | {
      readonly role: 'system';
      readonly content: string;
      readonly providerOptions?: SharedV3ProviderOptions;
    }
  | {
      readonly role: 'user';
      readonly content: ReadonlyArray<LanguageModelV3TextPart | LanguageModelV3FilePart>;
      readonly providerOptions?: SharedV3ProviderOptions;
    }
  | {
      readonly role: 'assistant';
      readonly content: ReadonlyArray<
        | LanguageModelV3TextPart
        | LanguageModelV3FilePart
        | LanguageModelV3ReasoningPart
        | LanguageModelV3ToolCallPart
        | LanguageModelV3ToolResultPart
      >;
      readonly providerOptions?: SharedV3ProviderOptions;
    }
  | {
      readonly role: 'tool';
      readonly content: ReadonlyArray<
        LanguageModelV3ToolResultPart | LanguageModelV3ToolApprovalResponsePart
      >;
      readonly providerOptions?: SharedV3ProviderOptions;
    };

export type LanguageModelV3Prompt = ReadonlyArray<LanguageModelV3Message>;

export interface LanguageModelV3FunctionTool {
  readonly type: 'function';
  readonly name: string;
  readonly description?: string;
  readonly inputSchema: Record<string, unknown>;
  readonly inputExamples?: ReadonlyArray<{ readonly input: JSONObject }>;
  readonly strict?: boolean;
  readonly providerOptions?: SharedV3ProviderOptions;
}

export interface LanguageModelV3ProviderTool {
  readonly type: 'provider';
  readonly id: `${string}.${string}`;
  readonly name: string;
  readonly args: Record<string, unknown>;
}

export type LanguageModelV3Tool =
  | LanguageModelV3FunctionTool
  | LanguageModelV3ProviderTool;

export type LanguageModelV3ToolChoice =
  | { readonly type: 'auto' }
  | { readonly type: 'none' }
  | { readonly type: 'required' }
  | { readonly type: 'tool'; readonly toolName: string };

export type LanguageModelV3ResponseFormat =
  | { readonly type: 'text' }
  | {
      readonly type: 'json';
      readonly schema?: Record<string, unknown>;
      readonly name?: string;
      readonly description?: string;
    };

export interface LanguageModelV3CallOptions {
  readonly prompt: LanguageModelV3Prompt;
  readonly maxOutputTokens?: number;
  readonly temperature?: number;
  readonly stopSequences?: readonly string[];
  readonly topP?: number;
  readonly topK?: number;
  readonly presencePenalty?: number;
  readonly frequencyPenalty?: number;
  readonly responseFormat?: LanguageModelV3ResponseFormat;
  readonly seed?: number;
  readonly tools?: ReadonlyArray<LanguageModelV3Tool>;
  readonly toolChoice?: LanguageModelV3ToolChoice;
  readonly includeRawChunks?: boolean;
  readonly abortSignal?: AbortSignal;
  readonly headers?: Record<string, string | undefined>;
  readonly providerOptions?: WiresealCallProviderOptions;
}

export type LanguageModelV3Content =
  | {
      readonly type: 'text';
      readonly text: string;
      readonly providerMetadata?: SharedV3ProviderMetadata;
    }
  | {
      readonly type: 'reasoning';
      readonly text: string;
      readonly providerMetadata?: SharedV3ProviderMetadata;
    }
  | {
      readonly type: 'tool-call';
      readonly toolCallId: string;
      readonly toolName: string;
      readonly input: string;
      readonly providerExecuted?: boolean;
      readonly dynamic?: boolean;
      readonly providerMetadata?: SharedV3ProviderMetadata;
    };

export interface LanguageModelV3ResponseMetadata {
  readonly id?: string;
  readonly timestamp?: Date;
  readonly modelId?: string;
}

export interface LanguageModelV3GenerateResult {
  readonly content: LanguageModelV3Content[];
  readonly finishReason: LanguageModelV3FinishReason;
  readonly usage: LanguageModelV3Usage;
  readonly providerMetadata: WiresealSharedProviderMetadata;
  readonly request?: { readonly body?: unknown };
  readonly response?: LanguageModelV3ResponseMetadata & {
    readonly headers?: SharedV3Headers;
    readonly body?: unknown;
  };
  readonly warnings: SharedV3Warning[];
}

export type LanguageModelV3StreamPart =
  | { readonly type: 'stream-start'; readonly warnings: SharedV3Warning[] }
  | ({ readonly type: 'response-metadata' } & LanguageModelV3ResponseMetadata)
  | {
      readonly type: 'text-start';
      readonly id: string;
      readonly providerMetadata?: SharedV3ProviderMetadata;
    }
  | {
      readonly type: 'text-delta';
      readonly id: string;
      readonly delta: string;
      readonly providerMetadata?: SharedV3ProviderMetadata;
    }
  | {
      readonly type: 'text-end';
      readonly id: string;
      readonly providerMetadata?: SharedV3ProviderMetadata;
    }
  | {
      readonly type: 'reasoning-start';
      readonly id: string;
      readonly providerMetadata?: SharedV3ProviderMetadata;
    }
  | {
      readonly type: 'reasoning-delta';
      readonly id: string;
      readonly delta: string;
      readonly providerMetadata?: SharedV3ProviderMetadata;
    }
  | {
      readonly type: 'reasoning-end';
      readonly id: string;
      readonly providerMetadata?: SharedV3ProviderMetadata;
    }
  | {
      readonly type: 'tool-input-start';
      readonly id: string;
      readonly toolName: string;
      readonly inputEncoding?: 'json' | 'text';
      readonly providerMetadata?: SharedV3ProviderMetadata;
      readonly providerExecuted?: boolean;
      readonly dynamic?: boolean;
      readonly title?: string;
    }
  | {
      readonly type: 'tool-input-delta';
      readonly id: string;
      readonly delta: string;
      readonly providerMetadata?: SharedV3ProviderMetadata;
    }
  | {
      readonly type: 'tool-input-end';
      readonly id: string;
      readonly providerMetadata?: SharedV3ProviderMetadata;
    }
  | {
      readonly type: 'tool-call';
      readonly toolCallId: string;
      readonly toolName: string;
      readonly input: string;
      readonly providerExecuted?: boolean;
      readonly dynamic?: boolean;
      readonly providerMetadata?: SharedV3ProviderMetadata;
    }
  | {
      readonly type: 'finish';
      readonly usage: LanguageModelV3Usage;
      readonly finishReason: LanguageModelV3FinishReason;
      readonly providerMetadata: WiresealSharedProviderMetadata;
    }
  | { readonly type: 'raw'; readonly rawValue: unknown }
  | { readonly type: 'error'; readonly error: unknown };

export interface LanguageModelV3StreamResult {
  readonly stream: ReadableStream<LanguageModelV3StreamPart>;
  readonly request?: { readonly body?: unknown };
  readonly response?: { readonly headers?: SharedV3Headers };
}

export interface LanguageModelV3 {
  readonly specificationVersion: 'v3';
  readonly provider: string;
  readonly modelId: string;
  readonly supportedUrls: Record<string, RegExp[]> | PromiseLike<Record<string, RegExp[]>>;
  doGenerate(options: LanguageModelV3CallOptions): Promise<LanguageModelV3GenerateResult>;
  doStream(options: LanguageModelV3CallOptions): Promise<LanguageModelV3StreamResult>;
}

/** Typed routing overrides under providerOptions.wireseal, alongside other AI providers. */
export type WiresealCallProviderOptions = Record<string, Record<string, unknown>> & {
  readonly wireseal?: Pick<WiresealModelSettings, 'modifiers' | 'provider' | 'sessionId'> &
    Record<string, unknown>;
};

export interface WiresealModelSettings {
  readonly modifiers?: WiresealModelModifiers;
  readonly provider?: WiresealProviderRouting;
  readonly sessionId?: string;
  readonly headers?: Record<string, string>;
}

// ---------------------------------------------------------------------------
// Structural Vercel AI SDK v6 / @ai-sdk/provider v3 EmbeddingModelV3 types
// ---------------------------------------------------------------------------

export type EmbeddingModelV3Embedding = number[];

export interface EmbeddingModelV3CallOptions {
  readonly values: Array<string>;
  readonly abortSignal?: AbortSignal;
  readonly headers?: Record<string, string | undefined>;
  readonly providerOptions?: WiresealCallProviderOptions;
}

export interface EmbeddingModelV3Result {
  readonly embeddings: Array<EmbeddingModelV3Embedding>;
  readonly usage?: {
    readonly tokens: number;
  };
  readonly providerMetadata: WiresealSharedProviderMetadata;
  readonly response?: {
    readonly headers?: SharedV3Headers;
    readonly body?: unknown;
  };
  readonly warnings: Array<SharedV3Warning>;
}

export interface EmbeddingModelV3 {
  readonly specificationVersion: 'v3';
  readonly provider: string;
  readonly modelId: string;
  readonly maxEmbeddingsPerCall: PromiseLike<number | undefined> | number | undefined;
  readonly supportsParallelCalls: PromiseLike<boolean> | boolean;
  doEmbed(options: EmbeddingModelV3CallOptions): Promise<EmbeddingModelV3Result>;
}

export interface WiresealEmbeddingModelSettings extends WiresealModelSettings {
  readonly maxEmbeddingsPerCall?: number;
  readonly supportsParallelCalls?: boolean;
  readonly dimensions?: number;
  readonly encodingFormat?: 'float' | 'base64' | string;
  readonly taskType?: string;
}

// ---------------------------------------------------------------------------
// Structural Vercel AI SDK v6 / @ai-sdk/provider v3 ImageModelV3 types
// ---------------------------------------------------------------------------

export interface ImageModelV3Usage {
  readonly inputTokens: number | undefined;
  readonly outputTokens: number | undefined;
  readonly totalTokens: number | undefined;
}

export type ImageModelV3File =
  | {
      readonly type: 'file';
      readonly mediaType: string;
      readonly data: string | Uint8Array;
      readonly providerOptions?: SharedV3ProviderMetadata;
    }
  | {
      readonly type: 'url';
      readonly url: string;
      readonly providerOptions?: SharedV3ProviderMetadata;
    };

export interface ImageModelV3CallOptions {
  readonly prompt: string | undefined;
  readonly n: number;
  readonly size: `${number}x${number}` | undefined;
  readonly aspectRatio: `${number}:${number}` | undefined;
  readonly seed: number | undefined;
  readonly files?: ImageModelV3File[] | undefined;
  readonly mask?: ImageModelV3File | undefined;
  readonly providerOptions: WiresealCallProviderOptions;
  readonly abortSignal?: AbortSignal;
  readonly headers?: Record<string, string | undefined>;
}

export interface WiresealImageProviderMetadata extends WiresealProviderMetadata {
  readonly images: JSONArray;
}

export type ImageModelV3ProviderMetadata = Record<
  string,
  {
    readonly images: JSONArray;
  } & JSONObject
>;

export type WiresealImageSharedProviderMetadata = ImageModelV3ProviderMetadata & {
  readonly wireseal: WiresealImageProviderMetadata;
};

export interface ImageModelV3GenerateResult {
  readonly images: Array<string> | Array<Uint8Array>;
  readonly isRetryable?: boolean;
  readonly warnings: Array<SharedV3Warning>;
  readonly providerMetadata: WiresealImageSharedProviderMetadata;
  readonly response: {
    readonly timestamp: Date;
    readonly modelId: string;
    readonly headers: Record<string, string> | undefined;
  };
  readonly usage?: ImageModelV3Usage;
}

export interface ImageModelV3 {
  readonly specificationVersion: 'v3';
  readonly provider: string;
  readonly modelId: string;
  readonly maxImagesPerCall:
    | number
    | undefined
    | ((options: { readonly modelId: string }) => PromiseLike<number | undefined> | number | undefined);
  doGenerate(options: ImageModelV3CallOptions): Promise<ImageModelV3GenerateResult>;
}

export interface WiresealImageModelSettings extends WiresealModelSettings {
  readonly maxImagesPerCall?: number;
  readonly size?: `${number}x${number}` | string;
  readonly quality?: string;
  readonly steps?: number;
  readonly responseFormat?: 'b64_json' | 'url' | string;
}

export interface WiresealProviderOptions {
  readonly apiKey?: string;
  readonly baseURL?: string;
  /** Convenience alias for `baseURL`. */
  readonly baseUrl?: string;
  readonly defaultModifiers?: WiresealModelModifiers;
  readonly defaultProviderRouting?: WiresealProviderRouting;
  readonly sessionId?: string;
  readonly headers?: Record<string, string>;
  readonly fetch?: typeof globalThis.fetch;
  readonly name?: string;
}

export interface ProviderV3 {
  readonly specificationVersion: 'v3';
  languageModel(modelId: string, settings?: WiresealModelSettings): LanguageModelV3;
  embeddingModel(modelId: string, settings?: WiresealEmbeddingModelSettings): EmbeddingModelV3;
  /** @deprecated Use `embeddingModel` instead (retained for backward compatibility). */
  textEmbeddingModel(modelId: string, settings?: WiresealEmbeddingModelSettings): EmbeddingModelV3;
  imageModel(modelId: string, settings?: WiresealImageModelSettings): ImageModelV3;
  chat(modelId: string, settings?: WiresealModelSettings): LanguageModelV3;
}

export interface WiresealProvider extends ProviderV3 {
  readonly models: { list(params?: ModelsListParams): Promise<ModelsListResponse> };
  (modelId: string, settings?: WiresealModelSettings): LanguageModelV3;
}
