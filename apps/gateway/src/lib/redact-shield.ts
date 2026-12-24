// SPDX-License-Identifier: AGPL-3.0-only
import { WIRESEAL_HEADERS, type ModelSlugModifiers } from '@wireseal/shared';
import type { AuthenticatedPrincipal } from './auth.js';
import type {
  NormalizedChatRequest,
  NormalizedContentPart,
  NormalizedMessage,
  OpenAiChatCompletion,
} from './upstreams/types.js';

const PLACEHOLDER_PREFIX = '__WSL_SECRET_';
const FULL_PLACEHOLDER_REGEX = /__WSL_SECRET_\d+__/g;
const PARTIAL_PLACEHOLDER_REGEX = /^__WSL_SECRET_\d*_?$/;
const MAX_PARTIAL_TAIL_LEN = 26;

export type RedactMode = 'reversible' | 'one-way';

export interface RedactionSession {
  readonly active: boolean;
  readonly mode: RedactMode;
  readonly secretToPlaceholder: Map<string, string>;
  readonly placeholderToSecret: Map<string, string>;
  readonly redactedCount: number;
  readonly replacementCount: number;
}

export function isRedactEnabled(options: {
  readonly headers: Headers;
  readonly modifiers?: Pick<ModelSlugModifiers, 'redact'>;
  readonly principal?: Pick<AuthenticatedPrincipal, 'redactSecrets'>;
}): boolean {
  if (options.modifiers?.redact) return true;
  if (options.principal?.redactSecrets === true) return true;
  const raw = options.headers.get(WIRESEAL_HEADERS.REDACT)?.trim().toLowerCase();
  return raw === 'true' || raw === '1';
}

export function parseRedactMode(headers: Headers): RedactMode {
  const raw = headers.get(WIRESEAL_HEADERS.REDACT_MODE)?.trim().toLowerCase();
  return raw === 'one-way' ? 'one-way' : 'reversible';
}

interface SecretDetectionRule {
  readonly regex: RegExp;
  readonly mode: 'whole' | 'bearer-token' | 'url-trim';
}

/**
 * Ordered high-precision secret & PII detection rules.
 * PEM blocks, DB connection URLs, JWTs, and API keys run BEFORE generic email detection
 * so credentials embedded inside URLs (e.g. `postgres://user:pass@host/db`) are captured
 * atomically as a single secret rather than partially matched as an email address.
 */
const SECRET_RULES: readonly SecretDetectionRule[] = [
  // 1. PEM private keys (RSA, EC, OPENSSH, PKCS8, ENCRYPTED, etc.)
  {
    regex: /-----BEGIN [^-]*PRIVATE KEY-----[\s\S]+?-----END [^-]*PRIVATE KEY-----/g,
    mode: 'whole',
  },
  // 2. DB / broker connection URLs with credentials or host info
  {
    regex: /(?:postgres|postgresql|mysql|mongodb(?:\+srv)?|redis|amqp):\/\/[^\s"'`<>]+/gi,
    mode: 'url-trim',
  },
  // 3. JWT tokens (header.payload.signature)
  {
    regex: /eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g,
    mode: 'whole',
  },
  // 4. Provider & platform API keys
  { regex: /(?<![A-Za-z0-9_-])wsl_live_[A-Za-z0-9_-]{16,}(?![A-Za-z0-9_-])/g, mode: 'whole' },
  { regex: /(?<![A-Za-z0-9_-])github_pat_[A-Za-z0-9_]{20,}(?![A-Za-z0-9_-])/g, mode: 'whole' },
  { regex: /(?<![A-Za-z0-9_-])ghp_[A-Za-z0-9]{20,}(?![A-Za-z0-9_-])/g, mode: 'whole' },
  { regex: /(?<![A-Za-z0-9_-])AIza[A-Za-z0-9_-]{30,}(?![A-Za-z0-9_-])/g, mode: 'whole' },
  { regex: /(?<![A-Za-z0-9_-])nvapi-[A-Za-z0-9_-]{20,}(?![A-Za-z0-9_-])/g, mode: 'whole' },
  { regex: /(?<![A-Za-z0-9_-])gsk_[A-Za-z0-9]{20,}(?![A-Za-z0-9_-])/g, mode: 'whole' },
  { regex: /(?<![A-Za-z0-9_-])xox[baprs]-[A-Za-z0-9-]{10,}(?![A-Za-z0-9_-])/g, mode: 'whole' },
  { regex: /(?<![A-Za-z0-9_-])AKIA[0-9A-Z]{16}(?![A-Za-z0-9_-])/g, mode: 'whole' },
  { regex: /(?<![A-Za-z0-9_-])sk-[A-Za-z0-9_-]{16,}(?![A-Za-z0-9_-])/g, mode: 'whole' },
  // 5. Bearer <long-token> values
  { regex: /\b(Bearer\s+)([A-Za-z0-9._~+/=-]{20,})(?![A-Za-z0-9._~+/=-])/gi, mode: 'bearer-token' },
  // 6. Email addresses
  { regex: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, mode: 'whole' },
];

class SecretScrubberState {
  readonly secretToPlaceholder = new Map<string, string>();
  readonly placeholderToSecret = new Map<string, string>();
  replacementCount = 0;

  register(secret: string): string {
    const existing = this.secretToPlaceholder.get(secret);
    if (existing) {
      this.replacementCount++;
      return existing;
    }
    const index = this.secretToPlaceholder.size + 1;
    const placeholder = `${PLACEHOLDER_PREFIX}${index}__`;
    this.secretToPlaceholder.set(secret, placeholder);
    this.placeholderToSecret.set(placeholder, secret);
    this.replacementCount++;
    return placeholder;
  }

  scrubString(input: string): string {
    if (!input) return input;
    let current = input;
    for (const rule of SECRET_RULES) {
      rule.regex.lastIndex = 0;
      if (rule.mode === 'bearer-token') {
        current = current.replace(rule.regex, (fullMatch, prefix: string, token: string) => {
          if (!token || token.includes(PLACEHOLDER_PREFIX)) {
            return fullMatch;
          }
          return `${prefix}${this.register(token)}`;
        });
      } else if (rule.mode === 'url-trim') {
        current = current.replace(rule.regex, (match) => {
          if (match.includes(PLACEHOLDER_PREFIX)) return match;
          let trimmed = match;
          let trailing = '';
          while (trimmed.length > 0 && /[.,;)]$/.test(trimmed)) {
            trailing = trimmed.slice(-1) + trailing;
            trimmed = trimmed.slice(0, -1);
          }
          if (!trimmed) return match;
          return `${this.register(trimmed)}${trailing}`;
        });
      } else {
        current = current.replace(rule.regex, (match) => {
          if (match.includes(PLACEHOLDER_PREFIX)) return match;
          return this.register(match);
        });
      }
    }
    return current;
  }
}

function scrubContentParts(
  parts: readonly NormalizedContentPart[],
  state: SecretScrubberState,
): readonly NormalizedContentPart[] {
  return parts.map((part) => {
    if (part.type === 'text') {
      const nextText = state.scrubString(part.text);
      return nextText === part.text ? part : { ...part, text: nextText };
    }
    return part;
  });
}

function scrubMessage(msg: NormalizedMessage, state: SecretScrubberState): NormalizedMessage {
  let content = msg.content;
  if (typeof msg.content === 'string') {
    content = state.scrubString(msg.content);
  } else if (Array.isArray(msg.content)) {
    content = scrubContentParts(msg.content, state);
  }

  const toolCalls = msg.tool_calls
    ? msg.tool_calls.map((tc) => ({
        ...tc,
        function: {
          ...tc.function,
          arguments: state.scrubString(tc.function.arguments),
        },
      }))
    : undefined;

  const reasoningContent =
    typeof msg.reasoning_content === 'string'
      ? state.scrubString(msg.reasoning_content)
      : undefined;

  return {
    ...msg,
    content,
    ...(toolCalls ? { tool_calls: toolCalls } : {}),
    ...(reasoningContent !== undefined ? { reasoning_content: reasoningContent } : {}),
  };
}

/**
 * Redacts secrets and PII across a `NormalizedChatRequest` strictly in request-scoped RAM.
 * Returns the sanitized request alongside an ephemeral in-memory `RedactionSession`.
 */
export function redactNormalizedChatRequest(
  request: NormalizedChatRequest,
  mode: RedactMode = 'reversible',
): {
  readonly request: NormalizedChatRequest;
  readonly session: RedactionSession;
} {
  const state = new SecretScrubberState();
  const scrubbedMessages = request.messages.map((msg) => scrubMessage(msg, state));

  return {
    request: {
      ...request,
      messages: scrubbedMessages,
    },
    session: {
      active: true,
      mode,
      secretToPlaceholder: state.secretToPlaceholder,
      placeholderToSecret: state.placeholderToSecret,
      redactedCount: state.secretToPlaceholder.size,
      replacementCount: state.replacementCount,
    },
  };
}

/**
 * Standalone string redaction helper for direct unit tests or single-text inputs.
 */
export function redactTextInMemory(
  text: string,
  mode: RedactMode = 'reversible',
): {
  readonly redactedText: string;
  readonly session: RedactionSession;
} {
  const state = new SecretScrubberState();
  const redactedText = state.scrubString(text);
  return {
    redactedText,
    session: {
      active: true,
      mode,
      secretToPlaceholder: state.secretToPlaceholder,
      placeholderToSecret: state.placeholderToSecret,
      redactedCount: state.secretToPlaceholder.size,
      replacementCount: state.replacementCount,
    },
  };
}

/**
 * Replaces `__WSL_SECRET_N__` placeholders in a plain string back to original secrets.
 */
export function unmaskText(
  text: string,
  placeholderToSecret: ReadonlyMap<string, string>,
): string {
  if (!text || placeholderToSecret.size === 0 || !text.includes(PLACEHOLDER_PREFIX)) {
    return text;
  }
  return text.replace(FULL_PLACEHOLDER_REGEX, (match) => placeholderToSecret.get(match) ?? match);
}

function unmaskJsonValueRecursive(
  value: unknown,
  placeholderToSecret: ReadonlyMap<string, string>,
): unknown {
  if (typeof value === 'string') {
    return unmaskText(value, placeholderToSecret);
  }
  if (Array.isArray(value)) {
    return value.map((item) => unmaskJsonValueRecursive(item, placeholderToSecret));
  }
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = unmaskJsonValueRecursive(v, placeholderToSecret);
    }
    return out;
  }
  return value;
}

function unmaskToolArgumentsString(
  rawArgs: string,
  placeholderToSecret: ReadonlyMap<string, string>,
): string {
  if (!rawArgs || placeholderToSecret.size === 0 || !rawArgs.includes(PLACEHOLDER_PREFIX)) {
    return rawArgs;
  }
  try {
    const parsed = JSON.parse(rawArgs) as unknown;
    return JSON.stringify(unmaskJsonValueRecursive(parsed, placeholderToSecret));
  } catch {
    return unmaskText(rawArgs, placeholderToSecret);
  }
}

/**
 * Reversibly restores redacted secrets in a non-streaming `OpenAiChatCompletion`.
 * No-ops cleanly when `session.mode === 'one-way'` or zero secrets were redacted.
 */
export function unmaskOpenAiCompletion(
  completion: OpenAiChatCompletion,
  session: RedactionSession | null | undefined,
): OpenAiChatCompletion {
  if (
    !session ||
    !session.active ||
    session.mode === 'one-way' ||
    session.placeholderToSecret.size === 0
  ) {
    return completion;
  }

  const map = session.placeholderToSecret;
  return {
    ...completion,
    choices: completion.choices.map((choice) => {
      const msg = choice.message;
      const nextContent = typeof msg.content === 'string' ? unmaskText(msg.content, map) : msg.content;
      const nextReasoningContent =
        typeof msg.reasoning_content === 'string'
          ? unmaskText(msg.reasoning_content, map)
          : msg.reasoning_content;
      const nextReasoning =
        typeof msg.reasoning === 'string' ? unmaskText(msg.reasoning, map) : msg.reasoning;
      const nextToolCalls = msg.tool_calls
        ? msg.tool_calls.map((tc) => ({
            ...tc,
            function: {
              ...tc.function,
              arguments: unmaskToolArgumentsString(tc.function.arguments, map),
            },
          }))
        : undefined;
      const nextFunctionCall =
        msg.function_call && typeof msg.function_call.arguments === 'string'
          ? {
              ...msg.function_call,
              arguments: unmaskToolArgumentsString(msg.function_call.arguments, map),
            }
          : msg.function_call;

      return {
        ...choice,
        message: {
          ...msg,
          content: nextContent,
          ...(nextReasoningContent !== undefined ? { reasoning_content: nextReasoningContent } : {}),
          ...(nextReasoning !== undefined ? { reasoning: nextReasoning } : {}),
          ...(nextToolCalls ? { tool_calls: nextToolCalls } : {}),
          ...(nextFunctionCall !== undefined ? { function_call: nextFunctionCall } : {}),
        },
      };
    }),
  };
}

/**
 * Computes how many trailing characters of `text` could be the start of an incomplete
 * `__WSL_SECRET_<digits>__` placeholder split across chunk boundaries.
 */
export function findPartialPlaceholderTailLength(text: string): number {
  if (!text) return 0;
  const startMin = Math.max(0, text.length - MAX_PARTIAL_TAIL_LEN);
  for (let i = startMin; i < text.length; i++) {
    const tail = text.slice(i);
    if (tail.length < PLACEHOLDER_PREFIX.length) {
      if (PLACEHOLDER_PREFIX.startsWith(tail)) {
        return tail.length;
      }
    } else if (PARTIAL_PLACEHOLDER_REGEX.test(tail)) {
      return tail.length;
    }
  }
  return 0;
}

/**
 * Incremental streaming lookahead buffer that holds back partial `__WSL_SECRET_` prefixes
 * across arbitrary chunk boundaries and un-masks complete placeholders in-flight.
 */
export class StreamingSecretUnmasker {
  private pending = '';
  private readonly placeholderToSecret: ReadonlyMap<string, string>;
  private readonly jsonEscapeReplacement: boolean;

  constructor(
    placeholderToSecret: ReadonlyMap<string, string>,
    options: { readonly jsonEscapeReplacement?: boolean } = {},
  ) {
    this.placeholderToSecret = placeholderToSecret;
    this.jsonEscapeReplacement = options.jsonEscapeReplacement === true;
  }

  private replaceComplete(text: string): string {
    if (!text.includes(PLACEHOLDER_PREFIX)) return text;
    return text.replace(FULL_PLACEHOLDER_REGEX, (match) => {
      const secret = this.placeholderToSecret.get(match);
      if (secret === undefined) return match;
      return this.jsonEscapeReplacement ? JSON.stringify(secret).slice(1, -1) : secret;
    });
  }

  push(chunk: string): string {
    if (!chunk) return '';
    const combined = this.replaceComplete(this.pending + chunk);
    const holdLen = findPartialPlaceholderTailLength(combined);
    if (holdLen > 0) {
      this.pending = combined.slice(combined.length - holdLen);
      return combined.slice(0, combined.length - holdLen);
    }
    this.pending = '';
    return combined;
  }

  flush(): string {
    if (!this.pending) return '';
    const out = this.replaceComplete(this.pending);
    this.pending = '';
    return out;
  }

  get hasPending(): boolean {
    return this.pending.length > 0;
  }
}

/**
 * Raw UTF-8 text TransformStream applying streaming lookahead unmasking across byte chunk boundaries.
 */
export function createUnmaskingTextStream(
  source: ReadableStream<Uint8Array>,
  session: RedactionSession | null | undefined,
): ReadableStream<Uint8Array> {
  if (
    !session ||
    !session.active ||
    session.mode === 'one-way' ||
    session.placeholderToSecret.size === 0
  ) {
    return source;
  }

  const decoder = new TextDecoder();
  const encoder = new TextEncoder();
  const unmasker = new StreamingSecretUnmasker(session.placeholderToSecret);

  const transform = new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      const text = decoder.decode(chunk, { stream: true });
      const out = unmasker.push(text);
      if (out.length > 0) {
        controller.enqueue(encoder.encode(out));
      }
    },
    flush(controller) {
      const tail = decoder.decode();
      const out1 = tail ? unmasker.push(tail) : '';
      const out2 = unmasker.flush();
      const combined = out1 + out2;
      if (combined.length > 0) {
        controller.enqueue(encoder.encode(combined));
      }
    },
  });

  return source.pipeThrough(transform);
}

/**
 * OpenAI SSE TransformStream that unmasks `__WSL_SECRET_N__` placeholders even when split across
 * multiple SSE `data: {...}` delta chunks (in `delta.content`, `delta.reasoning_content`,
 * `delta.reasoning`, and `delta.tool_calls[].function.arguments`) using per-field lookahead buffers.
 */
export function createUnmaskingOpenAiSseStream(
  source: ReadableStream<Uint8Array>,
  session: RedactionSession | null | undefined,
): ReadableStream<Uint8Array> {
  if (
    !session ||
    !session.active ||
    session.mode === 'one-way' ||
    session.placeholderToSecret.size === 0
  ) {
    return source;
  }

  const map = session.placeholderToSecret;
  const decoder = new TextDecoder();
  const encoder = new TextEncoder();

  const contentUnmasker = new StreamingSecretUnmasker(map);
  const reasoningContentUnmasker = new StreamingSecretUnmasker(map);
  const reasoningUnmasker = new StreamingSecretUnmasker(map);
  const toolArgUnmaskers = new Map<number, StreamingSecretUnmasker>();

  let lineBuffer = '';
  let lastMeta: { id: string; created: number; model: string } = {
    id: 'chatcmpl_unmask',
    created: Math.floor(Date.now() / 1000),
    model: 'unknown',
  };

  function getToolArgUnmasker(index: number): StreamingSecretUnmasker {
    let u = toolArgUnmaskers.get(index);
    if (!u) {
      u = new StreamingSecretUnmasker(map, { jsonEscapeReplacement: true });
      toolArgUnmaskers.set(index, u);
    }
    return u;
  }

  function flushPendingDeltas(controller: TransformStreamDefaultController<Uint8Array>): void {
    const delta: Record<string, unknown> = {};
    const c = contentUnmasker.flush();
    if (c) delta.content = c;
    const rc = reasoningContentUnmasker.flush();
    if (rc) delta.reasoning_content = rc;
    const r = reasoningUnmasker.flush();
    if (r) delta.reasoning = r;

    const flushedTools: Array<Record<string, unknown>> = [];
    for (const [idx, u] of toolArgUnmaskers.entries()) {
      const args = u.flush();
      if (args) {
        flushedTools.push({ index: idx, function: { arguments: args } });
      }
    }
    if (flushedTools.length > 0) {
      delta.tool_calls = flushedTools;
    }

    if (Object.keys(delta).length > 0) {
      const syntheticChunk = {
        id: lastMeta.id,
        object: 'chat.completion.chunk',
        created: lastMeta.created,
        model: lastMeta.model,
        choices: [{ index: 0, delta, finish_reason: null }],
      };
      controller.enqueue(encoder.encode(`data: ${JSON.stringify(syntheticChunk)}\n\n`));
    }
  }

  function processFrame(
    frame: string,
    controller: TransformStreamDefaultController<Uint8Array>,
  ): void {
    const lines = frame.split(/\r?\n/);
    const outLines: string[] = [];

    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed.startsWith('data:')) {
        outLines.push(line);
        continue;
      }
      const dataStr = trimmed.slice(5).trim();
      if (dataStr === '[DONE]') {
        flushPendingDeltas(controller);
        outLines.push('data: [DONE]');
        continue;
      }

      let parsed: Record<string, unknown>;
      try {
        parsed = JSON.parse(dataStr) as Record<string, unknown>;
      } catch {
        outLines.push(line);
        continue;
      }

      if (typeof parsed.id === 'string') lastMeta.id = parsed.id;
      if (typeof parsed.created === 'number') lastMeta.created = parsed.created;
      if (typeof parsed.model === 'string') lastMeta.model = parsed.model;

      const choices = Array.isArray(parsed.choices)
        ? (parsed.choices as Array<Record<string, unknown>>)
        : null;
      if (!choices || choices.length === 0) {
        outLines.push(`data: ${JSON.stringify(parsed)}`);
        continue;
      }

      const choice = choices[0]!;
      const finishReason = choice.finish_reason;
      const delta =
        choice.delta && typeof choice.delta === 'object'
          ? { ...(choice.delta as Record<string, unknown>) }
          : null;

      if (delta) {
        if (typeof delta.content === 'string') {
          delta.content = contentUnmasker.push(delta.content);
        }
        if (typeof delta.reasoning_content === 'string') {
          delta.reasoning_content = reasoningContentUnmasker.push(delta.reasoning_content);
        }
        if (typeof delta.reasoning === 'string') {
          delta.reasoning = reasoningUnmasker.push(delta.reasoning);
        }
        if (Array.isArray(delta.tool_calls)) {
          delta.tool_calls = (delta.tool_calls as Array<Record<string, unknown>>).map((tc) => {
            const idx = typeof tc.index === 'number' ? tc.index : 0;
            const fn =
              tc.function && typeof tc.function === 'object'
                ? { ...(tc.function as Record<string, unknown>) }
                : null;
            if (fn && typeof fn.arguments === 'string') {
              fn.arguments = getToolArgUnmasker(idx).push(fn.arguments);
            }
            return fn ? { ...tc, function: fn } : tc;
          });
        }
      }

      // If this chunk finishes the generation, append any held lookahead buffer IN ORDER onto the
      // current delta (after already-pushed content), never emitting a trailing suffix before it!
      if (finishReason !== null && finishReason !== undefined) {
        const flushedContent = contentUnmasker.flush();
        const flushedReasoningContent = reasoningContentUnmasker.flush();
        const flushedReasoning = reasoningUnmasker.flush();
        const flushedToolMap = new Map<number, string>();
        for (const [idx, u] of toolArgUnmaskers.entries()) {
          const args = u.flush();
          if (args) flushedToolMap.set(idx, args);
        }

        const effectiveDelta: Record<string, unknown> = delta ? { ...delta } : {};
        if (flushedContent) {
          effectiveDelta.content = `${typeof effectiveDelta.content === 'string' ? effectiveDelta.content : ''}${flushedContent}`;
        }
        if (flushedReasoningContent) {
          effectiveDelta.reasoning_content = `${typeof effectiveDelta.reasoning_content === 'string' ? effectiveDelta.reasoning_content : ''}${flushedReasoningContent}`;
        }
        if (flushedReasoning) {
          effectiveDelta.reasoning = `${typeof effectiveDelta.reasoning === 'string' ? effectiveDelta.reasoning : ''}${flushedReasoning}`;
        }
        if (flushedToolMap.size > 0) {
          const existingTools = Array.isArray(effectiveDelta.tool_calls)
            ? [...(effectiveDelta.tool_calls as Array<Record<string, unknown>>)]
            : [];
          for (const [idx, extraArgs] of flushedToolMap.entries()) {
            const matchIdx = existingTools.findIndex((tc) => (typeof tc.index === 'number' ? tc.index : 0) === idx);
            if (matchIdx >= 0) {
              const tc = existingTools[matchIdx]!;
              const fn =
                tc.function && typeof tc.function === 'object'
                  ? { ...(tc.function as Record<string, unknown>) }
                  : {};
              fn.arguments = `${typeof fn.arguments === 'string' ? fn.arguments : ''}${extraArgs}`;
              existingTools[matchIdx] = { ...tc, function: fn };
            } else {
              existingTools.push({ index: idx, function: { arguments: extraArgs } });
            }
          }
          effectiveDelta.tool_calls = existingTools;
        }

        const nextChoice = Object.keys(effectiveDelta).length > 0 ? { ...choice, delta: effectiveDelta } : choice;
        const nextParsed = {
          ...parsed,
          choices: [nextChoice, ...choices.slice(1)],
        };
        outLines.push(`data: ${JSON.stringify(nextParsed)}`);
        continue;
      }

      const nextChoice = delta ? { ...choice, delta } : choice;
      const nextParsed = {
        ...parsed,
        choices: [nextChoice, ...choices.slice(1)],
      };

      // Avoid emitting completely no-op chunks whose entire content was held in lookahead buffer
      const isEmptyHeldDelta =
        delta !== null &&
        (finishReason === null || finishReason === undefined) &&
        !parsed.usage &&
        delta.role === undefined &&
        (delta.content === undefined || delta.content === '') &&
        (delta.reasoning_content === undefined || delta.reasoning_content === '') &&
        (delta.reasoning === undefined || delta.reasoning === '') &&
        (!Array.isArray(delta.tool_calls) || delta.tool_calls.length === 0);

      if (!isEmptyHeldDelta) {
        outLines.push(`data: ${JSON.stringify(nextParsed)}`);
      }
    }

    if (outLines.length > 0) {
      controller.enqueue(encoder.encode(`${outLines.join('\n')}\n\n`));
    }
  }

  const transform = new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      lineBuffer += decoder.decode(chunk, { stream: true });
      for (;;) {
        const match = /\r?\n\r?\n/.exec(lineBuffer);
        if (!match || match.index === undefined) break;
        const frame = lineBuffer.slice(0, match.index);
        lineBuffer = lineBuffer.slice(match.index + match[0].length);
        if (frame.trim().length > 0) {
          processFrame(frame, controller);
        }
      }
    },
    flush(controller) {
      lineBuffer += decoder.decode();
      if (lineBuffer.trim().length > 0) {
        processFrame(lineBuffer, controller);
        lineBuffer = '';
      }
      flushPendingDeltas(controller);
    },
  });

  return source.pipeThrough(transform);
}
