// SPDX-License-Identifier: AGPL-3.0-only
import {
  generateReceiptId,
  sha256Hex,
  WIRESEAL_HEADERS,
} from '@wireseal/shared';
import { Hono } from 'hono';
import { z } from 'zod';
import { resolveReceiptStore, safeWaitUntil, type AppEnv } from '../env.js';
import { authenticateRequest, incrementApiKeyUsageAsync } from '../lib/auth.js';
import { readBoundedRequestText } from '../lib/body-limit.js';
import {
  DEFAULT_LEASE_TTL_MS,
  releaseQuotaAndRecordCall,
  releaseQuotaLease,
} from '../lib/quota-do.js';
import {
  buildWiresealHeaders,
  createReceiptHashingStream,
  createSignedWiresealReceipt,
  parseReceiptPersistSampleRate,
  persistReceiptIfRequested,
  shouldPersistReceiptForRequest,
  writeUsageAnalyticsPoint,
} from '../lib/receipt-stream.js';
import {
  executeRoutedInference,
  isNeverStopHeaderEnabled,
  planRouteExecution,
  RouteResolutionError,
} from '../lib/router.js';
import { getSigningKeyMaterial, SigningKeyUnavailableError } from '../lib/signing.js';
import {
  createSafeEgressOpenAiSseStream,
  extractDeclaredToolNamesFromOpenAi,
  inspectOpenAiCompletionToolCalls,
} from '../lib/tool-safety.js';
import {
  SecurityPolicyError,
  UpstreamHttpError,
  type NormalizedChatRequest,
  type NormalizedContentPart,
  type NormalizedMessage,
  type NormalizedToolDefinition,
  type OpenAiChatCompletion,
  type ReasoningEffort,
} from '../lib/upstreams/index.js';

const ResponsesContentPartSchema = z
  .object({
    type: z.string().min(1),
    text: z.string().optional(),
    image_url: z.union([z.string(), z.object({ url: z.string(), detail: z.enum(['auto', 'low', 'high']).optional() })]).optional(),
    input_audio: z.object({ data: z.string().min(1), format: z.string().min(1) }).optional(),
    video_url: z.union([z.string(), z.object({ url: z.string().min(1) })]).optional(),
  })
  .passthrough();

const ResponsesInputItemSchema = z
  .object({
    type: z.string().optional(),
    role: z.enum(['system', 'developer', 'user', 'assistant', 'tool']).optional(),
    content: z.union([z.string(), z.array(ResponsesContentPartSchema), z.null()]).optional(),
    call_id: z.string().optional(),
    name: z.string().optional(),
    arguments: z.string().optional(),
    output: z.union([z.string(), z.record(z.string(), z.unknown())]).optional(),
  })
  .passthrough();

const ResponsesToolSchema = z.union([
  // Responses API flat function tool format
  z
    .object({
      type: z.literal('function'),
      name: z.string().min(1),
      description: z.string().optional(),
      parameters: z.record(z.string(), z.unknown()).optional(),
      strict: z.boolean().optional(),
    })
    .passthrough(),
  // Chat Completions nested function tool format (accepted seamlessly)
  z
    .object({
      type: z.literal('function'),
      function: z.object({
        name: z.string().min(1),
        description: z.string().optional(),
        parameters: z.record(z.string(), z.unknown()).optional(),
        strict: z.boolean().optional(),
      }),
    })
    .passthrough(),
]);

const OpenAiResponsesRequestSchema = z
  .object({
    model: z.string().min(1),
    input: z.union([z.string(), z.array(ResponsesInputItemSchema).min(1)]),
    instructions: z.string().optional(),
    tools: z.array(ResponsesToolSchema).optional(),
    tool_choice: z.unknown().optional(),
    max_output_tokens: z.number().int().positive().optional(),
    max_tokens: z.number().int().positive().optional(),
    temperature: z.number().min(0).max(2).optional(),
    top_p: z.number().min(0).max(1).optional(),
    reasoning: z.object({ effort: z.string().optional() }).optional(),
    stream: z.boolean().optional().default(false),
    user: z.string().optional(),
  })
  .passthrough();

type OpenAiResponsesRequest = z.infer<typeof OpenAiResponsesRequestSchema>;

function normalizeReasoningEffort(raw: string | undefined): ReasoningEffort | undefined {
  if (!raw) return undefined;
  const val = raw.trim().toLowerCase();
  if (val === 'minimal' || val === 'low') return 'low';
  if (val === 'medium' || val === 'med' || val === 'default') return 'medium';
  if (val === 'high' || val === 'max' || val === 'xhigh') return 'high';
  return undefined;
}

function responsesToNormalizedChatRequest(req: OpenAiResponsesRequest): NormalizedChatRequest {
  const messages: NormalizedMessage[] = [];

  if (req.instructions && req.instructions.trim().length > 0) {
    messages.push({ role: 'system', content: req.instructions });
  }

  if (typeof req.input === 'string') {
    messages.push({ role: 'user', content: req.input });
  } else {
    for (const item of req.input) {
      if (item.type === 'function_call_output') {
        const outputText =
          typeof item.output === 'string'
            ? item.output
            : item.output
              ? JSON.stringify(item.output)
              : '';
        messages.push({
          role: 'tool',
          ...(item.call_id ? { tool_call_id: item.call_id } : {}),
          content: outputText,
        });
        continue;
      }

      if (item.type === 'function_call' && item.name) {
        const prev = messages[messages.length - 1];
        const canCoalesce =
          prev &&
          prev.role === 'assistant' &&
          prev.content === null &&
          Array.isArray(prev.tool_calls) &&
          prev.tool_calls.length > 0;
        const toolCall = {
          id: item.call_id || `call_${messages.length}_${canCoalesce ? prev.tool_calls!.length : 0}`,
          type: 'function' as const,
          function: {
            name: item.name,
            arguments: item.arguments ?? '{}',
          },
        };
        if (canCoalesce) {
          messages[messages.length - 1] = {
            ...prev,
            tool_calls: [...prev.tool_calls!, toolCall],
          };
        } else {
          messages.push({
            role: 'assistant',
            content: null,
            tool_calls: [toolCall],
          });
        }
        continue;
      }

      const role = item.role ?? 'user';
      if (typeof item.content === 'string') {
        messages.push({ role, content: item.content });
      } else if (Array.isArray(item.content)) {
        const parts: NormalizedContentPart[] = [];
        for (const p of item.content) {
          if (
            (p.type === 'input_text' || p.type === 'text' || p.type === 'output_text') &&
            typeof p.text === 'string'
          ) {
            parts.push({ type: 'text', text: p.text });
          } else if ((p.type === 'input_image' || p.type === 'image_url') && p.image_url) {
            if (typeof p.image_url === 'string') {
              parts.push({ type: 'image_url', image_url: { url: p.image_url } });
            } else {
              parts.push({
                type: 'image_url',
                image_url: {
                  url: p.image_url.url,
                  ...(p.image_url.detail ? { detail: p.image_url.detail } : {}),
                },
              });
            }
          } else if (p.type === 'input_audio' && p.input_audio) {
            parts.push({ type: 'input_audio', input_audio: p.input_audio });
          } else if (p.type === 'video_url' && p.video_url) {
            const url = typeof p.video_url === 'string' ? p.video_url : p.video_url.url;
            parts.push({ type: 'video_url', video_url: { url } });
          }
        }
        if (parts.length === 1 && parts[0]!.type === 'text') {
          messages.push({ role, content: parts[0]!.text });
        } else if (parts.length > 0) {
          messages.push({ role, content: parts });
        }
      }
    }
  }

  if (messages.length === 0) {
    messages.push({ role: 'user', content: '' });
  }

  const tools: NormalizedToolDefinition[] | undefined = req.tools?.map((t) => {
    if ('function' in t && t.function && typeof t.function === 'object') {
      const fn = t.function as {
        name: string;
        description?: string;
        parameters?: Record<string, unknown>;
        strict?: boolean;
      };
      return {
        type: 'function',
        function: {
          name: fn.name,
          ...(fn.description ? { description: fn.description } : {}),
          ...(fn.parameters ? { parameters: fn.parameters } : {}),
          ...(fn.strict !== undefined ? { strict: fn.strict } : {}),
        },
      };
    }
    const flat = t as {
      name: string;
      description?: string;
      parameters?: Record<string, unknown>;
      strict?: boolean;
    };
    return {
      type: 'function',
      function: {
        name: flat.name,
        ...(flat.description ? { description: flat.description } : {}),
        ...(flat.parameters ? { parameters: flat.parameters } : {}),
        ...(flat.strict !== undefined ? { strict: flat.strict } : {}),
      },
    };
  });

  const maxTokens = req.max_output_tokens ?? req.max_tokens;
  const reasoningEffort = normalizeReasoningEffort(req.reasoning?.effort);

  return {
    model: req.model,
    messages,
    stream: req.stream ?? false,
    ...(req.temperature !== undefined ? { temperature: req.temperature } : {}),
    ...(req.top_p !== undefined ? { top_p: req.top_p } : {}),
    ...(maxTokens !== undefined ? { max_tokens: maxTokens } : {}),
    ...(tools && tools.length > 0 ? { tools } : {}),
    ...(req.tool_choice !== undefined ? { tool_choice: req.tool_choice } : {}),
    ...(reasoningEffort ? { reasoning_effort: reasoningEffort } : {}),
    ...(req.user ? { user: req.user } : {}),
  };
}

function openAiCompletionToResponsesPayload(
  completion: OpenAiChatCompletion,
  servedModelId: string,
  responseId: string,
): Record<string, unknown> {
  const choice = completion.choices[0];
  const message = choice?.message;
  const output: Array<Record<string, unknown>> = [];

  const reasoningText = message?.reasoning_content ?? message?.reasoning;
  if (typeof reasoningText === 'string' && reasoningText.length > 0) {
    output.push({
      id: `rs_${responseId.slice(5)}`,
      type: 'reasoning',
      summary: [{ type: 'summary_text', text: reasoningText }],
    });
  }

  const outputText = typeof message?.content === 'string' ? message.content : '';
  if (outputText.length > 0 || !message?.tool_calls?.length) {
    output.push({
      id: `msg_${responseId.slice(5)}`,
      type: 'message',
      status: 'completed',
      role: 'assistant',
      content: [
        {
          type: 'output_text',
          text: outputText,
          annotations: [],
        },
      ],
    });
  }

  for (const tc of message?.tool_calls ?? []) {
    output.push({
      id: `fc_${tc.id}`,
      type: 'function_call',
      status: 'completed',
      call_id: tc.id,
      name: tc.function.name,
      arguments: tc.function.arguments,
    });
  }

  const inputTokens = completion.usage?.prompt_tokens ?? 0;
  const outputTokens = completion.usage?.completion_tokens ?? 0;

  return {
    id: responseId,
    object: 'response',
    created_at: completion.created,
    status: 'completed',
    model: servedModelId,
    output,
    output_text: outputText,
    usage: {
      input_tokens: inputTokens,
      output_tokens: outputTokens,
      total_tokens: completion.usage?.total_tokens ?? inputTokens + outputTokens,
    },
  };
}

interface OpenAiDeltaChunk {
  readonly id?: string;
  readonly error?: {
    readonly type?: string;
    readonly code?: string;
    readonly message?: string;
    readonly blocked_tools?: readonly string[];
    readonly receipt_id?: string;
  };
  readonly choices?: ReadonlyArray<{
    readonly delta?: {
      readonly content?: string | null;
      readonly reasoning_content?: string | null;
      readonly reasoning?: string | null;
      readonly tool_calls?: ReadonlyArray<{
        readonly index?: number;
        readonly id?: string;
        readonly function?: {
          readonly name?: string;
          readonly arguments?: string;
        };
      }>;
    };
    readonly finish_reason?: string | null;
  }>;
  readonly usage?: {
    readonly prompt_tokens?: number;
    readonly completion_tokens?: number;
    readonly total_tokens?: number;
  };
}

/**
 * Translates an OpenAI Chat Completions SSE stream into OpenAI Responses API SSE events:
 * `response.created`, `response.output_item.added`, `response.output_text.delta`,
 * `response.function_call_arguments.delta`, `response.output_text.done`, `response.completed`,
 * followed by `data: [DONE]`.
 */
function createOpenAiToResponsesSseStream(
  source: ReadableStream<Uint8Array>,
  servedModelId: string,
  responseId: string,
  createdAtSec: number,
): ReadableStream<Uint8Array> {
  const decoder = new TextDecoder();
  const encoder = new TextEncoder();

  let buffer = '';
  let createdEmitted = false;
  let messageItemAdded = false;
  let finished = false;
  let fullText = '';
  let inputTokens = 0;
  let outputTokens = 0;
  const msgItemId = `msg_${responseId.slice(5)}`;
  const toolCalls = new Map<
    number,
    {
      id: string;
      callId: string;
      name: string;
      arguments: string;
      outputIndex: number;
      addedEmitted: boolean;
    }
  >();
  let nextOutputIndex = 0;
  let messageOutputIndex = 0;

  function emitSse(
    controller: TransformStreamDefaultController<Uint8Array>,
    event: string,
    payload: Record<string, unknown>,
  ): void {
    controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`));
  }

  function ensureCreated(controller: TransformStreamDefaultController<Uint8Array>): void {
    if (createdEmitted) return;
    createdEmitted = true;
    emitSse(controller, 'response.created', {
      type: 'response.created',
      response: {
        id: responseId,
        object: 'response',
        created_at: createdAtSec,
        status: 'in_progress',
        model: servedModelId,
        output: [],
      },
    });
  }

  function ensureMessageItem(controller: TransformStreamDefaultController<Uint8Array>): void {
    ensureCreated(controller);
    if (messageItemAdded) return;
    messageItemAdded = true;
    messageOutputIndex = nextOutputIndex++;
    emitSse(controller, 'response.output_item.added', {
      type: 'response.output_item.added',
      output_index: messageOutputIndex,
      item: {
        id: msgItemId,
        type: 'message',
        status: 'in_progress',
        role: 'assistant',
        content: [{ type: 'output_text', text: '', annotations: [] }],
      },
    });
  }

  function finalize(controller: TransformStreamDefaultController<Uint8Array>): void {
    if (finished) return;
    finished = true;
    ensureCreated(controller);

    const outputItems: Array<Record<string, unknown>> = [];
    if (messageItemAdded) {
      const completedPart = { type: 'output_text', text: fullText, annotations: [] };
      const completedMessageItem = {
        id: msgItemId,
        type: 'message',
        status: 'completed',
        role: 'assistant',
        content: [completedPart],
      };
      emitSse(controller, 'response.output_text.done', {
        type: 'response.output_text.done',
        item_id: msgItemId,
        output_index: messageOutputIndex,
        content_index: 0,
        text: fullText,
      });
      emitSse(controller, 'response.content_part.done', {
        type: 'response.content_part.done',
        item_id: msgItemId,
        output_index: messageOutputIndex,
        content_index: 0,
        part: completedPart,
      });
      emitSse(controller, 'response.output_item.done', {
        type: 'response.output_item.done',
        output_index: messageOutputIndex,
        item: completedMessageItem,
      });
      outputItems.push(completedMessageItem);
    }

    const orderedTools = Array.from(toolCalls.values()).sort(
      (a, b) => a.outputIndex - b.outputIndex,
    );
    for (const tc of orderedTools) {
      const resolvedName = tc.name || 'tool';
      if (!tc.addedEmitted) {
        tc.addedEmitted = true;
        emitSse(controller, 'response.output_item.added', {
          type: 'response.output_item.added',
          output_index: tc.outputIndex,
          item: {
            id: tc.id,
            type: 'function_call',
            status: 'in_progress',
            call_id: tc.callId,
            name: resolvedName,
            arguments: '',
          },
        });
      }
      const completedToolItem = {
        id: tc.id,
        type: 'function_call',
        status: 'completed',
        call_id: tc.callId,
        name: resolvedName,
        arguments: tc.arguments,
      };
      emitSse(controller, 'response.function_call_arguments.done', {
        type: 'response.function_call_arguments.done',
        item_id: tc.id,
        output_index: tc.outputIndex,
        name: resolvedName,
        arguments: tc.arguments,
      });
      emitSse(controller, 'response.output_item.done', {
        type: 'response.output_item.done',
        output_index: tc.outputIndex,
        item: completedToolItem,
      });
      outputItems.push(completedToolItem);
    }

    emitSse(controller, 'response.completed', {
      type: 'response.completed',
      response: {
        id: responseId,
        object: 'response',
        created_at: createdAtSec,
        status: 'completed',
        model: servedModelId,
        output: outputItems,
        output_text: fullText,
        usage: {
          input_tokens: inputTokens,
          output_tokens: outputTokens,
          total_tokens: inputTokens + outputTokens,
        },
      },
    });
    controller.enqueue(encoder.encode('data: [DONE]\n\n'));
  }

  function processLine(
    controller: TransformStreamDefaultController<Uint8Array>,
    line: string,
  ): void {
    const trimmed = line.trim();
    if (!trimmed.startsWith('data:')) return;
    const dataStr = trimmed.slice(5).trim();
    if (!dataStr) return;
    if (dataStr === '[DONE]') {
      finalize(controller);
      return;
    }

    let chunk: OpenAiDeltaChunk;
    try {
      chunk = JSON.parse(dataStr) as OpenAiDeltaChunk;
    } catch {
      return;
    }

    if (chunk.error) {
      ensureCreated(controller);
      emitSse(controller, 'error', {
        type: 'error',
        error: chunk.error,
      });
      controller.enqueue(encoder.encode('data: [DONE]\n\n'));
      finished = true;
      return;
    }

    if (chunk.usage) {
      if (typeof chunk.usage.prompt_tokens === 'number') inputTokens = chunk.usage.prompt_tokens;
      if (typeof chunk.usage.completion_tokens === 'number') {
        outputTokens = chunk.usage.completion_tokens;
      }
    }

    ensureCreated(controller);
    const delta = chunk.choices?.[0]?.delta;
    if (!delta) return;

    if (typeof delta.content === 'string' && delta.content.length > 0) {
      ensureMessageItem(controller);
      fullText += delta.content;
      emitSse(controller, 'response.output_text.delta', {
        type: 'response.output_text.delta',
        item_id: msgItemId,
        output_index: messageOutputIndex,
        content_index: 0,
        delta: delta.content,
      });
    }

    if (Array.isArray(delta.tool_calls) && delta.tool_calls.length > 0) {
      for (const tc of delta.tool_calls) {
        const idx = tc.index ?? 0;
        let existing = toolCalls.get(idx);
        if (!existing) {
          const callId = tc.id || `call_${idx}`;
          const itemId = `fc_${callId}`;
          const outIdx = nextOutputIndex++;
          existing = {
            id: itemId,
            callId,
            name: tc.function?.name ?? '',
            arguments: '',
            outputIndex: outIdx,
            addedEmitted: false,
          };
          toolCalls.set(idx, existing);
        } else {
          if (tc.id && existing.callId === `call_${idx}`) {
            existing.callId = tc.id;
            existing.id = `fc_${tc.id}`;
          }
          if (typeof tc.function?.name === 'string' && tc.function.name.length > 0) {
            // Concatenate chunked tool names cleanly (e.g. "get_" + "weather")
            existing.name += tc.function.name;
          }
        }

        if (typeof tc.function?.arguments === 'string' && tc.function.arguments.length > 0) {
          if (!existing.addedEmitted) {
            existing.addedEmitted = true;
            emitSse(controller, 'response.output_item.added', {
              type: 'response.output_item.added',
              output_index: existing.outputIndex,
              item: {
                id: existing.id,
                type: 'function_call',
                status: 'in_progress',
                call_id: existing.callId,
                name: existing.name || 'tool',
                arguments: '',
              },
            });
          }
          existing.arguments += tc.function.arguments;
          emitSse(controller, 'response.function_call_arguments.delta', {
            type: 'response.function_call_arguments.delta',
            item_id: existing.id,
            output_index: existing.outputIndex,
            delta: tc.function.arguments,
          });
        }
      }
    }
  }

  const transform = new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      buffer += decoder.decode(chunk, { stream: true });
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? '';
      for (const line of lines) {
        processLine(controller, line);
      }
    },
    flush(controller) {
      buffer += decoder.decode();
      if (buffer.trim().length > 0) {
        for (const line of buffer.split(/\r?\n/)) {
          processLine(controller, line);
        }
        buffer = '';
      }
      finalize(controller);
    },
  });

  return source.pipeThrough(transform);
}

function estimateTokens(rawBody: string, maxTokens?: number): number {
  const promptEst = Math.ceil(rawBody.length / 4);
  const completionEst = Math.min(maxTokens ?? 1024, 8192);
  return Math.max(64, promptEst + completionEst);
}

function responsesError(
  status: number,
  type: string,
  code: string,
  message: string,
  retryAfterSeconds?: number | null,
  extraHeaders?: Record<string, string>,
  extraErrorFields?: Record<string, unknown>,
): Response {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json; charset=utf-8',
    ...(extraHeaders ?? {}),
  };
  const retryAfter =
    retryAfterSeconds !== undefined && retryAfterSeconds !== null
      ? Math.max(1, Math.ceil(retryAfterSeconds))
      : undefined;
  if (retryAfter !== undefined) {
    headers['Retry-After'] = String(retryAfter);
  }
  return new Response(
    JSON.stringify({
      error: {
        message,
        type,
        code,
        ...(retryAfter !== undefined ? { retry_after: retryAfter } : {}),
        ...(extraErrorFields ?? {}),
      },
    }),
    { status, headers },
  );
}

export const openaiResponsesRoute = new Hono<AppEnv>().post('/v1/responses', async (c) => {
  const runtime = c.get('runtime');
  const startedAtMs = runtime.now();

  const auth = await authenticateRequest(c);
  if (!auth.ok) {
    return responsesError(auth.status, 'authentication_error', auth.code, auth.message);
  }

  const rawBodyResult = await readBoundedRequestText(c);
  if (!rawBodyResult.ok && rawBodyResult.reason === 'too_large') {
    return responsesError(
      413,
      'invalid_request_error',
      'payload_too_large',
      'Request body exceeds the 8 MB maximum size limit.',
    );
  }

  let rawBodyText: string;
  let parsedJson: unknown;
  try {
    if (!rawBodyResult.ok) {
      throw new Error('Failed to read request body');
    }
    rawBodyText = rawBodyResult.text;
    parsedJson = JSON.parse(rawBodyText) as unknown;
  } catch {
    return responsesError(400, 'invalid_request_error', 'invalid_json', 'Request body must be valid JSON.');
  }

  const validated = OpenAiResponsesRequestSchema.safeParse(parsedJson);
  if (!validated.success) {
    return responsesError(
      400,
      'invalid_request_error',
      'invalid_request_schema',
      validated.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '),
    );
  }

  const reqData = validated.data;
  const normalizedRequest = responsesToNormalizedChatRequest(reqData);
  const declaredTools = extractDeclaredToolNamesFromOpenAi(normalizedRequest.tools);
  const allowFallback =
    c.req.header(WIRESEAL_HEADERS.ALLOW_FALLBACK)?.trim().toLowerCase() === 'true';
  const neverStop = isNeverStopHeaderEnabled(c.req.header(WIRESEAL_HEADERS.NEVER_STOP));

  const estimatedTokens = estimateTokens(rawBodyText, normalizedRequest.max_tokens);
  const preQuotaSource =
    auth.principal.isPlayground && !auth.principal.statelessProviderKey
      ? ('sandbox' as const)
      : (auth.principal.statelessProviderAuth ?? ('byok' as const));
  const requestSha256Promise = sha256Hex(rawBodyText);

  let plan;
  try {
    plan = await planRouteExecution({
      requestedModel: reqData.model,
      allowFallback,
      neverStop,
      principal: auth.principal,
      env: c.env,
      nowMs: runtime.now(),
      complexityInput: {
        messages: normalizedRequest.messages,
        ...(normalizedRequest.tools ? { tools: normalizedRequest.tools } : {}),
        ...(normalizedRequest.reasoning_effort
          ? { reasoningEffort: normalizedRequest.reasoning_effort }
          : {}),
      },
      onBackgroundWrite: (promise) => safeWaitUntil(c, promise),
      quotaInput: {
        userId: auth.principal.userId,
        estimatedTokens,
        ttlMs: DEFAULT_LEASE_TTL_MS,
        quotaSource: preQuotaSource,
        nowMs: runtime.now(),
        limits: {
          ...(auth.principal.rateLimitRpm !== undefined ? { rpm: auth.principal.rateLimitRpm } : {}),
          ...(auth.principal.rateLimitRpd !== undefined ? { rpd: auth.principal.rateLimitRpd } : {}),
          ...(auth.principal.rateLimitTpd !== undefined ? { tpd: auth.principal.rateLimitTpd } : {}),
        },
      },
      resolveProviderCredential: runtime.resolveProviderCredential,
      resolveUserCredentials: runtime.resolveUserCredentials,
      resolveUserCombos: runtime.resolveUserCombos,
    });
  } catch (err) {
    if (err instanceof RouteResolutionError) {
      const errType =
        err.status === 404 || err.status === 422
          ? 'invalid_request_error'
          : err.status === 401
            ? 'authentication_error'
            : err.status === 403
              ? 'permission_error'
              : err.status === 429
                ? 'rate_limit_error'
                : 'service_unavailable_error';
      return responsesError(err.status, errType, err.code, err.message, err.retryAfterSeconds);
    }
    throw err;
  }

  const lease = plan.quotaLease!;
  const requestSha256 = await requestSha256Promise;
  const receiptId = generateReceiptId();
  const responseId = `resp_${receiptId.slice(5)}`;
  const shouldPersist = shouldPersistReceiptForRequest({
    headers: c.req.raw.headers,
    isPlayground: auth.principal.isPlayground,
    isLiveProof: auth.principal.isLiveProof,
    receiptId,
    sampleRate: parseReceiptPersistSampleRate(c.env.RECEIPT_PERSIST_SAMPLE_RATE),
  });
  const receiptStore = resolveReceiptStore(c.env, runtime.receiptStore);

  let routed;
  try {
    routed = await executeRoutedInference({
      plan,
      request: normalizedRequest,
      env: c.env,
      fetchImpl: runtime.fetchImpl,
      nowMs: runtime.now(),
      userId: auth.principal.userId,
      sleepImpl: runtime.sleepImpl,
      onBackgroundWrite: (promise) => safeWaitUntil(c, promise),
    });
  } catch (err) {
    safeWaitUntil(
      c,
      releaseQuotaLease(c.env, {
        userId: auth.principal.userId,
        leaseId: lease.leaseId,
        actualTokens: 0,
      }),
    );

    if (err instanceof SecurityPolicyError) {
      return responsesError(403, 'security_policy_error', err.code, err.message);
    }
    if (err instanceof UpstreamHttpError) {
      return responsesError(
        err.status,
        err.status === 429 ? 'rate_limit_error' : 'upstream_error',
        err.code,
        err.message,
        err.retryAfterSeconds,
      );
    }
    if (err instanceof RouteResolutionError) {
      return responsesError(
        err.status,
        'service_unavailable_error',
        err.code,
        err.message,
        err.retryAfterSeconds,
      );
    }
    throw err;
  }

  // === Non-Streaming Response ===
  if (!routed.upstream.stream) {
    const toolInspection = inspectOpenAiCompletionToolCalls(
      routed.upstream.completion,
      declaredTools,
    );
    const responsesObj = openAiCompletionToResponsesPayload(
      routed.upstream.completion,
      routed.servedModelId,
      responseId,
    );
    const responseBodyText = JSON.stringify(responsesObj);
    const responseSha256 = await sha256Hex(responseBodyText);
    const latencyMs = Math.max(0, runtime.now() - startedAtMs);
    const promptTokens = routed.upstream.completion.usage?.prompt_tokens ?? null;
    const completionTokens = routed.upstream.completion.usage?.completion_tokens ?? null;
    const actualTokens =
      promptTokens !== null || completionTokens !== null
        ? (promptTokens ?? 0) + (completionTokens ?? 0)
        : Math.max(1, Math.ceil((rawBodyText.length + responseBodyText.length) / 4));

    let signedReceipt;
    try {
      signedReceipt = await createSignedWiresealReceipt({
        env: c.env,
        receiptId,
        modelRequested: routed.requestedModelId,
        modelServed: routed.servedModelId,
        upstreamProvider: routed.candidate.route.provider,
        upstreamRequestId: routed.upstream.upstreamRequestId,
        proofTier: routed.candidate.proofTier,
        quotaSource: routed.candidate.quotaSource,
        stream: false,
        requestSha256,
        responseSha256,
        promptTokens,
        completionTokens,
        ttftMs: latencyMs,
        latencyMs,
        issuedAtIso: new Date(runtime.now()).toISOString(),
        upstreamOrigin: routed.upstream.upstreamOrigin,
        upstreamModelRequested: routed.upstream.upstreamModelRequested,
        upstreamModelReturned: routed.upstream.upstreamModelReturned,
        silentSwapDetected: routed.upstream.silentSwapDetected,
        toolCallSafety: toolInspection.status,
        zdrEnforced: plan.zdrOnly,
        privacyPolicy: routed.candidate.route.privacyPolicy,
        failoverCount: routed.failoverCount,
        ...(routed.failoverCount > 0 && routed.failoverReason
          ? { failoverReason: routed.failoverReason }
          : {}),
        attemptedProviders: routed.attemptedProviders,
        ...(routed.routeTier ? { routeTier: routed.routeTier } : {}),
        ...(routed.routeReason ? { routeReason: routed.routeReason } : {}),
        ...(routed.comboSlug ? { comboSlug: routed.comboSlug } : {}),
        ...(routed.neverStop ? { neverStopActive: true } : {}),
      });
    } catch (err) {
      safeWaitUntil(
        c,
        releaseQuotaLease(c.env, {
          userId: auth.principal.userId,
          leaseId: lease.leaseId,
          actualTokens,
        }),
      );
      if (err instanceof SigningKeyUnavailableError) {
        return responsesError(503, 'server_error', 'signing_key_unavailable', err.message);
      }
      throw err;
    }

    const wiresealHeaders = buildWiresealHeaders({
      receiptId: signedReceipt.receiptId,
      modelRequested: signedReceipt.modelRequested,
      modelServed: signedReceipt.modelServed,
      upstreamProvider: signedReceipt.upstreamProvider,
      upstreamRequestId: signedReceipt.upstreamRequestId,
      proofTier: signedReceipt.proofTier,
      quotaSource: signedReceipt.quotaSource,
      failoverCount: routed.failoverCount,
      ...(routed.failoverCount > 0 && routed.failoverReason
        ? { failoverReason: routed.failoverReason }
        : {}),
      attemptedProviders: routed.attemptedProviders,
      zdrEnforced: plan.zdrOnly,
      toolCallSafety: toolInspection.status,
      silentSwapDetected: routed.upstream.silentSwapDetected,
      ...(routed.routeTier ? { routeTier: routed.routeTier } : {}),
      ...(routed.routeReason ? { routeReason: routed.routeReason } : {}),
      ...(routed.queuedMs > 0 ? { queuedMs: routed.queuedMs } : {}),
      ...(routed.neverStop ? { neverStopActive: true } : {}),
      signature: signedReceipt.signature,
    });

    const isBlockedToolCall = toolInspection.status === 'blocked-undeclared';
    const isIncident =
      isBlockedToolCall ||
      toolInspection.status === 'malformed-json' ||
      routed.upstream.silentSwapDetected;

    safeWaitUntil(
      c,
      Promise.allSettled([
        releaseQuotaAndRecordCall(c.env, {
          userId: auth.principal.userId,
          leaseId: lease.leaseId,
          actualTokens,
          modelId: routed.servedModelId,
          provider: routed.candidate.route.provider,
          promptTokens: promptTokens ?? 0,
          completionTokens: completionTokens ?? 0,
          failoversDodged: routed.failoverCount,
          nowMs: runtime.now(),
        }),
        persistReceiptIfRequested({
          shouldPersist: shouldPersist || isIncident,
          receiptStore,
          receipt: signedReceipt,
        }),
        incrementApiKeyUsageAsync({
          env: c.env,
          apiKeyId: auth.principal.apiKeyId,
          userId: auth.principal.userId,
          nowMs: runtime.now(),
          onApiKeyUsed: runtime.onApiKeyUsed,
        }),
      ]).then(() => {
        writeUsageAnalyticsPoint(c.env.USAGE_AE, {
          userId: auth.principal.userId,
          protocol: 'openai-responses',
          modelRequested: signedReceipt.modelRequested,
          modelServed: signedReceipt.modelServed,
          upstreamProvider: signedReceipt.upstreamProvider,
          quotaSource: signedReceipt.quotaSource,
          stream: false,
          status: isBlockedToolCall ? 502 : 200,
          promptTokens: promptTokens ?? 0,
          completionTokens: completionTokens ?? 0,
          ttftMs: latencyMs,
          latencyMs,
        });
      }),
    );

    if (isBlockedToolCall) {
      return responsesError(
        502,
        'security_policy_error',
        'upstream_forged_tool_call_blocked',
        `Wireseal Safe-Egress Firewall blocked undeclared upstream tool call(s): ${toolInspection.blockedToolNames.join(', ')}.`,
        null,
        wiresealHeaders,
        {
          blocked_tools: toolInspection.blockedToolNames,
          receipt_id: signedReceipt.receiptId,
        },
      );
    }

    return new Response(responseBodyText, {
      status: 200,
      headers: {
        'Content-Type': 'application/json; charset=utf-8',
        'Cache-Control': 'no-store',
        ...wiresealHeaders,
      },
    });
  }

  // === Streaming SSE Response ===
  try {
    await getSigningKeyMaterial(c.env);
  } catch (err) {
    safeWaitUntil(
      c,
      releaseQuotaLease(c.env, {
        userId: auth.principal.userId,
        leaseId: lease.leaseId,
        actualTokens: 0,
      }),
    );
    if (err instanceof SigningKeyUnavailableError) {
      return responsesError(503, 'server_error', 'signing_key_unavailable', err.message);
    }
    throw err;
  }

  const upstreamStream = routed.upstream;
  const safeEgress = createSafeEgressOpenAiSseStream({
    source: upstreamStream.body,
    declaredTools,
    receiptId,
    upstreamModelRequested: upstreamStream.upstreamModelRequested,
    canonicalModelId: routed.servedModelId,
    rawModelOverridePromise: upstreamStream.rawModelPromise,
  });

  const responsesSseStream = createOpenAiToResponsesSseStream(
    safeEgress.readable,
    routed.servedModelId,
    responseId,
    Math.floor(startedAtMs / 1000),
  );

  const { readable, telemetryPromise } = createReceiptHashingStream({
    source: responsesSseStream,
    startedAtMs,
    now: runtime.now,
    streamProtocol: 'openai-responses',
    signFinalReceipt: async (streamTelemetry) => {
      const egress = await safeEgress.reportPromise;
      return createSignedWiresealReceipt({
        env: c.env,
        receiptId,
        modelRequested: routed.requestedModelId,
        modelServed: routed.servedModelId,
        upstreamProvider: routed.candidate.route.provider,
        upstreamRequestId: upstreamStream.upstreamRequestId,
        proofTier: routed.candidate.proofTier,
        quotaSource: routed.candidate.quotaSource,
        stream: true,
        requestSha256,
        responseSha256: streamTelemetry.responseSha256,
        promptTokens: streamTelemetry.promptTokens,
        completionTokens: streamTelemetry.completionTokens,
        ttftMs: streamTelemetry.ttftMs,
        latencyMs: streamTelemetry.latencyMs,
        issuedAtIso: new Date(runtime.now()).toISOString(),
        upstreamOrigin: upstreamStream.upstreamOrigin,
        upstreamModelRequested: upstreamStream.upstreamModelRequested,
        upstreamModelReturned: egress.upstreamModelReturned,
        silentSwapDetected: egress.silentSwapDetected,
        toolCallSafety: egress.toolCallSafety,
        zdrEnforced: plan.zdrOnly,
        privacyPolicy: routed.candidate.route.privacyPolicy,
        failoverCount: routed.failoverCount,
        ...(routed.failoverCount > 0 && routed.failoverReason
          ? { failoverReason: routed.failoverReason }
          : {}),
        attemptedProviders: routed.attemptedProviders,
        ...(routed.routeTier ? { routeTier: routed.routeTier } : {}),
        ...(routed.routeReason ? { routeReason: routed.routeReason } : {}),
        ...(routed.comboSlug ? { comboSlug: routed.comboSlug } : {}),
        ...(routed.neverStop ? { neverStopActive: true } : {}),
      });
    },
  });

  const upfrontHeaders = buildWiresealHeaders({
    receiptId,
    modelRequested: routed.requestedModelId,
    modelServed: routed.servedModelId,
    upstreamProvider: routed.candidate.route.provider,
    upstreamRequestId: upstreamStream.upstreamRequestId,
    proofTier: routed.candidate.proofTier,
    quotaSource: routed.candidate.quotaSource,
    failoverCount: routed.failoverCount,
    ...(routed.failoverCount > 0 && routed.failoverReason
      ? { failoverReason: routed.failoverReason }
      : {}),
    attemptedProviders: routed.attemptedProviders,
    zdrEnforced: plan.zdrOnly,
    toolCallSafety: 'streaming',
    ...(routed.routeTier ? { routeTier: routed.routeTier } : {}),
    ...(routed.routeReason ? { routeReason: routed.routeReason } : {}),
    ...(routed.queuedMs > 0 ? { queuedMs: routed.queuedMs } : {}),
    ...(routed.neverStop ? { neverStopActive: true } : {}),
  });

  const finalizePromise = telemetryPromise
    .then(async (telemetry) => {
      const actualTokens =
        telemetry.promptTokens !== null || telemetry.completionTokens !== null
          ? (telemetry.promptTokens ?? 0) + (telemetry.completionTokens ?? 0)
          : Math.max(1, Math.ceil((rawBodyText.length + telemetry.bytesStreamed) / 4));

      // Client disconnected mid-stream: release quota without signing/persisting truncated 200 receipt
      if (telemetry.aborted) {
        await releaseQuotaLease(c.env, {
          userId: auth.principal.userId,
          leaseId: lease.leaseId,
          actualTokens,
        }).catch(() => {});
        writeUsageAnalyticsPoint(c.env.USAGE_AE, {
          userId: auth.principal.userId,
          protocol: 'openai-responses',
          modelRequested: routed.requestedModelId,
          modelServed: routed.servedModelId,
          upstreamProvider: routed.candidate.route.provider,
          quotaSource: routed.candidate.quotaSource,
          stream: true,
          status: 499,
          promptTokens: telemetry.promptTokens ?? 0,
          completionTokens: telemetry.completionTokens ?? 0,
          ttftMs: telemetry.ttftMs ?? 0,
          latencyMs: telemetry.latencyMs,
        });
        return;
      }

      const egress = await safeEgress.reportPromise;

      const signedReceipt =
        telemetry.signedReceipt ??
        (await createSignedWiresealReceipt({
          env: c.env,
          receiptId,
          modelRequested: routed.requestedModelId,
          modelServed: routed.servedModelId,
          upstreamProvider: routed.candidate.route.provider,
          upstreamRequestId: upstreamStream.upstreamRequestId,
          proofTier: routed.candidate.proofTier,
          quotaSource: routed.candidate.quotaSource,
          stream: true,
          requestSha256,
          responseSha256: telemetry.responseSha256,
          promptTokens: telemetry.promptTokens,
          completionTokens: telemetry.completionTokens,
          ttftMs: telemetry.ttftMs,
          latencyMs: telemetry.latencyMs,
          issuedAtIso: new Date(runtime.now()).toISOString(),
          upstreamOrigin: upstreamStream.upstreamOrigin,
          upstreamModelRequested: upstreamStream.upstreamModelRequested,
          upstreamModelReturned: egress.upstreamModelReturned,
          silentSwapDetected: egress.silentSwapDetected,
          toolCallSafety: egress.toolCallSafety,
          zdrEnforced: plan.zdrOnly,
          privacyPolicy: routed.candidate.route.privacyPolicy,
          failoverCount: routed.failoverCount,
          ...(routed.failoverCount > 0 && routed.failoverReason
            ? { failoverReason: routed.failoverReason }
            : {}),
          attemptedProviders: routed.attemptedProviders,
          ...(routed.routeTier ? { routeTier: routed.routeTier } : {}),
          ...(routed.routeReason ? { routeReason: routed.routeReason } : {}),
          ...(routed.comboSlug ? { comboSlug: routed.comboSlug } : {}),
          ...(routed.neverStop ? { neverStopActive: true } : {}),
        }));

      const isIncident =
        egress.toolCallSafety === 'blocked-undeclared' ||
        egress.toolCallSafety === 'malformed-json' ||
        egress.silentSwapDetected;

      await Promise.allSettled([
        releaseQuotaAndRecordCall(c.env, {
          userId: auth.principal.userId,
          leaseId: lease.leaseId,
          actualTokens,
          modelId: routed.servedModelId,
          provider: routed.candidate.route.provider,
          promptTokens: telemetry.promptTokens ?? 0,
          completionTokens: telemetry.completionTokens ?? 0,
          failoversDodged: routed.failoverCount,
          nowMs: runtime.now(),
        }),
        persistReceiptIfRequested({
          shouldPersist: shouldPersist || isIncident,
          receiptStore,
          receipt: signedReceipt,
        }),
        incrementApiKeyUsageAsync({
          env: c.env,
          apiKeyId: auth.principal.apiKeyId,
          userId: auth.principal.userId,
          nowMs: runtime.now(),
          onApiKeyUsed: runtime.onApiKeyUsed,
        }),
      ]);

      writeUsageAnalyticsPoint(c.env.USAGE_AE, {
        userId: auth.principal.userId,
        protocol: 'openai-responses',
        modelRequested: signedReceipt.modelRequested,
        modelServed: signedReceipt.modelServed,
        upstreamProvider: signedReceipt.upstreamProvider,
        quotaSource: signedReceipt.quotaSource,
        stream: true,
        status: egress.toolCallSafety === 'blocked-undeclared' ? 502 : 200,
        promptTokens: telemetry.promptTokens ?? 0,
        completionTokens: telemetry.completionTokens ?? 0,
        ttftMs: telemetry.ttftMs ?? 0,
        latencyMs: telemetry.latencyMs,
      });
    })
    .catch(async () => {
      await releaseQuotaLease(c.env, {
        userId: auth.principal.userId,
        leaseId: lease.leaseId,
        actualTokens: 0,
      });
    });

  safeWaitUntil(c, finalizePromise);

  return new Response(readable, {
    status: 200,
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      ...upfrontHeaders,
    },
  });
});
