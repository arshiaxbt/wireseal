// SPDX-License-Identifier: AGPL-3.0-only
import vm from 'node:vm';
import {
  ALL_MODELS,
  bytesToBase64,
  generateEd25519KeyPair,
  generateReceiptId,
  InMemoryReceiptStore,
  JSON_SCHEMA_NATIVE_PROVIDERS,
  PROVIDER_LIST,
  sha256Hex,
  type ModelHealthSnapshotV1,
  type RouteHealthEntry,
} from '@wireseal/shared';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { GatewayBindings } from '../env.js';
import { createGatewayApp } from '../index.js';
import { KV_MODELS_HEALTH_KEY } from '../lib/catalog-sync.js';
import {
  MCP_APP_EXTENSION_ID,
  MCP_APP_MIME_TYPE,
  MCP_APP_URIS,
} from '../lib/mcp-apps.js';
import { createSignedWiresealReceipt } from '../lib/receipt-stream.js';
import { MockKVNamespace, seedApiKeyInKv } from './helpers.js';

let testPrivateKeyB64 = '';
const TEST_KEY_ID = 'ws-sep1865-test-key';

beforeAll(async () => {
  const kp = await generateEd25519KeyPair();
  const pkcs8 = new Uint8Array(
    (await crypto.subtle.exportKey('pkcs8', kp.privateKey)) as ArrayBuffer,
  );
  testPrivateKeyB64 = bytesToBase64(pkcs8);
});

function createEnv(overrides: Partial<GatewayBindings> = {}): GatewayBindings {
  return {
    ENVIRONMENT: 'dev',
    RECEIPT_STORE_DRIVER: 'memory',
    WIRESEAL_ED25519_PRIVATE_KEY: testPrivateKeyB64,
    WIRESEAL_ED25519_KEY_ID: TEST_KEY_ID,
    ...overrides,
  };
}

async function rpcCall(
  app: ReturnType<typeof createGatewayApp>,
  env: GatewayBindings,
  path: '/mcp' | '/docs/mcp',
  method: string,
  params?: Record<string, unknown>,
  apiKey?: string,
) {
  const res = await app.request(
    `https://api.wireseal.dev${path}`,
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Mcp-Method': method,
        ...(apiKey ? { Authorization: 'Bearer ' + apiKey } : {}),
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: `test-${method}`,
        method,
        ...(params ? { params } : {}),
      }),
    },
    env,
  );
  expect(res.status).toBe(200);
  return (await res.json()) as {
    result?: Record<string, unknown>;
    error?: { code: number; message: string };
  };
}

describe('SEP-1865 MCP Apps (io.modelcontextprotocol/ui) & wireseal_can_run Preflight', () => {
  it('advertises SEP-1865 extension in initialize, server/discover, and server cards on both /mcp and /docs/mcp', async () => {
    const app = createGatewayApp();
    const env = createEnv();

    for (const path of ['/mcp', '/docs/mcp'] as const) {
      const init = await rpcCall(app, env, path, 'initialize', {});
      const initResult = init.result as {
        capabilities: {
          extensions?: Record<string, { mimeTypes: string[] }>;
        };
      };
      expect(initResult.capabilities.extensions?.[MCP_APP_EXTENSION_ID]).toEqual({
        mimeTypes: [MCP_APP_MIME_TYPE],
      });

      const discover = await rpcCall(app, env, path, 'server/discover');
      const discoverResult = discover.result as {
        capabilities: {
          extensions?: Record<string, { mimeTypes: string[] }>;
        };
        mcpApps?: {
          extension: string;
          mimeType: string;
          widgets: string[];
        };
      };
      expect(discoverResult.capabilities.extensions?.[MCP_APP_EXTENSION_ID]).toEqual({
        mimeTypes: [MCP_APP_MIME_TYPE],
      });
      expect(discoverResult.mcpApps).toEqual({
        extension: MCP_APP_EXTENSION_ID,
        mimeType: MCP_APP_MIME_TYPE,
        widgets: [
          MCP_APP_URIS.MODEL_PICKER,
          MCP_APP_URIS.RECEIPT_VERIFIER,
          MCP_APP_URIS.LIVE_OBSERVATORY,
        ],
      });
    }

    for (const cardPath of ['/mcp/server-card', '/docs/mcp/server-card'] as const) {
      const cardRes = await app.request(`https://api.wireseal.dev${cardPath}`, {}, env);
      expect(cardRes.status).toBe(200);
      const card = (await cardRes.json()) as {
        capabilities: { extensions?: Record<string, { mimeTypes: string[] }> };
        resources: Array<{ uri: string; mimeType: string }>;
      };
      expect(card.capabilities.extensions?.[MCP_APP_EXTENSION_ID]).toEqual({
        mimeTypes: [MCP_APP_MIME_TYPE],
      });
      for (const uri of Object.values(MCP_APP_URIS)) {
        const resEntry = card.resources.find((r) => r.uri === uri);
        expect(resEntry?.mimeType).toBe(MCP_APP_MIME_TYPE);
      }
    }
  });

  it('lists and serves all 3 self-contained ui://wireseal/* widgets with deny-by-default CSP, safe DOM construction, and JSON-RPC bridge on both /mcp and /docs/mcp', async () => {
    const app = createGatewayApp();
    const env = createEnv();

    const expectedToolsByServer: Record<'/mcp' | '/docs/mcp', Record<string, string>> = {
      '/mcp': {
        [MCP_APP_URIS.MODEL_PICKER]: 'wireseal_list_live_models',
        [MCP_APP_URIS.RECEIPT_VERIFIER]: 'wireseal_verify_receipt',
        [MCP_APP_URIS.LIVE_OBSERVATORY]: 'wireseal_get_live_observatory',
      },
      '/docs/mcp': {
        [MCP_APP_URIS.MODEL_PICKER]: 'list_free_models',
        [MCP_APP_URIS.RECEIPT_VERIFIER]: 'verify_receipt',
        [MCP_APP_URIS.LIVE_OBSERVATORY]: 'get_live_observatory',
      },
    };

    for (const path of ['/mcp', '/docs/mcp'] as const) {
      const listed = await rpcCall(app, env, path, 'resources/list', {});
      const resources = (listed.result as {
        resources: Array<{
          uri: string;
          mimeType: string;
          _meta?: { ui?: { prefersBorder: boolean; csp: { connectDomains: string[]; resourceDomains: string[] } } };
        }>;
      }).resources;

      for (const uri of Object.values(MCP_APP_URIS)) {
        const item = resources.find((r) => r.uri === uri);
        expect(item, `${path} resources/list missing ${uri}`).toBeDefined();
        expect(item?.mimeType).toBe(MCP_APP_MIME_TYPE);
        expect(item?._meta).toEqual({
          ui: {
            prefersBorder: true,
            csp: {
              connectDomains: [],
              resourceDomains: [],
            },
          },
        });

        const read = await rpcCall(app, env, path, 'resources/read', { uri });
        const contents = (read.result as {
          contents: Array<{
            uri: string;
            mimeType: string;
            text: string;
            _meta?: { ui?: { prefersBorder: boolean; csp: { connectDomains: string[]; resourceDomains: string[] } } };
          }>;
        }).contents;

        expect(contents).toHaveLength(1);
        const content = contents[0]!;
        expect(content.uri).toBe(uri);
        expect(content.mimeType).toBe(MCP_APP_MIME_TYPE);
        expect(content._meta).toEqual({
          ui: {
            prefersBorder: true,
            csp: {
              connectDomains: [],
              resourceDomains: [],
            },
          },
        });

        const html = content.text;
        // Obsidian dark theme + automatic light theme + emerald accent + Wireseal SVG logo
        expect(html).toContain('#050608');
        expect(html).toContain('[data-theme="light"]');
        expect(html).toContain('#10B981');
        expect(html).toContain('M12 18C12 14.7 14.7 12 18 12H44');

        // Official SEP-1865 JSON-RPC 2.0 postMessage bridge
        expect(html).toContain("sendRequest('ui/initialize'");
        expect(html).toContain("sendNotification('ui/notifications/initialized'");
        expect(html).toContain('ui/notifications/tool-input');
        expect(html).toContain('ui/notifications/tool-result');
        expect(html).toContain('ui/notifications/host-context-changed');
        expect(html).toContain('ui/notifications/size-changed');
        expect(html).toContain('ResizeObserver');
        expect(html).toContain("'tools/call'");
        expect(html).toContain("'ui/message'");

        if (uri === MCP_APP_URIS.RECEIPT_VERIFIER) {
          expect(html).toContain('res.merkle.checkpoint_valid === true && res.merkle.inclusion_valid === true');
          expect(html).not.toContain('receipt.redactActive');
        }

        // Server-specific tool binding embedded cleanly
        expect(html).toContain(expectedToolsByServer[path][uri]!);

        // Zero unsafe DOM sinks and zero external network dependencies
        expect(html).not.toMatch(/\.innerHTML\b/);
        expect(html).not.toMatch(/\.outerHTML\b/);
        expect(html).not.toMatch(/insertAdjacentHTML\b/);
        expect(html).not.toMatch(/document\.write\b/);
        expect(html).not.toMatch(/\beval\s*\(/);
        expect(html).not.toMatch(/<script[^>]+src=/i);
        expect(html).not.toMatch(/<link[^>]+href=/i);
        expect(html).not.toMatch(/\bfetch\s*\(/);

        // Inline widget JavaScript compiles cleanly with zero syntax errors
        const lowerHtml = html.toLowerCase();
        const openIdx = lowerHtml.indexOf('<script>');
        const closeIdx = openIdx >= 0 ? lowerHtml.indexOf('</script>', openIdx + 8) : -1;
        const inlineScript = openIdx >= 0 && closeIdx > openIdx ? html.slice(openIdx + 8, closeIdx) : '';
        expect(inlineScript).toBeTruthy();
        expect(() => new vm.Script(inlineScript, { filename: uri })).not.toThrow();
      }
    }
  });

  it('accepts bridge messages only from the parent and pins its initialization origin', async () => {
    const read = await rpcCall(createGatewayApp(), createEnv(), '/mcp', 'resources/read', {
      uri: MCP_APP_URIS.MODEL_PICKER,
    });
    const html = (read.result!.contents as { text: string }[])[0]!.text;
    const source = html.slice(html.indexOf('function createMcpAppBridge'), html.indexOf('global.WiresealApp ='));
    const destinations: string[] = [];
    const parent = { postMessage: (_msg: unknown, origin: string) => destinations.push(origin) };
    let receive!: (event: unknown) => void;
    const inputs: unknown[] = [];
    vm.runInNewContext(source + 'createMcpAppBridge({}, handlers)', {
      window: { parent, addEventListener: (_: string, handler: typeof receive) => { receive = handler; } },
      setTimeout, clearTimeout, requestAnimationFrame: () => {}, handlers: { onToolInput: (args: unknown) => inputs.push(args) },
    });
    const origin = 'https://host.test';
    const init = { jsonrpc: '2.0', id: 1, result: {} };
    receive({ source: {}, origin: 'https://unrelated.test', data: init });
    receive({ source: parent, origin, data: init });
    await Promise.resolve();
    const data = { jsonrpc: '2.0', method: 'ui/notifications/tool-input', params: 'accepted' };
    receive({ source: {}, origin, data });
    receive({ source: parent, origin: 'https://unrelated.test', data });
    receive({ source: parent, origin, data });
    expect(inputs).toEqual(['accepted']);
    expect(destinations).toEqual(['*', origin]);
  });

  it('documents the receipt subcommand required by wireseal-verify', async () => {
    const reply = await rpcCall(createGatewayApp(), createEnv(), '/docs/mcp', 'tools/call', {
      name: 'get_docs_page', arguments: { topic: 'verification' },
    });
    expect(reply.result?.structuredContent).toMatchObject({
      markdown: expect.stringContaining('npx wireseal-verify receipt rcpt_'),
    });
  });

  it('binds _meta.ui.resourceUri on all 3 tools and returns both text content and structuredContent on /mcp and /docs/mcp', async () => {
    const receiptStore = new InMemoryReceiptStore();
    const env = createEnv();
    const app = createGatewayApp({
      receiptStore,
      fetchImpl: async () => new Response(null, { status: 401 }),
      now: () => Date.parse('2026-12-29T01:00:00Z'),
    });

    // Seed a valid Ed25519 receipt and a silent-swap receipt in the public receipt store
    const validReceiptId = generateReceiptId();
    const validReceipt = await createSignedWiresealReceipt({
      env,
      receiptId: validReceiptId,
      modelRequested: 'z-ai/glm-5.3:free',
      modelServed: 'z-ai/glm-5.3:free',
      upstreamProvider: 'openrouter',
      upstreamRequestId: 'up-valid-1',
      proofTier: 'T1-Audited',
      quotaSource: 'byok',
      stream: false,
      requestSha256: await sha256Hex('req-1'),
      responseSha256: await sha256Hex('res-1'),
      promptTokens: 32,
      completionTokens: 64,
      ttftMs: 140,
      latencyMs: 420,
      issuedAtIso: '2026-12-29T00:00:00.000Z',
      upstreamOrigin: 'https://openrouter.ai',
      upstreamModelRequested: 'z-ai/glm-5.3:free',
      upstreamModelReturned: 'z-ai/glm-5.3:free',
      silentSwapDetected: false,
      toolCallSafety: 'no-tools',
      zdrEnforced: false,
      privacyPolicy: 'upstream-trains',
      failoverCount: 0,
    });
    await receiptStore.putReceipt(validReceipt);

    const swapReceiptId = generateReceiptId();
    const swapReceipt = await createSignedWiresealReceipt({
      env,
      receiptId: swapReceiptId,
      modelRequested: 'z-ai/glm-5.3:free',
      modelServed: 'z-ai/glm-5.3:free',
      upstreamProvider: 'openrouter',
      upstreamRequestId: 'up-swap-1',
      proofTier: 'T1-Audited',
      quotaSource: 'byok',
      stream: false,
      requestSha256: await sha256Hex('req-2'),
      responseSha256: await sha256Hex('res-2'),
      promptTokens: 20,
      completionTokens: 40,
      ttftMs: 180,
      latencyMs: 500,
      issuedAtIso: '2026-12-29T00:05:00.000Z',
      upstreamOrigin: 'https://openrouter.ai',
      upstreamModelRequested: 'z-ai/glm-5.3:free',
      upstreamModelReturned: 'openai/gpt-3.5-turbo',
      silentSwapDetected: true,
      toolCallSafety: 'no-tools',
      zdrEnforced: false,
      privacyPolicy: 'upstream-trains',
      failoverCount: 0,
    });
    await receiptStore.putReceipt(swapReceipt);
    await receiptStore.putReceipt({ ...validReceipt, receiptId: generateReceiptId(), upstreamProvider: 'groq' });
    await receiptStore.putReceipt({ ...swapReceipt, receiptId: generateReceiptId(), issuedAt: '2026-12-28T00:59:59.000Z' });
    await receiptStore.putReceipt({ ...swapReceipt, receiptId: generateReceiptId(), silentSwapDetected: false,
      toolCallSafety: 'malformed-json' });

    const alternateId = generateReceiptId();
    const wrongRow = vi.spyOn(receiptStore, 'getReceipt');
    wrongRow.mockResolvedValueOnce(validReceipt);
    const mismatchedLookup = await app.request(`https://api.wireseal.dev/v1/receipts/${alternateId}`, {}, env);
    expect(mismatchedLookup.status).toBe(503);

    const serverCases: ReadonlyArray<{
      readonly path: '/mcp' | '/docs/mcp';
      readonly modelTool: string;
      readonly verifyTool: string;
      readonly observatoryTool: string;
    }> = [
      {
        path: '/mcp',
        modelTool: 'wireseal_list_live_models',
        verifyTool: 'wireseal_verify_receipt',
        observatoryTool: 'wireseal_get_live_observatory',
      },
      {
        path: '/docs/mcp',
        modelTool: 'list_free_models',
        verifyTool: 'verify_receipt',
        observatoryTool: 'get_live_observatory',
      },
    ];

    for (const sc of serverCases) {
      const list = await rpcCall(app, env, sc.path, 'tools/list', {});
      const tools = (list.result as {
        tools: Array<{
          name: string;
          _meta?: { ui?: { resourceUri: string; prefersBorder: boolean } };
        }>;
      }).tools;

      expect(tools.find((t) => t.name === sc.modelTool)).toMatchObject({
        outputSchema: { properties: { models: { items: { properties: { quantization: {
          type: ['object', 'null'],
          properties: { unknownPct: { type: 'number' }, endpointCount: { type: 'integer' } },
        } } } } } },
      });
      expect(tools.find((t) => t.name === sc.modelTool)?._meta).toEqual({
        ui: { resourceUri: MCP_APP_URIS.MODEL_PICKER, prefersBorder: true },
      });
      expect(tools.find((t) => t.name === sc.verifyTool)?._meta).toEqual({
        ui: { resourceUri: MCP_APP_URIS.RECEIPT_VERIFIER, prefersBorder: true },
      });
      expect(tools.find((t) => t.name === sc.observatoryTool)?._meta).toEqual({
        ui: { resourceUri: MCP_APP_URIS.LIVE_OBSERVATORY, prefersBorder: true },
      });

      // 1. Model Picker tool execution
      const modelsRes = await rpcCall(app, env, sc.path, 'tools/call', {
        name: sc.modelTool,
        arguments: { zdr_only: true },
      });
      const modelsPayload = modelsRes.result as {
        isError: boolean;
        content: Array<{ type: string; text: string }>;
        structuredContent: { modelCount: number; models: Array<{ zdr: boolean }> };
      };
      expect(modelsPayload.isError).toBe(false);
      expect(modelsPayload.content[0]?.type).toBe('text');
      expect(JSON.parse(modelsPayload.content[0]!.text)).toEqual(modelsPayload.structuredContent);
      expect(modelsPayload.structuredContent.modelCount).toBeGreaterThan(0);
      expect(modelsPayload.structuredContent.models.every((m) => m.zdr === true)).toBe(true);

      // 2. Receipt Verifier tool execution (valid + silent swap)
      const validVerify = await rpcCall(app, env, sc.path, 'tools/call', {
        name: sc.verifyTool,
        arguments: { receipt_id: validReceiptId },
      });
      const validPayload = validVerify.result as {
        isError: boolean;
        content: Array<{ type: string; text: string }>;
        structuredContent: {
          ok: boolean;
          signature_valid: boolean;
          model_match_valid: boolean;
          silent_swap_detected: boolean;
          key_id: string;
        };
      };
      expect(validPayload.isError).toBe(false);
      expect(JSON.parse(validPayload.content[0]!.text)).toEqual(validPayload.structuredContent);
      expect(validPayload.structuredContent.ok).toBe(true);
      expect(validPayload.structuredContent.signature_valid).toBe(true);
      expect(validPayload.structuredContent.model_match_valid).toBe(true);
      expect(validPayload.structuredContent.silent_swap_detected).toBe(false);
      expect(validPayload.structuredContent.key_id).toBe(TEST_KEY_ID);

      wrongRow.mockResolvedValueOnce(validReceipt);
      const mismatched = await rpcCall(app, env, sc.path, 'tools/call', {
        name: sc.verifyTool, arguments: { receipt_id: alternateId },
      });
      expect(mismatched.result).toMatchObject({
        isError: true, structuredContent: { receipt_id: alternateId, ok: false, signature_valid: false },
      });
      expect(mismatched.result?.structuredContent).not.toHaveProperty('receipt');

      const swapVerify = await rpcCall(app, env, sc.path, 'tools/call', {
        name: sc.verifyTool,
        arguments: { receipt_id: swapReceiptId },
      });
      const swapPayload = swapVerify.result as {
        isError: boolean;
        structuredContent: { ok: boolean; silent_swap_detected: boolean; signature_valid: boolean };
      };
      expect(swapPayload.isError).toBe(true);
      expect(swapPayload.structuredContent.ok).toBe(false);
      expect(swapPayload.structuredContent.signature_valid).toBe(true);
      expect(swapPayload.structuredContent.silent_swap_detected).toBe(true);

      // 3. Live Observatory tool execution
      const obsRes = await rpcCall(app, env, sc.path, 'tools/call', {
        name: sc.observatoryTool,
        arguments: { filter: 'all', sort: 'speed' },
      });
      const obsPayload = obsRes.result as {
        isError: boolean;
        content: Array<{ type: string; text: string }>;
        structuredContent: {
          summary: { total_providers: number; silent_swaps_24h: number };
          providers: Array<{ provider: string; authMode: string; zdr: boolean }>;
          silent_swap_alerts: { total_24h: number; incidents: unknown[] };
          fastest_routes: unknown[];
        };
      };
      expect(obsPayload.isError).toBe(false);
      expect(JSON.parse(obsPayload.content[0]!.text)).toEqual(obsPayload.structuredContent);
      expect(obsPayload.structuredContent.summary.total_providers).toBe(PROVIDER_LIST.length);
      expect(obsPayload.structuredContent.providers).toHaveLength(PROVIDER_LIST.length);
      expect(obsPayload.structuredContent.fastest_routes).toEqual(expect.arrayContaining([
        expect.objectContaining({ modelId: validReceipt.modelServed, provider: 'groq', successRatePct: 100 }),
        expect.objectContaining({ modelId: validReceipt.modelServed, provider: 'openrouter', successRatePct: 33.3 }),
      ]));
      for (const filter of ['zdr', 'oauth']) {
        const filtered = await rpcCall(app, env, sc.path, 'tools/call', {
          name: sc.observatoryTool, arguments: { filter, sort: 'speed' },
        });
        const subset = (filtered.result as typeof obsPayload).structuredContent;
        const eligible = new Set(subset.providers.map((row) => row.provider));
        expect(subset.providers.every((p) => filter === 'zdr' ? p.zdr : p.authMode === 'oauth')).toBe(true);
        expect(subset.fastest_routes).toEqual(obsPayload.structuredContent.fastest_routes
          .filter((route) => eligible.has((route as { provider: string }).provider)));
        expect(subset.summary).toEqual(obsPayload.structuredContent.summary);
      }
      expect(obsPayload.structuredContent.silent_swap_alerts).toMatchObject({
        total_24h: 1, incidents: [{ type: 'silent-swap', receiptId: swapReceipt.receiptId }],
      });
    }
  });

  it('refuses partial or duplicate chains and applies the authenticated model scope to recommendations', async () => {
    const kv = new MockKVNamespace();
    const env = createEnv({ GATEWAY_KV: kv });
    const app = createGatewayApp({ fetchImpl: async () => new Response(null, { status: 401 }) });
    const allowed = ALL_MODELS.find(m => m.routes.some(r => r.privacyPolicy === 'zdr'))!;
    const denied = ALL_MODELS.find(m => m.id !== allowed.id)!;
    const key = 'wsl_live_scoped_mcp_fixture';
    await seedApiKeyInKv(kv, key, { allowedModels: [allowed.id], scopePreset: 'custom', zdrOnly: true });
    const check = async (model?: string) => (await rpcCall(app, env, '/mcp', 'tools/call', {
      name: 'wireseal_can_run', arguments: { model },
    }, key)).result?.structuredContent;
    expect(await check([allowed.id, 'unknown', denied.id].join(','))).toMatchObject({ statusCodeOnDispatch: 404 });
    expect(await check([allowed.id, denied.id, allowed.id].join(','))).toMatchObject({ statusCodeOnDispatch: 404 });
    expect(await check(Array(9).fill(allowed.id).join(','))).toMatchObject({ statusCodeOnDispatch: 422 });
    expect(await check(denied.id + ':never-stop')).toMatchObject({ eligible: false, statusCodeOnDispatch: 403 });
    expect(await check()).toMatchObject({ eligible: true, resolvedModel: allowed.id, recommendedSlug: allowed.id + ':zdr' });
  });

  it.each([
    ['/mcp', 'wireseal_list_live_models'],
    ['/docs/mcp', 'list_free_models'],
  ] as const)('uses the full compatible pool for ZDR alias discovery and preflight on %s', async (path, name) => {
    const app = createGatewayApp({ fetchImpl: async () => Response.json({ data: [] }) });
    const env = createEnv({ GATEWAY_KV: new MockKVNamespace() });
    const list = await rpcCall(app, env, path, 'tools/call', { name, arguments: { zdr_only: true } });
    const preflight = await rpcCall(app, env, path, 'tools/call', {
      name: 'wireseal_can_run', arguments: { model: 'wireseal/flagship:zdr:fast' },
    });
    expect(list.result?.structuredContent).toMatchObject({
      aliases: expect.arrayContaining([expect.objectContaining({ id: 'wireseal/flagship' })]),
    });
    expect(preflight.result?.structuredContent).toMatchObject({
      eligible: true, statusCodeOnDispatch: 200, recommendedSlug: expect.stringMatching(/:zdr:fast$/),
    });
  });

  it('retains the fast modifier when recommending a specific route', async () => {
    const app = createGatewayApp({ fetchImpl: async () => Response.json({ data: [] }) });
    const model = ALL_MODELS.find((m) => m.routes.some((r) => r.privacyPolicy === 'zdr'))!;
    const result = await rpcCall(app, createEnv(), '/mcp', 'tools/call', {
      name: 'wireseal_can_run', arguments: { model: model.id + ':fast:ZDR' },
    });
    expect(result.result?.structuredContent).toMatchObject({
      eligible: true, recommendedSlug: model.id + ':zdr:fast',
    });
  });

  it('evaluates wireseal_can_run preflight accurately for normal, :never-stop, :zdr eligible, and fail-closed :zdr 422 conflicts on both /mcp and /docs/mcp', async () => {
    const kv = new MockKVNamespace();
    const env = createEnv({ GATEWAY_KV: kv });
    const app = createGatewayApp();

    const zdrModel = ALL_MODELS.find(
      (m) =>
        m.supportsTools &&
        m.routes.some(
          (r) => r.privacyPolicy === 'zdr' && JSON_SCHEMA_NATIVE_PROVIDERS.has(r.provider),
        ),
    )!;
    const nonZdrOnlyModel = ALL_MODELS.find((m) =>
      m.routes.every((r) => r.privacyPolicy !== 'zdr'),
    )!;
    expect(zdrModel).toBeDefined();
    expect(nonZdrOnlyModel).toBeDefined();

    for (const path of ['/mcp', '/docs/mcp'] as const) {
      // 1. Normal live model
      const normalRes = await rpcCall(app, env, path, 'tools/call', {
        name: 'wireseal_can_run',
        arguments: { model: zdrModel.id },
      });
      const normal = (normalRes.result as {
        isError: boolean;
        structuredContent: {
          eligible: boolean;
          resolvedModel: string;
          statusCodeOnDispatch: number;
          eligibleProviders: string[];
          zdrProviders: string[];
          contextLength: number;
          conflicts: string[];
          recommendedSlug: string;
        };
      }).structuredContent;
      expect(normal.eligible).toBe(true);
      expect(normal.statusCodeOnDispatch).toBe(200);
      expect(normal.resolvedModel).toBe(zdrModel.id);
      expect(normal.eligibleProviders.length).toBeGreaterThan(0);
      expect(normal.contextLength).toBe(zdrModel.contextLength);
      expect(normal.conflicts).toEqual([]);
      expect(normal.recommendedSlug).toBe(zdrModel.id);

      // 2. :never-stop modifier
      const neverStopRes = await rpcCall(app, env, path, 'tools/call', {
        name: 'wireseal_can_run',
        arguments: { model: `${nonZdrOnlyModel.id}:never-stop` },
      });
      const neverStop = (neverStopRes.result as {
        structuredContent: {
          eligible: boolean;
          statusCodeOnDispatch: number;
          recommendedSlug: string;
          conflicts: string[];
        };
      }).structuredContent;
      expect(neverStop.eligible).toBe(true);
      expect(neverStop.statusCodeOnDispatch).toBe(200);
      expect(neverStop.recommendedSlug).toContain(':never-stop');
      expect(neverStop.conflicts).toEqual([]);

      // 3. :zdr eligible with tools + json_schema
      const zdrOkRes = await rpcCall(app, env, path, 'tools/call', {
        name: 'wireseal_can_run',
        arguments: {
          model: `${zdrModel.id}:zdr`,
          require_zdr: true,
          need_tools: true,
          need_json_schema: true,
        },
      });
      const zdrOk = (zdrOkRes.result as {
        structuredContent: {
          eligible: boolean;
          statusCodeOnDispatch: number;
          eligibleProviders: string[];
          zdrProviders: string[];
          recommendedSlug: string;
          conflicts: string[];
        };
      }).structuredContent;
      expect(zdrOk.eligible).toBe(true);
      expect(zdrOk.statusCodeOnDispatch).toBe(200);
      expect(zdrOk.zdrProviders.length).toBeGreaterThan(0);
      expect(zdrOk.eligibleProviders.every((p) => zdrOk.zdrProviders.includes(p))).toBe(true);
      expect(zdrOk.recommendedSlug).toContain(':zdr');
      expect(zdrOk.conflicts).toEqual([]);

      // 4. Fail-closed :zdr conflict on non-ZDR-only pinned model -> HTTP 422, NEVER downgrades!
      const zdrFailRes = await rpcCall(app, env, path, 'tools/call', {
        name: 'wireseal_can_run',
        arguments: {
          model: `${nonZdrOnlyModel.id}:zdr`,
          require_zdr: true,
        },
      });
      const zdrFail = (zdrFailRes.result as {
        isError: boolean;
        structuredContent: {
          eligible: boolean;
          resolvedModel: string;
          statusCodeOnDispatch: number;
          eligibleProviders: string[];
          zdrProviders: string[];
          conflicts: string[];
          recommendedSlug: string;
        };
      }).structuredContent;
      expect(zdrFail.eligible).toBe(false);
      expect(zdrFail.statusCodeOnDispatch).toBe(422);
      expect(zdrFail.resolvedModel).toBe(nonZdrOnlyModel.id);
      expect(zdrFail.eligibleProviders).toEqual([]);
      expect(zdrFail.zdrProviders).toEqual([]);
      expect(zdrFail.conflicts.some((c) => c.toLowerCase().includes('fail-closed :zdr'))).toBe(
        true,
      );
      expect(zdrFail.recommendedSlug).toContain(':zdr');

      // 5. Auto-negotiation without model slug (prompt-free capability selection)
      const autoRes = await rpcCall(app, env, path, 'tools/call', {
        name: 'wireseal_can_run',
        arguments: {
          require_zdr: true,
          min_context: 32_000,
          need_tools: true,
          need_json_schema: true,
        },
      });
      const autoDecision = (autoRes.result as {
        structuredContent: {
          eligible: boolean;
          statusCodeOnDispatch: number;
          resolvedModel: string | null;
          eligibleProviders: string[];
          zdrProviders: string[];
          contextLength: number;
          recommendedSlug: string;
        };
      }).structuredContent;
      expect(autoDecision.eligible).toBe(true);
      expect(autoDecision.statusCodeOnDispatch).toBe(200);
      expect(autoDecision.resolvedModel).toBeTruthy();
      expect(autoDecision.contextLength).toBeGreaterThanOrEqual(32_000);
      expect(autoDecision.eligibleProviders.every((p) => autoDecision.zdrProviders.includes(p))).toBe(
        true,
      );
      expect(autoDecision.recommendedSlug).toContain(':zdr');

      // 6. Unsatisfiable min_context fails closed with 422
      const ctxFailRes = await rpcCall(app, env, path, 'tools/call', {
        name: 'wireseal_can_run',
        arguments: {
          model: zdrModel.id,
          min_context: 9_999_999,
        },
      });
      const ctxFail = (ctxFailRes.result as {
        structuredContent: { eligible: boolean; statusCodeOnDispatch: number; conflicts: string[] };
      }).structuredContent;
      expect(ctxFail.eligible).toBe(false);
      expect(ctxFail.statusCodeOnDispatch).toBe(422);
      expect(ctxFail.conflicts.length).toBeGreaterThan(0);

      // 6b. :online + :zdr fails closed with 422
      const onlineZdrRes = await rpcCall(app, env, path, 'tools/call', {
        name: 'wireseal_can_run',
        arguments: {
          model: `${zdrModel.id}:online:zdr`,
        },
      });
      const onlineZdr = (onlineZdrRes.result as {
        structuredContent: { eligible: boolean; statusCodeOnDispatch: number; conflicts: string[] };
      }).structuredContent;
      expect(onlineZdr.eligible).toBe(false);
      expect(onlineZdr.statusCodeOnDispatch).toBe(422);
      expect(onlineZdr.conflicts.some((c) => c.includes(':online'))).toBe(true);
    }

    // 7. When all ZDR routes of a ZDR-capable model are pruned in KV health snapshot, :zdr fails closed with 422
    const nowIso = new Date().toISOString();
    const prunedRoutes: Record<string, RouteHealthEntry> = {};
    for (const r of zdrModel.routes) {
      if (r.privacyPolicy === 'zdr') {
        const routeKey = `${r.provider}:${r.upstreamModelId}`;
        prunedRoutes[routeKey] = {
          routeKey,
          state: 'pruned',
          consecutivePasses: 0,
          consecutiveFailures: 5,
          lastCheckedAt: nowIso,
          lastErrorCode: 'upstream_503',
          lastErrorMessage: 'ZDR route pruned in test',
          checkSource: 'passive-gateway',
        };
      }
    }
    const healthSnapshot: ModelHealthSnapshotV1 = {
      version: 1,
      updatedAt: nowIso,
      probesExecuted: 5,
      models: {
        [zdrModel.id]: {
          modelId: zdrModel.id,
          state: 'degraded',
          healthyRoutes: Math.max(0, zdrModel.routes.length - Object.keys(prunedRoutes).length),
          totalRoutes: zdrModel.routes.length,
          consecutivePasses: 0,
          consecutiveFailures: 5,
          lastCheckedAt: nowIso,
          routes: prunedRoutes,
        },
      },
    };
    await kv.put(KV_MODELS_HEALTH_KEY, JSON.stringify(healthSnapshot));

    const prunedZdrRes = await rpcCall(app, env, '/mcp', 'tools/call', {
      name: 'wireseal_can_run',
      arguments: { model: `${zdrModel.id}:zdr`, require_zdr: true },
    });
    const prunedZdr = (prunedZdrRes.result as {
      structuredContent: {
        eligible: boolean;
        statusCodeOnDispatch: number;
        eligibleProviders: string[];
        zdrProviders: string[];
      };
    }).structuredContent;
    expect(prunedZdr.eligible).toBe(false);
    expect(prunedZdr.statusCodeOnDispatch).toBe(422);
    expect(prunedZdr.eligibleProviders).toEqual([]);
    expect(prunedZdr.zdrProviders).toEqual([]);
  });
});
