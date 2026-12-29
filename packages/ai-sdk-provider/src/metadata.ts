// SPDX-License-Identifier: Apache-2.0
import type {
  WiresealModelModifiers,
  WiresealProviderMetadata,
  WiresealProviderRouting,
  WiresealWebCitation,
} from './types.js';

export const DEFAULT_WIRESEAL_BASE_URL = 'https://api.wireseal.dev/v1';

const MODIFIER_SUFFIX_RE = /:(zdr|fast|fallback|never-stop|redact|compact|online|cache)$/i;

const CANONICAL_MODIFIERS: ReadonlyArray<readonly [keyof WiresealModelModifiers, string]> = [
  ['zdr', 'zdr'],
  ['fast', 'fast'],
  ['fallback', 'fallback'],
  ['neverStop', 'never-stop'],
  ['redact', 'redact'],
  ['compact', 'compact'],
  ['online', 'online'],
  ['cache', 'cache'],
];

const SUFFIX_TO_KEY: Readonly<Record<string, keyof WiresealModelModifiers>> = {
  zdr: 'zdr',
  fast: 'fast',
  fallback: 'fallback',
  'never-stop': 'neverStop',
  redact: 'redact',
  compact: 'compact',
  online: 'online',
  cache: 'cache',
};

export function normalizeBaseUrl(raw?: string): string {
  let value = (raw ?? DEFAULT_WIRESEAL_BASE_URL).trim();
  while (value.endsWith('/')) {
    value = value.slice(0, -1);
  }
  if (!value) return DEFAULT_WIRESEAL_BASE_URL;
  try {
    const parsed = new URL(value);
    if (parsed.pathname === '/' || parsed.pathname === '') {
      return `${parsed.origin}/v1`;
    }
  } catch {
    // Keep relative strings untouched
  }
  return value;
}

export function mergeModifiers(
  ...sources: ReadonlyArray<WiresealModelModifiers | undefined>
): WiresealModelModifiers | undefined {
  const merged: { -readonly [K in keyof WiresealModelModifiers]?: boolean } = {};
  for (const src of sources) {
    if (!src) continue;
    for (const [key] of CANONICAL_MODIFIERS) {
      const val = src[key];
      if (typeof val === 'boolean') {
        merged[key] = val;
      }
    }
  }
  return Object.keys(merged).length > 0 ? merged : undefined;
}

function cleanAllowlist(values?: readonly string[]): string[] | undefined {
  if (values === undefined) return undefined;
  if (!Array.isArray(values) || !values.length ||
      Array.from(values).some(id => typeof id !== 'string' || !id.trim() || id.includes(','))) {
    throw new TypeError('provider.only must contain one or more individual provider IDs.');
  }
  return values.map(id => id.trim());
}

function cleanList(values?: readonly string[]): string[] | undefined {
  if (!values || values.length === 0) return undefined;
  const cleaned = values.map((v) => v.trim()).filter(Boolean);
  return cleaned.length > 0 ? cleaned : undefined;
}

export function mergeProviderRouting(
  ...sources: ReadonlyArray<WiresealProviderRouting | undefined>
): WiresealProviderRouting | undefined {
  let order: string[] | undefined;
  let ignore: string[] | undefined;
  let only: string[] | undefined;
  let sort: WiresealProviderRouting['sort'];
  let allowFallbacks: boolean | undefined;

  for (const src of sources) {
    if (!src) continue;
    const nextOrder = cleanList(src.order);
    if (nextOrder) order = nextOrder;
    const nextIgnore = cleanList(src.ignore);
    if (nextIgnore) ignore = nextIgnore;
    const nextOnly = cleanAllowlist(src.only);
    if (nextOnly) only = nextOnly;
    if (src.sort) sort = src.sort;
    if (typeof src.allow_fallbacks === 'boolean') allowFallbacks = src.allow_fallbacks;
  }

  const out: {
    order?: readonly string[];
    ignore?: readonly string[];
    only?: readonly string[];
    sort?: WiresealProviderRouting['sort'];
    allow_fallbacks?: boolean;
  } = {};
  if (order) out.order = order;
  if (ignore) out.ignore = ignore;
  if (only) out.only = only;
  if (sort) out.sort = sort;
  if (typeof allowFallbacks === 'boolean') out.allow_fallbacks = allowFallbacks;
  return Object.keys(out).length > 0 ? out : undefined;
}

export function buildWiresealModelId(
  modelId: string,
  modifiers?: WiresealModelModifiers,
): string {
  const trimmed = modelId.trim();
  if (!trimmed) return '';

  const active: Record<keyof WiresealModelModifiers, boolean> = {
    zdr: false,
    fast: false,
    fallback: false,
    neverStop: false,
    redact: false,
    compact: false,
    online: false,
    cache: false,
  };

  let base = trimmed;
  for (;;) {
    const match = MODIFIER_SUFFIX_RE.exec(base);
    if (!match) break;
    const key = SUFFIX_TO_KEY[(match[1] ?? '').toLowerCase()];
    if (key) active[key] = true;
    base = base.slice(0, match.index);
  }

  if (modifiers) {
    for (const [key] of CANONICAL_MODIFIERS) {
      const override = modifiers[key];
      if (typeof override === 'boolean') {
        active[key] = override;
      }
    }
  }

  let out = base;
  for (const [key, suffix] of CANONICAL_MODIFIERS) {
    if (active[key]) out += `:${suffix}`;
  }
  return out;
}

export function buildWiresealRequestHeaders(options: {
  readonly modifiers?: WiresealModelModifiers;
  readonly providerRouting?: WiresealProviderRouting;
  readonly sessionId?: string;
}): Record<string, string> {
  const headers: Record<string, string> = {};
  const { modifiers, providerRouting, sessionId } = options;

  if (modifiers?.zdr) headers['X-Wireseal-Zdr-Only'] = 'true';
  if (modifiers?.neverStop) headers['X-Wireseal-Never-Stop'] = 'true';
  if (modifiers?.redact) headers['X-Wireseal-Redact'] = 'true';
  if (modifiers?.compact) headers['X-Wireseal-Compact'] = 'true';
  if (modifiers?.online) headers['X-Wireseal-Online'] = 'true';
  if (modifiers?.cache) headers['X-Wireseal-Cache'] = 'true';

  if (typeof providerRouting?.allow_fallbacks === 'boolean') {
    headers['X-Wireseal-Allow-Fallback'] = String(providerRouting.allow_fallbacks);
  } else if (modifiers?.fallback) {
    headers['X-Wireseal-Allow-Fallback'] = 'true';
  }

  if (providerRouting?.order && providerRouting.order.length > 0) {
    headers['X-Wireseal-Provider-Order'] = providerRouting.order.join(',');
  }
  if (providerRouting?.ignore && providerRouting.ignore.length > 0) {
    headers['X-Wireseal-Provider-Ignore'] = providerRouting.ignore.join(',');
  }
  const only = cleanAllowlist(providerRouting?.only);
  if (only) headers['X-Wireseal-Provider-Only'] = only.join(',');

  if (providerRouting?.sort) {
    headers['X-Wireseal-Sort'] = providerRouting.sort;
  } else if (modifiers?.fast) {
    headers['X-Wireseal-Sort'] = 'latency';
  }

  if (sessionId?.trim()) {
    headers['X-Wireseal-Session-Id'] = sessionId.trim();
  }

  return headers;
}

function getTrimmedHeader(headers: Headers, name: string): string | null {
  const val = headers.get(name);
  if (val === null) return null;
  const trimmed = val.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function parseBool(val: string | null): boolean {
  if (!val) return false;
  const lower = val.toLowerCase();
  return lower === 'true' || lower === '1' || lower === 'yes';
}

function parseOptionalBool(val: string | null): boolean | null {
  if (!val) return null;
  const lower = val.toLowerCase();
  if (lower === 'true' || lower === '1' || lower === 'yes') return true;
  if (lower === 'false' || lower === '0' || lower === 'no') return false;
  return null;
}

function parseIntOrNull(val: string | null): number | null {
  if (!val || !/^\d+$/.test(val)) return null;
  const n = Number.parseInt(val, 10);
  return Number.isSafeInteger(n) && n >= 0 ? n : null;
}

function parseWebSearch(val: string | null): boolean {
  if (!val) return false;
  return !['false', '0', 'off', 'none', 'disabled', 'no'].includes(val.toLowerCase());
}

function parseWebSourcesCount(val: string | null): number {
  if (!val) return 0;
  const num = parseIntOrNull(val);
  if (num !== null) return num;
  if (val.startsWith('[')) {
    try {
      const parsed: unknown = JSON.parse(val);
      if (Array.isArray(parsed)) {
        return parsed.filter(item => {
          const url = typeof item === 'string' ? item : item?.url;
          return typeof url === 'string' && isSafeHttpUrl(url.trim());
        }).length;
      }
    } catch {
      // fall through
    }
  }
  return val
    .split(',')
    .map((s) => s.trim())
    .filter(isSafeHttpUrl).length;
}

function isSafeHttpUrl(raw: string): boolean {
  if (!raw || /[\u0000-\u001f\u007f]/.test(raw)) return false;
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function decodeBase64UrlToUtf8(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed || !/^[A-Za-z0-9\-_]+={0,2}$/.test(trimmed)) return null;
  const base64 = trimmed.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (base64.length % 4)) % 4;
  const padded = base64 + '='.repeat(padLen);
  try {
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
  } catch {
    return null;
  }
}

function deriveCitationSource(rawUrl: string): string {
  try {
    return new URL(rawUrl).hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return '';
  }
}

export function parseWebCitationsHeader(val: string | null): WiresealWebCitation[] {
  if (!val) return [];
  const decoded = decodeBase64UrlToUtf8(val);
  if (!decoded) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(decoded);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const citations: WiresealWebCitation[] = [];
  const limit = Math.min(parsed.length, 50);
  for (let i = 0; i < limit; i++) {
    const item = parsed[i];
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const rec = item as Record<string, unknown>;
    const rawUrl =
      typeof rec.u === 'string'
        ? rec.u.trim()
        : typeof rec.url === 'string'
          ? rec.url.trim()
          : '';
    if (!isSafeHttpUrl(rawUrl)) continue;
    const title =
      typeof rec.t === 'string'
        ? rec.t.trim()
        : typeof rec.title === 'string'
          ? rec.title.trim()
          : '';
    const snippet =
      typeof rec.s === 'string'
        ? rec.s.trim()
        : typeof rec.snippet === 'string'
          ? rec.snippet.trim()
          : '';
    const explicitSource = typeof rec.source === 'string' ? rec.source.trim() : '';
    const source = explicitSource || deriveCitationSource(rawUrl);
    citations.push({ title, url: rawUrl, snippet, source });
  }
  return citations;
}

export function extractWiresealProviderMetadata(headers: Headers): WiresealProviderMetadata {
  const webCitations = parseWebCitationsHeader(
    getTrimmedHeader(headers, 'x-wireseal-web-citations'),
  );
  const parsedWebSources = parseWebSourcesCount(
    getTrimmedHeader(headers, 'x-wireseal-web-sources'),
  );

  return {
    receiptId: getTrimmedHeader(headers, 'x-wireseal-receipt-id'),
    modelServed: getTrimmedHeader(headers, 'x-wireseal-model-served'),
    upstreamModelReturned: null,
    servedProvider: getTrimmedHeader(headers, 'x-wireseal-upstream-provider'),
    redactedCount: parseIntOrNull(getTrimmedHeader(headers, 'x-wireseal-redacted-count')) ?? 0,
    cacheStatus: getTrimmedHeader(headers, 'x-wireseal-cache'),
    zdrEnforced: parseBool(getTrimmedHeader(headers, 'x-wireseal-zdr-enforced')),
    failoverCount: parseIntOrNull(getTrimmedHeader(headers, 'x-wireseal-failover-count')) ?? 0,
    signature: getTrimmedHeader(headers, 'x-wireseal-signature'),
    neverStopActive: parseBool(getTrimmedHeader(headers, 'x-wireseal-never-stop-active')),
    cacheReadTokens: parseIntOrNull(getTrimmedHeader(headers, 'x-wireseal-cache-read-tokens')),
    compactedChars: parseIntOrNull(getTrimmedHeader(headers, 'x-wireseal-compacted-chars')) ?? 0,
    webSearchActive: parseWebSearch(getTrimmedHeader(headers, 'x-wireseal-web-search')),
    webSources: Math.max(parsedWebSources, webCitations.length),
    webCitations,
    toolSafety: getTrimmedHeader(headers, 'x-wireseal-tool-safety'),
    silentSwap: parseBool(getTrimmedHeader(headers, 'x-wireseal-silent-swap')),
    receiptPersistence: getTrimmedHeader(headers, 'x-wireseal-receipt-persistence'),
    receiptPersisted: parseOptionalBool(getTrimmedHeader(headers, 'x-wireseal-receipt-persisted')),
    compatFallback: getTrimmedHeader(headers, 'x-wireseal-compat-fallback'),
  };
}

export function applyStreamReceiptTrailer(
  base: WiresealProviderMetadata,
  rawJson: string,
): WiresealProviderMetadata {
  try {
    const parsed: unknown = JSON.parse(rawJson);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return base;
    const trailer = parsed as Record<string, unknown>;
    const trailerUpstreamModel =
      typeof trailer.upstreamModel === 'string' && trailer.upstreamModel.trim()
        ? trailer.upstreamModel.trim()
        : null;
    return {
      ...base,
      receiptId:
        typeof trailer.id === 'string' && trailer.id.trim() ? trailer.id.trim() : base.receiptId,
      signature:
        typeof trailer.sig === 'string' && trailer.sig.trim() ? trailer.sig.trim() : base.signature,
      modelServed:
        base.modelServed && base.modelServed.trim()
          ? base.modelServed
          : trailerUpstreamModel,
      upstreamModelReturned: trailerUpstreamModel ?? base.upstreamModelReturned,
      toolSafety:
        typeof trailer.toolCallSafety === 'string' && trailer.toolCallSafety.trim()
          ? trailer.toolCallSafety.trim()
          : base.toolSafety,
      silentSwap:
        typeof trailer.silentSwap === 'boolean' ? trailer.silentSwap : base.silentSwap,
      receiptPersistence:
        typeof trailer.persistence === 'string' && trailer.persistence.trim()
          ? trailer.persistence.trim()
          : base.receiptPersistence,
      receiptPersisted:
        typeof trailer.persisted === 'boolean' ? trailer.persisted : base.receiptPersisted,
    };
  } catch {
    return base;
  }
}

export function headersToRecord(headers: Headers): Record<string, string> {
  const out: Record<string, string> = {};
  headers.forEach((value, key) => {
    out[key] = value;
  });
  return out;
}
