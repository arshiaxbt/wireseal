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
  ImageModelV2,
  ImageModelV2CallOptions,
  ImageModelV2CallWarning,
  ImageModelV2GenerateResult,
  JSONValue,
  WiresealImageModelSettings,
  WiresealModelModifiers,
  WiresealProviderRouting,
} from './types.js';

const DEFAULT_MAX_IMAGES_PER_CALL = 4;

interface WiresealImageCallOverrides {
  readonly modifiers?: WiresealModelModifiers;
  readonly provider?: WiresealProviderRouting;
  readonly sessionId?: string;
  readonly quality?: string;
  readonly steps?: number;
  readonly responseFormat?: string;
}

function extractImageCallOverrides(
  providerOptions?: Record<string, Record<string, unknown>>,
): WiresealImageCallOverrides | undefined {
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
    quality:
      typeof ws.quality === 'string' && ws.quality.trim() ? ws.quality.trim() : undefined,
    steps:
      typeof ws.steps === 'number' && Number.isFinite(ws.steps) && ws.steps > 0
        ? Math.floor(ws.steps)
        : undefined,
    responseFormat:
      typeof ws.responseFormat === 'string' && ws.responseFormat.trim()
        ? ws.responseFormat.trim()
        : typeof ws.response_format === 'string' && ws.response_format.trim()
          ? ws.response_format.trim()
          : undefined,
  };
}

function stripDataUrlPrefix(b64: string): string {
  const trimmed = b64.trim();
  const match = /^data:[^;]+;base64,(.*)$/i.exec(trimmed);
  return match ? (match[1] ?? '').trim() : trimmed;
}

function base64ToUint8Array(b64: string): Uint8Array {
  const cleaned = stripDataUrlPrefix(b64);
  const binary = atob(cleaned);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function isSafeImageUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

/**
 * Native Vercel AI SDK v2 `ImageModelV2` implementation for Wireseal AI Gateway
 * (`POST /v1/images/generations`) supporting base64 (`b64_json`), URL download fallback,
 * raw binary responses, and per-call Ed25519 receipt metadata (`providerMetadata.wireseal`).
 */
export class WiresealImageModel implements ImageModelV2 {
  readonly specificationVersion = 'v2' as const;
  readonly provider: string;
  readonly modelId: string;
  readonly maxImagesPerCall: number;

  private readonly settings: WiresealImageModelSettings;
  private readonly config: WiresealLanguageModelConfig;

  constructor(
    modelId: string,
    settings: WiresealImageModelSettings,
    config: WiresealLanguageModelConfig,
  ) {
    this.modelId = modelId;
    this.provider = config.providerName;
    this.settings = settings;
    this.config = config;
    const configuredMax = settings.maxImagesPerCall;
    this.maxImagesPerCall =
      typeof configuredMax === 'number' && Number.isInteger(configuredMax) && configuredMax > 0
        ? configuredMax
        : DEFAULT_MAX_IMAGES_PER_CALL;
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

  async doGenerate(options: ImageModelV2CallOptions): Promise<ImageModelV2GenerateResult> {
    const warnings: ImageModelV2CallWarning[] = [];
    if (options.aspectRatio !== undefined) {
      warnings.push({
        type: 'unsupported-setting',
        setting: 'aspectRatio',
        details:
          'Wireseal /v1/images/generations uses `size` (e.g. "1024x1024") instead of `aspectRatio`.',
      });
    }

    const callOverrides = extractImageCallOverrides(options.providerOptions);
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

    const body: Record<string, unknown> = {
      model: effectiveModelId,
      prompt: options.prompt,
      n: options.n,
      response_format:
        callOverrides?.responseFormat ?? this.settings.responseFormat ?? 'b64_json',
    };

    const size = options.size ?? this.settings.size;
    if (size !== undefined) body.size = size;
    if (options.seed !== undefined) body.seed = options.seed;

    const quality = callOverrides?.quality ?? this.settings.quality;
    if (quality !== undefined) body.quality = quality;

    const steps = callOverrides?.steps ?? this.settings.steps;
    if (steps !== undefined) body.steps = steps;

    if (effectiveRouting) body.provider = effectiveRouting;

    const headers = new Headers();
    headers.set('Content-Type', 'application/json');
    headers.set('Accept', 'application/json, image/*');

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

    for (const source of [this.config.defaultHeaders, this.settings.headers, options.headers]) {
      if (!source) continue;
      for (const [k, v] of Object.entries(source)) {
        if (v !== undefined) {
          headers.set(k, v);
        }
      }
    }

    const response = await this.config.fetchImpl(`${this.config.baseURL}/images/generations`, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      ...(options.abortSignal ? { signal: options.abortSignal } : {}),
    });

    if (!response.ok) {
      await this.throwResponseError(response);
    }

    const wiresealMeta = extractWiresealProviderMetadata(response.headers);
    const responseHeaders = headersToRecord(response.headers);
    const contentType = (response.headers.get('content-type') ?? '').toLowerCase();

    if (contentType.startsWith('image/')) {
      const bytes = new Uint8Array(await response.arrayBuffer());
      return {
        images: [bytes],
        warnings,
        providerMetadata: {
          wireseal: {
            ...wiresealMeta,
            images: [{ mediaType: contentType.split(';')[0]?.trim() ?? 'image/png' }],
          },
        },
        response: {
          timestamp: new Date(),
          modelId: wiresealMeta.modelServed ?? this.modelId,
          headers: responseHeaders,
        },
      };
    }

    const json = (await response.json()) as {
      readonly created?: unknown;
      readonly model?: unknown;
      readonly data?: unknown;
    };

    if (!Array.isArray(json.data)) {
      throw new WiresealProviderError({
        message: 'Wireseal image generation response is missing a valid "data" array.',
        statusCode: 502,
        responseBody: JSON.stringify(json),
      });
    }

    const items = json.data as Array<{
      readonly b64_json?: unknown;
      readonly url?: unknown;
      readonly revised_prompt?: unknown;
    }>;

    const perImageMeta: JSONValue[] = [];
    const hasUrlOnly = items.some(
      (item) =>
        !(typeof item?.b64_json === 'string' && item.b64_json.trim().length > 0) &&
        typeof item?.url === 'string' &&
        item.url.trim().length > 0,
    );

    let images: Array<string> | Array<Uint8Array>;

    if (hasUrlOnly) {
      const binaryImages: Uint8Array[] = [];
      for (const item of items) {
        const revised =
          typeof item?.revised_prompt === 'string' && item.revised_prompt.trim()
            ? item.revised_prompt.trim()
            : undefined;
        if (typeof item?.b64_json === 'string' && item.b64_json.trim()) {
          binaryImages.push(base64ToUint8Array(item.b64_json));
          perImageMeta.push(revised ? { revisedPrompt: revised } : {});
        } else if (typeof item?.url === 'string' && item.url.trim()) {
          const imgUrl = item.url.trim();
          if (!isSafeImageUrl(imgUrl)) {
            throw new WiresealProviderError({
              message: `Refused to fetch unsafe image URL returned by gateway: "${imgUrl}"`,
              statusCode: 502,
              responseBody: JSON.stringify(item),
            });
          }
          const imgRes = await this.config.fetchImpl(imgUrl, {
            method: 'GET',
            ...(options.abortSignal ? { signal: options.abortSignal } : {}),
          });
          if (!imgRes.ok) {
            await this.throwResponseError(imgRes);
          }
          binaryImages.push(new Uint8Array(await imgRes.arrayBuffer()));
          perImageMeta.push(revised ? { revisedPrompt: revised, url: imgUrl } : { url: imgUrl });
        }
      }
      images = binaryImages;
    } else {
      const base64Images: string[] = [];
      for (const item of items) {
        if (typeof item?.b64_json === 'string' && item.b64_json.trim()) {
          base64Images.push(stripDataUrlPrefix(item.b64_json));
          const revised =
            typeof item.revised_prompt === 'string' && item.revised_prompt.trim()
              ? item.revised_prompt.trim()
              : undefined;
          perImageMeta.push(revised ? { revisedPrompt: revised } : {});
        }
      }
      images = base64Images;
    }

    const timestamp =
      typeof json.created === 'number' && Number.isFinite(json.created)
        ? new Date(json.created * 1000)
        : new Date();
    const responseModelId =
      typeof json.model === 'string' && json.model.trim()
        ? json.model.trim()
        : (wiresealMeta.modelServed ?? this.modelId);

    return {
      images,
      warnings,
      providerMetadata: {
        wireseal: {
          ...wiresealMeta,
          images: perImageMeta,
        },
      },
      response: {
        timestamp,
        modelId: responseModelId,
        headers: responseHeaders,
      },
    };
  }
}
