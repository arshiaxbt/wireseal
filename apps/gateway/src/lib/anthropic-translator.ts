// SPDX-License-Identifier: AGPL-3.0-only
import { z } from 'zod';
import type {
  NormalizedCacheControl,
  NormalizedChatRequest,
  NormalizedContentPart,
  NormalizedMessage,
  NormalizedToolCall,
  NormalizedToolDefinition,
  OpenAiChatCompletion,
  ReasoningEffort,
} from './upstreams/types.js';

const AnthropicTextBlockSchema = z.object({
  type: z.literal('text'),
  text: z.string(),
  cache_control: z.unknown().optional(),
});

const AnthropicImageSourceSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('base64'),
    media_type: z.string().min(1),
    data: z.string().min(1),
  }),
  z.object({
    type: z.literal('url'),
    url: z.string().url(),
  }),
]);

const AnthropicImageBlockSchema = z.object({
  type: z.literal('image'),
  source: AnthropicImageSourceSchema,
  cache_control: z.unknown().optional(),
});

const AnthropicThinkingBlockSchema = z.object({
  type: z.literal('thinking'),
  thinking: z.string(),
  signature: z.string().optional(),
});

const AnthropicRedactedThinkingBlockSchema = z
  .object({
    type: z.literal('redacted_thinking'),
    data: z.string().optional(),
  })
  .passthrough();

const AnthropicDocumentSourceSchema = z.union([
  z
    .object({
      type: z.literal('text'),
      media_type: z.string().optional(),
      data: z.string(),
    })
    .passthrough(),
  z
    .object({
      type: z.literal('base64'),
      media_type: z.string().optional(),
      data: z.string(),
    })
    .passthrough(),
  z
    .object({
      type: z.literal('content'),
      content: z.union([
        z.string(),
        z.array(z.union([AnthropicTextBlockSchema, z.record(z.string(), z.unknown())])),
      ]),
    })
    .passthrough(),
  z
    .object({
      type: z.literal('url'),
      url: z.string().url(),
    })
    .passthrough(),
  z.record(z.string(), z.unknown()),
]);

const AnthropicDocumentBlockSchema = z
  .object({
    type: z.literal('document'),
    source: AnthropicDocumentSourceSchema.optional(),
    title: z.string().optional(),
    context: z.string().optional(),
  })
  .passthrough();

const AnthropicToolUseBlockSchema = z.object({
  type: z.literal('tool_use'),
  id: z.string().min(1),
  name: z.string().min(1),
  input: z.record(z.string(), z.unknown()).default({}),
});

const AnthropicToolResultBlockSchema = z.object({
  type: z.literal('tool_result'),
  tool_use_id: z.string().min(1),
  content: z
    .union([
      z.string(),
      z.array(z.union([AnthropicTextBlockSchema, AnthropicImageBlockSchema, z.record(z.string(), z.unknown())])),
    ])
    .optional(),
  is_error: z.boolean().optional(),
  cache_control: z.unknown().optional(),
});

const AnthropicContentBlockSchema = z.union([
  AnthropicTextBlockSchema,
  AnthropicImageBlockSchema,
  AnthropicThinkingBlockSchema,
  AnthropicRedactedThinkingBlockSchema,
  AnthropicDocumentBlockSchema,
  AnthropicToolUseBlockSchema,
  AnthropicToolResultBlockSchema,
]);

export type AnthropicContentBlock = z.infer<typeof AnthropicContentBlockSchema>;

const AnthropicMessageSchema = z.object({
  role: z.enum(['user', 'assistant']),
  content: z.union([z.string(), z.array(AnthropicContentBlockSchema)]),
});

/**
 * Relaxed Anthropic tool schema supporting BOTH custom function tools AND Claude Code
 * typed built-in/server tools (e.g. `{ type: 'bash_20250124', name: 'bash' }`,
 * `{ type: 'text_editor_20250429', name: 'str_replace_based_edit_tool' }`) where
 * `input_schema` is omitted.
 */
export const AnthropicToolSchema = z
  .object({
    type: z.string().min(1).optional(),
    name: z.string().min(1),
    description: z.string().optional(),
    input_schema: z.record(z.string(), z.unknown()).optional(),
  })
  .passthrough();

const AnthropicToolChoiceSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('auto'), disable_parallel_tool_use: z.boolean().optional() }),
  z.object({ type: z.literal('any'), disable_parallel_tool_use: z.boolean().optional() }),
  z.object({ type: z.literal('none') }),
  z.object({
    type: z.literal('tool'),
    name: z.string().min(1),
    disable_parallel_tool_use: z.boolean().optional(),
  }),
]);

const AnthropicThinkingConfigSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('enabled'), budget_tokens: z.number().int().positive().optional() }),
  z.object({ type: z.literal('disabled') }),
]);

const AnthropicSystemSchema = z.union([
  z.string(),
  z.array(
    z.object({
      type: z.literal('text'),
      text: z.string(),
      cache_control: z.unknown().optional(),
    }),
  ),
]);

export const AnthropicMessagesRequestSchema = z.object({
  model: z.string().min(1),
  max_tokens: z.number().int().positive(),
  system: AnthropicSystemSchema.optional(),
  messages: z.array(AnthropicMessageSchema).min(1),
  tools: z.array(AnthropicToolSchema).optional(),
  tool_choice: AnthropicToolChoiceSchema.optional(),
  thinking: AnthropicThinkingConfigSchema.optional(),
  temperature: z.number().min(0).max(2).optional(),
  top_p: z.number().min(0).max(1).optional(),
  top_k: z.number().int().positive().optional(),
  stop_sequences: z.array(z.string()).optional(),
  stream: z.boolean().optional().default(false),
  metadata: z.object({ user_id: z.string().optional() }).optional(),
});

export type AnthropicMessagesRequest = z.infer<typeof AnthropicMessagesRequestSchema>;

export const AnthropicCountTokensRequestSchema = z
  .object({
    model: z.string().min(1),
    system: AnthropicSystemSchema.optional(),
    messages: z.array(AnthropicMessageSchema).min(1),
    tools: z.array(AnthropicToolSchema).optional(),
    tool_choice: AnthropicToolChoiceSchema.optional(),
    thinking: AnthropicThinkingConfigSchema.optional(),
  })
  .passthrough();

export type AnthropicCountTokensRequest = z.infer<typeof AnthropicCountTokensRequestSchema>;

const CLAUDE_HAIKU_REGEX = /^claude-[a-z0-9._-]*haiku[a-z0-9._-]*$/i;

/**
 * Auto-maps Claude Code's hardcoded `claude-*haiku*` small/fast utility requests
 * (e.g. `claude-3-5-haiku-20241022`, `claude-haiku-4-5-20251001`) to `wireseal/fast`
 * so Claude Code works seamlessly out of the box on users' fastest connected free routes.
 */
export function mapAnthropicRequestedModel(rawModel: string): {
  readonly effectiveModel: string;
  readonly mappedFrom?: string;
} {
  const trimmed = rawModel.trim();
  if (CLAUDE_HAIKU_REGEX.test(trimmed)) {
    return {
      effectiveModel: 'wireseal/fast',
      mappedFrom: trimmed,
    };
  }
  return { effectiveModel: trimmed };
}

/**
 * Fast deterministic token estimator for `POST /v1/messages/count_tokens`.
 * Requires zero upstream network calls and zero quota consumption.
 */
export function estimateAnthropicInputTokens(req: AnthropicCountTokensRequest): number {
  let totalChars = 0;
  let imageTokens = 0;
  let messageOverhead = 0;

  if (req.system !== undefined) {
    messageOverhead += 4;
    if (typeof req.system === 'string') {
      totalChars += req.system.length;
    } else {
      for (const block of req.system) {
        totalChars += block.text.length;
      }
    }
  }

  for (const msg of req.messages) {
    messageOverhead += 4;
    if (typeof msg.content === 'string') {
      totalChars += msg.content.length;
      continue;
    }
    for (const block of msg.content) {
      if (block.type === 'text') {
        totalChars += block.text.length;
      } else if (block.type === 'thinking') {
        totalChars += block.thinking.length;
      } else if (block.type === 'image') {
        imageTokens += 1024;
      } else if (block.type === 'tool_use') {
        totalChars += block.name.length + JSON.stringify(block.input ?? {}).length + 16;
      } else if (block.type === 'tool_result') {
        totalChars += serializeToolResultContent(block.content).length + 12;
      } else if (block.type === 'document') {
        totalChars += extractAnthropicDocumentText(block).length + 12;
      }
      // `redacted_thinking` is safely ignored without failing validation
    }
  }

  if (req.tools && req.tools.length > 0) {
    for (const tool of req.tools) {
      totalChars += tool.name.length + (tool.description?.length ?? 0);
      if (tool.input_schema) {
        totalChars += JSON.stringify(tool.input_schema).length;
      } else if (tool.type) {
        totalChars += tool.type.length + 24;
      }
      messageOverhead += 8;
    }
  }

  return Math.max(1, Math.ceil(totalChars / 4) + imageTokens + messageOverhead);
}

export interface AnthropicMessageResponse {
  readonly id: string;
  readonly type: 'message';
  readonly role: 'assistant';
  readonly model: string;
  readonly content: ReadonlyArray<
    | { readonly type: 'thinking'; readonly thinking: string; readonly signature: string }
    | { readonly type: 'text'; readonly text: string }
    | {
        readonly type: 'tool_use';
        readonly id: string;
        readonly name: string;
        readonly input: Record<string, unknown>;
      }
  >;
  readonly stop_reason: 'end_turn' | 'max_tokens' | 'stop_sequence' | 'tool_use' | 'refusal';
  readonly stop_sequence: string | null;
  readonly usage: {
    readonly input_tokens: number;
    readonly output_tokens: number;
  };
}

function decodeBase64Utf8Safe(rawBase64: string): string | null {
  try {
    const cleaned = rawBase64.replace(/\s+/g, '');
    const binary = atob(cleaned);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new TextDecoder('utf-8').decode(bytes);
  } catch {
    return null;
  }
}

function extractAnthropicDocumentText(
  block: z.infer<typeof AnthropicDocumentBlockSchema>,
): string {
  const src = block.source;
  let bodyText = '';

  if (src && typeof src === 'object') {
    if (src.type === 'text' && typeof src.data === 'string') {
      bodyText = src.data;
    } else if (src.type === 'content') {
      if (typeof src.content === 'string') {
        bodyText = src.content;
      } else if (Array.isArray(src.content)) {
        const chunks: string[] = [];
        for (const item of src.content) {
          if (item && typeof item === 'object' && 'type' in item && item.type === 'text' && typeof item.text === 'string') {
            chunks.push(item.text);
          } else if (typeof item === 'string') {
            chunks.push(item);
          }
        }
        bodyText = chunks.join('\n');
      }
    } else if (src.type === 'base64' && typeof src.data === 'string') {
      const media = typeof src.media_type === 'string' ? src.media_type.trim().toLowerCase() : '';
      const isTextMedia =
        media.startsWith('text/') ||
        media === 'application/json' ||
        media === 'application/xml' ||
        media === 'application/javascript';
      if (isTextMedia) {
        bodyText = decodeBase64Utf8Safe(src.data) ?? '';
      } else {
        bodyText = `[Attached document (${media || 'binary'})]`;
      }
    } else if (src.type === 'url' && typeof src.url === 'string') {
      bodyText = `[Document URL: ${src.url}]`;
    } else if (typeof (src as { text?: unknown }).text === 'string') {
      bodyText = (src as { text: string }).text;
    }
  }

  const parts: string[] = [];
  if (block.title && block.title.trim().length > 0) {
    parts.push(`[Document: ${block.title.trim()}]`);
  }
  if (block.context && block.context.trim().length > 0) {
    parts.push(block.context.trim());
  }
  if (bodyText.length > 0) {
    parts.push(bodyText);
  }
  return parts.join('\n');
}

function serializeToolResultContent(
  content: z.infer<typeof AnthropicToolResultBlockSchema>['content'],
): string {
  if (content === undefined) return '';
  if (typeof content === 'string') return content;
  const parts: string[] = [];
  for (const item of content) {
    if ('type' in item && item.type === 'text' && typeof item.text === 'string') {
      parts.push(item.text);
    } else {
      parts.push(JSON.stringify(item));
    }
  }
  return parts.join('\n');
}

function mapThinkingToReasoningEffort(
  thinking: AnthropicMessagesRequest['thinking'],
): ReasoningEffort | undefined {
  if (!thinking || thinking.type === 'disabled') return undefined;
  const budget = thinking.budget_tokens ?? 4096;
  if (budget >= 8192) return 'high';
  if (budget >= 2048) return 'medium';
  return 'low';
}

function mapToolChoice(choice: AnthropicMessagesRequest['tool_choice']): unknown {
  if (!choice) return undefined;
  switch (choice.type) {
    case 'auto':
      return 'auto';
    case 'any':
      return 'required';
    case 'none':
      return 'none';
    case 'tool':
      return { type: 'function', function: { name: choice.name } };
  }
}

function extractCacheControl(raw: unknown): NormalizedCacheControl | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return undefined;
  }
  const obj = raw as Record<string, unknown>;
  if (typeof obj.type !== 'string' || obj.type.trim().length === 0) {
    return undefined;
  }
  const normalized: Record<string, unknown> = {
    type: obj.type.trim(),
  };
  if (typeof obj.ttl === 'string' && obj.ttl.trim().length > 0) {
    normalized.ttl = obj.ttl.trim();
  }
  return normalized as NormalizedCacheControl;
}

/**
 * Translates an Anthropic `/v1/messages` request into an OpenAI-compatible NormalizedChatRequest,
 * preserving `cache_control` breakpoints on system/user blocks and tools so prompt-cache-capable
 * upstreams (e.g. OpenRouter, Kilo Gateway, Requesty) keep coding-agent prefix caches warm.
 */
export function anthropicToOpenAiRequest(
  req: AnthropicMessagesRequest,
): NormalizedChatRequest {
  const messages: NormalizedMessage[] = [];

  if (req.system !== undefined) {
    if (typeof req.system === 'string') {
      if (req.system.length > 0) {
        messages.push({ role: 'system', content: req.system });
      }
    } else {
      const hasCacheControl = req.system.some(
        (block) => extractCacheControl(block.cache_control) !== undefined,
      );
      if (hasCacheControl) {
        const systemParts: NormalizedContentPart[] = req.system
          .filter((block) => block.text.length > 0)
          .map((block) => {
            const cc = extractCacheControl(block.cache_control);
            return {
              type: 'text' as const,
              text: block.text,
              ...(cc ? { cache_control: cc } : {}),
            };
          });
        if (systemParts.length > 0) {
          messages.push({ role: 'system', content: systemParts });
        }
      } else {
        const systemText = req.system.map((block) => block.text).join('\n\n');
        if (systemText.length > 0) {
          messages.push({ role: 'system', content: systemText });
        }
      }
    }
  }

  for (const msg of req.messages) {
    if (typeof msg.content === 'string') {
      messages.push({ role: msg.role, content: msg.content });
      continue;
    }

    if (msg.role === 'assistant') {
      const textParts: string[] = [];
      const thinkingParts: string[] = [];
      const toolCalls: NormalizedToolCall[] = [];

      for (const block of msg.content) {
        if (block.type === 'text') {
          textParts.push(block.text);
        } else if (block.type === 'thinking') {
          thinkingParts.push(block.thinking);
        } else if (block.type === 'redacted_thinking') {
          // Safely ignore opaque Anthropic redacted_thinking blocks during normalization
          continue;
        } else if (block.type === 'document') {
          const docText = extractAnthropicDocumentText(block);
          if (docText.length > 0) {
            textParts.push(docText);
          }
        } else if (block.type === 'tool_use') {
          toolCalls.push({
            id: block.id,
            type: 'function',
            function: {
              name: block.name,
              arguments: JSON.stringify(block.input ?? {}),
            },
          });
        }
      }

      const contentText = textParts.join('');
      messages.push({
        role: 'assistant',
        content: contentText.length > 0 ? contentText : toolCalls.length > 0 ? null : '',
        ...(thinkingParts.length > 0 ? { reasoning_content: thinkingParts.join('\n') } : {}),
        ...(toolCalls.length > 0 ? { tool_calls: toolCalls } : {}),
      });
      continue;
    }

    // User role: split tool_result blocks into OpenAI `role: 'tool'` messages FIRST,
    // followed by any remaining text/image blocks in a `role: 'user'` message.
    const toolResultMessages: NormalizedMessage[] = [];
    const userContentParts: NormalizedContentPart[] = [];

    for (const block of msg.content) {
      if (block.type === 'tool_result') {
        toolResultMessages.push({
          role: 'tool',
          tool_call_id: block.tool_use_id,
          content: serializeToolResultContent(block.content),
        });
      } else if (block.type === 'text') {
        const cc = extractCacheControl(block.cache_control);
        userContentParts.push({
          type: 'text',
          text: block.text,
          ...(cc ? { cache_control: cc } : {}),
        });
      } else if (block.type === 'document') {
        const docText = extractAnthropicDocumentText(block);
        if (docText.length > 0) {
          const cc = extractCacheControl((block as { cache_control?: unknown }).cache_control);
          userContentParts.push({
            type: 'text',
            text: docText,
            ...(cc ? { cache_control: cc } : {}),
          });
        }
      } else if (block.type === 'redacted_thinking') {
        continue;
      } else if (block.type === 'image') {
        const cc = extractCacheControl(block.cache_control);
        const url =
          block.source.type === 'base64'
            ? `data:${block.source.media_type};base64,${block.source.data}`
            : block.source.url;
        userContentParts.push({
          type: 'image_url',
          image_url: { url },
          ...(cc ? { cache_control: cc } : {}),
        });
      }
    }

    messages.push(...toolResultMessages);
    if (userContentParts.length > 0) {
      const singlePart = userContentParts[0]!;
      if (
        userContentParts.length === 1 &&
        singlePart.type === 'text' &&
        singlePart.cache_control === undefined
      ) {
        messages.push({ role: 'user', content: singlePart.text });
      } else {
        messages.push({ role: 'user', content: userContentParts });
      }
    }
  }

  const tools: NormalizedToolDefinition[] | undefined = req.tools?.map((t) => {
    const cc = extractCacheControl((t as { cache_control?: unknown }).cache_control);
    return {
      type: 'function',
      function: {
        name: t.name,
        ...(t.description
          ? { description: t.description }
          : t.type
            ? { description: `Anthropic built-in tool (${t.type})` }
            : {}),
        parameters: t.input_schema ?? { type: 'object', properties: {} },
      },
      ...(cc ? { cache_control: cc } : {}),
    };
  });

  const reasoningEffort = mapThinkingToReasoningEffort(req.thinking);

  return {
    model: req.model,
    messages,
    stream: req.stream ?? false,
    max_tokens: req.max_tokens,
    ...(req.temperature !== undefined ? { temperature: req.temperature } : {}),
    ...(req.top_p !== undefined ? { top_p: req.top_p } : {}),
    ...(req.stop_sequences && req.stop_sequences.length > 0 ? { stop: req.stop_sequences } : {}),
    ...(tools && tools.length > 0 ? { tools } : {}),
    ...(req.tool_choice ? { tool_choice: mapToolChoice(req.tool_choice) } : {}),
    ...(reasoningEffort ? { reasoning_effort: reasoningEffort } : {}),
    ...(req.metadata?.user_id ? { user: req.metadata.user_id } : {}),
  };
}

export function mapOpenAiFinishReasonToAnthropic(
  finishReason: string | null | undefined,
  hasToolUse: boolean,
): AnthropicMessageResponse['stop_reason'] {
  if (hasToolUse || finishReason === 'tool_calls' || finishReason === 'function_call') {
    return 'tool_use';
  }
  switch (finishReason) {
    case 'length':
      return 'max_tokens';
    case 'content_filter':
      return 'refusal';
    default:
      return 'end_turn';
  }
}

function safeParseToolArguments(raw: string): Record<string, unknown> {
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

/**
 * Translates a non-streaming OpenAI ChatCompletion into an Anthropic Message response,
 * mapping BOTH `message.reasoning_content` AND `message.reasoning` into `thinking` blocks.
 */
export function openAiToAnthropicResponse(
  completion: OpenAiChatCompletion,
  servedModelId: string,
): AnthropicMessageResponse {
  const choice = completion.choices[0];
  const message = choice?.message;
  const content: Array<
    | { readonly type: 'thinking'; readonly thinking: string; readonly signature: string }
    | { readonly type: 'text'; readonly text: string }
    | {
        readonly type: 'tool_use';
        readonly id: string;
        readonly name: string;
        readonly input: Record<string, unknown>;
      }
  > = [];

  const reasoningText = message?.reasoning_content ?? message?.reasoning;
  if (typeof reasoningText === 'string' && reasoningText.length > 0) {
    content.push({ type: 'thinking', thinking: reasoningText, signature: '' });
  }

  if (typeof message?.content === 'string' && message.content.length > 0) {
    content.push({ type: 'text', text: message.content });
  }

  const toolCalls = message?.tool_calls ?? [];
  for (const tc of toolCalls) {
    content.push({
      type: 'tool_use',
      id: tc.id,
      name: tc.function.name,
      input: safeParseToolArguments(tc.function.arguments),
    });
  }

  if (content.length === 0) {
    content.push({ type: 'text', text: '' });
  }

  const cleanId = completion.id.startsWith('msg_')
    ? completion.id
    : `msg_${completion.id.replace(/^chatcmpl[-_]?/, '')}`;

  return {
    id: cleanId,
    type: 'message',
    role: 'assistant',
    model: servedModelId,
    content,
    stop_reason: mapOpenAiFinishReasonToAnthropic(choice?.finish_reason, toolCalls.length > 0),
    stop_sequence: null,
    usage: {
      input_tokens: completion.usage?.prompt_tokens ?? 0,
      output_tokens: completion.usage?.completion_tokens ?? 0,
    },
  };
}

interface ActiveAnthropicBlock {
  readonly index: number;
  readonly kind: 'thinking' | 'text' | 'tool_use';
  readonly toolIndex?: number;
}

interface OpenAiSseDeltaToolCall {
  readonly index?: number;
  readonly id?: string;
  readonly function?: {
    readonly name?: string;
    readonly arguments?: string;
  };
}

interface OpenAiSseChunk {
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
      readonly tool_calls?: readonly OpenAiSseDeltaToolCall[];
    };
    readonly finish_reason?: string | null;
  }>;
  readonly usage?: {
    readonly prompt_tokens?: number;
    readonly completion_tokens?: number;
  };
}

/**
 * Zero-copy TransformStream translating OpenAI SSE chunks into valid Anthropic Messages SSE events:
 * `message_start`, `content_block_start`, `content_block_delta` (`text_delta` / `thinking_delta` /
 * `input_json_delta`), `content_block_stop`, `message_delta`, `message_stop`.
 * Preserves Safe-Egress firewall `error` events cleanly before closing.
 */
export function createOpenAiToAnthropicSseStream(
  source: ReadableStream<Uint8Array>,
  servedModelId: string,
  fallbackMessageId?: string,
): ReadableStream<Uint8Array> {
  const decoder = new TextDecoder();
  const encoder = new TextEncoder();

  let buffer = '';
  let started = false;
  let finished = false;
  let nextBlockIndex = 0;
  let activeBlock: ActiveAnthropicBlock | null = null;
  let messageId = fallbackMessageId ?? `msg_${Date.now().toString(36)}`;
  let inputTokens = 0;
  let outputTokens = 0;
  let sawToolUse = false;
  let lastFinishReason: string | null = null;

  function emitSse(
    controller: TransformStreamDefaultController<Uint8Array>,
    event: string,
    data: Record<string, unknown>,
  ): void {
    controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
  }

  function ensureStarted(
    controller: TransformStreamDefaultController<Uint8Array>,
    chunkId?: string,
  ): void {
    if (started) return;
    started = true;
    if (chunkId) {
      messageId = chunkId.startsWith('msg_')
        ? chunkId
        : `msg_${chunkId.replace(/^chatcmpl[-_]?/, '')}`;
    }
    emitSse(controller, 'message_start', {
      type: 'message_start',
      message: {
        id: messageId,
        type: 'message',
        role: 'assistant',
        content: [],
        model: servedModelId,
        stop_reason: null,
        stop_sequence: null,
        usage: {
          input_tokens: inputTokens,
          output_tokens: 0,
        },
      },
    });
  }

  function closeActiveBlock(controller: TransformStreamDefaultController<Uint8Array>): void {
    if (!activeBlock) return;
    if (activeBlock.kind === 'thinking') {
      emitSse(controller, 'content_block_delta', {
        type: 'content_block_delta',
        index: activeBlock.index,
        delta: {
          type: 'signature_delta',
          signature: '',
        },
      });
    }
    emitSse(controller, 'content_block_stop', {
      type: 'content_block_stop',
      index: activeBlock.index,
    });
    activeBlock = null;
  }

  function openBlock(
    controller: TransformStreamDefaultController<Uint8Array>,
    kind: 'thinking' | 'text' | 'tool_use',
    toolMeta?: { readonly toolIndex: number; readonly id: string; readonly name: string },
  ): ActiveAnthropicBlock {
    closeActiveBlock(controller);
    const index = nextBlockIndex++;
    if (kind === 'thinking') {
      emitSse(controller, 'content_block_start', {
        type: 'content_block_start',
        index,
        content_block: { type: 'thinking', thinking: '', signature: '' },
      });
      activeBlock = { index, kind: 'thinking' };
    } else if (kind === 'text') {
      emitSse(controller, 'content_block_start', {
        type: 'content_block_start',
        index,
        content_block: { type: 'text', text: '' },
      });
      activeBlock = { index, kind: 'text' };
    } else {
      sawToolUse = true;
      emitSse(controller, 'content_block_start', {
        type: 'content_block_start',
        index,
        content_block: {
          type: 'tool_use',
          id: toolMeta?.id || `toolu_${index}`,
          name: toolMeta?.name || 'tool',
          input: {},
        },
      });
      activeBlock = { index, kind: 'tool_use', toolIndex: toolMeta?.toolIndex ?? 0 };
    }
    return activeBlock;
  }

  let pendingToolUse: { toolIndex: number; id: string; name: string } | null = null;

  function flushPendingToolUse(controller: TransformStreamDefaultController<Uint8Array>): void {
    if (!pendingToolUse) return;
    const toOpen = pendingToolUse;
    pendingToolUse = null;
    openBlock(controller, 'tool_use', {
      toolIndex: toOpen.toolIndex,
      id: toOpen.id,
      name: toOpen.name || 'tool',
    });
  }

  function finalizeStream(controller: TransformStreamDefaultController<Uint8Array>): void {
    if (finished) return;
    finished = true;
    ensureStarted(controller);
    flushPendingToolUse(controller);
    closeActiveBlock(controller);
    emitSse(controller, 'message_delta', {
      type: 'message_delta',
      delta: {
        stop_reason: mapOpenAiFinishReasonToAnthropic(lastFinishReason, sawToolUse),
        stop_sequence: null,
      },
      usage: {
        ...(inputTokens > 0 ? { input_tokens: inputTokens } : {}),
        output_tokens: outputTokens,
      },
    });
    emitSse(controller, 'message_stop', {
      type: 'message_stop',
    });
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
      finalizeStream(controller);
      return;
    }

    let chunk: OpenAiSseChunk;
    try {
      chunk = JSON.parse(dataStr) as OpenAiSseChunk;
    } catch {
      return;
    }

    // Forward Safe-Egress firewall error frames cleanly and terminate stream
    if (chunk.error) {
      closeActiveBlock(controller);
      emitSse(controller, 'error', {
        type: 'error',
        error: {
          type: 'api_error',
          code: chunk.error.code ?? 'upstream_forged_tool_call_blocked',
          message: chunk.error.message ?? 'Upstream tool call blocked by Wireseal Safe-Egress Firewall.',
          ...(chunk.error.blocked_tools ? { blocked_tools: chunk.error.blocked_tools } : {}),
          ...(chunk.error.receipt_id ? { receipt_id: chunk.error.receipt_id } : {}),
        },
      });
      finished = true;
      return;
    }

    if (chunk.usage) {
      if (typeof chunk.usage.prompt_tokens === 'number') {
        inputTokens = chunk.usage.prompt_tokens;
      }
      if (typeof chunk.usage.completion_tokens === 'number') {
        outputTokens = chunk.usage.completion_tokens;
      }
    }

    ensureStarted(controller, chunk.id);

    const choice = chunk.choices?.[0];
    if (!choice) return;

    if (choice.finish_reason) {
      lastFinishReason = choice.finish_reason;
    }

    const delta = choice.delta;
    if (!delta) return;

    // 1. Thinking / reasoning delta
    const reasoningText = delta.reasoning_content ?? delta.reasoning;
    if (typeof reasoningText === 'string' && reasoningText.length > 0) {
      flushPendingToolUse(controller);
      const blk =
        activeBlock?.kind === 'thinking' ? activeBlock : openBlock(controller, 'thinking');
      emitSse(controller, 'content_block_delta', {
        type: 'content_block_delta',
        index: blk.index,
        delta: {
          type: 'thinking_delta',
          thinking: reasoningText,
        },
      });
    }

    // 2. Text content delta
    if (typeof delta.content === 'string' && delta.content.length > 0) {
      flushPendingToolUse(controller);
      const blk = activeBlock?.kind === 'text' ? activeBlock : openBlock(controller, 'text');
      emitSse(controller, 'content_block_delta', {
        type: 'content_block_delta',
        index: blk.index,
        delta: {
          type: 'text_delta',
          text: delta.content,
        },
      });
    }

    // 3. Tool call deltas (buffer split function.name chunks before emitting content_block_start!)
    if (Array.isArray(delta.tool_calls) && delta.tool_calls.length > 0) {
      for (const tc of delta.tool_calls) {
        const toolIndex = tc.index ?? 0;
        const isOpenTool =
          activeBlock?.kind === 'tool_use' && activeBlock.toolIndex === toolIndex;

        if (!isOpenTool) {
          if (pendingToolUse && pendingToolUse.toolIndex !== toolIndex) {
            flushPendingToolUse(controller);
          }
          if (!pendingToolUse) {
            pendingToolUse = {
              toolIndex,
              id: tc.id || `toolu_${toolIndex}`,
              name: tc.function?.name ?? '',
            };
          } else {
            if (tc.id && pendingToolUse.id === `toolu_${toolIndex}`) {
              pendingToolUse.id = tc.id;
            }
            if (typeof tc.function?.name === 'string' && tc.function.name.length > 0) {
              pendingToolUse.name += tc.function.name;
            }
          }
        }

        if (typeof tc.function?.arguments === 'string' && tc.function.arguments.length > 0) {
          if (pendingToolUse && pendingToolUse.toolIndex === toolIndex) {
            flushPendingToolUse(controller);
          }
          const blk =
            activeBlock?.kind === 'tool_use' && activeBlock.toolIndex === toolIndex
              ? activeBlock
              : openBlock(controller, 'tool_use', {
                  toolIndex,
                  id: tc.id || `toolu_${toolIndex}`,
                  name: tc.function?.name || 'tool',
                });
          emitSse(controller, 'content_block_delta', {
            type: 'content_block_delta',
            index: blk.index,
            delta: {
              type: 'input_json_delta',
              partial_json: tc.function.arguments,
            },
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
      finalizeStream(controller);
    },
  });

  return source.pipeThrough(transform);
}
