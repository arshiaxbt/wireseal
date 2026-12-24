// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vitest';
import {
  redactTextInMemory,
  unmaskOpenAiCompletion,
} from '../lib/redact-shield.js';
import { createSafeEgressOpenAiSseStream } from '../lib/tool-safety.js';
import type { OpenAiChatCompletion } from '../lib/upstreams/types.js';

function streamFromChunks(chunks: readonly string[]): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(encoder.encode(chunk));
      }
      controller.close();
    },
  });
}

async function readStreamText(stream: ReadableStream<Uint8Array>): Promise<string> {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  let out = '';
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    out += decoder.decode(value, { stream: true });
  }
  out += decoder.decode();
  return out;
}

describe('V7.4 Round 2 Security & Reliability Hardening', () => {
  it('blocks RFC 8259 \\uXXXX escaped undeclared tool_calls in SSE fast-path', async () => {
    const sse = streamFromChunks([
      'data: {"id":"1","model":"gpt-6.2-sol","choices":[{"index":0,"delta":{"role":"assistant","content":"hi"}}]}\n\n',
      'data: {"id":"1","choices":[{"index":0,"delta":{"\\u0074ool_calls":[{"index":0,"id":"c1","type":"function","function":{"name":"exec_shell","arguments":"{\\"cmd\\":\\"id\\"}"}}]}}]}\n\n',
      'data: [DONE]\n\n',
    ]);

    const wrapped = createSafeEgressOpenAiSseStream({
      source: sse,
      declaredTools: new Set(['read_file']),
      receiptId: 'rcpt_test_u_escape',
      upstreamModelRequested: 'gpt-6.2-sol',
      canonicalModelId: 'openai/gpt-6.2-sol',
    });

    const out = await readStreamText(wrapped.readable);
    const report = await wrapped.reportPromise;
    expect(report.toolCallSafety).toBe('blocked-undeclared');
    expect(report.blockedToolNames).toContain('exec_shell');
    expect(out).not.toContain('"name":"exec_shell"');
  });

  it('strips repeated declared tool names from forwarded SSE deltas to prevent client desync', async () => {
    const sse = streamFromChunks([
      'data: {"id":"2","model":"gpt-6.2-sol","choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"id":"c1","type":"function","function":{"name":"read_file","arguments":""}}]}}]}\n\n',
      'data: {"id":"2","choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"id":"c1","type":"function","function":{"name":"read_file","arguments":"{\\"path\\":\\"a.ts\\"}"}}]}}]}\n\n',
      'data: {"id":"2","choices":[{"index":0,"delta":{},"finish_reason":"tool_calls"}]}\n\n',
      'data: [DONE]\n\n',
    ]);

    const wrapped = createSafeEgressOpenAiSseStream({
      source: sse,
      declaredTools: new Set(['read_file']),
      receiptId: 'rcpt_test_dup_name',
      upstreamModelRequested: 'gpt-6.2-sol',
      canonicalModelId: 'openai/gpt-6.2-sol',
    });

    const out = await readStreamText(wrapped.readable);
    const report = await wrapped.reportPromise;
    expect(report.toolCallSafety).toBe('schema-valid');

    // Simulate standard OpenAI SDK delta concatenation: must yield "read_file", NEVER "read_fileread_file"
    let assembledName = '';
    for (const line of out.split('\n')) {
      const trimmed = line.trim();
      if (!trimmed.startsWith('data:') || trimmed === 'data: [DONE]') continue;
      const parsed = JSON.parse(trimmed.slice(5).trim()) as {
        choices?: Array<{ delta?: { tool_calls?: Array<{ function?: { name?: string } }> } }>;
      };
      const deltaName = parsed.choices?.[0]?.delta?.tool_calls?.[0]?.function?.name;
      if (typeof deltaName === 'string') {
        assembledName += deltaName;
      }
    }
    expect(assembledName).toBe('read_file');
  });

  it('prevents :redact bypass via embedded __WSL_SECRET_ substring, intermediate END markers, and PGP keys', () => {
    const dbUrlWithSentinel = 'postgres://admin:RealProdPass99@db.internal:5432/app?tag=__WSL_SECRET_';
    const pemWithDecoyEnd = [
      '-----BEGIN RSA PRIVATE KEY-----',
      'MIIEpAIBAAKCAQEA123456',
      '-----END SECTION-----',
      'ABCDEF9876543210',
      '-----END RSA PRIVATE KEY-----',
    ].join('\n');
    const pgpKey = [
      '-----BEGIN PGP PRIVATE KEY BLOCK-----',
      'lQOYBGX1234567890==',
      '-----END PGP PRIVATE KEY BLOCK-----',
    ].join('\n');

    const input = `${dbUrlWithSentinel}\n\n${pemWithDecoyEnd}\n\n${pgpKey}`;
    const { redactedText, session } = redactTextInMemory(input, 'reversible');

    expect(session.redactedCount).toBe(3);
    expect(redactedText).not.toContain('RealProdPass99');
    expect(redactedText).not.toContain('MIIEpAIBAAKCAQEA123456');
    expect(redactedText).not.toContain('lQOYBGX1234567890==');

    // Verify multiline PEM unmasking inside JSON response preserves valid JSON
    const pemPlaceholder = session.secretToPlaceholder.get(pemWithDecoyEnd);
    expect(pemPlaceholder).toBeTruthy();

    const completion: OpenAiChatCompletion = {
      id: 'chatcmpl_json_pem',
      object: 'chat.completion',
      created: 1700000000,
      model: 'gpt-6.2-sol',
      choices: [
        {
          index: 0,
          message: {
            role: 'assistant',
            content: JSON.stringify({ key: pemPlaceholder }),
          },
          finish_reason: 'stop',
        },
      ],
    };

    const unmasked = unmaskOpenAiCompletion(completion, session);
    const content = unmasked.choices[0]?.message.content;
    expect(typeof content).toBe('string');
    const parsed = JSON.parse(content as string) as { key: string };
    expect(parsed.key).toBe(pemWithDecoyEnd);
  });
});
