// SPDX-License-Identifier: Apache-2.0
import type { ModelsListParams, ModelsListResponse } from './gateway.js';

/**
 * JSON-compatible primitive / structural types matching `@ai-sdk/provider` v2 (`JSONValue` / `JSONObject`).
 */
export type JSONValue =
  | null
  | string
  | number
  | boolean
  | JSONObject
  | JSONArray;

export type JSONObject = { [key: string]: JSONValue };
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
  readonly [key: string]: JSONValue;
}

export type SharedV2ProviderMetadata = Record<string, Record<string, JSONValue>>;

export type WiresealSharedProviderMetadata = SharedV2ProviderMetadata & {
  readonly wireseal: WiresealProviderMetadata;
};

// ---------------------------------------------------------------------------
// Structural Vercel AI SDK v2 (LanguageModelV2 / ProviderV2) types
// ---------------------------------------------------------------------------

export type LanguageModelV2FinishReason =
  | 'stop'
  | 'length'
  | 'content-filter'
  | 'tool-calls'
  | 'error'
  | 'other'
  | 'unknown';

export interface LanguageModelV2Usage {
  readonly inputTokens: number | undefined;
  readonly outputTokens: number | undefined;
  readonly totalTokens: number | undefined;
  readonly reasoningTokens?: number | undefined;
  readonly cachedInputTokens?: number | undefined;
}

export interface LanguageModelV2TextPart {
  readonly type: 'text';
  readonly text: string;
  readonly providerOptions?: SharedV2ProviderMetadata;
}

export interface LanguageModelV2FilePart {
  readonly type: 'file';
  readonly filename?: string;
  readonly data: Uint8Array | string | URL;
  readonly mediaType: string;
  readonly providerOptions?: SharedV2ProviderMetadata;
}

export interface LanguageModelV2ReasoningPart {
  readonly type: 'reasoning';
  readonly text: string;
  readonly providerOptions?: SharedV2ProviderMetadata;
}

export interface LanguageModelV2ToolCallPart {
  readonly type: 'tool-call';
  readonly toolCallId: string;
  readonly toolName: string;
  readonly input: unknown;
  readonly providerOptions?: SharedV2ProviderMetadata;
}

export type LanguageModelV2ToolResultOutput =
  | { readonly type: 'text'; readonly value: string }
  | { readonly type: 'json'; readonly value: JSONValue }
  | { readonly type: 'error-text'; readonly value: string }
  | { readonly type: 'error-json'; readonly value: JSONValue }
  | {
      readonly type: 'content';
      readonly value: ReadonlyArray<
        | { readonly type: 'text'; readonly text: string }
        | { readonly type: 'media'; readonly data: string; readonly mediaType: string }
      >;
    };

export interface LanguageModelV2ToolResultPart {
  readonly type: 'tool-result';
  readonly toolCallId: string;
  readonly toolName: string;
  readonly output: LanguageModelV2ToolResultOutput;
  readonly providerOptions?: SharedV2ProviderMetadata;
}

export type LanguageModelV2Message =
  | {
      readonly role: 'system';
      readonly content: string;
      readonly providerOptions?: SharedV2ProviderMetadata;
    }
  | {
      readonly role: 'user';
      readonly content: ReadonlyArray<LanguageModelV2TextPart | LanguageModelV2FilePart>;
      readonly providerOptions?: SharedV2ProviderMetadata;
    }
  | {
      readonly role: 'assistant';
      readonly content: ReadonlyArray<
        | LanguageModelV2TextPart
        | LanguageModelV2FilePart
        | LanguageModelV2ReasoningPart
        | LanguageModelV2ToolCallPart
        | LanguageModelV2ToolResultPart
      >;
      readonly providerOptions?: SharedV2ProviderMetadata;
    }
  | {
      readonly role: 'tool';
      readonly content: ReadonlyArray<LanguageModelV2ToolResultPart>;
      readonly providerOptions?: SharedV2ProviderMetadata;
    };

export type LanguageModelV2Prompt = ReadonlyArray<LanguageModelV2Message>;

export interface LanguageModelV2FunctionTool {
  readonly type: 'function';
  readonly name: string;
  readonly description?: string;
  readonly inputSchema: JSONObject;
  readonly providerOptions?: SharedV2ProviderMetadata;
}

export interface LanguageModelV2ProviderDefinedTool {
  readonly type: 'provider-defined';
  readonly id: `${string}.${string}`;
  readonly name: string;
  readonly args: Record<string, unknown>;
}

export type LanguageModelV2Tool =
  | LanguageModelV2FunctionTool
  | LanguageModelV2ProviderDefinedTool;

export type LanguageModelV2ToolChoice =
  | { readonly type: 'auto' }
  | { readonly type: 'none' }
  | { readonly type: 'required' }
  | { readonly type: 'tool'; readonly toolName: string };

export type LanguageModelV2ResponseFormat =
  | { readonly type: 'text' }
  | {
      readonly type: 'json';
      readonly schema?: JSONObject;
      readonly name?: string;
      readonly description?: string;
    };

export type LanguageModelV2CallWarning =
  | { readonly type: 'unsupported-setting'; readonly setting: string; readonly details?: string }
  | { readonly type: 'unsupported-tool'; readonly tool: LanguageModelV2Tool; readonly details?: string }
  | { readonly type: 'other'; readonly message: string };

export interface LanguageModelV2CallOptions {
  readonly prompt: LanguageModelV2Prompt;
  readonly maxOutputTokens?: number;
  readonly temperature?: number;
  readonly stopSequences?: readonly string[];
  readonly topP?: number;
  readonly topK?: number;
  readonly presencePenalty?: number;
  readonly frequencyPenalty?: number;
  readonly responseFormat?: LanguageModelV2ResponseFormat;
  readonly seed?: number;
  readonly tools?: ReadonlyArray<LanguageModelV2Tool>;
  readonly toolChoice?: LanguageModelV2ToolChoice;
  readonly includeRawChunks?: boolean;
  readonly abortSignal?: AbortSignal;
  readonly headers?: Record<string, string | undefined>;
  readonly providerOptions?: WiresealCallProviderOptions;
}

export type LanguageModelV2Content =
  | {
      readonly type: 'text';
      readonly text: string;
      readonly providerMetadata?: SharedV2ProviderMetadata;
    }
  | {
      readonly type: 'reasoning';
      readonly text: string;
      readonly providerMetadata?: SharedV2ProviderMetadata;
    }
  | {
      readonly type: 'tool-call';
      readonly toolCallId: string;
      readonly toolName: string;
      readonly input: string;
      readonly providerExecuted?: boolean;
      readonly providerMetadata?: SharedV2ProviderMetadata;
    };

export interface LanguageModelV2GenerateResult {
  readonly content: LanguageModelV2Content[];
  readonly finishReason: LanguageModelV2FinishReason;
  readonly usage: LanguageModelV2Usage;
  readonly providerMetadata: WiresealSharedProviderMetadata;
  readonly request?: { readonly body?: unknown };
  readonly response?: {
    readonly id?: string;
    readonly timestamp?: Date;
    readonly modelId?: string;
    readonly headers?: Record<string, string>;
    readonly body?: unknown;
  };
  readonly warnings: LanguageModelV2CallWarning[];
}

export type LanguageModelV2StreamPart =
  | { readonly type: 'stream-start'; readonly warnings: LanguageModelV2CallWarning[] }
  | {
      readonly type: 'response-metadata';
      readonly id?: string;
      readonly timestamp?: Date;
      readonly modelId?: string;
    }
  | { readonly type: 'text-start'; readonly id: string }
  | { readonly type: 'text-delta'; readonly id: string; readonly delta: string }
  | { readonly type: 'text-end'; readonly id: string }
  | { readonly type: 'reasoning-start'; readonly id: string }
  | { readonly type: 'reasoning-delta'; readonly id: string; readonly delta: string }
  | { readonly type: 'reasoning-end'; readonly id: string }
  | { readonly type: 'tool-input-start'; readonly id: string; readonly toolName: string }
  | { readonly type: 'tool-input-delta'; readonly id: string; readonly delta: string }
  | { readonly type: 'tool-input-end'; readonly id: string }
  | {
      readonly type: 'tool-call';
      readonly toolCallId: string;
      readonly toolName: string;
      readonly input: string;
    }
  | {
      readonly type: 'finish';
      readonly usage: LanguageModelV2Usage;
      readonly finishReason: LanguageModelV2FinishReason;
      readonly providerMetadata: WiresealSharedProviderMetadata;
    }
  | { readonly type: 'raw'; readonly rawValue: unknown }
  | { readonly type: 'error'; readonly error: unknown };

export interface LanguageModelV2StreamResult {
  readonly stream: ReadableStream<LanguageModelV2StreamPart>;
  readonly request?: { readonly body?: unknown };
  readonly response?: { readonly headers?: Record<string, string> };
}

export interface LanguageModelV2 {
  readonly specificationVersion: 'v2';
  readonly provider: string;
  readonly modelId: string;
  readonly supportedUrls: Record<string, RegExp[]> | PromiseLike<Record<string, RegExp[]>>;
  doGenerate(options: LanguageModelV2CallOptions): Promise<LanguageModelV2GenerateResult>;
  doStream(options: LanguageModelV2CallOptions): Promise<LanguageModelV2StreamResult>;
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
// Structural Vercel AI SDK v2 EmbeddingModelV2 types
// ---------------------------------------------------------------------------

export type EmbeddingModelV2Embedding = number[];

export interface EmbeddingModelV2CallOptions<VALUE = string> {
  readonly values: Array<VALUE>;
  readonly abortSignal?: AbortSignal;
  readonly headers?: Record<string, string | undefined>;
  readonly providerOptions?: WiresealCallProviderOptions;
}

export interface EmbeddingModelV2Result {
  readonly embeddings: Array<EmbeddingModelV2Embedding>;
  readonly usage?: {
    readonly tokens: number;
  };
  readonly providerMetadata: WiresealSharedProviderMetadata;
  readonly response?: {
    readonly headers?: Record<string, string>;
    readonly body?: unknown;
  };
}

export interface EmbeddingModelV2<VALUE = string> {
  readonly specificationVersion: 'v2';
  readonly provider: string;
  readonly modelId: string;
  readonly maxEmbeddingsPerCall: PromiseLike<number | undefined> | number | undefined;
  readonly supportsParallelCalls: PromiseLike<boolean> | boolean;
  doEmbed(options: EmbeddingModelV2CallOptions<VALUE>): Promise<EmbeddingModelV2Result>;
}

export interface WiresealEmbeddingModelSettings extends WiresealModelSettings {
  readonly maxEmbeddingsPerCall?: number;
  readonly supportsParallelCalls?: boolean;
  readonly dimensions?: number;
  readonly encodingFormat?: 'float' | 'base64' | string;
  readonly taskType?: string;
}

// ---------------------------------------------------------------------------
// Structural Vercel AI SDK v2 ImageModelV2 types
// ---------------------------------------------------------------------------

export type ImageModelV2CallWarning =
  | {
      readonly type: 'unsupported-setting';
      readonly setting: keyof ImageModelV2CallOptions;
      readonly details?: string;
    }
  | {
      readonly type: 'other';
      readonly message: string;
    };

export interface ImageModelV2CallOptions {
  readonly prompt: string;
  readonly n: number;
  readonly size: `${number}x${number}` | undefined;
  readonly aspectRatio: `${number}:${number}` | undefined;
  readonly seed: number | undefined;
  readonly providerOptions: WiresealCallProviderOptions;
  readonly abortSignal?: AbortSignal;
  readonly headers?: Record<string, string | undefined>;
}

export interface WiresealImageProviderMetadata extends WiresealProviderMetadata {
  readonly images: JSONArray;
}

export type ImageModelV2ProviderMetadata = Record<
  string,
  {
    readonly images: JSONArray;
  } & Record<string, JSONValue>
>;

export type WiresealImageSharedProviderMetadata = ImageModelV2ProviderMetadata & {
  readonly wireseal: WiresealImageProviderMetadata;
};

export interface ImageModelV2GenerateResult {
  readonly images: Array<string> | Array<Uint8Array>;
  readonly warnings: Array<ImageModelV2CallWarning>;
  readonly providerMetadata: WiresealImageSharedProviderMetadata;
  readonly response: {
    readonly timestamp: Date;
    readonly modelId: string;
    readonly headers: Record<string, string> | undefined;
  };
}

export interface ImageModelV2 {
  readonly specificationVersion: 'v2';
  readonly provider: string;
  readonly modelId: string;
  readonly maxImagesPerCall:
    | number
    | undefined
    | ((options: { readonly modelId: string }) => PromiseLike<number | undefined> | number | undefined);
  doGenerate(options: ImageModelV2CallOptions): Promise<ImageModelV2GenerateResult>;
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

export interface ProviderV2 {
  languageModel(modelId: string, settings?: WiresealModelSettings): LanguageModelV2;
  textEmbeddingModel(
    modelId: string,
    settings?: WiresealEmbeddingModelSettings,
  ): EmbeddingModelV2<string>;
  imageModel(modelId: string, settings?: WiresealImageModelSettings): ImageModelV2;
  chat(modelId: string, settings?: WiresealModelSettings): LanguageModelV2;
}

export interface WiresealProvider extends ProviderV2 {
  readonly models: { list(params?: ModelsListParams): Promise<ModelsListResponse> };
  (modelId: string, settings?: WiresealModelSettings): LanguageModelV2;
  readonly specificationVersion: 'v2';
}
