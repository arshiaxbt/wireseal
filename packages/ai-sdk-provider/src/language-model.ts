// SPDX-License-Identifier: Apache-2.0
import {
  errorRecord,
  parseRetryAfter,
  streamErrorStatus,
  parseWiresealErrorContext,
  type WiresealErrorContext,
} from './gateway.js';
import {
  applyStreamReceiptTrailer,
  buildWiresealModelId,
  buildWiresealRequestHeaders,
  extractWiresealProviderMetadata,
  headersToRecord,
  mergeModifiers,
  mergeProviderRouting,
} from './metadata.js';
import type {
  LanguageModelV2,
  LanguageModelV2CallOptions,
  LanguageModelV2CallWarning,
  LanguageModelV2Content,
  LanguageModelV2FinishReason,
  LanguageModelV2GenerateResult,
  LanguageModelV2Prompt,
  LanguageModelV2StreamPart,
  LanguageModelV2StreamResult,
  LanguageModelV2ToolResultOutput,
  LanguageModelV2Usage,
  WiresealModelModifiers,
  WiresealModelSettings,
  WiresealProviderMetadata,
  WiresealProviderRouting,
} from './types.js';

const WIRESEAL_ERROR_SYMBOL = Symbol.for('wireseal.WiresealProviderError');
const VERCEL_AI_ERROR_SYMBOL = Symbol.for('vercel.ai.error');
const VERCEL_AI_API_CALL_ERROR_SYMBOL = Symbol.for('vercel.ai.error.AI_APICallError');

export interface WiresealProviderErrorOptions {
  readonly message: string;
  readonly statusCode: number;
  readonly responseBody: string;
  readonly url?: string;
  readonly requestBodyValues?: unknown;
  readonly responseHeaders?: Record<string, string>;
  readonly isRetryable?: boolean;
  readonly data?: unknown;
  readonly cause?: unknown;
}

export class WiresealProviderError extends Error {
  readonly url: string;
  readonly requestBodyValues: unknown;
  readonly statusCode: number;
  readonly responseHeaders?: Record<string, string>;
  readonly responseBody: string;
  readonly isRetryable: boolean;
  readonly code: string | undefined;
  readonly type: string | undefined;
  readonly retryAfterSeconds: number | null;
  readonly wireseal: WiresealErrorContext | undefined;

  readonly data?: unknown;
  override readonly cause?: unknown;

  get exhaustedProviders() {
    return this.wireseal?.exhaustedProviders ?? [];
  }

  constructor(options: WiresealProviderErrorOptions) {
    super(options.message, options.cause !== undefined ? { cause: options.cause } : undefined);
    this.name = 'WiresealProviderError';
    this.url = options.url ?? '';
    this.requestBodyValues = options.requestBodyValues;
    this.statusCode = options.statusCode;
    this.responseHeaders = options.responseHeaders;
    this.responseBody = options.responseBody;
    this.isRetryable =
      options.isRetryable ??
      (options.statusCode === 408 ||
        options.statusCode === 409 ||
        options.statusCode === 429 ||
        options.statusCode >= 500);
    this.data = options.data;
    const err = errorRecord(this.data);
    this.code = typeof err?.code === 'string' ? err.code.trim() || undefined : undefined;
    this.type = typeof err?.type === 'string' ? err.type.trim() || undefined : undefined;
    this.wireseal = parseWiresealErrorContext(this.data);
    this.retryAfterSeconds = parseRetryAfter(
      this.responseHeaders?.['retry-after'] ?? this.responseHeaders?.['Retry-After'],
    );
    this.cause = options.cause;
    Object.defineProperty(this, WIRESEAL_ERROR_SYMBOL, { value: true });
    Object.defineProperty(this, VERCEL_AI_ERROR_SYMBOL, { value: true });
    Object.defineProperty(this, VERCEL_AI_API_CALL_ERROR_SYMBOL, { value: true });
  }

  static isInstance(error: unknown): error is WiresealProviderError {
    return (
      error instanceof WiresealProviderError ||
      (error !== null &&
        typeof error === 'object' &&
        WIRESEAL_ERROR_SYMBOL in error &&
        (error as Record<symbol, unknown>)[WIRESEAL_ERROR_SYMBOL] === true)
    );
  }
}

export async function throwResponseError(
  response: Response,
  url: string,
  requestBodyValues: unknown,
): Promise<never> {
  const responseBody = await response.text().catch(() => '');
  let message = `Wireseal API error (HTTP ${response.status})`;
  let data: unknown;
  if (responseBody) {
    try {
      data = JSON.parse(responseBody);
      const err = errorRecord(data);
      const detail = err?.message ?? err?.error;
      if (typeof detail === 'string' && detail.trim()) message = detail.trim();
    } catch {
      message = responseBody.slice(0, 300);
    }
  }
  throw new WiresealProviderError({
    message,
    url,
    requestBodyValues,
    statusCode: response.status,
    responseHeaders: headersToRecord(response.headers),
    responseBody,
    data,
  });
}

function isMeaningfulErrorValue(val: unknown): boolean {
  if (val === null || val === undefined || val === false) return false;
  if (typeof val === 'string') return val.trim().length > 0;
  if (Array.isArray(val)) return val.length > 0;
  if (typeof val === 'object') {
    return Object.values(val as Record<string, unknown>).some(isMeaningfulErrorValue);
  }
  return Boolean(val);
}

export interface WiresealLanguageModelConfig {
  readonly providerName: string;
  readonly baseURL: string;
  readonly getApiKey: () => string | undefined;
  readonly defaultModifiers?: WiresealModelModifiers;
  readonly defaultProviderRouting?: WiresealProviderRouting;
  readonly defaultSessionId?: string;
  readonly defaultHeaders?: Record<string, string>;
  readonly fetchImpl: typeof globalThis.fetch;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary);
}

function serializeToolResultOutput(output: LanguageModelV2ToolResultOutput): string {
  switch (output.type) {
    case 'text':
    case 'error-text':
      return output.value;
    case 'json':
    case 'error-json':
      return JSON.stringify(output.value);
    case 'content':
      return JSON.stringify(output.value);
    default:
      return JSON.stringify(output);
  }
}

function convertPromptToOpenAiMessages(
  prompt: LanguageModelV2Prompt,
): Array<Record<string, unknown>> {
  const messages: Array<Record<string, unknown>> = [];

  for (const msg of prompt) {
    if (msg.role === 'system') {
      messages.push({ role: 'system', content: msg.content });
      continue;
    }

    if (msg.role === 'user') {
      if (msg.content.length === 1 && msg.content[0]?.type === 'text') {
        messages.push({ role: 'user', content: msg.content[0].text });
        continue;
      }

      const parts: Array<Record<string, unknown>> = [];
      for (const part of msg.content) {
        if (part.type === 'text') {
          parts.push({ type: 'text', text: part.text });
        } else if (part.type === 'file') {
          const url =
            part.data instanceof URL
              ? part.data.toString()
              : typeof part.data === 'string'
                ? part.data.startsWith('http://') ||
                  part.data.startsWith('https://') ||
                  part.data.startsWith('data:')
                  ? part.data
                  : `data:${part.mediaType};base64,${part.data}`
                : `data:${part.mediaType};base64,${bytesToBase64(part.data)}`;
          parts.push({ type: 'image_url', image_url: { url } });
        }
      }
      messages.push({ role: 'user', content: parts });
      continue;
    }

    if (msg.role === 'assistant') {
      let text = '';
      let reasoning = '';
      const toolCalls: Array<Record<string, unknown>> = [];

      for (const part of msg.content) {
        if (part.type === 'text') {
          text += part.text;
        } else if (part.type === 'reasoning') {
          reasoning += part.text;
        } else if (part.type === 'tool-call') {
          toolCalls.push({
            id: part.toolCallId,
            type: 'function',
            function: {
              name: part.toolName,
              arguments:
                typeof part.input === 'string' ? part.input : JSON.stringify(part.input ?? {}),
            },
          });
        }
      }

      const assistantMsg: Record<string, unknown> = {
        role: 'assistant',
        content: text || (toolCalls.length > 0 ? null : ''),
      };
      if (reasoning) {
        assistantMsg.reasoning_content = reasoning;
      }
      if (toolCalls.length > 0) {
        assistantMsg.tool_calls = toolCalls;
      }
      messages.push(assistantMsg);
      continue;
    }

    if (msg.role === 'tool') {
      for (const part of msg.content) {
        messages.push({
          role: 'tool',
          tool_call_id: part.toolCallId,
          content: serializeToolResultOutput(part.output),
        });
      }
    }
  }

  return messages;
}

function mapFinishReason(raw: string | null | undefined): LanguageModelV2FinishReason {
  switch (raw) {
    case 'stop':
      return 'stop';
    case 'length':
      return 'length';
    case 'content_filter':
      return 'content-filter';
    case 'tool_calls':
    case 'function_call':
      return 'tool-calls';
    case null:
    case undefined:
      return 'unknown';
    default:
      return 'other';
  }
}

function parseUsage(raw: unknown): LanguageModelV2Usage {
  if (!raw || typeof raw !== 'object') {
    return {
      inputTokens: undefined,
      outputTokens: undefined,
      totalTokens: undefined,
    };
  }
  const u = raw as Record<string, unknown>;
  const inputTokens = typeof u.prompt_tokens === 'number' ? u.prompt_tokens : undefined;
  const outputTokens = typeof u.completion_tokens === 'number' ? u.completion_tokens : undefined;
  const totalTokens =
    typeof u.total_tokens === 'number'
      ? u.total_tokens
      : inputTokens !== undefined && outputTokens !== undefined
        ? inputTokens + outputTokens
        : undefined;

  const promptDetails =
    u.prompt_tokens_details && typeof u.prompt_tokens_details === 'object'
      ? (u.prompt_tokens_details as Record<string, unknown>)
      : undefined;
  const completionDetails =
    u.completion_tokens_details && typeof u.completion_tokens_details === 'object'
      ? (u.completion_tokens_details as Record<string, unknown>)
      : undefined;

  const cachedInputTokens =
    typeof promptDetails?.cached_tokens === 'number' ? promptDetails.cached_tokens : undefined;
  const reasoningTokens =
    typeof completionDetails?.reasoning_tokens === 'number'
      ? completionDetails.reasoning_tokens
      : undefined;

  return {
    inputTokens,
    outputTokens,
    totalTokens,
    ...(cachedInputTokens !== undefined ? { cachedInputTokens } : {}),
    ...(reasoningTokens !== undefined ? { reasoningTokens } : {}),
  };
}

function extractCallProviderOverrides(
  providerOptions?: Record<string, Record<string, unknown>>,
): WiresealModelSettings | undefined {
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
  };
}

const RECEIPT_TRAILER_PREFIX = ': wireseal-receipt ';

/**
 * Native Vercel AI SDK v2 `LanguageModelV2` implementation for Wireseal AI Gateway.
 *
 * Strictly stateless across calls: all request headers, SSE buffers, and `providerMetadata.wireseal`
 * objects are scoped exclusively to each `doGenerate` / `doStream` invocation.
 */
export class WiresealLanguageModel implements LanguageModelV2 {
  readonly specificationVersion = 'v2' as const;
  readonly provider: string;
  readonly modelId: string;
  readonly supportedUrls: Record<string, RegExp[]> = {
    'image/*': [/^https?:\/\/.+$/i],
  };

  private readonly settings: WiresealModelSettings;
  private readonly config: WiresealLanguageModelConfig;

  constructor(
    modelId: string,
    settings: WiresealModelSettings,
    config: WiresealLanguageModelConfig,
  ) {
    this.modelId = modelId;
    this.provider = config.providerName;
    this.settings = settings;
    this.config = config;
  }

  private buildRequest(
    options: LanguageModelV2CallOptions,
    stream: boolean,
  ): {
    readonly url: string;
    readonly headers: Headers;
    readonly body: Record<string, unknown>;
    readonly warnings: LanguageModelV2CallWarning[];
  } {
    const warnings: LanguageModelV2CallWarning[] = [];
    const callOverrides = extractCallProviderOverrides(options.providerOptions);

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
    const messages = convertPromptToOpenAiMessages(options.prompt);

    const body: Record<string, unknown> = {
      model: effectiveModelId,
      messages,
      stream,
    };

    if (stream) {
      body.stream_options = { include_usage: true };
    }
    if (options.maxOutputTokens !== undefined) {
      body.max_tokens = options.maxOutputTokens;
    }
    if (options.temperature !== undefined) {
      body.temperature = options.temperature;
    }
    if (options.topP !== undefined) {
      body.top_p = options.topP;
    }
    if (options.topK !== undefined) {
      warnings.push({
        type: 'unsupported-setting',
        setting: 'topK',
        details: 'OpenAI-compatible Wireseal chat completions ignore topK.',
      });
    }
    if (options.stopSequences && options.stopSequences.length > 0) {
      body.stop = [...options.stopSequences];
    }
    if (options.presencePenalty !== undefined) {
      body.presence_penalty = options.presencePenalty;
    }
    if (options.frequencyPenalty !== undefined) {
      body.frequency_penalty = options.frequencyPenalty;
    }
    if (options.seed !== undefined) {
      body.seed = options.seed;
    }

    if (options.responseFormat?.type === 'json') {
      if (options.responseFormat.schema) {
        body.response_format = {
          type: 'json_schema',
          json_schema: {
            name: options.responseFormat.name ?? 'response',
            ...(options.responseFormat.description
              ? { description: options.responseFormat.description }
              : {}),
            schema: options.responseFormat.schema,
            strict: true,
          },
        };
      } else {
        body.response_format = { type: 'json_object' };
      }
    }

    if (options.tools && options.tools.length > 0) {
      const openAiTools: Array<Record<string, unknown>> = [];
      for (const tool of options.tools) {
        if (tool.type === 'function') {
          openAiTools.push({
            type: 'function',
            function: {
              name: tool.name,
              ...(tool.description ? { description: tool.description } : {}),
              parameters: tool.inputSchema,
            },
          });
        } else {
          warnings.push({
            type: 'unsupported-tool',
            tool,
            details: 'Provider-defined tools are not supported on OpenAI-compatible chat route.',
          });
        }
      }
      if (openAiTools.length > 0) {
        body.tools = openAiTools;
      }
    }

    if (options.toolChoice) {
      switch (options.toolChoice.type) {
        case 'auto':
          body.tool_choice = 'auto';
          break;
        case 'none':
          body.tool_choice = 'none';
          break;
        case 'required':
          body.tool_choice = 'required';
          break;
        case 'tool':
          body.tool_choice = {
            type: 'function',
            function: { name: options.toolChoice.toolName },
          };
          break;
      }
    }

    if (effectiveRouting) {
      body.provider = effectiveRouting;
    }

    const headers = new Headers();
    headers.set('Content-Type', 'application/json');
    headers.set('Accept', stream ? 'text/event-stream' : 'application/json');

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

    return {
      url: `${this.config.baseURL}/chat/completions`,
      headers,
      body,
      warnings,
    };
  }

  async doGenerate(options: LanguageModelV2CallOptions): Promise<LanguageModelV2GenerateResult> {
    const { url, headers, body, warnings } = this.buildRequest(options, false);

    const response = await this.config.fetchImpl(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      ...(options.abortSignal ? { signal: options.abortSignal } : {}),
    });

    if (!response.ok) {
      await throwResponseError(response, url, body);
    }

    const wiresealMeta = extractWiresealProviderMetadata(response.headers);
    const responseHeaders = headersToRecord(response.headers);
    const json = (await response.json()) as {
      readonly id?: string;
      readonly created?: number;
      readonly model?: string;
      readonly choices?: ReadonlyArray<{
        readonly message?: {
          readonly content?: string | null;
          readonly reasoning_content?: string | null;
          readonly reasoning?: string | null;
          readonly tool_calls?: ReadonlyArray<{
            readonly id?: string;
            readonly function?: { readonly name?: string; readonly arguments?: string };
          }>;
        };
        readonly finish_reason?: string | null;
      }>;
      readonly usage?: Record<string, unknown>;
    };

    const choice = json.choices?.[0];
    const content: LanguageModelV2Content[] = [];

    const reasoningText =
      typeof choice?.message?.reasoning_content === 'string' &&
      choice.message.reasoning_content.length > 0
        ? choice.message.reasoning_content
        : typeof choice?.message?.reasoning === 'string' && choice.message.reasoning.length > 0
          ? choice.message.reasoning
          : null;

    if (reasoningText !== null) {
      content.push({
        type: 'reasoning',
        text: reasoningText,
      });
    }

    if (typeof choice?.message?.content === 'string' && choice.message.content.length > 0) {
      content.push({
        type: 'text',
        text: choice.message.content,
      });
    }

    if (Array.isArray(choice?.message?.tool_calls)) {
      for (let i = 0; i < choice.message.tool_calls.length; i++) {
        const tc = choice.message.tool_calls[i]!;
        const toolName = tc.function?.name;
        if (!toolName) continue;
        content.push({
          type: 'tool-call',
          toolCallId: tc.id || `call_${i}`,
          toolName,
          input: typeof tc.function?.arguments === 'string' ? tc.function.arguments : '{}',
        });
      }
    }

    const usage = parseUsage(json.usage);
    const finishReason = mapFinishReason(choice?.finish_reason);

    return {
      content,
      finishReason,
      usage,
      providerMetadata: {
        wireseal: wiresealMeta,
      },
      request: { body },
      response: {
        id: json.id,
        timestamp:
          typeof json.created === 'number' ? new Date(json.created * 1000) : new Date(),
        modelId: json.model ?? wiresealMeta.modelServed ?? this.modelId,
        headers: responseHeaders,
        body: json,
      },
      warnings,
    };
  }

  async doStream(options: LanguageModelV2CallOptions): Promise<LanguageModelV2StreamResult> {
    const { url, headers, body, warnings } = this.buildRequest(options, true);

    const response = await this.config.fetchImpl(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      ...(options.abortSignal ? { signal: options.abortSignal } : {}),
    });

    if (!response.ok) {
      await throwResponseError(response, url, body);
    }

    const initialMeta = extractWiresealProviderMetadata(response.headers);
    const responseHeaders = headersToRecord(response.headers);
    const rawBody = response.body;
    const includeRawChunks = options.includeRawChunks === true;

    const stream = new ReadableStream<LanguageModelV2StreamPart>({
      async start(controller) {
        // Strictly per-stream local state — zero shared mutable state across concurrent streams
        let currentMeta: WiresealProviderMetadata = initialMeta;
        let finishReason: LanguageModelV2FinishReason = 'unknown';
        let usage: LanguageModelV2Usage = {
          inputTokens: undefined,
          outputTokens: undefined,
          totalTokens: undefined,
        };
        let metadataSent = false;
        let streamErrored = false;
        let activeTextId: string | null = null;
        let activeReasoningId: string | null = null;
        let textCounter = 0;
        let reasoningCounter = 0;

        const toolCalls = new Map<
          number,
          { id: string; toolName: string; args: string; started: boolean; ended: boolean }
        >();

        controller.enqueue({ type: 'stream-start', warnings });

        if (!rawBody) {
          controller.enqueue({
            type: 'finish',
            usage,
            finishReason,
            providerMetadata: { wireseal: currentMeta },
          });
          controller.close();
          return;
        }

        const closeActiveText = () => {
          if (activeTextId !== null) {
            controller.enqueue({ type: 'text-end', id: activeTextId });
            activeTextId = null;
          }
        };

        const closeActiveReasoning = () => {
          if (activeReasoningId !== null) {
            controller.enqueue({ type: 'reasoning-end', id: activeReasoningId });
            activeReasoningId = null;
          }
        };

        const finalizeToolCalls = () => {
          for (const tc of toolCalls.values()) {
            if (tc.started && !tc.ended) {
              controller.enqueue({ type: 'tool-input-end', id: tc.id });
              tc.ended = true;
            }
            if (tc.toolName) {
              controller.enqueue({
                type: 'tool-call',
                toolCallId: tc.id,
                toolName: tc.toolName,
                input: tc.args || '{}',
              });
            }
          }
          toolCalls.clear();
        };

        const processChunkJson = (payload: string): boolean => {
          if (payload === '[DONE]') {
            return true;
          }

          let parsed: Record<string, unknown>;
          try {
            const raw: unknown = JSON.parse(payload);
            if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false;
            parsed = raw as Record<string, unknown>;
          } catch {
            return false;
          }

          if (includeRawChunks) {
            controller.enqueue({ type: 'raw', rawValue: parsed });
          }

          const hasError = isMeaningfulErrorValue(parsed.error);
          if (hasError || parsed.type === 'response.failed') {
            const rawErr = hasError ? parsed.error : errorRecord(parsed);
            const errObj =
              typeof rawErr === 'object' && rawErr !== null && !Array.isArray(rawErr)
                ? (rawErr as Record<string, unknown>)
                : undefined;
            const message =
              typeof errObj?.message === 'string' && errObj.message.trim()
                ? errObj.message.trim()
                : typeof rawErr === 'string' && rawErr.trim()
                  ? rawErr.trim()
                  : 'Wireseal mid-stream error';
            closeActiveReasoning();
            closeActiveText();
            toolCalls.clear();
            streamErrored = true;
            finishReason = 'error';
            controller.enqueue({
              type: 'error',
              error: new WiresealProviderError({
                message,
                url,
                requestBodyValues: body,
                statusCode: streamErrorStatus(errObj),
                responseHeaders,
                responseBody: payload,
                data: parsed,
              }),
            });
            return false;
          }

          if (streamErrored) {
            return false;
          }

          if (!metadataSent && (parsed.id || parsed.model)) {
            metadataSent = true;
            controller.enqueue({
              type: 'response-metadata',
              ...(typeof parsed.id === 'string' ? { id: parsed.id } : {}),
              ...(typeof parsed.created === 'number'
                ? { timestamp: new Date(parsed.created * 1000) }
                : {}),
              ...(typeof parsed.model === 'string' ? { modelId: parsed.model } : {}),
            });
          }

          if (parsed.usage) {
            usage = parseUsage(parsed.usage);
          }

          const choices = Array.isArray(parsed.choices)
            ? (parsed.choices as Array<Record<string, unknown>>)
            : [];
          const choice = choices[0];
          if (!choice) return false;

          if (typeof choice.finish_reason === 'string' && choice.finish_reason.length > 0) {
            finishReason = mapFinishReason(choice.finish_reason);
          }

          const delta =
            choice.delta && typeof choice.delta === 'object'
              ? (choice.delta as Record<string, unknown>)
              : undefined;
          if (!delta) return false;

          const reasoningDelta =
            typeof delta.reasoning_content === 'string' && delta.reasoning_content.length > 0
              ? delta.reasoning_content
              : typeof delta.reasoning === 'string' && delta.reasoning.length > 0
                ? delta.reasoning
                : null;

          if (reasoningDelta !== null) {
            closeActiveText();
            if (activeReasoningId === null) {
              activeReasoningId = `reasoning-${reasoningCounter++}`;
              controller.enqueue({ type: 'reasoning-start', id: activeReasoningId });
            }
            controller.enqueue({
              type: 'reasoning-delta',
              id: activeReasoningId,
              delta: reasoningDelta,
            });
          }

          if (typeof delta.content === 'string' && delta.content.length > 0) {
            closeActiveReasoning();
            if (activeTextId === null) {
              activeTextId = `text-${textCounter++}`;
              controller.enqueue({ type: 'text-start', id: activeTextId });
            }
            controller.enqueue({
              type: 'text-delta',
              id: activeTextId,
              delta: delta.content,
            });
          }

          if (Array.isArray(delta.tool_calls)) {
            closeActiveReasoning();
            closeActiveText();
            for (const rawTc of delta.tool_calls as Array<Record<string, unknown>>) {
              const idx = typeof rawTc.index === 'number' ? rawTc.index : toolCalls.size;
              let entry = toolCalls.get(idx);
              const fn =
                rawTc.function && typeof rawTc.function === 'object'
                  ? (rawTc.function as Record<string, unknown>)
                  : undefined;

              if (!entry) {
                const tcId =
                  typeof rawTc.id === 'string' && rawTc.id.trim()
                    ? rawTc.id.trim()
                    : `call_${idx}`;
                const toolName = typeof fn?.name === 'string' ? fn.name : '';
                entry = { id: tcId, toolName, args: '', started: false, ended: false };
                toolCalls.set(idx, entry);
              } else {
                if (typeof rawTc.id === 'string' && rawTc.id.trim()) {
                  entry.id = rawTc.id.trim();
                }
                if (typeof fn?.name === 'string' && fn.name) {
                  entry.toolName = fn.name;
                }
              }

              if (!entry.started && entry.toolName) {
                entry.started = true;
                controller.enqueue({
                  type: 'tool-input-start',
                  id: entry.id,
                  toolName: entry.toolName,
                });
                if (entry.args.length > 0) {
                  controller.enqueue({
                    type: 'tool-input-delta',
                    id: entry.id,
                    delta: entry.args,
                  });
                }
              }

              if (typeof fn?.arguments === 'string' && fn.arguments.length > 0) {
                entry.args += fn.arguments;
                if (entry.started) {
                  controller.enqueue({
                    type: 'tool-input-delta',
                    id: entry.id,
                    delta: fn.arguments,
                  });
                }
              }
            }
          }

          return false;
        };

        const reader = rawBody.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        let dataLines: string[] = [];

        const flushDataEvent = (): boolean => {
          if (dataLines.length === 0) return false;
          const payload = dataLines.join('\n').trim();
          dataLines = [];
          if (!payload) return false;
          return processChunkJson(payload);
        };

        const handleLine = (rawLine: string): boolean => {
          const line = rawLine.endsWith('\r') ? rawLine.slice(0, -1) : rawLine;
          if (line === '') {
            return flushDataEvent();
          }
          if (line.startsWith(RECEIPT_TRAILER_PREFIX)) {
            currentMeta = applyStreamReceiptTrailer(
              currentMeta,
              line.slice(RECEIPT_TRAILER_PREFIX.length).trim(),
            );
            return false;
          }
          if (line.startsWith(':')) {
            return false;
          }
          if (line.startsWith('data:')) {
            const rawData = line.slice(5);
            dataLines.push(rawData.startsWith(' ') ? rawData.slice(1) : rawData);
          }
          return false;
        };

        try {
          let doneSeen = false;
          for (;;) {
            const { value, done } = await reader.read();
            if (done) break;
            buffer += decoder.decode(value, { stream: true });

            let nl = buffer.indexOf('\n');
            while (nl !== -1) {
              const line = buffer.slice(0, nl);
              buffer = buffer.slice(nl + 1);
              if (handleLine(line)) {
                doneSeen = true;
                break;
              }
              nl = buffer.indexOf('\n');
            }
            if (doneSeen) break;
          }

          if (!doneSeen) {
            buffer += decoder.decode();
            if (buffer.length > 0) {
              for (const line of buffer.split(/\r?\n/)) {
                if (handleLine(line)) break;
              }
            }
            flushDataEvent();
          }

          closeActiveReasoning();
          closeActiveText();
          finalizeToolCalls();

          controller.enqueue({
            type: 'finish',
            usage,
            finishReason,
            providerMetadata: {
              wireseal: currentMeta,
            },
          });
          controller.close();
        } catch (err) {
          controller.enqueue({ type: 'error', error: err });
          controller.close();
        } finally {
          try {
            await reader.cancel();
          } catch {
            // Reader may already be closed
          }
          reader.releaseLock();
        }
      },
    });

    return {
      stream,
      request: { body },
      response: { headers: responseHeaders },
    };
  }
}
