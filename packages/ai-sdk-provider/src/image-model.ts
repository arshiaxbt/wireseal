// SPDX-License-Identifier: Apache-2.0
import {
  readProviderJson,
  throwResponseError,
  WiresealProviderError,
  type WiresealLanguageModelConfig,
  type WiresealProviderErrorOptions,
} from './language-model.js';
import {
  buildWiresealModelId,
  buildWiresealRequestHeaders,
  extractWiresealProviderMetadata,
  headersToRecord,
  mergeModifiers,
  mergeProviderRouting,
} from './metadata.js';
import type {
  ImageModelV3,
  ImageModelV3CallOptions,
  ImageModelV3GenerateResult,
  JSONValue,
  SharedV3Warning,
  WiresealImageModelSettings,
  WiresealModelModifiers,
  WiresealProviderMetadata,
  WiresealProviderRouting,
} from './types.js';

const WIRESEAL_PENDING_JOB_SYMBOL = Symbol.for('wireseal.WiresealPendingJobError');

export interface WiresealPendingImageJob {
  readonly requestId: string | null;
  readonly location: string | null;
  readonly retryAfter: string | null;
}

export interface WiresealPendingJobErrorOptions extends Omit<
  WiresealProviderErrorOptions,
  'statusCode' | 'isRetryable'
> {
  readonly job: WiresealPendingImageJob;
  readonly providerMetadata: { readonly wireseal: WiresealProviderMetadata };
}

/**
 * Typed non-retryable error surfaced when `POST /v1/images/generations` returns HTTP `202 Accepted`
 * (e.g. an asynchronous NVIDIA image generation job). Marking `isRetryable: false` prevents AI SDK
 * retry loops from automatically re-submitting duplicate generation jobs while exposing `job`
 * (`requestId`, `location`, `retryAfter`) and `providerMetadata.wireseal` to callers.
 */
export class WiresealPendingJobError extends WiresealProviderError {
  readonly job: WiresealPendingImageJob;
  readonly providerMetadata: { readonly wireseal: WiresealProviderMetadata };

  constructor(options: WiresealPendingJobErrorOptions) {
    super({
      ...options,
      statusCode: 202,
      isRetryable: false,
    });
    this.name = 'WiresealPendingJobError';
    this.job = options.job;
    this.providerMetadata = options.providerMetadata;
    Object.defineProperty(this, WIRESEAL_PENDING_JOB_SYMBOL, { value: true });
  }

  static override isInstance(error: unknown): error is WiresealPendingJobError {
    return (
      error instanceof WiresealPendingJobError ||
      (error !== null &&
        typeof error === 'object' &&
        WIRESEAL_PENDING_JOB_SYMBOL in error &&
        (error as Record<symbol, unknown>)[WIRESEAL_PENDING_JOB_SYMBOL] === true)
    );
  }
}

const DEFAULT_MAX_IMAGES_PER_CALL = 4;

interface WiresealImageCallOverrides {
  readonly modifiers?: WiresealModelModifiers;
  readonly provider?: WiresealProviderRouting;
  readonly sessionId?: string;
  readonly quality?: string;
  readonly steps?: number;
  readonly responseFormat?: string;
}

function extractImageCallOverrides(
  providerOptions?: Record<string, Record<string, unknown>>,
): WiresealImageCallOverrides | undefined {
  const ws = providerOptions?.wireseal;
  if (!ws || typeof ws !== 'object') return undefined;
  return {
    modifiers:
      ws.modifiers && typeof ws.modifiers === 'object'
        ? (ws.modifiers as WiresealModelModifiers)
        : undefined,
    provider:
      ws.provider && typeof ws.provider === 'object'
        ? (ws.provider as WiresealProviderRouting)
        : undefined,
    sessionId: typeof ws.sessionId === 'string' ? ws.sessionId : undefined,
    quality:
      typeof ws.quality === 'string' && ws.quality.trim() ? ws.quality.trim() : undefined,
    steps:
      typeof ws.steps === 'number' && Number.isFinite(ws.steps) && ws.steps > 0
        ? Math.floor(ws.steps)
        : undefined,
    responseFormat:
      typeof ws.responseFormat === 'string' && ws.responseFormat.trim()
        ? ws.responseFormat.trim()
        : typeof ws.response_format === 'string' && ws.response_format.trim()
          ? ws.response_format.trim()
          : undefined,
  };
}

function stripDataUrlPrefix(b64: string): string {
  const trimmed = b64.trim();
  const match = /^data:[^;]+;base64,(.*)$/i.exec(trimmed);
  return match ? (match[1] ?? '').trim() : trimmed;
}

function base64ToUint8Array(b64: string): Uint8Array {
  const cleaned = stripDataUrlPrefix(b64);
  const binary = atob(cleaned);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

const MAX_SAFE_IMAGE_REDIRECTS = 3;
const MAX_IMAGE_BYTES = 16 * 1024 * 1024;

function validInlineImage(raw: string): boolean {
  const encoded = stripDataUrlPrefix(raw);
  if (!encoded || encoded.length > Math.ceil(MAX_IMAGE_BYTES / 3) * 4) return false;
  const padding = encoded.endsWith('==') ? 2 : encoded.endsWith('=') ? 1 : 0;
  const length = encoded.length - padding;
  return length % 4 !== 1 && (!padding || encoded.length % 4 === 0) &&
    Math.floor(length * 3 / 4) <= MAX_IMAGE_BYTES && /^[a-zA-Z0-9+/]+={0,2}$/.test(encoded);
}

function matchesImageSignature(type: string, bytes: Uint8Array): boolean {
  const matches = (offset: number, signature: string) => {
    for (let i = 0; i < signature.length; i++) {
      if (bytes[offset + i] !== signature.charCodeAt(i)) return false;
    }
    return true;
  };
  switch (type) {
    case 'image/png':
      return matches(0, '\x89PNG\r\n\x1a\n');
    case 'image/jpeg':
    case 'image/jpg':
      return matches(0, '\xff\xd8\xff');
    case 'image/webp':
      return matches(0, 'RIFF') && matches(8, 'WEBP');
    case 'image/gif':
      return matches(0, 'GIF87a') || matches(0, 'GIF89a');
    case 'image/avif': {
      if (!matches(4, 'ftyp')) return false;
      const avifBrand = (i: number) => matches(i, 'avif') || matches(i, 'avis');
      if (avifBrand(8)) return true;
      // AVIF can use a generic major brand with an AVIF compatible brand.
      const boxSize = new DataView(bytes.buffer, bytes.byteOffset).getUint32(0);
      for (let i = 16; i + 4 <= Math.min(boxSize, bytes.length); i += 4) {
        if (avifBrand(i)) return true;
      }
      return false;
    }
    case 'image/bmp':
    case 'image/x-ms-bmp':
      return matches(0, 'BM');
    default:
      return false;
  }
}

async function readDownloadedImage(
  response: Response,
  url: string,
  requestBodyValues: unknown,
): Promise<Uint8Array> {
  const type = response.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase();
  const invalid = (message: string) => new WiresealProviderError({
    message,
    url,
    requestBodyValues,
    statusCode: response.ok ? 502 : response.status,
    responseHeaders: headersToRecord(response.headers),
    responseBody: '',
    ...(response.ok ? { isRetryable: false } : {}),
  });
  const reader = response.body?.getReader();
  try {
    if (!response.ok) throw invalid('Image download failed (HTTP ' + response.status + ').');
    if (!type?.startsWith('image/')) throw invalid('Image download has an invalid Content-Type.');
    if (!reader) throw invalid('Image download is empty.');
    const tooLarge = 'Image download exceeds the 16 MiB limit.';
    if (Number(response.headers.get('content-length')) > MAX_IMAGE_BYTES) throw invalid(tooLarge);

    // Bound the decoded bytes even for chunked or compressed responses.
    let bytes = new Uint8Array(0);
    let size = 0;
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      const next = size + value.byteLength;
      if (next > MAX_IMAGE_BYTES) throw invalid(tooLarge);
      if (next > bytes.length) {
        const capacity = Math.min(MAX_IMAGE_BYTES, Math.max(next, bytes.length * 2));
        const expanded = new Uint8Array(capacity);
        expanded.set(bytes);
        bytes = expanded;
      }
      bytes.set(value, size);
      size = next;
    }
    if (!size) throw invalid('Image download is empty.');
    const image = bytes.subarray(0, size);
    if (!matchesImageSignature(type, image)) {
      throw invalid('Downloaded image signature does not match a supported image format and Content-Type.');
    }
    return image;
  } finally {
    if (reader) {
      void reader.cancel().catch(() => {});
      reader.releaseLock();
    }
  }
}

const BLOCKED_HOSTNAME_SUFFIXES = [
  '.localhost',
  '.local',
  '.internal',
  '.localdomain',
  '.home.arpa',
  '.lan',
  '.intranet',
  '.corp',
  '.home',
  '.invalid',
  '.nip.io',
  '.sslip.io',
  '.xip.io',
] as const;

function parseIpv4Octets(host: string): readonly [number, number, number, number] | null {
  const parts = host.split('.');
  if (parts.length !== 4) return null;
  const octets: number[] = [];
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    if (part.length > 1 && part.startsWith('0')) return null;
    const n = Number.parseInt(part, 10);
    if (!Number.isInteger(n) || n < 0 || n > 255) return null;
    octets.push(n);
  }
  return [octets[0]!, octets[1]!, octets[2]!, octets[3]!];
}

function isPublicIpv4(octets: readonly [number, number, number, number]): boolean {
  const [a, b, c] = octets;
  if (a === 0) return false; // 0.0.0.0/8 ("this network")
  if (a === 10) return false; // 10.0.0.0/8 (RFC 1918)
  if (a === 100 && b >= 64 && b <= 127) return false; // 100.64.0.0/10 (CGNAT / cloud metadata)
  if (a === 127) return false; // 127.0.0.0/8 (loopback)
  if (a === 169 && b === 254) return false; // 169.254.0.0/16 (link-local / cloud IMDS)
  if (a === 172 && b >= 16 && b <= 31) return false; // 172.16.0.0/12 (RFC 1918)
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return false; // 192.0.0.0/24, 192.0.2.0/24
  if (a === 192 && b === 88 && c === 99) return false; // 192.88.99.0/24 (6to4 relay)
  if (a === 192 && b === 168) return false; // 192.168.0.0/16 (RFC 1918)
  if (a === 198 && (b === 18 || b === 19)) return false; // 198.18.0.0/15 (benchmarking)
  if (a === 198 && b === 51 && c === 100) return false; // 198.51.100.0/24 (TEST-NET-2)
  if (a === 203 && b === 0 && c === 113) return false; // 203.0.113.0/24 (TEST-NET-3)
  if (a >= 224) return false; // 224.0.0.0/4 multicast + 240.0.0.0/4 reserved/broadcast
  return true;
}

function parseIpv6Words(rawIpv6: string): readonly number[] | null {
  if (!rawIpv6 || rawIpv6.includes('%')) return null;

  let working = rawIpv6;
  if (working.includes('.')) {
    const lastColon = working.lastIndexOf(':');
    if (lastColon === -1) return null;
    const ipv4Tail = parseIpv4Octets(working.slice(lastColon + 1));
    if (!ipv4Tail) return null;
    const hi = ((ipv4Tail[0] << 8) | ipv4Tail[1]).toString(16);
    const lo = ((ipv4Tail[2] << 8) | ipv4Tail[3]).toString(16);
    working = `${working.slice(0, lastColon)}:${hi}:${lo}`;
  }

  const doubleColonParts = working.split('::');
  if (doubleColonParts.length > 2) return null;

  const parseHexSide = (side: string): number[] | null => {
    if (side === '') return [];
    const tokens = side.split(':');
    const words: number[] = [];
    for (const token of tokens) {
      if (!/^[0-9a-f]{1,4}$/i.test(token)) return null;
      words.push(Number.parseInt(token, 16));
    }
    return words;
  };

  if (doubleColonParts.length === 1) {
    const words = parseHexSide(doubleColonParts[0]!);
    return words && words.length === 8 ? words : null;
  }

  const left = parseHexSide(doubleColonParts[0]!);
  const right = parseHexSide(doubleColonParts[1]!);
  if (!left || !right) return null;
  const missing = 8 - (left.length + right.length);
  if (missing < 1) return null;
  return [...left, ...Array.from<number>({ length: missing }).fill(0), ...right];
}

function isPublicIpv6(words: readonly number[]): boolean {
  const w0 = words[0]!;
  const w1 = words[1]!;

  // Require IANA Global Unicast 2000::/3 (rejects ::/128, ::1/128, ::ffff:0:0/96 IPv4-mapped,
  // ::/96 IPv4-compatible, 0064:ff9b::/96 NAT64, fc00::/7 ULA, fe80::/10 link-local, ff00::/8 multicast)
  if ((w0 & 0xe000) !== 0x2000) return false;

  // Reject 6to4 (2002::/16 — embeds arbitrary IPv4 in w1..w2)
  if (w0 === 0x2002) return false;

  // Reject special 2001:: sub-allocations (Teredo 2001:0000::/32, Benchmarking 2001:0002::/48,
  // ORCHID 2001:0010::/28 & 2001:0020::/28, Documentation 2001:0db8::/32)
  if (w0 === 0x2001) {
    if (w1 === 0x0000) return false;
    if (w1 === 0x0002 && words[2] === 0x0000) return false;
    if ((w1 & 0xfff0) === 0x0010 || (w1 & 0xfff0) === 0x0020) return false;
    if (w1 === 0x0db8) return false;
  }

  return true;
}

export function isSafeImageUrl(raw: string): boolean {
  if (!raw || /[\u0000-\u0020\u007f]/.test(raw.trim())) return false;
  let parsed: URL;
  try {
    parsed = new URL(raw.trim());
  } catch {
    return false;
  }

  if (parsed.protocol !== 'https:') return false;
  if (parsed.username !== '' || parsed.password !== '') return false;

  const rawHost = parsed.hostname.toLowerCase().replace(/\.+$/, '');
  if (!rawHost) return false;

  // IPv6 literal `[...]`
  if (rawHost.startsWith('[') || rawHost.endsWith(']')) {
    if (!rawHost.startsWith('[') || !rawHost.endsWith(']')) return false;
    const words = parseIpv6Words(rawHost.slice(1, -1));
    return words !== null && isPublicIpv6(words);
  }

  // IPv4 literal (or malformed all-numeric / dotted-numeric host)
  const ipv4 = parseIpv4Octets(rawHost);
  if (ipv4 !== null) {
    return isPublicIpv4(ipv4);
  }
  if (/^[\d.]+$/.test(rawHost)) {
    return false;
  }

  // Registered domain name checks: reject single-label, localhost, and internal/mDNS suffixes
  if (rawHost === 'localhost' || !rawHost.includes('.')) {
    return false;
  }
  for (const suffix of BLOCKED_HOSTNAME_SUFFIXES) {
    if (rawHost === suffix.slice(1) || rawHost.endsWith(suffix)) {
      return false;
    }
  }
  const labels = rawHost.split('.');
  if (labels.some((label) => !label || !/^[a-z0-9-]+$/.test(label))) {
    return false;
  }
  const tld = labels[labels.length - 1]!;
  if (/^\d+$/.test(tld)) {
    return false;
  }

  return true;
}

/**
 * Native Vercel AI SDK v6 (`ImageModelV3`) implementation for Wireseal AI Gateway
 * (`POST /v1/images/generations`) supporting base64 (`b64_json`), URL download fallback,
 * raw binary responses, and per-call Ed25519 receipt metadata (`providerMetadata.wireseal`).
 */
export class WiresealImageModel implements ImageModelV3 {
  readonly specificationVersion = 'v3' as const;
  readonly provider: string;
  readonly modelId: string;
  readonly maxImagesPerCall: number;

  private readonly settings: WiresealImageModelSettings;
  private readonly config: WiresealLanguageModelConfig;

  constructor(
    modelId: string,
    settings: WiresealImageModelSettings,
    config: WiresealLanguageModelConfig,
  ) {
    this.modelId = modelId;
    this.provider = config.providerName;
    this.settings = settings;
    this.config = config;
    const configuredMax = settings.maxImagesPerCall;
    this.maxImagesPerCall =
      typeof configuredMax === 'number' && Number.isInteger(configuredMax) && configuredMax > 0
        ? configuredMax
        : DEFAULT_MAX_IMAGES_PER_CALL;
  }

  private async fetchSafeImageBytes(
    initialUrl: string,
    abortSignal: AbortSignal | undefined,
    parentRequestBody: unknown,
  ): Promise<Uint8Array> {
    let currentUrl = initialUrl;
    for (let hop = 0; hop <= MAX_SAFE_IMAGE_REDIRECTS; hop++) {
      if (!isSafeImageUrl(currentUrl)) {
        throw new WiresealProviderError({
          message: `Refused to fetch unsafe image URL returned by gateway: "${currentUrl}"`,
          url: currentUrl,
          requestBodyValues: parentRequestBody,
          statusCode: 502,
          isRetryable: false,
          responseBody: JSON.stringify({ url: currentUrl }),
        });
      }

      const imgRes = await this.config.fetchImpl(currentUrl, {
        method: 'GET',
        redirect: 'manual',
        ...(abortSignal ? { signal: abortSignal } : {}),
      });

      if (imgRes.type === 'opaqueredirect') {
        throw new WiresealProviderError({
          message: `Refused to follow opaque redirect while fetching image URL: "${currentUrl}"`,
          url: currentUrl,
          requestBodyValues: parentRequestBody,
          statusCode: 502,
          isRetryable: false,
          responseBody: '',
        });
      }

      if (
        imgRes.status === 301 ||
        imgRes.status === 302 ||
        imgRes.status === 303 ||
        imgRes.status === 307 ||
        imgRes.status === 308
      ) {
        void imgRes.body?.cancel().catch(() => {});
        if (hop === MAX_SAFE_IMAGE_REDIRECTS) {
          throw new WiresealProviderError({
            message: `Too many redirects while fetching image URL: "${initialUrl}"`,
            url: currentUrl,
            requestBodyValues: parentRequestBody,
            statusCode: 502,
            isRetryable: false,
            responseHeaders: headersToRecord(imgRes.headers),
            responseBody: '',
          });
        }
        const location = imgRes.headers.get('location')?.trim();
        if (!location) {
          throw new WiresealProviderError({
            message: `Image redirect response (HTTP ${imgRes.status}) missing Location header.`,
            url: currentUrl,
            requestBodyValues: parentRequestBody,
            statusCode: 502,
            isRetryable: false,
            responseHeaders: headersToRecord(imgRes.headers),
            responseBody: '',
          });
        }
        let resolvedNext: string;
        try {
          resolvedNext = new URL(location, currentUrl).toString();
        } catch {
          throw new WiresealProviderError({
            message: `Refused to follow malformed image redirect Location: "${location}"`,
            url: currentUrl,
            requestBodyValues: parentRequestBody,
            statusCode: 502,
            isRetryable: false,
            responseHeaders: headersToRecord(imgRes.headers),
            responseBody: '',
          });
        }
        if (!isSafeImageUrl(resolvedNext)) {
          throw new WiresealProviderError({
            message: `Refused to follow unsafe image redirect URL: "${resolvedNext}"`,
            url: resolvedNext,
            requestBodyValues: parentRequestBody,
            statusCode: 502,
            isRetryable: false,
            responseHeaders: headersToRecord(imgRes.headers),
            responseBody: '',
          });
        }
        currentUrl = resolvedNext;
        continue;
      }

      return readDownloadedImage(imgRes, currentUrl, parentRequestBody);
    }

    throw new WiresealProviderError({
      message: `Too many redirects while fetching image URL: "${initialUrl}"`,
      url: currentUrl,
      requestBodyValues: parentRequestBody,
      statusCode: 502,
      isRetryable: false,
      responseBody: '',
    });
  }

  async doGenerate(options: ImageModelV3CallOptions): Promise<ImageModelV3GenerateResult> {
    const warnings: SharedV3Warning[] = [];
    if (options.aspectRatio !== undefined) {
      warnings.push({
        type: 'unsupported',
        feature: 'aspectRatio',
        details:
          'Wireseal /v1/images/generations uses `size` (e.g. "1024x1024") instead of `aspectRatio`.',
      });
    }
    if (options.files && options.files.length > 0) {
      warnings.push({
        type: 'unsupported',
        feature: 'files',
        details:
          'Wireseal /v1/images/generations does not support input image editing files.',
      });
    }
    if (options.mask !== undefined) {
      warnings.push({
        type: 'unsupported',
        feature: 'mask',
        details:
          'Wireseal /v1/images/generations does not support inpainting masks.',
      });
    }

    const callOverrides = extractImageCallOverrides(options.providerOptions);
    const effectiveModifiers = mergeModifiers(
      this.config.defaultModifiers,
      this.settings.modifiers,
      callOverrides?.modifiers,
    );
    const effectiveRouting = mergeProviderRouting(
      this.config.defaultProviderRouting,
      this.settings.provider,
      callOverrides?.provider,
    );
    const effectiveSessionId =
      callOverrides?.sessionId ?? this.settings.sessionId ?? this.config.defaultSessionId;
    const effectiveModelId = buildWiresealModelId(this.modelId, effectiveModifiers);

    const body: Record<string, unknown> = {
      model: effectiveModelId,
      prompt: options.prompt ?? '',
      n: options.n,
      response_format:
        callOverrides?.responseFormat ?? this.settings.responseFormat ?? 'b64_json',
    };

    const size = options.size ?? this.settings.size;
    if (size !== undefined) body.size = size;
    if (options.seed !== undefined) body.seed = options.seed;

    const quality = callOverrides?.quality ?? this.settings.quality;
    if (quality !== undefined) body.quality = quality;

    const steps = callOverrides?.steps ?? this.settings.steps;
    if (steps !== undefined) body.steps = steps;

    if (effectiveRouting) body.provider = effectiveRouting;

    const headers = new Headers();
    headers.set('Content-Type', 'application/json');
    headers.set('Accept', 'application/json, image/*');

    const apiKey = this.config.getApiKey()?.trim();
    if (apiKey) {
      headers.set('Authorization', `Bearer ${apiKey}`);
    }

    const wiresealHeaders = buildWiresealRequestHeaders({
      modifiers: effectiveModifiers,
      providerRouting: effectiveRouting,
      sessionId: effectiveSessionId,
    });
    for (const [k, v] of Object.entries(wiresealHeaders)) {
      headers.set(k, v);
    }

    for (const source of [this.config.defaultHeaders, this.settings.headers, options.headers]) {
      if (!source) continue;
      for (const [k, v] of Object.entries(source)) {
        if (v !== undefined) {
          headers.set(k, v);
        }
      }
    }

    const url = `${this.config.baseURL}/images/generations`;
    const response = await this.config.fetchImpl(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      ...(options.abortSignal ? { signal: options.abortSignal } : {}),
    });

    if (!response.ok) {
      await throwResponseError(response, url, body);
    }

    const wiresealMeta = extractWiresealProviderMetadata(response.headers);
    const responseHeaders = headersToRecord(response.headers);

    if (response.status === 202) {
      const responseBody = await response.text().catch(() => '');
      let data: Record<string, unknown> = { status: 'pending' };
      const trimmed = responseBody.trim();
      if (trimmed) {
        try {
          const parsed: unknown = JSON.parse(trimmed);
          if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
            data = parsed as Record<string, unknown>;
          }
        } catch {
          data = { status: 'pending', text: trimmed };
        }
      }
      const headerReqId = response.headers.get('nvcf-reqid')?.trim() || null;
      const bodyReqId =
        typeof data['nvcf-reqid'] === 'string' && data['nvcf-reqid'].trim()
          ? data['nvcf-reqid'].trim()
          : typeof data.id === 'string' && data.id.trim()
            ? data.id.trim()
            : null;
      const upstreamReqId = response.headers.get('x-wireseal-upstream-request-id')?.trim() || null;
      const requestId =
        headerReqId ??
        bodyReqId ??
        (upstreamReqId && upstreamReqId !== 'none' ? upstreamReqId : null);
      const location = response.headers.get('location')?.trim() || null;
      const retryAfter = response.headers.get('retry-after')?.trim() || null;
      const details = [
        requestId ? `requestId=${requestId}` : null,
        location ? `location=${location}` : null,
        retryAfter ? `retryAfter=${retryAfter}` : null,
      ]
        .filter(Boolean)
        .join(', ');
      throw new WiresealPendingJobError({
        message: `Wireseal image generation job is pending (HTTP 202${details ? `, ${details}` : ''}). Poll the job location instead of resubmitting.`,
        url,
        requestBodyValues: body,
        responseHeaders,
        responseBody,
        data,
        job: { requestId, location, retryAfter },
        providerMetadata: { wireseal: wiresealMeta },
      });
    }

    const contentType = (response.headers.get('content-type') ?? '').toLowerCase();

    if (contentType.startsWith('image/')) {
      const bytes = await readDownloadedImage(response, url, body);
      return {
        images: [bytes],
        warnings,
        providerMetadata: {
          wireseal: {
            ...wiresealMeta,
            images: [{ mediaType: contentType.split(';')[0]?.trim() ?? 'image/png' }],
          },
        },
        response: {
          timestamp: new Date(),
          modelId: wiresealMeta.modelServed ?? this.modelId,
          headers: responseHeaders,
        },
      };
    }

    const json = (await readProviderJson(response)) as {
      readonly created?: unknown;
      readonly model?: unknown;
      readonly data?: unknown;
    };

    if (!Array.isArray(json?.data) || json.data.length === 0 || json.data.some(item =>
      typeof item?.b64_json === 'string' && item.b64_json.trim()
        ? !validInlineImage(item.b64_json)
        : typeof item?.url !== 'string' || !item.url.trim()
    )) {
      throw new WiresealProviderError({
        message: 'Wireseal image generation requires a nonempty "data" array of valid image sources.',
        url,
        requestBodyValues: body,
        statusCode: 502,
        responseHeaders,
        responseBody: '',
      });
    }

    const items = json.data as Array<{
      readonly b64_json?: unknown;
      readonly url?: unknown;
      readonly revised_prompt?: unknown;
    }>;

    const perImageMeta: JSONValue[] = [];
    const hasUrlOnly = items.some(
      (item) =>
        !(typeof item?.b64_json === 'string' && item.b64_json.trim().length > 0) &&
        typeof item?.url === 'string' &&
        item.url.trim().length > 0,
    );

    let images: Array<string> | Array<Uint8Array>;

    if (hasUrlOnly) {
      const binaryImages: Uint8Array[] = [];
      for (const item of items) {
        const revised =
          typeof item?.revised_prompt === 'string' && item.revised_prompt.trim()
            ? item.revised_prompt.trim()
            : undefined;
        if (typeof item?.b64_json === 'string' && item.b64_json.trim()) {
          binaryImages.push(base64ToUint8Array(item.b64_json));
          perImageMeta.push(revised ? { revisedPrompt: revised } : {});
        } else if (typeof item?.url === 'string' && item.url.trim()) {
          const imgUrl = item.url.trim();
          const bytes = await this.fetchSafeImageBytes(imgUrl, options.abortSignal, body);
          binaryImages.push(bytes);
          perImageMeta.push(revised ? { revisedPrompt: revised, url: imgUrl } : { url: imgUrl });
        }
      }
      images = binaryImages;
    } else {
      const base64Images: string[] = [];
      for (const item of items) {
        if (typeof item?.b64_json === 'string' && item.b64_json.trim()) {
          base64Images.push(stripDataUrlPrefix(item.b64_json));
          const revised =
            typeof item.revised_prompt === 'string' && item.revised_prompt.trim()
              ? item.revised_prompt.trim()
              : undefined;
          perImageMeta.push(revised ? { revisedPrompt: revised } : {});
        }
      }
      images = base64Images;
    }

    const timestamp =
      typeof json.created === 'number' && Number.isFinite(json.created)
        ? new Date(json.created * 1000)
        : new Date();
    const responseModelId =
      typeof json.model === 'string' && json.model.trim()
        ? json.model.trim()
        : (wiresealMeta.modelServed ?? this.modelId);

    return {
      images,
      warnings,
      providerMetadata: {
        wireseal: {
          ...wiresealMeta,
          images: perImageMeta,
        },
      },
      response: {
        timestamp,
        modelId: responseModelId,
        headers: responseHeaders,
      },
    };
  }
}
