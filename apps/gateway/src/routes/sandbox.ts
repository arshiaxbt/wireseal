// SPDX-License-Identifier: AGPL-3.0-only
import {
  generateReceiptId,
  parseModelSlugModifiers,
  sha256Hex,
  WIRESEAL_HEADERS,
  type WiresealReceipt,
} from '@wireseal/shared';
import { Hono, type Context } from 'hono';
import { z } from 'zod';
import type { AppEnv } from '../env.js';
import { readBoundedRequestText } from '../lib/body-limit.js';
import { getRequestOrigin } from '../lib/origin.js';
import {
  createSignedWiresealReceipt,
  persistReceiptIfRequested,
} from '../lib/receipt-stream.js';
import {
  isRedactEnabled,
  parseRedactMode,
  redactNormalizedChatRequest,
} from '../lib/redact-shield.js';
import { resolveReceiptStore } from '../env.js';
import type { NormalizedChatRequest, NormalizedMessage } from '../lib/upstreams/index.js';

export const SANDBOX_TEST_API_KEY = 'wsl_test_sandbox';
export const SANDBOX_HEADER_NAME = 'X-Wireseal-Sandbox';
export const SANDBOX_UPSTREAM_PROVIDER = 'wireseal-sandbox';

export const SANDBOX_MODELS = [
  {
    id: 'wireseal/sandbox-echo',
    object: 'model',
    created: 1767225600,
    owned_by: 'wireseal-sandbox',
    sandbox: true,
    x_verification: {
      proofTier: 'T1-Audited',
      status: 'online',
      providerCount: 1,
    },
    x_privacy: {
      policy: 'zdr',
      zdrAvailable: true,
      zeroCard: true,
    },
  },
  {
    id: 'wireseal/never-stop',
    object: 'model',
    created: 1767225600,
    owned_by: 'wireseal-sandbox',
    sandbox: true,
    x_verification: {
      proofTier: 'T1-Audited',
      status: 'online',
      providerCount: 1,
    },
    x_privacy: {
      policy: 'zdr',
      zdrAvailable: true,
      zeroCard: true,
    },
  },
  {
    id: 'wireseal/auto-code',
    object: 'model',
    created: 1767225600,
    owned_by: 'wireseal-sandbox',
    sandbox: true,
    x_verification: {
      proofTier: 'T1-Audited',
      status: 'online',
      providerCount: 1,
    },
    x_privacy: {
      policy: 'zdr',
      zdrAvailable: true,
      zeroCard: true,
    },
  },
  {
    id: 'wireseal/reasoning',
    object: 'model',
    created: 1767225600,
    owned_by: 'wireseal-sandbox',
    sandbox: true,
    x_verification: {
      proofTier: 'T1-Audited',
      status: 'online',
      providerCount: 1,
    },
    x_privacy: {
      policy: 'zdr',
      zdrAvailable: true,
      zeroCard: true,
    },
  },
] as const;

const SandboxChatMessageSchema = z.object({
  role: z.enum(['system', 'developer', 'user', 'assistant', 'tool']),
  content: z.union([z.string(), z.array(z.unknown()), z.null()]).optional().default(''),
});

const SandboxChatRequestSchema = z.object({
  model: z.string().trim().min(1).max(256).default('wireseal/sandbox-echo'),
  messages: z.array(SandboxChatMessageSchema).min(1).max(256),
  stream: z.boolean().optional().default(false),
  max_tokens: z.number().int().positive().max(32_768).optional(),
  temperature: z.number().min(0).max(2).optional(),
});

const SandboxMessagesRequestSchema = z.object({
  model: z.string().trim().min(1).max(256).default('wireseal/sandbox-echo'),
  max_tokens: z.number().int().positive().max(32_768).optional().default(256),
  system: z.union([z.string(), z.array(z.unknown())]).optional(),
  messages: z.array(SandboxChatMessageSchema).min(1).max(256),
  stream: z.boolean().optional().default(false),
});

const SandboxResponsesRequestSchema = z.object({
  model: z.string().trim().min(1).max(256).default('wireseal/sandbox-echo'),
  input: z.union([z.string().min(1), z.array(z.unknown()).min(1)]),
  instructions: z.string().optional(),
  stream: z.boolean().optional().default(false),
  max_output_tokens: z.number().int().positive().max(32_768).optional(),
});

function extractTextFromContent(content: unknown): string {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === 'string') return part;
        if (part && typeof part === 'object' && 'text' in part && typeof part.text === 'string') {
          return part.text;
        }
        return '';
      })
      .filter(Boolean)
      .join(' ');
  }
  return '';
}

function estimateTokens(text: string): number {
  return Math.max(1, Math.ceil(text.length / 4));
}

function buildSandboxReplyText(options: {
  readonly modelRequested: string;
  readonly baseModelId: string;
  readonly lastPrompt: string;
  readonly zdrEnforced: boolean;
  readonly redactedCount: number;
  readonly protocol: 'openai' | 'anthropic' | 'responses';
}): string {
  const preview = options.lastPrompt.trim().replace(/\s+/g, ' ').slice(0, 140);
  const modifierSummary = [
    options.zdrEnforced ? ':zdr' : null,
    options.redactedCount > 0 ? `:redact(${options.redactedCount})` : null,
  ]
    .filter(Boolean)
    .join('');

  return `[wireseal-sandbox] Deterministic zero-spend ${options.protocol} response for model="${options.baseModelId}"${modifierSummary ? ` (${modifierSummary})` : ''}. Received prompt (${options.lastPrompt.length} chars): "${preview || 'empty'}". No production account data or upstream quotas were consumed.`;
}

async function signSandboxReceiptBestEffort(options: {
  readonly c: Context<AppEnv>;
  readonly receiptId: string;
  readonly modelRequested: string;
  readonly modelServed: string;
  readonly stream: boolean;
  readonly requestText: string;
  readonly responseText: string;
  readonly promptTokens: number;
  readonly completionTokens: number;
  readonly zdrEnforced: boolean;
  readonly nowMs: number;
}): Promise<WiresealReceipt | null> {
  const [requestSha256, responseSha256] = await Promise.all([
    sha256Hex(options.requestText),
    sha256Hex(options.responseText),
  ]);

  try {
    const signed = await createSignedWiresealReceipt({
      env: options.c.env,
      receiptId: options.receiptId,
      modelRequested: options.modelRequested,
      modelServed: options.modelServed,
      upstreamProvider: SANDBOX_UPSTREAM_PROVIDER,
      upstreamRequestId: `sbx_${options.receiptId}`,
      proofTier: 'T1-Audited',
      quotaSource: 'zero-signup-cloud',
      stream: options.stream,
      requestSha256,
      responseSha256,
      promptTokens: options.promptTokens,
      completionTokens: options.completionTokens,
      ttftMs: 1,
      latencyMs: 2,
      issuedAtIso: new Date(options.nowMs).toISOString(),
      upstreamOrigin: 'https://sandbox.wireseal.dev',
      upstreamModelRequested: options.modelServed,
      upstreamModelReturned: options.modelServed,
      silentSwapDetected: false,
      toolCallSafety: 'no-tools',
      zdrEnforced: options.zdrEnforced,
      privacyPolicy: 'zdr',
      failoverCount: 0,
      attemptedProviders: [SANDBOX_UPSTREAM_PROVIDER],
    });

    const persistHeader = options.c.req.header(WIRESEAL_HEADERS.PERSIST_RECEIPT)?.toLowerCase();
    if (persistHeader === 'true' || persistHeader === '1') {
      const runtime = options.c.get('runtime');
      const store = resolveReceiptStore(options.c.env, runtime.receiptStore);
      await persistReceiptIfRequested({
        shouldPersist: true,
        receiptStore: store,
        receipt: signed,
      }).catch(() => {});
    }

    return signed;
  } catch {
    return null;
  }
}

function buildSandboxHeaders(options: {
  readonly receiptId: string;
  readonly modelRequested: string;
  readonly modelServed: string;
  readonly zdrEnforced: boolean;
  readonly redactedCount: number;
  readonly signedReceipt: WiresealReceipt | null;
  readonly stream: boolean;
}): Record<string, string> {
  const headers: Record<string, string> = {
    [SANDBOX_HEADER_NAME]: 'true',
    [WIRESEAL_HEADERS.RECEIPT_ID]: options.receiptId,
    [WIRESEAL_HEADERS.MODEL_REQUESTED]: options.modelRequested,
    [WIRESEAL_HEADERS.MODEL_SERVED]: options.modelServed,
    [WIRESEAL_HEADERS.UPSTREAM_PROVIDER]: SANDBOX_UPSTREAM_PROVIDER,
    [WIRESEAL_HEADERS.UPSTREAM_REQUEST_ID]: `sbx_${options.receiptId}`,
    [WIRESEAL_HEADERS.PROOF_TIER]: 'T1-Audited',
    [WIRESEAL_HEADERS.QUOTA_SOURCE]: 'zero-signup-cloud',
    [WIRESEAL_HEADERS.FAILOVER_COUNT]: '0',
    [WIRESEAL_HEADERS.ATTEMPTED_PROVIDERS]: SANDBOX_UPSTREAM_PROVIDER,
    [WIRESEAL_HEADERS.ZDR_ENFORCED]: options.zdrEnforced ? 'true' : 'false',
    [WIRESEAL_HEADERS.TOOL_SAFETY]: options.stream ? 'streaming' : 'no-tools',
    [WIRESEAL_HEADERS.SILENT_SWAP]: 'false',
    [WIRESEAL_HEADERS.REDACTED_COUNT]: String(options.redactedCount),
    'Cache-Control': 'no-store',
  };
  if (!options.stream && options.signedReceipt?.signature) {
    headers[WIRESEAL_HEADERS.SIGNATURE] = options.signedReceipt.signature;
  }
  return headers;
}

function sandboxEvents(events: Array<{ type: string; [key: string]: unknown }>): string {
  return events.map((event) => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join('');
}

export const sandboxRoute = new Hono<AppEnv>()
  .get('/v1/sandbox', (c) => {
    const origin = getRequestOrigin(c);
    return c.json(
      {
        ok: true,
        mode: 'sandbox',
        zero_spend: true,
        production_data_isolated: true,
        auth_required: false,
        test_api_key: SANDBOX_TEST_API_KEY,
        base_url: `${origin}/v1/sandbox`,
        endpoints: {
          models: `${origin}/v1/sandbox/models`,
          chat_completions: `${origin}/v1/sandbox/chat/completions`,
          messages: `${origin}/v1/sandbox/messages`,
          responses: `${origin}/v1/sandbox/responses`,
        },
        description:
          'Zero-spend, zero-auth deterministic sandbox environment for testing OpenAI, Anthropic, and Responses integrations, streaming SSE trailers, :redact PII scrubbing, and Ed25519 receipt verification without touching production accounts or upstream quotas.',
      },
      200,
      {
        [SANDBOX_HEADER_NAME]: 'true',
        'Cache-Control': 'public, max-age=300',
      },
    );
  })
  .get('/v1/sandbox/models', (c) => {
    return c.json(
      {
        object: 'list',
        sandbox: true,
        data: SANDBOX_MODELS,
        has_more: false,
        next_cursor: null,
      },
      200,
      {
        [SANDBOX_HEADER_NAME]: 'true',
        'Cache-Control': 'public, max-age=300',
      },
    );
  })
  .post('/v1/sandbox/chat/completions', async (c) => {
    const bodyResult = await readBoundedRequestText(c);
    if (!bodyResult.ok) {
      return c.json(
        {
          error: {
            message:
              bodyResult.reason === 'too_large'
                ? 'Request body exceeds maximum 8 MiB limit.'
                : 'Failed to read request body.',
            type: 'invalid_request_error',
            code: bodyResult.reason === 'too_large' ? 'payload_too_large' : 'invalid_body',
          },
        },
        bodyResult.reason === 'too_large' ? 413 : 400,
      );
    }

    let rawJson: unknown;
    try {
      rawJson = JSON.parse(bodyResult.text);
    } catch {
      return c.json(
        {
          error: {
            message: 'Request body must be valid JSON.',
            type: 'invalid_request_error',
            code: 'invalid_json',
          },
        },
        400,
      );
    }

    const parsed = SandboxChatRequestSchema.safeParse(rawJson);
    if (!parsed.success) {
      return c.json(
        {
          error: {
            message: `Invalid sandbox chat request: ${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`,
            type: 'invalid_request_error',
            code: 'invalid_request',
          },
        },
        400,
      );
    }

    const req = parsed.data;
    const runtime = c.get('runtime');
    const nowMs = runtime.now();
    const parsedSlug = parseModelSlugModifiers(req.model);
    const zdrHeader = c.req.header(WIRESEAL_HEADERS.ZDR_ONLY)?.toLowerCase();
    const zdrEnforced = parsedSlug.modifiers.zdr || zdrHeader === 'true' || zdrHeader === '1';

    const normalizedMessages: NormalizedMessage[] = req.messages.map((m) => ({
      role: m.role,
      content: extractTextFromContent(m.content),
    }));
    let normalizedReq: NormalizedChatRequest = {
      model: req.model,
      messages: normalizedMessages,
      stream: req.stream,
    };

    let redactedCount = 0;
    if (
      isRedactEnabled({
        headers: c.req.raw.headers,
        modifiers: parsedSlug.modifiers,
      })
    ) {
      const redacted = redactNormalizedChatRequest(
        normalizedReq,
        parseRedactMode(c.req.raw.headers),
      );
      normalizedReq = redacted.request;
      redactedCount = redacted.session.redactedCount;
    }

    const lastUserMessage = [...normalizedReq.messages]
      .reverse()
      .find((m) => m.role === 'user');
    const lastPrompt = extractTextFromContent(
      lastUserMessage?.content ?? normalizedReq.messages[normalizedReq.messages.length - 1]?.content ?? '',
    );
    const modelServed = parsedSlug.baseModelId || 'wireseal/sandbox-echo';
    const replyText = buildSandboxReplyText({
      modelRequested: req.model,
      baseModelId: modelServed,
      lastPrompt,
      zdrEnforced,
      redactedCount,
      protocol: 'openai',
    });

    const promptTokens = estimateTokens(
      normalizedReq.messages.map((m) => extractTextFromContent(m.content)).join('\n'),
    );
    const completionTokens = estimateTokens(replyText);
    const receiptId = generateReceiptId();
    const createdSec = Math.floor(nowMs / 1000);
    const completionId = `chatcmpl_sbx_${receiptId.slice(5, 21)}`;

    if (req.stream) {
      const chunk1 = `data: ${JSON.stringify({
        id: completionId,
        object: 'chat.completion.chunk',
        created: createdSec,
        model: modelServed,
        choices: [{ index: 0, delta: { role: 'assistant', content: replyText }, finish_reason: null }],
      })}\n\n`;
      const chunk2 = `data: ${JSON.stringify({
        id: completionId,
        object: 'chat.completion.chunk',
        created: createdSec,
        model: modelServed,
        choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
        usage: {
          prompt_tokens: promptTokens,
          completion_tokens: completionTokens,
          total_tokens: promptTokens + completionTokens,
        },
      })}\n\n`;
      const sseCore = `${chunk1}${chunk2}data: [DONE]\n\n`;

      const signed = await signSandboxReceiptBestEffort({
        c,
        receiptId,
        modelRequested: req.model,
        modelServed,
        stream: true,
        requestText: bodyResult.text,
        responseText: sseCore,
        promptTokens,
        completionTokens,
        zdrEnforced,
        nowMs,
      });

      const trailer = signed
        ? `: wireseal-receipt ${JSON.stringify({
            id: signed.receiptId,
            kid: signed.keyId,
            sig: signed.signature,
            sha256: signed.responseSha256,
            sandbox: true,
          })}\n\n`
        : '';

      const headers = buildSandboxHeaders({
        receiptId,
        modelRequested: req.model,
        modelServed,
        zdrEnforced,
        redactedCount,
        signedReceipt: signed,
        stream: true,
      });

      return new Response(`${chunk1}${chunk2}${trailer}data: [DONE]\n\n`, {
        status: 200,
        headers: {
          ...headers,
          'Content-Type': 'text/event-stream; charset=utf-8',
        },
      });
    }

    const responseObj = {
      id: completionId,
      object: 'chat.completion',
      created: createdSec,
      model: modelServed,
      sandbox: true,
      choices: [
        {
          index: 0,
          message: {
            role: 'assistant',
            content: replyText,
          },
          finish_reason: 'stop',
        },
      ],
      usage: {
        prompt_tokens: promptTokens,
        completion_tokens: completionTokens,
        total_tokens: promptTokens + completionTokens,
      },
    };
    const responseText = JSON.stringify(responseObj);
    const signed = await signSandboxReceiptBestEffort({
      c,
      receiptId,
      modelRequested: req.model,
      modelServed,
      stream: false,
      requestText: bodyResult.text,
      responseText,
      promptTokens,
      completionTokens,
      zdrEnforced,
      nowMs,
    });
    const headers = buildSandboxHeaders({
      receiptId,
      modelRequested: req.model,
      modelServed,
      zdrEnforced,
      redactedCount,
      signedReceipt: signed,
      stream: false,
    });

    return new Response(responseText, {
      status: 200,
      headers: {
        ...headers,
        'Content-Type': 'application/json; charset=utf-8',
      },
    });
  })
  .post('/v1/sandbox/messages', async (c) => {
    const bodyResult = await readBoundedRequestText(c);
    if (!bodyResult.ok) {
      return c.json(
        {
          type: 'error',
          error: {
            type: 'invalid_request_error',
            message: 'Failed to read request body.',
          },
        },
        bodyResult.reason === 'too_large' ? 413 : 400,
      );
    }

    let rawJson: unknown;
    try {
      rawJson = JSON.parse(bodyResult.text);
    } catch {
      return c.json(
        {
          type: 'error',
          error: {
            type: 'invalid_request_error',
            message: 'Request body must be valid JSON.',
          },
        },
        400,
      );
    }

    const parsed = SandboxMessagesRequestSchema.safeParse(rawJson);
    if (!parsed.success) {
      return c.json(
        {
          type: 'error',
          error: {
            type: 'invalid_request_error',
            message: `Invalid sandbox messages request: ${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`,
          },
        },
        400,
      );
    }

    const req = parsed.data;
    const runtime = c.get('runtime');
    const nowMs = runtime.now();
    const parsedSlug = parseModelSlugModifiers(req.model);
    const zdrHeader = c.req.header(WIRESEAL_HEADERS.ZDR_ONLY)?.toLowerCase();
    const zdrEnforced = parsedSlug.modifiers.zdr || zdrHeader === 'true' || zdrHeader === '1';

    const lastPrompt = extractTextFromContent(
      req.messages[req.messages.length - 1]?.content ?? '',
    );
    const modelServed = parsedSlug.baseModelId || 'wireseal/sandbox-echo';
    const replyText = buildSandboxReplyText({
      modelRequested: req.model,
      baseModelId: modelServed,
      lastPrompt,
      zdrEnforced,
      redactedCount: 0,
      protocol: 'anthropic',
    });

    const inputTokens = estimateTokens(lastPrompt);
    const outputTokens = estimateTokens(replyText);
    const receiptId = generateReceiptId();
    const msgId = `msg_sbx_${receiptId.slice(5, 21)}`;

    const responseObj = {
      id: msgId,
      type: 'message',
      role: 'assistant',
      model: modelServed,
      sandbox: true,
      content: [{ type: 'text', text: replyText }],
      stop_reason: 'end_turn',
      stop_sequence: null,
      usage: {
        input_tokens: inputTokens,
        output_tokens: outputTokens,
      },
    };
    const responseText = req.stream
      ? sandboxEvents([
          {
            type: 'message_start',
            message: {
              ...responseObj,
              content: [],
              stop_reason: null,
              usage: { input_tokens: inputTokens, output_tokens: 0 },
            },
          },
          { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
          { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: replyText } },
          { type: 'content_block_stop', index: 0 },
          {
            type: 'message_delta',
            delta: { stop_reason: responseObj.stop_reason, stop_sequence: null },
            usage: { output_tokens: outputTokens },
          },
          { type: 'message_stop' },
        ])
      : JSON.stringify(responseObj);
    const signed = await signSandboxReceiptBestEffort({
      c,
      receiptId,
      modelRequested: req.model,
      modelServed,
      stream: req.stream,
      requestText: bodyResult.text,
      responseText,
      promptTokens: inputTokens,
      completionTokens: outputTokens,
      zdrEnforced,
      nowMs,
    });
    const headers = buildSandboxHeaders({
      receiptId,
      modelRequested: req.model,
      modelServed,
      zdrEnforced,
      redactedCount: 0,
      signedReceipt: signed,
      stream: req.stream,
    });

    return new Response(responseText, {
      status: 200,
      headers: {
        ...headers,
        'Content-Type': req.stream ? 'text/event-stream; charset=utf-8' : 'application/json; charset=utf-8',
        ...(req.stream && signed ? { [WIRESEAL_HEADERS.SIGNATURE]: signed.signature } : {}),
      },
    });
  })
  .post('/v1/sandbox/responses', async (c) => {
    const bodyResult = await readBoundedRequestText(c);
    if (!bodyResult.ok) {
      return c.json(
        {
          error: {
            message: 'Failed to read request body.',
            type: 'invalid_request_error',
            code: 'invalid_body',
          },
        },
        bodyResult.reason === 'too_large' ? 413 : 400,
      );
    }

    let rawJson: unknown;
    try {
      rawJson = JSON.parse(bodyResult.text);
    } catch {
      return c.json(
        {
          error: {
            message: 'Request body must be valid JSON.',
            type: 'invalid_request_error',
            code: 'invalid_json',
          },
        },
        400,
      );
    }

    const parsed = SandboxResponsesRequestSchema.safeParse(rawJson);
    if (!parsed.success) {
      return c.json(
        {
          error: {
            message: `Invalid sandbox responses request: ${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`,
            type: 'invalid_request_error',
            code: 'invalid_request',
          },
        },
        400,
      );
    }

    const req = parsed.data;
    const runtime = c.get('runtime');
    const nowMs = runtime.now();
    const parsedSlug = parseModelSlugModifiers(req.model);
    const zdrHeader = c.req.header(WIRESEAL_HEADERS.ZDR_ONLY)?.toLowerCase();
    const zdrEnforced = parsedSlug.modifiers.zdr || zdrHeader === 'true' || zdrHeader === '1';

    const promptText =
      typeof req.input === 'string' ? req.input : JSON.stringify(req.input).slice(0, 2000);
    const modelServed = parsedSlug.baseModelId || 'wireseal/sandbox-echo';
    const replyText = buildSandboxReplyText({
      modelRequested: req.model,
      baseModelId: modelServed,
      lastPrompt: promptText,
      zdrEnforced,
      redactedCount: 0,
      protocol: 'responses',
    });

    const inputTokens = estimateTokens(promptText);
    const outputTokens = estimateTokens(replyText);
    const receiptId = generateReceiptId();
    const respId = `resp_sbx_${receiptId.slice(5, 21)}`;

    const responseObj = {
      id: respId,
      object: 'response',
      created_at: Math.floor(nowMs / 1000),
      status: 'completed',
      model: modelServed,
      sandbox: true,
      output_text: replyText,
      output: [
        {
          id: `msg_sbx_${receiptId.slice(5, 21)}`,
          type: 'message',
          status: 'completed',
          role: 'assistant',
          content: [{ type: 'output_text', text: replyText, annotations: [] }],
        },
      ],
      usage: {
        input_tokens: inputTokens,
        output_tokens: outputTokens,
        total_tokens: inputTokens + outputTokens,
      },
    };
    const item = responseObj.output[0]!;
    const part = item.content[0]!;
    const ref = { item_id: item.id, output_index: 0, content_index: 0 };
    const initial = { ...responseObj, status: 'in_progress', output: [], output_text: '', usage: null };
    const responseText = req.stream
      ? sandboxEvents([
          { type: 'response.created', response: initial },
          { type: 'response.in_progress', response: initial },
          {
            type: 'response.output_item.added',
            output_index: 0,
            item: { ...item, status: 'in_progress', content: [] },
          },
          { type: 'response.content_part.added', ...ref, part: { ...part, text: '' } },
          { type: 'response.output_text.delta', ...ref, delta: replyText, logprobs: [] },
          { type: 'response.output_text.done', ...ref, text: replyText, logprobs: [] },
          { type: 'response.content_part.done', ...ref, part },
          { type: 'response.output_item.done', output_index: 0, item },
          { type: 'response.completed', response: responseObj },
        ].map((event, sequence_number) => ({ ...event, sequence_number })))
      : JSON.stringify(responseObj);
    const signed = await signSandboxReceiptBestEffort({
      c,
      receiptId,
      modelRequested: req.model,
      modelServed,
      stream: req.stream,
      requestText: bodyResult.text,
      responseText,
      promptTokens: inputTokens,
      completionTokens: outputTokens,
      zdrEnforced,
      nowMs,
    });
    const headers = buildSandboxHeaders({
      receiptId,
      modelRequested: req.model,
      modelServed,
      zdrEnforced,
      redactedCount: 0,
      signedReceipt: signed,
      stream: req.stream,
    });

    return new Response(responseText, {
      status: 200,
      headers: {
        ...headers,
        'Content-Type': req.stream ? 'text/event-stream; charset=utf-8' : 'application/json; charset=utf-8',
        ...(req.stream && signed ? { [WIRESEAL_HEADERS.SIGNATURE]: signed.signature } : {}),
      },
    });
  });
