// SPDX-License-Identifier: Apache-2.0
import {
  fetchBoundedText,
  HEADER_WIRESEAL_PERSIST_RECEIPT,
  HEADER_WIRESEAL_MODEL_REQUESTED,
  HEADER_WIRESEAL_MODEL_SERVED,
  HEADER_WIRESEAL_SIGNATURE,
  HEADER_WIRESEAL_SILENT_SWAP,
  HEADER_WIRESEAL_UPSTREAM_PROVIDER,
  HEADER_WIRESEAL_RECEIPT_ID,
  HEADER_WIRESEAL_ZDR_ONLY,
  HEADER_WIRESEAL_ZDR_ENFORCED,
  isValidReceiptModelMatch,
  readBoundedText,
  sha256Hex,
  verifyCheckpoint,
  verifyReceipt,
  WiresealReceiptSchema,
} from '@wireseal/shared';
import { extractMidStreamError } from '../lib/completion.js';
import { readSseData } from '../lib/sse.js';
import { createStyler, formatDivider, formatKvLine } from '../lib/format.js';
import {
  DEFAULT_API_BASE_URL,
  fetchJwks,
  fetchStreamHeaders,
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

function isRedirect(status: number): boolean {
  return status >= 300 && status < 400;
}

function reportedSwap(response: Response): boolean {
  return response.headers.get(HEADER_WIRESEAL_SILENT_SWAP)?.trim().toLowerCase() === 'true';
}

function zdrRefusal(response: Response, body: string): boolean {
  return response.status === 422 && JSON.parse(body)?.error?.code === 'zdr_route_unavailable';
}

function protocolFrame(frame: Record<string, unknown>, protocol: DoctorProtocol, stream: boolean): boolean {
  if (!frame || typeof frame !== 'object' || extractMidStreamError(frame)) return false;
  if (protocol === 'messages') return stream
    ? typeof frame.type === 'string' && /^(?:message|content_block)_(?:start|delta|stop)$/.test(frame.type)
    : frame.type === 'message' && Array.isArray(frame.content) &&
      frame.content.every(block => typeof block?.type === 'string');
  if (protocol === 'responses') return stream
    ? typeof frame.type === 'string' && frame.type.startsWith('response.') &&
      frame.type !== 'response.incomplete' && frame.type !== 'response.cancelled'
    : frame.object === 'response' && frame.status === 'completed' && Array.isArray(frame.output);
  if (!Array.isArray(frame.choices)) return false;
  if (stream) return true;
  const message = frame.choices[0]?.message;
  return typeof message?.content === 'string' || Array.isArray(message?.content) ||
    (Array.isArray(message?.tool_calls) && message.tool_calls.length > 0) || typeof message?.refusal === 'string';
}

async function validStream(response: Response, protocol: DoctorProtocol, signal: AbortSignal): Promise<boolean> {
  if (!response.body) return false;
  let seen = false;
  // Wireseal signs Responses after response.completed, before [DONE]. Give the
  // trailer the same bounded drain as chat without waiting on a stalled peer.
  let completed = false;
  try {
    for await (const event of readSseData(response.body, signal, {
      maxBytes: MAX_BODY_BYTES, drainTrailers: () => completed,
    })) {
      if (event.trim() === '[DONE]') return completed || (protocol === 'chat' && seen);
      if (completed) return false;
      const frame = JSON.parse(event);
      if (protocol === 'messages' && frame?.type === 'ping' && !frame.error) continue;
      if (!protocolFrame(frame, protocol, true)) return false;
      if (protocol === 'messages' && frame.type === 'message_stop') return seen;
      if (protocol === 'responses' && frame.type === 'response.completed') {
        if (frame.response && (frame.response.status !== 'completed' || frame.response.error)) return false;
        completed = true;
        continue;
      }
      if (protocol === 'chat') {
        // Usage-only chunks have an empty choices array and cannot establish a completion.
        seen ||= frame.choices.some((choice: { delta?: unknown } | null) =>
          choice?.delta != null && typeof choice.delta === 'object' && !Array.isArray(choice.delta));
      } else {
        seen = true;
      }
    }
  } catch (error) {
    // The probe deadline may expire during the optional trailer drain.
    if (!completed || !signal.aborted) throw error;
  }
  return completed;
}

function doctorRequest(protocol: DoctorProtocol, stream: boolean) {
  const model = `${DEFAULT_LIVE_MODEL}:zdr`;
  const prompt = 'Reply with ok.';
  const messages = [{ role: 'user', content: prompt }];
  if (protocol === 'messages') return { model, max_tokens: 16, messages, stream };
  if (protocol === 'responses') return { model, input: prompt, max_output_tokens: 16, stream };
  return { model, messages, max_tokens: 16, tools: [DOCTOR_PING_TOOL], tool_choice: 'auto', stream };
}

// Use the same request builder and parsers as --live. This tests the local runtime only.
async function replayFixtures(profile: DoctorClientProfile): Promise<boolean> {
  const fixtures: Record<DoctorProtocol, [Record<string, unknown>, string]> = {
    chat: [
      { choices: [{ message: { content: 'ok' } }] },
      'data: {"choices":[{"delta":{"content":"ok"}}]}\r\n\r\ndata: [DONE]\r\n\r\n',
    ],
    responses: [
      { object: 'response', status: 'completed', output: [] },
      'data: {"type":"response.completed","response":{"status":"completed"}}\n\n',
    ],
    messages: [
      { type: 'message', content: [{ type: 'text', text: 'ok' }] },
      'data: {"type":"message_start"}\n\ndata: {"type":"message_stop"}\n\n',
    ],
  };
  try {
    for (const protocol of profile.protocols) {
      const request = doctorRequest(protocol, true);
      const [reply, stream] = fixtures[protocol];
      if (!request.model.endsWith(':zdr') || !request.stream || !protocolFrame(reply, protocol, false) ||
          !await validStream(new Response(stream), protocol, new AbortController().signal)) return false;
    }
    return true;
  } catch {
    return false;
  }
}

function buildShareableSummary(result: Omit<ClientDoctorResult, 'shareableSummary'>): string {
  const counts = {
    pass: result.checks.filter((c) => c.status === 'pass').length,
    warn: result.checks.filter((c) => c.status === 'warn').length,
    fail: result.checks.filter((c) => c.status === 'fail').length,
  };
  const unchecked = result.mode === 'offline' ? 'fixture' : 'unverified';
  return [
    `Wireseal Doctor (${result.mode}) · client=${result.client}`,
    `Result: ${result.ok ? 'PASS' : 'FAIL'} (${counts.pass} pass, ${counts.warn} warn, ${counts.fail} fail)`,
    `Protocols: ${result.protocolsRequired.join(', ')} · Models: ${result.modelCount ?? 'n/a'} · Tree: ${result.treeSize ?? 'n/a'} · ZDR: ${result.zdrPreserved === true ? 'verified' : result.zdrPreserved === false ? 'failed' : unchecked} · Receipt: ${result.receiptVerified === true ? 'verified' : result.receiptVerified === false ? 'invalid' : unchecked}`,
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
  const request = (url: string, init: RequestInit = {}) =>
    fetchBoundedText(fetchFn, url, { ...init, credentials: 'omit' }, {
      timeoutMs, maxBytes: MAX_BODY_BYTES, readErrorBody: true,
      skipBody: res => !res.ok && res.status !== 422,
    });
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
      const { response: healthRes, rawResponseBody: txt } = await request(
        `${target.base}/health`,
        { method: 'GET', headers: { Accept: 'application/json' } },
      );
      if (isRedirect(healthRes.status)) {
        checks.push({
          id: 'gateway-discovery',
          name: 'Gateway Discovery',
          status: 'fail',
          detail: `HTTP ${healthRes.status} redirect refused`,
        });
      } else {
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
      const jwks = await fetchJwks(target.base, async (url, init) => {
        const { response, rawResponseBody } = await request(String(url), init);
        return new Response(rawResponseBody || null, response);
      });
      resolvedKeys = await resolvePublicKeys(jwks);
      if (resolvedKeys.length > 0) {
        const { response: cpRes, rawResponseBody: cpText } = await request(
          `${target.base}/v1/transparency/checkpoint`,
          { method: 'GET', headers: { Accept: 'text/plain, application/json' } },
        );
        if (isRedirect(cpRes.status)) {
          checks.push({
            id: 'checkpoint-verification',
            name: 'Ed25519 Checkpoint Verification',
            status: 'fail',
            detail: `Checkpoint HTTP ${cpRes.status} redirect refused`,
          });
        } else if (cpRes.ok) {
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
            checks.push({
              id: 'checkpoint-verification',
              name: 'Ed25519 Checkpoint Verification',
              status: 'pass',
              detail: `${resolvedKeys.length} Ed25519 key(s) loaded; C2SP checkpoint verified (treeSize=${treeSize})`,
            });
          } else {
            checks.push({
              id: 'checkpoint-verification',
              name: 'Ed25519 Checkpoint Verification',
              status: 'fail',
              detail: 'C2SP checkpoint signature verification failed',
            });
          }
        } else {
          checks.push({
            id: 'checkpoint-verification',
            name: 'Ed25519 Checkpoint Verification',
            status: 'warn',
            detail: `${resolvedKeys.length} Ed25519 key(s) loaded; checkpoint returned HTTP ${cpRes.status}`,
          });
        }
      } else {
        checks.push({
          id: 'checkpoint-verification',
          name: 'Ed25519 Checkpoint Verification',
          status: 'fail',
          detail: 'No usable Ed25519 keys published in JWKS',
        });
      }
    } catch {
      checks.push({
        id: 'checkpoint-verification',
        name: 'Ed25519 Checkpoint Verification',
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
      const { response: modelsRes, rawResponseBody: text } = await request(
        `${target.base}/v1/models`,
        { method: 'GET', headers },
      );
      if (isRedirect(modelsRes.status)) {
        checks.push({
          id: 'model-discovery',
          name: 'Model Discovery',
          status: 'fail',
          detail: `HTTP ${modelsRes.status} redirect refused`,
        });
      } else if (modelsRes.ok) {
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
  const fixturesOk = await replayFixtures(profile);
  checks.push({
    id: 'protocol-support',
    name: `Protocol Support (${profile.label})`,
    status: fixturesOk ? 'pass' : 'fail',
    detail: `Local ${profile.protocols.join(', ')} fixtures ${fixturesOk ? 'passed' : 'failed'}`,
  });

  // 3. Separate offline request fixtures from evidence gathered by a live probe.
  if (!live) {
    checks.push({
      id: 'streaming',
      name: 'SSE Streaming',
      status: fixturesOk ? 'pass' : 'fail',
      detail: fixturesOk ? 'Decoded local SSE fixtures through the terminal events' : 'Local replay failed',
    });
    checks.push({
      id: 'tool-call',
      name: 'Tool Definition',
      status: 'pass',
      detail: 'Chat fixture includes the wireseal_doctor_ping tool',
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
      detail: 'Offline fixture requests :zdr. Use --live to check enforcement.',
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
      const reqBody = doctorRequest(primaryProto, false);
      const url = target.base + endpointPath;
      const requestText = JSON.stringify(reqBody);
      const protocol = { id: 'live-protocol', name: `Live ${primaryProto} Probe` };
      const privacy = { id: 'zdr-privacy', name: ':zdr Privacy Preservation' };
      const proof = { id: 'live-receipt', name: 'Live Ed25519 Receipt' };
      let stage = protocol;
      try {
        const { response: res, rawResponseBody: text } = await request(url, {
          method: 'POST', headers: authHeaders, body: requestText,
        });
        if (zdrRefusal(res, text)) {
          zdrPreserved = true;
          checks.push({ ...privacy, id: 'zdr-refusal', status: 'pass', detail: 'Fail-closed HTTP 422 confirmed (zdr_route_unavailable)' });
        } else if (!res.ok || !protocolFrame(JSON.parse(text), primaryProto, false)) {
          checks.push({
            ...protocol, status: 'fail',
            detail: `HTTP ${res.status} ${isRedirect(res.status) ? 'redirect refused' : 'without a valid completion'}`,
          });
        } else {
          checks.push({ ...protocol, status: 'pass', detail: `Received a ${primaryProto} completion` });
          stage = proof;
          const enforced = res.headers.get(HEADER_WIRESEAL_ZDR_ENFORCED);
          zdrPreserved = enforced === 'true' ? true : enforced === 'false' ? false : null;
          const rcptId = res.headers.get(HEADER_WIRESEAL_RECEIPT_ID);
          if (reportedSwap(res)) {
            receiptVerified = false;
            checks.push({ ...proof, status: 'fail', detail: 'Gateway reported a silent model swap' });
          } else if (!rcptId || !resolvedKeys.length) {
            checks.push({ ...proof, status: 'warn', detail: 'Missing receipt ID or signing keys' });
          } else {
            const { response: lookup, rawResponseBody } = await request(
              `${target.base}/v1/receipts/${encodeURIComponent(rcptId)}`,
              { headers: { Accept: 'application/json' } },
            );
            if (!lookup.ok) {
              checks.push({ ...proof, status: 'warn', detail: `Receipt lookup returned HTTP ${lookup.status}` });
            } else {
              receiptVerified = false;
              const raw = JSON.parse(rawResponseBody);
              const candidate = WiresealReceiptSchema.safeParse(raw?.receipt ?? raw).data;
              const agrees = (header: string, value: string) => !res.headers.has(header) || res.headers.get(header) === value;
              if (candidate && candidate.receiptId === rcptId && !candidate.stream &&
                  candidate.modelRequested === reqBody.model && isValidReceiptModelMatch(candidate).ok &&
                  agrees(HEADER_WIRESEAL_SIGNATURE, candidate.signature) &&
                  agrees(HEADER_WIRESEAL_MODEL_REQUESTED, candidate.modelRequested) &&
                  agrees(HEADER_WIRESEAL_MODEL_SERVED, candidate.modelServed) &&
                  agrees(HEADER_WIRESEAL_UPSTREAM_PROVIDER, candidate.upstreamProvider) &&
                  candidate.requestSha256 === await sha256Hex(requestText) &&
                  candidate.responseSha256 === await sha256Hex(text)) {
                for (const { kid, key } of resolvedKeys) {
                  if (kid !== candidate.keyId || !await verifyReceipt(candidate, key)) continue;
                  receiptVerified = true;
                  if (candidate.zdrEnforced === false ||
                      (candidate.privacyPolicy !== undefined && candidate.privacyPolicy !== 'zdr')) zdrPreserved = false;
                  else if (zdrPreserved === null && candidate.zdrEnforced === true) zdrPreserved = true;
                  break;
                }
              }
              checks.push({
                ...proof, status: receiptVerified ? 'pass' : 'fail',
                detail: receiptVerified ? 'Verified receipt ID, signature, route and both body hashes'
                  : 'Receipt did not verify against this request and response',
              });
            }
          }
        }
      } catch {
        checks.push({ ...stage, status: 'fail', detail: `${stage.name} failed or timed out` });
      }
      // A receipt lookup outage cannot erase the completion's enforcement header.
      if (stage === proof) {
        checks.push({
          ...privacy, status: zdrPreserved === null ? 'warn' : zdrPreserved ? 'pass' : 'fail',
          detail: zdrPreserved === null ? 'Missing enforcement evidence'
            : zdrPreserved ? 'Gateway confirmed ZDR enforcement' : 'Gateway reported ZDR was not enforced',
        });
      }

      const streaming = { id: 'streaming', name: 'SSE Streaming' };
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      let response: Response | undefined;
      try {
        const { signal } = controller;
        response = await fetchStreamHeaders(fetchFn, url, {
          method: 'POST', credentials: 'omit', headers: { ...authHeaders, Accept: 'text/event-stream' },
          body: JSON.stringify(doctorRequest(primaryProto, true)),
        }, signal);
        const errorText = response.status === 422
          ? (await readBoundedText(response, { signal, maxBytes: MAX_BODY_BYTES })).rawResponseBody : '';
        if (zdrRefusal(response, errorText)) {
          checks.push({ ...streaming, id: 'streaming-refusal', status: 'pass', detail: 'Streaming request failed closed (zdr_route_unavailable)' });
        } else {
          const enforced = response.headers.get(HEADER_WIRESEAL_ZDR_ENFORCED);
          if (response.ok) {
            if (enforced === 'false') zdrPreserved = false;
            checks.push({
              id: 'streaming-zdr', name: 'Stream ZDR',
              status: enforced === 'false' ? 'fail' : enforced === 'true' ? 'pass' : 'warn',
              detail: enforced === 'false' ? 'Not enforced' : enforced === 'true' ? 'Confirmed by gateway' : 'No enforcement evidence',
            });
          }
          const sse = response.headers.get('content-type')?.split(';', 1)[0]?.trim().toLowerCase() === 'text/event-stream';
          const swap = reportedSwap(response);
          const ok = response.ok && !swap && enforced !== 'false' && sse && await validStream(response, primaryProto, signal);
          checks.push({
            ...streaming, status: ok ? 'pass' : 'fail',
            detail: ok ? 'Received the protocol’s terminal event' : swap
              ? 'Gateway reported a silent model swap' : `HTTP ${response.status} without a valid stream`,
          });
        }
      } catch {
        checks.push({ ...streaming, status: 'fail', detail: 'Streaming probe timed out or failed' });
      } finally {
        clearTimeout(timer);
        if (response && !response.bodyUsed) void response.body?.cancel().catch(() => {});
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

export interface DoctorConfiguration {
  readonly matched: number;
  readonly warnings: number;
}

/** Fixed vocabulary only. Never serialize the diagnostic object, details or any URL. */
export function clientDoctorReport(result: ClientDoctorResult, configuration: DoctorConfiguration | null) {
  const status = (id: string) => result.checks.find(c => c.id === id)?.status ?? 'not_run';
  const live = (id: string) => result.mode === 'live' ? status(id) : 'not_run';
  const refused = live('zdr-refusal') === 'pass';
  const streamRefused = live('streaming-refusal') === 'pass';
  const attempted = refused || live('live-protocol') !== 'not_run';
  const enforcement = (id: string) => {
    switch (live(id)) {
      case 'pass': return 'confirmed';
      case 'fail': return 'failed';
      case 'warn': return 'unconfirmed';
      default: return 'not_run';
    }
  };
  const checkpoint = live('checkpoint-verification');
  return {
    schema: 'wireseal.doctor/v1', ok: result.ok, client: result.client, mode: result.mode,
    local: {
      target: status('gateway-url') === 'fail' ? 'fail' : 'pass',
      fixtures: status('protocol-support'), protocols: result.protocolsRequired,
      configuration: configuration && Number.isSafeInteger(configuration.matched) && Number.isSafeInteger(configuration.warnings)
        ? { matched: configuration.matched, warnings: configuration.warnings } : null,
    },
    live: {
      inference: attempted ? 'attempted' : live('live-auth') === 'fail' ? 'blocked' : 'not_run',
      protocol: attempted ? result.protocolsRequired[0] : null,
      health: live('gateway-discovery'), models: live('model-discovery'),
      completion: refused ? 'zdr_refused' : live('live-protocol'),
      streaming: streamRefused ? 'zdr_refused' : live('streaming'),
      zdr: refused ? 'refused' : enforcement('zdr-privacy'),
      streamZdr: streamRefused ? 'refused' : enforcement('streaming-zdr'),
    },
    verification: {
      checkpoint: checkpoint === 'pass' ? 'verified' : checkpoint === 'fail' ? 'failed'
        : checkpoint === 'warn' ? 'unavailable' : 'not_run',
      receipt: result.receiptVerified === true ? 'verified' : result.receiptVerified === false ? 'failed'
        : live('live-receipt') === 'not_run' ? 'not_run' : 'unavailable',
    },
  };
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
