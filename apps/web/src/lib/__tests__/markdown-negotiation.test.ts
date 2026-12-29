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
  fetch(req: Request, env: { origin: (req: Request) => Response }, ctx: { waitUntil: (task: Promise<unknown>) => void }): Promise<Response>;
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
  await writeFile(join(dir, 'worker.mjs'), buildWrapperSource('negotiation'));
  worker = (await import(pathToFileURL(join(dir, 'worker.mjs')).href)).default;
});
afterAll(async () => {
  if (dir) await rm(dir, { recursive: true, force: true });
});
afterEach(() => vi.unstubAllGlobals());

async function viaEdge(request: Request, origin = (_: Request) => new Response(null)) {
  const match = vi.fn(async (_req: Request) => undefined);
  const put = vi.fn(async (_req: Request, _res: Response) => undefined);
  const tasks: Promise<unknown>[] = [];
  vi.stubGlobal('caches', { default: { match, put } });
  const result = await worker.fetch(request, { origin }, { waitUntil: task => tasks.push(task) });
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
