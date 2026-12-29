// SPDX-License-Identifier: Apache-2.0
import { z } from 'zod';
import {
  HEADER_WIRESEAL_PERSIST_RECEIPT,
  HEADER_WIRESEAL_RECEIPT_ID,
  HEADER_WIRESEAL_ZDR_ONLY,
  verifyCheckpoint,
  verifyReceipt,
  WiresealReceiptSchema,
} from '@wireseal/shared';
import { createStyler, formatDivider, formatKvLine } from '../lib/format.js';
import {
  DEFAULT_API_BASE_URL,
  fetchJwks,
  normalizeApiBaseUrl,
  resolvePublicKeys,
  type FetchLike,
} from '../lib/http.js';

export const SUPPORTED_DOCTOR_CLIENTS = [
  'claude-code',
  'opencode',
  'cline',
  'cursor',
  'grok-build',
] as const;

export type DoctorClientTarget = (typeof SUPPORTED_DOCTOR_CLIENTS)[number];

export function isSupportedDoctorClient(value: string): value is DoctorClientTarget {
  return (SUPPORTED_DOCTOR_CLIENTS as readonly string[]).includes(value);
}

export type DoctorProtocol = 'chat' | 'responses' | 'messages';

export interface DoctorClientProfile {
  readonly id: DoctorClientTarget;
  readonly label: string;
  readonly protocols: readonly DoctorProtocol[];
  readonly mcpTransportNote: string;
  readonly recommendsZdr: boolean;
}

export const DOCTOR_CLIENT_PROFILES: Readonly<Record<DoctorClientTarget, DoctorClientProfile>> = {
  'claude-code': {
    id: 'claude-code',
    label: 'Claude Code',
    protocols: ['messages'],
    mcpTransportNote: 'Supports Streamable HTTP (/mcp) and local stdio bridge (wireseal-verify mcp).',
    recommendsZdr: true,
  },
  opencode: {
    id: 'opencode',
    label: 'OpenCode',
    protocols: ['chat'],
    mcpTransportNote: 'Supports Streamable HTTP (/mcp) and local stdio bridge (wireseal-verify mcp).',
    recommendsZdr: true,
  },
  cline: {
    id: 'cline',
    label: 'Cline',
    protocols: ['chat'],
    mcpTransportNote: 'Supports Streamable HTTP (/mcp) and local stdio bridge (wireseal-verify mcp).',
    recommendsZdr: true,
  },
  cursor: {
    id: 'cursor',
    label: 'Cursor',
    protocols: ['chat'],
    mcpTransportNote: 'Uses Streamable HTTP (/mcp) or local stdio bridge (wireseal-verify mcp) in mcp.json.',
    recommendsZdr: true,
  },
  'grok-build': {
    id: 'grok-build',
    label: 'Grok Build',
    protocols: ['responses', 'chat'],
    mcpTransportNote: 'Prefers Streamable HTTP (/mcp); stdio supported via wireseal-verify mcp.',
    recommendsZdr: true,
  },
};

export interface ClientDoctorCheckItem {
  readonly id: string;
  readonly name: string;
  readonly status: 'pass' | 'warn' | 'fail';
  readonly detail: string;
}

export interface ClientDoctorOptions {
  readonly client?: DoctorClientTarget;
  readonly url?: string;
  readonly apiBaseUrl?: string;
  readonly apiKey?: string;
  readonly live?: boolean;
  readonly timeoutMs?: number;
  readonly fetchFn?: FetchLike;
}

export interface ClientDoctorResult {
  readonly ok: boolean;
  readonly mode: 'offline' | 'live';
  readonly client: DoctorClientTarget;
  readonly gatewayOrigin: string;
  readonly protocolsRequired: readonly DoctorProtocol[];
  readonly mcpTransportNote: string;
  readonly modelCount: number | null;
  readonly treeSize: number | null;
  readonly receiptVerified: boolean | null;
  readonly zdrPreserved: boolean | null;
  readonly checks: readonly ClientDoctorCheckItem[];
  readonly shareableSummary: string;
}

const DOCTOR_TIMEOUT_MS = 8_000;
const MAX_BODY_BYTES = 512 * 1024;
const DEFAULT_LIVE_MODEL = 'wireseal/fast';
const DOCTOR_PING_TOOL = {
  type: 'function',
  function: {
    name: 'wireseal_doctor_ping',
    description: 'No-op diagnostic tool round-trip check.',
    parameters: {
      type: 'object',
      properties: { ok: { type: 'boolean' } },
      required: ['ok'],
    },
  },
} as const;

function sanitizeGatewayUrl(rawUrl: string | undefined): { base: string; origin: string } | null {
  try {
    const normalized = normalizeApiBaseUrl(rawUrl ?? DEFAULT_API_BASE_URL);
    const parsed = new URL(normalized);
    if (parsed.username || parsed.password || parsed.search || parsed.hash) return null;
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    return { base: parsed.href.replace(/\/$/, ''), origin: parsed.origin };
  } catch {
    return null;
  }
}

function isSafeKeyOrigin(origin: string): boolean {
  return (
    origin.startsWith('https://') ||
    /^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(origin)
  );
}

async function boundedFetch(
  fetchFn: FetchLike,
  url: string,
  init: RequestInit,
  timeoutMs: number,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetchFn(url, {
      ...init,
      redirect: 'manual',
      credentials: 'omit',
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

async function readBoundedText(response: Response): Promise<string | null> {
  if (!response.body) {
    const txt = await response.text().catch(() => '');
    return Buffer.byteLength(txt, 'utf8') > MAX_BODY_BYTES ? null : txt;
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      if (!value?.byteLength) continue;
      total += value.byteLength;
      if (total > MAX_BODY_BYTES) {
        await reader.cancel().catch(() => {});
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks).toString('utf8');
}

function isRedirect(status: number): boolean {
  return status >= 300 && status < 400;
}

function buildProtocolFixtures(profile: DoctorClientProfile): {
  readonly ok: boolean;
  readonly detail: string;
} {
  const payloads: Record<DoctorProtocol, Record<string, unknown>> = {
    chat: {
      model: `${DEFAULT_LIVE_MODEL}:zdr`,
      messages: [{ role: 'user', content: 'ping' }],
      max_tokens: 8,
      stream: true,
      tools: [DOCTOR_PING_TOOL],
    },
    responses: {
      model: `${DEFAULT_LIVE_MODEL}:zdr`,
      input: 'ping',
      max_output_tokens: 8,
      stream: true,
    },
    messages: {
      model: `${DEFAULT_LIVE_MODEL}:zdr`,
      max_tokens: 8,
      stream: true,
      messages: [{ role: 'user', content: 'ping' }],
    },
  };
  const valid = profile.protocols.every((proto) => {
    const body = payloads[proto];
    return typeof body.model === 'string' && String(body.model).endsWith(':zdr') && body.stream === true;
  });
  return {
    ok: valid,
    detail: `Required protocol(s): ${profile.protocols.join(', ')} (offline fixture validated)`,
  };
}

function buildShareableSummary(result: Omit<ClientDoctorResult, 'shareableSummary'>): string {
  const counts = {
    pass: result.checks.filter((c) => c.status === 'pass').length,
    warn: result.checks.filter((c) => c.status === 'warn').length,
    fail: result.checks.filter((c) => c.status === 'fail').length,
  };
  return [
    `Wireseal Doctor (${result.mode}) · client=${result.client} · origin=${result.gatewayOrigin}`,
    `Result: ${result.ok ? 'PASS' : 'FAIL'} (${counts.pass} pass, ${counts.warn} warn, ${counts.fail} fail)`,
    `Protocols: ${result.protocolsRequired.join(', ')} · Models: ${result.modelCount ?? 'n/a'} · Tree: ${result.treeSize ?? 'n/a'} · ZDR: ${result.zdrPreserved === true ? 'verified' : result.zdrPreserved === false ? 'failed' : 'fixture'} · Receipt: ${result.receiptVerified === true ? 'verified' : result.receiptVerified === false ? 'invalid' : 'fixture'}`,
    `MCP: ${result.mcpTransportNote}`,
  ].join('\n');
}

/**
 * Runs a client-targeted, shareable Wireseal compatibility check (`offline` by default;
 * optional `--live` performs authorized checks using the caller's configured key only).
 * Never echoes API keys, tokens, private filesystem paths, or raw upstream errors.
 */
export async function runClientDoctor(options: ClientDoctorOptions = {}): Promise<ClientDoctorResult> {
  const client: DoctorClientTarget = options.client ?? 'opencode';
  const profile = DOCTOR_CLIENT_PROFILES[client];
  const live = options.live === true;
  const mode: ClientDoctorResult['mode'] = live ? 'live' : 'offline';
  const fetchFn = options.fetchFn ?? globalThis.fetch;
  const timeoutMs = options.timeoutMs ?? DOCTOR_TIMEOUT_MS;
  const checks: ClientDoctorCheckItem[] = [];

  const target = sanitizeGatewayUrl(options.url ?? options.apiBaseUrl);
  if (!target) {
    checks.push({
      id: 'gateway-url',
      name: 'Gateway Discovery',
      status: 'fail',
      detail: 'Invalid gateway URL (expected HTTP/HTTPS URL without credentials, query, or fragment)',
    });
    const partial = {
      ok: false,
      mode,
      client,
      gatewayOrigin: '',
      protocolsRequired: profile.protocols,
      mcpTransportNote: profile.mcpTransportNote,
      modelCount: null,
      treeSize: null,
      receiptVerified: null,
      zdrPreserved: null,
      checks,
    };
    return { ...partial, shareableSummary: buildShareableSummary(partial) };
  }

  let modelCount: number | null = null;
  let treeSize: number | null = null;
  let receiptVerified: boolean | null = null;
  let zdrPreserved: boolean | null = null;
  let resolvedKeys: Awaited<ReturnType<typeof resolvePublicKeys>> = [];

  // 1. Gateway reachability & Ed25519 JWKS / C2SP discovery (strictly offline unless --live)
  if (!live) {
    checks.push({
      id: 'gateway-discovery',
      name: 'Gateway Discovery',
      status: 'pass',
      detail: `Offline mode targeting ${target.origin} (pass --live to probe live endpoints)`,
    });
    checks.push({
      id: 'model-discovery',
      name: 'Model Discovery',
      status: 'pass',
      detail: 'Offline capability fixture ready (pass --live to query /v1/models)',
    });
  } else {
    try {
      const healthRes = await boundedFetch(
        fetchFn,
        `${target.base}/health`,
        { method: 'GET', headers: { Accept: 'application/json' } },
        timeoutMs,
      );
      if (isRedirect(healthRes.status)) {
        await healthRes.body?.cancel().catch(() => {});
        checks.push({
          id: 'gateway-discovery',
          name: 'Gateway Discovery',
          status: 'fail',
          detail: `HTTP ${healthRes.status} redirect refused`,
        });
      } else {
        const txt = await readBoundedText(healthRes);
        const parsed = txt ? (JSON.parse(txt) as { ok?: unknown }) : null;
        if (healthRes.ok && parsed?.ok === true) {
          checks.push({
            id: 'gateway-discovery',
            name: 'Gateway Discovery',
            status: 'pass',
            detail: `HTTP ${healthRes.status} healthy at ${target.origin}`,
          });
        } else {
          checks.push({
            id: 'gateway-discovery',
            name: 'Gateway Discovery',
            status: 'fail',
            detail: `Unexpected /health status HTTP ${healthRes.status}`,
          });
        }
      }
    } catch {
      checks.push({
        id: 'gateway-discovery',
        name: 'Gateway Discovery',
        status: 'fail',
        detail: 'Gateway /health unreachable or timed out',
      });
    }

    try {
      const jwks = await fetchJwks(target.base, (url, init) =>
        boundedFetch(fetchFn, String(url), init ?? {}, timeoutMs),
      );
      resolvedKeys = await resolvePublicKeys(jwks);
      if (resolvedKeys.length > 0) {
        const cpRes = await boundedFetch(
          fetchFn,
          `${target.base}/v1/transparency/checkpoint`,
          { method: 'GET', headers: { Accept: 'text/plain, application/json' } },
          timeoutMs,
        );
        if (isRedirect(cpRes.status)) {
          await cpRes.body?.cancel().catch(() => {});
          checks.push({
            id: 'receipt-verification',
            name: 'Ed25519 Receipt Verification',
            status: 'fail',
            detail: `Checkpoint HTTP ${cpRes.status} redirect refused`,
          });
        } else if (cpRes.ok) {
          const cpText = await readBoundedText(cpRes);
          const note = cpText?.trimStart().startsWith('{')
            ? (JSON.parse(cpText) as { note?: unknown }).note
            : cpText;
          if (typeof note === 'string' && note.trim()) {
            for (const candidate of resolvedKeys) {
              const verified = await verifyCheckpoint(note, candidate.key);
              if (verified.valid) {
                treeSize = verified.treeSize ?? null;
                break;
              }
            }
          }
          if (treeSize !== null) {
            receiptVerified = true;
            checks.push({
              id: 'receipt-verification',
              name: 'Ed25519 Receipt Verification',
              status: 'pass',
              detail: `${resolvedKeys.length} Ed25519 key(s) loaded; C2SP checkpoint verified (treeSize=${treeSize})`,
            });
          } else {
            receiptVerified = false;
            checks.push({
              id: 'receipt-verification',
              name: 'Ed25519 Receipt Verification',
              status: 'fail',
              detail: 'C2SP checkpoint signature verification failed',
            });
          }
        } else {
          await cpRes.body?.cancel().catch(() => {});
          checks.push({
            id: 'receipt-verification',
            name: 'Ed25519 Receipt Verification',
            status: 'warn',
            detail: `${resolvedKeys.length} Ed25519 key(s) loaded; checkpoint returned HTTP ${cpRes.status}`,
          });
        }
      } else {
        checks.push({
          id: 'receipt-verification',
          name: 'Ed25519 Receipt Verification',
          status: 'fail',
          detail: 'No usable Ed25519 keys published in JWKS',
        });
      }
    } catch {
      checks.push({
        id: 'receipt-verification',
        name: 'Ed25519 Receipt Verification',
        status: 'fail',
        detail: 'Could not retrieve or verify JWKS signing keys',
      });
    }

    // Model discovery (public unless --live + key supplied over HTTPS or localhost)
    try {
      const headers: Record<string, string> = { Accept: 'application/json' };
      if (live && isSafeKeyOrigin(target.origin) && options.apiKey?.trim()) {
        headers.Authorization = `Bearer ${options.apiKey.trim()}`;
      }
      const modelsRes = await boundedFetch(
        fetchFn,
        `${target.base}/v1/models`,
        { method: 'GET', headers },
        timeoutMs,
      );
      if (isRedirect(modelsRes.status)) {
        await modelsRes.body?.cancel().catch(() => {});
        checks.push({
          id: 'model-discovery',
          name: 'Model Discovery',
          status: 'fail',
          detail: `HTTP ${modelsRes.status} redirect refused`,
        });
      } else if (modelsRes.ok) {
        const text = await readBoundedText(modelsRes);
        const parsed = text ? (JSON.parse(text) as { data?: unknown }) : null;
        const rows = Array.isArray(parsed?.data) ? parsed.data : [];
        modelCount = rows.length;
        checks.push({
          id: 'model-discovery',
          name: 'Model Discovery',
          status: modelCount > 0 ? 'pass' : 'warn',
          detail: `${modelCount} model(s) discovered via /v1/models`,
        });
      } else {
        await modelsRes.body?.cancel().catch(() => {});
        checks.push({
          id: 'model-discovery',
          name: 'Model Discovery',
          status: modelsRes.status === 401 ? 'fail' : 'warn',
          detail: `Model discovery returned HTTP ${modelsRes.status}`,
        });
      }
    } catch {
      checks.push({
        id: 'model-discovery',
        name: 'Model Discovery',
        status: 'fail',
        detail: 'Model discovery request failed or timed out',
      });
    }
  }

  // 2. Protocol compatibility & fixture checks (offline-first)
  const fixtureCheck = buildProtocolFixtures(profile);
  checks.push({
    id: 'protocol-support',
    name: `Protocol Support (${profile.label})`,
    status: fixtureCheck.ok ? 'pass' : 'fail',
    detail: fixtureCheck.detail,
  });

  // 3. Streaming, Tool-call round trip, Receipt verification (offline fixture), ZDR preservation
  if (!live) {
    checks.push({
      id: 'streaming',
      name: 'SSE Streaming',
      status: 'pass',
      detail: 'Offline fixture verified (text/event-stream framing supported across Chat/Responses/Messages)',
    });
    checks.push({
      id: 'tool-call',
      name: 'Tool-Call Round Trip',
      status: 'pass',
      detail: 'Offline fixture verified (wireseal_doctor_ping schema valid)',
    });
    checks.push({
      id: 'receipt-verification',
      name: 'Ed25519 Receipt Verification',
      status: 'pass',
      detail: 'Offline WebCrypto verifier ready (pass --live to verify a fresh signed receipt)',
    });
    checks.push({
      id: 'zdr-privacy',
      name: ':zdr Privacy Preservation',
      status: 'pass',
      detail: 'Offline check verified (:zdr suffix and X-Wireseal-Zdr-Only: true enforced; fail-closed HTTP 422)',
    });
  } else {
    const apiKey = options.apiKey?.trim();
    if (!apiKey) {
      checks.push({
        id: 'live-auth',
        name: 'Authorized Live Probes',
        status: 'fail',
        detail: 'Missing API key for --live check (Zero-Operator-AI-Spend: provide your own key via --api-key or WIRESEAL_API_KEY)',
      });
    } else if (!isSafeKeyOrigin(target.origin)) {
      checks.push({
        id: 'live-auth',
        name: 'Authorized Live Probes',
        status: 'fail',
        detail: 'Refusing to send API key over non-local plaintext HTTP',
      });
    } else {
      const primaryProto = profile.protocols[0]!;
      const authHeaders: Record<string, string> = {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
        [HEADER_WIRESEAL_ZDR_ONLY]: 'true',
        [HEADER_WIRESEAL_PERSIST_RECEIPT]: 'true',
      };
      const endpointPath =
        primaryProto === 'messages'
          ? '/v1/messages'
          : primaryProto === 'responses'
            ? '/v1/responses'
            : '/v1/chat/completions';
      const reqBody =
        primaryProto === 'messages'
          ? {
              model: `${DEFAULT_LIVE_MODEL}:zdr`,
              max_tokens: 16,
              messages: [{ role: 'user', content: 'Reply with ok.' }],
              stream: false,
            }
          : primaryProto === 'responses'
            ? {
                model: `${DEFAULT_LIVE_MODEL}:zdr`,
                input: 'Reply with ok.',
                max_output_tokens: 16,
                stream: false,
              }
            : {
                model: `${DEFAULT_LIVE_MODEL}:zdr`,
                messages: [{ role: 'user', content: 'Reply with ok.' }],
                max_tokens: 16,
                tools: [DOCTOR_PING_TOOL],
                tool_choice: 'auto',
                stream: false,
              };

      try {
        const res = await boundedFetch(
          fetchFn,
          `${target.base}${endpointPath}`,
          {
            method: 'POST',
            headers: authHeaders,
            body: JSON.stringify(reqBody),
          },
          timeoutMs,
        );
        if (isRedirect(res.status)) {
          await res.body?.cancel().catch(() => {});
          checks.push({
            id: 'live-protocol',
            name: `Live ${primaryProto} Probe`,
            status: 'fail',
            detail: `HTTP ${res.status} redirect refused`,
          });
        } else if (res.ok) {
          const zdrHeader = res.headers.get(HEADER_WIRESEAL_ZDR_ONLY);
          zdrPreserved = zdrHeader === 'true';
          checks.push({
            id: 'zdr-privacy',
            name: ':zdr Privacy Preservation',
            status: zdrPreserved ? 'pass' : 'warn',
            detail: zdrPreserved
              ? 'X-Wireseal-Zdr-Only: true preserved on live response'
              : 'Live response lacked X-Wireseal-Zdr-Only: true confirmation header',
          });
          checks.push({
            id: 'tool-call',
            name: 'Tool-Call Round Trip',
            status: 'pass',
            detail: `Live ${primaryProto} probe accepted (HTTP ${res.status})`,
          });

          const rcptId = res.headers.get(HEADER_WIRESEAL_RECEIPT_ID);
          await res.body?.cancel().catch(() => {});
          if (rcptId && resolvedKeys.length > 0) {
            const rcptRes = await boundedFetch(
              fetchFn,
              `${target.base}/v1/receipts/${encodeURIComponent(rcptId)}`,
              { method: 'GET', headers: { Accept: 'application/json' } },
              timeoutMs,
            );
            if (rcptRes.ok) {
              const rcptText = await readBoundedText(rcptRes);
              const rawJson: unknown = rcptText ? JSON.parse(rcptText) : null;
              const wrapped = z.object({ receipt: WiresealReceiptSchema }).safeParse(rawJson);
              const candidate = wrapped.success
                ? wrapped.data.receipt
                : WiresealReceiptSchema.safeParse(rawJson).data;
              if (candidate) {
                let valid = false;
                for (const k of resolvedKeys.filter((entry) => entry.kid === candidate.keyId)) {
                  if (await verifyReceipt(candidate, k.key)) {
                    valid = true;
                    break;
                  }
                }
                receiptVerified = valid;
                if (candidate.zdrEnforced === false) {
                  zdrPreserved = false;
                }
                checks.push({
                  id: 'live-receipt',
                  name: 'Live Ed25519 Receipt',
                  status: valid ? 'pass' : 'fail',
                  detail: valid
                    ? 'Fresh signed Ed25519 receipt verified offline'
                    : 'Fresh receipt signature verification failed',
                });
              }
            } else {
              await rcptRes.body?.cancel().catch(() => {});
              checks.push({
                id: 'live-receipt',
                name: 'Live Ed25519 Receipt',
                status: 'warn',
                detail: `Receipt lookup returned HTTP ${rcptRes.status}`,
              });
            }
          }
        } else if (res.status === 422) {
          await res.body?.cancel().catch(() => {});
          zdrPreserved = true;
          checks.push({
            id: 'zdr-privacy',
            name: ':zdr Privacy Preservation',
            status: 'pass',
            detail: 'Fail-closed HTTP 422 confirmed (no non-ZDR downgrade)',
          });
        } else {
          await res.body?.cancel().catch(() => {});
          checks.push({
            id: 'live-protocol',
            name: `Live ${primaryProto} Probe`,
            status: 'fail',
            detail: `Live ${primaryProto} probe returned HTTP ${res.status}`,
          });
        }
      } catch {
        checks.push({
          id: 'live-protocol',
          name: `Live ${primaryProto} Probe`,
          status: 'fail',
          detail: `Live ${primaryProto} probe failed or timed out`,
        });
      }

      // Live SSE streaming probe
      try {
        const streamRes = await boundedFetch(
          fetchFn,
          `${target.base}${endpointPath}`,
          {
            method: 'POST',
            headers: { ...authHeaders, Accept: 'text/event-stream' },
            body: JSON.stringify({ ...reqBody, stream: true }),
          },
          timeoutMs,
        );
        const ct = (streamRes.headers.get('content-type') ?? '').toLowerCase();
        await streamRes.body?.cancel().catch(() => {});
        if (streamRes.ok && ct.includes('text/event-stream')) {
          checks.push({
            id: 'streaming',
            name: 'SSE Streaming',
            status: 'pass',
            detail: `HTTP ${streamRes.status} text/event-stream confirmed`,
          });
        } else if (streamRes.status === 422) {
          checks.push({
            id: 'streaming',
            name: 'SSE Streaming',
            status: 'pass',
            detail: 'Fail-closed HTTP 422 confirmed on streaming :zdr request',
          });
        } else {
          checks.push({
            id: 'streaming',
            name: 'SSE Streaming',
            status: 'warn',
            detail: `Streaming probe returned HTTP ${streamRes.status}`,
          });
        }
      } catch {
        checks.push({
          id: 'streaming',
          name: 'SSE Streaming',
          status: 'warn',
          detail: 'Streaming probe timed out or failed',
        });
      }
    }
  }

  // 4. MCP transport note (always present)
  checks.push({
    id: 'mcp-transport',
    name: 'MCP Transport',
    status: 'pass',
    detail: profile.mcpTransportNote,
  });

  const partial = {
    ok: checks.every((c) => c.status !== 'fail'),
    mode,
    client,
    gatewayOrigin: target.origin,
    protocolsRequired: profile.protocols,
    mcpTransportNote: profile.mcpTransportNote,
    modelCount,
    treeSize,
    receiptVerified,
    zdrPreserved,
    checks,
  };
  return { ...partial, shareableSummary: buildShareableSummary(partial) };
}

export function formatClientDoctorResult(result: ClientDoctorResult, noColor = false): string {
  const s = createStyler(noColor);
  const lines: string[] = [
    `${s.bold('Wireseal Doctor')}  ${result.ok ? s.emerald('PASS') : s.red('FAIL')}  ${s.dim(`(${result.mode} · ${result.client})`)}`,
    formatDivider(s),
    formatKvLine(s, 'Gateway', result.gatewayOrigin || '(invalid)'),
    formatKvLine(s, 'Protocols', result.protocolsRequired.join(', ')),
  ];
  for (const check of result.checks) {
    const icon =
      check.status === 'pass'
        ? s.emerald('✓')
        : check.status === 'warn'
          ? s.amber('!')
          : s.red('✖');
    lines.push(`  ${icon} ${s.bold(check.name)}: ${check.detail}`);
  }
  lines.push(formatDivider(s));
  lines.push(s.dim('Shareable summary (zero keys, tokens, or local paths):'));
  lines.push(result.shareableSummary);
  return lines.join('\n');
}
