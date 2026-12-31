// SPDX-License-Identifier: AGPL-3.0-only
import {
  base64ToBytes,
  bytesToBase64,
  bytesToBase64Url,
  utf8ToBytes,
} from '@wireseal/shared';

export const WIRESEAL_SIGNATURE_AGENT_URL =
  'https://wireseal.dev/.well-known/http-message-signatures-directory';

export const DEFAULT_RFC9421_LABEL = 'sig1';
export const DEFAULT_RFC9421_TAG = 'web-bot-auth';
export const DEFAULT_RFC9421_TTL_SECONDS = 300;

const ED25519_ALGORITHM = { name: 'Ed25519' } as const;

export interface SignRfc9421RequestOptions {
  readonly url: string | URL;
  readonly method?: string;
  readonly privateKey: CryptoKey;
  readonly keyId: string;
  readonly signatureAgent?: string;
  readonly label?: string;
  readonly tag?: string;
  readonly created?: number;
  readonly expires?: number;
  readonly ttlSeconds?: number;
  readonly nonce?: string;
  readonly includeMethodAndPath?: boolean;
}

export interface Rfc9421SignedHeaders {
  readonly 'Signature-Agent': string;
  readonly 'Signature-Input': string;
  readonly Signature: string;
  readonly [key: string]: string | undefined;
}

export interface VerifyRfc9421RequestOptions {
  readonly url: string | URL;
  readonly method?: string;
  readonly headers: Headers | Record<string, string | undefined>;
  readonly publicKey: CryptoKey;
  readonly expectedKeyId?: string;
  readonly expectedSignatureAgent?: string;
  readonly nowSeconds?: number;
  readonly clockSkewSeconds?: number;
}

export interface VerifyRfc9421Result {
  readonly valid: boolean;
  readonly reason?: string;
  readonly label?: string;
  readonly keyId?: string;
  readonly signatureAgent?: string;
  readonly created?: number;
  readonly expires?: number;
  readonly coveredComponents?: readonly string[];
}

const SF_KEY = /^[a-z*][a-z0-9._*-]*$/;
const SF_INTEGER = /^-?\d{1,15}$/;

function escapeSfString(value: string): string {
  if (/[^\x20-\x7e]/.test(value)) {
    throw new Error('RFC 9421 string parameters require printable ASCII.');
  }
  return `"${value.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

function unescapeSfString(raw: string): string | null {
  const trimmed = raw.trim();
  if (!/^"(?:[\x20-\x21\x23-\x5b\x5d-\x7e]|\\["\\])*"$/.test(trimmed)) {
    return null;
  }
  return trimmed.slice(1, -1).replace(/\\(["\\])/g, '$1');
}

// Preserve parameter order and quoted strings when parsing the single-signature profile.
function readParameters(raw: string): Map<string, string> | null {
  const params = new Map<string, string>();
  const parameter = /; *([a-z*][a-z0-9._*-]*)(?:=("(?:[^"\\]|\\["\\])*"|[^;"]+))?(?=;|$)/y;
  while (parameter.lastIndex < raw.length) {
    const match = parameter.exec(raw);
    if (!match || params.has(match[1]!)) return null;
    params.set(match[1]!, match[2] ?? '?1');
  }
  return params;
}

function signatureParams(components: readonly string[], params: string[]): string {
  return '(' + components.map(escapeSfString).join(' ') + ');' + params.join(';');
}

function normalizeAuthority(url: URL): string {
  const host = url.hostname.toLowerCase();
  const isDefaultPort =
    !url.port ||
    (url.protocol === 'https:' && url.port === '443') ||
    (url.protocol === 'http:' && url.port === '80');
  return isDefaultPort ? host : `${host}:${url.port}`;
}

function generateNonceBase64Url(byteLength = 16): string {
  const bytes = new Uint8Array(new ArrayBuffer(byteLength));
  crypto.getRandomValues(bytes);
  return bytesToBase64Url(bytes);
}

function getHeaderCaseInsensitive(
  headers: Headers | Record<string, string | undefined>,
  name: string,
): string | null {
  if (headers instanceof Headers) {
    return headers.get(name);
  }
  const target = name.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === target && typeof v === 'string') {
      return v;
    }
  }
  return null;
}

function resolveCoveredComponentValue(
  component: string,
  url: URL,
  method: string,
  headers: Headers | Record<string, string | undefined>,
): string | null {
  switch (component) {
    case '@authority':
      return normalizeAuthority(url);
    case '@method':
      return method;
    case '@path':
      return url.pathname || '/';
    case '@target-uri':
      return url.toString();
    case '@scheme':
      return url.protocol.replace(/:$/, '').toLowerCase();
    case '@query':
      return url.search || '?';
    default: {
      if (component.startsWith('@')) return null;
      const val = getHeaderCaseInsensitive(headers, component);
      return val !== null ? val.trim() : null;
    }
  }
}

/**
 * Builds the exact RFC 9421 Section 2.5 signature base string over the covered components
 * and serialized `@signature-params` value (no trailing newline).
 */
export function buildRfc9421SignatureBase(options: {
  readonly coveredComponents: readonly string[];
  readonly signatureParamsValue: string;
  readonly url: URL;
  readonly method: string;
  readonly headers: Headers | Record<string, string | undefined>;
}): string {
  const lines: string[] = [];
  for (const component of options.coveredComponents) {
    const value = resolveCoveredComponentValue(
      component,
      options.url,
      options.method,
      options.headers,
    );
    if (value === null) {
      throw new Error(`Missing RFC 9421 covered component: "${component}"`);
    }
    lines.push(`${escapeSfString(component)}: ${value}`);
  }
  lines.push(`"@signature-params": ${options.signatureParamsValue}`);
  return lines.join('\n');
}

/**
 * Generates RFC 9421 + Web Bot Auth Ed25519 HTTP Message Signature headers
 * (`Signature-Agent`, `Signature-Input`, `Signature`) matching Wireseal's
 * `https://wireseal.dev/.well-known/http-message-signatures-directory`.
 */
export async function signRfc9421Request(
  options: SignRfc9421RequestOptions,
): Promise<Rfc9421SignedHeaders> {
  const url = options.url instanceof URL ? options.url : new URL(options.url);
  const method = options.method ?? 'POST';
  const label = options.label?.trim() || DEFAULT_RFC9421_LABEL;
  if (!SF_KEY.test(label)) throw new Error('Invalid RFC 9421 signature label.');
  const tag = options.tag?.trim() || DEFAULT_RFC9421_TAG;
  const keyId = options.keyId.trim();
  if (!keyId) {
    throw new Error('keyId is required for RFC 9421 signing.');
  }

  const signatureAgentUrl = options.signatureAgent?.trim() || WIRESEAL_SIGNATURE_AGENT_URL;
  const signatureAgentHeader = escapeSfString(signatureAgentUrl);

  const created =
    options.created !== undefined
      ? Math.floor(options.created)
      : Math.floor(Date.now() / 1000);
  const ttl = Math.max(1, Math.floor(options.ttlSeconds ?? DEFAULT_RFC9421_TTL_SECONDS));
  const expires = options.expires !== undefined ? Math.floor(options.expires) : created + ttl;
  if (!SF_INTEGER.test(String(created)) || !SF_INTEGER.test(String(expires)) || expires <= created) {
    throw new Error('Invalid RFC 9421 timestamps.');
  }
  const nonce = options.nonce ?? generateNonceBase64Url(16);

  const coveredComponents: readonly string[] = options.includeMethodAndPath
    ? ['@authority', '@method', '@path', 'signature-agent']
    : ['@authority', 'signature-agent'];

  const params: string[] = [
    `created=${created}`,
    `expires=${expires}`,
    `keyid=${escapeSfString(keyId)}`,
    'alg="ed25519"',
    ...(nonce ? [`nonce=${escapeSfString(nonce)}`] : []),
    `tag=${escapeSfString(tag)}`,
  ];
  const signatureParamsValue = signatureParams(coveredComponents, params);

  const signatureBase = buildRfc9421SignatureBase({
    coveredComponents,
    signatureParamsValue,
    url,
    method,
    headers: { 'signature-agent': signatureAgentHeader },
  });

  const sigBuffer = await crypto.subtle.sign(
    ED25519_ALGORITHM,
    options.privateKey,
    utf8ToBytes(signatureBase),
  );
  const sigBase64 = bytesToBase64(new Uint8Array(sigBuffer));

  return {
    'Signature-Agent': signatureAgentHeader,
    'Signature-Input': `${label}=${signatureParamsValue}`,
    Signature: `${label}=:${sigBase64}:`,
  };
}

/**
 * Verifies RFC 9421 + Web Bot Auth Ed25519 HTTP Message Signature headers against a public key.
 * @internal Verifier for request-signing interoperability fixtures.
 */
export async function verifyRfc9421RequestSignature(
  options: VerifyRfc9421RequestOptions,
): Promise<VerifyRfc9421Result> {
  try {
    const url = options.url instanceof URL ? options.url : new URL(options.url);
    const method = options.method ?? 'POST';
    const sigInputRaw = getHeaderCaseInsensitive(options.headers, 'signature-input')?.trim();
    const sigRaw = getHeaderCaseInsensitive(options.headers, 'signature')?.trim();
    const sigAgentRaw = getHeaderCaseInsensitive(options.headers, 'signature-agent')?.trim();

    if (!sigInputRaw || !sigRaw || !sigAgentRaw) {
      return { valid: false, reason: 'missing_signature_headers' };
    }

    const parsedAgent = unescapeSfString(sigAgentRaw);
    if (!parsedAgent) {
      return { valid: false, reason: 'invalid_signature_agent' };
    }
    if (options.expectedSignatureAgent && parsedAgent !== options.expectedSignatureAgent) {
      return { valid: false, reason: 'signature_agent_mismatch', signatureAgent: parsedAgent };
    }

    const inputMatch = /^([^=]+)=\(([^)]*)\)(;.*)?$/.exec(sigInputRaw);
    if (!inputMatch || !SF_KEY.test(inputMatch[1]!)) {
      return { valid: false, reason: 'invalid_signature_input' };
    }
    const label = inputMatch[1]!;
    const componentListRaw = inputMatch[2]!.trim();
    const paramsRaw = inputMatch[3] ?? '';

    const coveredComponents: string[] = [];
    for (const token of componentListRaw.split(/\s+/).filter(Boolean)) {
      const comp = unescapeSfString(token);
      if (!comp) return { valid: false, reason: 'invalid_covered_component' };
      coveredComponents.push(comp);
    }
    if (!coveredComponents.includes('@authority') || !coveredComponents.includes('signature-agent')) {
      return { valid: false, reason: 'missing_required_components' };
    }

    const paramMap = readParameters(paramsRaw);
    if (!paramMap) return { valid: false, reason: 'invalid_signature_input' };

    const alg = unescapeSfString(paramMap.get('alg') ?? '');
    if (alg !== 'ed25519') {
      return { valid: false, reason: 'unsupported_alg' };
    }

    const keyId = unescapeSfString(paramMap.get('keyid') ?? '');
    if (!keyId) {
      return { valid: false, reason: 'missing_keyid' };
    }
    if (options.expectedKeyId && keyId !== options.expectedKeyId) {
      return { valid: false, reason: 'keyid_mismatch', keyId };
    }

    const rawCreated = paramMap.get('created') ?? '';
    const rawExpires = paramMap.get('expires') ?? '';
    const created = Number(rawCreated);
    const expires = Number(rawExpires);
    const nowSeconds = options.nowSeconds ?? Math.floor(Date.now() / 1000);
    const skew = Math.max(0, options.clockSkewSeconds ?? 30);
    if (!SF_INTEGER.test(rawCreated) || !SF_INTEGER.test(rawExpires) || expires <= created) {
      return { valid: false, reason: 'invalid_timestamps' };
    }
    if (nowSeconds + skew < created || nowSeconds - skew > expires) {
      return { valid: false, reason: 'signature_expired_or_not_yet_valid', created, expires };
    }

    const sigMatch = /^([^=]+)=:([A-Za-z0-9+/=]+):$/.exec(sigRaw);
    if (!sigMatch || sigMatch[1] !== label) {
      return { valid: false, reason: 'invalid_signature_header' };
    }
    const sigBytes = base64ToBytes(sigMatch[2]!);
    if (sigBytes.byteLength !== 64) {
      return { valid: false, reason: 'invalid_signature_length' };
    }

    // RFC 9421 §2.3 signs the serialized inner list, independent of wire spacing.
    paramMap.set('created', String(created));
    paramMap.set('expires', String(expires));
    const params = Array.from(paramMap, ([key, value]) => value === '?1' ? key : key + '=' + value);
    const signatureBase = buildRfc9421SignatureBase({
      coveredComponents,
      signatureParamsValue: signatureParams(coveredComponents, params),
      url,
      method,
      headers: options.headers,
    });

    const verified = await crypto.subtle.verify(
      ED25519_ALGORITHM,
      options.publicKey,
      sigBytes,
      utf8ToBytes(signatureBase),
    );

    return {
      valid: verified,
      ...(verified ? {} : { reason: 'ed25519_verification_failed' }),
      label,
      keyId,
      signatureAgent: parsedAgent,
      created,
      expires,
      coveredComponents,
    };
  } catch {
    return { valid: false, reason: 'verification_exception' };
  }
}
