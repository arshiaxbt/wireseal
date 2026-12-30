// SPDX-License-Identifier: Apache-2.0
import { describe, expect, it, vi } from 'vitest';
import {
  buildJwks,
  computeMerkleRoot,
  exportPublicJwk,
  generateEd25519KeyPair,
  generateReceiptId,
  HEADER_WIRESEAL_PERSIST_RECEIPT,
  HEADER_WIRESEAL_MODEL_SERVED,
  HEADER_WIRESEAL_SIGNATURE,
  HEADER_WIRESEAL_SILENT_SWAP,
  HEADER_WIRESEAL_UPSTREAM_PROVIDER,
  HEADER_WIRESEAL_RECEIPT_ID,
  HEADER_WIRESEAL_ZDR_ENFORCED,
  HEADER_WIRESEAL_ZDR_ONLY,
  hashLeaf,
  sha256Hex,
  signCheckpoint,
  signReceipt,
  type WiresealReceiptPayload,
} from '@wireseal/shared';
import {
  runClientDoctor,
  SUPPORTED_DOCTOR_CLIENTS,
} from '../commands/doctor-client.js';
import { runCli } from '../run-cli.js';
import type { FetchLike } from '../lib/http.js';

const FAKE_KEY = 'wsl_live_' + 'doctor_client_' + 'secret_123';

const requestText = JSON.stringify({
  model: 'wireseal/fast:zdr', max_tokens: 16,
  messages: [{ role: 'user', content: 'Reply with ok.' }], stream: false,
});
const reply = { id: 'msg_1', type: 'message', content: [{ type: 'text', text: 'ok' }] };

async function makeFixture(overrides: Partial<WiresealReceiptPayload> = {}) {
  const kp = await generateEd25519KeyPair(true);
  const kid = 'wireseal-doctor-kid-1';
  const jwk = await exportPublicJwk(kp.publicKey, kid);
  const jwks = buildJwks([jwk]);
  const root = await computeMerkleRoot([await hashLeaf('doctor-leaf')]);
  const cp = await signCheckpoint(
    { origin: 'wireseal.dev/transparency/v1', treeSize: 7, rootHash: root },
    kp.privateKey,
    kid,
  );
  const payload: WiresealReceiptPayload = {
    version: '1',
    receiptId: generateReceiptId(),
    issuedAt: '2026-12-29T23:30:00.000Z',
    keyId: kid,
    modelRequested: 'wireseal/fast:zdr',
    modelServed: 'google/gemma-4-31b-it:free',
    upstreamProvider: 'cloudflare-workers-ai',
    upstreamRequestId: 'req-doc-1',
    proofTier: 'T1-Audited',
    quotaSource: 'byok',
    stream: false,
    requestSha256: await sha256Hex(requestText),
    responseSha256: await sha256Hex(JSON.stringify(reply)),
    promptTokens: 5,
    completionTokens: 2,
    ttftMs: 12,
    latencyMs: 30,
    zdrEnforced: true,
    ...overrides,
  };
  const receipt = await signReceipt(payload, kp.privateKey);
  return { jwks, cpNote: cp.note, receipt };
}

describe('wireseal doctor --client / --live (Idea #5)', () => {
  it('keeps deadlines through the body and never waits on transport cleanup', async () => {
    vi.useFakeTimers();
    try {
      const cancel = vi.fn(() => new Promise<void>(() => {}));
      const fetchFn = vi.fn<FetchLike>(async input => {
        if (String(input).endsWith('/v1/models')) return new Promise<Response>(() => {});
        return new Response(new ReadableStream({ cancel }));
      });
      const result = runClientDoctor({ live: true, timeoutMs: 100, fetchFn });
      await vi.advanceTimersByTimeAsync(350);
      expect(fetchFn).toHaveBeenCalledTimes(3);
      expect(cancel).toHaveBeenCalledTimes(2);
      expect((await result).ok).toBe(false);
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('supports all 5 target clients offline-first with zero keys, tokens, or local paths in output', async () => {
    for (const client of SUPPORTED_DOCTOR_CLIENTS) {
      const out: string[] = [];
      const err: string[] = [];
      const code = await runCli(
        ['doctor', '--client', client, '--json'],
        {
          stdout: (line) => out.push(line),
          stderr: (line) => err.push(line),
          homeDir: '/home/private-user',
          cwd: '/srv/secret-repo',
          env: { WIRESEAL_API_KEY: FAKE_KEY, NO_COLOR: '1' },
        },
      );
      expect(code).toBe(0);
      expect(err).toEqual([]);
      const raw = out.join('\n');
      expect(raw).not.toContain(FAKE_KEY);
      expect(raw).not.toContain('/home/private-user');
      expect(raw).not.toContain('/srv/secret-repo');
      const parsed = JSON.parse(raw) as Awaited<ReturnType<typeof runClientDoctor>>;
      expect(parsed.ok).toBe(true);
      expect(parsed.mode).toBe('offline');
      expect(parsed.client).toBe(client);
      expect(parsed.mcpTransportNote).toMatch(/Streamable HTTP|stdio/i);
      expect(parsed.checks.some((c) => c.id === 'protocol-support' && c.status === 'pass')).toBe(true);
      expect(parsed.checks.some((c) => c.id === 'streaming' && c.status === 'pass')).toBe(true);
      expect(parsed.checks.some((c) => c.id === 'tool-call' && c.status === 'pass')).toBe(true);
      expect(parsed.checks.some((c) => c.id === 'zdr-privacy' && c.status === 'pass')).toBe(true);
      expect(parsed.shareableSummary).toContain(`client=${client}`);
    }
  });

  it('fails the offline fixtures when the local runtime cannot decode SSE', async () => {
    const output: string[] = [];
    const fetchFn = vi.fn<FetchLike>();
    vi.stubGlobal('TextDecoder', class { decode() { return ''; } });
    try {
      const code = await runCli(['doctor', '--report', '--client', 'grok-build'], {
        env: {}, fetchFn, stdout: line => output.push(line), stderr: () => { throw new Error('unexpected stderr'); },
      });
      expect(fetchFn).not.toHaveBeenCalled();
      expect(code).toBe(1);
      expect(JSON.parse(output.join(''))).toMatchObject({
        ok: false, local: { fixtures: 'fail' }, live: { inference: 'not_run' },
        verification: { receipt: 'not_run' },
      });
    } finally { vi.unstubAllGlobals(); }
  });

  it.each(SUPPORTED_DOCTOR_CLIENTS)('emits a deterministic, offline report for %s with no free-form data', async client => {
    const fetchFn = vi.fn<FetchLike>();
    const output: string[] = [];
    const hidden = crypto.randomUUID();
    for (const json of [[], ['--json']]) {
      const code = await runCli(['doctor', '--report', '--client', client, '--key', FAKE_KEY,
        '--url', 'https://private.test/' + hidden, ...json], {
        env: {}, stdout: line => output.push(line), stderr: () => { throw new Error('unexpected stderr'); }, fetchFn,
      });
      expect(code).toBe(0);
    }
    expect(fetchFn).not.toHaveBeenCalled();
    expect(output[0] === output[1]).toBe(true);
    expect([FAKE_KEY, 'https:', 'private.test', hidden, 'authorization', 'ping', 'Reply with', 'prompt']
      .some(value => output.join('').includes(value))).toBe(false);
    const report = JSON.parse(output[0]!);
    expect(report).toEqual({
      schema: 'wireseal.doctor/v1', ok: true, client, mode: 'offline',
      local: { target: 'pass', fixtures: 'pass', protocols: expect.any(Array), configuration: null },
      live: { inference: 'not_run', protocol: null, health: 'not_run', models: 'not_run',
        completion: 'not_run', streaming: 'not_run', zdr: 'not_run', streamZdr: 'not_run' },
      verification: { checkpoint: 'not_run', receipt: 'not_run' },
    });
  });

  it.each(['false', '0'])('never sends a probe for ambiguous --live %s', async value => {
    const output: string[] = [];
    let requests = 0;
    const code = await runCli(['doctor', '--report', '--live', value, '--key', FAKE_KEY], {
      env: {}, stdout: line => output.push(line), stderr: line => output.push(line),
      fetchFn: async () => { requests++; return new Response(null, { status: 503 }); },
    });
    expect(requests).toBe(0);
    expect(code).toBe(1);
    expect(JSON.parse(output.join(''))).toEqual({ schema: 'wireseal.doctor/v1', ok: false, error: 'invalid_arguments' });
  });

  it.each(['--client', '--live', '--report'])('uses only fixed output for invalid %s in report mode', async flag => {
    const output: string[] = [];
    const fetchFn = vi.fn<FetchLike>();
    const hidden = crypto.randomUUID();
    const code = await runCli(['doctor', '--report', flag + '=' + hidden], {
      env: {}, stdout: line => output.push(line), stderr: line => output.push(line), fetchFn,
    });
    expect(code).toBe(1);
    expect(output.join('').includes(hidden)).toBe(false);
    expect(JSON.parse(output.join(''))).toEqual({ schema: 'wireseal.doctor/v1', ok: false, error: 'invalid_arguments' });
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it.each(['verified', 'missing', 'lookup-error', 'lookup-unenforced', 'invalid', 'refused', 'partial', 'no-enforcement'])(
    'separates authorization, completion, stream, ZDR and signature evidence (%s)', async mode => {
      const { jwks, cpNote, receipt } = await makeFixture({
        ...(mode === 'invalid' && { requestSha256: await sha256Hex('other request') }),
      });
      const output: string[] = [];
      const marker = crypto.randomUUID();
      const fetchFn: FetchLike = async (target, init) => {
        const path = new URL(String(target)).pathname;
        if (path.endsWith('/health')) return Response.json({ ok: true });
        if (path.endsWith('jwks.json')) return Response.json(jwks);
        if (path.endsWith('/checkpoint')) return new Response(cpNote);
        if (path.endsWith('/models')) return Response.json({ data: [{ id: marker }] });
        if (path.includes('/receipts/') && mode.startsWith('lookup-')) throw new Error(marker);
        if (path.includes('/receipts/')) return Response.json({ receipt });
        if (mode === 'refused') return Response.json({ error: {
          message: marker, code: 'zdr_route_unavailable',
        } }, { status: 422 });
        if (JSON.parse(String(init?.body)).stream) {
          const start = 'data: {"type":"message_start"}\n\n';
          const stop = 'data: {"type":"message_stop"}\n\n';
          return new Response(start + (mode === 'partial' ? '' : stop), {
            headers: { 'Content-Type': 'text/event-stream',
              ...(mode !== 'no-enforcement' && { [HEADER_WIRESEAL_ZDR_ENFORCED]: 'true' }) },
          });
        }
        return Response.json(reply, { headers: {
          'X-Private': marker, [HEADER_WIRESEAL_ZDR_ENFORCED]: String(mode !== 'lookup-unenforced'),
          ...(mode !== 'missing' && { [HEADER_WIRESEAL_RECEIPT_ID]: receipt.receiptId }),
        } });
      };
      const code = await runCli(['doctor', '--client', 'claude-code', '--url', 'https://site.test/' + marker,
        '--live', '--report', '--key', FAKE_KEY], {
        fetchFn, env: {}, stdout: line => output.push(line), stderr: line => output.push(line),
      });
      const text = output.join('');
      expect([FAKE_KEY, marker, 'site.test', 'X-Private', receipt.receiptId, receipt.signature,
        'Reply with', 'hello', 'authorization:', 'msg_1'].some(value => text.includes(value))).toBe(false);
      const report = JSON.parse(text);
      expect(code).toBe(['invalid', 'partial', 'lookup-error', 'lookup-unenforced'].includes(mode) ? 1 : 0);
      expect(report.live).toEqual({
        inference: 'attempted', protocol: 'messages', health: 'pass', models: 'pass',
        completion: mode === 'refused' ? 'zdr_refused' : 'pass',
        streaming: mode === 'refused' ? 'zdr_refused' : mode === 'partial' ? 'fail' : 'pass',
        zdr: mode === 'refused' ? 'refused' : mode === 'lookup-unenforced' ? 'failed' : 'confirmed',
        streamZdr: mode === 'refused' ? 'refused' : mode === 'no-enforcement' ? 'unconfirmed' : 'confirmed',
      });
      expect(report.verification).toEqual({
        checkpoint: 'verified', receipt: mode === 'invalid' ? 'failed' : mode === 'missing' || mode.startsWith('lookup-') ? 'unavailable'
          : mode === 'refused' ? 'not_run' : 'verified',
      });
    },
  );

  it('reports a blocked live probe separately from discovery and local fixtures', async () => {
    const output: string[] = [];
    const hidden = crypto.randomUUID();
    let posts = 0;
    const code = await runCli(['doctor', '--live', '--report', '--url', 'http://example.test/' + hidden,
      '--key', FAKE_KEY], {
      env: {}, stdout: line => output.push(line), stderr: line => output.push(line),
      fetchFn: async (_target, init) => {
        if (init?.method === 'POST') posts++;
        throw new Error(hidden);
      },
    });
    expect(code).toBe(1);
    expect(posts).toBe(0);
    expect(output.join('').includes(hidden)).toBe(false);
    expect(JSON.parse(output.join(''))).toMatchObject({
      ok: false, local: { fixtures: 'pass' },
      live: { inference: 'blocked', health: 'fail', streaming: 'not_run', completion: 'not_run' },
      verification: { receipt: 'not_run' },
    });
  });

  it('rejects unsupported --client values cleanly', async () => {
    const err: string[] = [];
    const code = await runCli(['doctor', '--client', 'unknown-ide'], {
      stdout: () => {},
      stderr: (line) => err.push(line),
    });
    expect(code).toBe(1);
    expect(err.join('\n')).toContain('Supported: claude-code, opencode, cline, cursor, grok-build');
  });

  it('fails closed on --live without a user-supplied API key (Zero-Operator-AI-Spend)', async () => {
    const { jwks, cpNote } = await makeFixture();
    const fetchFn: FetchLike = async (input) => {
      const url = String(input);
      if (url.endsWith('/health')) return Response.json({ ok: true });
      if (url.endsWith('/.well-known/wireseal-jwks.json')) return Response.json(jwks);
      if (url.endsWith('/v1/transparency/checkpoint')) return new Response(cpNote);
      if (url.endsWith('/v1/models')) return Response.json({ data: [{ id: 'wireseal/fast' }] });
      return new Response('', { status: 404 });
    };

    const res = await runClientDoctor({
      client: 'claude-code',
      url: 'https://api.wireseal.dev',
      live: true,
      fetchFn,
    });
    expect(res.ok).toBe(false);
    expect(res.checks.find((c) => c.id === 'live-auth')?.status).toBe('fail');
    expect(res.receiptVerified).toBeNull();
    expect(res.shareableSummary).toContain('Receipt: unverified');
  });

  it.each([
    'lookup-error', 'model', 'served-model', 'provider', 'signature', 'privacy-policy',
    'signed-incident', 'unrecognized-model', 'swap-header', 'sse-swap',
    'missing', 'malformed', 'id', 'request', 'response', 'privacy', 'header', 'unrelated-422', 'zdr-422',
    'application-error', 'sse-error', 'sse-empty', 'sse-ping', 'sse-privacy', 'sse-truncated',
  ])(
    'reports only evidence from the current live probe (%s)', async mode => {
      const { jwks, cpNote, receipt } = await makeFixture({
        ...(mode === 'model' && { modelRequested: 'wireseal/auto:zdr' }),
        ...(mode === 'signed-incident' && { silentSwapDetected: true }),
        ...(mode === 'unrecognized-model' && { modelServed: 'fixture/not-a-catalog-model' }),
        ...(mode === 'privacy-policy' && { privacyPolicy: 'upstream-trains' }),
        ...(mode === 'request' && { requestSha256: await sha256Hex('other request') }),
        ...(mode === 'response' && { responseSha256: await sha256Hex('other response') }),
        zdrEnforced: mode !== 'privacy',
      });
      const result = await runClientDoctor({
        client: 'claude-code', live: true, apiKey: FAKE_KEY,
        fetchFn: async (input, init) => {
          const path = new URL(String(input)).pathname;
          if (path === '/health') return Response.json({ ok: true });
          if (path.endsWith('jwks.json')) return Response.json(jwks);
          if (path.endsWith('/checkpoint')) return new Response(cpNote);
          if (path.endsWith('/models')) return Response.json({ data: [{ id: 'wireseal/fast' }] });
          if (path.startsWith('/v1/receipts/') && mode === 'lookup-error') throw new Error('read timed out');
          if (path.startsWith('/v1/receipts/')) return Response.json(mode === 'malformed' ? {} : { receipt });
          if (mode.endsWith('422')) return Response.json({
            error: { code: mode === 'zdr-422' ? 'zdr_route_unavailable' : 'invalid_request' },
          }, { status: 422 });
          if (JSON.parse(String(init?.body)).stream) {
            const body = mode === 'sse-error' ? 'data: {"type":"error"}\n\n' :
              mode === 'sse-ping' ? 'data: {"type":"ping"}\n\n' :
              mode === 'sse-empty' ? ': keep-alive\n\n' :
              mode === 'sse-truncated' ? 'data: {"type":"message_start"}\n\n' :
              'data: {"type":"message_start"}\n\ndata: {"type":"message_stop"}\n\n';
            return new Response(body, {
              headers: {
                'Content-Type': 'text/event-stream', [HEADER_WIRESEAL_ZDR_ENFORCED]: String(mode !== 'sse-privacy'),
                ...(mode === 'sse-swap' && { [HEADER_WIRESEAL_SILENT_SWAP]: 'true' }),
              },
            });
          }
          if (mode === 'application-error') return Response.json({ type: 'error' });
          return Response.json(reply, { headers: {
            [HEADER_WIRESEAL_ZDR_ENFORCED]: mode === 'header' ? 'false' : 'true',
            ...(mode === 'swap-header' && { [HEADER_WIRESEAL_SILENT_SWAP]: 'true' }),
            ...(mode === 'served-model' && { [HEADER_WIRESEAL_MODEL_SERVED]: 'other' }),
            ...(mode === 'provider' && { [HEADER_WIRESEAL_UPSTREAM_PROVIDER]: 'other' }),
            ...(mode === 'signature' && { [HEADER_WIRESEAL_SIGNATURE]: 'other' }),
            ...(mode !== 'missing' && { [HEADER_WIRESEAL_RECEIPT_ID]: mode === 'id' ? 'other' : receipt.receiptId }),
          } });
        },
      });
      expect(result.treeSize).toBe(7);
      if (mode === 'lookup-error') {
        expect(result.receiptVerified).toBeNull();
        expect(result.checks.filter(c => c.id === 'live-protocol').map(c => c.status)).toEqual(['pass']);
        expect(result.checks.find(c => c.id === 'live-receipt')?.status).toBe('fail');
        expect(result.ok).toBe(false);
      } else if (mode === 'missing' || mode.endsWith('422')) {
        expect(result.receiptVerified).toBeNull();
        expect(result.zdrPreserved).toBe(mode === 'unrelated-422' ? null : true);
        expect(result.ok).toBe(mode !== 'unrelated-422');
      } else if (mode.startsWith('sse-') || mode === 'application-error') {
        expect(result.ok).toBe(false);
        const id = mode === 'application-error' ? 'live-protocol' : 'streaming';
        expect(result.checks.find(c => c.id === id)?.status).toBe('fail');
        if (mode === 'sse-privacy') expect(result.zdrPreserved).toBe(false);
      } else {
        expect(result.ok).toBe(false);
        if (mode === 'privacy' || mode === 'privacy-policy' || mode === 'header') expect(result.zdrPreserved).toBe(false);
        else expect(result.receiptVerified).toBe(false);
      }
    },
  );

  it.each([
    ['opencode', ['{"choices":[{"delta":{"content":"ok"}}]}']],
    ['opencode', ['{"choices":[]}', '[DONE]']],
    ['grok-build', ['{"type":"response.created"}', '[DONE]']],
    ['grok-build', ['{"type":"response.incomplete"}']],
    ['grok-build', ['{"type":"response.incomplete"}', '{"type":"response.completed"}']],
    ['grok-build', ['{"type":"response.cancelled"}', '{"type":"response.completed"}']],
    ['grok-build', ['{"type":"response.completed"}', '{"type":"error","error":{}}']],
    ['claude-code', ['{"type":"message_start"}', '[DONE]']],
  ] as const)('rejects a partial %s stream without a matching terminal event', async (client, frames) => {
    const result = await runClientDoctor({ client, live: true, apiKey: FAKE_KEY, fetchFn: async (_, init) => {
      if (!init?.body || !JSON.parse(String(init.body)).stream) return Response.json({}, { status: 503 });
      return new Response(frames.map(data => 'data: ' + data + '\n\n').join(''), {
        headers: { 'Content-Type': 'text/event-stream', [HEADER_WIRESEAL_ZDR_ENFORCED]: 'true' },
      });
    } });
    expect(result.checks.find(c => c.id === 'streaming')?.status).toBe('fail');
  });

  it('lets the gateway finish the Responses receipt trailer after response.completed', async () => {
    const encoder = new TextEncoder();
    const cancel = vi.fn();
    let pulls = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (++pulls === 1) {
          controller.enqueue(encoder.encode('data: {"type":"response.completed"}\n\n'));
        } else {
          controller.enqueue(encoder.encode(': receipt\n\ndata: [DONE]\n\n'));
          controller.close();
        }
      },
      cancel,
    }, { highWaterMark: 0 });
    const result = await runClientDoctor({
      client: 'grok-build', live: true, apiKey: FAKE_KEY,
      fetchFn: async (_, init) => init?.body && JSON.parse(String(init.body)).stream
        ? new Response(stream, { headers: { 'Content-Type': 'text/event-stream' } })
        : new Response(null, { status: 503 }),
    });
    expect(result.checks.find(c => c.id === 'streaming')?.status).toBe('pass');
    expect(pulls).toBe(2);
    expect(cancel).not.toHaveBeenCalled();
    expect(stream.locked).toBe(false);
  });

  it.each([
    ['opencode', { choices: [{ message: 'invalid' }] }],
    ['opencode', { choices: [{ message: {} }] }],
    ['claude-code', { type: 'message', content: [null] }],
    ['grok-build', { object: 'response', status: 'in_progress', output: [] }],
    ['grok-build', { object: 'response', status: 'incomplete', output: [] }],
    ['grok-build', { object: 'response', status: 'cancelled', output: [] }],
  ] as const)('does not count a malformed or unfinished %s reply as a completion', async (client, body) => {
    const result = await runClientDoctor({ client, live: true, apiKey: FAKE_KEY, fetchFn: async (_url, init) =>
      init?.body && !JSON.parse(String(init.body)).stream ? Response.json(body) : new Response(null, { status: 503 }),
    });
    expect(result.checks.find(c => c.id === 'live-protocol')?.status).toBe('fail');
  });

  it.each([
    ['opencode', { choices: [{ message: { content: 'ok' } }] }, ['{"choices":[{"delta":{"content":"ok"}}]}', '[DONE]']],
    ['cline', { choices: [{ message: { content: null, tool_calls: [{ type: 'function', function: { name: 'ping', arguments: '{}' } }] } }] },
      ['{"choices":[{"delta":{"role":"assistant"}}]}', '[DONE]']],
    ['grok-build', { object: 'response', status: 'completed', output: [] }, ['{"type":"response.completed"}']],
    ['claude-code', reply, ['{"type":"message_start"}', '{"type":"ping"}', '{"type":"message_stop"}']],
  ] as const)('recognizes %s terminal SSE without waiting for EOF or claiming a tool invocation', async (client, body, frames) => {
    const { jwks, cpNote } = await makeFixture();
    const cancel = vi.fn(() => new Promise<void>(() => {}));
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        for (const data of frames) controller.enqueue(new TextEncoder().encode('data: ' + data + '\r\n\r\n'));
      }, cancel,
    });
    const result = await runClientDoctor({ client, timeoutMs: 200, live: true, apiKey: FAKE_KEY, fetchFn: async (url, init) => {
      if (String(url).endsWith('/health')) return Response.json({ ok: true });
      if (String(url).endsWith('jwks.json')) return Response.json(jwks);
      if (String(url).endsWith('/checkpoint')) return new Response(cpNote);
      if (String(url).endsWith('/models')) return Response.json({ data: [{ id: 'm' }] });
      const headers = { [HEADER_WIRESEAL_ZDR_ENFORCED]: 'true' };
      return JSON.parse(String(init?.body)).stream
        ? new Response(stream, {
          headers: { ...headers, 'Content-Type': 'text/event-stream; charset=utf-8' },
        }) : Response.json(body, { headers });
    } });
    expect(result).toMatchObject({ ok: true, receiptVerified: null, zdrPreserved: true });
    expect(cancel).toHaveBeenCalledOnce();
    expect(stream.locked).toBe(false);
    expect(result.checks.some(c => c.id === 'tool-call' && c.status === 'pass')).toBe(false);
    expect(result.checks.find(c => c.id === 'streaming')?.status).toBe('pass');
  });

  it('runs authorized --live checks for protocol, streaming, Ed25519 receipt, and :zdr without leaking secrets', async () => {
    const { jwks, cpNote, receipt } = await makeFixture();
    let sawZdr = false;
    let sawPersist = false;
    const paths: string[] = [];

    const fetchFn: FetchLike = async (input, init) => {
      const url = String(input);
      paths.push(new URL(url).pathname);
      if (url.endsWith('/health')) return Response.json({ ok: true });
      if (url.endsWith('/.well-known/wireseal-jwks.json')) return Response.json(jwks);
      if (url.endsWith('/v1/transparency/checkpoint')) return new Response(cpNote);
      if (url.endsWith('/v1/models')) {
        return Response.json({ data: [{ id: 'wireseal/fast' }, { id: 'wireseal/never-stop' }] });
      }
      if (url.endsWith('/v1/messages')) {
        const headers = new Headers(init?.headers);
        sawZdr = headers.get(HEADER_WIRESEAL_ZDR_ONLY) === 'true';
        sawPersist = headers.get(HEADER_WIRESEAL_PERSIST_RECEIPT) === 'true';
        const body = JSON.parse(String(init?.body ?? '{}')) as { stream?: boolean };
        if (body.stream) {
          return new Response('data: {"type":"content_block_delta"}\n\ndata: {"type":"message_stop"}\n\n', {
            status: 200,
            headers: { 'Content-Type': 'text/event-stream' },
          });
        }
        return Response.json(
          reply,
          {
            headers: {
              [HEADER_WIRESEAL_ZDR_ENFORCED]: 'true',
              [HEADER_WIRESEAL_RECEIPT_ID]: receipt.receiptId,
            },
          },
        );
      }
      if (url.endsWith(`/v1/receipts/${encodeURIComponent(receipt.receiptId)}`)) {
        return Response.json({ receipt });
      }
      return new Response('', { status: 404 });
    };

    const out: string[] = [];
    const code = await runCli(
      ['doctor', '--client', 'claude-code', '--url', 'https://api.wireseal.dev/v1', '--live', '--api-key', FAKE_KEY],
      {
        stdout: (line) => out.push(line),
        stderr: () => {},
        fetchFn,
        env: { NO_COLOR: '1' },
      },
    );
    expect(code).toBe(0);
    expect(sawZdr).toBe(true);
    expect(sawPersist).toBe(true);
    expect(paths).toContain('/v1/messages');
    const text = out.join('\n');
    expect(text).not.toContain(FAKE_KEY);
    expect(text).toContain('Shareable summary');
    expect(text).toContain('ZDR: verified');
    expect(text).toContain('Receipt: verified');
  });

  it('refuses cleartext non-local HTTP for --live and selects /v1/responses for grok-build', async () => {
    const res = await runClientDoctor({
      client: 'grok-build',
      url: 'http://remote.example.com',
      apiKey: FAKE_KEY,
      live: true,
      fetchFn: async () => Response.json({ ok: true }),
    });
    expect(res.ok).toBe(false);
    expect(res.protocolsRequired).toEqual(['responses', 'chat']);
    expect(res.checks.find((c) => c.id === 'live-auth')?.detail).toContain('plaintext HTTP');
    expect(JSON.stringify(res)).not.toContain(FAKE_KEY);
  });
});
