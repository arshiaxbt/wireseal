// SPDX-License-Identifier: AGPL-3.0-only
import { Hono } from 'hono';
import { accepts } from 'hono/accepts';
import { resolveReceiptStore, safeWaitUntil, transparencyLogOrigin, type AppEnv } from '../env.js';
import { readPublicCache, writePublicCache } from '../lib/public-cache.js';

const C2SP_TILE_PATH_REGEX =
  /^tile\/(data|[0-9]{1,2})\/(x[0-9]{3}\/)*[0-9]{3}(\.p\/[1-9][0-9]{0,2})?$/;

export const transparencyRoute = new Hono<AppEnv>()
  .get('/v1/transparency/checkpoint', async (c) => {
    const origin = c.req.query('origin')?.trim() || transparencyLogOrigin(c.env);
    const format = c.req.query('format')?.trim().toLowerCase();
    const wantsJson = format === 'json' || (format !== 'text' && accepts(c, {
      header: 'Accept',
      supports: ['text/plain', 'application/json'],
      default: 'text/plain',
    }) === 'application/json');
    const cacheUrl = new URL(c.req.url);
    cacheUrl.search = '';
    cacheUrl.searchParams.set('origin', origin);
    cacheUrl.searchParams.set('_fmt', wantsJson ? 'json' : 'text');
    const cacheKey = new Request(cacheUrl, { method: 'GET' });
    const cached = await readPublicCache(cacheKey);
    if (cached) return cached;

    const store = resolveReceiptStore(c.env, c.get('runtime').receiptStore);
    if (!store) {
      return c.json(
        {
          error: {
            message: 'Transparency store is not configured.',
            type: 'server_error',
            code: 'transparency_store_unavailable',
          },
        },
        503,
      );
    }

    const checkpoint = await store.getCheckpoint(origin);
    if (!checkpoint?.note || checkpoint.origin !== origin) {
      return c.json(
        {
          error: {
            message: 'No signed C2SP Merkle checkpoint has been published yet.',
            type: 'not_found_error',
            code: 'checkpoint_not_found',
          },
        },
        404,
      );
    }

    const response = wantsJson
      ? new Response(JSON.stringify(checkpoint), {
          status: 200,
          headers: {
            'Content-Type': 'application/json; charset=utf-8',
            'Cache-Control': 'public, max-age=30, s-maxage=30',
            Vary: 'Accept',
          },
        })
      : new Response(checkpoint.note, {
          status: 200,
          headers: {
            'Content-Type': 'text/plain; charset=utf-8',
            'Cache-Control': 'public, max-age=30, s-maxage=30',
            Vary: 'Accept',
          },
        });

    safeWaitUntil(c, writePublicCache(cacheKey, response));

    return response;
  })
  .get('/v1/transparency/tile/*', async (c) => {
    const prefix = '/v1/transparency/';
    const pathname = c.req.path;
    const tilePath = pathname.startsWith(prefix) ? pathname.slice(prefix.length) : '';

    if (!tilePath || tilePath.includes('..') || !C2SP_TILE_PATH_REGEX.test(tilePath)) {
      return c.json(
        {
          error: {
            message: `Invalid C2SP tlog-tiles path "${tilePath}".`,
            type: 'invalid_request_error',
            code: 'invalid_tile_path',
          },
        },
        400,
      );
    }

    const cleanTileUrl = new URL(c.req.url);
    cleanTileUrl.search = '';
    const cacheKey = new Request(cleanTileUrl.toString(), { method: 'GET' });
    const cached = await readPublicCache(cacheKey);
    if (cached) return cached;

    const store = resolveReceiptStore(c.env, c.get('runtime').receiptStore);
    if (!store) {
      return c.json(
        {
          error: {
            message: 'Transparency store is not configured.',
            type: 'server_error',
            code: 'transparency_store_unavailable',
          },
        },
        503,
      );
    }

    const tileBytes = await store.getTile(tilePath);
    if (!tileBytes) {
      return c.json(
        {
          error: {
            message: `C2SP tile "${tilePath}" not found.`,
            type: 'not_found_error',
            code: 'tile_not_found',
          },
        },
        404,
      );
    }

    const isPartialTile = tilePath.includes('.p/');
    const bodyCopy = new Uint8Array(tileBytes.byteLength);
    bodyCopy.set(tileBytes);

    const response = new Response(bodyCopy, {
      status: 200,
      headers: {
        'Content-Type': 'application/octet-stream',
        'Cache-Control': isPartialTile
          ? 'public, max-age=30, s-maxage=60'
          : 'public, max-age=31536000, immutable',
      },
    });

    safeWaitUntil(c, writePublicCache(cacheKey, response));

    return response;
  });
