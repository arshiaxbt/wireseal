// SPDX-License-Identifier: AGPL-3.0-only
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { NextRequest } from 'next/server';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { proxy } from '@/proxy';
import { NON_DEFAULT_LOCALES } from '../i18n/routing';
import { renderRouteMarkdown } from '../markdown-pages';

type Worker = {
  fetch(req: Request, env: { origin: (req: Request) => Response; ASSETS?: { fetch: () => Promise<Response> } }, ctx: { waitUntil: (task: Promise<unknown>) => void }): Promise<Response>;
};

let dir: string;
let worker: Worker;
beforeAll(async () => {
  const { buildWrapperSource } = await import(
    pathToFileURL(resolve(import.meta.dirname, '../../../scripts/wrap-open-next-edge-cache.mjs')).href
  );
  dir = await mkdtemp(join(tmpdir(), 'wireseal-negotiation-'));
  await writeFile(join(dir, 'worker-inner.js'), `
    export const DOQueueHandler = class {};
    export const DOShardedTagCache = class {};
    export const BucketCachePurge = class {};
    export default { fetch(request, env) { return env.origin(request); } };
  `);
  await writeFile(join(dir, 'worker.mjs'), buildWrapperSource('negotiation',
    ['/models', '/ar/models', '/providers/groq', '/guides'], {
      '/models': 60,
      '/ar/models': 60,
      '/providers/groq': 300,
    }));
  worker = (await import(pathToFileURL(join(dir, 'worker.mjs')).href)).default;
});
afterAll(async () => {
  if (dir) await rm(dir, { recursive: true, force: true });
});
afterEach(() => vi.unstubAllGlobals());

async function viaEdge(
  request: Request,
  origin = (_: Request) => new Response(null),
  assets?: { fetch: () => Promise<Response> },
) {
  const match = vi.fn(async (_req: Request) => undefined);
  const put = vi.fn(async (_req: Request, _res: Response) => undefined);
  const tasks: Promise<unknown>[] = [];
  vi.stubGlobal('caches', { default: { match, put } });
  const result = await worker.fetch(request, { origin, ASSETS: assets }, { waitUntil: task => tasks.push(task) });
  await Promise.all(tasks);
  return { result, match, put };
}

describe('Markdown negotiation at the proxy and edge', () => {
  it.each([
    ['/developers/reference', '*/*', true],
    ['/guides', 'text/markdown;q=0, */*', false],
    ['/guides', 'TEXT/MARKDOWN; Q=0.0', false],
    ['/guides', 'text/*;q=0, */*', false],
    ['/guides', '*/*;q=0', false],
    ['/guides', 'text/html;q=0.9, text/markdown;q=0.4', false],
    ['/guides', 'text/html;q=0.3, text/markdown;q=0.8', true],
    ['/guides', 'text/markdown, text/html', true],
    ['/guides', 'text/markdown;q=0.5, text/*;q=0', true],
    ['/guides', 'application/json', false],
    ['/guides', '', true],
    ['/guides', 'text/html, text/markdown', false],
    ['/guides', '*/*', true],
  ] as const)('negotiates %s with %s consistently for bot GET, HEAD and cache keys', async (path, accept, md) => {
    const headers = { 'user-agent': 'Claude-User', accept };
    const get = new NextRequest('https://wireseal.dev' + path, { headers });
    const head = new NextRequest(get.url, { headers, method: 'HEAD' });
    for (const request of [get, head]) {
      expect.soft(proxy(request).headers.has('x-middleware-rewrite')).toBe(md);
    }
    const { match } = await viaEdge(get);
    const cacheKey = match.mock.calls[0]?.[0].url;
    expect.soft(cacheKey && new URL(cacheKey).searchParams.get('__ws_fmt')).toBe(md ? 'md' : 'html');
    const { result } = await viaEdge(head);
    expect(result.headers.get('content-type')).toContain(md ? 'text/markdown' : 'text/html');
  });

  it('advertises English for English Markdown from localized routes', async () => {
    for (const locale of NON_DEFAULT_LOCALES) {
      for (const path of ['/' + locale + '/models', '/' + locale + '/models.md']) {
        const get = new NextRequest('https://wireseal.dev' + path, { headers: { accept: 'text/markdown' } });
        expect.soft(proxy(get).headers.get('content-language'), path).toBe('en');
        const { result } = await viaEdge(new NextRequest(get.url, { method: 'HEAD', headers: get.headers }));
        expect.soft(result.headers.get('content-language'), path).toBe('en');
        expect.soft(result.headers.get('content-type'), path).toContain('text/markdown');
      }
    }
  });

  it.each(['/index.md', '/pricing.md', '/pt/keys', '/fa/chat'])('uses English Markdown on HEAD %s', async path => {
    const { result } = await viaEdge(new NextRequest('https://wireseal.dev' + path, {
      method: 'HEAD', headers: { accept: 'text/markdown' },
    }));
    expect(result.headers.get('content-language')).toBe('en');
    expect(result.headers.get('content-type')).toContain('text/markdown');
  });

  it('provides a lookup guide for valid receipt twins without asserting any verdict', () => {
    const id = 'rcpt_example0123';
    for (const prefix of ['', '/ja']) {
      const path = prefix + '/verify/' + id;
      const { status, markdown } = renderRouteMarkdown(path);
      expect(status).toBe(200);
      expect(markdown).toContain('wireseal-verify receipt ' + id);
      expect(markdown).toContain('/v1/receipts/' + id);
      expect(renderRouteMarkdown(path + '/unknown').status).toBe(404);
    }
    expect(renderRouteMarkdown('/verify/invalid').status).toBe(404);
  });
});

describe('edge response semantics', () => {
  const url = 'https://wireseal.dev/guides';
  it.each([204, 205, 304])('preserves a %i response without manufacturing a body', async status => {
    const { result, put } = await viaEdge(new Request(url), () => new Response(null, {
      status, headers: { 'content-type': 'text/html', etag: '"guide-v1"' },
    }));
    expect(result.status).toBe(status);
    expect(result.body).toBeNull();
    expect(result.headers.get('etag')).toBe('"guide-v1"');
    expect(put).not.toHaveBeenCalled();
  });

  it.each([
    ['cache-control', 'private'],
    ['cache-control', 'public, no-store'],
    ['cache-control', 'no-cache, must-revalidate'],
    ['cache-control', 'public, max-age=60, s-maxage=0'],
    ['cache-control', 'public, max-age=0, must-revalidate'],
    ['vary', '*'],
    ['vary', 'Accept, Cookie'],
    ['vary', 'Authorization'],
  ] as const)('does not publicly cache HTML with %s set to %s', async (name, value) => {
    const headers = { [name]: value };
    const { result, put } = await viaEdge(new Request(url), () => new Response('guide', {
      headers: { 'content-type': 'text/html', ...headers },
    }));
    expect(put).not.toHaveBeenCalled();
    expect(result.headers.get('cache-control')).toBe(new Headers(headers).get('cache-control'));
    expect(await result.text()).toBe('guide');
  });

  it.each([
    ['cache-control', 'no-store'],
    ['cache-control', 'no-cache'],
    ['cache-control', 'max-age=0'],
    ['if-none-match', '"guide-v2"'],
    ['if-modified-since', 'Thu, 01 Jan 1970 00:00:00 GMT'],
    ['range', 'bytes=10-20'],
  ])('passes %s through to the origin instead of reusing the generic HTML entry', async (name, value) => {
    const origin = vi.fn(() => new Response('fresh', { headers: { 'content-type': 'text/html' } }));
    const { match, put, result } = await viaEdge(new Request(url, { headers: { [name]: value } }), origin);
    expect(match).not.toHaveBeenCalled();
    expect(put).not.toHaveBeenCalled();
    expect(origin).toHaveBeenCalledOnce();
    expect(await result.text()).toBe('fresh');
  });

  it('caps shared cache lifetimes at the selected origin directive', async () => {
    for (const [control, ttl] of [['public, max-age=7', 7], ['max-age=0, s-maxage=13', 13]] as const) {
      const { put } = await viaEdge(new Request(url), () => new Response('fresh', {
        headers: { 'content-type': 'text/html', 'cache-control': control },
      }));
      expect(put.mock.calls[0]?.[1].headers.get('cache-control')).toContain('s-maxage=' + ttl + ',');
    }
  });

  it('keeps the existing cache path for ordinary public HTML', async () => {
    const { result, put } = await viaEdge(new Request(url), () => new Response('public', {
      headers: { 'content-type': 'text/html', 'cache-control': 'public, max-age=0, s-maxage=300' },
    }));
    expect(put).toHaveBeenCalledOnce();
    expect(await result.text()).toBe('public');
  });
});

describe('streaming edge cache misses', () => {
  it.each(['public, s-maxage=300', 'private, no-store'])('delivers the first HTML bytes before EOF for %s', async control => {
    const encoder = new TextEncoder();
    let source!: ReadableStreamDefaultController<Uint8Array>;
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        source = controller;
        source.enqueue(encoder.encode('<html>'));
      },
    });
    const output = viaEdge(new Request('https://wireseal.dev/guides'), () => new Response(stream, {
      headers: { 'content-type': 'text/html', 'cache-control': control },
    }));
    let timer: ReturnType<typeof setTimeout> | undefined;
    const first = output.then(async ({ result, put }) => {
      const reader = result.body!.getReader();
      return { chunk: await reader.read(), reader, put };
    });
    const ready = await Promise.race([
      first,
      new Promise<null>(resolve => { timer = setTimeout(() => resolve(null), 300); }),
    ]);
    clearTimeout(timer);
    source.enqueue(encoder.encode('</html>'));
    source.close();
    const { reader, put, chunk } = await first;
    expect(new TextDecoder().decode(chunk.value)).toBe('<html>');
    expect(ready).not.toBeNull();
    expect(new TextDecoder().decode((await reader.read()).value)).toBe('</html>');
    expect((await reader.read()).done).toBe(true);
    if (control.startsWith('public')) {
      expect(await put.mock.calls[0]?.[1].text()).toBe('<html></html>');
    } else {
      expect(put).not.toHaveBeenCalled();
    }
  });

  it('defers legacy scripts during HTML rewriting without altering async or modern scripts', async () => {
    const scripts = [new Map([['nomodule', '']]), new Map([['nomodule', ''], ['async', '']]), new Map([['type', 'module']])];
    vi.stubGlobal('HTMLRewriter', class {
      on(selector: string, handler: { element(el: unknown): void }) {
        if (selector === 'script') {
          for (const attrs of scripts) {
            handler.element({
              getAttribute: (name: string) => attrs.get(name) ?? null,
              hasAttribute: (name: string) => attrs.has(name),
              setAttribute: (name: string, value: string) => attrs.set(name, value),
            });
          }
        }
        return this;
      }
      transform(response: Response) { return response; }
    });
    const { result } = await viaEdge(new Request('https://wireseal.dev/guides'), () =>
      new Response('<html></html>', { headers: { 'content-type': 'text/html', etag: '"original"' } }));
    expect(await result.text()).toBe('<html></html>');
    expect(result.headers.get('etag')).toBeNull();
    expect(scripts.map(attrs => attrs.has('defer'))).toEqual([true, false, false]);
    expect(scripts.every(attrs => attrs.has('nonce'))).toBe(true);
  });
});

describe('revalidating routes at the edge', () => {
  it.each([['/models', 60], ['/ar/models', 60], ['/providers/groq', 300]] as const)(
    'does not serve build-time availability on %s and caps its cache lifetime at %i seconds', async (path, ttl) => {
      const assets = { fetch: vi.fn(async () => new Response('build-time')) };
      const { result, put } = await viaEdge(new Request('https://wireseal.dev' + path),
        () => new Response('current', { headers: { 'content-type': 'text/html' } }), assets);
      expect(assets.fetch).not.toHaveBeenCalled();
      expect(await result.text()).toBe('current');
      expect(put.mock.calls[0]?.[1].headers.get('cache-control')).toContain('s-maxage=' + ttl + ',');
    },
  );

  it('only stages explicitly static canonical routes declared in the Next.js manifest', async () => {
    const { htmlCachePolicy } = await import(
      pathToFileURL(resolve(import.meta.dirname, '../../../scripts/wrap-open-next-edge-cache.mjs')).href
    );
    const policy = htmlCachePolicy({
      '/guides': { initialRevalidateSeconds: false },
      '/models': { initialRevalidateSeconds: 60 },
      '/ar/models': { initialRevalidateSeconds: 60 },
      '/providers/groq': { initialRevalidateSeconds: 300 },
      '/chat': { initialRevalidateSeconds: false },
      '/keys': { initialRevalidateSeconds: false },
      '/models/unknown': { initialRevalidateSeconds: false },
      '/pricing': {},
    });
    expect([...policy.staticPaths]).toEqual(['/guides']);
    expect(policy.revalidateSeconds).toEqual({ '/models': 60, '/ar/models': 60, '/providers/groq': 300 });
    expect(htmlCachePolicy({}).staticPaths.size).toBe(0);
  });

  it('still serves a static guide from the staged HTML assets', async () => {
    const { result } = await viaEdge(new Request('https://wireseal.dev/guides'),
      () => new Response('origin'), { fetch: async () => new Response('guide') });
    expect(result.headers.get('x-wireseal-edge-cache')).toBe('STATIC-ASSET');
    expect(await result.text()).toBe('guide');
  });
});
