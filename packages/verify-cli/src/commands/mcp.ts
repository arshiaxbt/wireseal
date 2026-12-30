// SPDX-License-Identifier: Apache-2.0
import { createInterface } from 'node:readline';
import { setImmediate as yieldToIO } from 'node:timers/promises';
import type { Readable } from 'node:stream';
import { readBoundedText } from '@wireseal/shared';
import { readApiKeyFromDotEnv, resolveSavedApiKey } from '../lib/config.js';
import type { FetchLike } from '../lib/http.js';
import { readSseData } from '../lib/sse.js';

export { readApiKeyFromDotEnv };

export interface McpBridgeOptions {
  readonly homeDir?: string;
  readonly gatewayUrl?: string;
  readonly apiKey?: string;
  readonly cwd?: string;
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly input?: Readable;
  readonly stdout?: (line: string) => void;
  readonly stderr?: (line: string) => void;
  readonly fetchFn?: FetchLike;
}

export interface McpBridgeResult {
  readonly ok: boolean;
  readonly messagesProcessed: number;
  readonly errorsCount: number;
}

export function resolveMcpApiKey(options: {
  readonly apiKey?: string;
  readonly env?: Readonly<Record<string, string | undefined>>;
  readonly cwd?: string;
}): string | undefined {
  const direct = options.apiKey?.trim();
  if (direct) return direct;
  const fromEnv = options.env?.['WIRESEAL_API_KEY']?.trim();
  if (fromEnv) return fromEnv;
  if (options.cwd) {
    return readApiKeyFromDotEnv(options.cwd);
  }
  return undefined;
}

type RpcId = string | number | null;
type RpcObject = Record<string, unknown>;

function object(value: unknown): value is RpcObject {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function rpcId(value: unknown): value is RpcId {
  return typeof value === 'string' || typeof value === 'number' || value === null;
}

function rpcError(id: RpcId, code: number, message: string) {
  return { jsonrpc: '2.0', id, error: { code, message } };
}

function sessionError(error: unknown): boolean {
  const detail = object(error) ? [error.code, error.message, error.data].join(' ') : String(error);
  return /session.*(?:expired|invalid|missing|not[ _-]?found|closed|terminated)|(?:invalid|expired|unknown|missing).*session/i.test(detail);
}

interface Session {
  id?: string;
  version?: string;
}

interface Job {
  body: string;
  batch: boolean;
  ids: RpcId[];
  pendingIds: Set<RpcId>;
  cancelledIds: Set<RpcId>;
  initializeId?: RpcId;
  cancellation: boolean;
  controller: AbortController;
}

// Only locally authored diagnostics can be relayed verbatim to stderr and JSON-RPC.
class BridgeError extends Error {}

async function readReply(response: Response, signal: AbortSignal): Promise<unknown> {
  const { rawResponseBody } = await readBoundedText(response, {
    // Leave room for base64 media and the JSON-RPC envelope.
    maxBytes: response.ok ? 32 * 1024 * 1024 : 256 * 1024,
    signal,
  });
  return JSON.parse(rawResponseBody);
}

// Streamable HTTP can deliver server requests and notifications ahead of
// the response. Only a response may consume an outstanding client ID.
function validateMessage(value: unknown, pending: Set<RpcId>, stream: boolean): RpcObject {
  if (!object(value) || value.jsonrpc !== '2.0') throw new BridgeError('Invalid JSON-RPC envelope');
  if (stream && typeof value.method === 'string' && !('result' in value || 'error' in value) &&
      (!('id' in value) || rpcId(value.id))) return value;
  if ('method' in value || !rpcId(value.id) || !pending.has(value.id)) {
    throw new BridgeError('Unexpected JSON-RPC response ID');
  }
  if (('result' in value) === ('error' in value) ||
      ('error' in value && (!object(value.error) || !Number.isInteger(value.error.code) ||
        typeof value.error.message !== 'string'))) {
    throw new BridgeError('Invalid JSON-RPC result or error');
  }
  pending.delete(value.id);
  return value;
}

const MAX_IN_FLIGHT = 8;
const MAX_QUEUED = 128;

export async function runMcpBridge(options: McpBridgeOptions = {}): Promise<McpBridgeResult> {
  const fetchFn = options.fetchFn ?? globalThis.fetch;
  const input = options.input ?? process.stdin;
  const stdout = options.stdout ?? ((line: string) => process.stdout.write(line + '\n'));
  const stderr = options.stderr ?? ((line: string) => process.stderr.write(line + '\n'));
  const { apiBaseUrl, apiKey } = await resolveSavedApiKey({
    apiKey: options.apiKey, apiBaseUrl: options.gatewayUrl, env: options.env ?? process.env,
    cwd: options.cwd ?? process.cwd(), homeDir: options.homeDir,
  });
  const endpoint = apiBaseUrl.endsWith('/mcp') ? apiBaseUrl : apiBaseUrl + '/mcp';
  stderr('[wireseal-mcp] stdio bridge ready -> ' + new URL(endpoint).origin + (apiKey ? ' (authenticated)' : ' (public-only)'));

  let session: Session = {};
  let messagesProcessed = 0;
  let errorsCount = 0;
  const requests = new Map<RpcId, Job>();
  const queue: Job[] = [];
  const active = new Set<Promise<void>>();
  let initializing = false;

  function hasUncancelledPending(job: Job, pendingSet: ReadonlySet<RpcId> = job.pendingIds): boolean {
    for (const id of pendingSet) {
      if (!job.cancelledIds.has(id)) return true;
    }
    return false;
  }

  function cancelRequest(id: RpcId): void {
    const target = requests.get(id);
    if (!target) return;
    requests.delete(id);
    target.cancelledIds.add(id);
    if (!hasUncancelledPending(target) && !queue.includes(target)) {
      target.controller.abort();
    }
  }

  function fail(ids: RpcId[], batch: boolean, message: string, code = -32000) {
    if (!ids.length) return;
    errorsCount++;
    stderr('[wireseal-mcp] ' + message);
    const errors = ids.map((id) => rpcError(id, code, message));
    stdout(JSON.stringify(batch ? errors : errors[0]));
  }

  async function forward(job: Job) {
    const { signal } = job.controller;
    if (signal.aborted) return;
    if (job.cancelledIds.size) {
      if (!job.batch) return;
      // Remove only cancelled requests. A batch can also carry notifications or
      // client responses which must still be sent even when no calls remain.
      const items = (JSON.parse(job.body) as RpcObject[]).filter(item =>
        typeof item.method !== 'string' || !rpcId(item.id) || !job.cancelledIds.has(item.id));
      if (!items.length) return;
      job.body = JSON.stringify(items);
      job.ids = job.ids.filter(id => !job.cancelledIds.has(id));
      job.pendingIds = new Set(job.ids);
    }
    if (job.initializeId !== undefined && !job.cancelledIds.has(job.initializeId)) session = {};
    const sent = session;
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
    };
    if (apiKey) headers.Authorization = 'Bearer ' + apiKey;
    if (sent.id) headers['MCP-Session-Id'] = sent.id;
    if (sent.version) headers['MCP-Protocol-Version'] = sent.version;

    try {
      const response = await fetchFn(endpoint, {
        method: 'POST', headers, body: job.body, signal, redirect: 'manual',
      });
      if (signal.aborted) {
        void response.body?.cancel().catch(() => {});
        return;
      }
      if (!response.ok) {
        if (response.status === 404 || (response.status >= 300 && response.status < 400)) {
          if (response.status === 404 && session === sent) session = {};
          void response.body?.cancel().catch(() => {});
        } else {
          const body: unknown = await readReply(response, signal).catch(() => null);
          if (session === sent && object(body) && sessionError(body.error)) session = {};
        }
        throw new BridgeError('MCP gateway returned HTTP ' + response.status);
      }
      if (!job.ids.length) {
        void response.body?.cancel().catch(() => {});
        return;
      }

      const emit = (value: unknown, stream: boolean) => {
        if (signal.aborted) return;
        const batch = Array.isArray(value);
        if (!stream && batch !== job.batch) throw new BridgeError('Unexpected JSON-RPC batch shape');
        const items = batch ? value : [value];
        if (!items.length) throw new BridgeError('Empty JSON-RPC batch');
        // Validate the entire frame before forwarding it or consuming any IDs.
        const remaining = new Set(job.pendingIds);
        const messages = items.map((item) => validateMessage(item, remaining, stream));
        if (!stream && hasUncancelledPending(job, remaining)) {
          throw new BridgeError('Missing JSON-RPC batch response');
        }
        const deliverable: RpcObject[] = [];
        for (const msg of messages) {
          const isResponse = !('method' in msg) && rpcId(msg.id);
          const isCancelled = isResponse && job.cancelledIds.has(msg.id as RpcId);
          if (isResponse && requests.get(msg.id as RpcId) === job) {
            requests.delete(msg.id as RpcId);
          }
          if ('error' in msg) {
            if (!isCancelled) errorsCount++;
            if (session === sent && sessionError(msg.error)) session = {};
          } else if (
            !isCancelled &&
            job.initializeId !== undefined &&
            msg.id === job.initializeId &&
            object(msg.result)
          ) {
            const version = msg.result.protocolVersion;
            session = {
              id: response.headers.get('MCP-Session-Id')?.trim() || undefined,
              version: typeof version === 'string' ? version.trim() : undefined,
            };
          }
          if (!isCancelled) {
            deliverable.push(msg);
          }
        }
        job.pendingIds = remaining;
        if (deliverable.length > 0) {
          stdout(JSON.stringify(batch ? deliverable : deliverable[0]));
        }
      };

      if (response.headers.get('content-type')?.toLowerCase().includes('text/event-stream')) {
        if (!response.body) throw new BridgeError('Empty MCP event stream');
        for await (const data of readSseData(response.body, signal)) {
          if (!data.trim()) continue;
          emit(JSON.parse(data), true);
          if (!hasUncancelledPending(job)) {
            if (job.pendingIds.size > 0) job.controller.abort();
            break;
          }
        }
        if (hasUncancelledPending(job)) {
          throw new BridgeError('MCP stream ended without a matching response');
        }
      } else {
        emit(await readReply(response, signal), false);
      }
    } catch (err) {
      if (signal.aborted && !hasUncancelledPending(job)) return;
      const uncancelled = [...job.pendingIds].filter((id) => !job.cancelledIds.has(id));
      if (!uncancelled.length) return;
      const message = err instanceof SyntaxError ? 'Gateway returned invalid JSON'
        : err instanceof BridgeError ? err.message
        : err instanceof Error && /^(?:ECONNREFUSED|ECONNRESET|ETIMEDOUT|ENOTFOUND|EAI_AGAIN)$/.test(err.message)
          ? err.message : 'MCP gateway transport failed';
      fail(uncancelled, job.batch, message);
    }
  }

  function dispatch() {
    while (queue.length && !initializing) {
      // Reserve a transport slot for cancellation even at full concurrency.
      if (active.size >= MAX_IN_FLIGHT - (queue[0]!.cancellation ? 0 : 1)) return;
      const job = queue.shift()!;
      const startsSession = job.initializeId !== undefined && !job.cancelledIds.has(job.initializeId);
      initializing = startsSession;
      const task = forward(job).finally(() => {
        active.delete(task);
        for (const id of job.ids) {
          if (requests.get(id) === job) requests.delete(id);
        }
        if (startsSession) initializing = false;
        dispatch();
      });
      active.add(task);
    }
  }

  const lines = createInterface({ input, crlfDelay: Infinity });
  for await (const raw of lines) {
    const body = raw.trim();
    if (!body) continue;
    messagesProcessed++;
    let parsed: unknown;
    try {
      parsed = JSON.parse(body);
    } catch {
      fail([null], false, 'Parse error: invalid JSON on stdin.', -32700);
      continue;
    }
    const batch = Array.isArray(parsed);
    const items: unknown[] = Array.isArray(parsed) ? parsed : [parsed];
    if (!items.length || !items.every(object)) {
      fail([null], false, 'Invalid Request: expected an object or nonempty batch.', -32600);
      continue;
    }
    const ids: RpcId[] = [];
    const cancellations: RpcId[] = [];
    let initializeId: RpcId | undefined;
    for (const item of items) {
      if (item.method === 'notifications/cancelled' && object(item.params) && rpcId(item.params.requestId)) {
        cancellations.push(item.params.requestId);
      }
      if (typeof item.method === 'string' && rpcId(item.id)) {
        ids.push(item.id);
        if (item.method === 'initialize') initializeId = item.id;
      }
    }
    if (new Set(ids).size !== ids.length || ids.some((id) => requests.has(id))) {
      errorsCount++;
      stderr('[wireseal-mcp] Duplicate outstanding JSON-RPC ID.');
      const errors = ids.map((id) => rpcError(id, -32600, 'Duplicate outstanding JSON-RPC ID.'));
      if (errors.length) stdout(JSON.stringify(batch ? errors : errors[0]));
      continue;
    }
    const job: Job = {
      body,
      batch,
      ids,
      pendingIds: new Set(ids),
      cancelledIds: new Set(),
      initializeId,
      controller: new AbortController(),
      cancellation: cancellations.length > 0,
    };
    if (queue.length >= MAX_QUEUED + (job.cancellation ? MAX_IN_FLIGHT : 0)) {
      fail(job.ids, batch, 'MCP bridge queue full.');
      continue;
    }
    for (const id of job.ids) requests.set(id, job);
    if (job.cancellation) queue.unshift(job);
    else queue.push(job);
    for (const cancelledId of cancellations) cancelRequest(cancelledId);
    dispatch();
    // Give ready HTTP completions a turn without ever blocking stdin on them.
    await yieldToIO();
  }
  while (active.size) await Promise.all(active);
  return { ok: errorsCount === 0, messagesProcessed, errorsCount };
}
