// SPDX-License-Identifier: Apache-2.0
import { modelsPath, type ModelsListParams, type ModelsListResponse } from './gateway.js';
import { WiresealEmbeddingModel } from './embedding-model.js';
import {
  isSafeImageUrl,
  WiresealImageModel,
  WiresealPendingJobError,
  type WiresealPendingImageJob,
  type WiresealPendingJobErrorOptions,
} from './image-model.js';
import {
  throwResponseError,
  WiresealLanguageModel,
  WiresealProviderError,
  type WiresealProviderErrorOptions,
} from './language-model.js';
import {
  buildWiresealModelId,
  DEFAULT_WIRESEAL_BASE_URL,
  extractWiresealProviderMetadata,
  normalizeBaseUrl,
  parseWebCitationsHeader,
} from './metadata.js';
import type {
  EmbeddingModelV3,
  ImageModelV3,
  LanguageModelV3,
  WiresealEmbeddingModelSettings,
  WiresealImageModelSettings,
  WiresealModelSettings,
  WiresealProvider,
  WiresealProviderOptions,
} from './types.js';

export {
  parseWiresealErrorContext,
  type ModelsListParams,
  type ModelsListResponse,
  type WiresealErrorContext,
  type WiresealExhaustedProviderInfo,
  type WiresealExhaustedProviderKind,
  type WiresealModelEntry,
  type WiresealModelRoute,
} from './gateway.js';
export { buildWiresealRequestHeaders, mergeModifiers as mergeWiresealModifiers } from './metadata.js';

export type WiresealNoSuchModelType =
  | 'languageModel'
  | 'embeddingModel'
  | 'textEmbeddingModel'
  | 'imageModel';

export class WiresealNoSuchModelError extends Error {
  readonly modelId: string;
  readonly modelType: WiresealNoSuchModelType;

  constructor(options: {
    readonly modelId: string;
    readonly modelType: WiresealNoSuchModelType;
    readonly message?: string;
  }) {
    super(options.message ?? `No such ${options.modelType}: "${options.modelId}".`);
    this.name = 'AI_NoSuchModelError';
    this.modelId = options.modelId;
    this.modelType = options.modelType;
    Object.defineProperty(this, Symbol.for('vercel.ai.error'), { value: true });
    Object.defineProperty(this, Symbol.for('vercel.ai.error.AI_NoSuchModelError'), { value: true });
  }
}

export {
  buildWiresealModelId,
  DEFAULT_WIRESEAL_BASE_URL,
  extractWiresealProviderMetadata,
  isSafeImageUrl,
  parseWebCitationsHeader,
  WiresealEmbeddingModel,
  WiresealImageModel,
  WiresealLanguageModel,
  WiresealPendingJobError,
  WiresealProviderError,
  type WiresealPendingImageJob,
  type WiresealPendingJobErrorOptions,
  type WiresealProviderErrorOptions,
};

export type {
  EmbeddingModelV3,
  EmbeddingModelV3CallOptions,
  EmbeddingModelV3Embedding,
  EmbeddingModelV3Result,
  ImageModelV3,
  ImageModelV3CallOptions,
  ImageModelV3File,
  ImageModelV3GenerateResult,
  ImageModelV3ProviderMetadata,
  ImageModelV3Usage,
  JSONArray,
  JSONObject,
  JSONValue,
  LanguageModelV3,
  LanguageModelV3CallOptions,
  LanguageModelV3Content,
  LanguageModelV3DataContent,
  LanguageModelV3FilePart,
  LanguageModelV3FinishReason,
  LanguageModelV3FinishReasonUnified,
  LanguageModelV3FunctionTool,
  LanguageModelV3GenerateResult,
  LanguageModelV3Message,
  LanguageModelV3Prompt,
  LanguageModelV3ProviderTool,
  LanguageModelV3ReasoningPart,
  LanguageModelV3ResponseFormat,
  LanguageModelV3ResponseMetadata,
  LanguageModelV3StreamPart,
  LanguageModelV3StreamResult,
  LanguageModelV3TextPart,
  LanguageModelV3Tool,
  LanguageModelV3ToolApprovalResponsePart,
  LanguageModelV3ToolCallPart,
  LanguageModelV3ToolChoice,
  LanguageModelV3ToolResultOutput,
  LanguageModelV3ToolResultPart,
  LanguageModelV3Usage,
  ProviderV3,
  SharedV3Headers,
  SharedV3ProviderMetadata,
  SharedV3ProviderOptions,
  SharedV3Warning,
  WiresealCallProviderOptions,
  WiresealEmbeddingModelSettings,
  WiresealImageModelSettings,
  WiresealImageProviderMetadata,
  WiresealImageSharedProviderMetadata,
  WiresealModelModifiers,
  WiresealModelSettings,
  WiresealProvider,
  WiresealProviderMetadata,
  WiresealProviderOptions,
  WiresealProviderRouting,
  WiresealProviderSort,
  WiresealSharedProviderMetadata,
  WiresealWebCitation,
} from './types.js';

function readEnvApiKey(): string | undefined {
  const proc = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process;
  return proc?.env?.WIRESEAL_API_KEY?.trim() || undefined;
}

/**
 * Creates a native Vercel AI SDK v6 (`ProviderV3` / `LanguageModelV3` / `EmbeddingModelV3` /
 * `ImageModelV3`) provider for the Wireseal AI Gateway with zero mandatory runtime dependencies
 * and strictly isolated per-call cryptographic receipt metadata (`providerMetadata.wireseal`).
 */
export function createWiresealProvider(
  options: WiresealProviderOptions = {},
): WiresealProvider {
  const baseURL = normalizeBaseUrl(options.baseURL ?? options.baseUrl);
  const providerName = options.name?.trim() || 'wireseal';
  const explicitKey = options.apiKey?.trim() || undefined;
  const fetchImpl = options.fetch ?? ((input, init) => globalThis.fetch(input, init));

  const sharedConfig = {
    providerName,
    baseURL,
    getApiKey: () => explicitKey ?? readEnvApiKey(),
    defaultModifiers: options.defaultModifiers,
    defaultProviderRouting: options.defaultProviderRouting,
    defaultSessionId: options.sessionId,
    defaultHeaders: options.headers,
    fetchImpl,
  };

  async function listModels(params?: ModelsListParams): Promise<ModelsListResponse> {
    const url = baseURL + modelsPath(params);
    const headers = new Headers({ Accept: 'application/json' });
    const key = sharedConfig.getApiKey();
    if (key) headers.set('Authorization', `Bearer ${key}`);
    for (const source of [options.headers, params?.headers]) {
      for (const [name, value] of Object.entries(source ?? {})) headers.set(name, value);
    }
    const response = await fetchImpl(url, { method: 'GET', headers, signal: params?.signal });
    if (!response.ok) await throwResponseError(response, url, undefined);
    return (await response.json()) as ModelsListResponse;
  }

  const createLanguageModel = (
    modelId: string,
    settings: WiresealModelSettings = {},
  ): LanguageModelV3 => new WiresealLanguageModel(modelId, settings, sharedConfig);

  const createEmbeddingModel = (
    modelId: string,
    settings: WiresealEmbeddingModelSettings = {},
  ): EmbeddingModelV3 => new WiresealEmbeddingModel(modelId, settings, sharedConfig);

  const createImageModel = (
    modelId: string,
    settings: WiresealImageModelSettings = {},
  ): ImageModelV3 => new WiresealImageModel(modelId, settings, sharedConfig);

  const provider = function wiresealModel(
    modelId: string,
    settings?: WiresealModelSettings,
  ): LanguageModelV3 {
    if (new.target) {
      throw new Error('The Wireseal provider function cannot be called with the new keyword.');
    }
    return createLanguageModel(modelId, settings);
  } as WiresealProvider;

  Object.defineProperties(provider, {
    specificationVersion: { value: 'v3', enumerable: true },
    languageModel: { value: createLanguageModel, enumerable: true },
    embeddingModel: { value: createEmbeddingModel, enumerable: true },
    textEmbeddingModel: { value: createEmbeddingModel, enumerable: true },
    imageModel: { value: createImageModel, enumerable: true },
    chat: { value: createLanguageModel, enumerable: true },
    models: { value: { list: listModels }, enumerable: true },
  });

  return provider;
}

/**
 * Default Wireseal AI SDK v6 (`ProviderV3`) provider instance (reads `process.env.WIRESEAL_API_KEY`).
 */
export const wireseal: WiresealProvider = createWiresealProvider();
