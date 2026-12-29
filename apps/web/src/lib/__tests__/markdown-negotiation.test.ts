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
