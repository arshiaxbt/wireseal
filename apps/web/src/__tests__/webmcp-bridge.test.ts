// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, describe, expect, it, vi } from 'vitest';
import { exportPublicJwk, generateEd25519KeyPair, signReceipt } from '@wireseal/shared/crypto/receipt';
import { liveProofReceipt } from '@/lib/__tests__/live-proof-fixture';
import { resetClientJwksCacheForTests } from '@/lib/verify-client';
import { mountWebMcpTools } from '@/components/webmcp-bridge';

interface Tool {
  name: string;
  execute(input: Record<string, unknown>, context?: { signal: AbortSignal }): Promise<unknown>;
}

function mount() {
  const tools = new Map<string, Tool>();
  const signals: Array<AbortSignal | undefined> = [];
  vi.stubGlobal('document', { modelContext: {
    async registerTool(tool: Tool, options?: { signal: AbortSignal }) {
      tools.set(tool.name, tool);
      signals.push(options?.signal);
    },
  } });
  const dispose = mountWebMcpTools('https://gateway.test/')!;
  return {
    signals, dispose,
    call: (name: string, input: Record<string, unknown>, signal?: AbortSignal) =>
      tools.get(name)!.execute(input, signal ? { signal } : undefined),
  };
}

afterEach(() => {
  resetClientJwksCacheForTests();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('WebMCP transport and signed receipts', () => {
  const request = { prompt: 'hello' };
  const id = () => liveProofReceipt('google/gemini-helium', 'google-ai-studio').receiptId;

  it('rejects short IDs before dispatch', async () => {
    const send = vi.fn(async () => Response.json({}));
    vi.stubGlobal('fetch', send);
    expect(await mount().call('verify_receipt', { receipt_id: id().slice(0, 20) })).toMatchObject({ ok: false });
    expect(send).not.toHaveBeenCalled();
  });

  it('distinguishes an authentic, uncompacted receipt from an unverified or unrelated record', async () => {
    const keys = await generateEd25519KeyPair();
    const { signature: _signature, ...core } = liveProofReceipt('google/gemini-helium', 'google-ai-studio');
    const jwk = await exportPublicJwk(keys.publicKey, core.keyId);
    const signed = await signReceipt(core, keys.privateKey);
    let valid = true;
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      if (init?.redirect !== 'manual') throw new Error('Expected manual redirect handling');
      if (url === '/api/jwks') return Response.json({ keys: [jwk] });
      return Response.json(valid ? signed : { ...signed, latencyMs: (signed.latencyMs ?? 0) + 1 });
    });
    const { call } = mount();
    const args = { receipt_id: signed.receiptId };
    const result = await call('verify_receipt', args) as Record<string, unknown>;
    expect(result.ok).toBe(true);
    expect(result.signatureVerified).toBe(true);
    expect(result.inclusion).toBe('uncompacted');
    const receiptSpy = globalThis.fetch;
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
      if (url.endsWith('/checkpoint')) return new Response(null, { status: 503 });
      if (url.endsWith(signed.receiptId)) return Response.json({ ...signed, merkleIndex: 0 });
      return receiptSpy(url, init);
    });
    const unavailable = await call('verify_receipt', args) as Record<string, unknown>;
    expect([unavailable.ok, unavailable.signatureVerified, unavailable.inclusion]).toEqual([false, true, 'failed']);
    vi.stubGlobal('fetch', receiptSpy);
    const different = await call('verify_receipt', { receipt_id: id() }) as Record<string, unknown>;
    expect(different.ok).toBe(false);
    expect(different).not.toHaveProperty('receipt');
    valid = false;
    const modified = await call('verify_receipt', args) as Record<string, unknown>;
    expect(modified.ok).toBe(false);
    expect(modified.signatureVerified).toBe(false);
    expect(modified).not.toHaveProperty('receipt');
  });

  it.each(['verify_receipt', 'create_sandbox_completion'])('bounds %s while waiting for the response body', async (name) => {
    vi.useFakeTimers();
    const cancel = vi.fn();
    let started!: () => void;
    const dispatch = new Promise<void>((resolve) => { started = resolve; });
    vi.stubGlobal('fetch', async () => {
      started();
      return new Response(new ReadableStream({ cancel }));
    });
    const pending = mount().call(name, { ...request, receipt_id: id() });
    await dispatch;
    await vi.advanceTimersByTimeAsync(10_000);
    expect(cancel).toHaveBeenCalledOnce();
    expect(await pending).toMatchObject({ ok: false });
  });

  it.each([301, 307, 404, 503])('discards HTTP %i bodies and never follows a redirect', async (status) => {
    const cancel = vi.fn();
    const modes: unknown[] = [];
    vi.stubGlobal('fetch', async (_url: string, init?: RequestInit) => {
      modes.push(init?.redirect);
      return new Response(new ReadableStream({ cancel }), { status });
    });
    const { call } = mount();
    const receipt = await call('verify_receipt', { receipt_id: id() });
    expect(receipt).toMatchObject({ ok: false, status });
    expect(cancel).toHaveBeenCalledOnce();
    const completion = await call('create_sandbox_completion', request);
    expect(completion).toMatchObject({ ok: false, status });
    expect(cancel).toHaveBeenCalledTimes(2);
    expect(modes).toEqual(['manual', 'manual']);
  });

  it.each(['verify_receipt', 'create_sandbox_completion'])('limits the bytes read from %s', async (name) => {
    const cancel = vi.fn();
    vi.stubGlobal('fetch', async () => new Response(new ReadableStream({
      start(controller) { controller.enqueue(new Uint8Array(256 * 1024 + 1)); },
      cancel,
    })));
    const result = await mount().call(name, { ...request, receipt_id: id() });
    expect(cancel).toHaveBeenCalledOnce();
    expect(result).toMatchObject({ ok: false });
  });

  it.each(['{', 'null', '{}', '[]', '{"error":{}}'])('reports invalid successful JSON for both transports (%s)', async (text) => {
    vi.stubGlobal('fetch', async () => new Response(text));
    const { call } = mount();
    expect(await call('verify_receipt', { receipt_id: id() })).toMatchObject({ ok: false });
    expect(await call('create_sandbox_completion', request)).toMatchObject({ ok: false });
  });

  it('accepts a sandbox completion only with the sandbox marker and a chat choice', async () => {
    const reply = { sandbox: true, choices: [{ message: { role: 'assistant', content: 'ok' } }] };
    const results = [
      Response.json(reply),
      Response.json({ ...reply, choices: [] }, { headers: { 'X-Wireseal-Sandbox': 'true' } }),
      Response.json(reply, { headers: { 'X-Wireseal-Sandbox': 'true' } }),
    ];
    vi.stubGlobal('fetch', async () => results.shift()!);
    const { call } = mount();
    expect(await call('create_sandbox_completion', request)).toMatchObject({ ok: false });
    expect(await call('create_sandbox_completion', request)).toMatchObject({ ok: false });
    expect(await call('create_sandbox_completion', request)).toMatchObject({ ok: true, sandbox: true, response: reply });
  });
});

describe('WebMCP tool lifetime', () => {
  it('unregisters document tools on teardown without unregisterTool', () => {
    const { signals, dispose } = mount();
    expect(signals.length).toBeGreaterThan(0);
    expect(signals.every((signal) => signal?.aborted === false)).toBe(true);
    dispose();
    expect(signals.every((signal) => signal?.aborted)).toBe(true);
  });

  it('releases only the legacy names this mount successfully registered, once', () => {
    const names: string[] = [];
    const unregisterTool = vi.fn();
    vi.stubGlobal('document', { modelContext: {
      registerTool({ name }: Tool) {
        if (name === 'verify_receipt') throw new Error('Already registered');
        names.push(name);
      },
      unregisterTool,
    } });
    const dispose = mountWebMcpTools('https://gateway.test')!;
    dispose();
    dispose();
    expect(unregisterTool.mock.calls.map(([name]) => name)).toEqual(names);
  });

  it('observes asynchronous registration failures without abandoning later tools', () => {
    const rejected = Promise.reject<void>(new Error('Duplicate'));
    // Keep the test runner safe even on versions that ignore registerTool promises.
    void rejected.catch(() => undefined);
    const observe = vi.spyOn(rejected, 'catch');
    const names: string[] = [];
    vi.stubGlobal('document', { modelContext: {
      registerTool({ name }: Tool) {
        names.push(name);
        return names.length === 1 ? rejected : Promise.resolve();
      },
    } });
    mountWebMcpTools('https://gateway.test')!();
    expect(observe).toHaveBeenCalledOnce();
    expect(names).toContain('update_routing_preferences');
  });

  it('never sends a cancelled or disposed tool invocation', async () => {
    const send = vi.fn(async () => Response.json({}));
    vi.stubGlobal('fetch', send);
    const { call, dispose } = mount();
    const args = { prompt: 'hello' };
    expect(await call('create_sandbox_completion', args, AbortSignal.abort())).toMatchObject({ ok: false });
    dispose();
    expect(await call('create_sandbox_completion', args)).toMatchObject({ ok: false });
    expect(send).not.toHaveBeenCalled();
  });

  it.each(['dispose', 'cancel'])('stops in-flight requests on %s', async (step) => {
    const { call, dispose } = mount();
    const caller = new AbortController();
    let started!: () => void;
    const dispatch = new Promise<void>((resolve) => { started = resolve; });
    let signal: AbortSignal | undefined;
    vi.stubGlobal('fetch', (_url: string, init?: RequestInit) => {
      signal = init?.signal ?? undefined;
      started();
      return new Promise<Response>((_resolve, reject) => {
        signal?.addEventListener('abort', () => reject(new DOMException('Stopped', 'AbortError')), { once: true });
      });
    });
    const run = call('create_sandbox_completion', { prompt: 'hello' }, caller.signal).catch(() => ({ ok: false }));
    await dispatch;
    if (step === 'dispose') dispose();
    else caller.abort();
    expect(signal?.aborted).toBe(true);
    expect(await run).toMatchObject({ ok: false });
  });
});
