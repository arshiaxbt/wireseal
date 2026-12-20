import { isCardFreeCloudflareSlug } from '@wireseal/shared';
import type { WorkersAiBindingLike } from '../../env.js';
import {
  SecurityPolicyError,
  UpstreamHttpError,
  type NormalizedChatRequest,
  type NormalizedToolCall,
  type OpenAiChatCompletion,
  type UpstreamInvocationResult,
} from './types.js';

const PAID_GATED_CF_SLUG_PATTERN = /(deepseek-v4|glm-5\.3)/i;

/**
 * Fail-closed verification that a Cloudflare Workers AI slug is strictly card-free.
 * Paid-gated slugs (e.g., deepseek-v4*, glm-5.3*) are NEVER routed on card-free CF accounts.
 */
export function assertCardFreeCloudflareSlug(upstreamModelId: string): void {
  const normalized = upstreamModelId.trim();
  if (PAID_GATED_CF_SLUG_PATTERN.test(normalized) || !isCardFreeCloudflareSlug(normalized)) {
    throw new SecurityPolicyError(
      `Cloudflare Workers AI slug "${normalized}" is not on the Zero-Card card-free allowlist`,
      'CF_WORKERS_AI_CARD_FREE_ONLY',
    );
  }
}

interface WorkersAiLegacyResponse {
  readonly response?: string;
  readonly reasoning?: string;
  readonly tool_calls?: ReadonlyArray<{
    readonly id?: string;
    readonly name?: string;
    readonly arguments?: unknown;
    readonly function?: { readonly name: string; readonly arguments: string };
  }>;
  readonly usage?: {
    readonly prompt_tokens?: number;
    readonly completion_tokens?: number;
    readonly total_tokens?: number;
  };
}

function normalizeToolCalls(
  rawToolCalls: WorkersAiLegacyResponse['tool_calls'],
): NormalizedToolCall[] | undefined {
  if (!rawToolCalls || rawToolCalls.length === 0) return undefined;
  return rawToolCalls.map((tc, index) => {
    const name = tc.function?.name ?? tc.name ?? 'tool';
    const rawArgs = tc.function?.arguments ?? tc.arguments ?? {};
    const argsStr = typeof rawArgs === 'string' ? rawArgs : JSON.stringify(rawArgs);
    return {
      id: tc.id || `call_cf_${index}`,
      type: 'function',
      function: {
        name,
        arguments: argsStr,
      },
    };
  });
}

function normalizeWorkersAiResponse(
  raw: unknown,
  servedModelId: string,
  nowSec: number,
): OpenAiChatCompletion {
  if (raw && typeof raw === 'object' && Array.isArray((raw as { choices?: unknown }).choices)) {
    const asOpenAi = raw as OpenAiChatCompletion;
    return {
      ...asOpenAi,
      id: asOpenAi.id || `chatcmpl_cf_${nowSec}`,
      object: 'chat.completion',
      created: asOpenAi.created || nowSec,
      model: servedModelId,
    };
  }

  const legacy = (raw ?? {}) as WorkersAiLegacyResponse;
  const toolCalls = normalizeToolCalls(legacy.tool_calls);
  const promptTokens = legacy.usage?.prompt_tokens ?? 0;
  const completionTokens = legacy.usage?.completion_tokens ?? 0;

  return {
    id: `chatcmpl_cf_${nowSec}`,
    object: 'chat.completion',
    created: nowSec,
    model: servedModelId,
    choices: [
      {
        index: 0,
        message: {
          role: 'assistant',
          content: legacy.response ?? (toolCalls ? null : ''),
          ...(legacy.reasoning ? { reasoning_content: legacy.reasoning } : {}),
          ...(toolCalls ? { tool_calls: toolCalls } : {}),
        },
        finish_reason: toolCalls ? 'tool_calls' : 'stop',
      },
    ],
    usage: {
      prompt_tokens: promptTokens,
      completion_tokens: completionTokens,
      total_tokens: legacy.usage?.total_tokens ?? promptTokens + completionTokens,
    },
  };
}

/**
 * Normalizes Workers AI SSE streams (which may emit either OpenAI-shaped chunks or
 * legacy `{ "response": "..." }` chunks) into strictly valid OpenAI Chat Completion SSE.
 */
function normalizeWorkersAiSseStream(
  source: ReadableStream<Uint8Array>,
  servedModelId: string,
  nowSec: number,
): ReadableStream<Uint8Array> {
  const decoder = new TextDecoder();
  const encoder = new TextEncoder();
  const chunkId = `chatcmpl_cf_${nowSec}`;
  let buffer = '';
  let sentDone = false;

  const transform = new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      buffer += decoder.decode(chunk, { stream: true });
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? '';

      for (const line of lines) {
        const trimmed = line.trim();
        if (!trimmed || !trimmed.startsWith('data:')) {
          continue;
        }
        const dataStr = trimmed.slice(5).trim();
        if (dataStr === '[DONE]') {
          sentDone = true;
          controller.enqueue(encoder.encode('data: [DONE]\n\n'));
          continue;
        }
        try {
          const parsed = JSON.parse(dataStr) as Record<string, unknown>;
          if (Array.isArray(parsed.choices)) {
            parsed.model = servedModelId;
            controller.enqueue(encoder.encode(`data: ${JSON.stringify(parsed)}\n\n`));
          } else {
            const deltaText = typeof parsed.response === 'string' ? parsed.response : '';
            const reasoning =
              typeof parsed.reasoning === 'string' ? parsed.reasoning : undefined;
            const openAiChunk: Record<string, unknown> = {
              id: chunkId,
              object: 'chat.completion.chunk',
              created: nowSec,
              model: servedModelId,
              choices: [
                {
                  index: 0,
                  delta: {
                    ...(deltaText ? { content: deltaText } : {}),
                    ...(reasoning ? { reasoning_content: reasoning } : {}),
                  },
                  finish_reason: null,
                },
              ],
            };
            if (parsed.usage && typeof parsed.usage === 'object') {
              openAiChunk.usage = parsed.usage;
            }
            controller.enqueue(encoder.encode(`data: ${JSON.stringify(openAiChunk)}\n\n`));
          }
        } catch {
          // Skip malformed SSE frames safely without terminating stream
        }
      }
    },
    flush(controller) {
      if (buffer.trim().startsWith('data:')) {
        const dataStr = buffer.trim().slice(5).trim();
        if (dataStr === '[DONE]') {
          sentDone = true;
          controller.enqueue(encoder.encode('data: [DONE]\n\n'));
        }
      }
      if (!sentDone) {
        const stopChunk = {
          id: chunkId,
          object: 'chat.completion.chunk',
          created: nowSec,
          model: servedModelId,
          choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
        };
        controller.enqueue(encoder.encode(`data: ${JSON.stringify(stopChunk)}\n\n`));
        controller.enqueue(encoder.encode('data: [DONE]\n\n'));
      }
    },
  });

  return source.pipeThrough(transform);
}

export async function invokeCloudflareWorkersAi(options: {
  readonly ai: WorkersAiBindingLike;
  readonly upstreamModelId: string;
  readonly servedModelId: string;
  readonly request: NormalizedChatRequest;
  readonly nowMs: number;
}): Promise<UpstreamInvocationResult> {
  assertCardFreeCloudflareSlug(options.upstreamModelId);

  const inputs: Record<string, unknown> = {
    messages: options.request.messages,
    stream: options.request.stream,
  };
  if (options.request.max_tokens !== undefined) inputs.max_tokens = options.request.max_tokens;
  if (options.request.temperature !== undefined) inputs.temperature = options.request.temperature;
  if (options.request.top_p !== undefined) inputs.top_p = options.request.top_p;
  if (options.request.tools !== undefined) inputs.tools = options.request.tools;
  if (options.request.tool_choice !== undefined) inputs.tool_choice = options.request.tool_choice;
  if (options.request.reasoning_effort !== undefined) {
    inputs.reasoning_effort = options.request.reasoning_effort;
  }
  if (options.request.logprobs !== undefined) inputs.logprobs = options.request.logprobs;
  if (options.request.top_logprobs !== undefined) {
    inputs.top_logprobs = options.request.top_logprobs;
  }
  if (options.request.seed !== undefined) inputs.seed = options.request.seed;

  let rawResult: unknown;
  try {
    rawResult = await options.ai.run(options.upstreamModelId, inputs);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Cloudflare Workers AI invocation failed';
    const isRateLimit = /429|rate.?limit|neurons|quota/i.test(message);
    throw new UpstreamHttpError({
      status: isRateLimit ? 429 : 503,
      message,
      provider: 'cloudflare-workers-ai',
      retryAfterSeconds: isRateLimit ? 60 : 15,
    });
  }

  const nowSec = Math.floor(options.nowMs / 1000);

  if (options.request.stream) {
    if (rawResult instanceof ReadableStream) {
      return {
        stream: true,
        body: normalizeWorkersAiSseStream(
          rawResult as ReadableStream<Uint8Array>,
          options.servedModelId,
          nowSec,
        ),
        upstreamRequestId: null,
      };
    }
    if (rawResult instanceof Response && rawResult.body) {
      const reqId = rawResult.headers.get('cf-ray') ?? rawResult.headers.get('x-request-id');
      return {
        stream: true,
        body: normalizeWorkersAiSseStream(rawResult.body, options.servedModelId, nowSec),
        upstreamRequestId: reqId,
      };
    }
    throw new UpstreamHttpError({
      status: 502,
      message: 'Cloudflare Workers AI returned a non-stream response for stream=true',
      provider: 'cloudflare-workers-ai',
    });
  }

  if (rawResult instanceof Response) {
    const reqId = rawResult.headers.get('cf-ray') ?? rawResult.headers.get('x-request-id');
    const json = (await rawResult.json()) as unknown;
    return {
      stream: false,
      completion: normalizeWorkersAiResponse(json, options.servedModelId, nowSec),
      upstreamRequestId: reqId,
    };
  }

  return {
    stream: false,
    completion: normalizeWorkersAiResponse(rawResult, options.servedModelId, nowSec),
    upstreamRequestId: null,
  };
}
