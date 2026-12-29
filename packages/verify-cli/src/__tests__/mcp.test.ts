// SPDX-License-Identifier: Apache-2.0
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PassThrough, Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { runCli } from '../cli.js';
import { resolveMcpApiKey, runMcpBridge } from '../commands/mcp.js';

describe('wireseal mcp stdio JSON-RPC 2.0 bridge', () => {
  it('forwards newline-delimited JSON-RPC 2.0 messages to POST ${gateway}/mcp with Bearer auth and silences 202 notifications', async () => {
    const forwarded: Array<{ url: string; auth: string | null; body: string }> = [];
    const stdoutLines: string[] = [];
    const stderrLines: string[] = [];

    const inputLines = [
      JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }),
      JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }),
      JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'tools/list' }),
    ];

    const input = Readable.from([`${inputLines.join('\n')}\n`]);

    const result = await runMcpBridge({
      gatewayUrl: 'https://api.wireseal.dev',
      apiKey: 'wsl_live_cli_bridge_key',
      input,
      stdout: (line) => stdoutLines.push(line),
      stderr: (line) => stderrLines.push(line),
      fetchFn: async (url, init) => {
        const headers = new Headers(init?.headers);
        const body = String(init?.body ?? '');
        forwarded.push({
          url: String(url),
          auth: headers.get('authorization'),
          body,
        });
        const parsed = JSON.parse(body) as { id?: number; method: string };
        if (parsed.method === 'notifications/initialized') {
          return new Response(null, { status: 202 });
        }
        return new Response(
          JSON.stringify({
            jsonrpc: '2.0',
            id: parsed.id,
            result: { ok: true, method: parsed.method },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      },
    });

    expect(result.ok).toBe(true);
    expect(result.messagesProcessed).toBe(3);
    expect(result.errorsCount).toBe(0);
    expect(forwarded).toHaveLength(3);
    expect(forwarded.every((f) => f.url === 'https://api.wireseal.dev/mcp')).toBe(true);
    expect(forwarded.every((f) => f.auth === 'Bearer wsl_live_cli_bridge_key')).toBe(true);

    // Strictly 2 JSON-RPC response lines on stdout (notification produced zero stdout lines!)
    expect(stdoutLines).toHaveLength(2);
    expect(JSON.parse(stdoutLines[0]!)).toEqual({
      jsonrpc: '2.0',
      id: 1,
      result: { ok: true, method: 'initialize' },
    });
    expect(JSON.parse(stdoutLines[1]!)).toEqual({
      jsonrpc: '2.0',
      id: 2,
      result: { ok: true, method: 'tools/list' },
    });
    expect(stderrLines.some((line) => line.includes('[wireseal-mcp]'))).toBe(true);
  });

  it('emits structured JSON-RPC error lines on invalid stdin JSON and transport failures while keeping diagnostics on stderr', async () => {
    const stdoutLines: string[] = [];
    const stderrLines: string[] = [];

    const input = Readable.from([
      'not valid json\n',
      `${JSON.stringify({ jsonrpc: '2.0', id: 'req-9', method: 'ping' })}\n`,
    ]);

    const result = await runMcpBridge({
      gatewayUrl: 'https://api.wireseal.dev',
      input,
      stdout: (line) => stdoutLines.push(line),
      stderr: (line) => stderrLines.push(line),
      fetchFn: async () => {
        throw new Error('ECONNREFUSED');
      },
    });

    expect(result.ok).toBe(false);
    expect(result.errorsCount).toBe(2);
    expect(stdoutLines).toHaveLength(2);

    const parseErr = JSON.parse(stdoutLines[0]!) as { id: null; error: { code: number } };
    expect(parseErr.id).toBeNull();
    expect(parseErr.error.code).toBe(-32700);

    const transportErr = JSON.parse(stdoutLines[1]!) as {
      id: string;
      error: { code: number; message: string };
    };
    expect(transportErr.id).toBe('req-9');
    expect(transportErr.error.code).toBe(-32000);
    expect(transportErr.error.message).toContain('ECONNREFUSED');
    expect(stderrLines.some((line) => line.includes('ECONNREFUSED'))).toBe(true);
  });

  it('resolves API key from --api-key, WIRESEAL_API_KEY env, or local .env and works through runCli("mcp")', async () => {
    const tempDir = mkdtempSync(join(tmpdir(), 'wireseal-mcp-env-'));
    try {
      writeFileSync(join(tempDir, '.env'), 'WIRESEAL_API_KEY="wsl_live_from_dotenv"\n', 'utf8');

      expect(resolveMcpApiKey({ cwd: tempDir, env: {} })).toBe('wsl_live_from_dotenv');
      expect(
        resolveMcpApiKey({ cwd: tempDir, env: { WIRESEAL_API_KEY: 'wsl_live_from_env' } }),
      ).toBe('wsl_live_from_env');
      expect(
        resolveMcpApiKey({
          apiKey: 'wsl_live_from_flag',
          cwd: tempDir,
          env: { WIRESEAL_API_KEY: 'wsl_live_from_env' },
        }),
      ).toBe('wsl_live_from_flag');

      const out: string[] = [];
      const err: string[] = [];
      let seenAuth: string | null = null;
      let seenUrl = '';

      const exitCode = await runCli(['mcp', '--gateway', 'https://custom.wireseal.dev'], {
        stdout: (line) => out.push(line),
        stderr: (line) => err.push(line),
        stdin: Readable.from([`${JSON.stringify({ jsonrpc: '2.0', id: 42, method: 'ping' })}\n`]),
        cwd: tempDir,
        env: {},
        fetchFn: async (url, init) => {
          seenUrl = String(url);
          seenAuth = new Headers(init?.headers).get('authorization');
          return new Response(JSON.stringify({ jsonrpc: '2.0', id: 42, result: {} }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        },
      });

      expect(exitCode).toBe(0);
      expect(seenUrl).toBe('https://custom.wireseal.dev/mcp');
      expect(seenAuth).toBe('Bearer wsl_live_from_dotenv');
      expect(out).toHaveLength(1);
      expect(JSON.parse(out[0]!)).toEqual({ jsonrpc: '2.0', id: 42, result: {} });
    } finally {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('supports JSON-RPC 2.0 batch arrays (mixed responses, 202 notification-only batches, and -32600 for empty [])', async () => {
    const stdoutLines: string[] = [];
    const stderrLines: string[] = [];
    const forwardedBodies: string[] = [];

    const inputLines = [
      JSON.stringify([
        { jsonrpc: '2.0', id: 1, method: 'ping' },
        { jsonrpc: '2.0', method: 'notifications/initialized' },
        { jsonrpc: '2.0', id: 2, method: 'tools/list' },
      ]),
      JSON.stringify([
        { jsonrpc: '2.0', method: 'notifications/initialized' },
        { jsonrpc: '2.0', method: 'custom/noop' },
      ]),
      JSON.stringify([]),
    ];

    const result = await runMcpBridge({
      gatewayUrl: 'https://api.wireseal.dev',
      input: Readable.from([`${inputLines.join('\n')}\n`]),
      stdout: (line) => stdoutLines.push(line),
      stderr: (line) => stderrLines.push(line),
      fetchFn: async (_url, init) => {
        const body = String(init?.body ?? '');
        forwardedBodies.push(body);
        const batch = JSON.parse(body) as Array<{ id?: number; method: string }>;
        const responses = batch
          .filter((item) => item.id !== undefined)
          .map((item) => ({
            jsonrpc: '2.0',
            id: item.id,
            result: { method: item.method },
          }));
        if (responses.length === 0) {
          return new Response(null, { status: 202 });
        }
        return new Response(JSON.stringify(responses), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      },
    });

    expect(result.messagesProcessed).toBe(3);
    expect(result.errorsCount).toBe(1); // empty [] batch
    expect(forwardedBodies).toHaveLength(2); // empty [] rejected locally before HTTP

    // 2 stdout lines: mixed batch array response + -32600 error for empty [] (notification-only batch produced 0 stdout lines!)
    expect(stdoutLines).toHaveLength(2);
    expect(JSON.parse(stdoutLines[0]!)).toEqual([
      { jsonrpc: '2.0', id: 1, result: { method: 'ping' } },
      { jsonrpc: '2.0', id: 2, result: { method: 'tools/list' } },
    ]);
    const emptyErr = JSON.parse(stdoutLines[1]!) as { id: null; error: { code: number } };
    expect(emptyErr.id).toBeNull();
    expect(emptyErr.error.code).toBe(-32600);
  });

  it('tracks cancellation per request ID in JSON-RPC batches without aborting non-cancelled siblings, and aborts when all batch IDs are cancelled (Astra P2-11)', async () => {
    // 1. Partial batch cancellation: cancel id=1 while id=2 completes and delivers its response
    const stdoutPartial: string[] = [];
    const inputPartial = new PassThrough();
    let batchSignal: AbortSignal | undefined;
    let batchStarted!: () => void;
    const batchStartedPromise = new Promise<void>((resolve) => {
      batchStarted = resolve;
    });
    let releaseBatch!: () => void;
    const releaseBatchPromise = new Promise<void>((resolve) => {
      releaseBatch = resolve;
    });
    let cancelReceived!: () => void;
    const cancelReceivedPromise = new Promise<void>((resolve) => {
      cancelReceived = resolve;
    });

    const partialBridge = runMcpBridge({
      gatewayUrl: 'https://api.wireseal.dev',
      input: inputPartial,
      stdout: (line) => stdoutPartial.push(line),
      stderr: () => {},
      fetchFn: async (_url, init) => {
        const parsed = JSON.parse(String(init?.body ?? ''));
        if (!Array.isArray(parsed) && parsed.method === 'notifications/cancelled') {
          cancelReceived();
          return new Response(null, { status: 202 });
        }
        batchSignal = init?.signal ?? undefined;
        batchStarted();
        await releaseBatchPromise;
        return Response.json([
          { jsonrpc: '2.0', id: 1, result: { method: 'tools/call', cancelledButReturned: true } },
          { jsonrpc: '2.0', id: 2, result: { method: 'tools/list', ok: true } },
        ]);
      },
    });

    inputPartial.write(
      `${JSON.stringify([
        { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'slow' } },
        { jsonrpc: '2.0', id: 2, method: 'tools/list' },
      ])}\n`,
    );
    await batchStartedPromise;
    inputPartial.end(
      `${JSON.stringify({
        jsonrpc: '2.0',
        method: 'notifications/cancelled',
        params: { requestId: 1 },
      })}\n`,
    );
    await cancelReceivedPromise;
    // Shared transport MUST NOT be aborted because id=2 is still pending!
    expect(batchSignal?.aborted).toBe(false);
    releaseBatch();

    const partialResult = await partialBridge;
    expect(partialResult).toMatchObject({ ok: true, messagesProcessed: 2, errorsCount: 0 });
    expect(stdoutPartial).toHaveLength(1);
    expect(JSON.parse(stdoutPartial[0]!)).toEqual([
      { jsonrpc: '2.0', id: 2, result: { method: 'tools/list', ok: true } },
    ]);

    // 2. Full batch cancellation: cancelling ALL outstanding IDs in the batch aborts the shared transport
    const stdoutFull: string[] = [];
    const inputFull = new PassThrough();
    let fullSignal: AbortSignal | undefined;
    let fullBatchStarted!: () => void;
    const fullBatchStartedPromise = new Promise<void>((resolve) => {
      fullBatchStarted = resolve;
    });

    const fullBridge = runMcpBridge({
      gatewayUrl: 'https://api.wireseal.dev',
      input: inputFull,
      stdout: (line) => stdoutFull.push(line),
      stderr: () => {},
      fetchFn: async (_url, init) => {
        const parsed = JSON.parse(String(init?.body ?? ''));
        if (!Array.isArray(parsed) && parsed.method === 'notifications/cancelled') {
          return new Response(null, { status: 202 });
        }
        fullSignal = init?.signal ?? undefined;
        fullBatchStarted();
        return await new Promise<Response>((_, reject) => {
          init?.signal?.addEventListener('abort', () => reject(init.signal?.reason), {
            once: true,
          });
        });
      },
    });

    inputFull.write(
      `${JSON.stringify([
        { jsonrpc: '2.0', id: 'a', method: 'tools/call' },
        { jsonrpc: '2.0', id: 'b', method: 'tools/list' },
      ])}\n`,
    );
    await fullBatchStartedPromise;
    inputFull.write(
      `${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: 'a' } })}\n`,
    );
    await new Promise((r) => setTimeout(r, 15));
    expect(fullSignal?.aborted).toBe(false);
    inputFull.end(
      `${JSON.stringify({ jsonrpc: '2.0', method: 'notifications/cancelled', params: { requestId: 'b' } })}\n`,
    );

    const fullResult = await fullBridge;
    expect(fullSignal?.aborted).toBe(true);
    expect(fullResult).toMatchObject({ ok: true, messagesProcessed: 3, errorsCount: 0 });
    expect(stdoutFull).toEqual([]);
  });
});
