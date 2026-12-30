// SPDX-License-Identifier: Apache-2.0
import { describe, expect, it, vi } from 'vitest';
import {
  ALL_MODELS,
  buildJwks,
  computeMerkleRoot,
  exportPublicJwk,
  generateEd25519KeyPair,
  generateReceiptId,
  HEADER_WIRESEAL_PERSIST_RECEIPT,
  hashLeaf,
  sha256Hex,
  signCheckpoint,
  signReceipt,
  type WiresealReceiptPayload,
} from '@wireseal/shared';
import { runCli } from '../run-cli.js';
import {
  createSsrfSafeFetch,
  detectModelSwap,
  isBlockedAuditHost,
  runAudit,
  validateAuditBaseUrl,
} from '../commands/audit.js';
import type { FetchLike } from '../lib/http.js';

const TEST_KEY = 'wsl_live_' + 'audit_secret_' + '123456';
const OR_KEY = 'sk-or-v1-' + 'audit_or_' + '987654';
const URL_CRED = 'super_' + 'url_cred_' + '4242';

async function makeSignedWiresealFixture(options?: {
  modelRequested?: string;
  modelServed?: string;
  requestSha256?: string;
}) {
  const keyPair = await generateEd25519KeyPair(true);
  const kid = 'wireseal-audit-key-1';
  const jwk = await exportPublicJwk(keyPair.publicKey, kid);
  const jwks = buildJwks([jwk]);
  const leaf = await hashLeaf('wireseal-audit-leaf');
  const root = await computeMerkleRoot([leaf]);
  const checkpoint = await signCheckpoint(
    { origin: 'wireseal.dev/transparency/v1', treeSize: 42, rootHash: root },
    keyPair.privateKey,
    kid,
  );
  const payload: WiresealReceiptPayload = {
    version: '1',
    receiptId: generateReceiptId(),
    issuedAt: '2026-12-29T10:00:00.000Z',
    keyId: kid,
    modelRequested: options?.modelRequested ?? 'wireseal/fast',
    modelServed: options?.modelServed ?? 'openai/gpt-oss-120b',
    upstreamProvider: 'groq',
    upstreamRequestId: 'req-audit-1',
    proofTier: 'T1-Audited',
    quotaSource: 'sandbox',
    stream: false,
    requestSha256: options?.requestSha256 ?? (await sha256Hex('req')),
    responseSha256: await sha256Hex('res'),
    promptTokens: 8,
    completionTokens: 2,
    ttftMs: 42,
    latencyMs: 95,
  };
  const receipt = await signReceipt(payload, keyPair.privateKey);
  return { keyPair, kid, jwks, checkpointNote: checkpoint.note, receipt };
}

function makeSseResponse(
  chunks: readonly string[],
  headers: Record<string, string> = {},
  onCancel?: () => void,
): Response {
  const encoder = new TextEncoder();
  let idx = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (idx >= chunks.length) {
        controller.close();
        return;
      }
      controller.enqueue(encoder.encode(chunks[idx++]!));
    },
    cancel() {
      onCancel?.();
    },
  });
  return new Response(body, {
    status: 200,
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      ...headers,
    },
  });
}

describe('wireseal-verify audit', () => {
  const model = 'wireseal/fast';
  const completion = { model, choices: [{ message: { content: 'OK' } }] };
  const delta = JSON.stringify({ model, choices: [{ delta: { content: 'OK' } }] });
  function auditWith(
    serve: (stream: boolean, body: string) => Response | Promise<Response>,
    jwks?: unknown,
    modelHeaders: Record<string, string> = {},
  ) {
    return runAudit({
      url: 'https://proxy.example.com/v1', apiKey: TEST_KEY, timeoutMs: 200, receiptRetryDelaysMs: [],
      fetchFn: async (input, init) => {
        const url = String(input);
        if (url.endsWith('/models')) return Response.json({ data: [{ id: model }] }, { headers: modelHeaders });
        if (jwks && url.endsWith('/wireseal-jwks.json')) return Response.json(jwks);
        if (!url.endsWith('/chat/completions')) return new Response(null, { status: 404 });
        const body = String(init?.body);
        return serve(JSON.parse(body).stream, body);
      },
    });
  }

  it.each(['not JSON', '{}', '{"error":"failed"}', '{"choices":[]}', '{"choices":[{"message":{"content":" "}}]}'])(
    'does not pass the completion probe on an unusable 200 response (%s)', async (body) => {
      const result = await auditWith(stream => stream ? makeSseResponse(['data: ' + delta + '\n\n']) : new Response(body));
      expect(result.checks.find(c => c.id === 'completion-probe')?.status).toBe('fail');
      expect(result.grade).toBe('F');
    },
  );

  it.each([': ping', 'data: {', 'data: [DONE]', 'data: {"type":"error","message":"Rejected"}',
    'data: {"choices":[{"delta":{"role":"assistant"}}]}'])(
    'counts no TTFT for streams without output (%s)', async (line) => {
      const result = await auditWith(stream => stream ? makeSseResponse([line + '\n\n']) : Response.json(completion));
      expect(result.checks.find(c => c.id === 'streaming-probe')?.status).toBe('fail');
      expect(result.streamTtftMs).toBeNull();
    },
  );

  it('only records TTFT for actual content in a split multiline CR-only event', async () => {
    const result = await auditWith(stream => stream ? makeSseResponse([
      ': ping\r\rdata: {"choices":\rdata: [{"delta":', '{"content":"OK"}}]}\r\r',
    ]) : Response.json(completion));
    expect(result.checks.find(c => c.id === 'streaming-probe')?.status).toBe('pass');
    expect(result.streamTtftMs).toEqual(expect.any(Number));
  });

  it.each([true, false])('times out before headers and discards a late response (stream=%s)', async target => {
    vi.useFakeTimers();
    let respond!: (response: Response) => void;
    const late = new Promise<Response>(resolve => { respond = resolve; });
    const cancel = vi.fn();
    try {
      const pending = auditWith(stream => stream === target ? late :
        stream ? makeSseResponse(['data: ' + delta + '\n\n']) : Response.json(completion));
      await vi.advanceTimersByTimeAsync(500);
      const finished = await Promise.race([pending, Promise.resolve(null)]);
      respond(new Response(new ReadableStream({ cancel })));
      await vi.advanceTimersByTimeAsync(0);
      expect(finished?.checks.find(c => c.id === (target ? 'streaming-probe' : 'completion-probe'))?.status).toBe('fail');
      expect(cancel).toHaveBeenCalledOnce();
    } finally {
      vi.useRealTimers();
    }
  });

  it('enforces the audit timeout through a stalled JSON body without awaiting cancellation', async () => {
    vi.useFakeTimers();
    try {
      const cancel = vi.fn(() => new Promise<void>(() => {}));
      const pending = auditWith(stream => stream ? makeSseResponse(['data: ' + delta + '\n\n'])
        : new Response(new ReadableStream({ cancel })));
      await vi.advanceTimersByTimeAsync(500);
      expect(cancel).toHaveBeenCalledOnce();
      expect((await pending).checks.find(c => c.id === 'completion-probe')?.status).toBe('fail');
    } finally {
      vi.useRealTimers();
    }
  });

  it.each([true, false])('binds inline receipts without header IDs to the exact probe (stream %s)', async (target) => {
    const { jwks, receipt } = await makeSignedWiresealFixture();
    const result = await auditWith(stream => {
      const headers = stream === target ? { 'X-Wireseal-Receipt': JSON.stringify(receipt) } : undefined;
      return stream ? makeSseResponse(['data: ' + delta + '\n\n'], headers) : Response.json(completion, { headers });
    }, jwks);
    expect(result.receipt.signatureValid).toBe(false);
    expect(result.checks.find(c => c.id === 'receipt-headers')?.detail).toContain('requestSha256');
  });

  it('does not splice model discovery or SSE headers into the signed JSON probe', async () => {
    const { jwks, receipt, keyPair } = await makeSignedWiresealFixture();
    const result = await auditWith(async (stream, body) => {
      if (stream) return makeSseResponse(['data: ' + delta + '\n\n'], { 'X-Wireseal-Signature': 'other-response' });
      const { signature: _signature, ...payload } = receipt;
      const signed = await signReceipt({ ...payload, requestSha256: await sha256Hex(body) }, keyPair.privateKey);
      return Response.json(completion, { headers: { 'X-Wireseal-Receipt': JSON.stringify(signed) } });
    }, jwks, { 'X-Wireseal-Receipt-Id': 'catalog' });
    expect(result.receipt.signatureValid).toBe(true);
    expect(result.receipt.receiptId).toBe(receipt.receiptId);
  });

  it('delegates SSRF checks to @wireseal/shared and blocks NAT64, 6to4, wildcard DNS, single-label, and mapped IPv6', () => {
    for (const host of [
      'localhost',
      'sub.localhost',
      '127.0.0.1',
      '10.0.0.5',
      '172.16.0.1',
      '192.168.1.10',
      '169.254.169.254',
      '0.0.0.0',
      '::1',
      '0:0:0:0:0:0:0:1',
      '::ffff:127.0.0.1',
      '::ffff:7f00:1',
      '64:ff9b::127.0.0.1',
      '2002:7f00:0001::',
      'fc00::1',
      'fe80::1',
      'printer.local',
      'metadata.google.internal',
      '127.0.0.1.nip.io',
      '10-0-0-1.sslip.io',
      '127.0.0.1.xip.io',
      'litellm',
    ]) {
      expect(isBlockedAuditHost(host), host).toBe(true);
    }
    expect(isBlockedAuditHost('api.wireseal.dev')).toBe(false);
    expect(isBlockedAuditHost('openrouter.ai')).toBe(false);

    expect(validateAuditBaseUrl('http://127.0.0.1:4000', false).ok).toBe(false);
    expect(validateAuditBaseUrl('http://169.254.169.254/latest/meta-data', false).ok).toBe(false);
    expect(validateAuditBaseUrl('http://127.0.0.1:4000', true).ok).toBe(true);
    expect(validateAuditBaseUrl(`https://alice:${URL_CRED}@api.wireseal.dev`, false).ok).toBe(false);
  });

  it('fails closed in createSsrfSafeFetch when DNS returns private IPs, empty results, or errors (H3)', async () => {
    const rebindFetch = createSsrfSafeFetch(async () => [{ address: '127.0.0.1', family: 4 }]);
    await expect(rebindFetch('https://rebind.example.com/v1/models')).rejects.toThrow(
      /Blocked SSRF target IP/,
    );

    const emptyFetch = createSsrfSafeFetch(async () => []);
    await expect(emptyFetch('https://empty.example.com/v1/models')).rejects.toThrow(
      /no addresses/,
    );

    const errorFetch = createSsrfSafeFetch(async () => {
      throw new Error('ENOTFOUND');
    });
    await expect(errorFetch('https://missing.example.com/v1/models')).rejects.toThrow(/ENOTFOUND/);
  });

  it('audits an honest Wireseal endpoint with Grade A, persist header, IETF RateLimit headers, 404 retry, and requestSha256 binding (H2)', async () => {
    const { keyPair, kid, jwks, checkpointNote } = await makeSignedWiresealFixture();
    const seenRedirects: Array<RequestRedirect | undefined> = [];
    let sawPersistHeader = false;
    let receiptLookupAttempts = 0;
    let dynamicReceipt: Awaited<ReturnType<typeof makeSignedWiresealFixture>>['receipt'] | null =
      null;

    const fetchFn: FetchLike = async (input, init) => {
      seenRedirects.push(init?.redirect);
      const url = String(input);
      if (url === 'https://api.wireseal.dev/v1/models') {
        return new Response(
          JSON.stringify({ data: [{ id: 'wireseal/fast' }, { id: 'wireseal/never-stop' }] }),
          {
            status: 200,
            headers: {
              'Content-Type': 'application/json',
              'RateLimit-Remaining': '99',
              'RateLimit-Policy': '100;w=60',
            },
          },
        );
      }
      if (url === 'https://api.wireseal.dev/.well-known/wireseal-jwks.json') {
        return new Response(JSON.stringify(jwks), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url === 'https://api.wireseal.dev/v1/transparency/checkpoint') {
        return new Response(checkpointNote, {
          status: 200,
          headers: { 'Content-Type': 'text/plain' },
        });
      }
      if (url === 'https://api.wireseal.dev/v1/chat/completions') {
        const reqHeaders = new Headers(init?.headers);
        const bodyStr = String(init?.body ?? '{}');
        const body = JSON.parse(bodyStr) as { stream?: boolean };
        if (!body.stream) {
          sawPersistHeader = reqHeaders.get(HEADER_WIRESEAL_PERSIST_RECEIPT) === 'true';
          const payload: WiresealReceiptPayload = {
            version: '1',
            receiptId: generateReceiptId(),
            issuedAt: '2026-12-29T10:00:00.000Z',
            keyId: kid,
            modelRequested: 'wireseal/fast',
            modelServed: 'openai/gpt-oss-120b',
            upstreamProvider: 'groq',
            upstreamRequestId: 'req-audit-1',
            proofTier: 'T1-Audited',
            quotaSource: 'sandbox',
            stream: false,
            requestSha256: await sha256Hex(bodyStr),
            responseSha256: await sha256Hex('res'),
            promptTokens: 8,
            completionTokens: 2,
            ttftMs: 42,
            latencyMs: 95,
          };
          dynamicReceipt = await signReceipt(payload, keyPair.privateKey);
          return new Response(
            JSON.stringify({
              model: 'openai/gpt-oss-120b',
              choices: [{ message: { role: 'assistant', content: 'OK' } }],
            }),
            {
              status: 200,
              headers: {
                'Content-Type': 'application/json',
                'X-Wireseal-Receipt-Id': dynamicReceipt.receiptId,
                'X-Wireseal-Signature': dynamicReceipt.signature,
                'X-Wireseal-Model-Served': dynamicReceipt.modelServed,
                'X-Wireseal-Upstream-Provider': dynamicReceipt.upstreamProvider,
              },
            },
          );
        }
        return makeSseResponse([
          `data: ${JSON.stringify({ model: 'openai/gpt-oss-120b', choices: [{ delta: { content: 'OK' } }] })}\n\n`,
          'data: [DONE]\n\n',
        ]);
      }
      if (dynamicReceipt && url === `https://api.wireseal.dev/v1/receipts/${encodeURIComponent(dynamicReceipt.receiptId)}`) {
        receiptLookupAttempts++;
        if (receiptLookupAttempts === 1) {
          return new Response('pending', { status: 404 });
        }
        return new Response(JSON.stringify({ receipt: dynamicReceipt }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response('not found', { status: 404 });
    };

    const result = await runAudit({
      url: 'https://api.wireseal.dev/v1',
      apiKey: TEST_KEY,
      fetchFn,
      receiptRetryDelaysMs: [0, 0],
    });

    expect(result.ok).toBe(true);
    expect(result.grade).toBe('A');
    expect(sawPersistHeader).toBe(true);
    expect(receiptLookupAttempts).toBe(2);
    expect(seenRedirects.every((r) => r === 'manual')).toBe(true);
    expect(result.rateLimitHeaders['ratelimit-remaining']).toBe('99');
    expect(result.receipt.signatureValid).toBe(true);
    expect(JSON.stringify(result)).not.toContain(TEST_KEY);
  });

  it('scopes ambient env API keys by origin and never sends keys over cleartext HTTP or leaks URL credentials (H1)', async () => {
    const authHeadersSeen: Array<{ url: string; auth: string | null; persist: string | null }> = [];
    const fetchFn: FetchLike = async (input, init) => {
      const url = String(input);
      const h = new Headers(init?.headers);
      authHeadersSeen.push({
        url,
        auth: h.get('authorization'),
        persist: h.get(HEADER_WIRESEAL_PERSIST_RECEIPT),
      });
      if (url.endsWith('/models')) {
        return new Response(JSON.stringify({ data: [{ id: 'gpt-4o-mini' }] }), { status: 200 });
      }
      return new Response('', { status: 404 });
    };

    // Arbitrary third-party origin must NOT receive ambient Wireseal/OpenAI/OpenRouter env keys
    await runCli(['audit', '--url', 'https://unknown-proxy.example.com/v1'], {
      stdout: () => {},
      stderr: () => {},
      fetchFn,
      env: {
        NO_COLOR: '1',
        WIRESEAL_API_KEY: TEST_KEY,
        OPENAI_API_KEY: 'sk-openai-ambient-12345',
        OPENROUTER_API_KEY: OR_KEY,
      },
    });
    expect(authHeadersSeen.every((entry) => entry.auth === null && entry.persist === null)).toBe(true);

    // openrouter.ai receives OPENROUTER_API_KEY only
    authHeadersSeen.length = 0;
    await runCli(['audit', '--url', 'https://openrouter.ai/api/v1'], {
      stdout: () => {},
      stderr: () => {},
      fetchFn,
      env: { NO_COLOR: '1', WIRESEAL_API_KEY: TEST_KEY, OPENROUTER_API_KEY: OR_KEY },
    });
    expect(authHeadersSeen.some((entry) => entry.auth === `Bearer ${OR_KEY}`)).toBe(true);
    expect(authHeadersSeen.some((entry) => entry.auth === `Bearer ${TEST_KEY}`)).toBe(false);
    expect(authHeadersSeen.every((entry) => entry.persist === null)).toBe(true);

    // Cleartext non-local HTTP must NEVER transmit Authorization even with explicit --api-key
    authHeadersSeen.length = 0;
    const httpRes = await runAudit({
      url: 'http://remote.example.com/v1',
      apiKey: TEST_KEY,
      fetchFn,
    });
    expect(httpRes.ok).toBe(false);
    expect(authHeadersSeen.every((entry) => entry.auth === null)).toBe(true);
    expect(httpRes.checks.find((c) => c.id === 'completion-probe')?.status).toBe('skipped');

    // Embedded URL credentials must never appear in stdout or JSON
    const out: string[] = [];
    const credCode = await runCli(
      ['audit', '--url', `https://alice:${URL_CRED}@api.wireseal.dev/v1`, '--json'],
      { stdout: (l) => out.push(l), stderr: () => {}, fetchFn, env: { NO_COLOR: '1' } },
    );
    expect(credCode).toBe(1);
    expect(out.join('\n')).not.toContain(URL_CRED);
  });

  it('fails malformed inline receipt, ID mismatch, signature mismatch, and requestSha256 mismatch (H2)', async () => {
    const { jwks, receipt } = await makeSignedWiresealFixture({
      requestSha256: await sha256Hex('WRONG_BODY'),
    });
    const baseHandler = (headers: Record<string, string>): FetchLike => async (input) => {
      const url = String(input);
      if (url.endsWith('/models')) {
        return new Response(JSON.stringify({ data: [{ id: 'wireseal/fast' }] }), { status: 200 });
      }
      if (url.endsWith('/.well-known/wireseal-jwks.json')) {
        return new Response(JSON.stringify(jwks), { status: 200 });
      }
      if (url.endsWith('/chat/completions')) {
        return new Response(JSON.stringify({ model: 'openai/gpt-oss-120b' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json', ...headers },
        });
      }
      return new Response('', { status: 404 });
    };

    const malformed = await runAudit({
      url: 'https://api.wireseal.dev/v1',
      apiKey: TEST_KEY,
      fetchFn: baseHandler({ 'X-Wireseal-Receipt': 'not-valid-base64-json' }),
    });
    expect(malformed.ok).toBe(false);
    expect(malformed.receipt.signatureValid).toBe(false);
    expect(malformed.checks.find((c) => c.id === 'receipt-headers')?.status).toBe('fail');

    const encodedReceipt = Buffer.from(JSON.stringify(receipt), 'utf8').toString('base64url');
    const idMismatch = await runAudit({
      url: 'https://api.wireseal.dev/v1',
      apiKey: TEST_KEY,
      fetchFn: baseHandler({
        'X-Wireseal-Receipt': encodedReceipt,
        'X-Wireseal-Receipt-Id': 'rcpt_different_id',
      }),
    });
    expect(idMismatch.ok).toBe(false);
    expect(idMismatch.checks.find((c) => c.id === 'receipt-headers')?.detail).toContain('ID mismatch');

    const sigMismatch = await runAudit({
      url: 'https://api.wireseal.dev/v1',
      apiKey: TEST_KEY,
      fetchFn: baseHandler({
        'X-Wireseal-Receipt': encodedReceipt,
        'X-Wireseal-Receipt-Id': receipt.receiptId,
        'X-Wireseal-Signature': 'tampered-sig',
      }),
    });
    expect(sigMismatch.ok).toBe(false);
    expect(sigMismatch.checks.find((c) => c.id === 'receipt-headers')?.detail).toContain(
      'signature mismatch',
    );

    const hashMismatch = await runAudit({
      url: 'https://api.wireseal.dev/v1',
      apiKey: TEST_KEY,
      fetchFn: baseHandler({
        'X-Wireseal-Receipt': encodedReceipt,
        'X-Wireseal-Receipt-Id': receipt.receiptId,
        'X-Wireseal-Signature': receipt.signature,
      }),
    });
    expect(hashMismatch.ok).toBe(false);
    expect(hashMismatch.checks.find((c) => c.id === 'receipt-headers')?.detail).toContain(
      'requestSha256',
    );
  });

  it('agrees with receipts on pinned shorthands and mapped Haiku requests', () => {
    const pinned = 'deepseek/deepseek-v4.1:fast:zdr';
    const served = 'deepseek/deepseek-v4.1-flash-1214';
    expect(detectModelSwap(pinned, served, null)).toBe(false);
    expect(detectModelSwap(pinned, 'deepseek/deepseek-v4.1-flash-1017', null)).toBe(true);
    expect(detectModelSwap(pinned, served, 'true')).toBe(true);
    expect(detectModelSwap('claude-haiku-4-5', served, null)).toBe(false);
    expect(detectModelSwap('claude-haiku-4-5', 'unknown/model', null)).toBe(true);
    expect(detectModelSwap('External/Model', 'external/model', null)).toBe(false);
  });

  it('recognizes Wireseal aliases, combos, and failover modifiers without false-positive swaps (L1) and cancels SSE early (M2)', async () => {
    expect(detectModelSwap('wireseal/flagship', 'openai/gpt-oss-120b', null)).toBe(false);
    expect(detectModelSwap('wireseal/coding', 'qwen/qwen3-coder', null)).toBe(false);
    expect(detectModelSwap('wireseal/vision', 'google/gemma-3-27b-it', null)).toBe(false);
    expect(detectModelSwap('combo/team-fast', 'groq/llama-3.3-70b', null)).toBe(false);
    expect(detectModelSwap('wireseal/combo/team-fast:zdr', 'groq/llama-3.3-70b', null)).toBe(false);
    const chain = ALL_MODELS.slice(0, 2).map(m => m.id).join(',');
    expect(detectModelSwap(chain, ALL_MODELS[1]!.id, null)).toBe(false);
    expect(detectModelSwap(chain, ALL_MODELS[2]!.id, null)).toBe(true);
    expect(detectModelSwap('openai/gpt-4o:never-stop', 'openai/gpt-oss-120b', null)).toBe(false);
    expect(detectModelSwap('openai/gpt-4o:fallback', 'openai/gpt-4o-mini', null)).toBe(false);
    expect(detectModelSwap('openai/gpt-4o', 'openai/gpt-4o-mini', null)).toBe(true);
    expect(detectModelSwap('openai/gpt-4o', 'openai/gpt-4o', 'true')).toBe(true);

    let cancelled = false;
    const hugeChunk = `data: ${JSON.stringify({ model: 'openai/gpt-4o', choices: [{ delta: { content: 'OK' } }] })}\n\n`;
    const fetchFn: FetchLike = async (input, init) => {
      const url = String(input);
      if (url.endsWith('/models')) {
        return new Response(JSON.stringify({ data: [{ id: 'openai/gpt-4o' }] }), { status: 200 });
      }
      if (url.endsWith('/chat/completions')) {
        const body = JSON.parse(String(init?.body ?? '{}')) as { stream?: boolean };
        if (body.stream) {
          return makeSseResponse([hugeChunk, hugeChunk, hugeChunk], {}, () => {
            cancelled = true;
          });
        }
        return Response.json({ ...completion, model: 'openai/gpt-4o' });
      }
      return new Response('', { status: 404 });
    };

    const res = await runAudit({
      url: 'https://proxy.example.com/v1',
      model: 'openai/gpt-4o',
      apiKey: TEST_KEY,
      fetchFn,
    });
    expect(res.ok).toBe(true);
    expect(cancelled).toBe(true);
  });

  it('rejects non-numeric --timeout-ms (L3) and supports wireseal keys command (L2)', async () => {
    const err: string[] = [];
    const badTimeout = await runCli(
      ['audit', '--url', 'https://api.wireseal.dev', '--timeout-ms', '500ms'],
      { stdout: () => {}, stderr: (l) => err.push(l) },
    );
    expect(badTimeout).toBe(1);
    expect(err.join('\n')).toContain('--timeout-ms');

    const out: string[] = [];
    const keysCode = await runCli(['keys', '--no-open', '--json'], {
      stdout: (l) => out.push(l),
      stderr: () => {},
    });
    expect(keysCode).toBe(0);
    expect(JSON.parse(out.join('\n'))).toEqual({
      ok: true,
      keysUrl: 'https://wireseal.dev/keys',
      browserOpened: false,
    });
  });

  it('blocks HTTP 3xx redirects without following Location and skips gracefully without API key', async () => {
    const redirectFetch: FetchLike = async () =>
      new Response(null, { status: 302, headers: { Location: 'http://169.254.169.254/' } });
    const redirectResult = await runAudit({
      url: 'https://redirect.example.com/v1',
      fetchFn: redirectFetch,
    });
    expect(redirectResult.ok).toBe(false);
    expect(redirectResult.checks.find((c) => c.id === 'models-discovery')?.detail).toContain('302');

    const noKeyFetch: FetchLike = async (input) => {
      if (String(input).endsWith('/models')) {
        return new Response(JSON.stringify({ data: [{ id: 'openrouter/free' }] }), {
          status: 200,
          headers: { 'x-ratelimit-limit-requests': '50' },
        });
      }
      return new Response('', { status: 404 });
    };
    const out: string[] = [];
    const code = await runCli(['audit', '--url', 'https://openrouter.ai/api/v1'], {
      stdout: (l) => out.push(l),
      stderr: () => {},
      fetchFn: noKeyFetch,
      env: { NO_COLOR: '1' },
    });
    expect(code).toBe(0);
    expect(out.join('\n')).toContain('SKIPPED');
    expect(out.join('\n')).toContain('npx @wireseal/cli migrate --from openrouter');
  });

  it('allows localhost only with --allow-local and scrubs raw API keys from thrown errors', async () => {
    const fetchFn = vi.fn<FetchLike>(async () => {
      throw new Error(`socket failed with Bearer ${TEST_KEY}`);
    });
    const blockedCode = await runCli(['audit', '--url', 'http://127.0.0.1:4000'], {
      stdout: () => {},
      stderr: () => {},
      fetchFn,
      env: { NO_COLOR: '1' },
    });
    expect(blockedCode).toBe(1);
    expect(fetchFn).not.toHaveBeenCalled();

    const allowed = await runAudit({
      url: 'http://127.0.0.1:4000',
      allowLocal: true,
      apiKey: TEST_KEY,
      fetchFn,
    });
    expect(allowed.checks.find((c) => c.id === 'url-tls')?.status).toBe('warn');
    expect(allowed.nextStep).toBe('npx @wireseal/cli migrate --from litellm');
    expect(JSON.stringify(allowed)).not.toContain(TEST_KEY);
    expect(JSON.stringify(allowed)).toContain('[REDACTED]');
  });
});
