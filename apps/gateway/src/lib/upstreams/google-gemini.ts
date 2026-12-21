import {
  extractUpstreamRequestId,
  parseRetryAfterSeconds,
  SecurityPolicyError,
  UpstreamHttpError,
  type NormalizedChatRequest,
  type NormalizedMessage,
  type NormalizedToolCall,
  type OpenAiChatCompletion,
  type UpstreamInvocationResult,
} from './types.js';

const DEFAULT_GEMINI_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta';

/**
 * FAIL-CLOSED security rule:
 * Google API keys MUST be transmitted EXCLUSIVELY via the `x-goog-api-key` HTTP header.
 * Any `?key=` or `&key=` query parameter anywhere in the URL throws immediately before fetch().
 */
export function assertNoGoogleKeyInUrl(url: string): void {
  if (/[?&]key=/i.test(url)) {
    throw new SecurityPolicyError(
      'Google API keys must never be passed via URL query parameters; use x-goog-api-key header exclusively',
      'GOOGLE_KEY_IN_URL_FORBIDDEN',
    );
  }
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new SecurityPolicyError(`Invalid Google Gemini upstream URL: ${url}`, 'INVALID_UPSTREAM_URL');
  }
  for (const [paramName] of parsed.searchParams.entries()) {
    if (paramName.toLowerCase() === 'key') {
      throw new SecurityPolicyError(
        'Google API keys must never be passed via URL query parameters; use x-goog-api-key header exclusively',
        'GOOGLE_KEY_IN_URL_FORBIDDEN',
      );
    }
  }
}

export function buildGoogleGeminiUrl(options: {
  readonly baseUrl?: string;
  readonly upstreamModelId: string;
  readonly stream: boolean;
}): string {
  const rawBase = (options.baseUrl?.trim() || DEFAULT_GEMINI_BASE_URL).replace(/\/+$/, '');
  assertNoGoogleKeyInUrl(rawBase);

  const method = options.stream ? 'streamGenerateContent?alt=sse' : 'generateContent';
  const url = `${rawBase}/models/${encodeURIComponent(options.upstreamModelId)}:${method}`;
  assertNoGoogleKeyInUrl(url);
  return url;
}

interface GeminiPart {
  text?: string;
  thought?: boolean;
  inlineData?: { mimeType: string; data: string };
  functionCall?: { name: string; args: Record<string, unknown> };
  functionResponse?: { name: string; response: Record<string, unknown> };
}

interface GeminiContent {
  role: 'user' | 'model';
  parts: GeminiPart[];
}

function parseDataUrl(url: string): { mimeType: string; data: string } | null {
  const match = /^data:([^;,]+);base64,(.+)$/i.exec(url);
  if (!match || !match[1] || !match[2]) return null;
  return { mimeType: match[1], data: match[2] };
}

function safeJsonParseObject(raw: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return { value: parsed };
  } catch {
    return { raw };
  }
}

function toGeminiPayload(request: NormalizedChatRequest): Record<string, unknown> {
  const systemParts: GeminiPart[] = [];
  const contents: GeminiContent[] = [];
  const toolNameByCallId = new Map<string, string>();

  for (const msg of request.messages) {
    if (msg.role === 'system' || msg.role === 'developer') {
      const text = extractMessageText(msg);
      if (text) {
        systemParts.push({ text });
      }
      continue;
    }

    if (msg.role === 'assistant') {
      const parts: GeminiPart[] = [];
      if (typeof msg.content === 'string' && msg.content.length > 0) {
        parts.push({ text: msg.content });
      } else if (Array.isArray(msg.content)) {
        for (const p of msg.content) {
          if (p.type === 'text') parts.push({ text: p.text });
        }
      }
      if (msg.tool_calls) {
        for (const tc of msg.tool_calls) {
          toolNameByCallId.set(tc.id, tc.function.name);
          parts.push({
            functionCall: {
              name: tc.function.name,
              args: safeJsonParseObject(tc.function.arguments),
            },
          });
        }
      }
      if (parts.length > 0) {
        contents.push({ role: 'model', parts });
      }
      continue;
    }

    if (msg.role === 'tool') {
      const name = msg.name || (msg.tool_call_id ? toolNameByCallId.get(msg.tool_call_id) : undefined) || 'tool';
      const contentText = extractMessageText(msg);
      contents.push({
        role: 'user',
        parts: [
          {
            functionResponse: {
              name,
              response: safeJsonParseObject(contentText),
            },
          },
        ],
      });
      continue;
    }

    // user message
    const parts: GeminiPart[] = [];
    if (typeof msg.content === 'string') {
      parts.push({ text: msg.content });
    } else if (Array.isArray(msg.content)) {
      for (const p of msg.content) {
        if (p.type === 'text') {
          parts.push({ text: p.text });
        } else if (p.type === 'image_url') {
          const inline = parseDataUrl(p.image_url.url);
          if (inline) {
            parts.push({ inlineData: inline });
          } else {
            parts.push({ text: `[image:${p.image_url.url}]` });
          }
        }
      }
    }
    if (parts.length > 0) {
      contents.push({ role: 'user', parts });
    }
  }

  const payload: Record<string, unknown> = { contents };
  if (systemParts.length > 0) {
    payload.systemInstruction = { parts: systemParts };
  }

  const generationConfig: Record<string, unknown> = {};
  if (request.temperature !== undefined) generationConfig.temperature = request.temperature;
  if (request.top_p !== undefined) generationConfig.topP = request.top_p;
  if (request.max_tokens !== undefined) generationConfig.maxOutputTokens = request.max_tokens;
  if (request.stop !== undefined) {
    generationConfig.stopSequences = Array.isArray(request.stop) ? request.stop : [request.stop];
  }
  if (request.reasoning_effort !== undefined) {
    const budget =
      request.reasoning_effort === 'high'
        ? 8192
        : request.reasoning_effort === 'medium'
          ? 4096
          : 1024;
    generationConfig.thinkingConfig = { thinkingBudget: budget, includeThoughts: true };
  }
  if (Object.keys(generationConfig).length > 0) {
    payload.generationConfig = generationConfig;
  }

  if (request.tools && request.tools.length > 0) {
    payload.tools = [
      {
        functionDeclarations: request.tools.map((t) => ({
          name: t.function.name,
          ...(t.function.description ? { description: t.function.description } : {}),
          ...(t.function.parameters ? { parameters: t.function.parameters } : {}),
        })),
      },
    ];
  }

  return payload;
}

function extractMessageText(msg: NormalizedMessage): string {
  if (typeof msg.content === 'string') return msg.content;
  if (Array.isArray(msg.content)) {
    return msg.content
      .filter((p): p is { readonly type: 'text'; readonly text: string } => p.type === 'text')
      .map((p) => p.text)
      .join('\n');
  }
  return '';
}

interface GeminiResponsePayload {
  readonly candidates?: ReadonlyArray<{
    readonly content?: {
      readonly parts?: readonly GeminiPart[];
    };
    readonly finishReason?: string;
  }>;
  readonly usageMetadata?: {
    readonly promptTokenCount?: number;
    readonly candidatesTokenCount?: number;
    readonly totalTokenCount?: number;
  };
}

function mapGeminiFinishReason(reason: string | undefined, hasToolCalls: boolean): string {
  if (hasToolCalls) return 'tool_calls';
  switch (reason) {
    case 'MAX_TOKENS':
      return 'length';
    case 'SAFETY':
    case 'RECITATION':
      return 'content_filter';
    default:
      return 'stop';
  }
}

function geminiToOpenAiCompletion(
  raw: GeminiResponsePayload,
  servedModelId: string,
  nowSec: number,
): OpenAiChatCompletion {
  const candidate = raw.candidates?.[0];
  const parts = candidate?.content?.parts ?? [];
  let text = '';
  let reasoning = '';
  const toolCalls: NormalizedToolCall[] = [];

  for (const part of parts) {
    if (part.thought && typeof part.text === 'string') {
      reasoning += part.text;
    } else if (typeof part.text === 'string') {
      text += part.text;
    }
    if (part.functionCall) {
      toolCalls.push({
        id: `call_gem_${toolCalls.length}`,
        type: 'function',
        function: {
          name: part.functionCall.name,
          arguments: JSON.stringify(part.functionCall.args ?? {}),
        },
      });
    }
  }

  const promptTokens = raw.usageMetadata?.promptTokenCount ?? 0;
  const completionTokens = raw.usageMetadata?.candidatesTokenCount ?? 0;

  return {
    id: `chatcmpl_gem_${nowSec}`,
    object: 'chat.completion',
    created: nowSec,
    model: servedModelId,
    choices: [
      {
        index: 0,
        message: {
          role: 'assistant',
          content: text.length > 0 ? text : toolCalls.length > 0 ? null : '',
          ...(reasoning.length > 0 ? { reasoning_content: reasoning } : {}),
          ...(toolCalls.length > 0 ? { tool_calls: toolCalls } : {}),
        },
        finish_reason: mapGeminiFinishReason(candidate?.finishReason, toolCalls.length > 0),
      },
    ],
    usage: {
      prompt_tokens: promptTokens,
      completion_tokens: completionTokens,
      total_tokens: raw.usageMetadata?.totalTokenCount ?? promptTokens + completionTokens,
    },
  };
}

function geminiSseToOpenAiSseStream(
  source: ReadableStream<Uint8Array>,
  servedModelId: string,
  nowSec: number,
): ReadableStream<Uint8Array> {
  const decoder = new TextDecoder();
  const encoder = new TextEncoder();
  const chunkId = `chatcmpl_gem_${nowSec}`;
  let buffer = '';
  let toolCounter = 0;

  const transform = new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      buffer += decoder.decode(chunk, { stream: true });
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? '';

      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed.startsWith('data:')) continue;
        const dataStr = trimmed.slice(5).trim();
        if (!dataStr || dataStr === '[DONE]') continue;

        try {
          const parsed = JSON.parse(dataStr) as GeminiResponsePayload;
          const candidate = parsed.candidates?.[0];
          const parts = candidate?.content?.parts ?? [];
          let text = '';
          let reasoning = '';
          const toolCalls: Array<Record<string, unknown>> = [];

          for (const part of parts) {
            if (part.thought && typeof part.text === 'string') {
              reasoning += part.text;
            } else if (typeof part.text === 'string') {
              text += part.text;
            }
            if (part.functionCall) {
              const idx = toolCounter++;
              toolCalls.push({
                index: idx,
                id: `call_gem_${idx}`,
                type: 'function',
                function: {
                  name: part.functionCall.name,
                  arguments: JSON.stringify(part.functionCall.args ?? {}),
                },
              });
            }
          }

          const delta: Record<string, unknown> = {};
          if (text) delta.content = text;
          if (reasoning) delta.reasoning_content = reasoning;
          if (toolCalls.length > 0) delta.tool_calls = toolCalls;

          const finishReason = candidate?.finishReason
            ? mapGeminiFinishReason(candidate.finishReason, toolCalls.length > 0)
            : null;

          const openAiChunk: Record<string, unknown> = {
            id: chunkId,
            object: 'chat.completion.chunk',
            created: nowSec,
            model: servedModelId,
            choices: [
              {
                index: 0,
                delta,
                finish_reason: finishReason,
              },
            ],
          };

          if (parsed.usageMetadata) {
            const p = parsed.usageMetadata.promptTokenCount ?? 0;
            const c = parsed.usageMetadata.candidatesTokenCount ?? 0;
            openAiChunk.usage = {
              prompt_tokens: p,
              completion_tokens: c,
              total_tokens: parsed.usageMetadata.totalTokenCount ?? p + c,
            };
          }

          controller.enqueue(encoder.encode(`data: ${JSON.stringify(openAiChunk)}\n\n`));
        } catch {
          // ignore malformed SSE data line
        }
      }
    },
    flush(controller) {
      controller.enqueue(encoder.encode('data: [DONE]\n\n'));
    },
  });

  return source.pipeThrough(transform);
}

export interface InvokeGoogleGeminiOptions {
  readonly upstreamModelId: string;
  readonly servedModelId: string;
  readonly request: NormalizedChatRequest;
  readonly apiKey: string;
  readonly baseUrlOverride?: string;
  readonly fetchImpl: typeof globalThis.fetch;
  readonly nowMs: number;
}

export async function invokeGoogleGemini(
  options: InvokeGoogleGeminiOptions,
): Promise<UpstreamInvocationResult> {
  if (!options.apiKey || !options.apiKey.trim()) {
    throw new UpstreamHttpError({
      status: 401,
      message: 'Google AI Studio route requires a user BYOK API key via X-Provider-Key',
      provider: 'google-ai-studio',
      code: 'missing_google_api_key',
    });
  }

  const url = buildGoogleGeminiUrl({
    baseUrl: options.baseUrlOverride,
    upstreamModelId: options.upstreamModelId,
    stream: options.request.stream,
  });

  // Final fail-closed assertion immediately prior to fetch()
  assertNoGoogleKeyInUrl(url);

  let response: Response;
  try {
    response = await options.fetchImpl(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': options.apiKey.trim(),
      },
      body: JSON.stringify(toGeminiPayload(options.request)),
    });
  } catch (err) {
    throw new UpstreamHttpError({
      status: 503,
      message:
        err instanceof Error
          ? `Google Gemini network error: ${err.message}`
          : 'Google Gemini network error',
      provider: 'google-ai-studio',
      retryAfterSeconds: 15,
    });
  }

  const upstreamRequestId = extractUpstreamRequestId(response.headers);

  if (!response.ok) {
    const retryAfter = parseRetryAfterSeconds(response.headers.get('retry-after'));
    let message = `Google Gemini returned HTTP ${response.status}`;
    try {
      const bodyText = await response.text();
      if (bodyText) {
        const parsed = JSON.parse(bodyText) as { error?: { message?: string } };
        if (parsed.error?.message) {
          message = parsed.error.message;
        }
      }
    } catch {
      // ignore
    }

    throw new UpstreamHttpError({
      status:
        response.status === 429
          ? 429
          : response.status === 502
            ? 502
            : response.status >= 500
              ? 503
              : response.status,
      message,
      provider: 'google-ai-studio',
      retryAfterSeconds: retryAfter ?? (response.status === 429 ? 30 : 15),
    });
  }

  const nowSec = Math.floor(options.nowMs / 1000);

  if (options.request.stream) {
    if (!response.body) {
      throw new UpstreamHttpError({
        status: 502,
        message: 'Google Gemini returned empty stream body',
        provider: 'google-ai-studio',
      });
    }
    return {
      stream: true,
      body: geminiSseToOpenAiSseStream(response.body, options.servedModelId, nowSec),
      upstreamRequestId,
    };
  }

  const json = (await response.json()) as GeminiResponsePayload;
  return {
    stream: false,
    completion: geminiToOpenAiCompletion(json, options.servedModelId, nowSec),
    upstreamRequestId,
  };
}
