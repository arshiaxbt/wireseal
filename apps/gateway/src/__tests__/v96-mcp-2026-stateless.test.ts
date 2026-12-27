// SPDX-License-Identifier: AGPL-3.0-only
import { describe, expect, it } from 'vitest';
import { MCP_PROTOCOL, MCP_STATELESS_PROTOCOL, MCP_SUPPORTED_PROTOCOLS } from '@wireseal/shared';
import { createGatewayApp } from '../index.js';

describe('MCP 2026-07-28 Stateless Spec (/mcp & /docs/mcp)', () => {
  const app = createGatewayApp();

  it('handles server/discover on /mcp with 2026-07-28 stateless metadata and headers', async () => {
    const res = await app.request('https://api.wireseal.dev/mcp', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'MCP-Protocol-Version': MCP_STATELESS_PROTOCOL,
        'Mcp-Method': 'server/discover',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 'disc-1',
        method: 'server/discover',
      }),
    });

    expect(res.status).toBe(200);
    expect(res.headers.get('Mcp-Method')).toBe('server/discover');
    expect(res.headers.get('MCP-Protocol-Version')).toBe(MCP_STATELESS_PROTOCOL);
    expect(res.headers.get('Mcp-Name')).toBeNull();

    const json = (await res.json()) as {
      result: {
        protocolVersion: string;
        supportedProtocolVersions: string[];
        stateless: boolean;
        serverInfo: { name: string };
        cache: { ttlMs: number; cacheScope: string };
      };
    };
    expect(json.result.protocolVersion).toBe('2026-07-28');
    expect(json.result.supportedProtocolVersions).toEqual([...MCP_SUPPORTED_PROTOCOLS]);
    expect(json.result.stateless).toBe(true);
    expect(json.result.serverInfo.name).toBe('wireseal-gateway');
    expect(json.result.cache).toEqual({ ttlMs: 300_000, cacheScope: 'public' });
  });

  it('handles server/discover on /docs/mcp without authentication', async () => {
    const res = await app.request('https://api.wireseal.dev/docs/mcp', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Mcp-Method': 'server/discover',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 'docs-disc-1',
        method: 'server/discover',
      }),
    });

    expect(res.status).toBe(200);
    expect(res.headers.get('Mcp-Method')).toBe('server/discover');
    expect(res.headers.get('MCP-Protocol-Version')).toBe('2026-07-28');
    const json = (await res.json()) as {
      result: { stateless: boolean; serverInfo: { name: string }; supportedProtocolVersions: string[] };
    };
    expect(json.result.stateless).toBe(true);
    expect(json.result.serverInfo.name).toBe('dev.wireseal/docs');
    expect(json.result.supportedProtocolVersions).toContain('2026-07-28');
  });

  it('negotiates protocolVersion on initialize and echoes Mcp-Method & Mcp-Name on tools/call', async () => {
    const initRes = await app.request('https://api.wireseal.dev/mcp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 1,
        method: 'initialize',
        params: { protocolVersion: '2026-07-28' },
      }),
    });
    expect(initRes.status).toBe(200);
    expect(initRes.headers.get('MCP-Protocol-Version')).toBe('2026-07-28');
    expect(initRes.headers.get('Mcp-Method')).toBe('initialize');
    const initJson = (await initRes.json()) as { result: { protocolVersion: string } };
    expect(initJson.result.protocolVersion).toBe('2026-07-28');

    const fallbackInitRes = await app.request('https://api.wireseal.dev/mcp', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 2,
        method: 'initialize',
      }),
    });
    expect(fallbackInitRes.headers.get('MCP-Protocol-Version')).toBe(MCP_PROTOCOL);

    const toolRes = await app.request('https://api.wireseal.dev/docs/mcp', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'MCP-Protocol-Version': '2026-07-28',
        'Mcp-Method': 'tools/call',
        'Mcp-Name': 'search_docs',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 3,
        method: 'tools/call',
        params: { name: 'search_docs', arguments: { query: 'zdr', limit: 2 } },
      }),
    });
    expect(toolRes.status).toBe(200);
    expect(toolRes.headers.get('Mcp-Method')).toBe('tools/call');
    expect(toolRes.headers.get('Mcp-Name')).toBe('search_docs');
    expect(toolRes.headers.get('MCP-Protocol-Version')).toBe('2026-07-28');
  });

  it('rejects mismatched Mcp-Method or Mcp-Name headers with HTTP 400 -32600 (anti-spoofing)', async () => {
    const badMethod = await app.request('https://api.wireseal.dev/mcp', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Mcp-Method': 'tools/list',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 'spoof-1',
        method: 'tools/call',
        params: { name: 'wireseal_list_live_models', arguments: {} },
      }),
    });
    expect(badMethod.status).toBe(400);
    const badMethodJson = (await badMethod.json()) as { error: { code: number; message: string } };
    expect(badMethodJson.error.code).toBe(-32600);
    expect(badMethodJson.error.message).toContain('Mcp-Method');

    const badName = await app.request('https://api.wireseal.dev/docs/mcp', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Mcp-Method': 'tools/call',
        'Mcp-Name': 'get_docs_page',
      },
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 'spoof-2',
        method: 'tools/call',
        params: { name: 'search_docs', arguments: { query: 'mcp' } },
      }),
    });
    expect(badName.status).toBe(400);
    const badNameJson = (await badName.json()) as { error: { code: number; message: string } };
    expect(badNameJson.error.code).toBe(-32600);
    expect(badNameJson.error.message).toContain('Mcp-Name');
  });

  it('exposes and allows MCP-Protocol-Version, Mcp-Method, and Mcp-Name in CORS preflight', async () => {
    const optRes = await app.request('https://api.wireseal.dev/mcp', {
      method: 'OPTIONS',
      headers: {
        Origin: 'https://wireseal.dev',
        'Access-Control-Request-Method': 'POST',
        'Access-Control-Request-Headers': 'Content-Type, Mcp-Method, Mcp-Name, MCP-Protocol-Version',
      },
    });
    expect(optRes.status).toBe(204);
    const allowed = (optRes.headers.get('Access-Control-Allow-Headers') || '').toLowerCase();
    const exposed = (optRes.headers.get('Access-Control-Expose-Headers') || '').toLowerCase();
    expect(allowed).toContain('mcp-method');
    expect(allowed).toContain('mcp-name');
    expect(allowed).toContain('mcp-protocol-version');
    expect(exposed).toContain('mcp-method');
    expect(exposed).toContain('mcp-name');
    expect(exposed).toContain('mcp-protocol-version');
  });
});
