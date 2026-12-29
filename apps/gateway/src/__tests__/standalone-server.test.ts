// SPDX-License-Identifier: AGPL-3.0-only
import { once } from 'node:events';
import { connect } from 'node:net';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { startStandaloneServer } from '../standalone.js';

const key = `standalone-test-${'0'.repeat(16)}`;
const host = '127.0.0.1';

async function listen(env: NodeJS.ProcessEnv = {}) {
  const server = startStandaloneServer({ port: 0, env: { HOST: host, ...env } });
  onTestFinished(() => server.close());
  const port = await server.ready;
  return { ...server, port, origin: `http://${host}:${port}` };
}

describe('standalone Node HTTP server', () => {
  it('honors PORT and rejects a busy port without crashing or closing the first server', async () => {
    const { port, origin } = await listen();
    const duplicate = startStandaloneServer({ env: { PORT: String(port), HOST: host } });
    await expect(duplicate.ready).rejects.toMatchObject({ code: 'EADDRINUSE' });
    await duplicate.close();
    expect((await fetch(origin + '/health')).status).toBe(200);
  });

  it.each(['-1', '65536', '8080oops', '1.5', '0x1f90'])('rejects invalid PORT %s', (PORT) => {
    expect(() => startStandaloneServer({ env: { PORT, HOST: host } })).toThrow(/PORT/);
  });

  it('rejects a weak configured key without echoing it', () => {
    expect(() =>
      startStandaloneServer({ port: 0, env: { HOST: host, WIRESEAL_SELFHOST_API_KEY: '  short  ' } }),
    ).toThrow(/^WIRESEAL_SELFHOST_API_KEY must be at least 16 characters\.$/);
  });

  it('keeps GET and HEAD probes public, uncached and available on both address families', async () => {
    const { origin, port } = await listen({ HOST: '::', WIRESEAL_SELFHOST_API_KEY: key });
    for (const path of ['/health', '/ready']) {
      const res = await fetch(origin + path);
      expect(res.status).toBe(200);
      expect(res.headers.get('cache-control')).toBe('no-store');
      expect(await res.json()).toMatchObject({ ok: true });
      const head = await fetch(`http://[::1]:${port}${path}`, { method: 'HEAD' });
      expect(head.status).toBe(200);
      expect(await head.text()).toBe('');
    }
  });

  it('distinguishes liveness from unusable signing configuration', async () => {
    const { origin } = await listen({ WIRESEAL_ED25519_PRIVATE_KEY: 'invalid-private-key' });
    expect((await fetch(origin + '/health')).status).toBe(200);
    const res = await fetch(origin + '/ready');
    expect(res.status).toBe(503);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(await res.json()).toEqual({ ok: false });
  });

  it('requires the configured key even on public v1 routes and accepts either header', async () => {
    const { origin } = await listen({ WIRESEAL_SELFHOST_API_KEY: `  ${key}  ` });
    for (const path of ['/v1/models', '/api/models', '/v1/jwks', '/v1/sandbox', '/%761/jwks', '/mcp', '/mcp/server-card', '/docs/mcp', '/docs/mcp/server-card']) {
      expect((await fetch(origin + path)).status).toBe(401);
    }
    const url = origin + '/v1/jwks';
    const bad = await fetch(url, { headers: { 'x-api-key': 'wrong' } });
    expect(bad.status).toBe(401);
    expect(await bad.text()).not.toContain(key);
    expect((await fetch(url, { method: 'OPTIONS' })).status).toBe(204);
    for (const headers of [
      new Headers({ authorization: `Bearer ${key}` }),
      new Headers({ 'x-api-key': key }),
    ]) {
      const res = await fetch(url, { headers });
      expect(res.status).toBe(200);
      expect(res.headers.get('cache-control')).toContain('no-store');
    }
  });

  it('authenticates a static x-api-key even when it has a playground prefix', async () => {
    const secret = 'wsl_play_standalone_key';
    const { origin } = await listen({ WIRESEAL_SELFHOST_API_KEY: secret });
    const res = await fetch(origin + '/v1/chat/completions', {
      method: 'POST',
      headers: { 'x-api-key': secret, 'Content-Type': 'application/json' },
      body: '{}',
    });
    // The request reaches payload validation without requiring Turnstile or an upstream.
    expect(res.status).toBe(400);
  });

  it('preserves public discovery and normal inference auth without a static key', async () => {
    const { origin } = await listen({ WIRESEAL_SELFHOST_API_KEY: '' });
    expect((await fetch(origin + '/v1/jwks')).status).toBe(200);
    const res = await fetch(origin + '/v1/chat/completions', {
      method: 'POST',
      headers: { 'x-provider-key': 'provider-only' },
    });
    expect(res.status).toBe(401);
  });

  it('rejects malformed hosts and non-origin targets and never rewrites standalone sandbox hosts', async () => {
    const { port } = await listen();
    const request = async (target: string, authority: string) => {
      const socket = connect(port, host);
      await once(socket, 'connect');
      socket.write(`GET ${target} HTTP/1.1\r\nHost: ${authority}\r\nConnection: close\r\n\r\n`);
      const [data] = await once(socket, 'data');
      socket.destroy();
      return data.toString();
    };
    expect(await request('http://example.test/health', 'localhost')).toContain('400 Bad Request');
    expect(await request('/health', 'host@other.test')).toContain('400 Bad Request');
    expect(await request('/health', 'localhost:99999')).toContain('400 Bad Request');
    const root = await request('/', 'sandbox.wireseal.dev');
    expect(root).not.toMatch(/x-wireseal-sandbox: true/i);
  });

  it('allows audio above 12 MiB while retaining the default request cap elsewhere', async () => {
    const { origin } = await listen({ WIRESEAL_SELFHOST_API_KEY: key });
    const body = new Uint8Array(12 * 1024 * 1024 + 1);
    const send = (path: string) => fetch(origin + path, { method: 'POST', body });
    expect((await send('/v1/chat/completions')).status).toBe(413);
    expect((await send('/v1/audio/transcriptions?format=json')).status).toBe(401);
  });

  async function beginUpload(port: number) {
    const socket = connect(port, host);
    onTestFinished(() => {
      socket.destroy();
    });
    await once(socket, 'connect');
    socket.write(
      'POST /v1/chat/completions HTTP/1.1\r\nHost: localhost\r\n' +
        'Expect: 100-continue\r\nContent-Length: 2\r\nConnection: close\r\n\r\n',
    );
    const [interim] = await once(socket, 'data');
    expect(interim.toString()).toContain('100 Continue');
    return socket;
  }

  it('can close before listening without leaving process signal handlers behind', async () => {
    const term = process.listenerCount('SIGTERM');
    const interrupt = process.listenerCount('SIGINT');
    const server = startStandaloneServer({ port: 0, host, env: {} });
    await server.close();
    expect(process.listenerCount('SIGTERM')).toBe(term);
    expect(process.listenerCount('SIGINT')).toBe(interrupt);
  });

  it('closes stalled connections at the shutdown deadline', async () => {
    const server = startStandaloneServer({ port: 0, host, env: {} });
    const socket = await beginUpload(await server.ready);
    const disconnected = once(socket, 'close');
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const result = expect(server.close()).rejects.toThrow('shutdown timed out');
      await vi.advanceTimersByTimeAsync(8_000);
      await result;
      await disconnected;
    } finally {
      vi.useRealTimers();
    }
  });

  it('drains an in-flight request and makes repeated close calls safe', async () => {
    const { port, close } = await listen();
    const socket = await beginUpload(port);
    const closed = close();
    const response = once(socket, 'data');
    socket.write('{}');
    expect((await response)[0].toString()).toContain('401 Unauthorized');
    await Promise.all([closed, close()]);
    await close();
  });
});
