// SPDX-License-Identifier: Apache-2.0
import { modelsPath, type ModelsListParams, type ModelsListResponse } from './gateway.js';
import { WiresealEmbeddingModel } from './embedding-model.js';
import { isSafeImageUrl, WiresealImageModel } from './image-model.js';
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
  EmbeddingModelV2,
  ImageModelV2,
  LanguageModelV2,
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

export class WiresealNoSuchModelError extends Error {
  readonly modelId: string;
  readonly modelType: 'textEmbeddingModel' | 'imageModel';

  constructor(options: {
    readonly modelId: string;
    readonly modelType: 'textEmbeddingModel' | 'imageModel';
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
  WiresealProviderError,
  type WiresealProviderErrorOptions,
};

export type {
  EmbeddingModelV2,
  EmbeddingModelV2CallOptions,
  EmbeddingModelV2Embedding,
  EmbeddingModelV2Result,
  ImageModelV2,
  ImageModelV2CallOptions,
  ImageModelV2CallWarning,
  ImageModelV2GenerateResult,
  ImageModelV2ProviderMetadata,
  JSONArray,
  JSONObject,
  JSONValue,
  LanguageModelV2,
  LanguageModelV2CallOptions,
  LanguageModelV2CallWarning,
  LanguageModelV2Content,
  LanguageModelV2FilePart,
  LanguageModelV2FinishReason,
  LanguageModelV2FunctionTool,
  LanguageModelV2GenerateResult,
  LanguageModelV2Message,
  LanguageModelV2Prompt,
  LanguageModelV2ProviderDefinedTool,
  LanguageModelV2ReasoningPart,
  LanguageModelV2ResponseFormat,
  LanguageModelV2StreamPart,
  LanguageModelV2StreamResult,
  LanguageModelV2TextPart,
  LanguageModelV2Tool,
  LanguageModelV2ToolCallPart,
  LanguageModelV2ToolChoice,
  LanguageModelV2ToolResultOutput,
  LanguageModelV2ToolResultPart,
  LanguageModelV2Usage,
  ProviderV2,
  SharedV2ProviderMetadata,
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
 * Creates a native Vercel AI SDK v2 (`ProviderV2` / `LanguageModelV2` / `EmbeddingModelV2` /
 * `ImageModelV2`) provider for the Wireseal AI Gateway with zero mandatory runtime dependencies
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
  ): LanguageModelV2 => new WiresealLanguageModel(modelId, settings, sharedConfig);

  const createEmbeddingModel = (
    modelId: string,
    settings: WiresealEmbeddingModelSettings = {},
  ): EmbeddingModelV2<string> => new WiresealEmbeddingModel(modelId, settings, sharedConfig);

  const createImageModel = (
    modelId: string,
    settings: WiresealImageModelSettings = {},
  ): ImageModelV2 => new WiresealImageModel(modelId, settings, sharedConfig);

  const provider = function wiresealModel(
    modelId: string,
    settings?: WiresealModelSettings,
  ): LanguageModelV2 {
    if (new.target) {
      throw new Error('The Wireseal provider function cannot be called with the new keyword.');
    }
    return createLanguageModel(modelId, settings);
  } as WiresealProvider;

  Object.defineProperties(provider, {
    specificationVersion: { value: 'v2', enumerable: true },
    languageModel: { value: createLanguageModel, enumerable: true },
    textEmbeddingModel: { value: createEmbeddingModel, enumerable: true },
    imageModel: { value: createImageModel, enumerable: true },
    chat: { value: createLanguageModel, enumerable: true },
    models: { value: { list: listModels }, enumerable: true },
  });

  return provider;
}

/**
 * Default Wireseal AI SDK v2 provider instance (reads `process.env.WIRESEAL_API_KEY`).
 */
export const wireseal: WiresealProvider = createWiresealProvider();
