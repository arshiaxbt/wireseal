// SPDX-License-Identifier: Apache-2.0
import {
  errorRecord,
  parseRetryAfter,
  streamErrorStatus,
  parseWiresealErrorContext,
  type WiresealErrorContext,
} from './gateway.js';
import { SseLineDecoder } from './sse.js';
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
  JSONObject,
  LanguageModelV3,
  LanguageModelV3CallOptions,
  LanguageModelV3Content,
  LanguageModelV3FinishReason,
  LanguageModelV3GenerateResult,
  LanguageModelV3Prompt,
  LanguageModelV3StreamPart,
  LanguageModelV3StreamResult,
  LanguageModelV3ToolResultOutput,
  LanguageModelV3Usage,
  SharedV3Warning,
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

function serializeToolResultOutput(output: LanguageModelV3ToolResultOutput): string {
  switch (output.type) {
    case 'text':
    case 'error-text':
      return output.value;
    case 'execution-denied':
      return output.reason ? `Tool execution denied: ${output.reason}` : 'Tool execution denied.';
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
  prompt: LanguageModelV3Prompt,
  warnings: SharedV3Warning[],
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
          // AI SDK v6 uses image/* for image URLs whose MIME type is unknown.
          const mediaType = part.mediaType.split(';', 1)[0]?.trim().toLowerCase() ?? '';
          const source = part.data instanceof URL ? part.data.href : part.data;
          if (
            !/^image\/(?:[a-z0-9.+-]+|\*)$/.test(mediaType) ||
            (typeof source === 'string' && /^data:/i.test(source) && !/^data:image\//i.test(source))
          ) {
            warnings.push({
              type: 'unsupported',
              feature: `file:${part.mediaType}`,
              details: 'Wireseal chat only accepts image files in user messages. This file was omitted.',
            });
            continue;
          }
          const url =
            typeof source === 'string' && /^(?:https?:\/\/|data:)/i.test(source)
              ? source
              : `data:${mediaType};base64,${typeof source === 'string' ? source : bytesToBase64(source)}`;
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
        } else if (part.type === 'file') {
          warnings.push({
            type: 'unsupported',
            feature: `file:${part.mediaType}`,
            details: 'Wireseal chat does not support files in assistant messages. This file was omitted.',
          });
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
        if (part.type !== 'tool-result') continue;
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

function mapFinishReason(raw: string | null | undefined): LanguageModelV3FinishReason {
  switch (raw) {
    case 'stop':
      return { unified: 'stop', raw: 'stop' };
    case 'error':
      return { unified: 'error', raw };
    case 'length':
      return { unified: 'length', raw: 'length' };
    case 'content_filter':
      return { unified: 'content-filter', raw: 'content_filter' };
    case 'tool_calls':
    case 'function_call':
      return { unified: 'tool-calls', raw };
    case null:
    case undefined:
      return { unified: 'other', raw: undefined };
    default:
      return { unified: 'other', raw };
  }
}

function suppressToolCalls(reason: LanguageModelV3FinishReason) {
  return reason.unified === 'error' || reason.unified === 'length' || reason.unified === 'content-filter';
}

function emptyUsage(): LanguageModelV3Usage {
  return {
    inputTokens: {
      total: undefined,
      noCache: undefined,
      cacheRead: undefined,
      cacheWrite: undefined,
    },
    outputTokens: {
      total: undefined,
      text: undefined,
      reasoning: undefined,
    },
  };
}

function parseUsage(raw: unknown): LanguageModelV3Usage {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return emptyUsage();
  }
  const u = raw as Record<string, unknown>;
  const inputTotal = typeof u.prompt_tokens === 'number' ? u.prompt_tokens : undefined;
  const outputTotal = typeof u.completion_tokens === 'number' ? u.completion_tokens : undefined;

  const promptDetails =
    u.prompt_tokens_details && typeof u.prompt_tokens_details === 'object'
      ? (u.prompt_tokens_details as Record<string, unknown>)
      : undefined;
  const completionDetails =
    u.completion_tokens_details && typeof u.completion_tokens_details === 'object'
      ? (u.completion_tokens_details as Record<string, unknown>)
      : undefined;

  const cacheRead =
    typeof promptDetails?.cached_tokens === 'number'
      ? promptDetails.cached_tokens
      : typeof u.cache_read_input_tokens === 'number'
        ? u.cache_read_input_tokens
        : undefined;
  const cacheWrite =
    typeof u.cache_creation_input_tokens === 'number'
      ? u.cache_creation_input_tokens
      : undefined;
  const noCache =
    inputTotal !== undefined
      ? Math.max(0, inputTotal - (cacheRead ?? 0) - (cacheWrite ?? 0))
      : undefined;

  const reasoningTokens =
    typeof completionDetails?.reasoning_tokens === 'number'
      ? completionDetails.reasoning_tokens
      : undefined;
  const textTokens =
    outputTotal !== undefined
      ? Math.max(0, outputTotal - (reasoningTokens ?? 0))
      : undefined;

  return {
    inputTokens: {
      total: inputTotal,
      noCache,
      cacheRead,
      cacheWrite,
    },
    outputTokens: {
      total: outputTotal,
      text: textTokens,
      reasoning: reasoningTokens,
    },
    raw: u as JSONObject,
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

interface ChatCompletion extends Record<string, unknown> {
  readonly id?: string;
  readonly created?: number;
  readonly model?: string;
  readonly choices: ReadonlyArray<{
    readonly message: {
      readonly content?: string | null;
      readonly reasoning_content?: string | null;
      readonly reasoning?: string | null;
      readonly tool_calls?: ReadonlyArray<{
        readonly id?: string;
        readonly function: { readonly name: string; readonly arguments?: string };
      }>;
    };
    readonly finish_reason?: string | null;
  }>;
}

type CompletionContext = Pick<
  WiresealProviderErrorOptions, 'url' | 'requestBodyValues' | 'responseHeaders'
>;

// Malformed JSON should use the same typed provider error as a missing
// envelope. Propagate transport and abort errors unchanged.
export async function readProviderJson(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch (error) {
    if (error instanceof SyntaxError) return null;
    throw error;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isChatCompletion(json: Record<string, unknown>): json is ChatCompletion {
  const choice: unknown = Array.isArray(json.choices) ? json.choices[0] : undefined;
  if (!isRecord(choice) || !isRecord(choice.message)) return false;
  if (json.id !== undefined && typeof json.id !== 'string') return false;
  if (json.model !== undefined && typeof json.model !== 'string') return false;
  if (json.created !== undefined && typeof json.created !== 'number') return false;
  if (choice.finish_reason != null && typeof choice.finish_reason !== 'string') return false;
  const { content, reasoning_content, reasoning, tool_calls } = choice.message;
  const text = [content, reasoning_content, reasoning];
  if (text.some((part) => part != null && typeof part !== 'string')) return false;
  if (tool_calls != null) {
    if (!Array.isArray(tool_calls)) return false;
    const ids = new Set<string>();
    for (const [i, tool] of tool_calls.entries()) {
      if (!isRecord(tool) || !isRecord(tool.function)) return false;
      const fn = tool.function;
      if (typeof fn.name !== 'string' || !fn.name.trim()) return false;
      if (fn.arguments !== undefined && typeof fn.arguments !== 'string') return false;
      if (tool.id !== undefined && typeof tool.id !== 'string') return false;
      const id = tool.id?.trim() || `call_${i}`;
      if (ids.has(id)) return false;
      ids.add(id);
    }
  }
  return text.some((part) => typeof part === 'string' && part.length > 0) ||
    (Array.isArray(tool_calls) && tool_calls.length > 0) || choice.finish_reason === 'content_filter';
}

function completionError(
  parsed: Record<string, unknown>,
  responseBody: string,
  context: CompletionContext,
): WiresealProviderError | undefined {
  if (!isMeaningfulErrorValue(parsed.error) && parsed.type !== 'error' && parsed.type !== 'response.failed') {
    return undefined;
  }
  const error = errorRecord(parsed);
  const detail = typeof parsed.error === 'string' ? parsed.error : error?.message;
  return new WiresealProviderError({
    ...context,
    message: typeof detail === 'string' && detail.trim() ? detail.trim() : 'Wireseal completion failed.',
    statusCode: streamErrorStatus(error),
    responseBody,
    data: parsed,
  });
}

/** JSON completions can also be returned when a gateway cannot stream. */
function parseCompletion(responseBody: string, context: CompletionContext): ChatCompletion {
  let data: unknown;
  try {
    data = JSON.parse(responseBody);
  } catch {
    // Report malformed JSON through the same provider error as a malformed envelope.
  }
  if (isRecord(data)) {
    const error = completionError(data, responseBody, context);
    if (error) throw error;
    if (isChatCompletion(data)) return data;
  }
  throw new WiresealProviderError({
    ...context,
    message: 'Wireseal returned an invalid chat completion. Expected choices[0].message.',
    statusCode: 502,
    responseBody,
    data,
  });
}

/**
 * Native Vercel AI SDK v6 (`LanguageModelV3`) implementation for Wireseal AI Gateway.
 *
 * Strictly stateless across calls: all request headers, SSE buffers, and `providerMetadata.wireseal`
 * objects are scoped exclusively to each `doGenerate` / `doStream` invocation.
 */
export class WiresealLanguageModel implements LanguageModelV3 {
  readonly specificationVersion = 'v3' as const;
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
    options: LanguageModelV3CallOptions,
    stream: boolean,
  ): {
    readonly url: string;
    readonly headers: Headers;
    readonly body: Record<string, unknown>;
    readonly warnings: SharedV3Warning[];
  } {
    const warnings: SharedV3Warning[] = [];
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
    const messages = convertPromptToOpenAiMessages(options.prompt, warnings);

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
        type: 'unsupported',
        feature: 'topK',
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
              ...(typeof tool.strict === 'boolean' ? { strict: tool.strict } : {}),
            },
          });
        } else {
          warnings.push({
            type: 'unsupported',
            feature: `tool:${tool.id}`,
            details: 'Provider tools are not supported on OpenAI-compatible chat route.',
          });
        }
      }
      if (openAiTools.length > 0) {
        body.tools = openAiTools;
      }
    }

    const choice = options.toolChoice;
    if ((choice?.type === 'required' && !body.tools) ||
        (choice?.type === 'tool' &&
          !options.tools?.some(t => t.type === 'function' && t.name === choice.toolName))) {
      throw new WiresealProviderError({
        message: 'toolChoice requires a compatible function in tools.',
        statusCode: 400,
        url: `${this.config.baseURL}/chat/completions`,
        responseBody: '',
      });
    }
    if (choice && body.tools) {
      switch (choice.type) {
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
            function: { name: choice.toolName },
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

  async doGenerate(options: LanguageModelV3CallOptions): Promise<LanguageModelV3GenerateResult> {
    options.abortSignal?.throwIfAborted();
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
    const responseText = await response.text();
    options.abortSignal?.throwIfAborted();
    const json = parseCompletion(responseText, {
      url, requestBodyValues: body, responseHeaders,
    });
    const choice = json.choices[0]!;
    const { message } = choice;
    const content: LanguageModelV3Content[] = [];

    const reasoningText = message.reasoning_content || message.reasoning;
    if (reasoningText) {
      content.push({
        type: 'reasoning',
        text: reasoningText,
      });
    }

    if (message.content) {
      content.push({
        type: 'text',
        text: message.content,
      });
    }

    const finishReason = mapFinishReason(choice.finish_reason);
    const tools = suppressToolCalls(finishReason) ? [] : message.tool_calls ?? [];
    for (const [i, tc] of tools.entries()) {
      content.push({
        type: 'tool-call',
        toolCallId: tc.id?.trim() || `call_${i}`,
        toolName: tc.function.name.trim(),
        input: tc.function.arguments ?? '{}',
      });
    }

    const usage = parseUsage(json.usage);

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

  async doStream(options: LanguageModelV3CallOptions): Promise<LanguageModelV3StreamResult> {
    options.abortSignal?.throwIfAborted();
    const { url, headers, body, warnings } = this.buildRequest(options, true);
    const abort = new AbortController();
    const signal = options.abortSignal && typeof AbortSignal.any === 'function'
      ? AbortSignal.any([options.abortSignal, abort.signal])
      : options.abortSignal ?? abort.signal;
    const response = await this.config.fetchImpl(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal,
    });

    if (!response.ok) {
      await throwResponseError(response, url, body);
    }

    const initialMeta = extractWiresealProviderMetadata(response.headers);
    const responseHeaders = headersToRecord(response.headers);
    const context = { url, requestBodyValues: body, responseHeaders };
    const mediaType = response.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase();
    const includeRawChunks = options.includeRawChunks === true;
    const reader = response.body?.getReader();
    let released = false;
    let cancelled = false;
    let drainTimer: ReturnType<typeof setTimeout> | undefined;

    const releaseReader = (reason?: unknown) => {
      if (drainTimer !== undefined) clearTimeout(drainTimer);
      if (!reader || released) return;
      released = true;
      void reader.cancel(reason).catch(() => {});
      reader.releaseLock();
    };

    async function* readParts(): AsyncGenerator<LanguageModelV3StreamPart> {
      // Strictly per-stream local state — zero shared mutable state across concurrent streams
      let currentMeta: WiresealProviderMetadata = initialMeta;
      let finishReason: LanguageModelV3FinishReason = { unified: 'other', raw: undefined };
      let usage: LanguageModelV3Usage = emptyUsage();
      let metadataSent = false;
      let streamErrored = false;
      let sawChoice = false;
      let sawTerminal = false;
      let drainBytes = 65_536;
      let drainLines = 64;
      let drainDeadline = 0;
      let activeTextId: string | null = null;
      let activeReasoningId: string | null = null;
      let textCounter = 0;
      let reasoningCounter = 0;

      const toolCalls = new Map<
        number,
        { id: string; sourceId: string; toolName: string; args: string; started: boolean; ended: boolean }
      >();
      const toolIndexes = new Map<string, number>();
      let freeIndex = 0;
      const invalidTool = () => new WiresealProviderError({
        ...context, message: 'Wireseal returned inconsistent tool call identifiers.',
        statusCode: 502, responseBody: '',
      });

      // Only queue the parts produced by one SSE event. A transport
      // chunk may contain many more events than the consumer has requested.
      const pending: LanguageModelV3StreamPart[] = [];
      yield { type: 'stream-start', warnings };

      const closeActiveText = () => {
        if (activeTextId !== null) {
          pending.push({ type: 'text-end', id: activeTextId });
          activeTextId = null;
        }
      };

      const closeActiveReasoning = () => {
        if (activeReasoningId !== null) {
          pending.push({ type: 'reasoning-end', id: activeReasoningId });
          activeReasoningId = null;
        }
      };

      const finalizeToolCalls = (emit = true) => {
        for (const tc of toolCalls.values()) {
          if (tc.started && !tc.ended) {
            pending.push({ type: 'tool-input-end', id: tc.id });
            tc.ended = true;
          }
          if (emit && tc.started) {
            pending.push({
              type: 'tool-call',
              toolCallId: tc.id,
              toolName: tc.toolName,
              input: tc.args || '{}',
            });
          }
        }
        toolCalls.clear();
      };

      const processChunkJson = (payload: string, complete = false): boolean => {
        if (payload === '[DONE]') {
          sawTerminal = true;
          return true;
        }

        if (streamErrored) return false;
        let parsed: Record<string, unknown>;
        if (complete) {
          sawTerminal = true;
          parsed = parseCompletion(payload, context);
        } else {
          try {
            const raw: unknown = JSON.parse(payload);
            if (!isRecord(raw)) return false;
            parsed = raw;
          } catch {
            return false;
          }
        }
        if (includeRawChunks) pending.push({ type: 'raw', rawValue: parsed });

        const error = complete ? undefined : completionError(parsed, payload, context);
        if (error) {
          closeActiveReasoning();
          closeActiveText();
          finalizeToolCalls(false);
          streamErrored = true;
          // A receipt can follow an application error. Keep one bounded drain
          // even if the transport never closes or keeps sending comments.
          drainDeadline = Date.now() + 250;
          drainTimer = setTimeout(releaseReader, 250);
          finishReason = { unified: 'error', raw: undefined };
          pending.push({ type: 'error', error });
          return false;
        }

        if (!metadataSent && (parsed.id || parsed.model)) {
          metadataSent = true;
          pending.push({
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

        const choice: unknown = Array.isArray(parsed.choices) ? parsed.choices[0] : undefined;
        if (!isRecord(choice)) return false;

        if (typeof choice.finish_reason === 'string' && choice.finish_reason.length > 0) {
          sawTerminal = true;
          // An extra stop frame cannot turn an incomplete call into a runnable tool.
          if (!suppressToolCalls(finishReason)) finishReason = mapFinishReason(choice.finish_reason);
          if (choice.finish_reason === 'content_filter' || choice.finish_reason === 'error') sawChoice = true;
        }

        const delta = complete ? choice.message : choice.delta;
        if (!isRecord(delta)) return false;

        const reasoningDelta =
          typeof delta.reasoning_content === 'string' && delta.reasoning_content.length > 0
            ? delta.reasoning_content
            : typeof delta.reasoning === 'string' && delta.reasoning.length > 0
              ? delta.reasoning
              : null;

        if (reasoningDelta !== null) {
          sawChoice = true;
          closeActiveText();
          if (activeReasoningId === null) {
            activeReasoningId = `reasoning-${reasoningCounter++}`;
            pending.push({ type: 'reasoning-start', id: activeReasoningId });
          }
          pending.push({
            type: 'reasoning-delta',
            id: activeReasoningId,
            delta: reasoningDelta,
          });
        }

        if (typeof delta.content === 'string' && delta.content.length > 0) {
          sawChoice = true;
          closeActiveReasoning();
          if (activeTextId === null) {
            activeTextId = `text-${textCounter++}`;
            pending.push({ type: 'text-start', id: activeTextId });
          }
          pending.push({
            type: 'text-delta',
            id: activeTextId,
            delta: delta.content,
          });
        }

        if (Array.isArray(delta.tool_calls)) {
          closeActiveReasoning();
          closeActiveText();
          for (const rawTc of delta.tool_calls) {
            if (!isRecord(rawTc)) continue;
            const fn = isRecord(rawTc.function) ? rawTc.function : undefined;
            const sourceId = typeof rawTc.id === 'string' ? rawTc.id.trim() : '';
            const name = typeof fn?.name === 'string' ? fn.name.trim() : '';
            const knownIndex = sourceId ? toolIndexes.get(sourceId) : undefined;
            let idx = knownIndex;
            if (rawTc.index !== undefined && rawTc.index !== null) {
              const supplied = rawTc.index;
              if (typeof supplied !== 'number' || !Number.isSafeInteger(supplied) || supplied < 0 ||
                  (knownIndex !== undefined && supplied !== knownIndex)) throw invalidTool();
              idx = supplied;
            }
            if (idx === undefined && !name && toolCalls.size) {
              // A missing index can continue a sole unnamed ID. Never
              // attribute anonymous arguments to one of several parallel tools.
              const sole = toolCalls.size === 1 ? toolCalls.entries().next().value : undefined;
              if (!sourceId && !sole) throw invalidTool();
              if (sole && (!sourceId || !sole[1].sourceId)) idx = sole[0];
            }
            if (idx === undefined) {
              while (toolCalls.has(freeIndex)) freeIndex++;
              idx = freeIndex++;
            }

            let entry = toolCalls.get(idx);
            if (!entry) {
              const id = sourceId || `call_${idx}`;
              if (toolIndexes.has(id)) throw invalidTool();
              entry = { id, sourceId, toolName: name, args: '', started: false, ended: false };
              toolCalls.set(idx, entry);
              toolIndexes.set(id, idx);
            } else {
              if (sourceId && entry.sourceId && entry.sourceId !== sourceId) throw invalidTool();
              if (name && entry.toolName && name !== entry.toolName) throw invalidTool();
              if (sourceId) {
                entry.sourceId = sourceId;
                // Keep the emitted ID stable when the wire ID arrives late.
                if (!entry.started) entry.id = sourceId;
                toolIndexes.set(sourceId, idx);
              }
              if (name) entry.toolName = name;
            }

            if (!entry.started && entry.toolName) {
              sawChoice = true;
              entry.started = true;
              pending.push({
                type: 'tool-input-start',
                id: entry.id,
                toolName: entry.toolName,
              });
              if (entry.args.length > 0) {
                pending.push({
                  type: 'tool-input-delta',
                  id: entry.id,
                  delta: entry.args,
                });
              }
            }

            if (typeof fn?.arguments === 'string' && fn.arguments.length > 0) {
              entry.args += fn.arguments;
              if (entry.started) {
                pending.push({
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

      const decoder = new SseLineDecoder();
      let dataLines: string[] = [];
      const jsonLines: string[] = [];
      let jsonFallback = mediaType === 'application/json' || mediaType?.endsWith('+json');
      let sawData = false;

      const flushDataEvent = (): boolean => {
        if (dataLines.length === 0) return false;
        const payload = dataLines.join('\n').trim();
        dataLines = [];
        if (!payload) return false;
        return processChunkJson(payload);
      };

      const handleLine = (line: string): boolean => {
        if (streamErrored) {
          if (--drainLines < 0 || line.length > 65_536 || Date.now() >= drainDeadline) return true;
          if (line.startsWith(RECEIPT_TRAILER_PREFIX)) {
            currentMeta = applyStreamReceiptTrailer(currentMeta, line.slice(RECEIPT_TRAILER_PREFIX.length).trim());
            return true;
          }
          return line.startsWith('data:') && line.slice(5).trim() === '[DONE]';
        }
        if (jsonFallback || (!sawData && line.trimStart().startsWith('{'))) {
          jsonFallback = true;
          jsonLines.push(line);
          return false;
        }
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
          sawData = true;
          const rawData = line.slice(5);
          dataLines.push(rawData.startsWith(' ') ? rawData.slice(1) : rawData);
        }
        return false;
      };

      try {
        if (reader) {
          read: for (;;) {
            if (streamErrored && (released || drainBytes <= 0 || Date.now() >= drainDeadline)) break;
            const { value, done } = await reader.read();
            if (cancelled) return;
            const bytes = streamErrored ? value?.subarray(0, drainBytes) : value;
            if (streamErrored && bytes) drainBytes -= bytes.length;
            for (const line of decoder.decode(bytes)) {
              if (handleLine(line)) break read;
              if (pending.length) {
                yield* pending;
                pending.length = 0;
              }
            }
            if (done) {
              if (jsonFallback) processChunkJson(jsonLines.join('\n'), true);
              else flushDataEvent();
              break;
            }
          }
        }
        if (!sawChoice && !streamErrored) {
          throw new WiresealProviderError({
            ...context,
            message: 'Wireseal stream ended without a chat completion.',
            statusCode: 502,
            responseBody: '',
          });
        }
        closeActiveReasoning();
        closeActiveText();
        if (toolCalls.size && !sawTerminal && !streamErrored) {
          throw new WiresealProviderError({
            ...context, message: 'Wireseal stream ended before the tool call was complete.',
            statusCode: 502, responseBody: '',
          });
        }
        finalizeToolCalls(!suppressToolCalls(finishReason));
      } catch (error) {
        if (cancelled) return;
        closeActiveReasoning();
        closeActiveText();
        finalizeToolCalls(false);
        if (!streamErrored) pending.push({ type: 'error', error });
        finishReason = { unified: 'error', raw: undefined };
      } finally {
        void releaseReader();
      }

      yield* pending;
      yield {
        type: 'finish',
        usage,
        finishReason,
        providerMetadata: { wireseal: currentMeta },
      };
    }

    const parts = readParts();
    const caller = options.abortSignal;
    let onAbort: (() => void) | undefined;
    const detach = () => {
      if (onAbort) caller?.removeEventListener('abort', onAbort);
      onAbort = undefined;
    };
    const cancel = (reason?: unknown) => {
      if (cancelled) return;
      cancelled = true;
      detach();
      // Interrupt read() directly. Iterator.return() alone waits for it.
      releaseReader(reason);
      abort.abort(reason);
      void parts.return(undefined).catch(() => {});
    };
    const stream = new ReadableStream<LanguageModelV3StreamPart>({
      start(controller) {
        if (!caller) return;
        // Fetch cancellation alone cannot retract parts buffered in a decoded SSE event.
        onAbort = () => {
          cancel(caller.reason);
          controller.error(caller.reason);
        };
        if (caller.aborted) onAbort();
        else caller.addEventListener('abort', onAbort, { once: true });
      },
      async pull(controller) {
        const part = await parts.next();
        if (cancelled) return;
        if (!part.done) controller.enqueue(part.value);
        if (part.done || part.value.type === 'finish') {
          detach();
          controller.close();
        }
      },
      cancel,
    }, { highWaterMark: 0 });

    return {
      stream,
      request: { body },
      response: { headers: responseHeaders },
    };
  }
}
