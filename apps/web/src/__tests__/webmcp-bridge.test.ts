// SPDX-License-Identifier: AGPL-3.0-only
import { afterEach, describe, expect, it, vi } from 'vitest';
import { exportPublicJwk, generateEd25519KeyPair, signReceipt } from '@wireseal/shared/crypto/receipt';
import { liveProofReceipt } from '@/lib/__tests__/live-proof-fixture';
import { resetClientJwksCacheForTests } from '@/lib/verify-client';
import { ALL_MODELS, PROVIDER_METADATA, SEMANTIC_ALIASES } from '@wireseal/shared/models';
import { MEDIA_MODELS, MEDIA_SEMANTIC_ALIASES } from '@wireseal/shared/media-models';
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

describe('WebMCP quota estimates', () => {
  it('uses the same request-weighted ZDR share and account limits as the portal', async () => {
    const { call } = mount();
    const providers = ['openrouter', 'cloudflare-workers-ai', 'openrouter'];
    const requests = PROVIDER_METADATA.openrouter.estimatedDailyRequests;
    const strict = PROVIDER_METADATA['cloudflare-workers-ai'].estimatedDailyRequests * 2;
    const tokens =
      PROVIDER_METADATA.openrouter.estimatedDailyTokens +
      PROVIDER_METADATA['cloudflare-workers-ai'].estimatedDailyTokens * 2;
    expect(await call('calculate_free_quota', { providers, keys_per_provider: 2 })).toMatchObject({
      estimatedDailyRequests: requests + strict,
      estimatedDailyTokens: tokens,
      zdrSharePct: Math.round(100 * strict / (requests + strict)),
    });
  });
  it.each([0.5, 0, 20])('rejects invalid key count %s', async (count) => {
    expect(await mount().call('calculate_free_quota', { keys_per_provider: count })).toMatchObject({ ok: false });
  });
});

describe('Browser integration handoff', () => {
  const available = ALL_MODELS.find((m) =>
    m.id.endsWith(':free') && m.routes.some((r) => r.privacyPolicy === 'zdr'))!;

  it.each(['curl', 'claude-code', 'python', 'cline', 'opencode'])(
    'carries the same strict selection into %s and key setup without duplicate modifiers', async (client) => {
      const { call } = mount();
      const model = available.id + ':zdr:redact';
      const result = await call('get_integration_snippet', {
        client, model_id: available.id + ':ZDR:redact', zdr: true, redact: true,
      }) as { model: string; snippet: string; keysUrl: string };
      expect(result.model).toBe(model);
      expect(result.snippet.includes(model)).toBe(true);
      expect(result.snippet.includes('WIRESEAL_API_KEY')).toBe(true);
      const handoff = new URL(result.keysUrl);
      expect(handoff.searchParams.get('model')).toBe(model);
      expect(handoff.searchParams.get('zdr')).toBe('1');
    },
  );

  it('keeps strict selection from the first inline step when adding flags to a chain', async () => {
    const { call } = mount();
    const result = await call('get_integration_snippet', {
      client: 'python', model_id: available.id + ':ZDR,wireseal/auto', redact: true,
    }) as { model: string; keysUrl: string };
    expect(result.model).toBe(available.id + ',wireseal/auto:zdr:redact');
    expect(new URL(result.keysUrl).searchParams.get('zdr')).toBe('1');
  });

  it.each(['wireseal/image', 'wireseal/embed', 'fish-audio/s3-pro-free'])(
    'directs %s to the media setup guide instead of suggesting a chat call', async (model) => {
      const { call } = mount();
      const result = await call('get_integration_snippet', {
        client: 'curl', model_id: model, redact: true,
      }) as { ok: boolean; setupUrl: string };
      expect(result.ok).toBe(false);
      expect(result).not.toHaveProperty('snippet');
      expect(new URL(result.setupUrl).searchParams.get('model')).toBe(model + ':redact');
    },
  );

  it.each([{ zdr: 'true' }, { model_id: ':zdr' }, { client: 'unknown' },
    { model_id: 'wireseal/auto:zdr:online' }, { model_id: 'invalid model' }])(
    'rejects inconsistent setup choices %# before emitting a command', async (options) => {
      const { call } = mount();
      const result = await call('get_integration_snippet', { client: 'curl', ...options });
      expect(result).toMatchObject({ ok: false });
      expect(result).not.toHaveProperty('snippet');
    },
  );
});

describe('WebMCP catalog and setup', () => {
  const catalog = [...ALL_MODELS, ...MEDIA_MODELS];
  const mixed = catalog.filter((m) =>
    m.routes.some((r) => r.privacyPolicy === 'zdr') && m.routes.some((r) => r.privacyPolicy !== 'zdr'));

  it('resolves every canonical ID including upstream :free and exact media endpoints', async () => {
    const { call } = mount();
    for (const entry of catalog) {
      const result = await call('get_model_details', { model_id: entry.id });
      expect(result, entry.id).toMatchObject({
        ok: true, model: {
          id: entry.id,
          apiEndpoint: 'https://gateway.test' + ('endpoint' in entry ? entry.endpoint : '/v1/chat/completions'),
        },
      });
    }
  });

  it('resolves every semantic alias from the shared catalog and hands off the exact alias', async () => {
    const { call } = mount();
    for (const entry of [...SEMANTIC_ALIASES, ...MEDIA_SEMANTIC_ALIASES]) {
      const result = await call('get_model_details', { model_id: entry.id }) as { model: { setupUrl: string } };
      expect(result, entry.id).toMatchObject({
        ok: true, model: {
          id: entry.id, targetModelId: entry.targetModelId,
          apiEndpoint: 'https://gateway.test' + ('endpoint' in entry ? entry.endpoint : '/v1/chat/completions'),
        },
      });
      expect(new URL(result.model.setupUrl).searchParams.get('model')).toBe(entry.id);
    }
  });

  it('keeps strict and mixed search, detail, and setup choices consistent', async () => {
    const { call } = mount();
    expect(mixed.length).toBeGreaterThan(0);
    for (const entry of mixed) {
      const providers = entry.routes.filter((r) => r.privacyPolicy === 'zdr').map((r) => r.provider);
      const relaxed = await call('search_free_models', { query: entry.id });
      expect(relaxed).toMatchObject({ matches: expect.arrayContaining([
        expect.objectContaining({ id: entry.id, zdr: false, zdrSupported: true }),
      ]) });
      for (const input of [{ query: entry.id, zdr_only: true }, { query: entry.id + ':ZDR' }]) {
        const strict = await call('search_free_models', input);
        expect(strict).toMatchObject({ matches: expect.arrayContaining([
          expect.objectContaining({ id: entry.id + ':zdr', providers, zdr: true }),
        ]) });
      }
      const selected = entry.id + ':zdr:redact';
      const result = await call('get_model_details', { model_id: entry.id + ':ZDR:redact' }) as {
        model: { routes: Array<{ provider: string }>; id: string; setupUrl: string };
      };
      expect(result.model.routes.map((r) => r.provider)).toEqual(providers);
      expect(result.model.id).toBe(selected);
      expect(new URL(result.model.setupUrl).searchParams.get('model')).toBe(selected);
    }
  });

  it('retains the strict requirement when no matching route exists', async () => {
    const { call } = mount();
    const ineligible = catalog.find((m) => !m.routes.some((r) => r.privacyPolicy === 'zdr'))!;
    expect(await call('get_model_details', { model_id: ineligible.id + ':zdr' })).toMatchObject({ ok: false, status: 422 });
    expect(await call('get_model_details', { model_id: ineligible.id + ':unknown' })).toMatchObject({ ok: false });
  });

  it.each(['search_free_models', 'compare_providers'])('rejects ambiguous %s privacy filters', async (name) => {
    const { call } = mount();
    expect(await call(name, { zdr_only: 'true' })).toMatchObject({ ok: false });
  });

  it('does not present unrelated strict providers for a non-ZDR provider query', async () => {
    const { call } = mount();
    expect(await call('search_free_models', { query: 'openrouter', zdr_only: true }))
      .toMatchObject({ matches: [], totalMatched: 0 });
  });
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
