// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, describe, expect, it, vi } from 'vitest';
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
  vi.useRealTimers();
  vi.unstubAllGlobals();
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
