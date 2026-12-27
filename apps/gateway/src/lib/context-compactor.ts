// SPDX-License-Identifier: AGPL-3.0-only
import { WIRESEAL_HEADERS, type ModelSlugModifiers } from '@wireseal/shared';
import type { AuthenticatedPrincipal } from './auth.js';
import type {
  NormalizedChatRequest,
  NormalizedContentPart,
  NormalizedMessage,
} from './upstreams/types.js';

const GIANT_DUMP_MIN_CHARS = 1025;
const MIDDLE_TOOL_TRIM_THRESHOLD_CHARS = 4_000;
const MIDDLE_TOOL_HEAD_CHARS = 2_000;
const MIDDLE_TOOL_TAIL_CHARS = 1_000;
const PRESERVED_RECENT_TURNS = 4;

const PYTHON_FRAME = /^\s*File\s+"[^"]+",\s+line\s+\d+(?:,\s+in\s+.+)?\s*$/;
const STACK_FRAME =
  /^\s*(?:at\s+(?:\S+:\d+:\d+|\S[^(]*\((?:[^)]*:\d+|native|Native Method|<anonymous>)\))|#\d+\s+0x[0-9a-f]+.*|(?:\w+\.)+\w+\([^)]*:\d+\))\s*$/i;

const DATA_URI_BASE64_REGEX =
  /data:[a-z0-9.+-]+\/[a-z0-9.+-]+(?:;[a-z0-9.=+-]+)*;base64,[A-Za-z0-9+/=_-]{1025,}/gi;

const LONG_HEX_OR_BASE64_REGEX = /(?<![A-Za-z0-9+/=_-])[A-Za-z0-9+/=_-]{1025,}(?![A-Za-z0-9+/=_-])/g;

export interface CompactionResult {
  readonly messages: readonly NormalizedMessage[];
  readonly originalChars: number;
  readonly finalChars: number;
  readonly compactedChars: number;
  readonly compactedRatio: number;
}

export function isCompactEnabled(options: {
  readonly headers: Headers;
  readonly modifiers?: Pick<ModelSlugModifiers, 'compact'>;
  readonly principal?: Pick<AuthenticatedPrincipal, 'compactContext'>;
}): boolean {
  if (options.modifiers?.compact) return true;
  if (options.principal?.compactContext === true) return true;
  const raw = options.headers.get(WIRESEAL_HEADERS.COMPACT)?.trim().toLowerCase();
  return raw === 'true' || raw === '1';
}

function isLikelyBase64OrHexDump(token: string): boolean {
  if (token.length < GIANT_DUMP_MIN_CHARS) return false;
  // Pure hex dump
  if (/^[0-9a-fA-F]+$/.test(token)) return true;
  // Must look like encoded binary/base64 rather than a long natural identifier or URL
  if (token.includes('://')) return false;
  // Base64 character distribution: contains digits or + / = and no long hyphenated words
  const hasDigits = /\d/.test(token);
  const hasUpperAndLower = /[A-Z]/.test(token) && /[a-z]/.test(token);
  const hasB64Symbols = /[+/=]/.test(token);
  return (hasDigits && hasUpperAndLower) || hasB64Symbols;
}

/**
 * Collapses consecutive repeated stack-trace frames (both single-line JS/Java/Go/C++
 * frames and 2-line Python traceback pairs) while preserving indentation.
 */
function collapseRepeatedStackFrames(text: string): string {
  const lines = text.split('\n');
  if (lines.length < 3) return text;

  const out: string[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i]!;
    const python = PYTHON_FRAME.test(line);
    if (!python && !STACK_FRAME.test(line)) {
      out.push(line);
      i++;
      continue;
    }

    // Only Python tracebacks include the source line as part of the frame.
    const paired = python && lines[i + 1] !== line && lines[i + 2] === line;
    const width = paired ? 2 : 1;
    let end = i + width;
    while (lines[end] === line && (!paired || lines[end + 1] === lines[i + 1])) {
      end += width;
    }
    const omitted = (end - i) / width - 1;
    if (omitted === 0) {
      out.push(line);
      i++;
      continue;
    }
    const indent = /^\s*/.exec(line)![0];
    const marker = `${indent}... (${omitted} identical frames omitted)`;
    const frameLength = line.length + (paired ? 1 + lines[i + 1]!.length : 0);
    if (marker.length + 1 < omitted * (frameLength + 1)) {
      out.push(line);
      if (paired) out.push(lines[i + 1]!);
      out.push(marker);
    } else {
      for (let j = i; j < end; j++) out.push(lines[j]!);
    }
    i = end;
  }

  return out.join('\n');
}

/**
 * Normalizes 3 or more consecutive blank lines down to a single blank line (`\n\n`)
 * while strictly preserving leading indentation on every non-blank line.
 */
function normalizeExcessBlankLines(text: string): string {
  const normalizedLf = text.replace(/\r\n/g, '\n');
  const lines = normalizedLf.split('\n');
  const out: string[] = [];
  let consecutiveBlank = 0;

  for (const line of lines) {
    if (line.trim().length === 0) {
      consecutiveBlank++;
      if (consecutiveBlank <= 1) {
        out.push('');
      }
    } else {
      consecutiveBlank = 0;
      out.push(line);
    }
  }

  return out.join('\n');
}

/**
 * Shrinks giant inline base64 or hex dumps (> 1024 chars) inside plain text / tool outputs.
 */
function shrinkGiantInlineDumps(text: string): string {
  if (text.length <= GIANT_DUMP_MIN_CHARS) return text;

  let result = text.replace(DATA_URI_BASE64_REGEX, (match) => {
    const commaIdx = match.indexOf(',');
    const header = commaIdx !== -1 ? match.slice(0, commaIdx + 1) : 'data:base64,';
    const payloadLen = commaIdx !== -1 ? match.length - commaIdx - 1 : match.length;
    return `${header}[base64 dump compacted: ${payloadLen} chars omitted]`;
  });

  result = result.replace(LONG_HEX_OR_BASE64_REGEX, (match) => {
    if (!isLikelyBase64OrHexDump(match)) return match;
    const isHex = /^[0-9a-fA-F]+$/.test(match);
    const kind = isHex ? 'hex' : 'base64';
    const head = match.slice(0, 24);
    const tail = match.slice(-12);
    return `[${kind} dump compacted: ${match.length} chars omitted (${head}...${tail})]`;
  });

  return result;
}

function compactTextBlock(text: string): string {
  if (!text) return text;
  let next = collapseRepeatedStackFrames(text);
  next = shrinkGiantInlineDumps(next);
  next = normalizeExcessBlankLines(next);
  return next;
}

function trimMiddleToolText(text: string): string {
  if (text.length <= MIDDLE_TOOL_TRIM_THRESHOLD_CHARS) return text;
  let headEnd = MIDDLE_TOOL_HEAD_CHARS;
  let tailStart = text.length - MIDDLE_TOOL_TAIL_CHARS;
  // Drop entire masked spans on either boundary, never leave half a placeholder.
  for (const match of text.matchAll(/__WSL_SECRET_[0-9a-f]{32}_\d+__/g)) {
    const start = match.index!;
    const end = start + match[0].length;
    if (start < headEnd && headEnd < end) headEnd = start;
    if (start < tailStart && tailStart < end) tailStart = end;
  }
  const head = text.slice(0, headEnd);
  const tail = text.slice(tailStart);
  const omitted = text.length - head.length - tail.length;
  return `${head}\n... (middle tool output compacted: ${omitted} chars omitted) ...\n${tail}`;
}

function measureMessageChars(msg: NormalizedMessage): number {
  let total = 0;
  if (typeof msg.content === 'string') {
    total += msg.content.length;
  } else if (Array.isArray(msg.content)) {
    for (const part of msg.content) {
      if (part.type === 'text') {
        total += part.text.length;
      }
    }
  }
  return total;
}

/**
 * Deterministic lossless-semantics prompt context compactor:
 * 1. Collapses repeated stack-trace frames (`... (N identical frames omitted)`).
 * 2. Normalizes 3+ consecutive blank lines while preserving all code indentation.
 * 3. Shrinks giant inline base64/hex dumps (> 1024 chars) in non-image text/tool outputs.
 * 4. Trims overly long middle `role: 'tool'` results (> 4,000 chars) older than the last 4 turns,
 *    ALWAYS preserving system/developer prompts, latest user turn, recent 4 messages, and indentation.
 */
export function compactNormalizedMessages(
  messages: readonly NormalizedMessage[],
): CompactionResult {
  const originalChars = messages.reduce((sum, msg) => sum + measureMessageChars(msg), 0);

  let latestUserIndex = -1;
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i]!.role === 'user') {
      latestUserIndex = i;
      break;
    }
  }

  const recentCutoffIndex = Math.max(0, messages.length - PRESERVED_RECENT_TURNS);

  const compactedMessages = messages.map((msg, index): NormalizedMessage => {
    if (index >= recentCutoffIndex || index === latestUserIndex) return msg;
    const compact = (text: string) => {
      const protectedRole = msg.role === 'system' || msg.role === 'developer';
      let next = protectedRole ? normalizeExcessBlankLines(text) : compactTextBlock(text);
      if (msg.role === 'tool') next = trimMiddleToolText(next);
      return next.length < text.length ? next : text;
    };

    if (typeof msg.content === 'string') {
      const content = compact(msg.content);
      return content === msg.content ? msg : { ...msg, content };
    }

    if (Array.isArray(msg.content)) {
      const nextParts: NormalizedContentPart[] = msg.content.map((part) => {
        if (part.type !== 'text') return part;
        const text = compact(part.text);
        return text === part.text ? part : { ...part, text };
      });
      return { ...msg, content: nextParts };
    }

    return msg;
  });

  const finalChars = compactedMessages.reduce((sum, msg) => sum + measureMessageChars(msg), 0);
  const compactedChars = Math.max(0, originalChars - finalChars);
  const compactedRatio =
    originalChars > 0 ? Number((compactedChars / originalChars).toFixed(4)) : 0;

  return {
    messages: compactedMessages,
    originalChars,
    finalChars,
    compactedChars,
    compactedRatio,
  };
}

export function compactNormalizedChatRequest(request: NormalizedChatRequest): {
  readonly request: NormalizedChatRequest;
  readonly stats: CompactionResult;
} {
  const stats = compactNormalizedMessages(request.messages);
  return {
    request: {
      ...request,
      messages: stats.messages,
    },
    stats,
  };
}
