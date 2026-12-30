// SPDX-License-Identifier: AGPL-3.0-only
import { z } from 'zod';
import { translateOpenAiSse } from './openai-sse.js';
import type { ToolChatRequest } from './tool-safety.js';
import { getLocalStopSequence } from './upstreams/stop-sequences.js';
import {
  extractCachedReadTokens,
  isTokenCount,
  isToolSearchToolType,
  type NormalizedCacheControl,
  type NormalizedContentPart,
  type NormalizedMessage,
  type NormalizedToolCall,
  type NormalizedToolDefinition,
  type OpenAiChatCompletion,
  type ReasoningEffort,
} from './upstreams/types.js';

const AnthropicTextBlockSchema = z
  .object({
    type: z.literal('text'),
    text: z.string(),
    cache_control: z.unknown().optional(),
  })
  .passthrough();

const AnthropicImageSourceSchema = z.discriminatedUnion('type', [
  z
    .object({
      type: z.literal('base64'),
      media_type: z.string().min(1),
      data: z.string().min(1),
    })
    .passthrough(),
  z
    .object({
      type: z.literal('url'),
      url: z.string().url(),
    })
    .passthrough(),
]);

const AnthropicImageBlockSchema = z
  .object({
    type: z.literal('image'),
    source: AnthropicImageSourceSchema,
    cache_control: z.unknown().optional(),
  })
  .passthrough();

const AnthropicThinkingBlockSchema = z
  .object({
    type: z.literal('thinking'),
    thinking: z.string(),
    signature: z.string().nullable().optional(),
  })
  .passthrough();

const AnthropicRedactedThinkingBlockSchema = z
  .object({
    type: z.literal('redacted_thinking'),
    data: z.string().nullable().optional(),
  })
  .passthrough();

const AnthropicDocumentSourceSchema = z.union([
  z
    .object({
      type: z.literal('text'),
      media_type: z.string().nullable().optional(),
      data: z.string(),
    })
    .passthrough(),
  z
    .object({
      type: z.literal('base64'),
      media_type: z.string().nullable().optional(),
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
    source: AnthropicDocumentSourceSchema.nullable().optional(),
    title: z.string().nullable().optional(),
    context: z.string().nullable().optional(),
  })
  .passthrough();

const AnthropicToolUseBlockSchema = z
  .object({
    type: z.literal('tool_use'),
    id: z.string().min(1),
    name: z.string().min(1),
    input: z.record(z.string(), z.unknown()).nullable().optional().default({}),
  })
  .passthrough();

const AnthropicToolResultBlockSchema = z
  .object({
    type: z.literal('tool_result'),
    tool_use_id: z.string().min(1),
    content: z
      .union([
        z.string(),
        z.array(z.union([AnthropicTextBlockSchema, AnthropicImageBlockSchema, z.record(z.string(), z.unknown())])),
      ])
      .nullable()
      .optional(),
    is_error: z.boolean().nullable().optional(),
    cache_control: z.unknown().optional(),
  })
  .passthrough();

const KNOWN_STRICT_ANTHROPIC_BLOCK_TYPES = new Set([
  'text',
  'image',
  'thinking',
  'redacted_thinking',
  'document',
  'tool_use',
  'tool_result',
]);

/**
 * Permissive fallback for newer Claude Code / Anthropic server content blocks
 * (`server_tool_use`, `web_search_tool_result`, `mcp_tool_use`, `mcp_tool_result`,
 * `compaction`, `search_result`, `container_upload`, etc.) so Zod never 400s on them.
 */
const AnthropicUnknownBlockSchema = z
  .object({
    type: z.string().min(1),
  })
  .passthrough()
  .refine((block) => !KNOWN_STRICT_ANTHROPIC_BLOCK_TYPES.has(block.type), {
    message: 'Invalid known Anthropic content block shape',
  });

const AnthropicContentBlockSchema = z.union([
  AnthropicTextBlockSchema,
  AnthropicImageBlockSchema,
  AnthropicThinkingBlockSchema,
  AnthropicRedactedThinkingBlockSchema,
  AnthropicDocumentBlockSchema,
  AnthropicToolUseBlockSchema,
  AnthropicToolResultBlockSchema,
  AnthropicUnknownBlockSchema,
]);

type AnthropicContentBlock = z.infer<typeof AnthropicContentBlockSchema>;

const AnthropicMessageSchema = z
  .object({
    role: z.enum(['user', 'assistant']),
    content: z.union([z.string(), z.array(AnthropicContentBlockSchema)]),
  })
  .passthrough();

/**
 * Relaxed Anthropic tool schema supporting BOTH custom function tools AND Claude Code
 * typed built-in/server tools (e.g. `{ type: 'bash_20250124', name: 'bash' }`,
 * `{ type: 'text_editor_20250429', name: 'str_replace_based_edit_tool' }`) where
 * `input_schema` is omitted.
 */
export const AnthropicToolSchema = z
  .object({
    type: z.string().min(1).nullable().optional(),
    name: z.string().min(1),
    description: z.string().nullable().optional(),
    input_schema: z.record(z.string(), z.unknown()).nullable().optional(),
    defer_loading: z.boolean().nullable().optional(),
    cache_control: z.unknown().optional(),
  })
  .passthrough();

const AnthropicToolChoiceSchema = z.discriminatedUnion('type', [
  z
    .object({
      type: z.literal('auto'),
      disable_parallel_tool_use: z.boolean().nullable().optional(),
    })
    .passthrough(),
  z
    .object({
      type: z.literal('any'),
      disable_parallel_tool_use: z.boolean().nullable().optional(),
    })
    .passthrough(),
  z.object({ type: z.literal('none') }).passthrough(),
  z
    .object({
      type: z.literal('tool'),
      name: z.string().min(1),
      disable_parallel_tool_use: z.boolean().nullable().optional(),
    })
    .passthrough(),
]);

const AnthropicThinkingConfigSchema = z.discriminatedUnion('type', [
  z
    .object({
      type: z.literal('enabled'),
      budget_tokens: z.number().int().nonnegative().nullable().optional(),
    })
    .passthrough(),
  z.object({ type: z.literal('adaptive') }).passthrough(),
  z.object({ type: z.literal('disabled') }).passthrough(),
]);

const AnthropicSystemSchema = z.union([
  z.string(),
  z.array(
    z
      .object({
        type: z.literal('text'),
        text: z.string(),
        cache_control: z.unknown().optional(),
      })
      .passthrough(),
  ),
]);

export const AnthropicMessagesRequestSchema = z.object({
  model: z.string().min(1).max(512),
  max_tokens: z.number().int().positive(),
  system: AnthropicSystemSchema.nullable().optional(),
  messages: z.array(AnthropicMessageSchema).min(1),
  tools: z.array(AnthropicToolSchema).nullable().optional(),
  tool_choice: AnthropicToolChoiceSchema.nullable().optional(),
  thinking: AnthropicThinkingConfigSchema.nullable().optional(),
  temperature: z.number().min(0).max(2).nullable().optional(),
  top_p: z.number().min(0).max(1).nullable().optional(),
  top_k: z.number().int().positive().nullable().optional(),
  stop_sequences: z.array(z.string()).nullable().optional(),
  stream: z.boolean().nullable().optional().default(false),
  metadata: z
    .object({ user_id: z.string().nullable().optional() })
    .passthrough()
    .nullable()
    .optional(),
  cache_control: z.unknown().optional(),
  provider: z.unknown().optional(),
  prompt_cache_key: z.string().min(1).max(256).nullable().optional(),
  response_format: z.record(z.string(), z.unknown()).nullable().optional(),
  output_format: z
    .object({
      type: z.literal('json_schema'),
      schema: z.record(z.string(), z.unknown()),
      name: z.string().optional(),
      strict: z.boolean().optional(),
    })
    .passthrough()
    .nullable()
    .optional(),
});

export type AnthropicMessagesRequest = z.infer<typeof AnthropicMessagesRequestSchema>;

export const AnthropicCountTokensRequestSchema = z
  .object({
    model: z.string().min(1).max(512),
    system: AnthropicSystemSchema.nullable().optional(),
    messages: z.array(AnthropicMessageSchema).min(1),
    tools: z.array(AnthropicToolSchema).nullable().optional(),
    tool_choice: AnthropicToolChoiceSchema.nullable().optional(),
    thinking: AnthropicThinkingConfigSchema.nullable().optional(),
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

  if (req.system != null) {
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
      if (block.type === 'text' && 'text' in block && typeof block.text === 'string') {
        totalChars += block.text.length;
      } else if (block.type === 'thinking' && 'thinking' in block && typeof block.thinking === 'string') {
        totalChars += block.thinking.length;
      } else if (block.type === 'image') {
        imageTokens += 1024;
      } else if (block.type === 'tool_use' && 'name' in block && typeof block.name === 'string') {
        const inputVal = 'input' in block ? block.input : undefined;
        totalChars += block.name.length + JSON.stringify(inputVal ?? {}).length + 16;
      } else if (block.type === 'tool_result') {
        const contentVal = 'content' in block
          ? (block.content as z.infer<typeof AnthropicToolResultBlockSchema>['content'])
          : undefined;
        const isErr = 'is_error' in block ? block.is_error === true : false;
        const extracted = extractToolResultContent(contentVal, isErr);
        totalChars += extracted.text.length + 12;
        imageTokens += extracted.images.length * 1024;
      } else if (block.type === 'document') {
        totalChars +=
          extractAnthropicDocumentText(block as z.infer<typeof AnthropicDocumentBlockSchema>).length +
          12;
      } else if (block.type !== 'redacted_thinking') {
        const fallbackText = extractFallbackAnthropicBlockText(block as Record<string, unknown>);
        if (fallbackText.length > 0) {
          totalChars += fallbackText.length + 8;
        }
      }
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
    readonly cache_read_input_tokens?: number;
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

function extractImageBlockToNormalizedPart(
  item: Record<string, unknown>,
): NormalizedContentPart | null {
  if (item.type !== 'image') return null;
  const source = item.source;
  if (!source || typeof source !== 'object' || Array.isArray(source)) return null;
  const srcObj = source as Record<string, unknown>;
  let url: string | null = null;
  if (
    srcObj.type === 'base64' &&
    typeof srcObj.media_type === 'string' &&
    srcObj.media_type.length > 0 &&
    typeof srcObj.data === 'string' &&
    srcObj.data.length > 0
  ) {
    url = `data:${srcObj.media_type};base64,${srcObj.data}`;
  } else if (srcObj.type === 'url' && typeof srcObj.url === 'string' && srcObj.url.length > 0) {
    url = srcObj.url;
  }
  if (!url) return null;
  const cc = extractCacheControl(item.cache_control);
  return {
    type: 'image_url',
    image_url: { url },
    ...(cc ? { cache_control: cc } : {}),
  };
}

function extractFallbackAnthropicBlockText(block: Record<string, unknown>): string {
  const blockType = typeof block.type === 'string' ? block.type : '';
  // Server-executed tool invocation metadata should not become fake client tool_calls or noisy JSON
  if (blockType === 'server_tool_use' || blockType === 'mcp_tool_use') {
    return '';
  }

  if (blockType === 'compaction') {
    if (typeof block.content === 'string' && block.content.trim().length > 0) {
      return block.content;
    }
    return '';
  }

  if (blockType === 'search_result') {
    const parts: string[] = [];
    if (typeof block.title === 'string' && block.title.trim().length > 0) {
      parts.push(`[Search Result: ${block.title.trim()}]`);
    }
    if (typeof block.source === 'string' && block.source.trim().length > 0) {
      parts.push(`Source: ${block.source.trim()}`);
    }
    if (Array.isArray(block.content)) {
      for (const item of block.content) {
        if (item && typeof item === 'object' && typeof (item as { text?: unknown }).text === 'string') {
          parts.push((item as { text: string }).text);
        }
      }
    } else if (typeof block.content === 'string' && block.content.length > 0) {
      parts.push(block.content);
    }
    return parts.join('\n');
  }

  if (blockType === 'web_search_tool_result' || blockType === 'mcp_tool_result') {
    if (typeof block.content === 'string') {
      return block.content;
    }
    if (Array.isArray(block.content)) {
      const parts: string[] = [];
      for (const item of block.content) {
        if (typeof item === 'string') {
          parts.push(item);
        } else if (item && typeof item === 'object') {
          const obj = item as Record<string, unknown>;
          if (typeof obj.text === 'string' && obj.text.length > 0) {
            parts.push(obj.text);
          } else if (typeof obj.title === 'string' || typeof obj.url === 'string') {
            const title = typeof obj.title === 'string' ? obj.title : '';
            const url = typeof obj.url === 'string' ? obj.url : '';
            parts.push([title, url].filter(Boolean).join(' - '));
          }
        }
      }
      return parts.join('\n');
    }
    return '';
  }

  if (typeof block.text === 'string' && block.text.length > 0) {
    return block.text;
  }
  if (typeof block.content === 'string' && block.content.length > 0) {
    return block.content;
  }
  return '';
}

function extractToolResultContent(
  content: z.infer<typeof AnthropicToolResultBlockSchema>['content'],
  isError: boolean,
): { readonly text: string; readonly images: readonly NormalizedContentPart[] } {
  const images: NormalizedContentPart[] = [];
  let text = '';

  if (typeof content === 'string') {
    text = content;
  } else if (Array.isArray(content)) {
    const parts: string[] = [];
    for (const item of content) {
      if (!item || typeof item !== 'object') continue;
      const obj = item as Record<string, unknown>;
      if (obj.type === 'text' && typeof obj.text === 'string') {
        parts.push(obj.text);
      } else if (obj.type === 'image') {
        const imgPart = extractImageBlockToNormalizedPart(obj);
        if (imgPart) {
          images.push(imgPart);
        }
      } else if (obj.type === 'document') {
        const docText = extractAnthropicDocumentText(
          obj as z.infer<typeof AnthropicDocumentBlockSchema>,
        );
        if (docText.length > 0) {
          parts.push(docText);
        }
      } else {
        parts.push(JSON.stringify(obj));
      }
    }
    text =
      parts.length > 0
        ? parts.join('\n')
        : images.length > 0
          ? '[Image attached in follow-up user message]'
          : '';
  }

  if (isError) {
    text = `[Tool Error]\n${text}`;
  }

  return { text, images };
}

function mapThinkingToReasoningEffort(
  thinking: AnthropicMessagesRequest['thinking'],
): ReasoningEffort | undefined {
  if (!thinking || thinking.type === 'disabled') return undefined;
  if (thinking.type === 'adaptive') return 'medium';
  const budget = thinking.budget_tokens ?? 4096;
  if (budget === 0) return undefined;
  if (budget >= 8192) return 'high';
  if (budget >= 2048) return 'medium';
  return 'low';
}

function extractReasoningDetails(details: unknown): string {
  if (!Array.isArray(details) || details.length === 0) return '';
  const parts: string[] = [];
  for (const item of details) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    if (obj.type === 'reasoning.encrypted') continue;
    if (typeof obj.text === 'string' && obj.text.length > 0) {
      parts.push(obj.text);
    } else if (typeof obj.summary === 'string' && obj.summary.length > 0) {
      parts.push(obj.summary);
    } else if (typeof obj.content === 'string' && obj.content.length > 0) {
      parts.push(obj.content);
    }
  }
  return parts.join('');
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
): ToolChatRequest {
  const messages: NormalizedMessage[] = [];

  if (req.system != null) {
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
      const assistantContentParts: NormalizedContentPart[] = [];
      let assistantHasCacheControl = false;
      const thinkingParts: string[] = [];
      const toolCalls: NormalizedToolCall[] = [];

      for (const block of msg.content) {
        if (block.type === 'text' && 'text' in block && typeof block.text === 'string') {
          textParts.push(block.text);
          const cc = extractCacheControl((block as { cache_control?: unknown }).cache_control);
          if (cc) assistantHasCacheControl = true;
          assistantContentParts.push({
            type: 'text',
            text: block.text,
            ...(cc ? { cache_control: cc } : {}),
          });
        } else if (
          block.type === 'thinking' &&
          'thinking' in block &&
          typeof block.thinking === 'string'
        ) {
          thinkingParts.push(block.thinking);
        } else if (block.type === 'redacted_thinking') {
          // Safely ignore opaque Anthropic redacted_thinking blocks during normalization
          continue;
        } else if (block.type === 'document') {
          const docText = extractAnthropicDocumentText(
            block as z.infer<typeof AnthropicDocumentBlockSchema>,
          );
          if (docText.length > 0) {
            textParts.push(docText);
            const cc = extractCacheControl((block as { cache_control?: unknown }).cache_control);
            if (cc) assistantHasCacheControl = true;
            assistantContentParts.push({
              type: 'text',
              text: docText,
              ...(cc ? { cache_control: cc } : {}),
            });
          }
        } else if (
          block.type === 'tool_use' &&
          'id' in block &&
          typeof block.id === 'string' &&
          'name' in block &&
          typeof block.name === 'string'
        ) {
          const inputVal = 'input' in block ? block.input : undefined;
          toolCalls.push({
            id: block.id,
            type: 'function',
            function: {
              name: block.name,
              arguments: JSON.stringify(inputVal ?? {}),
            },
          });
        } else {
          const fallbackText = extractFallbackAnthropicBlockText(block as Record<string, unknown>);
          if (fallbackText.length > 0) {
            textParts.push(fallbackText);
            assistantContentParts.push({ type: 'text', text: fallbackText });
          }
        }
      }

      const contentText = textParts.join('');
      const assistantContent: NormalizedMessage['content'] =
        assistantHasCacheControl && assistantContentParts.length > 0
          ? assistantContentParts
          : contentText.length > 0
            ? contentText
            : toolCalls.length > 0
              ? null
              : '';
      messages.push({
        role: 'assistant',
        content: assistantContent,
        ...(thinkingParts.length > 0 ? { reasoning_content: thinkingParts.join('\n') } : {}),
        ...(toolCalls.length > 0 ? { tool_calls: toolCalls } : {}),
      });
      continue;
    }

    // User role: split tool_result blocks into OpenAI `role: 'tool'` messages FIRST,
    // extracting any tool_result image blocks into the trailing `role: 'user'` message,
    // followed by any remaining text/image/document blocks in a `role: 'user'` message.
    const toolResultMessages: NormalizedMessage[] = [];
    const userContentParts: NormalizedContentPart[] = [];

    for (const block of msg.content) {
      if (
        block.type === 'tool_result' &&
        'tool_use_id' in block &&
        typeof block.tool_use_id === 'string'
      ) {
        const contentVal = 'content' in block
          ? (block.content as z.infer<typeof AnthropicToolResultBlockSchema>['content'])
          : undefined;
        const isErr = 'is_error' in block ? block.is_error === true : false;
        const extracted = extractToolResultContent(contentVal, isErr);
        let toolResultCacheControl = extractCacheControl(
          (block as { cache_control?: unknown }).cache_control,
        );
        if (!toolResultCacheControl && Array.isArray(contentVal)) {
          for (const item of contentVal) {
            if (item && typeof item === 'object' && 'cache_control' in item) {
              const nestedCc = extractCacheControl(
                (item as { cache_control?: unknown }).cache_control,
              );
              if (nestedCc) {
                toolResultCacheControl = nestedCc;
                break;
              }
            }
          }
        }
        toolResultMessages.push({
          role: 'tool',
          tool_call_id: block.tool_use_id,
          content: toolResultCacheControl
            ? [{ type: 'text', text: extracted.text, cache_control: toolResultCacheControl }]
            : extracted.text,
        });
        if (extracted.images.length > 0) {
          userContentParts.push(...extracted.images);
        }
      } else if (block.type === 'text' && 'text' in block && typeof block.text === 'string') {
        const cc = extractCacheControl((block as { cache_control?: unknown }).cache_control);
        userContentParts.push({
          type: 'text',
          text: block.text,
          ...(cc ? { cache_control: cc } : {}),
        });
      } else if (block.type === 'document') {
        const docText = extractAnthropicDocumentText(
          block as z.infer<typeof AnthropicDocumentBlockSchema>,
        );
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
        const imgPart = extractImageBlockToNormalizedPart(block as Record<string, unknown>);
        if (imgPart) {
          userContentParts.push(imgPart);
        }
      } else {
        const fallbackText = extractFallbackAnthropicBlockText(block as Record<string, unknown>);
        if (fallbackText.length > 0) {
          userContentParts.push({
            type: 'text',
            text: fallbackText,
          });
        }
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

  const tools: NormalizedToolDefinition[] | undefined = req.tools
    ? req.tools.map((t): NormalizedToolDefinition => {
        const cc = extractCacheControl((t as { cache_control?: unknown }).cache_control);
        if (isToolSearchToolType(t.type)) {
          const {
            type: toolType,
            name,
            description,
            input_schema,
            cache_control: _rawCc,
            ...rest
          } = t as Record<string, unknown>;
          return {
            ...rest,
            type: String(toolType),
            name: String(name),
            ...(typeof description === 'string' && description.length > 0 ? { description } : {}),
            ...(input_schema && typeof input_schema === 'object'
              ? { input_schema: input_schema as Record<string, unknown> }
              : {}),
            ...(cc ? { cache_control: cc } : {}),
          };
        }
        const deferLoading = (t as { defer_loading?: unknown }).defer_loading;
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
          ...(typeof deferLoading === 'boolean' ? { defer_loading: deferLoading } : {}),
          ...(cc ? { cache_control: cc } : {}),
        };
      })
    : undefined;

  const reasoningEffort = mapThinkingToReasoningEffort(req.thinking);

  const normalizedResponseFormat =
    req.response_format ??
    (req.output_format && req.output_format.type === 'json_schema'
      ? {
          type: 'json_schema',
          json_schema: {
            name: req.output_format.name ?? 'response',
            strict: req.output_format.strict ?? true,
            schema: req.output_format.schema,
          },
        }
      : undefined);

  return {
    model: req.model,
    messages,
    stream: req.stream ?? false,
    max_tokens: req.max_tokens,
    ...(req.temperature != null ? { temperature: req.temperature } : {}),
    ...(req.top_p != null ? { top_p: req.top_p } : {}),
    ...(req.stop_sequences && req.stop_sequences.length > 0 ? { stop: req.stop_sequences } : {}),
    ...(tools && tools.length > 0 ? { tools } : {}),
    ...(typeof req.tool_choice?.disable_parallel_tool_use === 'boolean'
      ? { parallel_tool_calls: !req.tool_choice.disable_parallel_tool_use }
      : {}),
    ...(req.tool_choice != null ? { tool_choice: mapToolChoice(req.tool_choice) } : {}),
    ...(reasoningEffort ? { reasoning_effort: reasoningEffort } : {}),
    ...(normalizedResponseFormat ? { response_format: normalizedResponseFormat } : {}),
    ...(req.metadata?.user_id ? { user: req.metadata.user_id } : {}),
    ...(req.prompt_cache_key ? { prompt_cache_key: req.prompt_cache_key } : {}),
  };
}

export function mapOpenAiFinishReasonToAnthropic(
  finishReason: string | null | undefined,
  hasToolUse: boolean,
): AnthropicMessageResponse['stop_reason'] {
  if (finishReason === 'length') return 'max_tokens';
  if (finishReason === 'content_filter') return 'refusal';
  if (hasToolUse || finishReason === 'tool_calls' || finishReason === 'function_call') {
    return 'tool_use';
  }
  return 'end_turn';
}

function safeParseToolArguments(raw: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(raw || '{}');
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // Invalid input cannot be represented as an executable Anthropic tool block.
  }
  return null;
}

/**
 * Translates a non-streaming OpenAI ChatCompletion into an Anthropic Message response,
 * mapping BOTH `message.reasoning_content` AND `message.reasoning` into `thinking` blocks.
 */
export function openAiToAnthropicResponse(
  completion: OpenAiChatCompletion,
  servedModelId: string,
): AnthropicMessageResponse {
  const choice = completion.choices?.find((c, i) => (c.index ?? i) === 0);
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

  const msgWithDetails = message as
    | (typeof message & { readonly reasoning_details?: unknown })
    | undefined;
  const reasoningText =
    message?.reasoning_content ||
    message?.reasoning ||
    extractReasoningDetails(msgWithDetails?.reasoning_details);
  if (typeof reasoningText === 'string' && reasoningText.length > 0) {
    content.push({ type: 'thinking', thinking: reasoningText, signature: '' });
  }

  if (typeof message?.content === 'string' && message.content.length > 0) {
    content.push({ type: 'text', text: message.content });
  }

  const normalizedToolCalls: NormalizedToolCall[] = Array.isArray(message?.tool_calls)
    ? [...message.tool_calls]
    : [];
  if (
    normalizedToolCalls.length === 0 &&
    message?.function_call &&
    typeof message.function_call.name === 'string' &&
    message.function_call.name.trim().length > 0
  ) {
    normalizedToolCalls.push({
      id: `toolu_fc_${completion.id.replace(/^chatcmpl[-_]?/, '') || '0'}`,
      type: 'function',
      function: {
        name: message.function_call.name.trim(),
        arguments:
          typeof message.function_call.arguments === 'string'
            ? message.function_call.arguments
            : '{}',
      },
    });
  }

  const stopSequence = getLocalStopSequence(choice);
  const stopReason = stopSequence
    ? 'stop_sequence'
    : mapOpenAiFinishReasonToAnthropic(choice?.finish_reason, normalizedToolCalls.length > 0);
  for (const tc of normalizedToolCalls) {
    if (stopReason !== 'tool_use') break;
    const input = safeParseToolArguments(tc.function.arguments);
    if (!input) continue;
    content.push({
      type: 'tool_use',
      id: tc.id,
      name: tc.function.name,
      input,
    });
  }

  if (content.length === 0) {
    content.push({ type: 'text', text: '' });
  }

  const cleanId = completion.id.startsWith('msg_')
    ? completion.id
    : `msg_${completion.id.replace(/^chatcmpl[-_]?/, '')}`;

  const cachedReadTokens = extractCachedReadTokens(completion.usage);

  return {
    id: cleanId,
    type: 'message',
    role: 'assistant',
    model: servedModelId,
    content,
    stop_reason: stopReason,
    stop_sequence: stopSequence,
    usage: {
      input_tokens: completion.usage?.prompt_tokens ?? 0,
      output_tokens: completion.usage?.completion_tokens ?? 0,
      ...(cachedReadTokens > 0 ? { cache_read_input_tokens: cachedReadTokens } : {}),
    },
  };
}

type TextBlockKind = 'thinking' | 'text';

interface ToolBlockState {
  readonly kind: 'tool_use';
  readonly toolIndex: number;
  id: string;
  name: string;
  readonly bufferedArgs: string[];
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
    readonly wireseal?: unknown;
  };
  readonly choices?: ReadonlyArray<{
    readonly index?: number;
    readonly delta?: {
      readonly content?: string | null;
      readonly reasoning_content?: string | null;
      readonly reasoning?: string | null;
      readonly reasoning_details?: unknown;
      readonly tool_calls?: readonly OpenAiSseDeltaToolCall[];
      readonly function_call?: {
        readonly name?: string;
        readonly arguments?: string;
      } | null;
    };
    readonly finish_reason?: string | null;
    readonly stop_sequence?: string;
  }>;
  readonly usage?: {
    readonly prompt_tokens?: number;
    readonly completion_tokens?: number;
  };
}

/**
 * Translates OpenAI SSE chunks into valid Anthropic Messages SSE events:
 * `message_start`, `content_block_start`, `content_block_delta` (`text_delta` / `thinking_delta` /
 * `input_json_delta`), `content_block_stop`, `message_delta`, `message_stop`.
 * Preserves Safe-Egress firewall `error` events cleanly before closing.
 */
export function createOpenAiToAnthropicSseStream(
  source: ReadableStream<Uint8Array>,
  servedModelId: string,
  fallbackMessageId?: string,
): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  let started = false;
  let nextBlockIndex = 0;
  let activeBlock: { index: number; kind: TextBlockKind } | null = null;
  let messageId = fallbackMessageId ?? `msg_${Date.now().toString(36)}`;
  let inputTokens = 0;
  let outputTokens = 0;
  let cachedTokens = 0;
  let stopSequence: string | null = null;
  const toolBlocks = new Map<number, ToolBlockState>();
  const pending: Array<ToolBlockState | { kind: TextBlockKind; value: string }> = [];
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

  function emitText(
    controller: TransformStreamDefaultController<Uint8Array>,
    kind: TextBlockKind,
    value: string,
  ): void {
    if (activeBlock?.kind !== kind) {
      closeActiveBlock(controller);
      activeBlock = { index: nextBlockIndex++, kind };
      emitSse(controller, 'content_block_start', {
        type: 'content_block_start',
        index: activeBlock.index,
        content_block: kind === 'thinking'
          ? { type: kind, thinking: '', signature: '' }
          : { type: kind, text: '' },
      });
    }
    emitSse(controller, 'content_block_delta', {
      type: 'content_block_delta',
      index: activeBlock.index,
      delta: kind === 'thinking'
        ? { type: 'thinking_delta', thinking: value }
        : { type: 'text_delta', text: value },
    });
  }

  function finalizeStream(controller: TransformStreamDefaultController<Uint8Array>, sawDone: boolean): void {
    ensureStarted(controller);
    if (!sawDone && !lastFinishReason) {
      closeActiveBlock(controller);
      emitSse(controller, 'error', {
        type: 'error',
        error: {
          type: 'api_error',
          code: 'upstream_stream_error',
          message: 'Upstream closed the stream before completion.',
        },
      });
      return;
    }
    const reason = stopSequence
      ? 'stop_sequence'
      : mapOpenAiFinishReasonToAnthropic(lastFinishReason, toolBlocks.size > 0);
    // A tool index can recur after any text, thinking, or parallel call. Drain in
    // order of first appearance only when the finish reason permits tool use.
    for (const block of pending) {
      if (block.kind !== 'tool_use') {
        emitText(controller, block.kind, block.value);
        continue;
      }
      if (reason !== 'tool_use' || !block.name) continue;
      closeActiveBlock(controller);
      const index = nextBlockIndex++;
      emitSse(controller, 'content_block_start', {
        type: 'content_block_start',
        index,
        content_block: {
          type: 'tool_use',
          id: block.id || 'toolu_' + block.toolIndex,
          name: block.name,
          input: {},
        },
      });
      for (const partial of block.bufferedArgs.length ? block.bufferedArgs : ['{}']) {
        emitSse(controller, 'content_block_delta', {
          type: 'content_block_delta',
          index,
          delta: { type: 'input_json_delta', partial_json: partial },
        });
      }
      emitSse(controller, 'content_block_stop', { type: 'content_block_stop', index });
    }
    closeActiveBlock(controller);
    emitSse(controller, 'message_delta', {
      type: 'message_delta',
      delta: { stop_reason: reason, stop_sequence: stopSequence },
      usage: {
        ...(inputTokens > 0 ? { input_tokens: inputTokens } : {}),
        output_tokens: outputTokens,
        cache_read_input_tokens: cachedTokens,
      },
    });
    emitSse(controller, 'message_stop', { type: 'message_stop' });
  }

  function processChunk(
    controller: TransformStreamDefaultController<Uint8Array>,
    chunk: OpenAiSseChunk,
  ): void {
    // Forward Safe-Egress firewall or upstream mid-stream error frames cleanly and terminate stream
    if (chunk.error) {
      closeActiveBlock(controller);
      toolBlocks.clear();
      const errType =
        chunk.error.code === 'upstream_forged_tool_call_blocked'
          ? 'api_error'
          : chunk.error.type || 'api_error';
      emitSse(controller, 'error', {
        type: 'error',
        error: {
          type: errType,
          ...(chunk.error.code ? { code: chunk.error.code } : {}),
          message: chunk.error.message ?? 'Upstream streaming error.',
          ...(chunk.error.blocked_tools ? { blocked_tools: chunk.error.blocked_tools } : {}),
          ...(chunk.error.receipt_id ? { receipt_id: chunk.error.receipt_id } : {}),
          ...(chunk.error.wireseal !== undefined ? { wireseal: chunk.error.wireseal } : {}),
        },
      });
      return;
    }

    if (chunk.usage) {
      cachedTokens = Math.max(cachedTokens, extractCachedReadTokens(chunk.usage));
      const { prompt_tokens, completion_tokens } = chunk.usage;
      if (isTokenCount(prompt_tokens) && prompt_tokens) inputTokens = prompt_tokens;
      if (isTokenCount(completion_tokens) && completion_tokens) outputTokens = completion_tokens;
    }

    ensureStarted(controller, chunk.id);

    // Strictly select choice index 0 so non-zero choice indices can never splice tool names or args (F-05)
    const choice = chunk.choices?.find((c, i) => (c.index ?? i) === 0);
    if (!choice) return;

    if (choice.finish_reason) {
      lastFinishReason = choice.finish_reason;
      if (choice.finish_reason === 'stop' && typeof choice.stop_sequence === 'string') {
        stopSequence = choice.stop_sequence;
      }
    }

    const delta = choice.delta;
    if (!delta) return;

    const reasoning = delta.reasoning_content || delta.reasoning || extractReasoningDetails(delta.reasoning_details);
    for (const [kind, value] of [['thinking', reasoning], ['text', delta.content]] as const) {
      if (typeof value !== 'string' || !value) continue;
      if (toolBlocks.size) pending.push({ kind, value });
      else emitText(controller, kind, value);
    }

    // Tool call deltas keyed by tc.index (normalizes legacy delta.function_call into tool_calls[0])
    const effectiveToolCalls: readonly OpenAiSseDeltaToolCall[] =
      Array.isArray(delta.tool_calls) && delta.tool_calls.length > 0
        ? delta.tool_calls
        : delta.function_call && typeof delta.function_call === 'object'
          ? [{ index: 0, id: 'toolu_fc_0', function: delta.function_call }]
          : [];
    for (const tc of effectiveToolCalls) {
      const toolIndex = tc.index ?? 0;
      let state = toolBlocks.get(toolIndex);
      if (!state) {
        state = { kind: 'tool_use', toolIndex, id: '', name: '', bufferedArgs: [] };
        toolBlocks.set(toolIndex, state);
        pending.push(state);
      }
      if (tc.id && !state.id) state.id = tc.id;
      if (tc.function?.name && !state.bufferedArgs.length) state.name += tc.function.name;
      if (tc.function?.arguments) state.bufferedArgs.push(tc.function.arguments);
    }
  }

  return translateOpenAiSse(source, processChunk, finalizeStream);
}
