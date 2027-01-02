// SPDX-License-Identifier: AGPL-3.0-only
import {
  bytesToBase64,
  generateEd25519KeyPair,
  WIRESEAL_HEADERS,
} from '@wireseal/shared';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { GatewayBindings } from '../env.js';
import { createGatewayApp } from '../index.js';
import { DOCS_MCP_TOOL_DEFINITIONS } from '../routes/docs-mcp.js';
import { MCP_RESOURCE_DEFINITIONS, MCP_TOOL_DEFINITIONS } from '../routes/mcp.js';
import { MockKVNamespace, seedApiKeyInKv } from './helpers.js';

let testEd25519PrivateKeyB64 = '';

beforeAll(async () => {
  const kp = await generateEd25519KeyPair();
  const pkcs8 = new Uint8Array((await crypto.subtle.exportKey('pkcs8', kp.privateKey)) as ArrayBuffer);
  testEd25519PrivateKeyB64 = bytesToBase64(pkcs8);
});

function createEnv(overrides: Partial<GatewayBindings> = {}): GatewayBindings {
  return {
    ENVIRONMENT: 'dev',
    RECEIPT_STORE_DRIVER: 'memory',
    WIRESEAL_ED25519_PRIVATE_KEY: testEd25519PrivateKeyB64,
    WIRESEAL_ED25519_KEY_ID: 'ws-sandbox-test-key',
    ...overrides,
  };
}

describe('Zero-Spend Sandbox API & MCP 100/100 Readiness', () => {
  it('serves zero-auth deterministic sandbox endpoints with signed Ed25519 receipts and zero upstream network calls', async () => {
    const fetchSpy = vi.fn(async () => new Response('should-not-be-called', { status: 500 }));
    const app = createGatewayApp({ fetchImpl: fetchSpy as unknown as typeof fetch });
    const env = createEnv();

    const infoRes = await app.request('https://api.wireseal.dev/v1/sandbox', {}, env);
    expect(infoRes.status).toBe(200);
    expect(infoRes.headers.get('x-wireseal-sandbox')).toBe('true');
    const infoJson = (await infoRes.json()) as {
      mode: string;
      zero_spend: boolean;
      test_api_key: string;
    };
    expect(infoJson.mode).toBe('sandbox');
    expect(infoJson.zero_spend).toBe(true);
    expect(infoJson.test_api_key).toBe('wsl_test_sandbox');

    const modelsRes = await app.request('https://api.wireseal.dev/v1/sandbox/models', {}, env);
    expect(modelsRes.status).toBe(200);
    const modelsJson = (await modelsRes.json()) as { object: string; data: Array<{ id: string }> };
    expect(modelsJson.object).toBe('list');
    expect(modelsJson.data.some((m) => m.id === 'wireseal/sandbox-echo')).toBe(true);

    const chatRes = await app.request(
      'https://api.wireseal.dev/v1/sandbox/chat/completions',
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer wsl_test_sandbox',
        },
        body: JSON.stringify({
          model: 'wireseal/sandbox-echo:zdr:redact',
          messages: [{ role: 'user', content: 'Test key sk-1234567890abcdefghijklmnop123456' }],
        }),
      },
      env,
    );
    expect(chatRes.status).toBe(200);
    expect(chatRes.headers.get('x-wireseal-sandbox')).toBe('true');
    expect(chatRes.headers.get(WIRESEAL_HEADERS.ZDR_ENFORCED)).toBe('true');
    expect(Number(chatRes.headers.get(WIRESEAL_HEADERS.REDACTED_COUNT))).toBeGreaterThanOrEqual(1);
    expect(chatRes.headers.get(WIRESEAL_HEADERS.RECEIPT_ID)).toMatch(/^rcpt_/);
    expect(chatRes.headers.get(WIRESEAL_HEADERS.SIGNATURE)).toBeTruthy();

    const streamRes = await app.request(
      'https://api.wireseal.dev/v1/sandbox/chat/completions',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: 'wireseal/sandbox-echo',
          stream: true,
          messages: [{ role: 'user', content: 'Stream sandbox check' }],
        }),
      },
      env,
    );
    expect(streamRes.status).toBe(200);
    expect(streamRes.headers.get('content-type')).toContain('text/event-stream');
    const sseText = await streamRes.text();
    expect(sseText).toContain('chat.completion.chunk');
    expect(sseText).toContain(': wireseal-receipt ');
    expect(sseText).toContain('data: [DONE]');

    const msgRes = await app.request(
      'https://api.wireseal.dev/v1/sandbox/messages',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: 'wireseal/sandbox-echo',
          max_tokens: 128,
          messages: [{ role: 'user', content: 'Anthropic sandbox' }],
        }),
      },
      env,
    );
    expect(msgRes.status).toBe(200);
    const msgJson = (await msgRes.json()) as { type: string; sandbox: boolean };
    expect(msgJson.type).toBe('message');
    expect(msgJson.sandbox).toBe(true);

    const respRes = await app.request(
      'https://api.wireseal.dev/v1/sandbox/responses',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: 'wireseal/sandbox-echo',
          input: 'Responses sandbox',
        }),
      },
      env,
    );
    expect(respRes.status).toBe(200);
    const respJson = (await respRes.json()) as { object: string; output_text: string };
    expect(respJson.object).toBe('response');
    expect(respJson.output_text).toContain('[wireseal-sandbox]');

    // Verify dedicated sandbox.wireseal.dev host dispatch
    const hostInfoRes = await app.request('https://sandbox.wireseal.dev/', {}, env);
    expect(hostInfoRes.status).toBe(200);
    expect(hostInfoRes.headers.get('x-wireseal-sandbox')).toBe('true');

    const hostChatRes = await app.request(
      'https://sandbox.wireseal.dev/v1/chat/completions',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: 'wireseal/sandbox-echo',
          messages: [{ role: 'user', content: 'Host sandbox ping' }],
        }),
      },
      env,
    );
    expect(hostChatRes.status).toBe(200);
    expect(hostChatRes.headers.get('x-wireseal-sandbox')).toBe('true');

    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('rejects non-ASCII and control-character model slugs in sandbox routes with 400 instead of throwing header TypeError', async () => {
    const app = createGatewayApp();
    const env = createEnv();

    for (const badModel of [
      'wireseal/sandbox-echo\r\nX-Injected: 1',
      'wireseal/sandbox-echo\nline2',
      'wireseal/sandbox-echo\u0000nul',
      '模型/test',
      'wireseal/sandbox-echo🚀',
    ]) {
      const chatRes = await app.request(
        'https://api.wireseal.dev/v1/sandbox/chat/completions',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model: badModel,
            messages: [{ role: 'user', content: 'hi' }],
          }),
        },
        env,
      );
      expect(chatRes.status).toBe(400);

      const streamRes = await app.request(
        'https://api.wireseal.dev/v1/sandbox/chat/completions',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model: badModel,
            stream: true,
            messages: [{ role: 'user', content: 'hi' }],
          }),
        },
        env,
      );
      expect(streamRes.status).toBe(400);

      const msgRes = await app.request(
        'https://api.wireseal.dev/v1/sandbox/messages',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model: badModel,
            max_tokens: 32,
            messages: [{ role: 'user', content: 'hi' }],
          }),
        },
        env,
      );
      expect(msgRes.status).toBe(400);

      const respRes = await app.request(
        'https://api.wireseal.dev/v1/sandbox/responses',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model: badModel,
            input: 'hi',
          }),
        },
        env,
      );
      expect(respRes.status).toBe(400);
    }

    // Omitting model still defaults cleanly to wireseal/sandbox-echo.
    const defaultRes = await app.request(
      'https://api.wireseal.dev/v1/sandbox/chat/completions',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          messages: [{ role: 'user', content: 'default model' }],
        }),
      },
      env,
    );
    expect(defaultRes.status).toBe(200);
    expect(defaultRes.headers.get(WIRESEAL_HEADERS.MODEL_REQUESTED)).toBe('wireseal/sandbox-echo');
    expect(defaultRes.headers.get(WIRESEAL_HEADERS.MODEL_SERVED)).toBe('wireseal/sandbox-echo');
  });

  it('guarantees 100% typed and described inputSchema properties and strict verb_noun naming across all MCP tools', () => {
    const verbNounPattern = /^wireseal_[a-z]+_[a-z]+(_[a-z]+)*$/;
    for (const tool of [...MCP_TOOL_DEFINITIONS, ...DOCS_MCP_TOOL_DEFINITIONS]) {
      if (tool.name.startsWith('wireseal_')) {
        expect(tool.name).toMatch(verbNounPattern);
      }
      const props = (tool.inputSchema as { properties?: Record<string, Record<string, unknown>> })
        .properties ?? {};
      for (const [propName, schema] of Object.entries(props)) {
        expect(
          typeof schema.type === 'string' ||
            (Array.isArray(schema.type) && schema.type.length > 0 && schema.type.every((t) => typeof t === 'string')),
          `${tool.name}.${propName} must declare a JSON Schema type or union`,
        ).toBe(true);
        expect(
          typeof schema.description === 'string' && schema.description.trim().length > 5,
          `${tool.name}.${propName} must declare non-empty description`,
        ).toBe(true);
        if (schema.type === 'object' && schema.properties && typeof schema.properties === 'object') {
          for (const [subName, subSchema] of Object.entries(
            schema.properties as Record<string, Record<string, unknown>>,
          )) {
            expect(
              typeof subSchema.type === 'string',
              `${tool.name}.${propName}.${subName} must declare explicit string type`,
            ).toBe(true);
            expect(
              typeof subSchema.description === 'string' && subSchema.description.trim().length > 5,
              `${tool.name}.${propName}.${subName} must declare non-empty description`,
            ).toBe(true);
          }
        }
      }
    }
  });

  it('exposes MCP resources capability and resources/list + resources/read on both /mcp and /docs/mcp', async () => {
    const app = createGatewayApp({ fetchImpl: async () => new Response(null, { status: 401 }) });
    const env = createEnv();

    for (const path of ['/mcp', '/docs/mcp']) {
      const initRes = await app.request(
        `https://api.wireseal.dev${path}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'initialize', params: {} }),
        },
        env,
      );
      expect(initRes.status).toBe(200);
      const initJson = (await initRes.json()) as {
        result: { capabilities: { resources?: { subscribe: boolean; listChanged: boolean } } };
      };
      expect(initJson.result.capabilities.resources).toEqual({
        subscribe: false,
        listChanged: false,
      });

      const listRes = await app.request(
        `https://api.wireseal.dev${path}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ jsonrpc: '2.0', id: 2, method: 'resources/list', params: {} }),
        },
        env,
      );
      const listJson = (await listRes.json()) as {
        result: { resources: Array<{ uri: string; name: string; title: string; description: string; mimeType: string }> };
      };
      expect(listJson.result.resources.length).toBeGreaterThanOrEqual(3);
      const firstUri = listJson.result.resources[0]!.uri;

      const readRes = await app.request(
        `https://api.wireseal.dev${path}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            jsonrpc: '2.0',
            id: 3,
            method: 'resources/read',
            params: { uri: firstUri },
          }),
        },
        env,
      );
      const readJson = (await readRes.json()) as {
        result: { contents: Array<{ uri: string; mimeType: string; text: string }> };
      };
      expect(readJson.result.contents[0]?.uri).toBe(firstUri);
      expect(readJson.result.contents[0]?.text.length).toBeGreaterThan(20);
    }

    expect(MCP_RESOURCE_DEFINITIONS.map((r) => r.uri)).toContain('wireseal://sandbox/guide');
  });

  it('supports wireseal_list_recent_receipts, SSRF-hardened wireseal_transcribe_audio, and legacy tool name aliases', async () => {
    const rawKey = 'wsl_live_test_mcp_receipts_history_0001';
    const kv = new MockKVNamespace();
    await seedApiKeyInKv(kv, rawKey, {
      id: 'key_mcp_hist_1',
      userId: 'user_mcp_hist_1',
    });
    const app = createGatewayApp({
      fetchImpl: vi.fn(async () => new Response(null, { status: 302, headers: { Location: 'http://169.254.169.254/' } })) as unknown as typeof fetch,
    });
    const env = createEnv({ GATEWAY_KV: kv });

    // 1. wireseal_list_recent_receipts succeeds with structured output
    const receiptsRes = await app.request(
      'https://api.wireseal.dev/mcp',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${rawKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 10,
          method: 'tools/call',
          params: {
            name: 'wireseal_list_recent_receipts',
            arguments: { days: 7, limit: 10, receipts_only: false },
          },
        }),
      },
      env,
    );
    expect(receiptsRes.status).toBe(200);
    const receiptsJson = (await receiptsRes.json()) as {
      result: { isError: boolean; structuredContent: { user_id: string; receipts: unknown[] } };
    };
    expect(receiptsJson.result.isError).toBe(false);
    expect(receiptsJson.result.structuredContent.user_id).toBe('user_mcp_hist_1');
    expect(Array.isArray(receiptsJson.result.structuredContent.receipts)).toBe(true);

    // 2. wireseal_transcribe_audio blocks 3xx SSRF redirects
    const sttRes = await app.request(
      'https://api.wireseal.dev/mcp',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${rawKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 11,
          method: 'tools/call',
          params: {
            name: 'wireseal_transcribe_audio',
            arguments: { audio_url: 'https://example.com/clip.mp3' },
          },
        }),
      },
      env,
    );
    expect(sttRes.status).toBe(200);
    const sttJson = (await sttRes.json()) as {
      result: { isError: boolean; structuredContent: { code: string } };
    };
    expect(sttJson.result.isError).toBe(true);
    expect(sttJson.result.structuredContent.code).toBe('redirect_blocked');

    // 3. Legacy alias wireseal_decide still routes without unknown-tool error
    const legacyRes = await app.request(
      'https://api.wireseal.dev/mcp',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${rawKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 12,
          method: 'tools/call',
          params: {
            name: 'wireseal_decide',
            arguments: { model: 'nonexistent/decision', state: 'hello', questions: { q: { type: 'boolean' } } },
          },
        }),
      },
      env,
    );
    expect(legacyRes.status).toBe(200);
    const legacyJson = (await legacyRes.json()) as {
      error?: unknown;
      result?: { isError: boolean };
    };
    expect(legacyJson.error).toBeUndefined();
    expect(legacyJson.result?.isError).toBe(true);
  });
});
