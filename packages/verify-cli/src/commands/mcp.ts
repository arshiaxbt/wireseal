// SPDX-License-Identifier: Apache-2.0
import { createInterface } from 'node:readline';
import { setImmediate as yieldToIO } from 'node:timers/promises';
import type { Readable } from 'node:stream';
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
  initializeId?: RpcId;
  cancellation: boolean;
  controller: AbortController;
}

// Streamable HTTP can deliver server requests and notifications ahead of
// the response. Only a response may consume an outstanding client ID.
function validateMessage(value: unknown, pending: Set<RpcId>, stream: boolean): RpcObject {
  if (!object(value) || value.jsonrpc !== '2.0') throw new Error('Invalid JSON-RPC envelope');
  if (stream && typeof value.method === 'string' && !('result' in value || 'error' in value) &&
      (!('id' in value) || rpcId(value.id))) return value;
  if ('method' in value || !rpcId(value.id) || !pending.has(value.id)) {
    throw new Error('Unexpected JSON-RPC response ID');
  }
  if (('result' in value) === ('error' in value) ||
      ('error' in value && (!object(value.error) || !Number.isInteger(value.error.code) ||
        typeof value.error.message !== 'string'))) {
    throw new Error('Invalid JSON-RPC result or error');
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
  stderr('[wireseal-mcp] stdio bridge ready -> ' + endpoint + (apiKey ? ' (authenticated)' : ' (public-only)'));

  let session: Session = {};
  let messagesProcessed = 0;
  let errorsCount = 0;
  const requests = new Map<RpcId, AbortController>();
  const queue: Job[] = [];
  const active = new Set<Promise<void>>();
  let initializing = false;

  function fail(ids: RpcId[], batch: boolean, message: string, code = -32000) {
    errorsCount++;
    stderr('[wireseal-mcp] ' + message);
    const errors = ids.map((id) => rpcError(id, code, message));
    if (errors.length) stdout(JSON.stringify(batch ? errors : errors[0]));
  }

  async function forward(job: Job) {
    const { signal } = job.controller;
    if (signal.aborted) return;
    if (job.initializeId !== undefined) session = {};
    const sent = session;
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'application/json, text/event-stream',
    };
    if (apiKey) headers.Authorization = 'Bearer ' + apiKey;
    if (sent.id) headers['MCP-Session-Id'] = sent.id;
    if (sent.version) headers['MCP-Protocol-Version'] = sent.version;

    let pending = new Set(job.ids);
    try {
      const response = await fetchFn(endpoint, {
        method: 'POST', headers, body: job.body, signal, redirect: 'manual',
      });
      if (signal.aborted) return;
      if (!response.ok) {
        if (response.status === 404) {
          if (session === sent) session = {};
          void response.body?.cancel().catch(() => {});
        } else {
          const body: unknown = await response.json().catch(() => null);
          if (session === sent && object(body) && sessionError(body.error)) session = {};
        }
        throw new Error('MCP gateway returned HTTP ' + response.status);
      }
      if (!job.ids.length) {
        void response.body?.cancel().catch(() => {});
        return;
      }

      const emit = (value: unknown, stream: boolean) => {
        if (signal.aborted) return;
        const batch = Array.isArray(value);
        if (!stream && batch !== job.batch) throw new Error('Unexpected JSON-RPC batch shape');
        const items = batch ? value : [value];
        if (!items.length) throw new Error('Empty JSON-RPC batch');
        // Validate the entire frame before forwarding it or consuming any IDs.
        const remaining = new Set(pending);
        const messages = items.map((item) => validateMessage(item, remaining, stream));
        if (!stream && remaining.size) throw new Error('Missing JSON-RPC batch response');
        for (const msg of messages) {
          if ('error' in msg) {
            errorsCount++;
            if (session === sent && sessionError(msg.error)) session = {};
          } else if (job.initializeId !== undefined && msg.id === job.initializeId && object(msg.result)) {
            const version = msg.result.protocolVersion;
            session = {
              id: response.headers.get('MCP-Session-Id')?.trim() || undefined,
              version: typeof version === 'string' ? version.trim() : undefined,
            };
          }
        }
        pending = remaining;
        stdout(JSON.stringify(value));
      };

      if (response.headers.get('content-type')?.toLowerCase().includes('text/event-stream')) {
        if (!response.body) throw new Error('Empty MCP event stream');
        for await (const data of readSseData(response.body, signal)) {
          if (!data.trim()) continue;
          emit(JSON.parse(data), true);
          if (!pending.size) break;
        }
        if (pending.size) throw new Error('MCP stream ended without a matching response');
      } else {
        emit(await response.json(), false);
      }
    } catch (err) {
      if (signal.aborted) return;
      const message = err instanceof SyntaxError ? 'Gateway returned invalid JSON'
        : err instanceof Error ? err.message : String(err);
      fail([...pending], job.batch, message);
    }
  }

  function dispatch() {
    while (queue.length && !initializing) {
      // Reserve a transport slot for cancellation even at full concurrency.
      if (active.size >= MAX_IN_FLIGHT - (queue[0]!.cancellation ? 0 : 1)) return;
      const job = queue.shift()!;
      initializing = job.initializeId !== undefined;
      const task = forward(job).finally(() => {
        active.delete(task);
        for (const id of job.ids) {
          if (requests.get(id) === job.controller) requests.delete(id);
        }
        if (job.initializeId !== undefined) initializing = false;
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
    const job: Job = { body, batch, ids: [], controller: new AbortController(), cancellation: false };
    for (const item of items) {
      if (item.method === 'notifications/cancelled' && object(item.params) && rpcId(item.params.requestId)) {
        requests.get(item.params.requestId)?.abort();
        job.cancellation = true;
      }
      if (typeof item.method === 'string' && rpcId(item.id)) {
        job.ids.push(item.id);
        if (item.method === 'initialize') job.initializeId = item.id;
      }
    }
    if (new Set(job.ids).size !== job.ids.length || job.ids.some((id) => requests.has(id))) {
      fail(job.ids, batch, 'Duplicate outstanding JSON-RPC ID.', -32600);
      continue;
    }
    if (queue.length >= MAX_QUEUED + (job.cancellation ? MAX_IN_FLIGHT : 0)) {
      fail(job.ids, batch, 'MCP bridge queue full.');
      continue;
    }
    for (const id of job.ids) requests.set(id, job.controller);
    if (job.cancellation) queue.unshift(job);
    else queue.push(job);
    dispatch();
    // Give ready HTTP completions a turn without ever blocking stdin on them.
    await yieldToIO();
  }
  while (active.size) await Promise.all(active);
  return { ok: errorsCount === 0, messagesProcessed, errorsCount };
}
