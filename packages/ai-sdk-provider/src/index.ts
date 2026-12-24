// SPDX-License-Identifier: Apache-2.0
import { WiresealLanguageModel, WiresealProviderError } from './language-model.js';
import {
  buildWiresealModelId,
  DEFAULT_WIRESEAL_BASE_URL,
  extractWiresealProviderMetadata,
  normalizeBaseUrl,
} from './metadata.js';
import type {
  LanguageModelV2,
  WiresealModelSettings,
  WiresealProvider,
  WiresealProviderOptions,
} from './types.js';

export class WiresealNoSuchModelError extends Error {
  readonly modelId: string;
  readonly modelType: 'textEmbeddingModel' | 'imageModel';

  constructor(options: {
    readonly modelId: string;
    readonly modelType: 'textEmbeddingModel' | 'imageModel';
    readonly message?: string;
  }) {
    super(
      options.message ??
        `No such ${options.modelType}: "${options.modelId}". @wireseal/ai-sdk-provider only implements language/chat models; use @wireseal/sdk for embeddings and image generation.`,
    );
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
  WiresealLanguageModel,
  WiresealProviderError,
};

export type {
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
  WiresealModelModifiers,
  WiresealModelSettings,
  WiresealProvider,
  WiresealProviderMetadata,
  WiresealProviderOptions,
  WiresealProviderRouting,
  WiresealProviderSort,
  WiresealSharedProviderMetadata,
} from './types.js';

function readEnvApiKey(): string | undefined {
  const proc = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process;
  return proc?.env?.WIRESEAL_API_KEY?.trim() || undefined;
}

/**
 * Creates a native Vercel AI SDK v2 (`ProviderV2` / `LanguageModelV2`) provider for
 * the Wireseal AI Gateway with zero mandatory runtime dependencies and strictly isolated
 * per-call cryptographic receipt metadata (`providerMetadata.wireseal`).
 */
export function createWiresealProvider(
  options: WiresealProviderOptions = {},
): WiresealProvider {
  const baseURL = normalizeBaseUrl(options.baseURL ?? options.baseUrl);
  const providerName = options.name?.trim() || 'wireseal';
  const explicitKey = options.apiKey?.trim() || undefined;
  const fetchImpl = options.fetch ?? ((input, init) => globalThis.fetch(input, init));

  const createLanguageModel = (
    modelId: string,
    settings: WiresealModelSettings = {},
  ): LanguageModelV2 =>
    new WiresealLanguageModel(modelId, settings, {
      providerName,
      baseURL,
      getApiKey: () => explicitKey ?? readEnvApiKey(),
      defaultModifiers: options.defaultModifiers,
      defaultProviderRouting: options.defaultProviderRouting,
      defaultSessionId: options.sessionId,
      defaultHeaders: options.headers,
      fetchImpl,
    });

  const provider = function wiresealModel(
    modelId: string,
    settings?: WiresealModelSettings,
  ): LanguageModelV2 {
    if (new.target) {
      throw new Error('The Wireseal provider function cannot be called with the new keyword.');
    }
    return createLanguageModel(modelId, settings);
  } as WiresealProvider;

  const textEmbeddingModel = (modelId: string): never => {
    throw new WiresealNoSuchModelError({
      modelId,
      modelType: 'textEmbeddingModel',
    });
  };

  const imageModel = (modelId: string): never => {
    throw new WiresealNoSuchModelError({
      modelId,
      modelType: 'imageModel',
    });
  };

  Object.defineProperties(provider, {
    specificationVersion: { value: 'v2', enumerable: true },
    languageModel: { value: createLanguageModel, enumerable: true },
    textEmbeddingModel: { value: textEmbeddingModel, enumerable: true },
    imageModel: { value: imageModel, enumerable: true },
    chat: { value: createLanguageModel, enumerable: true },
  });

  return provider;
}

/**
 * Default Wireseal AI SDK v2 provider instance (reads `process.env.WIRESEAL_API_KEY`).
 */
export const wireseal: WiresealProvider = createWiresealProvider();
