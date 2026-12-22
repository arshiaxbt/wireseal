// SPDX-License-Identifier: AGPL-3.0-only
import { parseRateLimitHeaders } from '../rate-limit-headers.js';
import { detectSilentModelSwap } from '../tool-safety.js';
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
const DEFAULT_GEMINI_TTFB_TIMEOUT_MS = 15_000;
const REASONING_GEMINI_TTFB_TIMEOUT_MS = 25_000;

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
  fileData?: { mimeType: string; fileUri: string };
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

function scrubSecretFromText(text: string, secret: string | null | undefined): string {
  const trimmed = secret?.trim();
  if (!trimmed || trimmed.length < 6 || !text) {
    return text;
  }
  let sanitized = text.split(trimmed).join('[REDACTED]');
  const encoded = encodeURIComponent(trimmed);
  if (encoded !== trimmed && encoded.length >= 6) {
    sanitized = sanitized.split(encoded).join('[REDACTED]');
  }
  return sanitized;
}

function parseIpv4Octets(input: string): readonly [number, number, number, number] | null {
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(input);
  if (!match) return null;
  const octets = [
    Number.parseInt(match[1]!, 10),
    Number.parseInt(match[2]!, 10),
    Number.parseInt(match[3]!, 10),
    Number.parseInt(match[4]!, 10),
  ] as const;
  if (octets.some((o) => !Number.isInteger(o) || o < 0 || o > 255)) {
    return null;
  }
  return octets;
}

function isPrivateOrReservedIpv4(octets: readonly [number, number, number, number]): boolean {
  const [a, b] = octets;
  // 0.0.0.0/8 ("this network" / unspecified)
  if (a === 0) return true;
  // 10.0.0.0/8 (RFC 1918)
  if (a === 10) return true;
  // 100.64.0.0/10 (RFC 6598 CGNAT)
  if (a === 100 && b >= 64 && b <= 127) return true;
  // 127.0.0.0/8 (loopback)
  if (a === 127) return true;
  // 169.254.0.0/16 (link-local & cloud metadata 169.254.169.254)
  if (a === 169 && b === 254) return true;
  // 172.16.0.0/12 (RFC 1918)
  if (a === 172 && b >= 16 && b <= 31) return true;
  // 192.168.0.0/16 (RFC 1918)
  if (a === 192 && b === 168) return true;
  // 198.18.0.0/15 (RFC 2544 benchmarking)
  if (a === 198 && (b === 18 || b === 19)) return true;
  // 224.0.0.0/4 (multicast) and 240.0.0.0/4 (reserved & broadcast 255.255.255.255)
  if (a >= 224) return true;
  return false;
}

function parseIpv6Hextets(rawAddr: string): readonly number[] | null {
  let addr = rawAddr.trim().toLowerCase();
  if (addr.startsWith('[') && addr.endsWith(']')) {
    addr = addr.slice(1, -1);
  }
  // Reject zone identifiers (e.g. fe80::1%eth0) or empty strings fail-closed
  if (!addr || addr.includes('%')) {
    return null;
  }

  // Normalize embedded dotted-quad IPv4 suffix (e.g. ::ffff:169.254.169.254 -> ::ffff:a9fe:a9fe)
  if (addr.includes('.')) {
    const lastColon = addr.lastIndexOf(':');
    if (lastColon === -1) return null;
    const octets = parseIpv4Octets(addr.slice(lastColon + 1));
    if (!octets) return null;
    const hi = ((octets[0] << 8) | octets[1]).toString(16);
    const lo = ((octets[2] << 8) | octets[3]).toString(16);
    addr = `${addr.slice(0, lastColon + 1)}${hi}:${lo}`;
  }

  const halves = addr.split('::');
  if (halves.length > 2) return null;

  const parseGroups = (part: string): number[] | null => {
    if (!part) return [];
    const tokens = part.split(':');
    const out: number[] = [];
    for (const token of tokens) {
      if (!/^[0-9a-f]{1,4}$/.test(token)) return null;
      out.push(Number.parseInt(token, 16));
    }
    return out;
  };

  if (halves.length === 1) {
    const groups = parseGroups(halves[0]!);
    return groups && groups.length === 8 ? groups : null;
  }

  const left = parseGroups(halves[0]!);
  const right = parseGroups(halves[1]!);
  if (!left || !right) return null;
  const missing = 8 - (left.length + right.length);
  if (missing < 1) return null;

  return [...left, ...Array<number>(missing).fill(0), ...right];
}

function hextetsToIpv4Octets(hi: number, lo: number): readonly [number, number, number, number] {
  return [(hi >> 8) & 0xff, hi & 0xff, (lo >> 8) & 0xff, lo & 0xff] as const;
}

function isPrivateOrReservedIpv6(h: readonly number[]): boolean {
  if (h.length !== 8) return true;
  const [h0, h1, h2, h3, h4, h5, h6, h7] = h as [
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
  ];

  // Unspecified :: and loopback ::1
  const firstSixZero = h0 === 0 && h1 === 0 && h2 === 0 && h3 === 0 && h4 === 0 && h5 === 0;
  if (firstSixZero) {
    if (h6 === 0 && (h7 === 0 || h7 === 1)) return true;
    // Deprecated IPv4-compatible IPv6 (::w.x.y.z)
    return isPrivateOrReservedIpv4(hextetsToIpv4Octets(h6, h7));
  }

  // IPv4-mapped IPv6 (::ffff:0:0/96 — both dotted and hex-canonicalized forms!)
  if (h0 === 0 && h1 === 0 && h2 === 0 && h3 === 0 && h4 === 0 && h5 === 0xffff) {
    return isPrivateOrReservedIpv4(hextetsToIpv4Octets(h6, h7));
  }

  // IPv4-translated SIIT (::ffff:0:0:0/96)
  if (h0 === 0 && h1 === 0 && h2 === 0 && h3 === 0 && h4 === 0xffff && h5 === 0) {
    return isPrivateOrReservedIpv4(hextetsToIpv4Octets(h6, h7));
  }

  // NAT64 well-known prefix (64:ff9b::/96)
  if (h0 === 0x0064 && h1 === 0xff9b && h2 === 0 && h3 === 0 && h4 === 0 && h5 === 0) {
    return isPrivateOrReservedIpv4(hextetsToIpv4Octets(h6, h7));
  }

  // 6to4 (2002::/16) carrying embedded IPv4 in h1:h2
  if (h0 === 0x2002 && isPrivateOrReservedIpv4(hextetsToIpv4Octets(h1, h2))) {
    return true;
  }

  // Unique Local Addresses fc00::/7 (0xfc00..0xfdff)
  if ((h0 & 0xfe00) === 0xfc00) return true;
  // Link-Local fe80::/10 (0xfe80..0xfebf)
  if ((h0 & 0xffc0) === 0xfe80) return true;
  // Deprecated Site-Local fec0::/10
  if ((h0 & 0xffc0) === 0xfec0) return true;
  // Multicast ff00::/8
  if ((h0 & 0xff00) === 0xff00) return true;
  // Discard-Only 100::/64
  if (h0 === 0x0100 && h1 === 0 && h2 === 0 && h3 === 0) return true;

  return false;
}

export function isPrivateOrLocalHostname(hostname: string): boolean {
  const raw = hostname.trim().toLowerCase();
  if (!raw) return true;

  // 1. Parse IPv6 literals SEPARATELY from DNS domain names (prevents false positives like fcc.gov / fdic.gov!)
  if ((raw.startsWith('[') && raw.endsWith(']')) || raw.includes(':')) {
    const hextets = parseIpv6Hextets(raw);
    // Fail-closed on malformed IPv6 literal
    if (!hextets) return true;
    return isPrivateOrReservedIpv6(hextets);
  }

  // 2. Strip trailing DNS root dots (e.g. `localhost.` -> `localhost`)
  const host = raw.replace(/\.+$/, '');
  if (!host) return true;

  // 3. Block localhost and local/internal DNS namespaces
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    return true;
  }

  // 4. Full IPv4 bogon / RFC1918 / loopback / link-local / CGNAT checks
  const ipv4 = parseIpv4Octets(host);
  if (ipv4) {
    return isPrivateOrReservedIpv4(ipv4);
  }

  return false;
}

/**
 * Validates that an external media URL (image_url / video_url) uses HTTPS and targets a public host
 * (blocks non-HTTPS schemes, metadata IPs, loopback, and RFC1918 private networks).
 */
export function assertSafeHttpsMediaUrl(rawUrl: string): string {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new SecurityPolicyError(`Invalid media URL: ${rawUrl}`, 'UNSAFE_MEDIA_URL');
  }
  if (parsed.protocol !== 'https:') {
    throw new SecurityPolicyError(
      'External media URLs forwarded to Gemini must use HTTPS or base64 data: URIs',
      'UNSAFE_MEDIA_URL',
    );
  }
  if (isPrivateOrLocalHostname(parsed.hostname)) {
    throw new SecurityPolicyError(
      'Private, loopback, or metadata media URLs are forbidden',
      'UNSAFE_MEDIA_URL',
    );
  }
  return parsed.toString();
}

function inferImageMimeType(url: string): string {
  const lower = url.toLowerCase().split('?')[0] ?? '';
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.gif')) return 'image/gif';
  if (lower.endsWith('.heic')) return 'image/heic';
  return 'image/jpeg';
}

function inferVideoMimeType(url: string): string {
  const lower = url.toLowerCase().split('?')[0] ?? '';
  if (lower.endsWith('.webm')) return 'video/webm';
  if (lower.endsWith('.mov')) return 'video/quicktime';
  if (lower.endsWith('.avi')) return 'video/avi';
  return 'video/mp4';
}

function audioFormatToMimeType(format: string): string {
  const normalized = format.trim().toLowerCase();
  switch (normalized) {
    case 'wav':
      return 'audio/wav';
    case 'mp3':
      return 'audio/mpeg';
    case 'ogg':
      return 'audio/ogg';
    case 'flac':
      return 'audio/flac';
    case 'aac':
    case 'm4a':
      return 'audio/aac';
    case 'webm':
      return 'audio/webm';
    default:
      return normalized.startsWith('audio/') ? normalized : `audio/${normalized || 'wav'}`;
  }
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

function sanitizeGeminiJsonSchema(schema: unknown): unknown {
  if (!schema || typeof schema !== 'object') return schema;
  if (Array.isArray(schema)) return schema.map(sanitizeGeminiJsonSchema);
  const obj = schema as Record<string, unknown>;
  const cleaned: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    // Gemini responseSchema rejects JSON Schema meta-keywords like additionalProperties / $schema
    if (k === 'additionalProperties' || k === '$schema' || k === '$id' || k === 'title') {
      continue;
    }
    cleaned[k] = sanitizeGeminiJsonSchema(v);
  }
  return cleaned;
}

function mapToolChoiceToGeminiToolConfig(toolChoice: unknown): Record<string, unknown> | undefined {
  if (!toolChoice) return undefined;
  if (typeof toolChoice === 'string') {
    const lower = toolChoice.trim().toLowerCase();
    if (lower === 'auto') {
      return { functionCallingConfig: { mode: 'AUTO' } };
    }
    if (lower === 'none') {
      return { functionCallingConfig: { mode: 'NONE' } };
    }
    if (lower === 'required' || lower === 'any') {
      return { functionCallingConfig: { mode: 'ANY' } };
    }
    return undefined;
  }
  if (typeof toolChoice === 'object' && !Array.isArray(toolChoice)) {
    const obj = toolChoice as {
      type?: unknown;
      name?: unknown;
      function?: { name?: unknown };
    };
    const fnName =
      typeof obj.function?.name === 'string'
        ? obj.function.name.trim()
        : typeof obj.name === 'string'
          ? obj.name.trim()
          : '';
    if (fnName) {
      return {
        functionCallingConfig: {
          mode: 'ANY',
          allowedFunctionNames: [fnName],
        },
      };
    }
  }
  return undefined;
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
      const name =
        msg.name || (msg.tool_call_id ? toolNameByCallId.get(msg.tool_call_id) : undefined) || 'tool';
      const contentText = extractMessageText(msg);
      const functionResponsePart: GeminiPart = {
        functionResponse: {
          name,
          response: safeJsonParseObject(contentText),
        },
      };
      const prevContent = contents[contents.length - 1];
      if (
        prevContent &&
        prevContent.role === 'user' &&
        prevContent.parts.length > 0 &&
        prevContent.parts.every((p) => p.functionResponse !== undefined)
      ) {
        prevContent.parts.push(functionResponsePart);
      } else {
        contents.push({
          role: 'user',
          parts: [functionResponsePart],
        });
      }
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
            const safeUri = assertSafeHttpsMediaUrl(p.image_url.url);
            parts.push({
              fileData: {
                mimeType: inferImageMimeType(safeUri),
                fileUri: safeUri,
              },
            });
          }
        } else if (p.type === 'input_audio') {
          parts.push({
            inlineData: {
              mimeType: audioFormatToMimeType(p.input_audio.format),
              data: p.input_audio.data,
            },
          });
        } else if (p.type === 'video_url') {
          const inline = parseDataUrl(p.video_url.url);
          if (inline) {
            parts.push({ inlineData: inline });
          } else {
            const safeUri = assertSafeHttpsMediaUrl(p.video_url.url);
            parts.push({
              fileData: {
                mimeType: inferVideoMimeType(safeUri),
                fileUri: safeUri,
              },
            });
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

  // Response format parity (`json_object` & `json_schema`)
  if (request.response_format && typeof request.response_format === 'object') {
    const rf = request.response_format as {
      type?: unknown;
      json_schema?: { schema?: unknown };
    };
    if (rf.type === 'json_object') {
      generationConfig.responseMimeType = 'application/json';
    } else if (rf.type === 'json_schema') {
      generationConfig.responseMimeType = 'application/json';
      if (rf.json_schema?.schema && typeof rf.json_schema.schema === 'object') {
        generationConfig.responseSchema = sanitizeGeminiJsonSchema(rf.json_schema.schema);
      }
    }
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

  const toolConfig = mapToolChoiceToGeminiToolConfig(request.tool_choice);
  if (toolConfig) {
    payload.toolConfig = toolConfig;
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
  readonly modelVersion?: string;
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
): {
  readonly readable: ReadableStream<Uint8Array>;
  readonly rawModelPromise: Promise<string | null>;
} {
  const decoder = new TextDecoder();
  const encoder = new TextEncoder();
  const chunkId = `chatcmpl_gem_${nowSec}`;
  let buffer = '';
  let toolCounter = 0;
  let capturedModelVersion: string | null = null;
  let resolveRawModel!: (model: string | null) => void;
  let rawModelSettled = false;
  const rawModelPromise = new Promise<string | null>((resolve) => {
    resolveRawModel = resolve;
  });

  const settleRawModel = (): void => {
    if (!rawModelSettled) {
      rawModelSettled = true;
      resolveRawModel(capturedModelVersion);
    }
  };

  let sawToolCalls = false;

  const processLine = (
    line: string,
    controller: TransformStreamDefaultController<Uint8Array>,
  ): void => {
    const trimmed = line.trim();
    if (!trimmed.startsWith('data:')) return;
    const dataStr = trimmed.slice(5).trim();
    if (!dataStr || dataStr === '[DONE]') return;

    try {
      const parsed = JSON.parse(dataStr) as GeminiResponsePayload;
      if (
        capturedModelVersion === null &&
        typeof parsed.modelVersion === 'string' &&
        parsed.modelVersion.trim().length > 0
      ) {
        capturedModelVersion = parsed.modelVersion.trim();
        settleRawModel();
      }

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
          sawToolCalls = true;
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
        ? mapGeminiFinishReason(candidate.finishReason, sawToolCalls || toolCalls.length > 0)
        : null;

      const openAiChunk: Record<string, unknown> = {
        id: chunkId,
        object: 'chat.completion.chunk',
        created: nowSec,
        ...(capturedModelVersion ? { model: capturedModelVersion } : {}),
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
  };

  const transform = new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      buffer += decoder.decode(chunk, { stream: true });
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? '';

      for (const line of lines) {
        processLine(line, controller);
      }
    },
    flush(controller) {
      buffer += decoder.decode();
      if (buffer.trim()) {
        for (const line of buffer.split(/\r?\n/)) {
          processLine(line, controller);
        }
        buffer = '';
      }
      settleRawModel();
      controller.enqueue(encoder.encode('data: [DONE]\n\n'));
    },
  });

  return {
    readable: source.pipeThrough(transform),
    rawModelPromise,
  };
}

export interface InvokeGoogleGeminiOptions {
  readonly upstreamModelId: string;
  readonly servedModelId: string;
  readonly request: NormalizedChatRequest;
  readonly apiKey: string;
  readonly baseUrlOverride?: string;
  readonly ttfbTimeoutMs?: number;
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
  const upstreamOrigin = new URL(url).origin;

  const geminiBody = toGeminiPayload(options.request);

  const ttfbTimeoutMs =
    options.ttfbTimeoutMs ??
    (options.request.reasoning_effort
      ? REASONING_GEMINI_TTFB_TIMEOUT_MS
      : DEFAULT_GEMINI_TTFB_TIMEOUT_MS);
  const abortController = new AbortController();
  let timedOut = false;
  const timeoutHandle = setTimeout(() => {
    timedOut = true;
    abortController.abort(new Error(`Google Gemini TTFB timeout after ${ttfbTimeoutMs}ms`));
  }, ttfbTimeoutMs);

  let response: Response;
  try {
    response = await options.fetchImpl(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': options.apiKey.trim(),
      },
      body: JSON.stringify(geminiBody),
      signal: abortController.signal,
    });
  } catch (err) {
    clearTimeout(timeoutHandle);
    if (timedOut || abortController.signal.aborted) {
      throw new UpstreamHttpError({
        status: 503,
        message: `Google Gemini TTFB timeout after ${ttfbTimeoutMs}ms`,
        provider: 'google-ai-studio',
        retryAfterSeconds: 30,
        code: 'upstream_ttfb_timeout',
      });
    }
    throw new UpstreamHttpError({
      status: 503,
      message:
        err instanceof Error
          ? `Google Gemini network error: ${scrubSecretFromText(err.message, options.apiKey)}`
          : 'Google Gemini network error',
      provider: 'google-ai-studio',
      retryAfterSeconds: 15,
    });
  } finally {
    // Clear headers/TTFB timeout immediately once response headers arrive so long SSE streams never abort!
    clearTimeout(timeoutHandle);
  }

  const upstreamRequestId = extractUpstreamRequestId(response.headers);
  const rateLimitHints = parseRateLimitHeaders(response.headers, options.nowMs);

  if (!response.ok) {
    const retryAfter =
      rateLimitHints.retryAfterSeconds ??
      rateLimitHints.resetRequestsSeconds ??
      rateLimitHints.resetTokensSeconds ??
      parseRetryAfterSeconds(response.headers.get('retry-after'));
    let message = `Google Gemini returned HTTP ${response.status}`;
    try {
      const bodyText = await response.text();
      if (bodyText) {
        const scrubbedBody = scrubSecretFromText(bodyText, options.apiKey);
        const parsed = JSON.parse(scrubbedBody) as { error?: { message?: string } };
        if (parsed.error?.message) {
          message = parsed.error.message;
        }
      }
    } catch {
      // ignore
    }
    message = scrubSecretFromText(message, options.apiKey);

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
    const { readable, rawModelPromise } = geminiSseToOpenAiSseStream(
      response.body,
      options.servedModelId,
      nowSec,
    );
    return {
      stream: true,
      body: readable,
      upstreamRequestId,
      upstreamOrigin,
      upstreamModelRequested: options.upstreamModelId,
      rawModelPromise,
      rateLimitHints,
    };
  }

  const json = (await response.json()) as GeminiResponsePayload;
  const upstreamModelReturned =
    typeof json.modelVersion === 'string' && json.modelVersion.trim().length > 0
      ? json.modelVersion.trim()
      : null;
  const silentSwapDetected = detectSilentModelSwap(
    options.upstreamModelId,
    upstreamModelReturned,
    options.servedModelId,
  );

  return {
    stream: false,
    completion: geminiToOpenAiCompletion(json, options.servedModelId, nowSec),
    upstreamRequestId,
    upstreamOrigin,
    upstreamModelRequested: options.upstreamModelId,
    upstreamModelReturned,
    silentSwapDetected,
    rateLimitHints,
  };
}
