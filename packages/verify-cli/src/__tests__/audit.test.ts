// SPDX-License-Identifier: Apache-2.0
import { describe, expect, it, vi } from 'vitest';
import {
  buildJwks,
  computeMerkleRoot,
  exportPublicJwk,
  generateEd25519KeyPair,
  generateReceiptId,
  hashLeaf,
  sha256Hex,
  signCheckpoint,
  signReceipt,
  type WiresealReceiptPayload,
} from '@wireseal/shared';
import { runCli } from '../run-cli.js';
import {
  detectModelSwap,
  isBlockedAuditHost,
  runAudit,
  validateAuditBaseUrl,
} from '../commands/audit.js';
import type { FetchLike } from '../lib/http.js';

const TEST_KEY = 'wsl_live_' + 'audit_secret_' + '123456';

async function makeSignedWiresealFixture(modelRequested = 'wireseal/fast', modelServed = 'openai/gpt-oss-120b') {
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
  const checkpointNote = checkpoint.note;
  const payload: WiresealReceiptPayload = {
    version: '1',
    receiptId: generateReceiptId(),
    issuedAt: '2026-12-29T10:00:00.000Z',
    keyId: kid,
    modelRequested,
    modelServed,
    upstreamProvider: 'groq',
    upstreamRequestId: 'req-audit-1',
    proofTier: 'T1-Audited',
    quotaSource: 'sandbox',
    stream: false,
    requestSha256: await sha256Hex('req'),
    responseSha256: await sha256Hex('res'),
    promptTokens: 8,
    completionTokens: 2,
    ttftMs: 42,
    latencyMs: 95,
  };
  const receipt = await signReceipt(payload, keyPair.privateKey);
  return { jwks, checkpointNote, receipt };
}

function makeSseResponse(chunks: readonly string[], headers: Record<string, string> = {}): Response {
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
  it('blocks private, loopback, link-local, metadata, and mapped IPv6 hosts unless --allow-local is set', () => {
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
      '::ffff:127.0.0.1',
      '::ffff:7f00:1',
      'fc00::1',
      'fe80::1',
      'printer.local',
      'metadata.google.internal',
    ]) {
      expect(isBlockedAuditHost(host), host).toBe(true);
    }
    expect(isBlockedAuditHost('api.wireseal.dev')).toBe(false);
    expect(isBlockedAuditHost('openrouter.ai')).toBe(false);

    expect(validateAuditBaseUrl('http://127.0.0.1:4000', false).ok).toBe(false);
    expect(validateAuditBaseUrl('http://169.254.169.254/latest/meta-data', false).ok).toBe(false);
    expect(validateAuditBaseUrl('http://127.0.0.1:4000', true).ok).toBe(true);
    expect(validateAuditBaseUrl('https://user:pass@api.wireseal.dev', false).ok).toBe(false);
  });

  it('audits an honest Wireseal endpoint with Grade A, verified Ed25519 receipt, checkpoint, and zero key echo', async () => {
    const { jwks, checkpointNote, receipt } = await makeSignedWiresealFixture();
    const seenRedirects: Array<RequestRedirect | undefined> = [];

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
              'x-ratelimit-remaining-requests': '99',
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
        const body = JSON.parse(String(init?.body ?? '{}')) as { stream?: boolean };
        const receiptHeaders = {
          'X-Wireseal-Receipt-Id': receipt.receiptId,
          'X-Wireseal-Receipt-Signature': receipt.signature,
          'X-Wireseal-Model-Served': receipt.modelServed,
          'X-Wireseal-Upstream-Provider': receipt.upstreamProvider,
          'x-ratelimit-limit-requests': '100',
        };
        if (body.stream) {
          return makeSseResponse(
            [
              `data: ${JSON.stringify({ model: 'openai/gpt-oss-120b', choices: [{ delta: { content: 'OK' } }] })}\n\n`,
              'data: [DONE]\n\n',
            ],
            receiptHeaders,
          );
        }
        return new Response(
          JSON.stringify({
            model: 'openai/gpt-oss-120b',
            choices: [{ message: { role: 'assistant', content: 'OK' } }],
          }),
          {
            status: 200,
            headers: { 'Content-Type': 'application/json', ...receiptHeaders },
          },
        );
      }
      if (url === `https://api.wireseal.dev/v1/receipts/${encodeURIComponent(receipt.receiptId)}`) {
        return new Response(JSON.stringify({ receipt }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response('not found', { status: 404 });
    };

    const out: string[] = [];
    const err: string[] = [];
    const code = await runCli(
      ['audit', '--url', 'https://api.wireseal.dev/v1', '--api-key', TEST_KEY, '--json'],
      {
        stdout: (line) => out.push(line),
        stderr: (line) => err.push(line),
        fetchFn,
        env: { NO_COLOR: '1' },
      },
    );

    expect(code).toBe(0);
    expect(err).toEqual([]);
    const rawOut = out.join('\n');
    expect(rawOut).not.toContain(TEST_KEY);
    expect(seenRedirects.every((r) => r === 'manual')).toBe(true);

    const parsed = JSON.parse(rawOut) as Awaited<ReturnType<typeof runAudit>>;
    expect(parsed.ok).toBe(true);
    expect(parsed.grade).toBe('A');
    expect(parsed.summary.fail).toBe(0);
    expect(parsed.summary.warn).toBe(0);
    expect(parsed.modelsCount).toBe(2);
    expect(parsed.silentSwapDetected).toBe(false);
    expect(parsed.receipt.signatureValid).toBe(true);
    expect(parsed.checkpointTreeSize).toBe(42);
    expect(parsed.streamTtftMs).not.toBeNull();
    expect(parsed.rateLimitHeaders['x-ratelimit-remaining-requests']).toBe('99');
  });

  it('warns on silent model swaps without crashing', async () => {
    expect(detectModelSwap('openai/gpt-4o', 'openai/gpt-4o-mini', null)).toBe(true);
    expect(detectModelSwap('openai/gpt-4o', 'openai/gpt-4o', 'true')).toBe(true);
    expect(detectModelSwap('wireseal/never-stop', 'openai/gpt-oss-120b', null)).toBe(false);

    const fetchFn: FetchLike = async (input, init) => {
      const url = String(input);
      if (url.endsWith('/models')) {
        return new Response(JSON.stringify({ data: [{ id: 'openai/gpt-4o' }] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.endsWith('/chat/completions')) {
        const body = JSON.parse(String(init?.body ?? '{}')) as { stream?: boolean };
        if (body.stream) {
          return makeSseResponse([
            `data: ${JSON.stringify({ model: 'openai/gpt-4o-mini', choices: [{ delta: { content: 'OK' } }] })}\n\n`,
            'data: [DONE]\n\n',
          ]);
        }
        return new Response(JSON.stringify({ model: 'openai/gpt-4o-mini' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response('', { status: 404 });
    };

    const result = await runAudit({
      url: 'https://proxy.example.com/v1',
      model: 'openai/gpt-4o',
      apiKey: TEST_KEY,
      fetchFn,
    });

    expect(result.ok).toBe(true);
    expect(result.silentSwapDetected).toBe(true);
    expect(result.checks.find((c) => c.id === 'completion-probe')?.status).toBe('warn');
    expect(result.checks.find((c) => c.id === 'streaming-probe')?.status).toBe('warn');
    expect(JSON.stringify(result)).not.toContain(TEST_KEY);
  });

  it('skips authenticated probes gracefully when no API key is provided', async () => {
    const fetchFn: FetchLike = async (input) => {
      const url = String(input);
      if (url.endsWith('/models')) {
        return new Response(JSON.stringify({ data: [{ id: 'openrouter/free' }] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json', 'x-ratelimit-limit-requests': '50' },
        });
      }
      return new Response('', { status: 404 });
    };

    const out: string[] = [];
    const code = await runCli(
      ['audit', '--url', 'https://openrouter.ai/api/v1'],
      {
        stdout: (line) => out.push(line),
        stderr: () => {},
        fetchFn,
        env: { NO_COLOR: '1' },
      },
    );

    expect(code).toBe(0);
    const text = out.join('\n');
    expect(text).toContain('SKIPPED');
    expect(text).toContain('skipped (no API key');
    expect(text).toContain('npx @wireseal/cli migrate --from openrouter');
  });

  it('blocks SSRF targets on CLI and permits localhost only with --allow-local', async () => {
    const fetchFn = vi.fn<FetchLike>(async (input) => {
      const url = String(input);
      if (url.endsWith('/models')) {
        return new Response(JSON.stringify({ data: [{ id: 'gpt-4o-mini' }] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response('', { status: 404 });
    });

    const blockedCode = await runCli(
      ['audit', '--url', 'http://127.0.0.1:4000'],
      { stdout: () => {}, stderr: () => {}, fetchFn, env: { NO_COLOR: '1' } },
    );
    expect(blockedCode).toBe(1);
    expect(fetchFn).not.toHaveBeenCalled();

    const out: string[] = [];
    const allowedCode = await runCli(
      ['audit', '--url', 'http://127.0.0.1:4000', '--allow-local', '--json'],
      { stdout: (line) => out.push(line), stderr: () => {}, fetchFn, env: { NO_COLOR: '1' } },
    );
    expect(allowedCode).toBe(0);
    const parsed = JSON.parse(out.join('\n')) as Awaited<ReturnType<typeof runAudit>>;
    expect(parsed.checks.find((c) => c.id === 'url-tls')?.status).toBe('warn');
    expect(parsed.nextStep).toBe('npx @wireseal/cli migrate --from litellm');
  });

  it('blocks HTTP 3xx redirects without following Location and fails tampered receipts', async () => {
    const redirectFetch: FetchLike = async () =>
      new Response(null, { status: 302, headers: { Location: 'http://169.254.169.254/' } });

    const redirectResult = await runAudit({
      url: 'https://redirect.example.com/v1',
      fetchFn: redirectFetch,
    });
    expect(redirectResult.ok).toBe(false);
    expect(redirectResult.checks.find((c) => c.id === 'models-discovery')?.status).toBe('fail');
    expect(redirectResult.checks.find((c) => c.id === 'models-discovery')?.detail).toContain('302');

    const { jwks, receipt } = await makeSignedWiresealFixture();
    const tampered = { ...receipt, modelServed: 'evil/other-model' };
    const tamperFetch: FetchLike = async (input) => {
      const url = String(input);
      if (url.endsWith('/models')) {
        return new Response(JSON.stringify({ data: [{ id: 'wireseal/fast' }] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.endsWith('/.well-known/wireseal-jwks.json')) {
        return new Response(JSON.stringify(jwks), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.endsWith('/chat/completions')) {
        return new Response(JSON.stringify({ model: 'openai/gpt-oss-120b' }), {
          status: 200,
          headers: {
            'Content-Type': 'application/json',
            'X-Wireseal-Receipt': Buffer.from(JSON.stringify(tampered), 'utf8').toString('base64url'),
            'X-Wireseal-Receipt-Id': tampered.receiptId,
          },
        });
      }
      return new Response('', { status: 404 });
    };

    const tamperResult = await runAudit({
      url: 'https://api.wireseal.dev/v1',
      apiKey: TEST_KEY,
      fetchFn: tamperFetch,
    });
    expect(tamperResult.ok).toBe(false);
    expect(tamperResult.receipt.signatureValid).toBe(false);
    expect(tamperResult.checks.find((c) => c.id === 'receipt-headers')?.status).toBe('fail');
  });

  it('fails plaintext HTTP on non-local hosts and scrubs secrets from thrown errors', async () => {
    const fetchFn: FetchLike = async () => {
      throw new Error(`socket failed with Authorization Bearer ${TEST_KEY}`);
    };
    const result = await runAudit({
      url: 'http://remote.example.com/v1',
      apiKey: TEST_KEY,
      fetchFn,
    });
    expect(result.ok).toBe(false);
    expect(result.checks.find((c) => c.id === 'url-tls')?.status).toBe('fail');
    const serialized = JSON.stringify(result);
    expect(serialized).not.toContain(TEST_KEY);
    expect(serialized).toContain('[REDACTED]');
  });
});
