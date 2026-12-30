// SPDX-License-Identifier: Apache-2.0
/**
 * Zero-dependency, zero-Zod Sentry Envelope reporter using pure Web APIs.
 * Compatible with Cloudflare Workers, Edge runtimes, Node.js, and Browsers.
 */

export const SENTRY_CAPTURE_TIMEOUT_MS = 2_500;
const SENTRY_SDK_NAME = 'wireseal.telemetry.sentry';
const SENTRY_SDK_VERSION = '1.0.0';
const MAX_REDACT_DEPTH = 6;
const MAX_STRING_LENGTH = 4_096;

export interface ParsedSentryDsn {
  readonly raw: string;
  readonly protocol: 'http:' | 'https:';
  readonly publicKey: string;
  readonly host: string;
  readonly pathPrefix: string;
  readonly projectId: string;
  readonly envelopeUrl: string;
}

export type SentryLevel = 'fatal' | 'error' | 'warning' | 'log' | 'info' | 'debug';

export interface SentryCaptureContext {
  /** Keep standard error types and source positions without sending request-derived text. */
  readonly omitExceptionDetails?: boolean;
  readonly service?: string;
  readonly environment?: string;
  readonly release?: string;
  readonly level?: SentryLevel;
  readonly serverName?: string;
  readonly route?: string;
  readonly requestId?: string;
  readonly tags?: Readonly<Record<string, string | number | boolean | null | undefined>>;
  readonly extra?: Readonly<Record<string, unknown>>;
  readonly user?: {
    readonly id?: string;
    readonly ip_address?: string;
  };
  readonly timestamp?: number;
  readonly eventId?: string;
}

export interface SentryStackFrame {
  readonly filename?: string;
  readonly function?: string;
  readonly lineno?: number;
  readonly colno?: number;
  readonly in_app?: boolean;
}

export interface BuiltSentryEnvelope {
  readonly url: string;
  readonly headers: Record<string, string>;
  readonly body: string;
  readonly eventId: string;
}

const SENSITIVE_KEY_PATTERN =
  /(?:api[_-]?key|secret|token|password|passwd|pwd|auth(?:orization)?|credential|bearer|cookie|set-cookie|x-provider-key|private[_-]?key|encryption[_-]?key|session[_-]?id|dsn)/i;

const SECRET_VALUE_PATTERNS: ReadonlyArray<readonly [RegExp, string]> = [
  // Authorization schemes
  [/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{6,}/gi, '$1 [REDACTED]'],
  // Known API key / token prefixes (Wireseal, OpenRouter, OpenAI, NVIDIA NIM, Groq, Google, GitHub, Slack, Pollinations)
  [/\bwsl_[a-z]+_[A-Za-z0-9_-]{8,}/g, '[REDACTED]'],
  [/\bsk-or-v1-[A-Za-z0-9_-]{8,}/g, '[REDACTED]'],
  [/\bsk[-_][A-Za-z0-9_-]{12,}/g, '[REDACTED]'],
  [/\bnvapi-[A-Za-z0-9_-]{12,}/g, '[REDACTED]'],
  [/\bgsk_[A-Za-z0-9_-]{12,}/g, '[REDACTED]'],
  [/\bAIza[A-Za-z0-9_-]{20,}/g, '[REDACTED]'],
  [/\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}/g, '[REDACTED]'],
  [/\bgithub_pat_[A-Za-z0-9_]{20,}/g, '[REDACTED]'],
  [/\bxox[baprs]-[A-Za-z0-9-]{10,}/g, '[REDACTED]'],
  // JWT tokens
  [/\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g, '[REDACTED_JWT]'],
  // Inline header / key=value secret assignments
  [
    /((?:authorization|x-provider-key|x-api-key|api[_-]?key|access[_-]?token|refresh[_-]?token|id[_-]?token|client[_-]?secret|secret|password|passwd|token)\s*[:=]\s*)(?:"[^"]*"|'[^']*'|[^\s,;]+)/gi,
    '$1[REDACTED]',
  ],
  // Query-string secret parameters
  [
    /([?&](?:key|api_key|apikey|token|access_token|secret|auth|authorization)=)[^&#\s]+/gi,
    '$1[REDACTED]',
  ],
  // Embedded URL credentials (https://user:pass@host, postgres://user:pass@host, etc.)
  [/([a-z][a-z0-9+.-]*:\/\/[^/\s:@]+:)[^/\s@]+@/gi, '$1[REDACTED]@'],
];

const PUBLIC_KEY_REGEX = /^[A-Za-z0-9_-]+$/;
const PROJECT_ID_REGEX = /^[A-Za-z0-9_-]+$/;
const EVENT_ID_REGEX = /^[0-9a-f]{32}$/i;

/**
 * Parses a Sentry DSN (`https://<publicKey>@<host>/<projectId>`) into its envelope endpoint.
 * Returns `null` for empty, non-HTTP(S), or malformed DSNs.
 */
export function parseSentryDsn(dsn: string | undefined | null): ParsedSentryDsn | null {
  if (typeof dsn !== 'string') return null;
  const trimmed = dsn.trim();
  if (!trimmed) return null;

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return null;
  }

  const publicKey = parsed.username;
  if (!publicKey || !PUBLIC_KEY_REGEX.test(publicKey)) {
    return null;
  }

  if (!parsed.hostname) {
    return null;
  }

  const segments = parsed.pathname.split('/').filter((segment) => segment.length > 0);
  if (segments.length === 0) {
    return null;
  }

  const projectId = segments[segments.length - 1]!;
  if (!PROJECT_ID_REGEX.test(projectId)) {
    return null;
  }

  const pathPrefix = segments.length > 1 ? `/${segments.slice(0, -1).join('/')}` : '';
  const envelopeUrl = `${parsed.protocol}//${parsed.host}${pathPrefix}/api/${projectId}/envelope/`;

  return {
    raw: trimmed,
    protocol: parsed.protocol,
    publicKey,
    host: parsed.host,
    pathPrefix,
    projectId,
    envelopeUrl,
  };
}

/**
 * Redacts credentials, tokens, Authorization headers, and API key patterns from arbitrary strings.
 */
export function redactSentryString(input: string): string {
  let out = input.length > MAX_STRING_LENGTH ? `${input.slice(0, MAX_STRING_LENGTH)}...[truncated]` : input;
  for (const [pattern, replacement] of SECRET_VALUE_PATTERNS) {
    out = out.replace(pattern, replacement);
  }
  return out;
}

function sanitizeValue(value: unknown, depth: number, seen: WeakSet<object>): unknown {
  if (value === null || value === undefined) return value;

  if (typeof value === 'string') {
    return redactSentryString(value);
  }
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : String(value);
  }
  if (typeof value === 'boolean') {
    return value;
  }
  if (typeof value === 'bigint') {
    return value.toString();
  }
  if (typeof value === 'symbol' || typeof value === 'function') {
    return `[${typeof value}]`;
  }

  if (depth >= MAX_REDACT_DEPTH) {
    return '[MaxDepth]';
  }

  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? 'Invalid Date' : value.toISOString();
  }

  if (value instanceof Error) {
    return {
      name: value.name || 'Error',
      message: redactSentryString(value.message || ''),
    };
  }

  if (typeof value === 'object') {
    if (seen.has(value)) {
      return '[Circular]';
    }
    seen.add(value);

    if (Array.isArray(value)) {
      return value.slice(0, 50).map((item) => sanitizeValue(item, depth + 1, seen));
    }

    const sanitized: Record<string, unknown> = {};
    const entries = Object.entries(value as Record<string, unknown>);
    for (let i = 0; i < entries.length && i < 100; i++) {
      const [key, entryVal] = entries[i]!;
      if (SENSITIVE_KEY_PATTERN.test(key)) {
        sanitized[key] = '[REDACTED]';
      } else {
        sanitized[key] = sanitizeValue(entryVal, depth + 1, seen);
      }
    }
    return sanitized;
  }

  return String(value);
}

function generateEventId(): string {
  const bytes = new Uint8Array(16);
  if (typeof globalThis.crypto !== 'undefined' && typeof globalThis.crypto.getRandomValues === 'function') {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  let hex = '';
  for (let i = 0; i < bytes.length; i++) {
    hex += bytes[i]!.toString(16).padStart(2, '0');
  }
  return hex;
}

function parseTrailingLineCol(location: string): {
  filename: string;
  lineno: number;
  colno: number;
} | null {
  const lastColon = location.lastIndexOf(':');
  if (lastColon <= 0) return null;
  const colStr = location.slice(lastColon + 1);
  if (!/^\d+$/.test(colStr)) return null;
  const beforeCol = location.slice(0, lastColon);
  const prevColon = beforeCol.lastIndexOf(':');
  if (prevColon <= 0) return null;
  const lineStr = beforeCol.slice(prevColon + 1);
  if (!/^\d+$/.test(lineStr)) return null;
  const filename = beforeCol.slice(0, prevColon).trim();
  if (!filename) return null;
  return {
    filename,
    lineno: Number.parseInt(lineStr, 10),
    colno: Number.parseInt(colStr, 10),
  };
}

function parseSingleStackLine(line: string): {
  fnName?: string;
  filename: string;
  lineno: number;
  colno: number;
} | null {
  // V8 format: "at [async] fnName (file:line:col)" or "at [async] file:line:col"
  if (line.startsWith('at ')) {
    let rest = line.slice(3).trim();
    if (rest.startsWith('async ')) {
      rest = rest.slice(6).trim();
    }
    if (rest.endsWith(')')) {
      const openParen = rest.lastIndexOf(' (');
      if (openParen > 0) {
        const parsed = parseTrailingLineCol(rest.slice(openParen + 2, -1));
        if (parsed) {
          return {
            fnName: rest.slice(0, openParen).trim() || '<anonymous>',
            ...parsed,
          };
        }
      }
    }
    const direct = parseTrailingLineCol(rest);
    if (direct) {
      return direct;
    }
    return null;
  }

  // Gecko / WebKit format: "fnName@file:line:col"
  const atIdx = line.indexOf('@');
  if (atIdx >= 0) {
    const parsed = parseTrailingLineCol(line.slice(atIdx + 1));
    if (parsed) {
      return {
        fnName: line.slice(0, atIdx).trim() || '<anonymous>',
        ...parsed,
      };
    }
  }
  return null;
}

function isInAppFilename(filename: string): boolean {
  return (
    !filename.includes('node_modules') &&
    !filename.startsWith('node:') &&
    !filename.startsWith('internal/')
  );
}

function parseStackFrames(stack: string | undefined): SentryStackFrame[] {
  if (!stack) return [];
  const lines = stack.split('\n');
  const frames: SentryStackFrame[] = [];

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;

    const parsedFrame = parseSingleStackLine(line);
    if (!parsedFrame) continue;
    const { fnName, filename, lineno, colno } = parsedFrame;
    const cleanFilename = redactSentryString(filename);
    frames.push({
      filename: cleanFilename,
      function: fnName ? redactSentryString(fnName) : '<anonymous>',
      ...(Number.isFinite(lineno) ? { lineno } : {}),
      ...(Number.isFinite(colno) ? { colno } : {}),
      in_app: isInAppFilename(cleanFilename),
    });
  }

  // Sentry expects frames ordered oldest-to-newest (crash site last)
  return frames.reverse();
}

const STANDARD_ERROR_TYPES = new Set([
  'AbortError', 'AggregateError', 'EvalError', 'NotFoundError', 'RangeError', 'ReferenceError',
  'SyntaxError', 'TimeoutError', 'TypeError', 'URIError',
]);

export function diagnosticErrorName(name: unknown): string {
  return typeof name === 'string' && STANDARD_ERROR_TYPES.has(name) ? name : 'Error';
}

/** Use a fixed vocabulary for operational logs, including arbitrary thrown values. */
export function diagnosticErrorType(error: unknown): string {
  try {
    return diagnosticErrorName(error instanceof Error ? error.name : undefined);
  } catch {
    // A nonstandard exception may have a throwing name getter.
  }
  return 'Error';
}

function bundleFilename(filename: string | undefined): string {
  const path = filename?.split(/[?#]/, 1)[0] ?? '';
  // Retain Next.js webpack hex and Turbopack base-36 chunk names for source maps, never full URLs, traversal, or machine paths.
  const chunk = path.match(/\/_next\/static\/chunks\/(?:[A-Za-z0-9_-]+\/)?(?=[A-Za-z0-9._-]*[0-9])[A-Za-z0-9][A-Za-z0-9._-]{3,80}\.js$/i);
  if (chunk && !chunk[0].includes('..')) return chunk[0];
  const worker = path.match(/(?:^|\/)((?:worker|index)\.m?js)$/);
  return worker?.[1] ?? '<bundle>';
}

/** Keep generated browser bundle positions in stack order, without hosts, paths or function names. */
export function diagnosticBundleStack(stack: unknown): string {
  if (typeof stack !== 'string') return '';
  const lines: string[] = [];
  for (const raw of stack.slice(0, 16_384).split('\n')) {
    const frame = parseSingleStackLine(raw.trim());
    if (!frame || !Number.isSafeInteger(frame.lineno) || !Number.isSafeInteger(frame.colno)) continue;
    const file = bundleFilename(frame.filename);
    if (!file.startsWith('/_next/')) continue;
    lines.push(`at ${file}:${frame.lineno}:${frame.colno}`);
    if (lines.length === 20) break;
  }
  return lines.join('\n');
}

function normalizeException(error: unknown, omitDetails = false): {
  readonly type: string;
  readonly value: string;
  readonly frames: SentryStackFrame[];
} {
  if (omitDetails) {
    // A stack can contain arbitrary URLs and input text in filenames and function names.
    const positions = error instanceof Error && typeof error.stack === 'string'
      ? parseStackFrames(error.stack.slice(0, 16_384))
          .filter(({ lineno }) => lineno !== undefined)
          .map(({ filename, lineno, colno, in_app }) => ({ filename: bundleFilename(filename), lineno, colno, in_app }))
      : [];
    return { type: diagnosticErrorType(error), value: '[REDACTED]', frames: positions };
  }
  if (error instanceof Error) {
    return {
      type: error.name?.trim() || 'Error',
      value: redactSentryString(error.message || error.name || 'Error'),
      frames: parseStackFrames(error.stack),
    };
  }

  if (typeof error === 'string') {
    return {
      type: 'Error',
      value: redactSentryString(error),
      frames: [],
    };
  }

  if (error && typeof error === 'object') {
    const rec = error as { name?: unknown; message?: unknown; stack?: unknown };
    const type = typeof rec.name === 'string' && rec.name.trim() ? rec.name.trim() : 'Error';
    if (typeof rec.message === 'string' && rec.message.trim()) {
      return {
        type,
        value: redactSentryString(rec.message),
        frames: typeof rec.stack === 'string' ? parseStackFrames(rec.stack) : [],
      };
    }
    try {
      const sanitized = sanitizeValue(error, 0, new WeakSet<object>());
      return {
        type,
        value: redactSentryString(JSON.stringify(sanitized)),
        frames: [],
      };
    } catch {
      return {
        type,
        value: '[Unserializable Error Object]',
        frames: [],
      };
    }
  }

  return {
    type: 'Error',
    value: redactSentryString(String(error)),
    frames: [],
  };
}

/**
 * Builds a spec-compliant Sentry Envelope (`header\nitem_header\nitem_payload`) with
 * secret redaction across exception messages, stack frames, tags, and extra metadata.
 */
export function buildSentryEnvelope(
  dsn: ParsedSentryDsn,
  error: unknown,
  context: SentryCaptureContext = {},
): BuiltSentryEnvelope {
  const eventId =
    context.eventId && EVENT_ID_REGEX.test(context.eventId)
      ? context.eventId.toLowerCase()
      : generateEventId();

  const timestampSec =
    typeof context.timestamp === 'number' && Number.isFinite(context.timestamp)
      ? context.timestamp
      : Date.now() / 1000;
  const sentAt = new Date(Math.round(timestampSec * 1000)).toISOString();

  const normalized = normalizeException(error, context.omitExceptionDetails);

  const tags: Record<string, string> = {};
  if (context.service) tags.service = redactSentryString(context.service);
  if (context.route) tags.route = redactSentryString(context.route);
  if (context.requestId) tags.request_id = redactSentryString(context.requestId);
  if (context.tags) {
    for (const [key, val] of Object.entries(context.tags)) {
      if (val === undefined || val === null) continue;
      if (SENSITIVE_KEY_PATTERN.test(key)) {
        tags[key] = '[REDACTED]';
      } else {
        tags[key] = redactSentryString(String(val));
      }
    }
  }

  const extra = context.extra
    ? (sanitizeValue(context.extra, 0, new WeakSet<object>()) as Record<string, unknown>)
    : undefined;

  const serverName = context.serverName ?? context.service;

  const eventPayload: Record<string, unknown> = {
    event_id: eventId,
    timestamp: timestampSec,
    platform: 'javascript',
    level: context.level ?? 'error',
    sdk: {
      name: SENTRY_SDK_NAME,
      version: SENTRY_SDK_VERSION,
    },
    ...(context.environment ? { environment: context.environment } : {}),
    ...(context.release ? { release: context.release } : {}),
    ...(serverName ? { server_name: serverName } : {}),
    ...(Object.keys(tags).length > 0 ? { tags } : {}),
    ...(extra && Object.keys(extra).length > 0 ? { extra } : {}),
    ...(context.user ? { user: context.user } : {}),
    exception: {
      values: [
        {
          type: normalized.type,
          value: normalized.value,
          mechanism: {
            type: 'generic',
            handled: true,
          },
          ...(normalized.frames.length > 0
            ? { stacktrace: { frames: normalized.frames } }
            : {}),
        },
      ],
    },
  };

  const envelopeHeader = JSON.stringify({
    event_id: eventId,
    dsn: dsn.raw,
    sent_at: sentAt,
    sdk: {
      name: SENTRY_SDK_NAME,
      version: SENTRY_SDK_VERSION,
    },
  });

  const itemPayload = JSON.stringify(eventPayload);
  const byteLength = new TextEncoder().encode(itemPayload).byteLength;
  const itemHeader = JSON.stringify({
    type: 'event',
    content_type: 'application/json',
    length: byteLength,
  });

  const body = `${envelopeHeader}\n${itemHeader}\n${itemPayload}`;

  const headers: Record<string, string> = {
    'Content-Type': 'application/x-sentry-envelope',
    'X-Sentry-Auth': `Sentry sentry_version=7, sentry_client=${SENTRY_SDK_NAME}/${SENTRY_SDK_VERSION}, sentry_key=${dsn.publicKey}`,
  };

  return {
    url: dsn.envelopeUrl,
    headers,
    body,
    eventId,
  };
}

/**
 * Captures an exception to Sentry via the Envelope HTTP API.
 * - Clean no-op returning `false` when `dsn` is empty or invalid.
 * - Enforces a strict 2.5s abort timeout and never throws on network/runtime errors.
 */
export async function captureSentryException(
  dsn: string | undefined | null,
  error: unknown,
  context: SentryCaptureContext = {},
  fetchFn?: typeof fetch,
): Promise<boolean> {
  const parsed = parseSentryDsn(dsn);
  if (!parsed) {
    return false;
  }

  const fetcher = fetchFn ?? globalThis.fetch;
  if (typeof fetcher !== 'function') {
    return false;
  }

  let envelope: BuiltSentryEnvelope;
  try {
    envelope = buildSentryEnvelope(parsed, error, context);
  } catch {
    return false;
  }

  const controller = new AbortController();
  let timeoutId: ReturnType<typeof setTimeout>;
  const deadline = new Promise<false>((resolve) => {
    timeoutId = setTimeout(() => {
      resolve(false);
      controller.abort();
    }, SENTRY_CAPTURE_TIMEOUT_MS);
  });

  try {
    const delivery = fetcher(envelope.url, {
      method: 'POST',
      headers: envelope.headers,
      body: envelope.body,
      redirect: 'manual',
      signal: controller.signal,
    }).then((response) => {
      // The response body is unused, including when a transport resolves after abort.
      void response.body?.cancel().catch(() => {});
      if (response.status >= 300 && response.status < 400) return false;
      return response.ok;
    });
    return await Promise.race([delivery, deadline]);
  } catch {
    return false;
  } finally {
    clearTimeout(timeoutId!);
  }
}
