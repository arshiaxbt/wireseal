// SPDX-License-Identifier: Apache-2.0
import { PassThrough } from 'node:stream';
import { describe, expect, it } from 'vitest';
import {
  buildInclusionProof,
  buildJwks,
  bytesToBase64,
  canonicalReceiptPayload,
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
  formatChatCitations,
  HEADER_WIRESEAL_WEB_CITATIONS,
  parseWebCitationsHeader,
  streamChatTurn,
} from '../commands/chat.js';
import { runChatRepl } from '../commands/chat-repl.js';
import type { FetchLike } from '../lib/http.js';

function createChunkedSseResponse(
  chunks: readonly string[],
  headers: Record<string, string> = {},
  delayMs = 0,
): Response {
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      for (const chunk of chunks) {
        if (delayMs > 0) {
          await new Promise((r) => setTimeout(r, delayMs));
        }
        controller.enqueue(encoder.encode(chunk));
      }
      controller.close();
    },
  });
  return new Response(stream, {
    status: 200,
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      ...headers,
    },
  });
}

function encodeCitationsHeader(items: ReadonlyArray<Record<string, unknown>>): string {
  return Buffer.from(JSON.stringify(items), 'utf8').toString('base64url');
}

async function makeSignedReceiptWithMerkle(modelServed = 'deepseek/deepseek-v3') {
  const keyPair = await generateEd25519KeyPair(true);
  const kid = 'wireseal-repl-test-k1';
  const jwk = await exportPublicJwk(keyPair.publicKey, kid);
  const jwks = buildJwks([jwk]);
  const receiptId = generateReceiptId();

  const payload: WiresealReceiptPayload = {
    version: '1',
    receiptId,
    issuedAt: '2026-12-25T00:00:00.000Z',
    keyId: kid,
    modelRequested: modelServed,
    modelServed,
    upstreamProvider: 'openrouter',
    upstreamRequestId: 'req_repl_verify_1',
    proofTier: 'T2-Proven',
    quotaSource: 'byok',
    stream: true,
    requestSha256: await sha256Hex('{"model":"deepseek/deepseek-v3"}'),
    responseSha256: await sha256Hex('{"content":"Verified reply"}'),
    promptTokens: 16,
    completionTokens: 22,
    ttftMs: 42,
    latencyMs: 118,
    zdrEnforced: true,
  };

  const receipt = await signReceipt(payload, keyPair.privateKey);
  const leaf0 = await hashLeaf('prior-entry');
  const leaf1 = await hashLeaf(canonicalReceiptPayload(payload));
  const leaves = [leaf0, leaf1];
  const root = await computeMerkleRoot(leaves);
  const proof = await buildInclusionProof(leaves, 1);
  const checkpoint = await signCheckpoint(
    { origin: 'wireseal.dev/transparency/v1', treeSize: leaves.length, rootHash: root },
    keyPair.privateKey,
    kid,
  );

  return {
    receiptId,
    receipt,
    jwks,
    wrappedReceipt: {
      receipt,
      merkleProof: {
        index: 1,
        treeSize: leaves.length,
        hashes: proof.map((h) => bytesToBase64(h)),
        leafHash: bytesToBase64(leaf1),
        rootHash: bytesToBase64(root),
      },
      checkpoint,
    },
  };
}

describe('streamChatTurn & web citations parser', () => {
  it('streams reasoning_content, split inline <think> tags, receipt trailer, citations, and all headers', async () => {
    let sentHeaders: Headers | null = null;
    let sentBody: Record<string, unknown> | null = null;

    const longSnippet =
      'Wireseal Gateway provides zero-markup free AI inference with offline Ed25519 receipts and C2SP Merkle transparency logs across 41 zero-card providers.';
    const citationsHeader = encodeCitationsHeader([
      { t: 'Wireseal Gateway', u: 'https://www.wireseal.dev/docs', s: longSnippet },
      { t: 'Blocked XSS', u: 'javascript:alert(1)', s: 'duckduckgo' },
    ]);

    const mockFetch: FetchLike = async (_input, init) => {
      sentHeaders = new Headers(init?.headers);
      sentBody = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      return createChunkedSseResponse(
        [
          'data: {"id":"c1","choices":[{"index":0,"delta":{"reasoning_content":"First reason. "},"finish_reason":null}]}\n\n',
          'data: {"id":"c1","choices":[{"index":0,"delta":{"content":"<thi"},"finish_reason":null}]}\n\n',
          'data: {"id":"c1","choices":[{"index":0,"delta":{"content":"nk>Inline thought</th"},"finish_reason":null}]}\n\n',
          'data: {"id":"c1","choices":[{"index":0,"delta":{"content":"ink>Hello "},"finish_reason":null}]}\n\n',
          'data: {"id":"c1","choices":[{"index":0,"delta":{"content":"world!"},"finish_reason":"stop"}]}\n\n',
          ': wireseal-receipt {"id":"rcpt_stream_turn_0001","kid":"k1","sig":"ed25519_sig_turn_1","toolCallSafety":"no-tools","persisted":true}\n\n',
          'data: [DONE]\n\n',
        ],
        {
          'X-Wireseal-Receipt-Id': 'rcpt_stream_turn_0001',
          'X-Wireseal-Model-Served': 'deepseek/deepseek-r1',
          'X-Wireseal-Upstream-Provider': 'groq',
          'X-Wireseal-Zdr-Enforced': 'true',
          'X-Wireseal-Never-Stop-Active': 'true',
          'X-Wireseal-Redacted-Count': '2',
          'X-Wireseal-Web-Sources': '1',
          [HEADER_WIRESEAL_WEB_CITATIONS]: citationsHeader,
        },
      );
    };

    const reasoningChunks: string[] = [];
    const contentChunks: string[] = [];

    const result = await streamChatTurn({
      messages: [{ role: 'user', content: 'Explain Ed25519' }],
      model: 'deepseek/deepseek-r1',
      zdr: true,
      redact: true,
      compact: true,
      cache: true,
      neverStop: true,
      sessionId: 'sess_stream_test_1',
      apiKey: 'wsl_live_stream_key',
      fetchFn: mockFetch,
      onReasoningDelta: (d) => reasoningChunks.push(d),
      onContentDelta: (d) => contentChunks.push(d),
    });

    expect(sentHeaders).not.toBeNull();
    expect(sentHeaders!.get('X-Wireseal-Persist-Receipt')).toBe('true');
    expect(sentHeaders!.get('X-Wireseal-Session-Id')).toBe('sess_stream_test_1');
    expect(sentHeaders!.get('X-Wireseal-Never-Stop')).toBe('true');
    expect(sentHeaders!.get('X-Wireseal-Zdr-Only')).toBe('true');
    expect(sentHeaders!.get('X-Wireseal-Redact')).toBe('true');
    expect(sentHeaders!.get('X-Wireseal-Compact')).toBe('true');
    expect(sentHeaders!.get('X-Wireseal-Cache')).toBe('true');

    expect(sentBody).toMatchObject({
      model: 'deepseek/deepseek-r1:zdr:redact:compact:cache',
      stream: true,
    });

    expect(result.ok).toBe(true);
    expect(result.aborted).toBe(false);
    expect(result.reasoning).toBe('First reason. Inline thought');
    expect(result.content).toBe('Hello world!');
    expect(reasoningChunks.join('')).toBe('First reason. Inline thought');
    expect(contentChunks.join('')).toBe('Hello world!');
    expect(result.receiptId).toBe('rcpt_stream_turn_0001');
    expect(result.signature).toBe('ed25519_sig_turn_1');
    expect(result.keyId).toBe('k1');
    expect(result.modelServed).toBe('deepseek/deepseek-r1');
    expect(result.upstreamProvider).toBe('groq');
    expect(result.zdrEnforced).toBe(true);
    expect(result.neverStopActive).toBe(true);
    expect(result.redactedCount).toBe(2);
    expect(result.webCitations).toEqual([
      {
        title: 'Wireseal Gateway',
        url: 'https://www.wireseal.dev/docs',
        snippet: longSnippet,
        source: 'wireseal.dev',
      },
    ]);
    const formattedCitations = formatChatCitations(result.webCitations, true);
    expect(formattedCitations).toContain('(wireseal.dev)');
    expect(formattedCitations).not.toContain(longSnippet);
    expect(parseWebCitationsHeader('!!!corrupt!!!')).toEqual([]);
  });

  it('surfaces mid-stream SSE error frames (draining receipt trailer), ignores falsy error fields, and handles AbortSignal cleanly', async () => {
    const errFetch: FetchLike = async () =>
      createChunkedSseResponse([
        'data: {"id":"c_err","error":null,"choices":[{"index":0,"delta":{"content":"Work"},"finish_reason":null}]}\n\n',
        'data: {"id":"c_err","error":"","choices":[{"index":0,"delta":{"content":"ing..."},"finish_reason":null}]}\n\n',
        'event: error\ndata: {"error":{"type":"security_policy_error","message":"Safe-Egress blocked undeclared tool"}}\n\n',
        ': wireseal-receipt {"id":"rcpt_err_cli_1","kid":"k1","sig":"sig_err_cli_1","toolCallSafety":"blocked-undeclared","upstreamModel":"bad/model"}\n\n',
        'data: [DONE]\n\n',
      ]);

    const errRes = await streamChatTurn({
      messages: [{ role: 'user', content: 'run' }],
      apiKey: 'wsl_live_err',
      fetchFn: errFetch,
    });
    expect(errRes.ok).toBe(false);
    expect(errRes.aborted).toBe(false);
    expect(errRes.content).toBe('Working...');
    expect(errRes.error).toContain('Safe-Egress blocked undeclared tool');
    expect(errRes.receiptId).toBe('rcpt_err_cli_1');
    expect(errRes.signature).toBe('sig_err_cli_1');
    expect(errRes.toolSafety).toBe('blocked-undeclared');
    expect(errRes.modelServed).toBe('bad/model');

    // Abort mid-stream
    const ac = new AbortController();
    const slowFetch: FetchLike = async () =>
      createChunkedSseResponse(
        [
          'data: {"id":"c_slow","choices":[{"index":0,"delta":{"content":"Part1"},"finish_reason":null}]}\n\n',
          'data: {"id":"c_slow","choices":[{"index":0,"delta":{"content":"Part2"},"finish_reason":"stop"}]}\n\n',
        ],
        {},
        30,
      );

    const abortRes = await streamChatTurn({
      messages: [{ role: 'user', content: 'slow' }],
      apiKey: 'wsl_live_abort',
      signal: ac.signal,
      fetchFn: slowFetch,
      onContentDelta: () => {
        ac.abort();
      },
    });
    expect(abortRes.ok).toBe(false);
    expect(abortRes.aborted).toBe(true);
    expect(abortRes.content).toBe('Part1');
  });
});

describe('runChatRepl interactive streaming REPL', () => {
  it('handles streaming turns, <think>, receipt trailer, citations, /model, /zdr, /online conflict, /redact, /verify, /clear, and /exit', async () => {
    const fixture = await makeSignedReceiptWithMerkle('deepseek/deepseek-v3');
    const chatRequests: Array<{ headers: Headers; body: Record<string, unknown> }> = [];
    let receiptFetchAttempts = 0;

    const citationsHeader = encodeCitationsHeader([
      { t: 'Wireseal Transparency Log', u: 'https://wireseal.dev/verify', s: 'duckduckgo' },
    ]);

    const mockFetch: FetchLike = async (input, init) => {
      const url = String(input);

      if (url.endsWith('/v1/chat/completions')) {
        const headers = new Headers(init?.headers);
        const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
        chatRequests.push({ headers, body });

        const turnNo = chatRequests.length;
        if (turnNo === 1) {
          return createChunkedSseResponse(
            [
              'data: {"id":"t1","choices":[{"index":0,"delta":{"content":"<think>Checking facts</think>"},"finish_reason":null}]}\n\n',
              'data: {"id":"t1","choices":[{"index":0,"delta":{"content":"Turn one answer."},"finish_reason":"stop"}]}\n\n',
              `: wireseal-receipt {"id":"${fixture.receiptId}","kid":"${fixture.receipt.keyId}","sig":"${fixture.receipt.signature}","persisted":true}\n\n`,
              'data: [DONE]\n\n',
            ],
            {
              'X-Wireseal-Receipt-Id': fixture.receiptId,
              'X-Wireseal-Model-Served': 'deepseek/deepseek-v3',
              'X-Wireseal-Upstream-Provider': 'openrouter',
              'X-Wireseal-Zdr-Enforced': 'true',
              'X-Wireseal-Redacted-Count': '1',
              [HEADER_WIRESEAL_WEB_CITATIONS]: citationsHeader,
            },
          );
        }

        return createChunkedSseResponse(
          [
            'data: {"id":"t2","choices":[{"index":0,"delta":{"content":"Fresh context reply."},"finish_reason":"stop"}]}\n\n',
            ': wireseal-receipt {"id":"rcpt_after_clear_0001","kid":"k1","sig":"sig_after_clear"}\n\n',
            'data: [DONE]\n\n',
          ],
          {
            'X-Wireseal-Receipt-Id': 'rcpt_after_clear_0001',
            'X-Wireseal-Model-Served': 'deepseek/deepseek-v3',
            'X-Wireseal-Upstream-Provider': 'groq',
          },
        );
      }

      if (url.endsWith(`/v1/receipts/${fixture.receiptId}`)) {
        receiptFetchAttempts += 1;
        // Simulate transient D1 async persistence 404 on first attempt to exercise runReceiptVerificationWithRetry
        if (receiptFetchAttempts === 1) {
          return new Response(JSON.stringify({ error: { message: 'Not found yet' } }), {
            status: 404,
          });
        }
        return new Response(JSON.stringify(fixture.wrappedReceipt), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      if (url.endsWith('/.well-known/wireseal-jwks.json') || url.endsWith('/v1/jwks')) {
        return new Response(JSON.stringify(fixture.jwks), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      return new Response('not found', { status: 404 });
    };

    const stdin = new PassThrough();
    const lines: string[] = [];
    const rawChunks: string[] = [];
    const errors: string[] = [];

    const script = [
      '/help',
      '/model deepseek/deepseek-v3',
      '/zdr',
      '/online', // Must be guarded by :zdr/:online conflict!
      '/redact',
      '/never-stop',
      '/cache',
      '/compact',
      'What is Wireseal?',
      '/verify',
      '/clear',
      '/think', // Turn thinking off
      'Fresh question after clear',
      '/exit',
    ].join('\n') + '\n';

    stdin.end(script);

    const result = await runChatRepl({
      apiKey: 'wsl_live_repl_key',
      noColor: true,
      stdin,
      stdout: (line) => lines.push(line),
      writeRaw: (chunk) => rawChunks.push(chunk),
      stderr: (err) => errors.push(err),
      fetchFn: mockFetch,
      verifyRetryDelaysMs: [0],
    });

    expect(errors).toEqual([]);
    expect(result.ok).toBe(true);
    expect(result.turns).toBe(2);
    expect(result.model).toBe('deepseek/deepseek-v3');
    expect(result.lastReceiptId).toBe('rcpt_after_clear_0001');

    const fullText = lines.join('\n');
    const rawText = rawChunks.join('');

    // Help & slash command outputs
    expect(fullText).toContain('Wireseal Interactive Chat Commands:');
    expect(fullText).toContain('Switched model to deepseek/deepseek-v3');
    expect(fullText).toContain('Cannot enable :online while :zdr is active');
    expect(fullText).toContain('RAM redaction (:redact): ON');

    // Turn 1 streaming thinking + content + citations + Ed25519 receipt footer
    expect(rawText).toContain('[thinking] Checking facts');
    expect(rawText).toContain('Turn one answer.');
    expect(fullText).toContain('https://wireseal.dev/verify');
    expect(fullText).toContain(`✓ Ed25519 · ${fixture.receiptId}`);

    // /verify executed offline Ed25519 + C2SP Merkle verification with retry
    expect(receiptFetchAttempts).toBe(2);
    expect(fullText).toContain('[VERIFIED]');
    expect(fullText).toContain('VALID (offline WebCrypto)');
    expect(fullText).toContain('Merkle Inclusion');

    // Request 1 carried active flags (:zdr, :redact, :compact, :cache, X-Wireseal-Never-Stop, NO :online)
    expect(chatRequests).toHaveLength(2);
    expect(chatRequests[0]!.body.model).toBe('deepseek/deepseek-v3:zdr:redact:compact:cache');
    expect(chatRequests[0]!.headers.get('X-Wireseal-Zdr-Only')).toBe('true');
    expect(chatRequests[0]!.headers.get('X-Wireseal-Online')).toBeNull();
    expect(chatRequests[0]!.headers.get('X-Wireseal-Redact')).toBe('true');
    expect(chatRequests[0]!.headers.get('X-Wireseal-Never-Stop')).toBe('true');
    expect(chatRequests[0]!.headers.get('X-Wireseal-Persist-Receipt')).toBe('true');

    // /clear cleared message history and rotated session ID
    const turn1SessionId = chatRequests[0]!.headers.get('X-Wireseal-Session-Id');
    const turn2SessionId = chatRequests[1]!.headers.get('X-Wireseal-Session-Id');
    expect(turn1SessionId).toBeTruthy();
    expect(turn2SessionId).toBeTruthy();
    expect(turn2SessionId).not.toBe(turn1SessionId);
    expect(chatRequests[1]!.body.messages).toEqual([
      { role: 'user', content: 'Fresh question after clear' },
    ]);
  });

  it('auto-launches REPL from runCli when chat has no prompt on interactive TTY and supports piped stdin', async () => {
    const seenBodies: Array<Record<string, unknown>> = [];
    const seenHeaders: Headers[] = [];

    const mockFetch: FetchLike = async (_input, init) => {
      seenHeaders.push(new Headers(init?.headers));
      seenBodies.push(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>);
      return createChunkedSseResponse(
        [
          'data: {"id":"p1","choices":[{"index":0,"delta":{"content":"<think>Analyzing</think>Explained!"},"finish_reason":"stop"}]}\n\n',
          ': wireseal-receipt {"id":"rcpt_cli_pipe_001","sig":"sig_pipe_1"}\n\n',
          'data: [DONE]\n\n',
        ],
        {
          'X-Wireseal-Receipt-Id': 'rcpt_cli_pipe_001',
          'X-Wireseal-Model-Served': 'openai/gpt-6.2-sol',
          'X-Wireseal-Upstream-Provider': 'groq',
        },
      );
    };

    // 1. No prompt + stdinIsTTY: true -> interactive REPL auto-launch
    const ttyInput = new PassThrough();
    ttyInput.end('Hello REPL\n/quit\n');
    const replOut: string[] = [];
    const replRaw: string[] = [];
    const replErr: string[] = [];

    const replCode = await runCli(['chat', '--key', 'wsl_live_tty', '--never-stop'], {
      stdout: (t) => replOut.push(t),
      writeRaw: (t) => replRaw.push(t),
      stderr: (t) => replErr.push(t),
      stdin: ttyInput,
      stdinIsTTY: true,
      fetchFn: mockFetch,
      env: { NO_COLOR: '1' },
    });

    expect(replCode).toBe(0);
    expect(replErr).toEqual([]);
    expect(replRaw.join('')).toContain('Explained!');
    expect(seenHeaders[0]!.get('X-Wireseal-Never-Stop')).toBe('true');

    // 2. Piped stdin with prompt (`cat err.log | wireseal chat "explain" --no-think`)
    const pipeInput = new PassThrough();
    pipeInput.end('TypeError: cannot read properties of undefined');
    const pipeOut: string[] = [];
    const pipeRaw: string[] = [];
    const pipeErr: string[] = [];

    const pipeCode = await runCli(
      ['chat', 'explain', '--key', 'wsl_live_pipe', '--no-think'],
      {
        stdout: (t) => pipeOut.push(t),
        writeRaw: (t) => pipeRaw.push(t),
        stderr: (t) => pipeErr.push(t),
        stdin: pipeInput,
        stdinIsTTY: false,
        fetchFn: mockFetch,
        env: { NO_COLOR: '1' },
      },
    );

    expect(pipeCode).toBe(0);
    expect(pipeErr).toEqual([]);
    // --no-think suppresses [thinking] output while still streaming content
    expect(pipeRaw.join('')).not.toContain('[thinking]');
    expect(pipeRaw.join('')).toContain('Explained!');
    expect(pipeOut.join('\n')).toContain('✓ Ed25519 · rcpt_cli_pipe_001');
    expect(seenBodies[1]!.messages).toEqual([
      { role: 'user', content: 'explain\n\nTypeError: cannot read properties of undefined' },
    ]);

    // 3. Piped stdin alone (`git diff | wireseal chat`)
    const diffInput = new PassThrough();
    diffInput.end('+const x = 1;');
    const diffOut: string[] = [];
    const diffCode = await runCli(['chat', '--key', 'wsl_live_diff'], {
      stdout: (t) => diffOut.push(t),
      stderr: () => {},
      stdin: diffInput,
      stdinIsTTY: false,
      fetchFn: mockFetch,
      env: { NO_COLOR: '1' },
    });
    expect(diffCode).toBe(0);
    expect(seenBodies[2]!.messages).toEqual([{ role: 'user', content: '+const x = 1;' }]);

    // 4. --no-stream sends stream: false non-streaming request
    const nonStreamFetch: FetchLike = async (_input, init) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      expect(body.stream).toBe(false);
      return new Response(
        JSON.stringify({
          choices: [{ message: { role: 'assistant', content: 'Non-stream reply' } }],
        }),
        {
          status: 200,
          headers: {
            'Content-Type': 'application/json',
            'X-Wireseal-Receipt-Id': 'rcpt_nostream_1',
            'X-Wireseal-Signature': 'sig_nostream_1',
          },
        },
      );
    };
    const nsOut: string[] = [];
    const nsCode = await runCli(['chat', 'Hi', '--no-stream', '--key', 'wsl_live_ns'], {
      stdout: (t) => nsOut.push(t),
      stderr: () => {},
      fetchFn: nonStreamFetch,
      env: { NO_COLOR: '1' },
    });
    expect(nsCode).toBe(0);
    expect(nsOut.join('\n')).toContain('Non-stream reply');
    expect(nsOut.join('\n')).toContain('rcpt_nostream_1');

    // 5. Open non-closing non-TTY stdin pipe WITH promptArg MUST NOT hang (B8)
    const openIdlePipe = new PassThrough(); // Intentionally never written to and never ended!
    const idleOut: string[] = [];
    const idleStart = Date.now();
    const idleCode = await runCli(['chat', 'Subprocess prompt', '--key', 'wsl_live_subproc'], {
      stdout: (t) => idleOut.push(t),
      stderr: () => {},
      stdin: openIdlePipe,
      stdinIsTTY: false,
      fetchFn: mockFetch,
      env: { NO_COLOR: '1' },
    });
    expect(idleCode).toBe(0);
    expect(Date.now() - idleStart).toBeLessThan(1000);
    expect(seenBodies[seenBodies.length - 1]!.messages).toEqual([
      { role: 'user', content: 'Subprocess prompt' },
    ]);
  });

  it('aborts in-flight /verify cleanly on Ctrl+C without killing the REPL session (B13)', async () => {
    let notifyVerifyStarted: (() => void) | null = null;

    const mockFetch: FetchLike = async (input, init) => {
      const url = String(input);
      if (url.includes('/v1/receipts/') || url.includes('wireseal-jwks.json')) {
        return new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener(
            'abort',
            () => {
              reject(Object.assign(new Error('Aborted'), { name: 'AbortError' }));
            },
            { once: true },
          );
          notifyVerifyStarted?.();
          notifyVerifyStarted = null;
        });
      }
      return createChunkedSseResponse(
        [
          'data: {"id":"c_post_verify","choices":[{"index":0,"delta":{"content":"Session survived!"},"finish_reason":"stop"}]}\n\n',
          ': wireseal-receipt {"id":"rcpt_post_verify","sig":"sig_post"}\n\n',
          'data: [DONE]\n\n',
        ],
        { 'X-Wireseal-Receipt-Id': 'rcpt_post_verify' },
      );
    };

    const ttyStdin = new PassThrough();
    Object.defineProperty(ttyStdin, 'isTTY', { value: true });

    const lines: string[] = [];
    const raw: string[] = [];

    notifyVerifyStarted = () => {
      setTimeout(() => {
        // Ctrl+C while /verify network request is in-flight -> cancels /verify, keeps REPL alive
        ttyStdin.write('\x03');
        setTimeout(() => {
          ttyStdin.write('Still here after verify abort\n');
          setTimeout(() => {
            ttyStdin.write('/exit\n');
          }, 25);
        }, 25);
      }, 10);
    };

    const replPromise = runChatRepl({
      apiKey: 'wsl_live_verify_abort',
      noColor: true,
      stdin: ttyStdin,
      stdout: (l) => lines.push(l),
      writeRaw: (c) => raw.push(c),
      stderr: () => {},
      fetchFn: mockFetch,
    });

    ttyStdin.write('/verify rcpt_slow_123\n');
    const result = await replPromise;

    expect(result.ok).toBe(true);
    expect(result.turns).toBe(1);
    expect(result.lastReceiptId).toBe('rcpt_post_verify');
    expect(lines.join('\n')).toContain('[aborted]');
    expect(raw.join('')).toContain('Session survived!');
  });

  it('handles Ctrl+C abort without killing REPL session and guards both directions of :zdr/:online conflict', async () => {
    let callCount = 0;
    let triggerAbort: (() => void) | null = null;

    const mockFetch: FetchLike = async (_input, init) => {
      callCount += 1;
      if (callCount === 1) {
        // Hold stream open until Ctrl+C aborts it via signal
        const encoder = new TextEncoder();
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(
              encoder.encode(
                'data: {"id":"c_ctrlc","choices":[{"index":0,"delta":{"content":"Working"},"finish_reason":null}]}\n\n',
              ),
            );
            init?.signal?.addEventListener('abort', () => {
              controller.error(Object.assign(new Error('Aborted'), { name: 'AbortError' }));
            });
            triggerAbort?.();
          },
        });
        return new Response(stream, {
          status: 200,
          headers: { 'Content-Type': 'text/event-stream' },
        });
      }
      return createChunkedSseResponse(
        [
          'data: {"id":"c_after","choices":[{"index":0,"delta":{"content":"Still alive!"},"finish_reason":"stop"}]}\n\n',
          ': wireseal-receipt {"id":"rcpt_still_alive_1","sig":"sig_alive_1"}\n\n',
          'data: [DONE]\n\n',
        ],
        { 'X-Wireseal-Receipt-Id': 'rcpt_still_alive_1' },
      );
    };

    const ttyStdin = new PassThrough();
    Object.defineProperty(ttyStdin, 'isTTY', { value: true });

    const lines: string[] = [];
    const raw: string[] = [];

    triggerAbort = () => {
      setTimeout(() => {
        // Ctrl+C during active stream -> aborts turn without exiting REPL
        ttyStdin.write('\x03');
        setTimeout(() => {
          // Verify :online -> :zdr conflict guard + session still alive
          ttyStdin.write('/online\n');
          ttyStdin.write('/zdr\n');
          ttyStdin.write('Are you still alive?\n');
          setTimeout(() => {
            // Ctrl+C at idle prompt -> exits cleanly
            ttyStdin.write('\x03');
          }, 25);
        }, 25);
      }, 10);
    };

    const replPromise = runChatRepl({
      apiKey: 'wsl_live_ctrlc',
      noColor: true,
      stdin: ttyStdin,
      stdout: (l) => lines.push(l),
      writeRaw: (c) => raw.push(c),
      stderr: () => {},
      fetchFn: mockFetch,
    });

    ttyStdin.write('Long stream turn\n');
    const result = await replPromise;

    expect(result.ok).toBe(true);
    expect(result.turns).toBe(1);
    expect(result.lastReceiptId).toBe('rcpt_still_alive_1');
    const output = lines.join('\n');
    expect(output).toContain('[aborted]');
    expect(output).toContain('Online grounding (:online): ON');
    expect(output).toContain('ZDR enabled (:zdr) — disabled :online');
    expect(output).toContain('Exiting wireseal chat.');
    expect(raw.join('')).toContain('Still alive!');
  });
});

it.each(['1oops', '1.5', '1, 2', '-1', '9007199254740992'])(
  'discards malformed count %s and invalid receipt metadata',
  async (count) => {
    const turn = await streamChatTurn({
      messages: [{ role: 'user', content: 'hello' }],
      apiKey: 'test',
      fetchFn: async () =>
        createChunkedSseResponse(
          ['data: {"choices":[{"delta":{"content":"ok"}}]}\n\ndata: [DONE]\n\n'],
          {
            'X-Wireseal-Failover-Count': count,
            'X-Wireseal-Redacted-Count': count,
            'X-Wireseal-Receipt-Persisted': 'true, false',
            'X-Wireseal-Web-Citations': '%garbage',
            'X-Wireseal-Zdr-Enforced': 'maybe',
          },
        ),
    });
    expect(turn).toMatchObject({
      content: 'ok',
      failoverCount: 0,
      redactedCount: 0,
      receiptPersisted: null,
      webCitations: [],
      zdrEnforced: false,
    });
  },
);
