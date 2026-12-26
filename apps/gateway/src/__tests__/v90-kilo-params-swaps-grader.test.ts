// SPDX-License-Identifier: AGPL-3.0-only
import { GATEWAY_VERSION } from '@wireseal/shared';
import { describe, expect, it } from 'vitest';
import { createGatewayApp } from '../index.js';
import { detectSilentModelSwap } from '../lib/tool-safety.js';
import { invokeOpenAiCompat } from '../lib/upstreams/openai-compat.js';
import { buildUnsupportedParamFallback } from '../lib/upstreams/unsupported-param-fallback.js';

function makeOkCompletion(model: string): Response {
  return new Response(
    JSON.stringify({
      id: 'chatcmpl_test',
      object: 'chat.completion',
      created: 1_766_782_000,
      model,
      choices: [
        {
          index: 0,
          message: { role: 'assistant', content: '{"ok":true}' },
          finish_reason: 'stop',
        },
      ],
    }),
    { status: 200, headers: { 'Content-Type': 'application/json' } },
  );
}

describe('v90: kilo-gateway parameter stripping, silent-swap normalization, and api grader polish', () => {
  it('proactively strips unsupported kilo-gateway params on nemotron free models while preserving supported fields and converting json_schema', async () => {
    const sentBodies: Array<Record<string, unknown>> = [];
    const fetchImpl: typeof globalThis.fetch = async (_input, init) => {
      sentBodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
      return makeOkCompletion('nvidia/nemotron-3.5-lightning:free');
    };

    for (const modelId of [
      'nvidia/nemotron-3.5-lightning:free',
      'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free',
    ]) {
      const result = await invokeOpenAiCompat({
        provider: 'kilo-gateway',
        upstreamModelId: modelId,
        servedModelId: modelId,
        apiKey: 'keyless',
        fetchImpl,
        nowMs: 1_766_782_000_000,
        request: {
          model: modelId,
          stream: false,
          messages: [{ role: 'user', content: 'Return status json' }],
          reasoning_effort: 'high',
          stop: ['END'],
          user: 'dev-user-123',
          seed: 42,
          top_p: 0.9,
          temperature: 0.2,
          response_format: {
            type: 'json_schema',
            json_schema: {
              name: 'Status',
              schema: {
                type: 'object',
                properties: { ok: { type: 'boolean' } },
                required: ['ok'],
              },
            },
          },
        },
      });

      expect(result.compatFallbacks).toEqual(['json_schema']);
      const body = sentBodies.at(-1)!;
      expect(body).not.toHaveProperty('reasoning_effort');
      expect(body).not.toHaveProperty('stop');
      expect(body).not.toHaveProperty('response_format');
      expect(body.user).toBe('dev-user-123');
      expect(body.seed).toBe(42);
      expect(body.top_p).toBe(0.9);
      expect(body.temperature).toBe(0.2);
      expect(JSON.stringify(body.messages)).toContain('Return only valid JSON matching this schema');
    }
  });

  it('converts json_object response_format to a system instruction when response_format is omitted by model allowlist', async () => {
    let sentBody: Record<string, unknown> | undefined;
    await invokeOpenAiCompat({
      provider: 'kilo-gateway',
      upstreamModelId: 'custom/new-free-model:free',
      servedModelId: 'custom/new-free-model:free',
      supportedParameters: ['max_tokens', 'temperature', 'tools', 'tool_choice'],
      apiKey: 'keyless',
      nowMs: 1_766_782_000_000,
      fetchImpl: async (_input, init) => {
        sentBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
        return makeOkCompletion('custom/new-free-model:free');
      },
      request: {
        model: 'custom/new-free-model:free',
        stream: false,
        messages: [{ role: 'user', content: 'Say hi in JSON' }],
        reasoning_effort: 'medium',
        stop: ['\n\n'],
        seed: 7,
        top_p: 0.8,
        response_format: { type: 'json_object' },
      },
    });

    expect(sentBody).toBeDefined();
    expect(sentBody).not.toHaveProperty('reasoning_effort');
    expect(sentBody).not.toHaveProperty('stop');
    expect(sentBody).not.toHaveProperty('seed');
    expect(sentBody).not.toHaveProperty('top_p');
    expect(sentBody).not.toHaveProperty('response_format');
    expect(JSON.stringify(sentBody!.messages)).toContain('Return only valid JSON.');
  });

  it('retries HTTP 400 unsupported-parameter rejections up to 2 passes and never silently drops json_schema', async () => {
    const sentBodies: Array<Record<string, unknown>> = [];
    let call = 0;
    const result = await invokeOpenAiCompat({
      provider: 'openrouter',
      upstreamModelId: 'vendor/strict-model:free',
      servedModelId: 'vendor/strict-model:free',
      apiKey: 'sk-or-v1-test',
      nowMs: 1_766_782_000_000,
      fetchImpl: async (_input, init) => {
        sentBodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
        call++;
        if (call === 1) {
          return new Response(
            JSON.stringify({
              error: {
                code: 'unsupported_parameter',
                param: 'reasoning_effort',
                message: 'Unsupported parameter: reasoning_effort',
              },
            }),
            { status: 400, headers: { 'Content-Type': 'application/json' } },
          );
        }
        if (call === 2) {
          return new Response(
            JSON.stringify({
              detail: [
                { loc: ['body', 'stop'], type: 'extra_forbidden', msg: 'Extra inputs are not permitted' },
              ],
            }),
            { status: 422, headers: { 'Content-Type': 'application/json' } },
          );
        }
        return makeOkCompletion('vendor/strict-model:free');
      },
      request: {
        model: 'vendor/strict-model:free',
        stream: false,
        messages: [{ role: 'user', content: 'hi' }],
        reasoning_effort: 'high',
        stop: ['DONE'],
        temperature: 0.3,
      },
    });

    expect(call).toBe(3);
    expect(result.compatFallbacks).toEqual(['unsupported_param']);
    expect(sentBodies[0]).toHaveProperty('reasoning_effort');
    expect(sentBodies[1]).not.toHaveProperty('reasoning_effort');
    expect(sentBodies[1]).toHaveProperty('stop');
    expect(sentBodies[2]).not.toHaveProperty('stop');
    expect(sentBodies[2]!.temperature).toBe(0.3);

    // Ensure json_schema is NEVER silently dropped by buildUnsupportedParamFallback
    const schemaGuard = buildUnsupportedParamFallback(
      {
        messages: [{ role: 'user', content: 'hi' }],
        response_format: {
          type: 'json_schema',
          json_schema: { name: 'Out', schema: { type: 'object' } },
        },
      },
      'Unsupported parameter: response_format',
      { error: { code: 'unsupported_parameter', param: 'response_format' } },
    );
    expect(schemaGuard).toBeNull();
  });

  it('normalizes OrcaRouter v4.1/v4-1 and 1214/261214 snapshots while strictly catching real BlockRun cross-model swaps', () => {
    // OrcaRouter false-positive fix
    expect(
      detectSilentModelSwap(
        'deepseek/deepseek-v4.1-flash-1214-free',
        'deepseek-v4-1-flash-261214',
        'deepseek/deepseek-v4.1-flash-1214',
      ),
    ).toBe(false);
    expect(
      detectSilentModelSwap(
        'deepseek/deepseek-v4.1-flash-1214',
        'deepseek-v4-1-flash-20261214',
      ),
    ).toBe(false);

    // Conflicting snapshot date MUST still be caught
    expect(
      detectSilentModelSwap(
        'deepseek/deepseek-v4.1-flash-1214-free',
        'deepseek-v4-1-flash-1017',
      ),
    ).toBe(true);
    expect(
      detectSilentModelSwap(
        'deepseek/deepseek-v4.1-flash-1214-free',
        'deepseek-v4-1-flash-260101',
      ),
    ).toBe(true);

    // Genuine BlockRun cross-model swaps MUST still be caught
    expect(
      detectSilentModelSwap(
        'nvidia/nemotron-3-ultra-550b',
        'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning',
        'nvidia/nemotron-3-ultra-550b-a55b:free',
      ),
    ).toBe(true);
    expect(
      detectSilentModelSwap(
        'thinkingmachines/inkling-2-small',
        'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning',
      ),
    ).toBe(true);
    expect(
      detectSilentModelSwap(
        'stepfun/step-5-preview',
        'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning',
        'stepfun-ai/step-5-preview',
      ),
    ).toBe(true);
    expect(
      detectSilentModelSwap(
        'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning',
        'nvidia/nemotron-3-super-120b',
        'nvidia/nemotron-3-nano-omni-30b-a3b-reasoning:free',
      ),
    ).toBe(true);
  });

  it('serves API grader redirects, synced GATEWAY_VERSION, cache headers, and global security headers', async () => {
    const app = createGatewayApp();
    const env = { ENVIRONMENT: 'production' } as Record<string, unknown>;

    const openApiGet = await app.request('https://api.wireseal.dev/openapi.json', {}, env);
    expect(openApiGet.status).toBe(308);
    expect(openApiGet.headers.get('location')).toBe('https://wireseal.dev/openapi.json');
    expect(openApiGet.headers.get('cache-control')).toBe('public, max-age=3600');
    expect(openApiGet.headers.get('x-robots-tag')).toBe('noindex, nofollow');
    expect(openApiGet.headers.get('permissions-policy')).toBe(
      'camera=(), microphone=(), geolocation=()',
    );

    const openApiHead = await app.request(
      'https://api.wireseal.dev/openapi.json',
      { method: 'HEAD' },
      env,
    );
    expect(openApiHead.status).toBe(308);
    expect(openApiHead.headers.get('location')).toBe('https://wireseal.dev/openapi.json');

    const healthRes = await app.request('https://api.wireseal.dev/health', {}, env);
    const mcpRes = await app.request('https://api.wireseal.dev/mcp', {}, env);
    const docsMcpRes = await app.request('https://api.wireseal.dev/docs/mcp', {}, env);
    const healthJson = (await healthRes.json()) as { version: string };
    const mcpJson = (await mcpRes.json()) as { version: string };
    const docsMcpJson = (await docsMcpRes.json()) as { version: string };

    expect(healthJson.version).toBe(GATEWAY_VERSION);
    expect(mcpJson.version).toBe(GATEWAY_VERSION);
    expect(docsMcpJson.version).toBe(GATEWAY_VERSION);
    expect(mcpRes.headers.get('cache-control')).toBe('public, max-age=300');
    expect(docsMcpRes.headers.get('cache-control')).toBe('public, max-age=300');

    for (const res of [healthRes, mcpRes, docsMcpRes]) {
      expect(res.headers.get('x-robots-tag')).toBe('noindex, nofollow');
      expect(res.headers.get('permissions-policy')).toBe(
        'camera=(), microphone=(), geolocation=()',
      );
    }

    const notFoundOpenAi = await app.request('https://api.wireseal.dev/v1/does-not-exist', {}, env);
    expect(notFoundOpenAi.status).toBe(404);
    expect(notFoundOpenAi.headers.get('cache-control')).toBe('no-store');
    expect(notFoundOpenAi.headers.get('x-robots-tag')).toBe('noindex, nofollow');

    const notFoundAnthropic = await app.request(
      'https://api.wireseal.dev/v1/messages/does-not-exist',
      {},
      env,
    );
    expect(notFoundAnthropic.status).toBe(404);
    expect(notFoundAnthropic.headers.get('cache-control')).toBe('no-store');
    expect(notFoundAnthropic.headers.get('permissions-policy')).toBe(
      'camera=(), microphone=(), geolocation=()',
    );
  });
});
