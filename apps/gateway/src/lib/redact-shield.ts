// SPDX-License-Identifier: AGPL-3.0-only
import { bytesToHex, WIRESEAL_HEADERS, type ModelSlugModifiers } from '@wireseal/shared';
import type { AuthenticatedPrincipal } from './auth.js';
import { IncrementalSseFrameSplitter } from './sse-frame-splitter.js';
import {
  isNormalizedFunctionTool,
  type NormalizedChatRequest,
  type NormalizedContentPart,
  type NormalizedMessage,
  type NormalizedToolDefinition,
  type OpenAiChatCompletion,
} from './upstreams/types.js';

const PLACEHOLDER_PREFIX = '__WSL_SECRET_';
const NONCE_HEX_LEN = 32;
const ANY_NONCE_OR_LEGACY_PLACEHOLDER_REGEX = /__WSL_SECRET_(?:[0-9a-f]{32}_)?\d+__/g;
const GENERIC_PARTIAL_PLACEHOLDER_REGEX =
  /^__WSL_SECRET_(?:[0-9a-f]{0,31}|[0-9a-f]{32}(?:_\d*_?)?|\d*_?)$/;
const MAX_PARTIAL_TAIL_LEN = 64;

function generateRedactNonceHex(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return bytesToHex(bytes);
}

function buildScopedPlaceholderRegex(nonce: string): RegExp {
  return new RegExp(`__WSL_SECRET_${nonce}_\\d+__`, 'g');
}

function inferNonceFromPlaceholderMap(
  placeholderToSecret: ReadonlyMap<string, string>,
): string | undefined {
  const firstKey = placeholderToSecret.keys().next().value;
  if (typeof firstKey !== 'string') return undefined;
  const match = /^__WSL_SECRET_([0-9a-f]{32})_\d+__$/.exec(firstKey);
  return match ? match[1] : undefined;
}

export type RedactMode = 'reversible' | 'one-way';

export interface RedactionSession {
  readonly active: boolean;
  readonly mode: RedactMode;
  readonly nonce: string;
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
  readonly mode: 'whole' | 'value' | 'url-trim' | 'env-value' | 'json-env-value' | 'escaped-json-env-value';
}

const SENSITIVE_ENV_KEY_REGEX =
  /^(?:[A-Za-z0-9_-]{0,64}[_-])?(PASSWORD|PASSWD|PASS|SECRET[_-]?KEY|SECRET|TOKEN|API[_-]?KEY|PRIVATE[_-]?KEY|ACCESS[_-]?KEY|AUTH[_-]?KEY|CLIENT[_-]?SECRET|DATABASE_URL|DB_URL)$/i;

const IGNORED_ENV_SECRET_EXACT = new Set([
  'password',
  'passwd',
  'pass',
  'secret',
  'secret_key',
  'secretkey',
  'token',
  'api_key',
  'apikey',
  'private_key',
  'access_key',
  'auth_key',
  'client_secret',
  'redacted',
  'masked',
  'hidden',
  'dummy',
  'sample',
  'default',
  'unset',
  'empty',
  'none',
  'null',
  'nil',
  'nan',
  'undefined',
  'true',
  'false',
  'todo',
  'tbd',
  'string',
  'number',
  'boolean',
  'object',
  'array',
  'unknown',
  'never',
  'void',
  'symbol',
  'bigint',
  'bearer',
  'basic',
  'digest',
  'enabled',
  'disabled',
  'optional',
  'required',
  'missing',
  'invalid',
  'expired',
  'provided',
  'omitted',
  'configured',
]);

function isIgnoredEnvSecretValue(value: string, keySuffix: string): boolean {
  const trimmed = value.trim();
  if (trimmed.length < 6) return true;
  if (/^\$(?:[A-Z_][A-Z0-9_]*|\{[^}]+\})$/.test(trimmed)) return true;
  if (/^<[^>]+>$/.test(trimmed)) return true;
  if (/^\[[^\]]+\]$/.test(trimmed)) return true;
  if (/^\{\{[^}]+\}\}$/.test(trimmed)) return true;
  if (/^%\([^)]+\)[sd]$/.test(trimmed)) return true;
  if (/^[*xX._•?-]+$/.test(trimmed)) return true;
  if (IGNORED_ENV_SECRET_EXACT.has(trimmed.toLowerCase())) return true;
  if (/^(?:your[\s_-]|example[\s_-]?|placeholder|replace[\s_-]?me|change[\s_-]?me|insert[\s_-]|enter[\s_-])/i.test(trimmed)) {
    return true;
  }
  if (/^(?:process\.env\.|import\.meta\.env\.|os\.environ|env\.|config\.|settings\.|this\.|self\.|req\.|ctx\.|props\.|args\.|params\.)/i.test(trimmed)) {
    return true;
  }
  const upperKey = keySuffix.toUpperCase();
  if (upperKey.endsWith('URL') && !trimmed.includes('@')) return true;
  return false;
}

/**
 * Ordered high-precision secret & PII detection rules.
 * PEM blocks, DB connection URLs, JWTs, and API keys run BEFORE generic email detection
 * so credentials embedded inside URLs (e.g. `postgres://user:pass@host/db`) are captured
 * atomically as a single secret rather than partially matched as an email address.
 */
const SECRET_RULES: readonly SecretDetectionRule[] = [
  // DB / broker URLs and HTTP URLs with userinfo (including JSON-escaped `\/` slashes).
  {
    regex:
      /(?:postgres|postgresql|mysql|mongodb(?:\+srv)?|redis|amqp):\\?\/\\?\/(?:\\\/|[^\s"'`<>\\])+/gi,
    mode: 'url-trim',
  },
  {
    regex:
      /https?:\\?\/\\?\/(?=(?:[^\s"'\x60<>\\/?#@]|\\(?!["'\\/]))+@)(?:\\\/|[^\s"'\x60<>\\])+/gi,
    mode: 'url-trim',
  },
  // Capture entire values before matching provider-specific substrings inside them.
  {
    regex: /([?&](?:access_token|api[_-]?key|token|client_secret|password)=)[^\s"'\x60<>\\&#]+/gi,
    mode: 'value',
  },
  {
    regex:
      /((?:\\?["']?(?:Proxy-)?Authorization\\?["']?[ \t]*:[ \t]*\\?["']?)Basic[ \t]+)[A-Za-z0-9+/=_-]{8,}/gi,
    mode: 'value',
  },
  { regex: /\b(Bearer\s+)[A-Za-z0-9._~+/=-]{12,}/gi, mode: 'value' },
  // Start only once per token, including on long runs of repeated JWT prefixes.
  {
    regex: /(?<![A-Za-z0-9_-])eyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/g,
    mode: 'whole',
  },
  // Provider & platform API keys
  { regex: /(?<![A-Za-z0-9_-])wsl_live_[A-Za-z0-9_-]{16,}(?![A-Za-z0-9_-])/g, mode: 'whole' },
  { regex: /(?<![A-Za-z0-9_-])github_pat_[A-Za-z0-9_]{20,}(?![A-Za-z0-9_-])/g, mode: 'whole' },
  { regex: /(?<![A-Za-z0-9_-])gh[pousr]_[A-Za-z0-9]{20,}(?![A-Za-z0-9_-])/g, mode: 'whole' },
  { regex: /(?<![A-Za-z0-9_-])(?:sk|rk)_(?:live|test)_[A-Za-z0-9]{16,}(?![A-Za-z0-9_-])/g, mode: 'whole' },
  { regex: /(?<![A-Za-z0-9_-])whsec_[A-Za-z0-9]{20,}(?![A-Za-z0-9_-])/g, mode: 'whole' },
  { regex: /(?<![A-Za-z0-9_-])AIza[A-Za-z0-9_-]{30,}(?![A-Za-z0-9_-])/g, mode: 'whole' },
  { regex: /(?<![A-Za-z0-9_-])nvapi-[A-Za-z0-9_-]{20,}(?![A-Za-z0-9_-])/g, mode: 'whole' },
  { regex: /(?<![A-Za-z0-9_-])gsk_[A-Za-z0-9]{20,}(?![A-Za-z0-9_-])/g, mode: 'whole' },
  { regex: /(?<![A-Za-z0-9_-])xox[baprs]-[A-Za-z0-9-]{10,}(?![A-Za-z0-9_-])/g, mode: 'whole' },
  { regex: /(?<![A-Za-z0-9_-])(?:AKIA|ASIA)[0-9A-Z]{16}(?![A-Za-z0-9_-])/g, mode: 'whole' },
  { regex: /(?<![A-Za-z0-9_-])hf_[A-Za-z0-9]{16,}(?![A-Za-z0-9_-])/g, mode: 'whole' },
  { regex: /(?<![A-Za-z0-9_-])xai-[A-Za-z0-9_-]{16,}(?![A-Za-z0-9_-])/g, mode: 'whole' },
  { regex: /(?<![A-Za-z0-9_-])npm_[A-Za-z0-9]{16,}(?![A-Za-z0-9_-])/g, mode: 'whole' },
  { regex: /(?<![A-Za-z0-9_-])pypi-[A-Za-z0-9_-]{20,}(?![A-Za-z0-9_-])/g, mode: 'whole' },
  { regex: /(?<![A-Za-z0-9_-])sk_(?:kitani|car)_[A-Za-z0-9_-]{12,}(?![A-Za-z0-9_-])/g, mode: 'whole' },
  { regex: /(?<![A-Za-z0-9_-])kilo_(?:pat|bot)_[A-Za-z0-9_-]{12,}(?![A-Za-z0-9_-])/g, mode: 'whole' },
  { regex: /(?<![A-Za-z0-9_-])rqsty-[A-Za-z0-9_-]{12,}(?![A-Za-z0-9_-])/g, mode: 'whole' },
  { regex: /(?<![A-Za-z0-9_-])vaaya_sk_[A-Za-z0-9_-]{12,}(?![A-Za-z0-9_-])/g, mode: 'whole' },
  { regex: /(?<![A-Za-z0-9_-])kado_(?:live|eu)_[A-Za-z0-9_-]{12,}(?![A-Za-z0-9_-])/g, mode: 'whole' },
  { regex: /(?<![A-Za-z0-9_-])thk_live_[A-Za-z0-9_-]{12,}(?![A-Za-z0-9_-])/g, mode: 'whole' },
  { regex: /(?<![A-Za-z0-9_-])rc_live_[A-Za-z0-9_-]{12,}(?![A-Za-z0-9_-])/g, mode: 'whole' },
  { regex: /(?<![A-Za-z0-9_-])sk-[A-Za-z0-9_-]{16,}(?![A-Za-z0-9_-])/g, mode: 'whole' },
  // Plain env/config assignments and HTTP headers (e.g. `export DB_PASSWORD="value"`, `X-API-Key: value`, `X-Goog-Api-Key: value`).
  // Allows inline `;` in unquoted values (trailing `;` is trimmed in scrubCredentials) and opposite quote inside quotes.
  {
    regex:
      /(?<![A-Za-z0-9_?&-])((?:export[ \t]+)?(?:[A-Za-z0-9_-]{0,64}[_-])?(PASSWORD|PASSWD|PASS|SECRET[_-]?KEY|SECRET|TOKEN|API[_-]?KEY|PRIVATE[_-]?KEY|ACCESS[_-]?KEY|AUTH[_-]?KEY|CLIENT[_-]?SECRET|DATABASE_URL|DB_URL)(?:[ \t]*=[ \t]*(?!=)|:[ \t]+))(?:"((?:[^"\\\r\n]|\\.){6,1024})"|'((?:[^'\\\r\n]|\\.){6,1024})'|([^\s"'`<>\\,()}\]]{6,1024}))/gi,
    mode: 'env-value',
  },
  // Quoted JSON / JS object properties embedded in prose or logs (e.g. `{"DB_PASSWORD": "value"}`).
  {
    regex:
      /(["'])(?:[A-Za-z0-9_-]{0,64}[_-])?(PASSWORD|PASSWD|PASS|SECRET[_-]?KEY|SECRET|TOKEN|API[_-]?KEY|PRIVATE[_-]?KEY|ACCESS[_-]?KEY|AUTH[_-]?KEY|CLIENT[_-]?SECRET|DATABASE_URL|DB_URL)\1[ \t]*:[ \t]*(?:"((?:[^"\\\r\n]|\\.){6,1024})"|'((?:[^'\\\r\n]|\\.){6,1024})')/gi,
    mode: 'json-env-value',
  },
  // JSON-escaped object properties inside log strings (e.g. `\"DB_PASSWORD\": \"secret\"`).
  {
    regex:
      /\\"(?:[A-Za-z0-9_-]{0,64}[_-])?(PASSWORD|PASSWD|PASS|SECRET[_-]?KEY|SECRET|TOKEN|API[_-]?KEY|PRIVATE[_-]?KEY|ACCESS[_-]?KEY|AUTH[_-]?KEY|CLIENT[_-]?SECRET|DATABASE_URL|DB_URL)\\"[ \t]*:[ \t]*\\"((?:[^"\\\r\n]|\\(?!")){6,1024})\\"/gi,
    mode: 'escaped-json-env-value',
  },
  // A word boundary would retry the entire remaining local part after every dot.
  { regex: /(?<![A-Za-z0-9._%+-])[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, mode: 'whole' },
];

// Match across invisible formatting marks, but replace the original span so
// reversible mode keeps the exact input and unrelated Unicode text unchanged.
const INVISIBLE_MARK = /[\u200b-\u200f\u202a-\u202e\u2060-\u2064\u2066-\u2069\ufeff]/;
const INVISIBLE_MARK_GLOBAL = /[\u200b-\u200f\u202a-\u202e\u2060-\u2064\u2066-\u2069\ufeff]/g;

function visibleText(input: string, stripMarks: boolean) {
  if (!stripMarks || !INVISIBLE_MARK.test(input)) return { text: input };
  const offsets = new Uint32Array(input.length);
  let length = 0;
  for (let i = 0; i < input.length; i++) {
    if (INVISIBLE_MARK.test(input[i]!)) continue;
    offsets[length++] = i;
  }
  return { text: input.replace(INVISIBLE_MARK_GLOBAL, ''), offsets };
}

class SecretScrubberState {
  readonly nonce: string = generateRedactNonceHex();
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
    const placeholder = `${PLACEHOLDER_PREFIX}${this.nonce}_${index}__`;
    this.secretToPlaceholder.set(secret, placeholder);
    this.placeholderToSecret.set(placeholder, secret);
    this.replacementCount++;
    return placeholder;
  }

  private scrubPemBlocks(input: string): string {
    if (!input.includes('-----BEGIN ') || !input.includes('-----END ')) return input;

    // Bound the label scan and index footers once. Only search forward for a
    // footer known to exist, then skip the entire matched block.
    const lastFooter = new Map<string, number>();
    for (const end of input.matchAll(/-----END ([^-\n]{0,64}PRIVATE KEY(?: BLOCK)?-----)/g)) {
      lastFooter.set(end[1]!, end.index);
    }
    const header = /-----BEGIN ([^-\n]{0,64}PRIVATE KEY(?: BLOCK)?-----)/g;
    let out = '';
    let cursor = 0;
    for (let match = header.exec(input); match; match = header.exec(input)) {
      const label = match[1]!;
      if ((lastFooter.get(label) ?? -1) < header.lastIndex) continue;
      const footer = '-----END ' + label;
      const end = input.indexOf(footer, header.lastIndex) + footer.length;
      out += input.slice(cursor, match.index) + this.register(input.slice(match.index, end));
      cursor = header.lastIndex = end;
    }
    return out + input.slice(cursor);
  }

  scrubString(input: string): string {
    if (!input) return input;
    // Neutralize any accidental collision with this session's CSPRNG nonce in raw untrusted input
    const safeInput = input.includes(`${PLACEHOLDER_PREFIX}${this.nonce}_`)
      ? input.split(`${PLACEHOLDER_PREFIX}${this.nonce}_`).join('__WSL_REDACTED_LITERAL_')
      : input;
    const current = this.scrubPemBlocks(safeInput);
    // Marks can also separate a key from an ordinary word. Check the original
    // boundaries after handling tokens that contain marks.
    const normalized = INVISIBLE_MARK.test(current) ? this.scrubCredentials(current, true) : current;
    return this.scrubCredentials(normalized, false);
  }

  private scrubCredentials(current: string, stripMarks: boolean): string {
    let view = visibleText(current, stripMarks);
    for (const rule of SECRET_RULES) {
      let out = '';
      let cursor = 0;
      for (const match of view.text.matchAll(rule.regex)) {
        let start = match.index;
        let end = match.index + match[0].length;
        if (rule.mode === 'value') {
          start += match[1]!.length;
        } else if (rule.mode === 'env-value') {
          const prefixLen = match[1]!.length;
          const keySuffix = match[2]!;
          const doubleQuotedVal = match[3];
          const singleQuotedVal = match[4];
          const unquotedVal = match[5];
          const isQuoted = doubleQuotedVal !== undefined || singleQuotedVal !== undefined;
          const quotedVal = doubleQuotedVal ?? singleQuotedVal;
          if (quotedVal !== undefined) {
            start += prefixLen + 1;
            end = start + quotedVal.length;
          } else if (unquotedVal !== undefined) {
            start += prefixLen;
            end = start + unquotedVal.length;
            while (end > start && view.text[end - 1] === ';') end--;
            if (end <= start || view.text[end] === '(') continue;
          } else {
            continue;
          }
          const candidate = view.text.slice(start, end);
          if (candidate.includes(`${PLACEHOLDER_PREFIX}${this.nonce}_`)) continue;
          const checkValue =
            !isQuoted && candidate.startsWith('[') && view.text[end] === ']'
              ? `${candidate}]`
              : !isQuoted && candidate.startsWith('${') && view.text[end] === '}'
                ? `${candidate}}`
                : !isQuoted && candidate.startsWith('{{') && view.text.slice(end, end + 2) === '}}'
                  ? `${candidate}}}`
                  : candidate;
          if (isIgnoredEnvSecretValue(checkValue, keySuffix)) continue;
        } else if (rule.mode === 'json-env-value') {
          const keySuffix = match[2]!;
          const val = match[3] ?? match[4];
          if (val === undefined) continue;
          end = match.index + match[0].length - 1;
          start = end - val.length;
          const candidate = view.text.slice(start, end);
          if (candidate.includes(`${PLACEHOLDER_PREFIX}${this.nonce}_`)) continue;
          if (isIgnoredEnvSecretValue(candidate, keySuffix)) continue;
        } else if (rule.mode === 'escaped-json-env-value') {
          const keySuffix = match[1]!;
          const val = match[2];
          if (val === undefined) continue;
          end = match.index + match[0].length - 2;
          start = end - val.length;
          const candidate = view.text.slice(start, end);
          if (candidate.includes(`${PLACEHOLDER_PREFIX}${this.nonce}_`)) continue;
          if (isIgnoredEnvSecretValue(candidate, keySuffix)) continue;
        } else if (rule.mode === 'url-trim') {
          while (end > start && '.,;)'.includes(view.text[end - 1]!)) end--;
        }
        const rawStart = view.offsets ? view.offsets[start]! : start;
        const rawEnd = view.offsets ? view.offsets[end - 1]! + 1 : end;
        const secret = current.slice(rawStart, rawEnd);
        if (this.placeholderToSecret.has(secret)) continue;
        // A later rule can span an earlier match, e.g. a key in an email's
        // local part. Store the original value so restoration stays single-pass.
        const original = unmaskPlainText(secret, this.placeholderToSecret, this.nonce);
        out += current.slice(cursor, rawStart) + this.register(original);
        cursor = rawEnd;
      }
      if (cursor > 0) {
        current = out + current.slice(cursor);
        view = visibleText(current, stripMarks);
      }
    }
    return current;
  }
}

const MEDIA_URL_SENSITIVE_QUERY_PARAM_REGEX =
  /([?&](?:api[_-]?key|key|token|secret|client_secret|access_token|password|sig|auth)=)([^\s"'\x60<>\\&#]+)/gi;

export function scrubMediaUrl(url: string, state = new SecretScrubberState()): string {
  if (!url || isBase64DataUri(url)) return url;
  // First run standard credential scrubbing (catches `https://user:pass@host`, API keys, etc.).
  let current = state.scrubString(url);
  // Also scrub sensitive media URL query parameters (`key`, `secret`, `sig`, `auth`, `api_key`, `token`, `access_token`).
  current = current.replace(
    MEDIA_URL_SENSITIVE_QUERY_PARAM_REGEX,
    (full, prefix: string, value: string) => {
      if (state.placeholderToSecret.has(value) || value.includes(`${PLACEHOLDER_PREFIX}${state.nonce}_`)) {
        return full;
      }
      return `${prefix}${state.register(value)}`;
    },
  );
  return current;
}

function scrubContentParts(
  parts: readonly NormalizedContentPart[],
  state: SecretScrubberState,
): readonly NormalizedContentPart[] {
  return parts.map((part) => {
    if (part.type === 'text') {
      const nextText = scrubSerializedJsonOrString(part.text, state, true);
      return nextText === part.text ? part : { ...part, text: nextText };
    }
    if (part.type === 'image_url') {
      const nextUrl = scrubMediaUrl(part.image_url.url, state);
      return nextUrl === part.image_url.url
        ? part
        : { ...part, image_url: { ...part.image_url, url: nextUrl } };
    }
    if (part.type === 'video_url') {
      const nextUrl = scrubMediaUrl(part.video_url.url, state);
      return nextUrl === part.video_url.url
        ? part
        : { ...part, video_url: { ...part.video_url, url: nextUrl } };
    }
    return part;
  });
}

const BASE64_DATA_URI_REGEX =
  /^data:[a-z0-9.+-]+\/[a-z0-9.+-]+(?:;[a-z0-9.+-]+=[^;,]+)*;base64,[A-Za-z0-9+/=\s]+$/i;
const RAW_BASE64_MEDIA_KEYS = new Set(['data', 'b64_json', 'image', 'audio']);
const CONDITIONAL_MEDIA_SKIP_KEYS = new Set([
  'data',
  'b64_json',
  'image',
  'audio',
  'image_url',
  'url',
]);

function isBase64DataUri(value: string): boolean {
  const trimmed = value.trim();
  if (!trimmed.toLowerCase().startsWith('data:')) return false;
  return BASE64_DATA_URI_REGEX.test(trimmed);
}

function isRawBase64MediaBlob(value: string): boolean {
  const trimmed = value.trim();
  if (trimmed.length < 24) return false;
  // Standard base64 only (`A-Za-z0-9+/` + optional `=` padding) — rejects URLs (`:`),
  // emails (`@`), JWTs (`.`), PEMs (`-`/`\n`), Bearer tokens (` `), and API keys with `-`/`_`.
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(trimmed)) return false;
  // Never treat standalone fixed-format alphanumeric AWS / Google API keys as base64 media!
  if (/^(?:AKIA|ASIA)[0-9A-Z]{16}$/.test(trimmed)) return false;
  if (/^AIza[A-Za-z0-9]{30,45}$/.test(trimmed)) return false;
  return true;
}

function scrubJsonStringLeaf(
  value: string,
  parentKey: string | undefined,
  state: SecretScrubberState,
): string {
  if (isBase64DataUri(value)) return value;
  if (parentKey && /^(image|image_url|url|file_?uri)$/i.test(parentKey) && /^https:\/\//i.test(value)) {
    return scrubMediaUrl(value, state);
  }
  const scrubbed = state.scrubString(value);
  if (parentKey && scrubbed === value) {
    if (/^(?:proxy-)?authorization$/i.test(parentKey)) {
      const basicMatch = /^(Basic[ \t]+)([A-Za-z0-9+/=_-]{8,})$/i.exec(value);
      if (basicMatch) {
        return `${basicMatch[1]!}${state.register(basicMatch[2]!)}`;
      }
    }
    const keyMatch = SENSITIVE_ENV_KEY_REGEX.exec(parentKey);
    if (keyMatch && !isIgnoredEnvSecretValue(value, keyMatch[1]!)) {
      return state.register(value);
    }
  }
  return scrubbed;
}

function scrubAllJsonStringLeaves(
  value: unknown,
  state: SecretScrubberState,
  parentKey?: string,
): unknown {
  if (typeof value === 'string') {
    return scrubJsonStringLeaf(value, parentKey, state);
  }
  if (Array.isArray(value)) {
    return value.map((item) => scrubAllJsonStringLeaves(item, state));
  }
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [k, scrubAllJsonStringLeaves(v, state, k)]),
    );
  }
  return value;
}

// Transform string values in-place so JSON numbers and whitespace never round-trip through JS.
function mapJsonStrings(
  raw: string,
  transform: (value: string, key?: string) => string,
): string {
  JSON.parse(raw);
  let pendingKey: string | undefined;
  return raw.replace(
    /"(?:[^"\\]|\\.)*"(\s*:)?|[{}[\],]/g,
    (token, colon: string | undefined) => {
      if (
        token === '{' ||
        token === '[' ||
        token === '}' ||
        token === ']' ||
        token === ','
      ) {
        pendingKey = undefined;
        return token;
      }
      if (colon) {
        pendingKey = JSON.parse(token.slice(0, token.length - colon.length)) as string;
        return token;
      }
      const value = JSON.parse(token) as string;
      const key = pendingKey;
      pendingKey = undefined;
      const mapped = transform(value, key);
      return mapped === value ? token : JSON.stringify(mapped);
    },
  );
}

function scrubSerializedJsonOrString(
  raw: string,
  state: SecretScrubberState,
  requireObjectOrArray: boolean,
): string {
  if (!raw) return raw;
  const trimmed = raw.trimStart();
  if (!requireObjectOrArray || trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      return mapJsonStrings(raw, (value, key) => scrubJsonStringLeaf(value, key, state));
    } catch {
      // Fall back to direct string scrubbing when invalid JSON
    }
  }
  return state.scrubString(raw);
}

function scrubMessage(msg: NormalizedMessage, state: SecretScrubberState): NormalizedMessage {
  let content = msg.content;
  if (typeof msg.content === 'string') {
    content = scrubSerializedJsonOrString(msg.content, state, true);
  } else if (Array.isArray(msg.content)) {
    content = scrubContentParts(msg.content, state);
  }

  const toolCalls = msg.tool_calls
    ? msg.tool_calls.map((tc) => ({
        ...tc,
        function: {
          ...tc.function,
          arguments: scrubSerializedJsonOrString(tc.function.arguments, state, false),
        },
      }))
    : undefined;

  const reasoningContent =
    typeof msg.reasoning_content === 'string'
      ? state.scrubString(msg.reasoning_content)
      : undefined;

  return {
    ...msg,
    ...(msg.name ? { name: state.scrubString(msg.name) } : {}),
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
  // These optional identifiers can carry arbitrary PII. Kado derives an opaque fallback.
  const { user: _user, safety_identifier: _safety, prompt_cache_key: _cache, ...metadata } = request;
  const scrubbedMessages = request.messages.map((msg) => scrubMessage(msg, state));
  const scrubbedTools = request.tools
    ? (request.tools.map((tool): NormalizedToolDefinition => {
        if (!isNormalizedFunctionTool(tool)) {
          return {
            ...tool,
            ...(typeof tool.description === 'string'
              ? { description: state.scrubString(tool.description) }
              : {}),
            ...(tool.parameters !== undefined
              ? {
                  parameters: scrubAllJsonStringLeaves(tool.parameters, state) as Record<
                    string,
                    unknown
                  >,
                }
              : {}),
          };
        }
        return {
          ...tool,
          function: {
            ...tool.function,
            ...(typeof tool.function.description === 'string'
              ? { description: state.scrubString(tool.function.description) }
              : {}),
            ...(tool.function.parameters !== undefined
              ? {
                  parameters: scrubAllJsonStringLeaves(tool.function.parameters, state) as Record<
                    string,
                    unknown
                  >,
                }
              : {}),
          },
        };
      }) as readonly NormalizedToolDefinition[])
    : undefined;
  const scrubbedResponseFormat =
    request.response_format !== undefined
      ? (scrubAllJsonStringLeaves(request.response_format, state) as Record<string, unknown>)
      : undefined;

  return {
    request: {
      ...metadata,
      redactActive: true,
      messages: scrubbedMessages,
      ...(request.stop !== undefined ? {
        stop: typeof request.stop === 'string'
          ? state.scrubString(request.stop)
          : request.stop.map((stop) => state.scrubString(stop)),
      } : {}),
      ...(scrubbedTools !== undefined ? { tools: scrubbedTools } : {}),
      ...(scrubbedResponseFormat !== undefined ? { response_format: scrubbedResponseFormat } : {}),
    },
    session: {
      active: true,
      mode,
      nonce: state.nonce,
      secretToPlaceholder: state.secretToPlaceholder,
      placeholderToSecret: state.placeholderToSecret,
      redactedCount: state.secretToPlaceholder.size,
      replacementCount: state.replacementCount,
    },
  };
}

/**
 * Keep a prompt and its optional media URL in the same redaction session.
 */
export function redactTextInMemory(
  text: string,
  mode: RedactMode = 'reversible',
  mediaUrl?: string,
): {
  readonly redactedText: string;
  readonly redactedMediaUrl?: string;
  readonly session: RedactionSession;
} {
  const state = new SecretScrubberState();
  const redactedText = scrubSerializedJsonOrString(text, state, true);
  return {
    redactedText,
    ...(mediaUrl !== undefined ? { redactedMediaUrl: scrubMediaUrl(mediaUrl, state) } : {}),
    session: {
      active: true,
      mode,
      nonce: state.nonce,
      secretToPlaceholder: state.secretToPlaceholder,
      placeholderToSecret: state.placeholderToSecret,
      redactedCount: state.secretToPlaceholder.size,
      replacementCount: state.replacementCount,
    },
  };
}

/**
 * Replaces `__WSL_SECRET_<nonce>_<N>__` placeholders in a plain string back to original secrets,
 * strictly scoped to `expectedNonce` (or the session nonce inferred from `placeholderToSecret`).
 */
function unmaskPlainText(
  text: string,
  placeholderToSecret: ReadonlyMap<string, string>,
  expectedNonce?: string,
): string {
  if (!text || placeholderToSecret.size === 0 || !text.includes(PLACEHOLDER_PREFIX)) {
    return text;
  }
  const nonce =
    expectedNonce && expectedNonce.length === NONCE_HEX_LEN
      ? expectedNonce
      : inferNonceFromPlaceholderMap(placeholderToSecret);
  const re = nonce ? buildScopedPlaceholderRegex(nonce) : ANY_NONCE_OR_LEGACY_PLACEHOLDER_REGEX;
  return text.replace(re, (match) => placeholderToSecret.get(match) ?? match);
}

function unmaskJsonValueRecursive(
  value: unknown,
  placeholderToSecret: ReadonlyMap<string, string>,
  expectedNonce?: string,
): unknown {
  if (typeof value === 'string') {
    return unmaskPlainText(value, placeholderToSecret, expectedNonce);
  }
  if (Array.isArray(value)) {
    return value.map((item) => unmaskJsonValueRecursive(item, placeholderToSecret, expectedNonce));
  }
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [k, unmaskJsonValueRecursive(v, placeholderToSecret, expectedNonce)]),
    );
  }
  return value;
}

function shouldSkipJsonField(
  key: string,
  value: unknown,
  skipKeys: ReadonlySet<string>,
): boolean {
  if (!skipKeys.has(key)) {
    return false;
  }
  // Media-named keys (`data`, `b64_json`, `image`, `audio`, `image_url`, `url`) are ONLY skipped
  // when the value is genuinely a base64 data URI or (for non-URL media keys) a raw base64 media blob!
  // NEVER skip nested objects/arrays under `data` or `postgres://` / `https://` URIs under `url`.
  if (CONDITIONAL_MEDIA_SKIP_KEYS.has(key)) {
    if (typeof value !== 'string') {
      return false;
    }
    if (isBase64DataUri(value)) {
      return true;
    }
    if (RAW_BASE64_MEDIA_KEYS.has(key) && isRawBase64MediaBlob(value)) {
      return true;
    }
    return false;
  }
  // Non-media metadata keys (e.g., `model`) are only skipped when primitive strings
  return typeof value === 'string';
}

function scrubJsonValueRecursive(
  value: unknown,
  state: SecretScrubberState,
  skipKeys: ReadonlySet<string>,
  parentKey?: string,
): unknown {
  if (typeof value === 'string') {
    return scrubJsonStringLeaf(value, parentKey, state);
  }
  if (Array.isArray(value)) {
    return value.map((item) => scrubJsonValueRecursive(item, state, skipKeys));
  }
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [
        k,
        shouldSkipJsonField(k, v, skipKeys) ? v : scrubJsonValueRecursive(v, state, skipKeys, k),
      ]),
    );
  }
  return value;
}

/**
 * Recursively redacts secrets & PII across arbitrary JSON payloads (used by
 * `/v1/decisions`, `/v1/embeddings`, `/v1/rerank`, and `/v1/ocr`).
 */
export function redactUnknownJsonValue<T>(
  value: T,
  mode: RedactMode = 'reversible',
  skipKeys: readonly string[] = ['model', 'image_url', 'url', 'data', 'b64_json', 'image', 'audio'],
): {
  readonly value: T;
  readonly session: RedactionSession;
} {
  const state = new SecretScrubberState();
  const scrubbed = scrubJsonValueRecursive(value, state, new Set(skipKeys)) as T;
  return {
    value: scrubbed,
    session: {
      active: true,
      mode,
      nonce: state.nonce,
      secretToPlaceholder: state.secretToPlaceholder,
      placeholderToSecret: state.placeholderToSecret,
      redactedCount: state.secretToPlaceholder.size,
      replacementCount: state.replacementCount,
    },
  };
}

/**
 * Restores `__WSL_SECRET_<nonce>_<N>__` placeholders recursively inside a JSON response value
 * when the redaction session is reversible.
 */
export function unmaskUnknownJsonValue<T>(
  value: T,
  session: RedactionSession | null,
): T {
  if (!session || !session.active || session.mode !== 'reversible' || session.redactedCount === 0) {
    return value;
  }
  return unmaskJsonValueRecursive(value, session.placeholderToSecret, session.nonce) as T;
}

function unmaskToolArgumentsString(
  rawArgs: string,
  placeholderToSecret: ReadonlyMap<string, string>,
  expectedNonce?: string,
): string {
  if (!rawArgs || placeholderToSecret.size === 0 || !rawArgs.includes(PLACEHOLDER_PREFIX)) {
    return rawArgs;
  }
  try {
    return mapJsonStrings(rawArgs, (value) => unmaskPlainText(value, placeholderToSecret, expectedNonce));
  } catch {
    return unmaskPlainText(rawArgs, placeholderToSecret, expectedNonce);
  }
}

/** Restore standalone JSON by value so multiline secrets remain properly escaped. */
export function unmaskText(
  rawContent: string,
  placeholderToSecret: ReadonlyMap<string, string>,
  expectedNonce?: string,
): string {
  if (!rawContent || placeholderToSecret.size === 0 || !rawContent.includes(PLACEHOLDER_PREFIX)) {
    return rawContent;
  }
  const trimmed = rawContent.trimStart();
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    try {
      return mapJsonStrings(rawContent, (value) => unmaskPlainText(value, placeholderToSecret, expectedNonce));
    } catch {
      // Fall back to plain text unmasking when content is not standalone JSON
    }
  }
  return unmaskPlainText(rawContent, placeholderToSecret, expectedNonce);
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
  const nonce = session.nonce;
  return {
    ...completion,
    choices: completion.choices.map((choice) => {
      const msg = choice.message;
      const nextContent =
        typeof msg.content === 'string'
          ? unmaskText(msg.content, map, nonce)
          : msg.content;
      const nextReasoningContent =
        typeof msg.reasoning_content === 'string'
          ? unmaskText(msg.reasoning_content, map, nonce)
          : msg.reasoning_content;
      const nextReasoning =
        typeof msg.reasoning === 'string' ? unmaskText(msg.reasoning, map, nonce) : msg.reasoning;
      const nextToolCalls = msg.tool_calls
        ? msg.tool_calls.map((tc) => ({
            ...tc,
            function: {
              ...tc.function,
              arguments: unmaskToolArgumentsString(tc.function.arguments, map, nonce),
            },
          }))
        : undefined;
      const nextFunctionCall =
        msg.function_call && typeof msg.function_call.arguments === 'string'
          ? {
              ...msg.function_call,
              arguments: unmaskToolArgumentsString(msg.function_call.arguments, map, nonce),
            }
          : msg.function_call;

      return {
        ...choice,
        message: {
          ...msg,
          content: nextContent,
          ...(nextReasoningContent !== undefined ? { reasoning_content: nextReasoningContent } : {}),
          ...(nextReasoning !== undefined ? { reasoning: nextReasoning } : {}),
          ...(msg.reasoning_details !== undefined
            ? { reasoning_details: unmaskJsonValueRecursive(msg.reasoning_details, map, nonce) }
            : {}),
          ...(nextToolCalls ? { tool_calls: nextToolCalls } : {}),
          ...(nextFunctionCall !== undefined ? { function_call: nextFunctionCall } : {}),
        },
      };
    }),
  };
}

/**
 * Computes how many trailing characters of `text` could be the start of an incomplete
 * `__WSL_SECRET_<nonce>_<digits>__` placeholder split across chunk boundaries.
 */
export function findPartialPlaceholderTailLength(text: string, expectedNonce?: string): number {
  if (!text) return 0;
  const startMin = Math.max(0, text.length - MAX_PARTIAL_TAIL_LEN);
  if (expectedNonce && expectedNonce.length === NONCE_HEX_LEN) {
    const scopedPrefix = `${PLACEHOLDER_PREFIX}${expectedNonce}_`;
    for (let i = startMin; i < text.length; i++) {
      const tail = text.slice(i);
      if (tail.length <= scopedPrefix.length) {
        if (scopedPrefix.startsWith(tail)) {
          return tail.length;
        }
      } else if (tail.startsWith(scopedPrefix)) {
        const afterPrefix = tail.slice(scopedPrefix.length);
        if (/^\d*_?$/.test(afterPrefix)) {
          return tail.length;
        }
      }
    }
    return 0;
  }

  for (let i = startMin; i < text.length; i++) {
    const tail = text.slice(i);
    if (tail.length < PLACEHOLDER_PREFIX.length) {
      if (PLACEHOLDER_PREFIX.startsWith(tail)) {
        return tail.length;
      }
    } else if (GENERIC_PARTIAL_PLACEHOLDER_REGEX.test(tail)) {
      return tail.length;
    }
  }
  return 0;
}

/**
 * Incremental streaming lookahead buffer that holds back partial `__WSL_SECRET_<nonce>_` prefixes
 * across arbitrary chunk boundaries and un-masks complete placeholders in-flight.
 */
export class StreamingSecretUnmasker {
  private pending = '';
  private readonly placeholderToSecret: ReadonlyMap<string, string>;
  private jsonEscapeReplacement: boolean | undefined;
  private readonly expectedNonce: string | undefined;
  private readonly fullPlaceholderRegex: RegExp;

  constructor(
    placeholderToSecret: ReadonlyMap<string, string>,
    options: { readonly jsonEscapeReplacement?: boolean; readonly expectedNonce?: string } = {},
  ) {
    this.placeholderToSecret = placeholderToSecret;
    this.jsonEscapeReplacement = options.jsonEscapeReplacement;
    this.expectedNonce =
      options.expectedNonce && options.expectedNonce.length === NONCE_HEX_LEN
        ? options.expectedNonce
        : inferNonceFromPlaceholderMap(placeholderToSecret);
    this.fullPlaceholderRegex = this.expectedNonce
      ? buildScopedPlaceholderRegex(this.expectedNonce)
      : ANY_NONCE_OR_LEGACY_PLACEHOLDER_REGEX;
  }

  private replaceComplete(text: string): string {
    if (!text.includes(PLACEHOLDER_PREFIX)) return text;
    return text.replace(this.fullPlaceholderRegex, (match) => {
      const secret = this.placeholderToSecret.get(match);
      if (secret === undefined) return match;
      return this.jsonEscapeReplacement ? JSON.stringify(secret).slice(1, -1) : secret;
    });
  }

  push(chunk: string): string {
    if (!chunk) return '';
    if (this.jsonEscapeReplacement === undefined) {
      const first = chunk.trimStart()[0];
      if (first) this.jsonEscapeReplacement = first === '{' || first === '[';
    }
    const combined = this.replaceComplete(this.pending + chunk);
    const holdLen = findPartialPlaceholderTailLength(combined, this.expectedNonce);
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
  const unmasker = new StreamingSecretUnmasker(session.placeholderToSecret, {
    expectedNonce: session.nonce,
  });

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
  const sessionNonce = session.nonce;
  const decoder = new TextDecoder();
  const encoder = new TextEncoder();

  interface ChoiceUnmaskState {
    readonly content: StreamingSecretUnmasker;
    readonly reasoningContent: StreamingSecretUnmasker;
    readonly reasoning: StreamingSecretUnmasker;
    readonly legacyFnArgs: StreamingSecretUnmasker;
    readonly toolArgs: Map<number, StreamingSecretUnmasker>;
  }

  const choiceStates = new Map<number, ChoiceUnmaskState>();

  function getChoiceState(choiceIdx: number): ChoiceUnmaskState {
    let state = choiceStates.get(choiceIdx);
    if (!state) {
      state = {
        content: new StreamingSecretUnmasker(map, { expectedNonce: sessionNonce }),
        reasoningContent: new StreamingSecretUnmasker(map, { expectedNonce: sessionNonce }),
        reasoning: new StreamingSecretUnmasker(map, { expectedNonce: sessionNonce }),
        legacyFnArgs: new StreamingSecretUnmasker(map, {
          jsonEscapeReplacement: true,
          expectedNonce: sessionNonce,
        }),
        toolArgs: new Map<number, StreamingSecretUnmasker>(),
      };
      choiceStates.set(choiceIdx, state);
    }
    return state;
  }

  const frameSplitter = new IncrementalSseFrameSplitter('normalize');
  let lastMeta: { id: string; created: number; model: string } = {
    id: 'chatcmpl_unmask',
    created: Math.floor(Date.now() / 1000),
    model: 'unknown',
  };

  function getToolArgUnmasker(
    state: ChoiceUnmaskState,
    index: number,
  ): StreamingSecretUnmasker {
    let u = state.toolArgs.get(index);
    if (!u) {
      u = new StreamingSecretUnmasker(map, {
        jsonEscapeReplacement: true,
        expectedNonce: sessionNonce,
      });
      state.toolArgs.set(index, u);
    }
    return u;
  }

  function flushPendingDeltas(controller: TransformStreamDefaultController<Uint8Array>): void {
    const flushedChoices: Array<Record<string, unknown>> = [];
    for (const [choiceIdx, state] of choiceStates.entries()) {
      const delta: Record<string, unknown> = {};
      const c = state.content.flush();
      if (c) delta.content = c;
      const rc = state.reasoningContent.flush();
      if (rc) delta.reasoning_content = rc;
      const r = state.reasoning.flush();
      if (r) delta.reasoning = r;
      const lfa = state.legacyFnArgs.flush();
      if (lfa) delta.function_call = { arguments: lfa };

      const flushedTools: Array<Record<string, unknown>> = [];
      for (const [idx, u] of state.toolArgs.entries()) {
        const args = u.flush();
        if (args) {
          flushedTools.push({ index: idx, function: { arguments: args } });
        }
      }
      if (flushedTools.length > 0) {
        delta.tool_calls = flushedTools;
      }

      if (Object.keys(delta).length > 0) {
        flushedChoices.push({ index: choiceIdx, delta, finish_reason: null });
      }
    }

    if (flushedChoices.length > 0) {
      const syntheticChunk = {
        id: lastMeta.id,
        object: 'chat.completion.chunk',
        created: lastMeta.created,
        model: lastMeta.model,
        choices: flushedChoices,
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

      let anyActiveOutput = Boolean(parsed.usage);
      const nextChoices = choices.map((choice, arrIdx) => {
        const choiceIdx = typeof choice.index === 'number' ? choice.index : arrIdx;
        const state = getChoiceState(choiceIdx);
        const finishReason = choice.finish_reason;
        const originalDelta =
          choice.delta && typeof choice.delta === 'object'
            ? (choice.delta as Record<string, unknown>)
            : null;
        const delta = originalDelta ? { ...originalDelta } : null;

        if (delta) {
          if (typeof delta.content === 'string') {
            delta.content = state.content.push(delta.content);
          }
          if (typeof delta.reasoning_content === 'string') {
            delta.reasoning_content = state.reasoningContent.push(delta.reasoning_content);
          }
          if (delta.reasoning_details !== undefined) {
            delta.reasoning_details = unmaskJsonValueRecursive(delta.reasoning_details, map, sessionNonce);
          }
          if (typeof delta.reasoning === 'string') {
            delta.reasoning = state.reasoning.push(delta.reasoning);
          }
          if (delta.function_call && typeof delta.function_call === 'object') {
            const fc = { ...(delta.function_call as Record<string, unknown>) };
            if (typeof fc.arguments === 'string') {
              fc.arguments = state.legacyFnArgs.push(fc.arguments);
            }
            delta.function_call = fc;
          }
          if (Array.isArray(delta.tool_calls)) {
            delta.tool_calls = (delta.tool_calls as Array<Record<string, unknown>>).map((tc) => {
              const idx = typeof tc.index === 'number' ? tc.index : 0;
              const fn =
                tc.function && typeof tc.function === 'object'
                  ? { ...(tc.function as Record<string, unknown>) }
                  : null;
              if (fn && typeof fn.arguments === 'string') {
                fn.arguments = getToolArgUnmasker(state, idx).push(fn.arguments);
              }
              return fn ? { ...tc, function: fn } : tc;
            });
          }
        }

        if (finishReason !== null && finishReason !== undefined) {
          anyActiveOutput = true;
          const flushedContent = state.content.flush();
          const flushedReasoningContent = state.reasoningContent.flush();
          const flushedReasoning = state.reasoning.flush();
          const flushedLegacyFnArgs = state.legacyFnArgs.flush();
          const flushedToolMap = new Map<number, string>();
          for (const [idx, u] of state.toolArgs.entries()) {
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
          if (flushedLegacyFnArgs) {
            const existingFc =
              effectiveDelta.function_call && typeof effectiveDelta.function_call === 'object'
                ? { ...(effectiveDelta.function_call as Record<string, unknown>) }
                : {};
            existingFc.arguments = `${typeof existingFc.arguments === 'string' ? existingFc.arguments : ''}${flushedLegacyFnArgs}`;
            effectiveDelta.function_call = existingFc;
          }
          if (flushedToolMap.size > 0) {
            const existingTools = Array.isArray(effectiveDelta.tool_calls)
              ? [...(effectiveDelta.tool_calls as Array<Record<string, unknown>>)]
              : [];
            for (const [idx, extraArgs] of flushedToolMap.entries()) {
              const matchIdx = existingTools.findIndex(
                (tc) => (typeof tc.index === 'number' ? tc.index : 0) === idx,
              );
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

          return Object.keys(effectiveDelta).length > 0
            ? { ...choice, delta: effectiveDelta }
            : choice;
        }

        // Suppress only text the unmasker actually buffered. Refusals, logprobs
        // and any future metadata must pass through even while text is held.
        const fields = delta ? Object.keys(delta) : [];
        const isEmptyHeldDelta =
          delta && originalDelta && fields.length > 0 &&
          fields.every((key) => delta[key] === '' && originalDelta[key] !== '') &&
          Object.keys(choice).every((key) => key === 'index' || key === 'delta' || key === 'finish_reason');
        if (!isEmptyHeldDelta) {
          anyActiveOutput = true;
        }
        return delta ? { ...choice, delta } : choice;
      });

      if (anyActiveOutput) {
        outLines.push(`data: ${JSON.stringify({ ...parsed, choices: nextChoices })}`);
      }
    }

    if (outLines.length > 0) {
      controller.enqueue(encoder.encode(`${outLines.join('\n')}\n\n`));
    }
  }

  const transform = new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      const frames = frameSplitter.push(decoder.decode(chunk, { stream: true }));
      for (const { frame } of frames) {
        if (frame.trim().length > 0) {
          processFrame(frame, controller);
        }
      }
    },
    flush(controller) {
      const remaining = frameSplitter.flush() + decoder.decode();
      if (remaining.trim().length > 0) {
        processFrame(remaining, controller);
      }
      flushPendingDeltas(controller);
    },
  });

  return source.pipeThrough(transform);
}
