// SPDX-License-Identifier: Apache-2.0
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import type { Readable } from 'node:stream';
import { DEFAULT_API_BASE_URL, normalizeApiBaseUrl, type FetchLike } from '../lib/http.js';

export interface McpBridgeOptions {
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

/**
 * Reads `WIRESEAL_API_KEY` from a local `.env` file in `cwd` when neither `--api-key`
 * nor process env provides one. Never throws on missing/unreadable files.
 */
export function readApiKeyFromDotEnv(cwd: string): string | undefined {
  try {
    const envPath = join(cwd, '.env');
    const content = readFileSync(envPath, 'utf8');
    for (const rawLine of content.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#')) continue;
      const match = /^(?:export\s+)?WIRESEAL_API_KEY\s*=\s*(.+)$/.exec(line);
      if (!match?.[1]) continue;
      let val = match[1].trim();
      if (
        (val.startsWith('"') && val.endsWith('"')) ||
        (val.startsWith("'") && val.endsWith("'"))
      ) {
        val = val.slice(1, -1).trim();
      }
      if (val.length > 0) {
        return val;
      }
    }
  } catch {
    // No .env file present
  }
  return undefined;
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

function buildJsonRpcErrorLine(
  id: string | number | null,
  code: number,
  message: string,
  data?: unknown,
): string {
  return JSON.stringify({
    jsonrpc: '2.0',
    id,
    error: {
      code,
      message,
      ...(data !== undefined ? { data } : {}),
    },
  });
}

/**
 * Zero-dependency Node `readline` newline-delimited JSON-RPC 2.0 stdio bridge for `wireseal mcp`.
 * - Forwards every JSON-RPC request line to `POST ${gateway}/mcp` with optional `Authorization: Bearer <key>`.
 * - Writes STRICTLY single-line JSON-RPC 2.0 responses to `stdout`.
 * - Writes all diagnostics & transport errors exclusively to `stderr`.
 */
export async function runMcpBridge(options: McpBridgeOptions = {}): Promise<McpBridgeResult> {
  const env = options.env ?? process.env;
  const cwd = options.cwd ?? process.cwd();
  const fetchFn = options.fetchFn ?? globalThis.fetch;
  const input = options.input ?? process.stdin;
  const writeStdout = options.stdout ?? ((line: string) => process.stdout.write(`${line}\n`));
  const writeStderr = options.stderr ?? ((line: string) => process.stderr.write(`${line}\n`));

  const baseUrl = normalizeApiBaseUrl(
    options.gatewayUrl ?? env['WIRESEAL_API_URL'] ?? env['WIRESEAL_API_BASE'] ?? DEFAULT_API_BASE_URL,
  );
  const endpoint = baseUrl.endsWith('/mcp') ? baseUrl : `${baseUrl}/mcp`;
  const apiKey = resolveMcpApiKey({ apiKey: options.apiKey, env, cwd });

  writeStderr(
    `[wireseal-mcp] stdio bridge ready -> ${endpoint} (${apiKey ? 'authenticated' : 'public-only'})`,
  );

  const rl = createInterface({
    input,
    crlfDelay: Number.POSITIVE_INFINITY,
  });

  let messagesProcessed = 0;
  let errorsCount = 0;

  for await (const rawLine of rl) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;

    messagesProcessed++;

    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch (err) {
      errorsCount++;
      writeStderr(
        `[wireseal-mcp] invalid JSON on stdin: ${err instanceof Error ? err.message : String(err)}`,
      );
      writeStdout(buildJsonRpcErrorLine(null, -32700, 'Parse error: invalid JSON on stdin.'));
      continue;
    }

    if (!parsed || typeof parsed !== 'object') {
      errorsCount++;
      writeStderr('[wireseal-mcp] expected JSON-RPC 2.0 object or batch array on stdin');
      writeStdout(
        buildJsonRpcErrorLine(null, -32600, 'Invalid Request: expected JSON object or array.'),
      );
      continue;
    }

    const batchItems = Array.isArray(parsed) ? parsed : null;
    const isBatch = batchItems !== null;
    if (batchItems && batchItems.length === 0) {
      errorsCount++;
      writeStderr('[wireseal-mcp] empty JSON-RPC 2.0 batch array on stdin');
      writeStdout(
        buildJsonRpcErrorLine(null, -32600, 'Invalid Request: batch array must not be empty.'),
      );
      continue;
    }

    const isNotificationItem = (item: unknown): boolean => {
      if (!item || typeof item !== 'object' || Array.isArray(item)) return false;
      const obj = item as { id?: unknown; method?: unknown };
      return (
        typeof obj.method === 'string' &&
        (!Object.prototype.hasOwnProperty.call(obj, 'id') || obj.id === undefined)
      );
    };

    const batchRequestIds: Array<string | number | null> = [];
    let expectsResponse = false;
    let singleRpcId: string | number | null = null;

    if (batchItems) {
      for (const item of batchItems) {
        if (isNotificationItem(item)) continue;
        expectsResponse = true;
        const obj = item && typeof item === 'object' && !Array.isArray(item)
          ? (item as { id?: unknown })
          : null;
        const itemId =
          obj && (typeof obj.id === 'string' || typeof obj.id === 'number') ? obj.id : null;
        batchRequestIds.push(itemId);
      }
    } else {
      const msgObj = parsed as { id?: unknown };
      expectsResponse =
        Object.prototype.hasOwnProperty.call(msgObj, 'id') && msgObj.id !== undefined;
      singleRpcId =
        typeof msgObj.id === 'string' || typeof msgObj.id === 'number' ? msgObj.id : null;
    }

    const emitTransportError = (message: string): void => {
      if (!expectsResponse) return;
      if (isBatch) {
        const errorBatch = batchRequestIds.map((reqId) => ({
          jsonrpc: '2.0',
          id: reqId,
          error: { code: -32000, message },
        }));
        writeStdout(JSON.stringify(errorBatch));
      } else {
        writeStdout(buildJsonRpcErrorLine(singleRpcId, -32000, message));
      }
    };

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    };
    if (apiKey) {
      headers['Authorization'] = `Bearer ${apiKey}`;
    }

    try {
      const response = await fetchFn(endpoint, {
        method: 'POST',
        headers,
        body: trimmed,
      });

      const responseText = await response.text();

      // Notifications (or notification-only batches) that get 202/204 empty body produce no stdout line
      if (!expectsResponse && (response.status === 202 || response.status === 204 || !responseText.trim())) {
        continue;
      }

      if (!responseText.trim()) {
        errorsCount++;
        writeStderr(`[wireseal-mcp] gateway returned empty body (HTTP ${response.status})`);
        emitTransportError(`Gateway returned empty response (HTTP ${response.status}).`);
        continue;
      }

      try {
        const responseJson = JSON.parse(responseText) as unknown;
        if (expectsResponse) {
          writeStdout(JSON.stringify(responseJson));
        }
      } catch {
        errorsCount++;
        writeStderr(
          `[wireseal-mcp] non-JSON response from gateway (HTTP ${response.status}): ${responseText.slice(0, 200)}`,
        );
        emitTransportError(`Gateway returned non-JSON response (HTTP ${response.status}).`);
      }
    } catch (err) {
      errorsCount++;
      const errMsg = err instanceof Error ? err.message : String(err);
      writeStderr(`[wireseal-mcp] transport error forwarding to ${endpoint}: ${errMsg}`);
      emitTransportError(`Failed to reach Wireseal MCP gateway: ${errMsg}`);
    }
  }

  return {
    ok: errorsCount === 0,
    messagesProcessed,
    errorsCount,
  };
}
